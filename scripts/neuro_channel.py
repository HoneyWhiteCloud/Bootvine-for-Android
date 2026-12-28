#!/usr/bin/env python3
"""Neuro-Channel Release Spec resolver, 32-bit versionCode engine & immutable publisher.

Single source of truth for Bootvine for Android release workflows:
  - Six-channel mapping (A / C / M / D / E / S) with zero initial-letter collisions
  - Monotonic 32-bit wide-slot versionCode calculation:
      maj * 100_000_000 + minor * 1_000_000 + pat * 10_000 + offset
  - Strict SemVer validation and forbidden spelling / tag interception
  - Automatic channel resolution (explicit -> annotated tag -> CHANGELOG -> lts/* -> default)
  - Pure-English release title formatting & fallback risk/hotfix callout injection
  - Rolling [M] Melatonin (Nightly) / [C] Cortisol (Canary) idle-skip & tag calculation
  - Atomic GitHub Immutable Release publisher (draft -> upload -> verify -> publish)
"""

from __future__ import annotations

import argparse
import dataclasses
import datetime
import hashlib
import json
import os
import pathlib
import re
import subprocess
import sys
import tempfile
import time
import unittest
import urllib.error
import urllib.parse
import urllib.request
from typing import Any, Mapping, Sequence

PROJECT_NAME = "Bootvine for Android"
REPO_SLUG_DEFAULT = "HoneyWhiteCloud/Bootvine-for-Android"
INT32_MAX = 2_147_483_647
# Date-slot epoch for [C] (offset 1..3000) and [M] (offset 4000..6999).
# Covers 2026-01-01 through 2034-03-19 (~8.21 years).
# Epoch rollover plan: before 2034-03-19, advance EPOCH_DATE alongside a minor/major
# version bump — because `major*10^8 + minor*10^6` dominates the `0..9999` per-version
# offset, resetting EPOCH_DATE at a new `vX.Y.0` preserves strict global versionCode
# monotonicity with zero schema changes.
EPOCH_DATE = datetime.date(2026, 1, 1)
MAX_DATE_SPAN_DAYS = 3000  # 2026-01-01 through 2034-03-19 (~8.21 years)
UTC_PLUS_8 = datetime.timezone(datetime.timedelta(hours=8))
MAX_RELEASE_ASSET_BYTES = 100 * 1024 * 1024  # 100 MiB download ceiling
SHA256_DIGEST_RE = re.compile(r"^sha256:([0-9a-f]{64})$", re.IGNORECASE)

CHANNEL_SPECS: dict[str, dict[str, str]] = {
    "A": {"zh": "肾上腺素版", "en": "Adrenaline", "anchor": "Hotfix"},
    "C": {"zh": "皮质醇版", "en": "Cortisol", "anchor": "Canary"},
    "M": {"zh": "褪黑素版", "en": "Melatonin", "anchor": "Nightly"},
    "D": {"zh": "多巴胺版", "en": "Dopamine", "anchor": "Preview"},
    "E": {"zh": "内啡肽版", "en": "Endorphin", "anchor": "Stable"},
    "S": {"zh": "血清素版", "en": "Serotonin", "anchor": "LTS"},
}

CHANNEL_ALIASES: dict[str, str] = {
    "auto": "auto",
    "a": "A",
    "adrenaline": "A",
    "c": "C",
    "cortisol": "C",
    "m": "M",
    "melatonin": "M",
    "d": "D",
    "dopamine": "D",
    "e": "E",
    "endorphin": "E",
    "s": "S",
    "serotonin": "S",
}

FORBIDDEN_SEMVER_WORDS_RE = re.compile(
    r"(?:^|-|\.)(?:adrenaline|epinephrine|cortisol|melatonin|dopamine|endorphin|serotonin|"
    r"nightly|canary|hotfix|lts|stable|preview)(?:$|-|\.)",
    re.IGNORECASE,
)
EPINEPHRINE_RE = re.compile(r"epinephrine", re.IGNORECASE)
SEMVER_BASE_RE = re.compile(
    r"^v(?P<maj>0|[1-9]\d*)\.(?P<min>0|[1-9]\d*)\.(?P<pat>0|[1-9]\d*)"
    r"(?:-(?P<pre_tail>[0-9A-Za-z.-]+))?$"
)
CANARY_TAIL_RE = re.compile(r"^alpha\.0\.(?P<date>\d{8})$")
NIGHTLY_TAIL_RE = re.compile(r"^alpha\.(?P<date>\d{8})$")
ALPHA_TAIL_RE = re.compile(r"^alpha(?:\.(?P<num>[1-9]\d{0,2}))?$")
BETA_TAIL_RE = re.compile(r"^beta(?:\.(?P<num>[1-9]\d{0,2}))?$")
RC_TAIL_RE = re.compile(r"^rc(?:\.(?P<num>[1-9]\d{0,2}))?$")
BADGE_RE = re.compile(r"\[([ACMDES])\]")


class NeuroChannelError(ValueError):
    """Raised on any Neuro-Channel / SemVer / versionCode policy violation."""


@dataclasses.dataclass(frozen=True)
class ParsedTag:
    tag: str
    major: int
    minor: int
    patch: int
    kind: str  # "final" | "canary" | "nightly" | "alpha" | "beta" | "rc"
    offset: int
    version_code: int
    is_prerelease: bool
    default_channel: str
    prerelease_num: int | None = None
    build_date: datetime.date | None = None


@dataclasses.dataclass(frozen=True)
class ResolvedChannel:
    channel: str
    anchor: str
    title: str
    heading_suffix: str
    is_prerelease: bool
    is_hotfix: bool


def validate_no_forbidden_terms(text: str, context: str = "input") -> None:
    if text and EPINEPHRINE_RE.search(text):
        raise NeuroChannelError(
            f"Forbidden spelling 'Epinephrine' detected in {context}: "
            "must use 'Adrenaline' to avoid initial-letter collision with [E] Endorphin."
        )


def normalize_channel_input(raw: str | None) -> str:
    cleaned = (raw or "").strip()
    if not cleaned:
        return "auto"
    validate_no_forbidden_terms(cleaned, "channel input")
    key = cleaned.lower()
    if key not in CHANNEL_ALIASES:
        raise NeuroChannelError(
            f"Unsupported channel {raw!r}. Expected 'auto', one of A/C/M/D/E/S, "
            "or adrenaline/cortisol/melatonin/dopamine/endorphin/serotonin."
        )
    return CHANNEL_ALIASES[key]


def parse_build_date(date_str: str, tag: str) -> tuple[datetime.date, int]:
    try:
        dt = datetime.date(int(date_str[0:4]), int(date_str[4:6]), int(date_str[6:8]))
    except ValueError as exc:
        raise NeuroChannelError(
            f"Invalid calendar date {date_str!r} in tag {tag!r}: {exc}"
        ) from exc
    delta = (dt - EPOCH_DATE).days
    if not (0 <= delta < MAX_DATE_SPAN_DAYS):
        max_date = EPOCH_DATE + datetime.timedelta(days=MAX_DATE_SPAN_DAYS - 1)
        raise NeuroChannelError(
            f"Date {dt.isoformat()} in tag {tag!r} is outside the supported "
            f"3000-day slot window ({EPOCH_DATE.isoformat()} .. {max_date.isoformat()})."
        )
    return dt, delta


def parse_semver_tag(tag: str) -> ParsedTag:
    cleaned = (tag or "").strip()
    if not cleaned:
        raise NeuroChannelError("Tag must not be empty.")
    validate_no_forbidden_terms(cleaned, f"tag {cleaned!r}")

    if cleaned.lower() in ("nightly", "canary"):
        raise NeuroChannelError(
            f"Rolling tag {cleaned!r} is incompatible with SemVer & Immutable Releases; "
            "use vX.Y.Z-alpha.YYYYMMDD ([M]) or vX.Y.Z-alpha.0.YYYYMMDD ([C])."
        )

    m = SEMVER_BASE_RE.match(cleaned)
    if not m:
        if FORBIDDEN_SEMVER_WORDS_RE.search(cleaned):
            raise NeuroChannelError(
                f"Tag {cleaned!r} embeds a Neuro-Channel / rolling identifier that breaks "
                "standard SemVer ordering. Use strict SemVer tags (vX.Y.Z, "
                "vX.Y.Z-alpha.N, vX.Y.Z-beta.N, vX.Y.Z-rc.N, vX.Y.Z-alpha.YYYYMMDD, "
                "or vX.Y.Z-alpha.0.YYYYMMDD)."
            )
        raise NeuroChannelError(
            f"Unsupported tag format {cleaned!r}. Expected strict SemVer "
            "vX.Y.Z or vX.Y.Z-(alpha|beta|rc)[.N] / -alpha.YYYYMMDD / -alpha.0.YYYYMMDD."
        )

    maj = int(m.group("maj"))
    minor = int(m.group("min"))
    pat = int(m.group("pat"))
    pre_tail = m.group("pre_tail")

    if maj > 20 or minor > 99 or pat > 99:
        raise NeuroChannelError(
            f"Tag {cleaned!r} exceeds 32-bit versionCode slot bounds "
            f"(major <= 20, minor <= 99, patch <= 99; got {maj}.{minor}.{pat})."
        )

    if pre_tail is None:
        kind = "final"
        offset = 9000
        is_prerelease = False
        default_channel = "E"
        prenum = None
        build_date = None
    else:
        if FORBIDDEN_SEMVER_WORDS_RE.search(pre_tail):
            raise NeuroChannelError(
                f"Tag {cleaned!r} contains forbidden Neuro-Channel / rolling identifier "
                f"in pre-release segment {pre_tail!r}, which breaks SemVer precedence."
            )
        cm = CANARY_TAIL_RE.match(pre_tail)
        nm = NIGHTLY_TAIL_RE.match(pre_tail)
        am = ALPHA_TAIL_RE.match(pre_tail)
        bm = BETA_TAIL_RE.match(pre_tail)
        rm = RC_TAIL_RE.match(pre_tail)

        if cm:
            build_date, day_delta = parse_build_date(cm.group("date"), cleaned)
            kind = "canary"
            offset = 1 + day_delta  # 1..3000
            is_prerelease = True
            default_channel = "C"
            prenum = None
        elif nm:
            build_date, day_delta = parse_build_date(nm.group("date"), cleaned)
            kind = "nightly"
            offset = 4000 + day_delta  # 4000..6999
            is_prerelease = True
            default_channel = "M"
            prenum = None
        elif am:
            prenum = int(am.group("num") or "1")
            if not (1 <= prenum <= 999):
                raise NeuroChannelError(
                    f"Alpha sequence .{prenum} in {cleaned!r} must be between 1 and 999."
                )
            kind = "alpha"
            offset = 3000 + prenum  # 3001..3999
            is_prerelease = True
            default_channel = "A"
            build_date = None
        elif bm:
            prenum = int(bm.group("num") or "1")
            if not (1 <= prenum <= 999):
                raise NeuroChannelError(
                    f"Beta sequence .{prenum} in {cleaned!r} must be between 1 and 999."
                )
            kind = "beta"
            offset = 7000 + prenum  # 7001..7999
            is_prerelease = True
            default_channel = "D"
            build_date = None
        elif rm:
            prenum = int(rm.group("num") or "1")
            if not (1 <= prenum <= 999):
                raise NeuroChannelError(
                    f"RC sequence .{prenum} in {cleaned!r} must be between 1 and 999."
                )
            kind = "rc"
            offset = 8000 + prenum  # 8001..8999
            is_prerelease = True
            default_channel = "D"
            build_date = None
        else:
            raise NeuroChannelError(
                f"Unsupported pre-release segment {pre_tail!r} in tag {cleaned!r}. "
                "Allowed: -alpha[.1..999], -beta[.1..999], -rc[.1..999], "
                "-alpha.YYYYMMDD ([M]), or -alpha.0.YYYYMMDD ([C])."
            )

    version_code = maj * 100_000_000 + minor * 1_000_000 + pat * 10_000 + offset
    if not (0 < version_code <= INT32_MAX):
        raise NeuroChannelError(
            f"Computed versionCode {version_code} for {cleaned!r} is out of signed 32-bit range."
        )

    return ParsedTag(
        tag=cleaned,
        major=maj,
        minor=minor,
        patch=pat,
        kind=kind,
        offset=offset,
        version_code=version_code,
        is_prerelease=is_prerelease,
        default_channel=default_channel,
        prerelease_num=prenum,
        build_date=build_date,
    )


