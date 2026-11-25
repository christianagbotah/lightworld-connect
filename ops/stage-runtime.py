#!/usr/bin/env python3
"""Stage a verified runtime in a new immutable SHA directory; never switch services."""
import importlib.util
import os
from pathlib import Path
import re
import sys
import tempfile

spec = importlib.util.spec_from_file_location("extractor", Path(__file__).with_name("safe-runtime-extract.py"))
extractor = importlib.util.module_from_spec(spec)
spec.loader.exec_module(extractor)

def stage(archive, sha, releases, maximum=2):
    if not re.fullmatch(r"[0-9a-f]{40}", sha):
        raise ValueError("invalid source SHA")
    releases = Path(releases)
    if not releases.is_absolute() or releases.resolve() != releases:
        raise ValueError("release directory must be absolute and non-symlink")
    if not releases.parent.is_dir():
        raise ValueError("release parent missing")
    if not releases.exists():
        releases.mkdir(mode=0o700)
    if releases.is_symlink() or not releases.is_dir() or releases.stat().st_uid != os.getuid():
        raise ValueError("unexpected release directory ownership or type")
    entries = list(releases.iterdir())
    if any(p.is_symlink() or not p.is_dir() or not re.fullmatch(r"[0-9a-f]{40}", p.name) for p in entries):
        raise ValueError("unrecognized release entry")
    target = releases / sha
    if target.exists() or target.is_symlink():
        raise ValueError("release already staged")
    if maximum not in (1, 2) or len(entries) >= maximum:
        raise ValueError("runtime slot limit reached")
    # The enclosing operator holds the shared deployment lock. Both temporary
    # and final paths are on the same filesystem; only our own temp is cleaned.
    with tempfile.TemporaryDirectory(prefix=".stage-", dir=releases) as temp:
        candidate = Path(temp) / sha
        extractor.verify_and_extract(archive, sha, candidate)
        if target.exists() or target.is_symlink():
            raise ValueError("destination appeared during staging")
        candidate.rename(target)
    print("STAGED: " + str(target))
    return target

if __name__ == "__main__":
    if len(sys.argv) != 5:
        raise SystemExit("Usage: stage-runtime.py ARCHIVE SHA RELEASE_DIRECTORY MAX_MANAGED_SLOTS")
    stage(*sys.argv[1:4], maximum=int(sys.argv[4]))
