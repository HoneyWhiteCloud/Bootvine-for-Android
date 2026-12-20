#!/usr/bin/env python3
"""Byte-level ZIP integrity, Unix 0755 permission, zero-CRLF & demo-strip verifier.

Inspects packaged Bootvine KernelSU / APatch / Magisk module ZIPs directly via
Python's zipfile module:
  1. Verifies CRC integrity (testzip() is None) and required archive entries
  2. Verifies Unix mode bits via (external_attr >> 16) & 0o777 == 0o755 on:
       - bin/*
       - *.sh
       - META-INF/com/google/android/update-binary
  3. Verifies zero CR (0x0D / '\\r') bytes across all scripts, module.prop,
     config.toml, updater-script, target_arch, and webroot text assets
  4. Verifies zero browser demo code leakage in webroot/*
"""

from __future__ import annotations

import argparse
import pathlib
import re
import stat
import sys
import tempfile
import unittest
import zipfile
from typing import Sequence

COMMON_REQUIRED_ENTRIES: tuple[str, ...] = (
    "module.prop",
    "config.toml",
    "skip_mount",
    "customize.sh",
    "post-fs-data.sh",
    "action.sh",
    "META-INF/com/google/android/update-binary",
    "META-INF/com/google/android/updater-script",
    "bin/bootvine-surface.jar",
    "fonts/bootvine-mono.ttf",
    "webroot/index.html",
    "webroot/app.js",
    "webroot/js/build-info.js",
)

UNIVERSAL_ABI_BINS: tuple[str, ...] = (
    "bin/arm64/bootvine-android",
    "bin/arm/bootvine-android",
    "bin/x64/bootvine-android",
    "bin/x86/bootvine-android",
)

SINGLE_ABI_REQUIRED: tuple[str, ...] = (
    "bin/bootvine-android",
    "bin/target_arch",
)

CRLF_CHECK_EXACT: set[str] = {
    "module.prop",
    "config.toml",
    "META-INF/com/google/android/update-binary",
    "META-INF/com/google/android/updater-script",
    "bin/target_arch",
}

WEBROOT_TEXT_SUFFIXES: tuple[str, ...] = (
    ".html",
    ".js",
    ".css",
    ".json",
    ".svg",
    ".txt",
    ".toml",
)

FORBIDDEN_DEMO_TOKENS: tuple[bytes, ...] = (
    b"buildDemoMockReport",
    b"buildDemoBootReport",
    b"demoBanner",
    b"demo_banner",
    b"toast_demo_preview",
    b"@DEMO_START",
    b"@DEMO_END",
)


def _normalize_entry_name(raw_name: str) -> str:
    name = raw_name
    while name.startswith("./"):
        name = name[2:]
    return name


def _requires_exec_0755(norm_name: str, is_dir: bool) -> bool:
    if is_dir:
        return norm_name == "bin" or norm_name.startswith("bin/")
    return (
        norm_name.startswith("bin/")
        or norm_name.endswith(".sh")
        or norm_name == "META-INF/com/google/android/update-binary"
    )


def _requires_zero_cr(norm_name: str, is_dir: bool) -> bool:
    if is_dir:
        return False
    if norm_name in CRLF_CHECK_EXACT or norm_name.endswith(".sh"):
        return True
    if norm_name.startswith("webroot/") and norm_name.lower().endswith(WEBROOT_TEXT_SUFFIXES):
        return True
    return False