def _validate_channel_kind_compat(channel: str, parsed: ParsedTag) -> None:
    allowed_kinds: dict[str, tuple[str, ...]] = {
        "E": ("final",),
        "S": ("final",),
        "D": ("beta", "rc"),
        "M": ("nightly",),
        "C": ("canary",),
        "A": ("final", "alpha", "beta", "rc"),
    }
    if parsed.kind not in allowed_kinds[channel]:
        raise NeuroChannelError(
            f"Channel [{channel}] ({CHANNEL_SPECS[channel]['en']}) is incompatible with "
            f"tag {parsed.tag!r} (parsed kind={parsed.kind!r}; allowed={allowed_kinds[channel]})."
        )


def extract_badge_from_text(text: str) -> str | None:
    if not text:
        return None
    for line in text.splitlines():
        stripped = line.strip()
        if not stripped:
            continue
        m = BADGE_RE.search(stripped)
        return m.group(1) if m else None
    return None


def format_channel_suffix(channel: str, anchor: str) -> str:
    spec = CHANNEL_SPECS[channel]
    return f"[{channel}] {spec['en']} ({anchor})"


def resolve_changelog_channel_suffix(version: str, release_name: str = "") -> str:
    """Normalize a version/release title into a pure-English CHANGELOG heading suffix."""
    cleaned_ver = (version or "").strip()
    cleaned_name = (release_name or "").strip()
    if cleaned_ver:
        try:
            parsed = parse_semver_tag(cleaned_ver)
            resolved = resolve_channel(
                parsed,
                requested_channel="auto",
                tag_message=cleaned_name,
            )
            return resolved.heading_suffix
        except NeuroChannelError:
            pass
    badge = extract_badge_from_text(cleaned_name)
    if badge and badge in CHANNEL_SPECS:
        anchor = CHANNEL_SPECS[badge]["anchor"]
        if badge == "A" and re.search(r"alpha", cleaned_name, re.IGNORECASE):
            anchor = "Alpha"
        return format_channel_suffix(badge, anchor)
    return format_channel_suffix("E", CHANNEL_SPECS["E"]["anchor"])


def format_release_title(
    tag: str, channel: str, anchor: str, project_name: str = PROJECT_NAME
) -> str:
    return f"{project_name} {tag} {format_channel_suffix(channel, anchor)}"


def resolve_channel(
    parsed: ParsedTag,
    requested_channel: str = "auto",
    tag_message: str = "",
    changelog_heading: str = "",
    is_lts_branch: bool = False,
) -> ResolvedChannel:
    validate_no_forbidden_terms(tag_message, "annotated tag message")
    validate_no_forbidden_terms(changelog_heading, "CHANGELOG.md heading")

    normalized = normalize_channel_input(requested_channel)
    if normalized != "auto":
        channel = normalized
        _validate_channel_kind_compat(channel, parsed)
    else:
        badge = extract_badge_from_text(tag_message)
        if not badge:
            badge = extract_badge_from_text(changelog_heading)
        if badge:
            _validate_channel_kind_compat(badge, parsed)
            channel = badge
        elif parsed.kind == "final":
            channel = "S" if is_lts_branch else "E"
        else:
            channel = parsed.default_channel

    if channel == "A":
        if parsed.kind in ("final", "beta", "rc"):
            anchor = "Hotfix"
            is_hotfix = True
        else:
            combined_hint = f"{tag_message}\n{changelog_heading}"
            if re.search(r"hotfix|热修|熱修", combined_hint, re.IGNORECASE):
                anchor = "Hotfix"
                is_hotfix = True
            else:
                anchor = "Alpha"
                is_hotfix = False
    else:
        anchor = CHANNEL_SPECS[channel]["anchor"]
        is_hotfix = False

    suffix = format_channel_suffix(channel, anchor)
    title = format_release_title(parsed.tag, channel, anchor)
    return ResolvedChannel(
        channel=channel,
        anchor=anchor,
        title=title,
        heading_suffix=suffix,
        is_prerelease=parsed.is_prerelease,
        is_hotfix=is_hotfix,
    )


def evaluate_sync_policy(
    channel: str,
    is_prerelease: bool,
    version_code: int,
    main_version_code: int,
    dry_run: bool,
) -> tuple[bool, bool]:
    """Return (is_legacy_maintenance, should_sync_update_json)."""
    if not dry_run and not is_prerelease and main_version_code > 0:
        if channel == "E" and version_code <= main_version_code:
            raise NeuroChannelError(
                f"[E] Stable release versionCode={version_code} must be strictly greater than "
                f"main update.json versionCode={main_version_code}."
            )
        if channel == "A" and version_code == main_version_code:
            raise NeuroChannelError(
                f"[A] Hotfix release versionCode={version_code} must not equal "
                f"main update.json versionCode={main_version_code}; increment patch version first."
            )

    is_legacy_maintenance = (
        (not is_prerelease)
        and (main_version_code > 0)
        and (version_code < main_version_code)
    )
    should_sync_update_json = (
        (not dry_run)
        and (not is_prerelease)
        and (channel in ("E", "A"))
        and (version_code > main_version_code)
    )
    return is_legacy_maintenance, should_sync_update_json


def check_downgrade_guard(
    candidate_version_code: int,
    current_version_code: int,
    release_name: str = "",
) -> tuple[bool, str]:
    """Return (allowed, reason). Blocks [S] LTS and any versionCode regression."""
    if "[S]" in (release_name or ""):
        return (
            False,
            f"Release {release_name!r} belongs to [S] Serotonin (LTS); "
            "skipping main update.json overwrite.",
        )
    if current_version_code > 0 and candidate_version_code < current_version_code:
        return (
            False,
            f"Downgrade guard triggered: candidate versionCode={candidate_version_code} "
            f"< current main update.json versionCode={current_version_code}; skipping.",
        )
    return True, "ok"


def validate_release_asset_metadata(
    asset: Mapping[str, Any],
    max_bytes: int = MAX_RELEASE_ASSET_BYTES,
) -> tuple[str, int, str]:
    """Validate GitHub Release asset URL, byte size cap, and sha256 API digest.

    Returns (download_url, expected_size, expected_sha256_lower).
    """
    name = str(asset.get("name") or "<unnamed>")
    url = str(asset.get("browser_download_url") or "").strip()
    parsed_url = urllib.parse.urlsplit(url)
    if parsed_url.scheme != "https" or not parsed_url.netloc:
        raise NeuroChannelError(
            f"Release asset {name!r} has non-HTTPS or invalid download URL: {url!r}."
        )

    size = asset.get("size")
    if (
        not isinstance(size, int)
        or isinstance(size, bool)
        or size <= 0
        or size > max_bytes
    ):
        raise NeuroChannelError(
            f"Release asset {name!r} size={size!r} is outside allowed bounds (1..={max_bytes} bytes)."
        )

    raw_digest = str(asset.get("digest") or "").strip()
    match = SHA256_DIGEST_RE.match(raw_digest)
    if not match:
        raise NeuroChannelError(
            f"Release asset {name!r} is missing a valid sha256:<64-hex> API digest ({raw_digest!r})."
        )
    return url, size, match.group(1).lower()


def verify_downloaded_release_asset(
    zip_bytes: bytes,
    expected_size: int,
    expected_sha256: str,
    asset_name: str = "",
    max_bytes: int = MAX_RELEASE_ASSET_BYTES,
) -> str:
    """Verify downloaded release ZIP fits within cap, matches API size, and matches SHA-256 digest."""
    label = asset_name or "<unnamed>"
    if len(zip_bytes) > max_bytes:
        raise NeuroChannelError(
            f"Downloaded release asset {label!r} exceeded maximum allowed size ({max_bytes} bytes)."
        )
    if len(zip_bytes) != expected_size:
        raise NeuroChannelError(
            f"Downloaded release asset {label!r} byte length ({len(zip_bytes)}) "
            f"does not match GitHub API size ({expected_size})."
        )
    actual_sha256 = hashlib.sha256(zip_bytes).hexdigest()
    if actual_sha256 != expected_sha256.lower():
        raise NeuroChannelError(
            f"Downloaded release asset {label!r} SHA-256 mismatch: "
            f"computed {actual_sha256} != expected {expected_sha256.lower()}."
        )
    return actual_sha256


def sanitize_version_for_asset(version: str) -> str:
    safe = re.sub(r"[^A-Za-z0-9._-]+", "_", version).strip("._-")[:64]
    return safe or "unknown"


def expected_asset_name(version_code: int, version: str, module_id: str = "bootvine") -> str:
    return f"{module_id}-{version_code}-{sanitize_version_for_asset(version)}.zip"


def build_fallback_callout(
    channel: str,
    anchor: str,
    parsed: ParsedTag | None = None,
    prev_tag: str = "",
) -> str:
    if channel == "C":
        return (
            "> [!CAUTION]\n"
            "> **皮质醇版 · Cortisol (Canary) 风险提示 / Bleeding-Edge Risk Notice**\n"
            "> 当前版本为最前沿金丝雀探雷构建，尚未经过完整冷启动回归验证，不建议主力设备直接刷入；"
            "升级或测试前请先备份模块配置（`/data/adb/modules/bootvine/config.toml`）并确认已掌握救砖恢复流程。\n"
            "> Bleeding-edge canary build without full cold-boot regression testing. "
            "Not recommended for daily-driver devices; back up `config.toml` and review rescue procedures before flashing."
        )
    if channel == "M":
        return (
            "> [!WARNING]\n"
            "> **褪黑素版 · Melatonin (Nightly) 风险提示 / Nightly Build Risk Notice**\n"
            "> 当前版本为 CI 夜间自动打包的每日构建版本，仅面向测试环境与前沿特性验证，不建议主力设备直接使用；"
            "刷入或升级前请做好 `config.toml` 配置备份。\n"
            "> Automated nightly CI build intended for testing and early verification. "
            "Not recommended for primary devices; back up `config.toml` before upgrading."
        )
    if channel == "D":
        return (
            "> [!IMPORTANT]\n"
            "> **多巴胺版 · Dopamine (Preview) 预览提示 / Preview Build Notice**\n"
            "> 当前版本为抢先体验预览版，基本可用但仍存在潜在兼容风险，不建议主力生产环境直接刷入；"
            "升级前请做好 `config.toml` 配置备份。\n"
            "> Preview release for early feature testing. Generally usable but may carry compatibility risks; "
            "avoid mission-critical daily drivers and back up `config.toml` before upgrading."
        )
    if channel == "A":
        if anchor == "Hotfix":
            if parsed is not None:
                line_prefix = f"v{parsed.major}.{parsed.minor}."
                if prev_tag and prev_tag.startswith(line_prefix):
                    affected_scope = prev_tag
                else:
                    affected_scope = f"v{parsed.major}.{parsed.minor}.x"
            else:
                affected_scope = prev_tag or "current release line"
            return (
                "> [!IMPORTANT]\n"
                "> **肾上腺素版 · Adrenaline (Hotfix) 紧急热修说明 / Emergency Hotfix Scope**\n"
                f"> 本版本为针对 `{affected_scope}` 基线的紧急热修复补丁，集中修复下方列出的关键崩溃、兼容性或安全问题，"
                "建议受影响版本用户尽快升级。\n"
                f"> Emergency hotfix patch for the `{affected_scope}` baseline addressing the critical crash, "
                "compatibility, or security issues listed below. Affected users should upgrade promptly."
            )
        return (
            "> [!WARNING]\n"
            "> **肾上腺素版 · Adrenaline (Alpha) 实验版本提示 / Experimental Alpha Notice**\n"
            "> 当前版本为早期实验原型构建，仅建议具备救砖经验的测试设备刷入；"
            "不建议主力设备直接使用，测试前请备份 `config.toml` 配置。\n"
            "> Early experimental alpha build intended for test devices only. "
            "Not recommended for daily drivers; back up `config.toml` before flashing."
        )
    return ""


# ==============================================================================
# Git & Repository Helpers
# ==============================================================================


def _run_git(repo_root: pathlib.Path, args: Sequence[str]) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        ["git", *args],
        cwd=str(repo_root),
        text=True,
        capture_output=True,
    )


def _git_commit_exists(repo_root: pathlib.Path, rev: str) -> bool:
    cleaned = (rev or "").strip()
    if not cleaned or set(cleaned) == {"0"}:
        return False
    return _run_git(repo_root, ["cat-file", "-e", f"{cleaned}^{{commit}}"]).returncode == 0


