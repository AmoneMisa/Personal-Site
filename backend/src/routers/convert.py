from __future__ import annotations

import asyncio
import csv
import io
import json
import os
import subprocess
import tempfile
import zipfile
from pathlib import Path
from typing import Literal
from urllib.parse import quote

import openpyxl
import pillow_avif  # noqa: F401 - side-effect import, registers the AVIF codec with Pillow
import xmltodict
import yaml
from PIL import Image
from fastapi import APIRouter, UploadFile, File, Form
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import StreamingResponse

router = APIRouter(prefix="/convert", tags=["Convert"])


# ---------------------------------------------------------
# Resource budgets
# ---------------------------------------------------------
MEDIA_MAX_FILE_SIZE = int(os.getenv("CONVERT_MEDIA_MAX_FILE_SIZE", str(12 * 1024 * 1024)))
MEDIA_MAX_TOTAL_INPUT_SIZE = int(os.getenv("CONVERT_MEDIA_MAX_TOTAL_INPUT_SIZE", str(40 * 1024 * 1024)))
MEDIA_MAX_TOTAL_OUTPUT_SIZE = int(os.getenv("CONVERT_MEDIA_MAX_TOTAL_OUTPUT_SIZE", str(64 * 1024 * 1024)))
DATA_MAX_FILE_SIZE = int(os.getenv("CONVERT_DATA_MAX_FILE_SIZE", str(16 * 1024 * 1024)))
DOC_MAX_FILE_SIZE = int(os.getenv("CONVERT_DOC_MAX_FILE_SIZE", str(50 * 1024 * 1024)))
DOC_MAX_OUTPUT_SIZE = int(os.getenv("CONVERT_DOC_MAX_OUTPUT_SIZE", str(100 * 1024 * 1024)))
CONVERSION_MAX_CONCURRENCY = max(1, int(os.getenv("CONVERT_MAX_CONCURRENCY", "2")))
LIBREOFFICE_TIMEOUT_SECONDS = max(1, int(os.getenv("CONVERT_LIBREOFFICE_TIMEOUT_SECONDS", "120")))
DATA_MAX_NODES = max(1, int(os.getenv("CONVERT_DATA_MAX_NODES", "3000000")))
DOCX_MAX_UNPACKED_SIZE = max(1, int(os.getenv("CONVERT_DOCX_MAX_UNPACKED_SIZE", str(300 * 1024 * 1024))))
IMAGE_MAX_PIXELS = max(1, int(os.getenv("CONVERT_IMAGE_MAX_PIXELS", "40000000")))

Image.MAX_IMAGE_PIXELS = IMAGE_MAX_PIXELS
_conversion_slots = asyncio.Semaphore(CONVERSION_MAX_CONCURRENCY)


# ---------------------------------------------------------
# Unified API error helper
# ---------------------------------------------------------
def api_error(code: str, message: str, status: int = 400, field: str | None = None):
    detail = {"code": code, "message": message}
    if field:
        detail["field"] = field
    from fastapi import HTTPException
    raise HTTPException(status_code=status, detail=detail)


# ---------------------------------------------------------
# Helpers
# ---------------------------------------------------------
IMAGE_INPUT_EXTS = {"png", "jpg", "jpeg", "webp", "gif", "bmp", "tif", "tiff", "avif"}
IMAGE_TARGET_EXTS = {"png", "jpg", "jpeg", "webp", "gif", "bmp", "tiff", "avif"}

DATA_INPUT_EXTS = {"csv", "tsv", "json", "xml", "xlsx", "yaml", "yml"}
DATA_TARGET_EXTS = {"csv", "tsv", "json", "xml", "xlsx", "yaml", "yml"}

DOC_INPUT_EXTS = {"docx", "pdf"}
DOC_TARGET_EXTS = {"docx", "pdf"}


def safe_ext(filename: str) -> str:
    ext = Path(filename).suffix.lower().lstrip(".")
    return ext


def base_name(filename: str) -> str:
    return Path(filename).stem


async def read_upload_limited(upload: UploadFile, max_size: int, field: str = "file") -> bytes:
    """Read an upload in bounded chunks and fail before arbitrary request bodies fill RAM."""
    data = bytearray()
    while True:
        chunk = await upload.read(1024 * 1024)
        if not chunk:
            break
        if len(data) + len(chunk) > max_size:
            api_error(
                "FILE_TOO_LARGE",
                f"Максимальный размер файла: {max_size} байт.",
                status=413,
                field=field,
            )
        data.extend(chunk)
    return bytes(data)


