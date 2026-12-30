import importlib.util
import io
import os
import tempfile
import unittest
from unittest import mock

HAS_PDF = all(importlib.util.find_spec(name) for name in ("fitz", "pypdf", "httpx", "reportlab"))


def pdf_with_width(width: int) -> bytes:
    from pypdf import PdfWriter
    writer = PdfWriter()
    writer.add_blank_page(width=width, height=100)
    out = io.BytesIO()
    writer.write(out)
    return out.getvalue()


@unittest.skipUnless(HAS_PDF, "PDF dependencies are not installed")
class PdfCreateTests(unittest.TestCase):
    def setUp(self):
        from fastapi import FastAPI
        from fastapi.testclient import TestClient
        from src.routers import pdf

        self.pdf = pdf
        self.storage = tempfile.TemporaryDirectory()
        self.addCleanup(self.storage.cleanup)

        class Store:
            async def set(self, *args, **kwargs):
                return None

        for patch in (
            mock.patch.object(pdf, "STORAGE_ROOT", self.storage.name),
            mock.patch.object(pdf, "get_state_store", lambda: Store()),
            mock.patch.object(pdf, "validate_pdf_mime", lambda path: None),
        ):
            patch.start()
            self.addCleanup(patch.stop)
        app = FastAPI()
        app.include_router(pdf.router)
        self.client = TestClient(app)

    def create(self, *uploads):
        return self.client.post("/pdf/create", files=[("files", (name, data, "application/pdf")) for name, data in uploads])

    def widths(self, doc_id):
        from pypdf import PdfReader
        return [float(page.mediabox.width) for page in PdfReader(self.pdf.source_path(doc_id)).pages]

    def test_files_with_the_same_name_are_all_kept(self):
        response = self.create(("resume.pdf", pdf_with_width(100)), ("resume.pdf", pdf_with_width(200)))
        self.assertEqual(response.status_code, 200)
        doc_id = response.json()["docId"]
        self.assertEqual(self.widths(doc_id), [100, 200])
        self.assertEqual(os.listdir(self.pdf.doc_folder(doc_id)), ["source.pdf"])

    def test_an_upload_called_source_pdf_works(self):
        response = self.create(("source.pdf", pdf_with_width(150)))
        self.assertEqual(response.status_code, 200)
        self.assertEqual(self.widths(response.json()["docId"]), [150])

    def test_a_rejected_upload_leaves_nothing_on_disk(self):
        self.assertEqual(self.create(("bad.pdf", b"%PDF-broken")).status_code, 422)
        self.assertEqual(os.listdir(self.storage.name), [])

    def test_the_page_limit_covers_all_files_together(self):
        with mock.patch.object(self.pdf, "MAX_PAGES", 1):
            self.assertEqual(self.create(("a.pdf", pdf_with_width(100)), ("b.pdf", pdf_with_width(100))).status_code, 413)


if __name__ == "__main__":
    unittest.main()
