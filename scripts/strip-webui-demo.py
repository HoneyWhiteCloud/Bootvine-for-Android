#!/usr/bin/env python3
"""Strip browser-only Live Server demo blocks and compact staged WebUI assets.

Runs ONLY against a temporary build staging directory (never against
packaging/ksu-module/webroot in the repository working tree).
"""

from __future__ import annotations

import pathlib
import re
import shutil
import subprocess
import sys

HTML_DEMO_RE = re.compile(r"<!--\s*@DEMO_START\s*-->.*?<!--\s*@DEMO_END\s*-->", re.DOTALL)
JS_CSS_DEMO_RE = re.compile(r"/\*\s*@DEMO_START\s*\*/.*?/\*\s*@DEMO_END\s*\*/", re.DOTALL)
JS_FLAG_RE = re.compile(r"/\*\s*@DEMO_FLAG_START\s*\*/.*?/\*\s*@DEMO_FLAG_END\s*\*/", re.DOTALL)

HTML_COMMENT_RE = re.compile(r"<!--(?!\[if).*?-->", re.DOTALL)
CSS_COMMENT_RE = re.compile(r"/\*.*?\*/", re.DOTALL)

FORBIDDEN_AFTER_STRIP = (
    "buildDemoMockReport",
    "buildDemoBootReport",
    "demoBanner",
    "demo_banner",
    "toast_demo_preview",
    "@DEMO_START",
    "@DEMO_END",
    "@DEMO_FLAG_START",
    "@DEMO_FLAG_END",
)


def assert_balanced_markers(name: str, text: str) -> None:
    for start_tag, end_tag in (
        ("@DEMO_START", "@DEMO_END"),
        ("@DEMO_FLAG_START", "@DEMO_FLAG_END"),
    ):
        starts = len(re.findall(re.escape(start_tag), text))
        ends = len(re.findall(re.escape(end_tag), text))
        if starts != ends:
            raise SystemExit(
                f"[strip-webui-demo] Unbalanced {start_tag}/{end_tag} markers in {name}: {starts} vs {ends}"
            )


def compact_lines(text: str, strip_line_comments: bool = False) -> str:
    out_lines: list[str] = []
    for raw in text.splitlines():
        stripped = raw.strip()
        if not stripped:
            continue
        if strip_line_comments and stripped.startswith("//"):
            continue
        out_lines.append(stripped)
    return "\n".join(out_lines) + "\n"


def process_html(text: str) -> str:
    assert_balanced_markers("index.html", text)
    text = HTML_DEMO_RE.sub("", text)
    text = HTML_COMMENT_RE.sub("", text)
    return compact_lines(text, strip_line_comments=False)


def process_css(text: str) -> str:
    assert_balanced_markers("styles.css", text)
    text = JS_CSS_DEMO_RE.sub("", text)
    text = CSS_COMMENT_RE.sub("", text)
    return compact_lines(text, strip_line_comments=False)


def process_js(name: str, text: str) -> str:
    assert_balanced_markers(name, text)
    text = JS_FLAG_RE.sub("false", text)
    text = JS_CSS_DEMO_RE.sub("", text)
    return compact_lines(text, strip_line_comments=True)


def main() -> int:
    if len(sys.argv) != 2:
        print("Usage: strip-webui-demo.py <staged-webroot-dir>", file=sys.stderr)
        return 2

    target_dir = pathlib.Path(sys.argv[1]).resolve()
    repo_webroot = (
        pathlib.Path(__file__).resolve().parent.parent / "packaging" / "ksu-module" / "webroot"
    ).resolve()
    if target_dir == repo_webroot:
        print(
            "[strip-webui-demo] Refusing to mutate repository source packaging/ksu-module/webroot directly!",
            file=sys.stderr,
        )
        return 2

    if not target_dir.is_dir():
        print(f"[strip-webui-demo] Directory not found: {target_dir}", file=sys.stderr)
        return 2

    processors = {
        "index.html": process_html,
        "styles.css": process_css,
        "i18n.js": lambda s: process_js("i18n.js", s),
        "app.js": lambda s: process_js("app.js", s),
    }

    before_total = 0
    after_total = 0

    for filename, fn in processors.items():
        path = target_dir / filename
        raw_bytes = path.read_bytes()
        before_total += len(raw_bytes)
        transformed = fn(raw_bytes.decode("utf-8"))

        for token in FORBIDDEN_AFTER_STRIP:
            if token in transformed:
                print(
                    f"[strip-webui-demo] Residual demo token {token!r} found in {filename}!",
                    file=sys.stderr,
                )
                return 1

        out_bytes = transformed.encode("utf-8")
        after_total += len(out_bytes)
        path.write_bytes(out_bytes)

    node_bin = shutil.which("node")
    if node_bin:
        for js_name in ("i18n.js", "app.js"):
            subprocess.run([node_bin, "--check", str(target_dir / js_name)], check=True)

    saved = before_total - after_total
    pct = (saved / before_total * 100.0) if before_total else 0.0
    print(
        f"[strip-webui-demo] Stripped demo code & compacted staged webroot: "
        f"{before_total:,} B -> {after_total:,} B (-{saved:,} B, -{pct:.1f}%)"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