async def close_upload(upload: UploadFile):
    try:
        await upload.close()
    except Exception:
        pass


def guess_mime_for_ext(ext: str) -> str:
    ext = ext.lower()
    if ext == "pdf":
        return "application/pdf"
    if ext == "docx":
        return "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    if ext == "xlsx":
        return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    if ext == "json":
        return "application/json"
    if ext == "xml":
        return "application/xml"
    if ext == "csv":
        return "text/csv"
    if ext == "tsv":
        return "text/tab-separated-values"
    if ext in {"yaml", "yml"}:
        return "application/yaml"
    if ext in {"jpg", "jpeg"}:
        return "image/jpeg"
    if ext == "png":
        return "image/png"
    if ext == "webp":
        return "image/webp"
    if ext == "gif":
        return "image/gif"
    if ext == "bmp":
        return "image/bmp"
    if ext in {"tif", "tiff"}:
        return "image/tiff"
    if ext == "avif":
        return "image/avif"
    return "application/octet-stream"


def zip_bytes(outputs: list[tuple[str, bytes]]) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        for name, data in outputs:
            z.writestr(name, data)
    buf.seek(0)
    return buf.read()


def content_disposition(filename: str) -> str:
    """
    Headers are latin-1, so a Cyrillic name used to fail the whole download.
    The original name goes into RFC 5987 `filename*`; `filename` is an ASCII
    fallback without characters that could break out of the quotes.
    """
    clean = "".join(ch for ch in filename if ch.isprintable()) or "file"
    fallback = "".join(ch if ch.isascii() and ch not in '"\\;' else "_" for ch in clean)
    return f"attachment; filename=\"{fallback}\"; filename*=UTF-8''{quote(clean, safe='')}"


def streaming_download(data: bytes, filename: str, mime: str):
    return StreamingResponse(
        io.BytesIO(data),
        media_type=mime,
        headers={"Content-Disposition": content_disposition(filename)},
    )


# ---------------------------------------------------------
# Image conversion
# ---------------------------------------------------------
def convert_image_bytes(input_bytes: bytes, src_ext: str, target_ext: str) -> bytes:
    src_ext = src_ext.lower()
    target_ext = target_ext.lower()

    with Image.open(io.BytesIO(input_bytes)) as img:
        # Pillow itself only refuses twice this size, and only while decoding.
        if img.width * img.height > IMAGE_MAX_PIXELS:
            api_error(
                "IMAGE_TOO_LARGE",
                f"Изображение больше {IMAGE_MAX_PIXELS // 1_000_000} мегапикселей.",
                field="files",
                status=413,
            )

        # Normalize mode for formats
        if target_ext in {"jpg", "jpeg"}:
            # JPEG doesn't support alpha; flatten if needed
            if img.mode in ("RGBA", "LA") or (img.mode == "P" and "transparency" in img.info):
                bg = Image.new("RGB", img.size, (255, 255, 255))
                bg.paste(img, mask=img.split()[-1] if img.mode in ("RGBA", "LA") else None)
                img = bg
            else:
                img = img.convert("RGB")

        out = io.BytesIO()
        if target_ext in {"jpg", "jpeg"}:
            save_format = "JPEG"
        elif target_ext == "tif":
            save_format = "TIFF"
        else:
            save_format = target_ext.upper()

        # Some sane defaults
        save_kwargs = {}
        if save_format == "JPEG":
            save_kwargs.update({"quality": 92, "optimize": True})
        if save_format == "WEBP":
            save_kwargs.update({"quality": 90, "method": 6})

        img.save(out, format=save_format, **save_kwargs)
        return out.getvalue()


# ---------------------------------------------------------
# Data conversions
#
# Every format is parsed into one canonical Python object (dict/list/scalar,
# same shape json.loads would give you) and every target is serialized from
# that same object. This is what lets any-input-to-any-target work (7 formats
# would otherwise be 42 bespoke bytes-to-bytes functions) and it's also what
# makes every conversion consistently error as a clean api_error instead of
# an unhandled 500 - all parsing and serializing goes through these functions.
# ---------------------------------------------------------
def _unwrap_for_table(obj):
    # XML round-trips wrap arrays as {"root": {"item": [...]}} (see
    # serialize_xml_bytes) since XML has no bare-array shape. Unwrap that
    # nesting so XML -> CSV/TSV/XLSX still finds the underlying row list
    # instead of rejecting it as "not a list".
    while isinstance(obj, dict) and len(obj) == 1:
        obj = next(iter(obj.values()))
    return obj