def verify_zip_archive(zip_path: pathlib.Path) -> list[str]:
    """Return list of error strings (empty list means archive passed all checks)."""
    errors: list[str] = []
    if not zip_path.is_file() or zip_path.stat().st_size == 0:
        return [f"{zip_path}: missing or empty ZIP archive"]

    with zipfile.ZipFile(zip_path, "r") as zf:
        bad_member = zf.testzip()
        if bad_member is not None:
            errors.append(f"{zip_path}: CRC integrity check failed on entry {bad_member!r}")
            return errors

        infos = zf.infolist()
        file_entries: set[str] = set()
        for info in infos:
            norm = _normalize_entry_name(info.filename)
            if not norm or norm == ".":
                continue
            if norm.startswith("/") or ".." in pathlib.PurePosixPath(norm).parts:
                errors.append(f"{zip_path}: unsafe archive entry path {info.filename!r}")
                continue
            is_dir = info.is_dir() or norm.endswith("/")
            clean_name = norm.rstrip("/")
            if not is_dir:
                file_entries.add(clean_name)

            # 1. Verify Unix 0755 executable bits via external_attr >> 16
            if _requires_exec_0755(clean_name, is_dir):
                unix_mode = (info.external_attr >> 16) & 0o777
                if unix_mode != 0o755:
                    errors.append(
                        f"{zip_path}: entry {info.filename!r} has Unix mode {oct(unix_mode)} "
                        "(expected 0o755 from external_attr >> 16)"
                    )

            if is_dir:
                continue

            raw_bytes = zf.read(info)

            # 2. Verify zero CR (\r) bytes in all text scripts, configs & webroot text assets
            if _requires_zero_cr(clean_name, is_dir=False) and b"\r" in raw_bytes:
                errors.append(
                    f"{zip_path}: entry {info.filename!r} contains CR (0x0D / CRLF) bytes"
                )

            # 3. Verify zero demo code leakage inside webroot/*
            if clean_name == "webroot/js/demo-data.js":
                errors.append(f"{zip_path}: archive still ships forbidden {clean_name}")
            elif clean_name.startswith("webroot/"):
                for token in FORBIDDEN_DEMO_TOKENS:
                    if token in raw_bytes:
                        errors.append(
                            f"{zip_path}: {clean_name} contains unstripped browser demo token "
                            f"{token.decode('ascii', errors='replace')!r}"
                        )

        # 4. Verify required entries exist
        for req in COMMON_REQUIRED_ENTRIES:
            if req not in file_entries:
                errors.append(f"{zip_path}: missing required entry {req!r}")

        name_lower = zip_path.name.lower()
        is_universal = (
            name_lower.endswith("-universal.zip")
            or bool(re.match(r"^bootvine-\d+-.*\.zip$", name_lower))
            or ("bin/arm64/bootvine-android" in file_entries)
        )
        abi_required = UNIVERSAL_ABI_BINS if is_universal else SINGLE_ABI_REQUIRED
        for req in abi_required:
            if req not in file_entries:
                errors.append(f"{zip_path}: missing required ABI entry {req!r}")

    return errors


# ==============================================================================
# Built-in Unit Self-Test Suite (--self-test)
# ==============================================================================


