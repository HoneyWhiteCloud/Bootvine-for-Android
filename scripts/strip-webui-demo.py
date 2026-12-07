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
        pattern = re.compile(f"{re.escape(start_tag)}|{re.escape(end_tag)}")
        depth = 0
        for match in pattern.finditer(text):
            token = match.group(0)
            line_no = text.count("\n", 0, match.start()) + 1
            if token == start_tag:
                if depth != 0:
                    raise SystemExit(
                        f"[strip-webui-demo] Nested {start_tag} marker in {name}:{line_no}"
                    )
                depth = 1
            else:
                if depth != 1:
                    raise SystemExit(
                        f"[strip-webui-demo] Unmatched or inverted {end_tag} marker in {name}:{line_no}"
                    )
                depth = 0
        if depth != 0:
            raise SystemExit(f"[strip-webui-demo] Unclosed {start_tag} marker in {name}")


def strip_css_comments(text: str) -> str:
    """Strip CSS /* ... */ comments without modifying single/double-quoted strings."""
    out: list[str] = []
    i = 0
    n = len(text)
    quote: str | None = None
    while i < n:
        ch = text[i]
        if quote is not None:
            out.append(ch)
            if ch == "\\" and i + 1 < n:
                i += 1
                out.append(text[i])
            elif ch == quote:
                quote = None
            i += 1
            continue
        if ch in ("'", '"'):
            quote = ch
            out.append(ch)
            i += 1
            continue
        if ch == "/" and i + 1 < n and text[i + 1] == "*":
            end = text.find("*/", i + 2)
            if end == -1:
                break
            i = end + 2
            continue
        out.append(ch)
        i += 1
    return "".join(out)


def compact_lines(text: str) -> str:
    out_lines: list[str] = []
    for raw in text.splitlines():
        stripped = raw.strip()
        if not stripped:
            continue
        out_lines.append(stripped)
    if not out_lines:
        return ""
    return "\n".join(out_lines) + "\n"


def strip_html_comments_safe(text: str) -> str:
    """Strip non-conditional HTML comments outside <script>/<style>/<pre>/<textarea>."""
    raw_block_re = re.compile(
        r"(<(?:script|style|pre|textarea)\b[^>]*>.*?</(?:script|style|pre|textarea)\s*>)",
        re.IGNORECASE | re.DOTALL,
    )
    comment_re = re.compile(r"<!--(?!\[if).*?-->", re.DOTALL)
    parts = raw_block_re.split(text)
    out_parts: list[str] = []
    for idx, part in enumerate(parts):
        if idx % 2 == 1:
            out_parts.append(part)
        else:
            out_parts.append(comment_re.sub("", part))
    return "".join(out_parts)


def compact_html_safe(text: str) -> str:
    """Compact blank lines and indentation outside <pre>/<textarea> blocks."""
    preserve_re = re.compile(
        r"(<(?:pre|textarea)\b[^>]*>.*?</(?:pre|textarea)\s*>)",
        re.IGNORECASE | re.DOTALL,
    )
    parts = preserve_re.split(text)
    out_chunks: list[str] = []
    for idx, part in enumerate(parts):
        if idx % 2 == 1:
            out_chunks.append(part)
        else:
            compacted = compact_lines(part)
            if compacted:
                out_chunks.append(compacted.rstrip("\n"))
    if not out_chunks:
        return ""
    return "\n".join(out_chunks) + "\n"


def compact_js_safe(text: str) -> str:
    """Strip standalone // comment lines and blank lines while preserving strings,
    template literals (including multiline indentation & // lines), and regex literals."""
    out_lines: list[str] = []
    in_block_comment = False
    # Stack of lexical contexts: "template" or "expr" (nested ${...} inside template)
    stack: list[str] = []
    expr_brace_depths: list[int] = []

    for raw in text.splitlines():
        line_starts_in_template = bool(stack) and stack[-1] == "template"
        line_starts_in_block = in_block_comment

        # Scan the line lexically to update state across line boundaries
        i = 0
        n = len(raw)
        quote: str | None = None
        in_regex = False
        in_regex_class = False
        last_sig: str = ""
        first_non_ws_idx = -1
        starts_with_line_comment = False

        while i < n:
            ch = raw[i]
            if first_non_ws_idx == -1 and not ch.isspace():
                first_non_ws_idx = i
                if (
                    not in_block_comment
                    and not (stack and stack[-1] == "template")
                    and ch == "/"
                    and i + 1 < n
                    and raw[i + 1] == "/"
                ):
                    starts_with_line_comment = True
                    break

            if in_block_comment:
                if ch == "*" and i + 1 < n and raw[i + 1] == "/":
                    in_block_comment = False
                    i += 2
                    continue
                i += 1
                continue

            if quote is not None:
                if ch == "\\" and i + 1 < n:
                    i += 2
                    continue
                if ch == quote:
                    quote = None
                    last_sig = "val"
                i += 1
                continue

            if in_regex:
                if ch == "\\" and i + 1 < n:
                    i += 2
                    continue
                if ch == "[":
                    in_regex_class = True
                elif ch == "]":
                    in_regex_class = False
                elif ch == "/" and not in_regex_class:
                    in_regex = False
                    last_sig = "val"
                i += 1
                continue

            if stack and stack[-1] == "template":
                if ch == "\\" and i + 1 < n:
                    i += 2
                    continue
                if ch == "`":
                    stack.pop()
                    last_sig = "val"
                    i += 1
                    continue
                if ch == "$" and i + 1 < n and raw[i + 1] == "{":
                    stack.append("expr")
                    expr_brace_depths.append(0)
                    last_sig = "("
                    i += 2
                    continue
                i += 1
                continue

            # Normal JS code context (top-level or inside template ${...})
            if ch in ("'", '"'):
                quote = ch
                i += 1
                continue
            if ch == "`":
                stack.append("template")
                i += 1
                continue
            if ch == "/" and i + 1 < n:
                nxt = raw[i + 1]
                if nxt == "/":
                    break
                if nxt == "*":
                    in_block_comment = True
                    i += 2
                    continue
                if last_sig in ("", "(", "[", "{", ",", ";", ":", "=", "?", "!", "&", "|", "^", "~", "+", "-", "*", "%", "<", ">", "kw"):
                    in_regex = True
                    in_regex_class = False
                    i += 1
                    continue
            if stack and stack[-1] == "expr":
                if ch == "{":
                    expr_brace_depths[-1] += 1
                elif ch == "}":
                    if expr_brace_depths[-1] == 0:
                        expr_brace_depths.pop()
                        stack.pop()
                        i += 1
                        continue
                    expr_brace_depths[-1] -= 1

            if ch.isalpha() or ch in ("_", "$"):
                j = i + 1
                while j < n and (raw[j].isalnum() or raw[j] in ("_", "$")):
                    j += 1
                word = raw[i:j]
                if word in ("return", "case", "throw", "typeof", "void", "delete", "in", "instanceof", "of", "new", "yield", "await"):
                    last_sig = "kw"
                else:
                    last_sig = "val"
                i = j
                continue
            if ch.isdigit():
                while i < n and (raw[i].isalnum() or raw[i] in (".", "_")):
                    i += 1
                last_sig = "val"
                continue
            if not ch.isspace():
                last_sig = ch
            i += 1

        if line_starts_in_template:
            out_lines.append(raw)
            continue
        if line_starts_in_block:
            stripped = raw.strip()
            if stripped:
                out_lines.append(stripped)
            continue
        if starts_with_line_comment:
            continue
        stripped = raw.strip()
        if not stripped:
            continue
        out_lines.append(stripped)

    if not out_lines:
        return ""
    return "\n".join(out_lines) + "\n"