def _git_diff_names(repo_root: pathlib.Path, diff_spec: Sequence[str]) -> list[str] | None:
    proc = _run_git(repo_root, ["-c", "core.quotePath=false", "diff", "--name-only", *diff_spec])
    if proc.returncode != 0:
        return None
    return [line.strip() for line in proc.stdout.splitlines() if line.strip()]


def normalize_repo_relpath(raw_path: str) -> str:
    """Normalize a repository-relative path to POSIX slashes without leading './' or '/'."""
    cleaned = (raw_path or "").replace("\\", "/").strip()
    while cleaned.startswith("./"):
        cleaned = cleaned[2:]
    return cleaned.lstrip("/")


def _is_root_readme(path: str) -> bool:
    return path == "README.md" or (
        path.startswith("README_") and path.endswith(".md") and "/" not in path
    )


def is_non_module_change_path(raw_path: str) -> bool:
    """Return True if changing `raw_path` cannot alter the packaged Android module ZIP.

    Note: `webui/**` is packaged into `webroot/` inside the module ZIP, so `webui/**`
    returns False here (WebUI updates still qualify for scheduled [M] Nightly builds).
    """
    path = normalize_repo_relpath(raw_path)
    if not path:
        return False
    if _is_root_readme(path):
        return True
    if path in {
        "CHANGELOG.md",
        "LICENSE",
        "update.json",
        ".gitignore",
        ".gitattributes",
        ".clippy.toml",
        "scripts/neuro_channel.py",
        "scripts/verify-module-zip.py",
        "scripts/test-webui-contracts.mjs",
        "scripts/test-surface-host-jvm.sh",
    }:
        return True
    if path.startswith(("docs/", ".github/", "scripts/fixtures/")):
        return True
    return False


def has_rolling_module_changes(changed_paths: Sequence[str]) -> bool:
    """Return True when at least one changed path affects the packaged module (including WebUI)."""
    normalized = [normalize_repo_relpath(p) for p in changed_paths]
    return any(p and not is_non_module_change_path(p) for p in normalized)


def is_ci_android_build_skippable_path(raw_path: str) -> bool:
    """Return True if `raw_path` does not require Job 2 Android NDK cross-compile & ZIP artifacts.

    - `webui/**` and `scripts/test-webui-contracts.mjs` are already typechecked, built with
      `STRIP_WEBUI_DEMO=1`, bundle-checked, and contract-tested in Job 1 (`lint-and-test`).
    - `docs/STORE.md` and `module.yaml` intentionally return False so Job 2's KernelSU store
      validator still runs whenever store metadata changes.
    - `.github/workflows/**` intentionally returns False so CI workflow changes run end-to-end.
    """
    path = normalize_repo_relpath(raw_path)
    if not path:
        return False
    if path.startswith("webui/") or path == "scripts/test-webui-contracts.mjs":
        return True
    if _is_root_readme(path):
        return True
    if path in {
        "CHANGELOG.md",
        "LICENSE",
        "update.json",
        ".gitignore",
        ".gitattributes",
    }:
        return True
    if path.startswith("docs/") and path != "docs/STORE.md":
        return True
    if path.startswith(".github/") and not path.startswith(".github/workflows/"):
        return True
    return False


def evaluate_ci_android_build_scope(
    event_name: str, changed_paths: Sequence[str] | None
) -> tuple[bool, str]:
    """Decide `(needs_android_build, reason)` for `.github/workflows/ci.yml`."""
    ev = (event_name or "").strip()
    if ev not in ("push", "pull_request"):
        return (
            True,
            f"Event '{ev or 'unknown'}' always runs full Android NDK build & packaging.",
        )
    if changed_paths is None:
        return (
            True,
            "Diff baseline unavailable; falling back to full Android NDK build & packaging.",
        )
    paths = [normalize_repo_relpath(p) for p in changed_paths if normalize_repo_relpath(p)]
    if not paths:
        return (
            True,
            "Diff reported zero changed files; falling back to full Android NDK build & packaging.",
        )
    non_skippable = [p for p in paths if not is_ci_android_build_skippable_path(p)]
    if non_skippable:
        sample = ", ".join(non_skippable[:3])
        return (
            True,
            f"Native/packaging paths changed ({len(non_skippable)} file(s), e.g. {sample}); "
            "running Android NDK build & packaging.",
        )
    return (
        False,
        f"All {len(paths)} changed file(s) are WebUI or non-packaging docs/metadata; "
        "skipping Android NDK cross-compile & CI ZIP artifacts.",
    )


def resolve_ci_changed_paths(
    repo_root: pathlib.Path,
    event_name: str,
    before_sha: str = "",
    after_sha: str = "",
    pr_base_sha: str = "",
    pr_head_sha: str = "",
) -> list[str] | None:
    """Resolve changed file list for `push` or `pull_request`, or None when unavailable."""
    ev = (event_name or "").strip()
    if ev == "pull_request":
        if _git_commit_exists(repo_root, pr_base_sha) and _git_commit_exists(
            repo_root, pr_head_sha
        ):
            return _git_diff_names(repo_root, [f"{pr_base_sha.strip()}...{pr_head_sha.strip()}"])
        if _git_commit_exists(repo_root, "HEAD^1") and _git_commit_exists(repo_root, "HEAD^2"):
            return _git_diff_names(repo_root, ["HEAD^1...HEAD^2"])
        if _git_commit_exists(repo_root, pr_base_sha) and _git_commit_exists(repo_root, "HEAD"):
            return _git_diff_names(repo_root, [f"{pr_base_sha.strip()}...HEAD"])
        return None
    if ev == "push":
        before_clean = (before_sha or "").strip()
        if not _git_commit_exists(repo_root, before_clean):
            return None
        after_clean = (after_sha or "").strip()
        target_rev = after_clean if _git_commit_exists(repo_root, after_clean) else "HEAD"
        if not _git_commit_exists(repo_root, target_rev):
            return None
        return _git_diff_names(repo_root, [before_clean, target_rev])
    return None


def select_nearest_merged_release_tag(
    repo_root: pathlib.Path, min_offset: int = 1
) -> tuple[str, str]:
    """Find `(tag_name, commit_sha)` of the closest merged SemVer release tag on `HEAD`."""
    rev_proc = _run_git(repo_root, ["rev-list", "HEAD"])
    if rev_proc.returncode != 0:
        return "", ""
    ancestry_index = {
        sha.strip(): idx
        for idx, sha in enumerate(rev_proc.stdout.splitlines())
        if sha.strip()
    }
    if not ancestry_index:
        return "", ""

    refs_proc = _run_git(
        repo_root,
        [
            "for-each-ref",
            "--format=%(refname:short) %(objectname) %(*objectname)",
            "refs/tags/v*",
        ],
    )
    if refs_proc.returncode != 0:
        return "", ""

    best_key: tuple[int, int, str] | None = None
    best_pair = ("", "")
    for raw_line in refs_proc.stdout.splitlines():
        parts = raw_line.split()
        if len(parts) < 2:
            continue
        tag_name = parts[0].strip()
        commit_sha = (parts[2] if len(parts) > 2 and parts[2] else parts[1]).strip()
        if commit_sha not in ancestry_index:
            continue
        try:
            parsed = parse_semver_tag(tag_name)
        except NeuroChannelError:
            continue
        if parsed.offset < min_offset:
            continue
        cand_key = (ancestry_index[commit_sha], -parsed.version_code, tag_name)
        if best_key is None or cand_key < best_key:
            best_key = cand_key
            best_pair = (tag_name, commit_sha)
    return best_pair


def read_annotated_tag_message(repo_root: pathlib.Path, tag: str) -> tuple[str, str, str]:
    """Return (subject, body, combined_notes) for an annotated/signed tag, or empty strings."""
    if not tag:
        return "", "", ""
    obj_type = _run_git(
        repo_root, ["for-each-ref", f"refs/tags/{tag}", "--format=%(objecttype)"]
    ).stdout.strip()
    if obj_type != "tag":
        return "", "", ""

    subj = _run_git(
        repo_root, ["for-each-ref", f"refs/tags/{tag}", "--format=%(contents:subject)"]
    ).stdout.strip()
    body = _run_git(
        repo_root, ["for-each-ref", f"refs/tags/{tag}", "--format=%(contents:body)"]
    ).stdout
    body = re.sub(
        r"-----BEGIN (?:PGP|SSH) SIGNATURE-----.*?-----END (?:PGP|SSH) SIGNATURE-----",
        "",
        body,
        flags=re.DOTALL,
    ).strip()

    is_generic_title = bool(
        re.fullmatch(
            rf"(?:Release\s+|Bootvine(?:\s+for\s+Android)?\s+)?{re.escape(tag)}(?:\s+\[[ACMDES]\][^\n]*)?",
            subj,
            re.IGNORECASE,
        )
    )
    if body and is_generic_title:
        combined = body
    else:
        combined = f"{subj}\n\n{body}".strip() if body else subj
    return subj, body, combined


def read_changelog_section(repo_root: pathlib.Path, lookup_ver: str) -> tuple[str, str]:
    """Return (heading_line, section_body) for matching CHANGELOG.md section."""
    changelog_path = repo_root / "CHANGELOG.md"
    if not changelog_path.is_file() or not lookup_ver:
        return "", ""
    text = changelog_path.read_text(encoding="utf-8")
    pattern = re.compile(
        rf"^(?P<heading>##\s+\[?{re.escape(lookup_ver)}\]?(?:\s[^\n]*)?)$\n(?P<body>.*?)(?=^##\s+|\Z)",
        re.MULTILINE | re.DOTALL,
    )
    m = pattern.search(text)
    if not m:
        return "", ""
    heading = m.group("heading").strip()
    body = re.sub(r"\n---\s*$", "", m.group("body").strip()).strip()
    return heading, body


def detect_lts_branch(
    repo_root: pathlib.Path,
    target_ref: str = "HEAD",
    github_ref: str = "",
) -> bool:
    if github_ref.startswith("refs/heads/lts/") or github_ref.startswith("lts/"):
        return True

    target_proc = _run_git(repo_root, ["rev-parse", "--verify", "--quiet", f"{target_ref}^{{commit}}"])
    if target_proc.returncode != 0:
        return False
    target_sha = target_proc.stdout.strip()
    if not target_sha:
        return False

    lts_refs_proc = _run_git(
        repo_root,
        [
            "for-each-ref",
            "--format=%(refname)",
            "refs/heads/lts/*",
            "refs/remotes/origin/lts/*",
        ],
    )
    lts_refs = [line.strip() for line in lts_refs_proc.stdout.splitlines() if line.strip()]
    if not lts_refs:
        return False

    in_lts = any(
        _run_git(repo_root, ["merge-base", "--is-ancestor", target_sha, ref]).returncode == 0
        for ref in lts_refs
    )
    if not in_lts:
        return False

    main_refs_proc = _run_git(
        repo_root,
        [
            "for-each-ref",
            "--format=%(refname)",
            "refs/heads/main",
            "refs/remotes/origin/main",
        ],
    )
    main_refs = [line.strip() for line in main_refs_proc.stdout.splitlines() if line.strip()]
    in_main = any(
        _run_git(repo_root, ["merge-base", "--is-ancestor", target_sha, ref]).returncode == 0
        for ref in main_refs
    )
    return not in_main


def read_main_version_code(repo_root: pathlib.Path) -> int:
    for git_spec in ("origin/main:update.json", "main:update.json"):
        proc = _run_git(repo_root, ["show", git_spec])
        if proc.returncode == 0 and proc.stdout.strip():
            try:
                data = json.loads(proc.stdout)
                vc = data.get("versionCode")
                if isinstance(vc, int) and vc > 0:
                    return vc
            except (ValueError, TypeError):
                pass
    local_update = repo_root / "update.json"
    if local_update.is_file():
        try:
            data = json.loads(local_update.read_text(encoding="utf-8"))
            vc = data.get("versionCode")
            if isinstance(vc, int) and vc > 0:
                return vc
        except (ValueError, TypeError):
            pass
    return 0