def _make_test_zip(
    path: pathlib.Path,
    universal: bool = True,
    mode_overrides: dict[str, int] | None = None,
    content_overrides: dict[str, bytes] | None = None,
    extra_entries: dict[str, tuple[bytes, int]] | None = None,
) -> None:
    modes = mode_overrides or {}
    contents = content_overrides or {}
    entries: dict[str, tuple[bytes, int]] = {
        "module.prop": (b"id=bootvine\nversion=v0.3.3\nversionCode=3039000\n", 0o644),
        "config.toml": (b"[general]\ntheme = \"tokyo-night\"\n", 0o644),
        "skip_mount": (b"", 0o644),
        "customize.sh": (b"SKIPUNZIP=1\n", 0o755),
        "post-fs-data.sh": (b"#!/system/bin/sh\nexit 0\n", 0o755),
        "action.sh": (b"#!/system/bin/sh\nexit 0\n", 0o755),
        "META-INF/com/google/android/update-binary": (b"#!/sbin/sh\nexit 0\n", 0o755),
        "META-INF/com/google/android/updater-script": (b"#MAGISK\n", 0o644),
        "bin/bootvine-surface.jar": (b"PK\x03\x04dex", 0o755),
        "fonts/bootvine-mono.ttf": (b"\x00\x01\x00\x00font\rbytes", 0o644),
        "webroot/index.html": (b"<!DOCTYPE html><html></html>\n", 0o644),
        "webroot/app.js": (b"console.log('bootvine');\n", 0o644),
        "webroot/js/build-info.js": (b"window.BootvineBuildInfo={};\n", 0o644),
    }
    if universal:
        for b in UNIVERSAL_ABI_BINS:
            entries[b] = (b"\x7fELF\r\n", 0o755)
    else:
        entries["bin/bootvine-android"] = (b"\x7fELF\r\n", 0o755)
        entries["bin/target_arch"] = (b"arm64\n", 0o755)

    if extra_entries:
        entries.update(extra_entries)

    with zipfile.ZipFile(path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for rel, (data, default_mode) in entries.items():
            raw = contents.get(rel, data)
            mode = modes.get(rel, default_mode)
            zi = zipfile.ZipInfo(rel)
            zi.create_system = 3  # Unix
            zi.external_attr = (stat.S_IFREG | mode) << 16
            zf.writestr(zi, raw)


class VerifyModuleZipSelfTest(unittest.TestCase):
    def test_valid_universal_and_single_abi_archives_pass(self) -> None:
        with tempfile.TemporaryDirectory(prefix="bv-zip-test-") as td:
            uni = pathlib.Path(td) / "bootvine-android-v0.3.3-universal.zip"
            single = pathlib.Path(td) / "bootvine-android-v0.3.3-arm64-v8a.zip"
            _make_test_zip(uni, universal=True)
            _make_test_zip(single, universal=False)
            self.assertEqual(verify_zip_archive(uni), [])
            self.assertEqual(verify_zip_archive(single), [])

    def test_non_executable_modes_fail(self) -> None:
        with tempfile.TemporaryDirectory(prefix="bv-zip-test-") as td:
            for target in (
                "bin/arm64/bootvine-android",
                "bin/bootvine-surface.jar",
                "post-fs-data.sh",
                "action.sh",
                "META-INF/com/google/android/update-binary",
            ):
                with self.subTest(target=target):
                    z = pathlib.Path(td) / f"bad-mode-{target.replace('/', '_')}-universal.zip"
                    _make_test_zip(z, universal=True, mode_overrides={target: 0o644})
                    errs = verify_zip_archive(z)
                    self.assertTrue(
                        any("0o644" in e and target in e for e in errs),
                        f"Expected 0o644 error for {target}, got {errs}",
                    )

    def test_crlf_bytes_fail_for_scripts_configs_and_webroot(self) -> None:
        with tempfile.TemporaryDirectory(prefix="bv-zip-test-") as td:
            for target in (
                "module.prop",
                "config.toml",
                "customize.sh",
                "action.sh",
                "META-INF/com/google/android/update-binary",
                "webroot/app.js",
            ):
                with self.subTest(target=target):
                    z = pathlib.Path(td) / f"bad-crlf-{target.replace('/', '_')}-universal.zip"
                    _make_test_zip(z, universal=True, content_overrides={target: b"line1\r\nline2\n"})
                    errs = verify_zip_archive(z)
                    self.assertTrue(
                        any("CR" in e and target in e for e in errs),
                        f"Expected CR error for {target}, got {errs}",
                    )

    def test_demo_leakage_fails(self) -> None:
        with tempfile.TemporaryDirectory(prefix="bv-zip-test-") as td:
            z1 = pathlib.Path(td) / "bad-demo-token-universal.zip"
            _make_test_zip(
                z1,
                universal=True,
                content_overrides={"webroot/app.js": b"function buildDemoMockReport(){}\n"},
            )
            self.assertTrue(any("buildDemoMockReport" in e for e in verify_zip_archive(z1)))

            z2 = pathlib.Path(td) / "bad-demo-file-universal.zip"
            _make_test_zip(
                z2,
                universal=True,
                extra_entries={"webroot/js/demo-data.js": (b"export {};\n", 0o644)},
            )
            self.assertTrue(any("demo-data.js" in e for e in verify_zip_archive(z2)))


def run_self_test() -> int:
    suite = unittest.defaultTestLoader.loadTestsFromTestCase(VerifyModuleZipSelfTest)
    result = unittest.TextTestRunner(verbosity=2).run(suite)
    return 0 if result.wasSuccessful() else 1


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Verify Bootvine module ZIP Unix 0755 permissions, LF line endings & layout"
    )
    parser.add_argument("--self-test", action="store_true", help="Run built-in unit self-test suite")
    parser.add_argument("zips", nargs="*", help="Module ZIP paths to verify")
    args = parser.parse_args(argv)

    if args.self_test:
        return run_self_test()
    if not args.zips:
        parser.error("Provide at least one ZIP path or --self-test")

    all_errors: list[str] = []
    for raw in args.zips:
        p = pathlib.Path(raw)
        errs = verify_zip_archive(p)
        if errs:
            all_errors.extend(errs)
        else:
            print(f"[verify-module-zip] OK: {p} (CRC, layout, 0755 Unix bits, zero-CR, demo-free)")

    if all_errors:
        for err in all_errors:
            print(f"::error::{err}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
