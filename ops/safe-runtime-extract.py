#!/usr/bin/env python3
"""Extract a reviewed Lightworld Connect demo archive; never switch a live service."""
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import stat
import sys
import tarfile

MAX_ARCHIVE = 100 * 1024**2
MAX_UNPACKED = 512 * 1024**2
MAX_MEMBERS = 30000

def verify_and_extract(archive, sha, destination):
    archive, destination = Path(archive), Path(destination)
    if not re.fullmatch(r"[0-9a-f]{40}", sha):
        raise ValueError("invalid expected commit")
    if archive.name != f"lightworld-connect-development-demo-only-{sha[:12]}.tar.gz":
        raise ValueError("unexpected archive name")
    if not archive.is_file() or archive.is_symlink() or not 0 < archive.stat().st_size <= MAX_ARCHIVE:
        raise ValueError("invalid compressed archive")
    if destination.exists() or destination.is_symlink():
        raise ValueError("destination must not exist")
    checksum = Path(str(archive) + ".sha256")
    sidecar = Path(str(archive) + ".manifest.json")
    for p in (checksum, sidecar):
        if not p.is_file() or p.is_symlink() or p.stat().st_size > 8192:
            raise ValueError("invalid sidecar")
    digest = hashlib.file_digest(archive.open("rb"), "sha256").hexdigest()
    if checksum.read_text().strip() != f"{digest}  {archive.name}":
        raise ValueError("archive checksum mismatch")
    expected = dict(schemaVersion=1, application="lightworld-connect",
        artifactKind="development-demo-only", sourceSha=sha, demoMode=True,
        productionAllowed=False, networkActivationAllowed=False,
        paymentCaptureAllowed=False, esimDispatchAllowed=False)
    if json.loads(sidecar.read_text()) != expected:
        raise ValueError("manifest mismatch")
    if not hasattr(tarfile, "data_filter"):
        raise RuntimeError("Python tar data filter unavailable")
    with tarfile.open(archive, "r:gz") as bundle:
        seen = set()
        total = 0
        for member in bundle:
            path = PurePosixPath(member.name)
            if path.is_absolute() or ".." in path.parts or "\\" in member.name or any(ord(c)<32 or ord(c)==127 for c in member.name):
                raise ValueError("unsafe archive path")
            if any(p.startswith(".env") or p in (".git",".ssh",".npmrc") for p in path.parts):
                raise ValueError("private file prohibited")
            key = str(path)
            if key in seen or len(seen) >= MAX_MEMBERS:
                raise ValueError("duplicate or excessive archive members")
            seen.add(key)
            if not (member.isfile() or member.isdir() or member.issym() or member.islnk()):
                raise ValueError("unsupported archive member")
            if member.isfile():
                total += member.size
                if total > MAX_UNPACKED:
                    raise ValueError("unpacked size limit exceeded")
        if not {"server.js", "RELEASE_MANIFEST.json"}.issubset(seen):
            raise ValueError("runtime entrypoints missing")
        destination.mkdir(mode=0o700)
        # The caller owns the empty staging parent and removes only its own
        # failed staging area; extraction never overlays a previous release.
        bundle.extractall(destination, filter="data")
    root = destination.resolve()
    for p in destination.rglob("*"):
        if p.is_symlink():
            target = p.resolve(strict=True)
            if not target.is_relative_to(root):
                raise ValueError("external runtime symlink")
    for rel in ("server.js", "RELEASE_MANIFEST.json", ".next/server", ".next/static"):
        p = destination / rel
        if not p.exists() or p.is_symlink():
            raise ValueError("required runtime component missing")
    if json.loads((destination / "RELEASE_MANIFEST.json").read_text()) != expected:
        raise ValueError("embedded manifest mismatch")
    print(f"Verified and extracted restricted runtime {sha}; {total} unpacked bytes")

if __name__ == "__main__":
    if len(sys.argv) != 4:
        raise SystemExit("Usage: safe-runtime-extract.py ARCHIVE EXACT_SHA NEW_DESTINATION")
    verify_and_extract(*sys.argv[1:])