def _row_dicts_to_table(rows) -> tuple[list[str], list[list]]:
    rows = _unwrap_for_table(rows)
    if not isinstance(rows, list):
        api_error(
            "INVALID_DATA",
            "Табличный формат (CSV/TSV/XLSX) требует список объектов (JSON-массив) на входе.",
            status=422,
        )

    headers: list[str] = []
    seen = set()
    for row in rows:
        if isinstance(row, dict):
            for k in row.keys():
                if k not in seen:
                    seen.add(k)
                    headers.append(k)

    table = [[row.get(h) if isinstance(row, dict) else None for h in headers] for row in rows]
    return headers, table


def parse_delimited_bytes(raw: bytes, delimiter: str) -> list:
    text = raw.decode("utf-8-sig", errors="replace")
    try:
        reader = csv.DictReader(io.StringIO(text), delimiter=delimiter)
        return list(reader)
    except csv.Error as e:
        api_error("INVALID_CSV", f"Не удалось разобрать табличные данные: {e}", status=422)


def serialize_delimited_bytes(obj, delimiter: str) -> bytes:
    headers, table = _row_dicts_to_table(obj)
    out = io.StringIO()
    writer = csv.writer(out, delimiter=delimiter)
    writer.writerow(headers)
    writer.writerows(table)
    return out.getvalue().encode("utf-8")


def parse_json_bytes(raw: bytes):
    try:
        return json.loads(raw.decode("utf-8", errors="replace"))
    except json.JSONDecodeError as e:
        api_error("INVALID_JSON", f"Некорректный JSON: {e}", status=422)


def serialize_json_bytes(obj) -> bytes:
    return json.dumps(obj, ensure_ascii=False, indent=2).encode("utf-8")


def parse_xml_bytes(raw: bytes):
    text = raw.decode("utf-8", errors="replace")
    try:
        return xmltodict.parse(text)
    except Exception as e:
        api_error("INVALID_XML", f"Некорректный XML: {e}", status=422)


def serialize_xml_bytes(obj) -> bytes:
    # xmltodict needs exactly one root tag name mapped to its content. A dict
    # with one key is used as-is (its value becomes the root's content), so a
    # round-tripped XML document keeps its original root tag name. Anything
    # else (a bare list/scalar, or a dict with != 1 key, e.g. from CSV/JSON/
    # YAML) is wrapped under a synthetic "root" tag.
    if isinstance(obj, dict) and len(obj) == 1:
        root_obj = obj
    else:
        root_obj = {"root": obj}

    # A list can't sit directly as a root's value - xmltodict has no element
    # name to give each item - so nest it one level deeper under "item". This
    # is the fix for the crash on any array-shaped JSON (the single most
    # common JSON shape, including this endpoint's own CSV/XLSX/TSV -> JSON
    # output): xmltodict.unparse({"root": [...]}) used to raise
    # "document with multiple roots".
    root_key, root_val = next(iter(root_obj.items()))
    if isinstance(root_val, list):
        root_obj = {root_key: {"item": root_val}}

    try:
        xml = xmltodict.unparse(root_obj, pretty=True)
    except Exception as e:
        api_error("XML_EXPORT_FAILED", f"Не удалось сериализовать в XML: {e}", status=422)
    return xml.encode("utf-8")


def parse_yaml_bytes(raw: bytes):
    try:
        return yaml.safe_load(raw.decode("utf-8", errors="replace"))
    except yaml.YAMLError as e:
        api_error("INVALID_YAML", f"Некорректный YAML: {e}", status=422)


def serialize_yaml_bytes(obj) -> bytes:
    return yaml.safe_dump(obj, allow_unicode=True, sort_keys=False).encode("utf-8")


def parse_xlsx_bytes(raw: bytes) -> list:
    try:
        wb = openpyxl.load_workbook(io.BytesIO(raw), data_only=True)
    except Exception as e:
        api_error("INVALID_XLSX", f"Не удалось открыть XLSX: {e}", status=422)

    ws = wb.active
    rows_iter = ws.iter_rows(values_only=True)
    headers = [str(h) if h is not None else "" for h in next(rows_iter, [])]
    if not headers:
        return []

    return [dict(zip(headers, row)) for row in rows_iter]


def serialize_xlsx_bytes(obj) -> bytes:
    headers, table = _row_dicts_to_table(obj)
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.append(headers)
    for row in table:
        ws.append(row)

    out = io.BytesIO()
    wb.save(out)
    return out.getvalue()