def sync_module_and_webui_versions(
    repo_root: pathlib.Path, module_version: str, version_code: int
) -> None:
    prop_path = repo_root / "packaging" / "ksu-module" / "module.prop"
    prop_text = prop_path.read_text(encoding="utf-8")
    prop_text, ver_n = re.subn(r"(?m)^version=.*$", f"version={module_version}", prop_text, count=1)
    prop_text, code_n = re.subn(
        r"(?m)^versionCode=.*$", f"versionCode={version_code}", prop_text, count=1
    )
    if ver_n != 1 or code_n != 1:
        raise NeuroChannelError(f"Failed to sync version/versionCode in {prop_path}")
    prop_path.write_text(prop_text, encoding="utf-8", newline="\n")

    html_path = repo_root / "webui" / "index.html"
    html_text = html_path.read_text(encoding="utf-8")
    html_text, html_count = re.subn(
        r'(<span[^>]*\bid="moduleVersionPill"[^>]*>)[^<]*(</span>)',
        rf"\g<1>{module_version}\g<2>",
        html_text,
        count=1,
    )
    if html_count != 1:
        raise NeuroChannelError(f"Failed to update moduleVersionPill in {html_path}")
    html_path.write_text(html_text, encoding="utf-8", newline="\n")


def read_module_prop_version(repo_root: pathlib.Path) -> tuple[str, int]:
    prop_path = repo_root / "packaging" / "ksu-module" / "module.prop"
    prop_text = prop_path.read_text(encoding="utf-8")
    vm = re.search(r"(?m)^version=(.+)$", prop_text)
    cm = re.search(r"(?m)^versionCode=(\d+)$", prop_text)
    if not vm or not cm:
        raise NeuroChannelError(f"Missing version or versionCode in {prop_path}")
    return vm.group(1).strip(), int(cm.group(1).strip())


def write_github_outputs(outputs: dict[str, str]) -> None:
    out_file = os.environ.get("GITHUB_OUTPUT", "").strip()
    if not out_file:
        return
    with open(out_file, "a", encoding="utf-8", newline="\n") as fh:
        for key, value in outputs.items():
            if "\n" in value:
                raise NeuroChannelError(f"GITHUB_OUTPUT value for {key!r} must be single-line")
            fh.write(f"{key}={value}\n")


# ==============================================================================
# Rolling Nightly [M] / Canary [C] Computation
# ==============================================================================


def bump_patch_version(major: int, minor: int, patch: int) -> tuple[int, int, int]:
    if patch < 99:
        return major, minor, patch + 1
    if minor < 99:
        return major, minor + 1, 0
    if major < 20:
        return major + 1, 0, 0
    raise NeuroChannelError(
        f"Cannot bump version beyond {major}.{minor}.{patch} within 32-bit versionCode bounds."
    )


def compute_rolling_base_version(
    module_prop_version: str,
    existing_tags: Sequence[str],
    target_version: str = "",
) -> tuple[int, int, int]:
    if target_version.strip():
        raw = target_version.strip()
        if not raw.startswith("v"):
            raw = f"v{raw}"
        parsed_target = parse_semver_tag(raw)
        if parsed_target.kind != "final":
            raise NeuroChannelError(
                f"target_version {target_version!r} must be a clean X.Y.Z base version."
            )
        return parsed_target.major, parsed_target.minor, parsed_target.patch

    candidates: list[tuple[int, int, int]] = []
    if module_prop_version.strip():
        try:
            mp = parse_semver_tag(module_prop_version.strip())
            candidates.append((mp.major, mp.minor, mp.patch))
        except NeuroChannelError:
            pass

    final_tags: set[tuple[int, int, int]] = set()
    for tag in existing_tags:
        try:
            pt = parse_semver_tag(tag.strip())
        except NeuroChannelError:
            continue
        candidates.append((pt.major, pt.minor, pt.patch))
        if pt.kind == "final":
            final_tags.add((pt.major, pt.minor, pt.patch))

    if not candidates:
        raise NeuroChannelError(
            "Unable to infer base X.Y.Z version from module.prop or existing git tags."
        )

    best = max(candidates)
    if best in final_tags:
        best = bump_patch_version(*best)
    return best


def compute_rolling_tag(
    channel: str,
    date_str: str,
    module_prop_version: str,
    existing_tags: Sequence[str],
    target_version: str = "",
) -> tuple[ParsedTag, ResolvedChannel]:
    norm = normalize_channel_input(channel)
    if norm not in ("M", "C"):
        raise NeuroChannelError(
            f"Rolling builds only support [M] Melatonin (Nightly) or [C] Cortisol (Canary); got {channel!r}."
        )
    maj, minor, pat = compute_rolling_base_version(
        module_prop_version=module_prop_version,
        existing_tags=existing_tags,
        target_version=target_version,
    )
    if norm == "C":
        tag = f"v{maj}.{minor}.{pat}-alpha.0.{date_str}"
    else:
        tag = f"v{maj}.{minor}.{pat}-alpha.{date_str}"
    parsed = parse_semver_tag(tag)
    resolved = resolve_channel(parsed, requested_channel=norm)
    return parsed, resolved


# ==============================================================================
# Release Notes Composition
# ==============================================================================


def compose_release_notes_text(
    repo_root: pathlib.Path,
    module_version: str,
    release_tag: str,
    version_code: int,
    expected_asset: str,
    sha256: str,
    channel: str,
    anchor: str,
    parsed: ParsedTag | None = None,
    force_git_log: bool = False,
    repo_slug: str = REPO_SLUG_DEFAULT,
) -> str:
    lookup_ver = release_tag or module_version
    tag_subj, tag_body_only, tag_notes = (
        ("", "", "") if force_git_log else read_annotated_tag_message(repo_root, release_tag)
    )
    changelog_heading, changelog_notes = (
        ("", "") if force_git_log else read_changelog_section(repo_root, lookup_ver)
    )
    validate_no_forbidden_terms(tag_notes, "annotated tag notes")
    validate_no_forbidden_terms(changelog_heading, "CHANGELOG.md heading")
    validate_no_forbidden_terms(changelog_notes, "CHANGELOG.md section")

    generic_subject = bool(
        tag_notes
        and not tag_body_only
        and re.fullmatch(
            rf"(?:Release\s+|Bootvine(?:\s+for\s+Android)?\s+)?{re.escape(lookup_ver)}(?:\s+\[[ACMDES]\][^\n]*)?",
            tag_notes,
            re.IGNORECASE,
        )
    )

    if not force_git_log and tag_notes and (tag_body_only or not generic_subject or not changelog_notes):
        notes = tag_notes
    elif not force_git_log and changelog_notes:
        notes = changelog_notes
    else:
        tag_exists = bool(
            release_tag
            and _run_git(
                repo_root, ["rev-parse", "--verify", "--quiet", f"refs/tags/{release_tag}"]
            ).returncode
            == 0
        )
        target_ref = release_tag if tag_exists else "HEAD"
        prev_tag = ""
        desc_proc = _run_git(repo_root, ["describe", "--tags", "--abbrev=0", f"{target_ref}^"])
        if desc_proc.returncode == 0:
            cand = desc_proc.stdout.strip()
            if cand and cand != lookup_ver:
                prev_tag = cand
        if not prev_tag:
            merged_tags = _run_git(
                repo_root, ["tag", "--merged", target_ref, "--sort=-creatordate"]
            ).stdout.splitlines()
            prev_tag = next(
                (t.strip() for t in merged_tags if t.strip() and t.strip() != lookup_ver), ""
            )

        if prev_tag:
            rev_range = f"{prev_tag}..{target_ref}"
        else:
            has_five = (
                _run_git(
                    repo_root, ["rev-parse", "--verify", "--quiet", f"{target_ref}~5"]
                ).returncode
                == 0
            )
            rev_range = f"{target_ref}~5..{target_ref}" if has_five else target_ref

        commits = _run_git(
            repo_root, ["log", rev_range, "--no-merges", "--pretty=format:- %s (%h)"]
        ).stdout.strip()

        callout = build_fallback_callout(
            channel=channel,
            anchor=anchor,
            parsed=parsed,
            prev_tag=prev_tag,
        )
        highlights = "### Highlights / 更新内容\n" + (commits or f"- Release {lookup_ver}")
        notes = f"{callout}\n\n{highlights}" if callout else highlights

    footer = (
        f"\n\n---\n\n"
        f"## 📦 Installation / 刷入说明 (`versionCode={version_code}`)\n\n"
        f"- **Package**: `{expected_asset}` (4-in-1 universal ZIP for `arm64-v8a` / `armeabi-v7a` / `x86_64` / `x86`, extracts native ABI only)\n"
        f"- **SHA-256**: `{sha256}`\n"
        f"- **SLSA Provenance Verification**: `gh attestation verify {expected_asset} --repo {repo_slug}`\n"
        f"- **Install / Upgrade**: Install via **KernelSU Modules** (or select ZIP manually in KernelSU / APatch / Magisk). "
        f"Fresh installs prompt for **[Volume +]** within 30s; upgrades proceed automatically and preserve `config.toml`.\n"
    )
    return notes + footer


# ==============================================================================
# Atomic GitHub Immutable Release Publisher
# ==============================================================================


def _gh_json_request(
    method: str,
    url: str,
    token: str,
    payload: dict[str, object] | None = None,
    allow_statuses: tuple[int, ...] = (200, 201),
) -> tuple[int, dict[str, object] | list[object]]:
    data = json.dumps(payload).encode("utf-8") if payload is not None else None
    headers = {
        "Authorization": f"Bearer {token}",
        "Accept": "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "bootvine-neuro-channel-release",
    }
    if data is not None:
        headers["Content-Type"] = "application/json; charset=utf-8"
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=60) as resp:
            raw = resp.read().decode("utf-8", errors="replace")
            status = resp.status
    except urllib.error.HTTPError as exc:
        raw = exc.read().decode("utf-8", errors="replace")
        status = exc.code
        if status not in allow_statuses:
            raise RuntimeError(f"GitHub API {method} {url} failed: HTTP {status}: {raw[:500]}") from exc
    if status not in allow_statuses:
        raise RuntimeError(f"GitHub API {method} {url} unexpected status {status}: {raw[:500]}")
    if not raw.strip():
        return status, {}
    return status, json.loads(raw)


