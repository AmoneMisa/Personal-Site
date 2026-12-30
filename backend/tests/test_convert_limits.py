import importlib.util
import io
import json
import unittest
import zipfile
from unittest import mock

from fastapi import HTTPException

HAS_CONVERTER = all(importlib.util.find_spec(name) for name in ("openpyxl", "pillow_avif", "xmltodict", "yaml", "PIL"))


@unittest.skipUnless(HAS_CONVERTER, "converter dependencies are not installed")
class ConvertLimitTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        from src.routers import convert
        cls.convert = convert

    def status_of(self, call):
        with self.assertRaises(HTTPException) as raised:
            call()
        return raised.exception.status_code

    def test_yaml_alias_bomb_is_refused_before_it_is_written_out(self):
        lines = ["a0: &a0 [x, x, x, x, x, x, x, x, x, x]"]
        for level in range(1, 12):
            lines.append(f"a{level}: &a{level} [{', '.join([f'*a{level - 1}'] * 10)}]")
        bomb = "\n".join(lines).encode()
        self.assertLess(len(bomb), 2_000)
        self.assertEqual(self.status_of(lambda: self.convert.convert_data_bytes(bomb, "yaml", "json")), 413)

    def test_self_referencing_and_too_deep_data_are_client_errors(self):
        self.assertEqual(self.status_of(lambda: self.convert.convert_data_bytes(b"&a [*a]", "yaml", "json")), 422)
        deep = b"[" * 100_000 + b"]" * 100_000
        self.assertEqual(self.status_of(lambda: self.convert.convert_data_bytes(deep, "json", "yaml")), 422)

    def test_ordinary_aliases_still_convert(self):
        out = self.convert.convert_data_bytes(b"base: &b {x: 1}\nuse: *b\n", "yaml", "json")
        self.assertEqual(json.loads(out), {"base": {"x": 1}, "use": {"x": 1}})

    def test_download_header_keeps_a_cyrillic_name_and_cannot_be_broken_out_of(self):
        header = self.convert.content_disposition('Резюме "1"\r\nX: y.pdf')
        header.encode("latin-1")
        self.assertNotIn("\r", header)
        self.assertNotIn("\n", header)
        self.assertIn("filename*=UTF-8''%D0%A0%D0%B5%D0%B7%D1%8E%D0%BC%D0%B5", header)

    def test_oversized_image_is_refused(self):
        import io
        from PIL import Image
        image = io.BytesIO()
        Image.new("1", (8_000, 6_000)).save(image, "PNG")
        self.assertEqual(self.status_of(lambda: self.convert.convert_image_bytes(image.getvalue(), "png", "jpg")), 413)

    def docx(self, parts):
        out = io.BytesIO()
        with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as archive:
            for name, data in parts.items():
                archive.writestr(name, data)
        return out.getvalue()

    def test_a_file_that_is_not_a_docx_is_refused_instead_of_converted_to_garbage(self):
        for raw in (b"not a docx" * 100, b"", self.docx({"xl/workbook.xml": b"<x/>"})):
            self.assertEqual(self.status_of(lambda: self.convert.docx_to_pdf_via_libreoffice(raw)), 422)
        self.convert.require_docx(self.docx({"word/document.xml": b"<x/>"}))

    def test_a_docx_that_unpacks_to_a_huge_size_is_refused(self):
        raw = self.docx({"word/document.xml": b"\0" * 5000})
        with mock.patch.object(self.convert, "DOCX_MAX_UNPACKED_SIZE", 4000):
            self.assertEqual(self.status_of(lambda: self.convert.require_docx(raw)), 413)

    @unittest.skipUnless(importlib.util.find_spec("pdf2docx"), "pdf2docx is not installed")
    def test_broken_and_locked_pdfs_are_client_errors(self):
        import pymupdf
        document = pymupdf.open()
        document.new_page()
        locked = document.tobytes(encryption=pymupdf.PDF_ENCRYPT_AES_256, user_pw="secret", owner_pw="secret")
        for raw in (b"%PDF-1.4 junk", b"", locked):
            self.assertEqual(self.status_of(lambda: self.convert.pdf_to_docx_via_pdf2docx(raw)), 422)


if __name__ == "__main__":
    unittest.main()