DATA_PARSERS = {
    "csv": lambda raw: parse_delimited_bytes(raw, ","),
    "tsv": lambda raw: parse_delimited_bytes(raw, "\t"),
    "json": parse_json_bytes,
    "xml": parse_xml_bytes,
    "xlsx": parse_xlsx_bytes,
    "yaml": parse_yaml_bytes,
    "yml": parse_yaml_bytes,
}

DATA_SERIALIZERS = {
    "csv": lambda obj: serialize_delimited_bytes(obj, ","),
    "tsv": lambda obj: serialize_delimited_bytes(obj, "\t"),
    "json": serialize_json_bytes,
    "xml": serialize_xml_bytes,
    "xlsx": serialize_xlsx_bytes,
    "yaml": serialize_yaml_bytes,
    "yml": serialize_yaml_bytes,
}


def expanded_node_count(obj, limit: int) -> int:
    """
    How many values `obj` has once written out in full. YAML aliases make a tiny
    file whose parsed form shares nodes but expands exponentially on export
    ("billion laughs"), so shared nodes are counted at every use. Stops being
    exact above `limit`; raises ValueError for a structure that contains itself.
    """
    sizes: dict[int, int] = {}
    in_progress: set[int] = set()

    def size(node) -> int:
        if not isinstance(node, (dict, list)):
            return 1
        node_id = id(node)
        if node_id in sizes:
            return sizes[node_id]
        if node_id in in_progress:
            raise ValueError("self-referencing data")
        in_progress.add(node_id)
        total = 1
        for child in (node.values() if isinstance(node, dict) else node):
            total = min(total + size(child), limit + 1)
        in_progress.discard(node_id)
        sizes[node_id] = total
        return total

    return size(obj)


def convert_data_bytes(raw: bytes, src_ext: str, target: str) -> bytes:
    try:
        obj = DATA_PARSERS[src_ext](raw)
        too_large = expanded_node_count(obj, DATA_MAX_NODES) > DATA_MAX_NODES
    except (RecursionError, ValueError):
        api_error("INVALID_DATA", "Данные ссылаются сами на себя или вложены слишком глубоко.", status=422)
    if too_large:
        api_error("DATA_TOO_LARGE", f"В файле больше {DATA_MAX_NODES} значений.", status=413)

    try:
        return DATA_SERIALIZERS[target](obj)
    except (RecursionError, TypeError, ValueError) as e:
        api_error("DATA_EXPORT_FAILED", f"Эти данные нельзя сохранить в {target.upper()}: {str(e)[:200]}", status=422)


# ---------------------------------------------------------
# Document conversions
# ---------------------------------------------------------
# Linked images and templates inside an uploaded document are not fetched:
# otherwise a DOCX could make this server request any address it can reach.
LIBREOFFICE_PROFILE = """<?xml version="1.0" encoding="UTF-8"?>
<oor:items xmlns:oor="http://openoffice.org/2001/registry" xmlns:xs="http://www.w3.org/2001/XMLSchema" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
<item oor:path="/org.openoffice.Office.Common/Security/Scripting"><prop oor:name="BlockUntrustedRefererLinks" oor:op="fuse"><value>true</value></prop></item>
<item oor:path="/org.openoffice.Office.Common/Security/Scripting"><prop oor:name="DisableMacrosExecution" oor:op="fuse"><value>true</value></prop></item>
</oor:items>
"""


def require_docx(raw: bytes):
    """
    LibreOffice opens anything: a damaged or renamed file is imported as plain
    text and comes back as a "successful" PDF full of garbage.
    """
    try:
        with zipfile.ZipFile(io.BytesIO(raw)) as archive:
            parts = archive.infolist()
            is_document = any(part.filename == "word/document.xml" for part in parts)
            unpacked = sum(part.file_size for part in parts)
    except (zipfile.BadZipFile, ValueError, NotImplementedError):
        is_document, unpacked = False, 0
    if not is_document:
        api_error("INVALID_DOCX", "Файл повреждён или это не документ DOCX.", field="file", status=422)
    if unpacked > DOCX_MAX_UNPACKED_SIZE:
        api_error("FILE_TOO_LARGE", "Документ слишком большой после распаковки.", field="file", status=413)