def _upload_release_asset(
    upload_url_template: str, asset_name: str, zip_bytes: bytes, token: str
) -> dict[str, object]:
    base_url = re.sub(r"\{.*$", "", upload_url_template)
    sep = "&" if "?" in base_url else "?"
    upload_url = f"{base_url}{sep}name={urllib.parse.quote(asset_name)}"
    req = urllib.request.Request(
        upload_url,
        data=zip_bytes,
        method="POST",
        headers={
            "Authorization": f"Bearer {token}",
            "Accept": "application/vnd.github+json",
            "X-GitHub-Api-Version": "2022-11-28",
            "User-Agent": "bootvine-neuro-channel-release",
            "Content-Type": "application/zip",
            "Content-Length": str(len(zip_bytes)),
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=180) as resp:
            body = resp.read().decode("utf-8", errors="replace")
            if resp.status != 201:
                raise RuntimeError(f"Asset upload HTTP {resp.status}: {body[:500]}")
            return json.loads(body)
    except urllib.error.HTTPError as exc:
        body = exc.read().decode("utf-8", errors="replace")
        raise RuntimeError(f"Asset upload failed: HTTP {exc.code}: {body[:500]}") from exc


def publish_immutable_github_release(
    repo: str,
    token: str,
    api_url: str,
    tag: str,
    target_commitish: str,
    title: str,
    notes_file: pathlib.Path,
    zip_path: pathlib.Path,
    asset_name: str,
    version_code: int,
    prerelease: bool,
    make_latest: str = "false",
    require_immutable: bool = True,
) -> dict[str, str]:
    api_base = api_url.rstrip("/")
    repo_releases_url = f"{api_base}/repos/{repo}/releases"
    notes_text = notes_file.read_text(encoding="utf-8")
    zip_bytes = zip_path.read_bytes()
    sha256 = hashlib.sha256(zip_bytes).hexdigest()

    # Check existing published release / clean leftover drafts for the exact tag
    status, existing = _gh_json_request(
        "GET",
        f"{repo_releases_url}/tags/{urllib.parse.quote(tag, safe='')}",
        token,
        allow_statuses=(200, 404),
    )
    if status == 200 and isinstance(existing, dict) and not existing.get("draft"):
        raise RuntimeError(
            f"A published release for tag {tag!r} already exists ({existing.get('html_url')}). "
            "Immutable releases cannot be overwritten."
        )

    _, releases_list = _gh_json_request(
        "GET", f"{repo_releases_url}?per_page=30", token, allow_statuses=(200,)
    )
    if isinstance(releases_list, list):
        for rel in releases_list:
            if isinstance(rel, dict) and rel.get("draft") and rel.get("tag_name") == tag:
                draft_id = rel.get("id")
                print(f"Deleting leftover draft release {draft_id} for tag {tag}...")
                _gh_json_request(
                    "DELETE",
                    f"{repo_releases_url}/{draft_id}",
                    token,
                    allow_statuses=(204, 404),
                )

    _, draft = _gh_json_request(
        "POST",
        repo_releases_url,
        token,
        payload={
            "tag_name": tag,
            "target_commitish": target_commitish,
            "name": title or tag,
            "body": notes_text,
            "draft": True,
            "prerelease": prerelease,
            "make_latest": make_latest,
        },
        allow_statuses=(201,),
    )
    assert isinstance(draft, dict)
    draft_id = draft["id"]
    upload_url = str(draft["upload_url"])
    print(f"Created draft release {draft_id} for tag {tag} (prerelease={prerelease}, make_latest={make_latest})")

    try:
        uploaded = _upload_release_asset(upload_url, asset_name, zip_bytes, token)
        if uploaded.get("name") != asset_name:
            raise RuntimeError(
                f"GitHub stored asset as {uploaded.get('name')!r} instead of {asset_name!r}"
            )
        remote_digest = uploaded.get("digest")
        if remote_digest and remote_digest != f"sha256:{sha256}":
            raise RuntimeError(
                f"Uploaded asset digest {remote_digest!r} != local sha256:{sha256}"
            )
        print(f"Uploaded asset {asset_name} ({len(zip_bytes)} bytes, sha256={sha256})")

        _, published = _gh_json_request(
            "PATCH",
            f"{repo_releases_url}/{draft_id}",
            token,
            payload={
                "draft": False,
                "prerelease": prerelease,
                "make_latest": make_latest,
            },
            allow_statuses=(200,),
        )
        assert isinstance(published, dict)
    except Exception:
        # Clean up ONLY if GitHub still reports the release as a draft
        try:
            _, cur = _gh_json_request(
                "GET", f"{repo_releases_url}/{draft_id}", token, allow_statuses=(200,)
            )
            if isinstance(cur, dict) and cur.get("draft") is True:
                _gh_json_request(
                    "DELETE",
                    f"{repo_releases_url}/{draft_id}",
                    token,
                    allow_statuses=(204, 404),
                )
                print(f"Cleaned up failed draft release {draft_id}.")
        except Exception as cleanup_exc:
            print(f"::warning::Failed to inspect/clean draft {draft_id}: {cleanup_exc}", file=sys.stderr)
        raise

    immutable = published.get("immutable") is True
    for _ in range(3):
        if immutable:
            break
        time.sleep(2)
        _, refreshed = _gh_json_request(
            "GET", f"{repo_releases_url}/{published['id']}", token, allow_statuses=(200,)
        )
        if isinstance(refreshed, dict):
            immutable = refreshed.get("immutable") is True

    release_url = str(published.get("html_url") or "")
    if require_immutable and not immutable:
        raise RuntimeError(
            f"Release {release_url} is NOT immutable. Ensure 'Enable release immutability' "
            "is enabled in repository Settings -> General -> Releases."
        )

    summary_path = os.environ.get("GITHUB_STEP_SUMMARY", "").strip()
    if summary_path:
        summary_lines = [
            f"### Immutable GitHub Release ({tag})",
            "",
            "| Field | Value |",
            "| --- | --- |",
            f"| Title | {title or tag} |",
            f"| VersionCode | `{version_code}` |",
            f"| Prerelease | `{str(prerelease).lower()}` |",
            f"| Make Latest | `{make_latest}` |",
            f"| Asset | `{asset_name}` |",
            f"| SHA-256 | `{sha256}` |",
            f"| Release URL | {release_url} |",
            f"| Immutable | `{'yes' if immutable else 'no'}` |",
            "",
        ]
        with open(summary_path, "a", encoding="utf-8", newline="\n") as fh:
            fh.write("\n".join(summary_lines))

    return {
        "asset-name": asset_name,
        "sha256": sha256,
        "release-url": release_url,
        "version-code": str(version_code),
    }


# ==============================================================================
# CLI Subcommands
# ==============================================================================


def cmd_resolve_release(args: argparse.Namespace) -> int:
    repo_root = pathlib.Path(args.repo_root).resolve()
    event_name = os.environ.get("EVENT_NAME", "").strip()
    ref_name = os.environ.get("REF_NAME", "").strip()
    github_ref = os.environ.get("GITHUB_REF", "").strip()
    input_tag = os.environ.get("INPUT_TAG", "").strip()
    input_channel = os.environ.get("INPUT_CHANNEL", "auto").strip()
    dry_run = (event_name == "workflow_dispatch") and (
        os.environ.get("INPUT_DRY_RUN", "false").strip().lower() == "true"
    )

    if event_name == "push":
        raw_tag = ref_name
        release_tag = raw_tag
    else:
        if not dry_run and not input_tag:
            raise NeuroChannelError(
                "Publishing via workflow_dispatch (dry_run=false) requires specifying an existing v* tag."
            )
        raw_tag = input_tag
        release_tag = input_tag

    main_version_code = read_main_version_code(repo_root)

    if raw_tag:
        parsed = parse_semver_tag(raw_tag)
        tag_subj, _, tag_notes = read_annotated_tag_message(repo_root, release_tag)
        changelog_heading, changelog_body = read_changelog_section(repo_root, raw_tag)
        validate_no_forbidden_terms(changelog_body, f"CHANGELOG.md section for {raw_tag}")
        target_ref = (
            release_tag
            if _run_git(
                repo_root, ["rev-parse", "--verify", "--quiet", f"refs/tags/{release_tag}"]
            ).returncode
            == 0
            else "HEAD"
        )
        is_lts = detect_lts_branch(repo_root, target_ref=target_ref, github_ref=github_ref)
        resolved = resolve_channel(
            parsed,
            requested_channel=input_channel,
            tag_message=tag_subj or tag_notes,
            changelog_heading=changelog_heading,
            is_lts_branch=is_lts,
        )

        is_legacy_maintenance, should_sync = evaluate_sync_policy(
            channel=resolved.channel,
            is_prerelease=resolved.is_prerelease,
            version_code=parsed.version_code,
            main_version_code=main_version_code,
            dry_run=dry_run,
        )

        module_version = parsed.tag
        version_code = parsed.version_code
        release_title = resolved.title
        channel = resolved.channel
        anchor = resolved.anchor
        is_prerelease = resolved.is_prerelease

        sync_module_and_webui_versions(repo_root, module_version, version_code)
    else:
        # Tagless dry-run precheck: preserve current module.prop version & versionCode
        module_version, version_code = read_module_prop_version(repo_root)
        parsed = parse_semver_tag(module_version)
        changelog_heading, _ = read_changelog_section(repo_root, module_version)
        is_lts = detect_lts_branch(repo_root, target_ref="HEAD", github_ref=github_ref)
        resolved = resolve_channel(
            parsed,
            requested_channel=input_channel,
            changelog_heading=changelog_heading,
            is_lts_branch=is_lts,
        )
        channel = resolved.channel
        anchor = resolved.anchor
        is_prerelease = resolved.is_prerelease
        release_title = ""
        is_legacy_maintenance = False
        should_sync = False

    asset_name = expected_asset_name(version_code, module_version)
    print(
        f"Release metadata: version={module_version}, versionCode={version_code}, "
        f"channel=[{channel}] ({anchor}), tag={release_tag or '(none)'}, "
        f"title={release_title or '(none)'}, prerelease={is_prerelease}, "
        f"legacy_maintenance={is_legacy_maintenance}, sync_update_json={should_sync}, "
        f"main_versionCode={main_version_code}, dry_run={dry_run}, asset={asset_name}"
    )

    write_github_outputs(
        {
            "module_version": module_version,
            "release_tag": release_tag,
            "release_title": release_title,
            "channel": channel,
            "anchor": anchor,
            "version_code": str(version_code),
            "expected_asset": asset_name,
            "is_prerelease": "true" if is_prerelease else "false",
            "is_legacy_maintenance": "true" if is_legacy_maintenance else "false",
            "should_sync_update_json": "true" if should_sync else "false",
            "dry_run": "true" if dry_run else "false",
        }
    )
    return 0


def cmd_apply_version(args: argparse.Namespace) -> int:
    repo_root = pathlib.Path(args.repo_root).resolve()
    parsed = parse_semver_tag(args.version)
    if args.version_code is not None and args.version_code != parsed.version_code:
        raise NeuroChannelError(
            f"Provided --version-code {args.version_code} does not match "
            f"computed {parsed.version_code} for {parsed.tag!r}."
        )
    sync_module_and_webui_versions(repo_root, parsed.tag, parsed.version_code)
    print(f"Synced module.prop & webui/index.html to {parsed.tag} (versionCode={parsed.version_code})")
    return 0


def cmd_compose_notes(args: argparse.Namespace) -> int:
    repo_root = pathlib.Path(args.repo_root).resolve()
    module_version = os.environ.get("MODULE_VERSION", args.module_version or "").strip()
    release_tag = os.environ.get("RELEASE_TAG", args.release_tag or "").strip()
    vcode_str = os.environ.get("VERSION_CODE", str(args.version_code or "")).strip()
    expected_asset = os.environ.get("EXPECTED_ASSET", args.expected_asset or "").strip()
    channel = os.environ.get("CHANNEL", args.channel or "E").strip()
    anchor = os.environ.get("ANCHOR", args.anchor or "").strip()
    repo_slug = os.environ.get("REPO", REPO_SLUG_DEFAULT).strip() or REPO_SLUG_DEFAULT

    if not module_version or not vcode_str.isdigit() or not expected_asset:
        raise NeuroChannelError(
            "compose-notes requires MODULE_VERSION, integer VERSION_CODE, and EXPECTED_ASSET."
        )
    version_code = int(vcode_str)
    parsed = parse_semver_tag(release_tag or module_version)
    if not anchor:
        anchor = CHANNEL_SPECS.get(channel, {}).get("anchor", "Stable")

    uni_zip = repo_root / "dist" / f"bootvine-android-{module_version}-universal.zip"
    if not uni_zip.is_file():
        raise NeuroChannelError(f"Missing universal module package: {uni_zip}")

    zip_bytes = uni_zip.read_bytes()
    sha256 = hashlib.sha256(zip_bytes).hexdigest()

    attested_dir = pathlib.Path(args.attested_dir)
    attested_dir.mkdir(parents=True, exist_ok=True)
    attested_copy = attested_dir / expected_asset
    attested_copy.write_bytes(zip_bytes)

    notes_text = compose_release_notes_text(
        repo_root=repo_root,
        module_version=module_version,
        release_tag=release_tag,
        version_code=version_code,
        expected_asset=expected_asset,
        sha256=sha256,
        channel=channel,
        anchor=anchor,
        parsed=parsed,
        force_git_log=args.force_git_log,
        repo_slug=repo_slug,
    )
    out_notes = repo_root / "dist" / "RELEASE_NOTES.md"
    out_notes.write_text(notes_text, encoding="utf-8", newline="\n")
    print(
        f"Wrote {out_notes} ({len(notes_text)} chars) and staged attested copy {attested_copy} "
        f"(sha256={sha256})"
    )
    return 0


def select_latest_rolling_tag(tags: Sequence[str], channel: str) -> str:
    """Select the highest-versionCode rolling tag for channel 'M' or 'C'."""
    pattern = (
        re.compile(r"^v\d+\.\d+\.\d+-alpha\.0\.\d{8}$")
        if channel == "C"
        else re.compile(r"^v\d+\.\d+\.\d+-alpha\.\d{8}$")
    )
    best_code = -1
    best_tag = ""
    for raw in tags:
        tag = raw.strip()
        if not tag or not pattern.match(tag):
            continue
        try:
            parsed = parse_semver_tag(tag)
        except NeuroChannelError:
            continue
        if parsed.version_code > best_code:
            best_code = parsed.version_code
            best_tag = tag
    return best_tag


def cmd_resolve_rolling(args: argparse.Namespace) -> int:
    repo_root = pathlib.Path(args.repo_root).resolve()
    event_name = os.environ.get("EVENT_NAME", "workflow_dispatch").strip()
    input_channel = os.environ.get("INPUT_CHANNEL", "M").strip() or "M"
    input_target = os.environ.get("INPUT_TARGET_VERSION", "").strip()
    force = os.environ.get("INPUT_FORCE", "false").strip().lower() == "true"
    dry_run = os.environ.get("INPUT_DRY_RUN", "false").strip().lower() == "true"

    norm_channel = normalize_channel_input(input_channel)
    if norm_channel not in ("M", "C"):
        raise NeuroChannelError(
            f"Rolling workflow requires channel M (Nightly) or C (Canary); got {input_channel!r}."
        )

    date_str = args.date or datetime.datetime.now(UTC_PLUS_8).strftime("%Y%m%d")
    module_prop_ver, _ = read_module_prop_version(repo_root)
    all_tags = [
        line.strip()
        for line in _run_git(repo_root, ["tag", "-l", "v*"]).stdout.splitlines()
        if line.strip()
    ]
    merged_tags = [
        line.strip()
        for line in _run_git(
            repo_root, ["tag", "--merged", "HEAD", "-l", "v*"]
        ).stdout.splitlines()
        if line.strip()
    ]

    parsed, resolved = compute_rolling_tag(
        channel=norm_channel,
        date_str=date_str,
        module_prop_version=module_prop_ver,
        existing_tags=merged_tags or all_tags,
        target_version=input_target,
    )
    asset_name = expected_asset_name(parsed.version_code, parsed.tag)

    head_sha = _run_git(repo_root, ["rev-parse", "HEAD"]).stdout.strip()
    tags_at_head = [
        line.strip()
        for line in _run_git(repo_root, ["tag", "--points-at", "HEAD", "-l", "v*"]).stdout.splitlines()
        if line.strip()
    ]
    tag_exists = parsed.tag in all_tags

    # Find latest rolling tag commit for this channel by deterministic versionCode
    # (immune to cherry-pick / rebase committer-date inversions on lightweight tags).
    last_rolling_tag = select_latest_rolling_tag(all_tags, norm_channel)
    last_rolling_sha = ""
    if last_rolling_tag:
        last_rolling_sha = _run_git(
            repo_root, ["rev-parse", f"{last_rolling_tag}^{{commit}}"]
        ).stdout.strip()

    should_build = True
    skip_reason = ""

    if not dry_run and not force:
        if last_rolling_sha and last_rolling_sha == head_sha:
            should_build = False
            skip_reason = (
                f"No new commits on HEAD ({head_sha[:7]}) since last [{norm_channel}] "
                f"rolling release {last_rolling_tag}."
            )
        elif event_name == "schedule" and tags_at_head:
            should_build = False
            skip_reason = (
                f"HEAD ({head_sha[:7]}) is already tagged with {', '.join(tags_at_head)}; "
                "skipping scheduled rolling build."
            )
        elif tag_exists and event_name == "schedule":
            should_build = False
            skip_reason = (
                f"Immutable date tag {parsed.tag} already exists for today ({date_str}); "
                "skipping scheduled rolling build."
            )
        else:
            min_baseline_offset = 4000 if norm_channel == "M" else 1
            if event_name == "schedule":
                base_tag, base_sha = select_nearest_merged_release_tag(
                    repo_root, min_offset=min_baseline_offset
                )
                if not base_sha:
                    base_tag, base_sha = last_rolling_tag, last_rolling_sha
            else:
                base_tag, base_sha = last_rolling_tag, last_rolling_sha

            if base_sha:
                diff_paths = _git_diff_names(repo_root, [base_sha, "HEAD"])
                if diff_paths is not None and not has_rolling_module_changes(diff_paths):
                    should_build = False
                    skip_reason = (
                        f"Only non-module docs/metadata changed on HEAD ({head_sha[:7]}) "
                        f"since {base_tag}; skipping rolling build."
                    )

    if should_build and not dry_run and tag_exists:
        raise NeuroChannelError(
            f"Tag {parsed.tag} already exists and releases are immutable. "
            "Use dry_run=true, switch channel (M <-> C), or specify a higher target_version."
        )

    if should_build:
        print(
            f"Rolling build scheduled: tag={parsed.tag}, versionCode={parsed.version_code}, "
            f"title={resolved.title}, head={head_sha[:7]}, dry_run={dry_run}, force={force}"
        )
    else:
        print(f"Idle skip: {skip_reason}")

    write_github_outputs(
        {
            "should_build": "true" if should_build else "false",
            "skip_reason": skip_reason,
            "module_version": parsed.tag,
            "release_tag": parsed.tag,
            "release_title": resolved.title,
            "channel": resolved.channel,
            "anchor": resolved.anchor,
            "version_code": str(parsed.version_code),
            "expected_asset": asset_name,
            "dry_run": "true" if dry_run else "false",
        }
    )
    return 0


def cmd_resolve_ci_scope(args: argparse.Namespace) -> int:
    repo_root = pathlib.Path(args.repo_root).resolve()
    event_name = os.environ.get("EVENT_NAME", "workflow_dispatch").strip()
    before_sha = os.environ.get("BEFORE_SHA", "").strip()
    after_sha = os.environ.get("AFTER_SHA", "").strip()
    pr_base_sha = os.environ.get("PR_BASE_SHA", "").strip()
    pr_head_sha = os.environ.get("PR_HEAD_SHA", "").strip()

    changed_paths = resolve_ci_changed_paths(
        repo_root=repo_root,
        event_name=event_name,
        before_sha=before_sha,
        after_sha=after_sha,
        pr_base_sha=pr_base_sha,
        pr_head_sha=pr_head_sha,
    )
    needs_build, reason = evaluate_ci_android_build_scope(event_name, changed_paths)
    print(f"CI build scope: needs_android_build={str(needs_build).lower()} ({reason})")
    write_github_outputs(
        {
            "needs_android_build": "true" if needs_build else "false",
            "skip_reason": reason,
        }
    )
    return 0


def cmd_publish_github_release(args: argparse.Namespace) -> int:
    repo = os.environ.get("REPO", "").strip()
    token = os.environ.get("GH_TOKEN", "").strip()
    api_url = os.environ.get("GITHUB_API_URL", "https://api.github.com").strip()
    tag = os.environ.get("RELEASE_TAG", "").strip()
    target_commitish = os.environ.get("TARGET_COMMITISH", os.environ.get("GITHUB_SHA", "")).strip()
    title = os.environ.get("RELEASE_TITLE", "").strip()
    asset_name = os.environ.get("EXPECTED_ASSET", "").strip()
    vcode_str = os.environ.get("VERSION_CODE", "").strip()
    prerelease = os.environ.get("PRERELEASE", "false").strip().lower() == "true"
    make_latest = os.environ.get("MAKE_LATEST", "false").strip().lower()
    require_immutable = os.environ.get("REQUIRE_IMMUTABLE", "true").strip().lower() == "true"

    if not all([repo, token, tag, target_commitish, asset_name]) or not vcode_str.isdigit():
        raise NeuroChannelError(
            "publish-github-release requires REPO, GH_TOKEN, RELEASE_TAG, TARGET_COMMITISH, "
            "EXPECTED_ASSET, and integer VERSION_CODE."
        )
    if make_latest not in ("true", "false", "legacy"):
        raise NeuroChannelError(f"Invalid MAKE_LATEST={make_latest!r}")

    result = publish_immutable_github_release(
        repo=repo,
        token=token,
        api_url=api_url,
        tag=tag,
        target_commitish=target_commitish,
        title=title or tag,
        notes_file=pathlib.Path(args.notes_file),
        zip_path=pathlib.Path(args.zip),
        asset_name=asset_name,
        version_code=int(vcode_str),
        prerelease=prerelease,
        make_latest=make_latest,
        require_immutable=require_immutable,
    )
    write_github_outputs(result)
    return 0


# ==============================================================================
# Built-in Unit Self-Test Suite (--self-test)
# ==============================================================================


class NeuroChannelSelfTest(unittest.TestCase):
    def test_monotonic_version_codes_and_legacy_upgrade_bridge(self) -> None:
        ordered_tags = [
            "v0.3.3-alpha.0.20260101",
            "v0.3.3-alpha.0.20261220",
            "v0.3.3-alpha.0.20340319",
            "v0.3.3-alpha.1",
            "v0.3.3-alpha.4",
            "v0.3.3-alpha.999",
            "v0.3.3-alpha.20260101",
            "v0.3.3-alpha.20261220",
            "v0.3.3-alpha.20340319",
            "v0.3.3-beta.1",
            "v0.3.3-beta.4",
            "v0.3.3-beta.999",
            "v0.3.3-rc.1",
            "v0.3.3-rc.4",
            "v0.3.3-rc.999",
            "v0.3.3",
            "v0.3.4-alpha.0.20260101",
            "v0.3.10",
            "v0.3.99",
            "v0.4.0-alpha.0.20260101",
            "v0.4.0",
            "v1.0.0",
            "v20.99.99",
        ]
        codes = [parse_semver_tag(t).version_code for t in ordered_tags]
        # Must strictly exceed legacy v0.3.2 (versionCode=320) and > 3_030_000 for v0.3.3+
        self.assertGreater(codes[0], 3_030_000)
        self.assertGreater(codes[0], 320)
        self.assertLessEqual(codes[-1], INT32_MAX)
        for prev_t, next_t, prev_c, next_c in zip(
            ordered_tags, ordered_tags[1:], codes, codes[1:]
        ):
            self.assertLess(
                prev_c,
                next_c,
                f"Expected monotonic increase: {prev_t} ({prev_c}) < {next_t} ({next_c})",
            )

    def test_exact_slot_boundaries_and_rejections(self) -> None:
        self.assertEqual(parse_semver_tag("v0.3.3-alpha.0.20260101").offset, 1)
        self.assertEqual(parse_semver_tag("v0.3.3-alpha.0.20340319").offset, 3000)
        self.assertEqual(parse_semver_tag("v0.3.3-alpha.1").offset, 3001)
        self.assertEqual(parse_semver_tag("v0.3.3-alpha.999").offset, 3999)
        self.assertEqual(parse_semver_tag("v0.3.3-alpha.20260101").offset, 4000)
        self.assertEqual(parse_semver_tag("v0.3.3-alpha.20340319").offset, 6999)
        self.assertEqual(parse_semver_tag("v0.3.3-beta.1").offset, 7001)
        self.assertEqual(parse_semver_tag("v0.3.3-beta.999").offset, 7999)
        self.assertEqual(parse_semver_tag("v0.3.3-rc.1").offset, 8001)
        self.assertEqual(parse_semver_tag("v0.3.3-rc.999").offset, 8999)
        self.assertEqual(parse_semver_tag("v0.3.3").offset, 9000)

        invalid_tags = [
            "v0.3.100",
            "v0.100.0",
            "v21.0.0",
            "v0.3.3-alpha.0",
            "v0.3.3-alpha.1000",
            "v0.3.3-beta.0",
            "v0.3.3-beta.1000",
            "v0.3.3-rc.0",
            "v0.3.3-rc.1000",
            "v0.3.3-alpha.20260230",  # invalid calendar date
            "v0.3.3-alpha.20251231",  # before epoch
            "v0.3.3-alpha.20340320",  # past 3000-day window
            "v0.3.3-alpha.0.20251231",
            "v0.03.3",  # leading zero
        ]
        for bad in invalid_tags:
            with self.subTest(bad=bad):
                with self.assertRaises(NeuroChannelError):
                    parse_semver_tag(bad)

    def test_forbidden_epinephrine_and_semver_breaking_tags_intercepted(self) -> None:
        bad_tags = [
            "v0.4.0-melatonin.1",
            "v0.4.0-dopamine.1",
            "v0.4.0-cortisol.1",
            "v0.4.0-adrenaline.1",
            "v0.4.0-endorphin.1",
            "v0.4.0-serotonin.1",
            "v0.4.0-epinephrine.1",
            "v0.4.0-nightly.1",
            "v0.4.0-canary.1",
            "nightly",
            "canary",
        ]
        for bad in bad_tags:
            with self.subTest(bad=bad):
                with self.assertRaises(NeuroChannelError):
                    parse_semver_tag(bad)

        parsed = parse_semver_tag("v0.3.3")
        with self.assertRaises(NeuroChannelError):
            resolve_channel(parsed, requested_channel="epinephrine")
        with self.assertRaises(NeuroChannelError):
            resolve_channel(parsed, tag_message="v0.3.3 [A] Epinephrine (Hotfix)")
        with self.assertRaises(NeuroChannelError):
            resolve_channel(parsed, changelog_heading="## v0.3.3 [A] Epinephrine")

    def test_auto_channel_detection_and_english_titles(self) -> None:
        cjk_re = re.compile(r"[\u4e00-\u9fff]")
        p_final = parse_semver_tag("v0.3.3")
        # 1. Explicit hotfix badge in annotated tag wins over changelog & lts branch
        r1 = resolve_channel(
            p_final,
            requested_channel="auto",
            tag_message="v0.3.3 [A] Hotfix",
            changelog_heading="## v0.3.3 [S] LTS",
            is_lts_branch=True,
        )
        self.assertEqual(r1.channel, "A")
        self.assertEqual(r1.anchor, "Hotfix")
        self.assertFalse(r1.is_prerelease)
        self.assertEqual(r1.title, "Bootvine for Android v0.3.3 [A] Adrenaline (Hotfix)")

        # 2. CHANGELOG [S] badge detected when tag message has no badge
        r2 = resolve_channel(
            p_final,
            requested_channel="auto",
            tag_message="Release v0.3.3",
            changelog_heading="## v0.3.3 [S] 血清素版 · Serotonin (LTS)",
            is_lts_branch=False,
        )
        self.assertEqual(r2.channel, "S")
        self.assertEqual(r2.title, "Bootvine for Android v0.3.3 [S] Serotonin (LTS)")

        # 3. lts/* branch detection when neither tag nor changelog specifies badge
        r3 = resolve_channel(p_final, requested_channel="auto", is_lts_branch=True)
        self.assertEqual(r3.channel, "S")
        self.assertFalse(r3.is_prerelease)
        self.assertEqual(r3.title, "Bootvine for Android v0.3.3 [S] Serotonin (LTS)")

        # 4. Default main final release -> [E]
        r4 = resolve_channel(p_final, requested_channel="auto", is_lts_branch=False)
        self.assertEqual(r4.channel, "E")
        self.assertEqual(r4.title, "Bootvine for Android v0.3.3 [E] Endorphin (Stable)")

        # 5. Pre-release channels & pre-release hotfix override
        r_d = resolve_channel(parse_semver_tag("v0.4.0-rc.2"), requested_channel="auto")
        self.assertEqual(r_d.channel, "D")
        self.assertEqual(r_d.title, "Bootvine for Android v0.4.0-rc.2 [D] Dopamine (Preview)")

        r_rc_hotfix = resolve_channel(parse_semver_tag("v0.4.0-rc.2"), requested_channel="A")
        self.assertEqual(r_rc_hotfix.channel, "A")
        self.assertEqual(r_rc_hotfix.anchor, "Hotfix")
        self.assertTrue(r_rc_hotfix.is_prerelease)
        self.assertEqual(
            r_rc_hotfix.title, "Bootvine for Android v0.4.0-rc.2 [A] Adrenaline (Hotfix)"
        )

        r_alpha = resolve_channel(parse_semver_tag("v0.4.0-alpha.4"), requested_channel="auto")
        self.assertEqual(r_alpha.channel, "A")
        self.assertEqual(r_alpha.anchor, "Alpha")
        self.assertEqual(
            r_alpha.title, "Bootvine for Android v0.4.0-alpha.4 [A] Adrenaline (Alpha)"
        )

        r_m = resolve_channel(parse_semver_tag("v0.3.3-alpha.20261220"), requested_channel="auto")
        self.assertEqual(r_m.channel, "M")
        self.assertEqual(
            r_m.title, "Bootvine for Android v0.3.3-alpha.20261220 [M] Melatonin (Nightly)"
        )

        r_c = resolve_channel(
            parse_semver_tag("v0.3.3-alpha.0.20261220"), requested_channel="auto"
        )
        self.assertEqual(r_c.channel, "C")
        self.assertEqual(
            r_c.title,
            "Bootvine for Android v0.3.3-alpha.0.20261220 [C] Cortisol (Canary)",
        )

        for res in (r1, r2, r3, r4, r_d, r_rc_hotfix, r_alpha, r_m, r_c):
            self.assertIsNone(cjk_re.search(res.title), f"CJK found in title: {res.title!r}")
            self.assertIsNone(
                cjk_re.search(res.heading_suffix),
                f"CJK found in heading_suffix: {res.heading_suffix!r}",
            )

        # 6. Incompatible explicit channel must raise
        with self.assertRaises(NeuroChannelError):
            resolve_channel(parse_semver_tag("v0.4.0-rc.1"), requested_channel="E")
        with self.assertRaises(NeuroChannelError):
            resolve_channel(parse_semver_tag("v0.4.0"), requested_channel="D")

    def test_resolve_changelog_channel_suffix_normalizes_to_english(self) -> None:
        cjk_re = re.compile(r"[\u4e00-\u9fff]")
        cases = [
            ("v0.3.2", "", "[E] Endorphin (Stable)"),
            (
                "v0.3.2",
                "Bootvine for Android v0.3.2 [E] 内啡肽版 · Endorphin (Stable)",
                "[E] Endorphin (Stable)",
            ),
            (
                "v0.3.3",
                "Bootvine for Android v0.3.3 [S] 血清素版 · Serotonin (LTS)",
                "[S] Serotonin (LTS)",
            ),
            (
                "v0.3.3",
                "Bootvine for Android v0.3.3 [A] 肾上腺素版 · Adrenaline (Hotfix)",
                "[A] Adrenaline (Hotfix)",
            ),
            (
                "v0.3.2-alpha.3",
                "Bootvine for Android v0.3.2-alpha.3 [A] 肾上腺素版 · Adrenaline (Alpha)",
                "[A] Adrenaline (Alpha)",
            ),
            ("v0.3.2-alpha.3", "", "[A] Adrenaline (Alpha)"),
            (
                "v0.3.3-alpha.20261221",
                "Bootvine for Android v0.3.3-alpha.20261221 [M] 褪黑素版 · Melatonin (Nightly)",
                "[M] Melatonin (Nightly)",
            ),
            (
                "v0.3.3-alpha.0.20261221",
                "Bootvine for Android v0.3.3-alpha.0.20261221 [C] 皮质醇版 · Cortisol (Canary)",
                "[C] Cortisol (Canary)",
            ),
            ("v0.3.2-rc.1", "", "[D] Dopamine (Preview)"),
            ("v0.3.2-beta.2", "Bootvine v0.3.2-beta.2 [D] 多巴胺版 · Dopamine (Preview)", "[D] Dopamine (Preview)"),
        ]
        for ver, rel_name, expected in cases:
            with self.subTest(ver=ver, rel_name=rel_name):
                actual = resolve_changelog_channel_suffix(ver, rel_name)
                self.assertEqual(actual, expected)
                self.assertIsNone(cjk_re.search(actual))

    def test_sync_policy_and_downgrade_guard(self) -> None:
        # Main is at v0.4.0 (4_009_000)
        main_vc = parse_semver_tag("v0.4.0").version_code
        # [E] v0.4.1 -> syncs update.json, not legacy
        legacy, sync = evaluate_sync_policy(
            "E", False, parse_semver_tag("v0.4.1").version_code, main_vc, dry_run=False
        )
        self.assertFalse(legacy)
        self.assertTrue(sync)

        # [A] Hotfix on latest line (v0.4.1) -> syncs update.json
        legacy, sync = evaluate_sync_policy(
            "A", False, parse_semver_tag("v0.4.1").version_code, main_vc, dry_run=False
        )
        self.assertFalse(legacy)
        self.assertTrue(sync)

        # [S] LTS on older line (v0.3.3) -> legacy maintenance, never syncs update.json
        legacy, sync = evaluate_sync_policy(
            "S", False, parse_semver_tag("v0.3.3").version_code, main_vc, dry_run=False
        )
        self.assertTrue(legacy)
        self.assertFalse(sync)

        # [S] LTS even with higher versionCode -> never syncs main update.json
        legacy, sync = evaluate_sync_policy(
            "S", False, parse_semver_tag("v0.4.1").version_code, main_vc, dry_run=False
        )
        self.assertFalse(legacy)
        self.assertFalse(sync)

        # [A] Hotfix on older line (v0.3.4) -> legacy maintenance, never syncs update.json
        legacy, sync = evaluate_sync_policy(
            "A", False, parse_semver_tag("v0.3.4").version_code, main_vc, dry_run=False
        )
        self.assertTrue(legacy)
        self.assertFalse(sync)

        # [E] Regression or equality against main must raise
        with self.assertRaises(NeuroChannelError):
            evaluate_sync_policy(
                "E", False, parse_semver_tag("v0.3.3").version_code, main_vc, dry_run=False
            )
        with self.assertRaises(NeuroChannelError):
            evaluate_sync_policy("E", False, main_vc, main_vc, dry_run=False)

        # [A] Non-prerelease Hotfix with equal versionCode against main must raise
        with self.assertRaises(NeuroChannelError):
            evaluate_sync_policy("A", False, main_vc, main_vc, dry_run=False)

        # [A] Dry-run or prerelease Hotfix does not trip equal-versionCode guard
        legacy, sync = evaluate_sync_policy("A", False, main_vc, main_vc, dry_run=True)
        self.assertFalse(legacy)
        self.assertFalse(sync)
        legacy, sync = evaluate_sync_policy(
            "A", True, parse_semver_tag("v0.4.0-rc.1").version_code, main_vc, dry_run=False
        )
        self.assertFalse(legacy)
        self.assertFalse(sync)

        # Downgrade guard helper
        ok, _ = check_downgrade_guard(4_019_000, 4_009_000, "Bootvine v0.4.1 [E] Stable")
        self.assertTrue(ok)
        ok, msg = check_downgrade_guard(3_039_000, 4_009_000, "Bootvine v0.3.3 [A] Hotfix")
        self.assertFalse(ok)
        self.assertIn("Downgrade guard", msg)
        ok, msg = check_downgrade_guard(4_019_000, 4_009_000, "Bootvine v0.4.1 [S] LTS")
        self.assertFalse(ok)
        self.assertIn("[S]", msg)

    def test_fallback_callouts(self) -> None:
        p = parse_semver_tag("v0.3.3")
        self.assertIn("[!CAUTION]", build_fallback_callout("C", "Canary"))
        self.assertIn("[!WARNING]", build_fallback_callout("M", "Nightly"))
        self.assertIn("[!IMPORTANT]", build_fallback_callout("D", "Preview"))
        hotfix_box = build_fallback_callout("A", "Hotfix", parsed=p, prev_tag="v0.3.2")
        self.assertIn("[!IMPORTANT]", hotfix_box)
        self.assertIn("v0.3.2", hotfix_box)
        self.assertIn("[!WARNING]", build_fallback_callout("A", "Alpha"))
        self.assertEqual(build_fallback_callout("E", "Stable"), "")
        self.assertEqual(build_fallback_callout("S", "LTS"), "")

    def test_rolling_tag_computation(self) -> None:
        # When v0.3.2 final already exists, rolling automatically bumps to v0.3.3
        p_m, r_m = compute_rolling_tag(
            "M", "20261221", "v0.3.2", existing_tags=["v0.3.1", "v0.3.2"]
        )
        self.assertEqual(p_m.tag, "v0.3.3-alpha.20261221")
        self.assertEqual(r_m.channel, "M")
        self.assertGreater(p_m.version_code, 3_030_000)

        # When v0.3.3-rc.1 exists but final v0.3.3 does NOT, rolling stays on v0.3.3
        p_c, r_c = compute_rolling_tag(
            "C", "20261221", "v0.3.2", existing_tags=["v0.3.2", "v0.3.3-rc.1"]
        )
        self.assertEqual(p_c.tag, "v0.3.3-alpha.0.20261221")
        self.assertEqual(r_c.channel, "C")

        # Patch wrap-around 0.3.99 -> 0.4.0
        p_wrap, _ = compute_rolling_tag(
            "M", "20261221", "v0.3.99", existing_tags=["v0.3.99"]
        )
        self.assertEqual(p_wrap.tag, "v0.4.0-alpha.20261221")

        # Rolling tag selection must sort by versionCode rather than input/creatordate order.
        mixed_tags = [
            "v0.3.3-alpha.20261229",
            "v0.3.4-alpha.20261220",
            "v0.3.3-alpha.0.20261230",
            "v0.3.4-alpha.0.20261219",
            "v0.3.4",
            "not-a-tag",
        ]
        self.assertEqual(select_latest_rolling_tag(mixed_tags, "M"), "v0.3.4-alpha.20261220")
        self.assertEqual(select_latest_rolling_tag(mixed_tags, "C"), "v0.3.4-alpha.0.20261219")
        self.assertEqual(select_latest_rolling_tag(["v0.3.2"], "M"), "")

    def test_release_asset_metadata_and_digest_verification(self) -> None:
        payload = b"PK\x03\x04bootvine-test-zip-bytes"
        expected_sha = hashlib.sha256(payload).hexdigest()
        valid_asset = {
            "name": "bootvine-3029000-v0.3.2.zip",
            "browser_download_url": "https://github.com/HoneyWhiteCloud/Bootvine-for-Android/releases/download/v0.3.2/bootvine-3029000-v0.3.2.zip",
            "size": len(payload),
            "digest": f"sha256:{expected_sha.upper()}",
        }
        url, size, digest = validate_release_asset_metadata(valid_asset)
        self.assertEqual(url, valid_asset["browser_download_url"])
        self.assertEqual(size, len(payload))
        self.assertEqual(digest, expected_sha)
        self.assertEqual(
            verify_downloaded_release_asset(
                payload, size, digest, asset_name=valid_asset["name"]
            ),
            expected_sha,
        )

        # Non-HTTPS URL, bad sizes, and missing/invalid digests must fail.
        bad_assets = [
            {**valid_asset, "browser_download_url": "http://example.com/a.zip"},
            {**valid_asset, "browser_download_url": "file:///tmp/a.zip"},
            {**valid_asset, "size": 0},
            {**valid_asset, "size": -1},
            {**valid_asset, "size": True},
            {**valid_asset, "size": MAX_RELEASE_ASSET_BYTES + 1},
            {**valid_asset, "digest": ""},
            {**valid_asset, "digest": None},
            {**valid_asset, "digest": f"md5:{expected_sha}"},
            {**valid_asset, "digest": "sha256:not-hex"},
        ]
        for bad in bad_assets:
            with self.subTest(bad=bad):
                with self.assertRaises(NeuroChannelError):
                    validate_release_asset_metadata(bad)

        # Oversized, truncated, or SHA-256-tampered payloads must fail.
        with self.assertRaises(NeuroChannelError):
            verify_downloaded_release_asset(
                b"x" * 17, 17, expected_sha, max_bytes=16
            )
        with self.assertRaises(NeuroChannelError):
            verify_downloaded_release_asset(payload[:-1], len(payload), expected_sha)
        with self.assertRaises(NeuroChannelError):
            verify_downloaded_release_asset(
                payload[:-1] + b"X", len(payload), expected_sha
            )

    def test_ci_scope_and_rolling_module_path_filters(self) -> None:
        # 1. Pure WebUI or non-validator docs/metadata skip CI Job 2 Android NDK build
        for ev in ("push", "pull_request"):
            needs, reason = evaluate_ci_android_build_scope(
                ev,
                [
                    "webui/index.html",
                    "webui/src/components/AppShell.tsx",
                    "webui/src/styles/styles.css",
                    "scripts/test-webui-contracts.mjs",
                ],
            )
            self.assertFalse(needs, reason)

            needs_docs, reason_docs = evaluate_ci_android_build_scope(
                ev,
                [
                    "README.md",
                    "README_TW.md",
                    "docs/en/USAGE.md",
                    "docs/assets/boot-canvas.png",
                    "CHANGELOG.md",
                    ".gitignore",
                    ".github/ISSUE_TEMPLATE/bug.yml",
                ],
            )
            self.assertFalse(needs_docs, reason_docs)

        # 2. Any native, packaging, store-manifest, or workflow path forces full CI build
        must_build_paths = [
            ["bootvine-android/src/lib.rs"],
            ["bootvine-screen/src/lib.rs"],
            ["android-surface-host/src/bootvine/SurfaceHost.java"],
            ["packaging/ksu-module/customize.sh"],
            ["packaging/ksu-module/module.prop", "webui/index.html"],
            ["Cargo.lock"],
            ["module.yaml"],
            ["docs/STORE.md"],
            [".github/workflows/ci.yml"],
            ["scripts/build-android-module.sh"],
            ["webui/src/main.ts", "bootvine-android/src/runtime.rs"],
        ]
        for paths in must_build_paths:
            with self.subTest(paths=paths):
                needs, _ = evaluate_ci_android_build_scope("push", paths)
                self.assertTrue(needs)

        # 3. Manual dispatch, missing baseline, or empty diff fail-safe to full CI build
        self.assertTrue(
            evaluate_ci_android_build_scope("workflow_dispatch", ["webui/index.html"])[0]
        )
        self.assertTrue(evaluate_ci_android_build_scope("push", None)[0])
        self.assertTrue(evaluate_ci_android_build_scope("push", [])[0])

        # 4. Option A rolling Nightly policy: docs/metadata skip, WebUI & native build
        self.assertFalse(
            has_rolling_module_changes(
                [
                    "README.md",
                    "README_EN.md",
                    "docs/STORE.md",
                    "docs/zh-TW/USAGE.md",
                    "CHANGELOG.md",
                    ".gitignore",
                    ".github/workflows/ci.yml",
                    "scripts/neuro_channel.py",
                    "scripts/verify-module-zip.py",
                    "scripts/test-webui-contracts.mjs",
                ]
            )
        )
        self.assertFalse(has_rolling_module_changes([]))
        self.assertTrue(has_rolling_module_changes(["webui/src/styles/styles.css"]))
        self.assertTrue(
            has_rolling_module_changes(["README.md", "webui/src/components/TopAppBar.tsx"])
        )
        self.assertTrue(has_rolling_module_changes(["bootvine-android/src/lib.rs"]))
        self.assertTrue(has_rolling_module_changes(["packaging/ksu-module/action.sh"]))

    def test_git_repo_ci_scope_and_rolling_idle_skip(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = pathlib.Path(tmp)
            repo = tmp_dir / "repo"
            repo.mkdir()
            self.assertEqual(_run_git(repo, ["init", "-b", "main"]).returncode, 0)
            _run_git(repo, ["config", "user.name", "Test"])
            _run_git(repo, ["config", "user.email", "test@example.com"])
            _run_git(repo, ["config", "commit.gpgsign", "false"])
            _run_git(repo, ["config", "tag.gpgsign", "false"])

            def write_and_commit(files: Mapping[str, str], msg: str) -> str:
                for rel, content in files.items():
                    target = repo / rel
                    target.parent.mkdir(parents=True, exist_ok=True)
                    target.write_text(content, encoding="utf-8")
                self.assertEqual(_run_git(repo, ["add", "-A"]).returncode, 0)
                self.assertEqual(_run_git(repo, ["commit", "-m", msg]).returncode, 0)
                return _run_git(repo, ["rev-parse", "HEAD"]).stdout.strip()

            c_base = write_and_commit(
                {
                    "packaging/ksu-module/module.prop": "id=bootvine\nversion=v0.3.3-rc.2\nversionCode=3038002\n",
                    "bootvine-android/src/lib.rs": "pub fn ok() {}\n",
                    "webui/index.html": "<html>v0.3.3-rc.2</html>\n",
                },
                "chore(release): v0.3.3-rc.2",
            )
            self.assertEqual(_run_git(repo, ["tag", "v0.3.3-rc.2", c_base]).returncode, 0)

            # Canary tag on c_base must not outrank v0.3.3-rc.2 for Nightly [M] baseline
            self.assertEqual(
                select_nearest_merged_release_tag(repo, min_offset=4000),
                ("v0.3.3-rc.2", c_base),
            )

            # Commit 1: pure docs + .gitignore change
            c_docs = write_and_commit(
                {"README.md": "# Bootvine\n", ".gitignore": "/.bootvine/\n"},
                "docs: update readme and gitignore",
            )
            self.assertEqual(
                resolve_ci_changed_paths(repo, "push", before_sha=c_base, after_sha=c_docs),
                [".gitignore", "README.md"],
            )
            self.assertFalse(
                evaluate_ci_android_build_scope(
                    "push",
                    resolve_ci_changed_paths(repo, "push", before_sha=c_base, after_sha=c_docs),
                )[0]
            )

            # Scheduled Nightly after docs-only commit since v0.3.3-rc.2 must idle-skip
            out_file = tmp_dir / "gh_out.txt"
            old_env = os.environ.copy()
            try:
                os.environ.update(
                    {
                        "GITHUB_OUTPUT": str(out_file),
                        "EVENT_NAME": "schedule",
                        "INPUT_CHANNEL": "M",
                        "INPUT_FORCE": "false",
                        "INPUT_DRY_RUN": "false",
                    }
                )
                args = build_parser().parse_args(
                    ["resolve-rolling", "--repo-root", str(repo), "--date", "20261229"]
                )
                self.assertEqual(cmd_resolve_rolling(args), 0)
                out_text = out_file.read_text(encoding="utf-8")
                self.assertIn("should_build=false", out_text)
                self.assertIn("Only non-module docs/metadata changed", out_text)

                # Commit 2: WebUI update -> CI skips Android NDK build, but Nightly DOES build!
                c_webui = write_and_commit(
                    {"webui/src/app.ts": "export const style = 'miuix';\n"},
                    "feat(webui): update style",
                )
                pr_paths = resolve_ci_changed_paths(
                    repo, "pull_request", pr_base_sha=c_docs, pr_head_sha=c_webui
                )
                self.assertEqual(pr_paths, ["webui/src/app.ts"])
                self.assertFalse(evaluate_ci_android_build_scope("pull_request", pr_paths)[0])

                out_file.write_text("", encoding="utf-8")
                self.assertEqual(cmd_resolve_rolling(args), 0)
                out_text_webui = out_file.read_text(encoding="utf-8")
                self.assertIn("should_build=true", out_text_webui)
            finally:
                os.environ.clear()
                os.environ.update(old_env)


def run_self_test() -> int:
    suite = unittest.defaultTestLoader.loadTestsFromTestCase(NeuroChannelSelfTest)
    result = unittest.TextTestRunner(verbosity=2).run(suite)
    return 0 if result.wasSuccessful() else 1


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Neuro-Channel Release Spec utility")
    parser.add_argument(
        "--self-test", action="store_true", help="Run built-in unit self-test suite"
    )
    sub = parser.add_subparsers(dest="command")

    p_rel = sub.add_parser("resolve-release", help="Resolve release metadata & sync versions")
    p_rel.add_argument("--repo-root", default=".")

    p_apply = sub.add_parser("apply-version", help="Sync module.prop and webui/index.html")
    p_apply.add_argument("--repo-root", default=".")
    p_apply.add_argument("--version", required=True)
    p_apply.add_argument("--version-code", type=int, default=None)

    p_notes = sub.add_parser("compose-notes", help="Compose dist/RELEASE_NOTES.md & stage attested ZIP")
    p_notes.add_argument("--repo-root", default=".")
    p_notes.add_argument("--attested-dir", default="/tmp")
    p_notes.add_argument("--module-version", default="")
    p_notes.add_argument("--release-tag", default="")
    p_notes.add_argument("--version-code", type=int, default=0)
    p_notes.add_argument("--expected-asset", default="")
    p_notes.add_argument("--channel", default="")
    p_notes.add_argument("--anchor", default="")
    p_notes.add_argument("--force-git-log", action="store_true")

    p_roll = sub.add_parser("resolve-rolling", help="Resolve [M] Nightly / [C] Canary rolling build")
    p_roll.add_argument("--repo-root", default=".")
    p_roll.add_argument("--date", default="", help="Override YYYYMMDD date (testing)")

    p_ci = sub.add_parser(
        "resolve-ci-scope",
        help="Determine whether CI needs multi-ABI Android NDK build & ZIP artifacts",
    )
    p_ci.add_argument("--repo-root", default=".")

    p_pub = sub.add_parser("publish-github-release", help="Publish atomic immutable GitHub Release")
    p_pub.add_argument("--zip", required=True)
    p_pub.add_argument("--notes-file", required=True)

    return parser


def main(argv: Sequence[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    if args.self_test:
        return run_self_test()
    if args.command == "resolve-release":
        return cmd_resolve_release(args)
    if args.command == "apply-version":
        return cmd_apply_version(args)
    if args.command == "compose-notes":
        return cmd_compose_notes(args)
    if args.command == "resolve-rolling":
        return cmd_resolve_rolling(args)
    if args.command == "resolve-ci-scope":
        return cmd_resolve_ci_scope(args)
    if args.command == "publish-github-release":
        return cmd_publish_github_release(args)
    parser.print_help()
    return 1


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except NeuroChannelError as err:
        print(f"::error::{err}", file=sys.stderr)
        raise SystemExit(1)
