import hashlib
import importlib.util
import io
import json
from pathlib import Path
import tarfile
import tempfile
import unittest

spec = importlib.util.spec_from_file_location("extractor", Path(__file__).with_name("safe-runtime-extract.py"))
extractor = importlib.util.module_from_spec(spec)
spec.loader.exec_module(extractor)
SHA = "a" * 40
MANIFEST = dict(schemaVersion=1, application="lightworld-connect",
    artifactKind="development-demo-only", sourceSha=SHA, demoMode=True,
    productionAllowed=False, networkActivationAllowed=False,
    paymentCaptureAllowed=False, esimDispatchAllowed=False)

class Extraction(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.archive = self.root / f"lightworld-connect-development-demo-only-{SHA[:12]}.tar.gz"
        self.dest = self.root / "new"

    def make(self, extra=None):
        with tarfile.open(self.archive, "w:gz") as tar:
            for name, content in [("server.js", b"demo"), ("RELEASE_MANIFEST.json", json.dumps(MANIFEST).encode()),
                                  (".next/server/app.js", b"demo"), (".next/static/a.js", b"demo")]:
                info = tarfile.TarInfo(name)
                info.size = len(content)
                tar.addfile(info, io.BytesIO(content))
            if extra:
                tar.addfile(extra, io.BytesIO(b"x") if extra.isfile() else None)
        Path(str(self.archive)+".sha256").write_text(hashlib.sha256(self.archive.read_bytes()).hexdigest()+"  "+self.archive.name+"\n")
        Path(str(self.archive)+".manifest.json").write_text(json.dumps(MANIFEST))

    def run_extract(self):
        extractor.verify_and_extract(self.archive, SHA, self.dest)

    def test_valid(self):
        self.make()
        self.run_extract()
        self.assertEqual((self.dest/"server.js").read_bytes(), b"demo")

    def test_traversal(self):
        info = tarfile.TarInfo("../outside")
        info.size = 1
        self.make(info)
        with self.assertRaises(ValueError): self.run_extract()
        self.assertFalse((self.root/"outside").exists())

    def test_secret(self):
        info = tarfile.TarInfo(".env.local")
        info.size = 1
        self.make(info)
        with self.assertRaises(ValueError): self.run_extract()

    def test_escape_link(self):
        info = tarfile.TarInfo("outside")
        info.type = tarfile.SYMTYPE
        info.linkname = "../outside"
        self.make(info)
        with self.assertRaises((ValueError, tarfile.TarError)): self.run_extract()

    def test_checksum(self):
        self.make()
        Path(str(self.archive)+".sha256").write_text("invalid")
        with self.assertRaises(ValueError): self.run_extract()

    def test_no_overlay(self):
        self.make()
        self.dest.mkdir()
        with self.assertRaises(ValueError): self.run_extract()

if __name__ == "__main__":
    unittest.main()