def docx_to_pdf_via_libreoffice(docx_bytes: bytes) -> bytes:
    require_docx(docx_bytes)
    # Requires `soffice` available in PATH (installed by backend/Dockerfile).
    with tempfile.TemporaryDirectory() as tmp:
        tmp_path = Path(tmp)
        in_path = tmp_path / "input.docx"
        out_dir = tmp_path / "out"
        out_dir.mkdir(parents=True, exist_ok=True)

        in_path.write_bytes(docx_bytes)

        # Two conversions sharing one profile hand work to each other and the
        # second one ends without a file, so every run gets its own.
        profile = tmp_path / "profile"
        (profile / "user").mkdir(parents=True)
        (profile / "user" / "registrymodifications.xcu").write_text(LIBREOFFICE_PROFILE, encoding="utf-8")

        cmd = [
            "soffice",
            f"-env:UserInstallation={profile.as_uri()}",
            "--headless",
            "--nologo",
            "--nodefault",
            "--nolockcheck",
            "--norestore",
            "--convert-to",
            "pdf",
            "--outdir",
            str(out_dir),
            str(in_path),
        ]
        try:
            subprocess.run(
                cmd,
                check=True,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                timeout=LIBREOFFICE_TIMEOUT_SECONDS,
            )
        except FileNotFoundError:
            api_error(
                "LIBREOFFICE_NOT_FOUND",
                "Не найден soffice (LibreOffice).",
                status=500,
            )
        except subprocess.TimeoutExpired:
            api_error(
                "DOCX_TO_PDF_TIMEOUT",
                "Конвертация DOCX→PDF превысила допустимое время.",
                status=504,
            )
        except subprocess.CalledProcessError as e:
            api_error(
                "DOCX_TO_PDF_FAILED",
                f"Ошибка конвертации DOCX→PDF: {e.stderr.decode('utf-8', errors='replace')[:500]}",
                status=500,
            )

        pdf_path = out_dir / "input.pdf"
        if not pdf_path.exists():
            api_error("DOCX_TO_PDF_FAILED", "LibreOffice не создал PDF файл.", status=500)

        return pdf_path.read_bytes()


def pdf_to_docx_via_pdf2docx(pdf_bytes: bytes) -> bytes:
    # Best effort conversion
    import pymupdf
    from pdf2docx import Converter

    try:
        with pymupdf.open(stream=pdf_bytes, filetype="pdf") as document:
            locked, pages = document.needs_pass, document.page_count
    except Exception:
        locked, pages = False, 0
    if locked:
        api_error("PDF_PASSWORD_PROTECTED", "PDF защищён паролем. Снимите пароль и попробуйте ещё раз.", field="file", status=422)
    if not pages:
        api_error("INVALID_PDF", "Файл повреждён или это не PDF.", field="file", status=422)

    with tempfile.TemporaryDirectory() as tmp:
        tmp_path = Path(tmp)
        in_path = tmp_path / "input.pdf"
        out_path = tmp_path / "output.docx"
        in_path.write_bytes(pdf_bytes)

        try:
            cv = Converter(str(in_path))
            cv.convert(str(out_path), start=0, end=None)
            cv.close()
        except Exception as e:
            api_error("PDF_TO_DOCX_FAILED", f"Ошибка конвертации PDF→DOCX: {str(e)[:400]}", status=500)

        if not out_path.exists():
            api_error("PDF_TO_DOCX_FAILED", "Конвертер не создал DOCX файл.", status=500)

        return out_path.read_bytes()