def process_html(name: str, text: str) -> str:
    assert_balanced_markers(name, text)
    text = HTML_DEMO_RE.sub("", text)
    text = strip_html_comments_safe(text)
    return compact_html_safe(text)


def process_css(name: str, text: str) -> str:
    assert_balanced_markers(name, text)
    text = JS_CSS_DEMO_RE.sub("", text)
    text = strip_css_comments(text)
    return compact_lines(text)


def process_js(name: str, text: str) -> str:
    assert_balanced_markers(name, text)
    text = JS_FLAG_RE.sub("false", text)
    text = JS_CSS_DEMO_RE.sub("", text)
    return compact_js_safe(text)


def main() -> int:
    if len(sys.argv) != 2:
        print("Usage: strip-webui-demo.py <staged-webroot-dir>", file=sys.stderr)
        return 2

    target_dir = pathlib.Path(sys.argv[1]).resolve()
    repo_root = pathlib.Path(__file__).resolve().parent.parent.resolve()
    repo_webroot = (repo_root / "packaging" / "ksu-module" / "webroot").resolve()
    if (
        target_dir == repo_webroot
        or target_dir.is_relative_to(repo_webroot)
        or repo_webroot.is_relative_to(target_dir)
    ):
        print(
            "[strip-webui-demo] Refusing to mutate repository source packaging/ksu-module/webroot!",
            file=sys.stderr,
        )
        return 2

    if not target_dir.is_dir():
        print(f"[strip-webui-demo] Directory not found: {target_dir}", file=sys.stderr)
        return 2

    before_total = 0
    after_total = 0
    js_files: list[pathlib.Path] = []
    removed_files: list[str] = []

    for path in sorted(target_dir.rglob("*")):
        if not path.is_file():
            continue
        rel_name = path.relative_to(target_dir).as_posix()
        suffix = path.suffix.lower()
        if suffix == ".html":
            fn = lambda s, n=rel_name: process_html(n, s)
        elif suffix == ".css":
            fn = lambda s, n=rel_name: process_css(n, s)
        elif suffix == ".js":
            fn = lambda s, n=rel_name: process_js(n, s)
        else:
            continue

        raw_bytes = path.read_bytes()
        before_total += len(raw_bytes)
        transformed = fn(raw_bytes.decode("utf-8"))

        for token in FORBIDDEN_AFTER_STRIP:
            if token in transformed:
                print(
                    f"[strip-webui-demo] Residual demo token {token!r} found in {rel_name}!",
                    file=sys.stderr,
                )
                return 1

        if not transformed.strip():
            path.unlink()
            removed_files.append(rel_name)
            continue

        out_bytes = transformed.encode("utf-8")
        after_total += len(out_bytes)
        path.write_bytes(out_bytes)
        if suffix == ".js":
            js_files.append(path)

    node_bin = shutil.which("node")
    if node_bin:
        for js_path in js_files:
            subprocess.run([node_bin, "--check", str(js_path)], check=True)
    else:
        print(
            "[strip-webui-demo] Warning: 'node' not found on PATH; skipped JS syntax check.",
            file=sys.stderr,
        )

    saved = before_total - after_total
    pct = (saved / before_total * 100.0) if before_total else 0.0
    removed_note = f", removed {len(removed_files)} empty demo file(s): {', '.join(removed_files)}" if removed_files else ""
    print(
        f"[strip-webui-demo] Stripped demo code & compacted staged webroot: "
        f"{before_total:,} B -> {after_total:,} B (-{saved:,} B, -{pct:.1f}%{removed_note})"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
