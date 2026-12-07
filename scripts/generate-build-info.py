#!/usr/bin/env python3
"""Generate and optionally RSA-2048 sign webroot/js/build-info.js for staged packages.

Called by scripts/build-android-module.sh against the temporary staging directory
AFTER demo code stripping and binary compilation so all packaged file SHA-256
digests are final.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import pathlib
import re
import subprocess
import sys
import tempfile

EXPECTED_PUBLIC_MODULUS_HEX = (
    "ee0474db019ba14c429b460581bb353fe49c2b9697d231a7122a7506eb560ff5"
    "bda56ea31411ab944fa93a50f7033d2f28a13e21394ab0e6ad3e9a9012c75dd0"
    "0d984867fd517f42098bdd11382acd240c70f1a14ee8fde23bed398168a04d42"
    "170f2f31e7797e476d193eff17a22aad4d64b2cdd90235f79133f6b73d9fc64e"
    "870a335d1dd21fdc3815b86173b0573e8676a2833fdfa362fe886e7d1167114c"
    "db194c82f199667e62f72a1bf8b23f9e643459c0b397cb64d960d4b99181c74b"
    "3ec8a17e3d049c79b3619c2c97af182036af4e717ea4ab875585d1c5228a300d"
    "f614fafff79d1b8e38f9c093496df847621d8a527296fae1bd6503c4237d6bed"
)
VALID_CHANNELS = ("release", "prerelease", "ci", "local")


def sha256_file(path: pathlib.Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        while True:
            chunk = f.read(65536)
            if not chunk:
                break
            h.update(chunk)
    return h.hexdigest()


def parse_module_prop(prop_path: pathlib.Path) -> tuple[str, int]:
    version = ""
    version_code = 0
    for raw in prop_path.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        k = k.strip()
        v = v.strip()
        if k == "version":
            version = v
        elif k == "versionCode" and v.isdigit():
            version_code = int(v)
    if not version or version_code <= 0:
        raise SystemExit(
            f"[generate-build-info] Missing valid version/versionCode in {prop_path}"
        )
    return version, version_code


def resolve_git_commit(repo_root: pathlib.Path) -> str:
    env_sha = (
        os.environ.get("BOOTVINE_BUILD_COMMIT", "").strip()
        or os.environ.get("GITHUB_SHA", "").strip()
    )
    if re.fullmatch(r"[0-9a-fA-F]{7,40}", env_sha):
        return env_sha[:7].lower()
    proc = subprocess.run(
        ["git", "rev-parse", "--short=7", "HEAD"],
        cwd=str(repo_root),
        text=True,
        capture_output=True,
    )
    if proc.returncode == 0:
        cand = proc.stdout.strip().lower()
        if re.fullmatch(r"[0-9a-f]{7,12}", cand):
            return cand
    return "unknown"


def build_canonical_message(
    channel: str,
    version: str,
    version_code: int,
    commit: str,
    bins: list[str],
    files: dict[str, str],
) -> bytes:
    lines = [
        "bootvine-build-v1",
        f"channel={channel}",
        f"version={version}",
        f"version_code={version_code}",
        f"commit={commit}",
        f"bins={','.join(bins)}",
    ]
    for rel_path in sorted(files.keys()):
        lines.append(f"file:{rel_path}={files[rel_path]}")
    return "\n".join(lines).encode("utf-8")


def sign_canonical_message(message: bytes, pem_text: str) -> str:
    with tempfile.TemporaryDirectory(prefix="bootvine-sign-") as tmpdir:
        key_path = pathlib.Path(tmpdir) / "sign.pem"
        msg_path = pathlib.Path(tmpdir) / "payload.txt"
        key_path.write_text(pem_text.strip() + "\n", encoding="utf-8", newline="\n")
        os.chmod(key_path, 0o600)
        msg_path.write_bytes(message)

        mod_proc = subprocess.run(
            ["openssl", "rsa", "-in", str(key_path), "-modulus", "-noout"],
            text=True,
            capture_output=True,
        )
        if mod_proc.returncode != 0 or "=" not in mod_proc.stdout:
            raise SystemExit(
                f"[generate-build-info] Invalid RSA signing key provided: {(mod_proc.stderr or '').strip()}"
            )
        actual_mod = mod_proc.stdout.strip().split("=", 1)[1].strip().lower()
        if actual_mod != EXPECTED_PUBLIC_MODULUS_HEX:
            raise SystemExit(
                "[generate-build-info] Signing key modulus does not match the official embedded public key!"
            )

        sig_proc = subprocess.run(
            ["openssl", "dgst", "-sha256", "-sign", str(key_path), str(msg_path)],
            capture_output=True,
        )
        if sig_proc.returncode != 0 or len(sig_proc.stdout) != 256:
            raise SystemExit(
                f"[generate-build-info] openssl dgst -sign failed (len={len(sig_proc.stdout)}): "
                f"{sig_proc.stderr.decode('utf-8', errors='replace').strip()}"
            )
        return sig_proc.stdout.hex()


def main() -> int:
    parser = argparse.ArgumentParser(description="Generate staged webroot/js/build-info.js")
    parser.add_argument("--stage-dir", required=True, help="Path to staged module root")
    parser.add_argument("--repo-root", required=True, help="Path to repository root")
    parser.add_argument(
        "--bin",
        action="append",
        dest="bins",
        default=[],
        help="Path to compiled bootvine-android ELF binary (pass once per ABI)",
    )
    args = parser.parse_args()

    stage_dir = pathlib.Path(args.stage_dir).resolve()
    repo_root = pathlib.Path(args.repo_root).resolve()
    if not stage_dir.is_dir():
        raise SystemExit(f"[generate-build-info] Stage directory not found: {stage_dir}")
    if not args.bins:
        raise SystemExit("[generate-build-info] At least one --bin ELF path is required")

    raw_channel = os.environ.get("BOOTVINE_BUILD_CHANNEL", "").strip().lower()
    if not raw_channel:
        raw_channel = (
            "ci"
            if os.environ.get("GITHUB_ACTIONS", "").strip().lower() == "true"
            else "local"
        )
    if raw_channel not in VALID_CHANNELS:
        raise SystemExit(
            f"[generate-build-info] Unsupported BOOTVINE_BUILD_CHANNEL={raw_channel!r}; "
            f"expected one of {VALID_CHANNELS}"
        )

    require_sig = os.environ.get("BOOTVINE_REQUIRE_SIGNATURE", "0").strip() in (
        "1",
        "true",
        "yes",
    )

    version, version_code = parse_module_prop(stage_dir / "module.prop")
    commit = resolve_git_commit(repo_root)

    bin_hashes = sorted({sha256_file(pathlib.Path(b).resolve()) for b in args.bins})

    tracked_files: dict[str, str] = {}
    for core_rel in (
        "module.prop",
        "post-fs-data.sh",
        "action.sh",
        "bin/bootvine-surface.jar",
        "fonts/bootvine-mono.ttf",
    ):
        p = stage_dir / core_rel
        if not p.is_file():
            raise SystemExit(f"[generate-build-info] Missing staged core file: {p}")
        tracked_files[core_rel] = sha256_file(p)

    webroot_dir = stage_dir / "webroot"
    out_js_path = (webroot_dir / "js" / "build-info.js").resolve()
    for p in sorted(webroot_dir.rglob("*")):
        if not p.is_file() or p.resolve() == out_js_path:
            continue
        rel = p.relative_to(stage_dir).as_posix()
        tracked_files[rel] = sha256_file(p)

    pem_text = os.environ.get("BOOTVINE_BUILD_SIGN_KEY", "").strip()
    if not pem_text:
        key_file = os.environ.get("BOOTVINE_BUILD_SIGN_KEY_FILE", "").strip()
        if key_file:
            kp = pathlib.Path(key_file)
            if not kp.is_file():
                raise SystemExit(
                    f"[generate-build-info] BOOTVINE_BUILD_SIGN_KEY_FILE not found: {kp}"
                )
            pem_text = kp.read_text(encoding="utf-8").strip()

    signature_hex = ""
    if pem_text:
        canonical = build_canonical_message(
            raw_channel, version, version_code, commit, bin_hashes, tracked_files
        )
        signature_hex = sign_canonical_message(canonical, pem_text)
    elif require_sig:
        raise SystemExit(
            "::error::Missing BOOTVINE_BUILD_SIGN_KEY! Official Release / Pre-release "
            "builds require repository secret BOOTVINE_BUILD_SIGN_KEY (see docs/GOVERNANCE.md)."
        )

    payload = {
        "schema": 1,
        "channel": raw_channel,
        "version": version,
        "versionCode": version_code,
        "commit": commit,
        "bins": bin_hashes,
        "files": tracked_files,
        "signature": signature_hex,
    }
    js_source = (
        "window.BootvineBuildInfo="
        + json.dumps(payload, ensure_ascii=True, separators=(",", ":"), sort_keys=True)
        + ";\n"
    )
    out_js_path.parent.mkdir(parents=True, exist_ok=True)
    out_js_path.write_text(js_source, encoding="utf-8", newline="\n")

    sig_state = "signed (RSA-2048)" if signature_hex else "unsigned (local/unofficial)"
    print(
        f"[generate-build-info] channel={raw_channel}, version={version} ({version_code}), "
        f"commit={commit}, files={len(tracked_files)}, bins={len(bin_hashes)}, {sig_state}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