# ---------------------------------------------------------
# POST /convert/media  (batch up to 20)
# ---------------------------------------------------------
@router.post("/media")
async def convert_media(
        files: list[UploadFile] = File(...),
        target: Literal["png", "jpeg", "jpg", "webp", "gif", "bmp", "tiff", "avif"] = Form(...)
):
    if not files:
        api_error("NO_FILES", "Не переданы файлы.", field="files", status=422)

    if len(files) > 20:
        api_error("TOO_MANY_FILES", "Для медиа можно загрузить максимум 20 файлов.", field="files", status=422)

    target_ext = "jpg" if target == "jpeg" else target
    outputs: list[tuple[str, bytes]] = []
    total_input = 0
    total_output = 0

    try:
        for f in files:
            ext = safe_ext(f.filename or "")
            if ext not in IMAGE_INPUT_EXTS:
                api_error(
                    "UNSUPPORTED_INPUT",
                    f"Неподдерживаемый тип файла для media: .{ext}",
                    field="files",
                    status=422,
                )

            raw = await read_upload_limited(f, MEDIA_MAX_FILE_SIZE, field="files")
            total_input += len(raw)
            if total_input > MEDIA_MAX_TOTAL_INPUT_SIZE:
                api_error(
                    "REQUEST_TOO_LARGE",
                    f"Суммарный размер media-файлов не должен превышать {MEDIA_MAX_TOTAL_INPUT_SIZE} байт.",
                    field="files",
                    status=413,
                )

            try:
                async with _conversion_slots:
                    out_bytes = await run_in_threadpool(convert_image_bytes, raw, ext, target_ext)
            except Exception as e:
                from fastapi import HTTPException
                if isinstance(e, HTTPException):
                    raise
                api_error("CONVERT_FAILED", f"Ошибка конвертации изображения: {str(e)[:300]}", status=500)

            total_output += len(out_bytes)
            if total_output > MEDIA_MAX_TOTAL_OUTPUT_SIZE:
                api_error(
                    "OUTPUT_TOO_LARGE",
                    f"Суммарный размер результата не должен превышать {MEDIA_MAX_TOTAL_OUTPUT_SIZE} байт.",
                    status=413,
                )

            out_name = f"{base_name(f.filename or 'file')}.{target_ext}"
            outputs.append((out_name, out_bytes))
    finally:
        for f in files:
            await close_upload(f)

    if len(outputs) == 1:
        name, data = outputs[0]
        return streaming_download(data, name, guess_mime_for_ext(target_ext))

    zip_data = await run_in_threadpool(zip_bytes, outputs)
    return streaming_download(zip_data, "converted_media.zip", "application/zip")


# ---------------------------------------------------------
# POST /convert/data  (single file)
# ---------------------------------------------------------
@router.post("/data")
async def convert_data(
        file: UploadFile = File(...),
        target: Literal["csv", "tsv", "json", "xml", "xlsx", "yaml", "yml"] = Form(...)
):
    if not file:
        api_error("NO_FILE", "Не передан файл.", field="file", status=422)

    src_ext = safe_ext(file.filename or "")
    if src_ext not in DATA_INPUT_EXTS:
        api_error("UNSUPPORTED_INPUT", f"Неподдерживаемый входной формат: .{src_ext}", field="file", status=422)

    if target not in DATA_TARGET_EXTS:
        api_error("UNSUPPORTED_TARGET", f"Неподдерживаемый целевой формат: {target}", field="target", status=422)

    try:
        raw = await read_upload_limited(file, DATA_MAX_FILE_SIZE)
    finally:
        await close_upload(file)

    # csv->csv, json->json etc. still round-trip through parse+serialize so
    # malformed same-format input is rejected instead of returned unchanged.
    async with _conversion_slots:
        out = await run_in_threadpool(convert_data_bytes, raw, src_ext, target)

    out_name = f"{base_name(file.filename or 'file')}.{target}"
    return streaming_download(out, out_name, guess_mime_for_ext(target))


# ---------------------------------------------------------
# POST /convert/document  (single file, doc/pdf)
# ---------------------------------------------------------
@router.post("/document")
async def convert_document(
        file: UploadFile = File(...),
        target: Literal["docx", "pdf"] = Form(...)
):
    if not file:
        api_error("NO_FILE", "Не передан файл.", field="file", status=422)

    src_ext = safe_ext(file.filename or "")
    if src_ext not in DOC_INPUT_EXTS:
        api_error("UNSUPPORTED_INPUT", f"Неподдерживаемый входной формат: .{src_ext}", field="file", status=422)

    if target not in DOC_TARGET_EXTS:
        api_error("UNSUPPORTED_TARGET", f"Неподдерживаемый целевой формат: {target}", field="target", status=422)

    if src_ext == target:
        api_error("NOOP", "Входной формат уже совпадает с целевым.", status=422)

    try:
        raw = await read_upload_limited(file, DOC_MAX_FILE_SIZE)
    finally:
        await close_upload(file)

    async with _conversion_slots:
        if src_ext == "docx" and target == "pdf":
            out = await run_in_threadpool(docx_to_pdf_via_libreoffice, raw)
        elif src_ext == "pdf" and target == "docx":
            out = await run_in_threadpool(pdf_to_docx_via_pdf2docx, raw)
        else:
            api_error("UNSUPPORTED_CONVERSION", f"Конвертация {src_ext} → {target} не поддержана.", status=422)

    if len(out) > DOC_MAX_OUTPUT_SIZE:
        api_error(
            "OUTPUT_TOO_LARGE",
            f"Размер результата не должен превышать {DOC_MAX_OUTPUT_SIZE} байт.",
            status=413,
        )

    out_name = f"{base_name(file.filename or 'file')}.{target}"
    return streaming_download(out, out_name, guess_mime_for_ext(target))
