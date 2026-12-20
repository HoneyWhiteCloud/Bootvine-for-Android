import { DEFAULT_CONFIG } from "./constants";
import type { BootvineConfig, ExecResult, OrientationMode } from "./types";

let cbSeq = 0;

export function detectNativeBridge(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.ksu !== "undefined" &&
    typeof window.ksu.exec === "function"
  );
}

export function execRoot(command: string, timeoutMs = 0): Promise<ExecResult> {
  return new Promise((resolve) => {
    if (!detectNativeBridge() || !window.ksu) {
      resolve({ errno: 127, stdout: "", stderr: "browser-demo-mode" });
      return;
    }
    cbSeq += 1;
    const cbName = `__bootvine_cb_${Date.now()}_${cbSeq}` as const;
    const winRecord = window as unknown as Record<string, unknown>;
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const finish = (result: ExecResult) => {
      if (settled) return;
      settled = true;
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      delete winRecord[cbName];
      resolve(result);
    };

    winRecord[cbName] = (errno?: unknown, stdout?: unknown, stderr?: unknown) => {
      finish({
        errno: Number(errno ?? 0),
        stdout: String(stdout ?? ""),
        stderr: String(stderr ?? ""),
      });
    };

    if (timeoutMs > 0) {
      timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        timer = null;
        winRecord[cbName] = () => {
          delete winRecord[cbName];
        };
        setTimeout(() => {
          delete winRecord[cbName];
        }, 30000);
        resolve({
          errno: 124,
          stdout: "",
          stderr: `ksu.exec timed out after ${timeoutMs}ms`,
        });
      }, timeoutMs);
    }

    try {
      // Android WebView @JavascriptInterface always reports Function.length === 0,
      // and the 1-arg ksu.exec(cmd) overload (ShellUtils.fastCmd) only returns the
      // last line of stdout. Always prefer the standard 3-arg async callback API.
      const maybeSync = window.ksu.exec(command, "{}", cbName);
      if (typeof maybeSync === "string") {
        finish({ errno: 0, stdout: maybeSync, stderr: "" });
      }
    } catch (asyncErr) {
      try {
        const out = window.ksu.exec(command);
        finish({ errno: 0, stdout: String(out ?? ""), stderr: "" });
      } catch (syncErr) {
        finish({ errno: 1, stdout: "", stderr: String(syncErr || asyncErr) });
      }
    }
  });
}

export function execRootWithTimeout(command: string, timeoutMs = 4200): Promise<ExecResult> {
  return execRoot(command, timeoutMs);
}

export function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function parseJsonFromStdout<T = unknown>(raw: unknown): T | null {
  const trimmed = String(raw ?? "").trim();
  const start = trimmed.indexOf("{");
  const end = trimmed.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(trimmed.slice(start, end + 1)) as T;
  } catch {
    return null;
  }
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    if (typeof document === "undefined" || !document.body) {
      return false;
    }
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    ta.style.pointerEvents = "none";
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try {
      ok = document.execCommand("copy");
    } catch {
      ok = false;
    }
    ta.remove();
    return ok;
  }
}

export function createMenuCheckSvg(): SVGSVGElement {
  const svgNS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(svgNS, "svg");
  svg.setAttribute("class", "md-menu-check");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2.4");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  const poly = document.createElementNS(svgNS, "polyline");
  poly.setAttribute("points", "20 6 9 17 4 12");
  svg.appendChild(poly);
  return svg;
}

export function utf8ToBase64(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

export function shQuote(str: unknown): string {
  return `'${String(str ?? "").replace(/'/g, "'\\''")}'`;
}

export const MAX_B64_WRITE_CHUNK = 49152; // 36 KiB raw / 48 KiB Base64 (exact multiple of 4)

export interface WriteBase64FileOptions {
  mode?: string;
  parentDir?: string;
  allowEmpty?: boolean;
}

export async function writeBase64FileChunked(
  targetPath: string,
  b64: string,
  opts: WriteBase64FileOptions = {}
): Promise<{ ok: boolean; error: string }> {
  if (!/^[A-Za-z0-9+/=]*$/.test(b64)) {
    return { ok: false, error: "invalid base64 payload" };
  }
  const mode = opts.mode;
  if (mode !== undefined && !/^[0-7]{3,4}$/.test(mode)) {
    return { ok: false, error: `invalid file mode: ${mode}` };
  }
  const tmpPath = `${targetPath}.tmp`;
  const qTmp = shQuote(tmpPath);
  const qTarget = shQuote(targetPath);
  const modeSuffix = mode ? ` && chmod ${mode} ${qTarget}` : "";
  const nonEmptyGuard = opts.allowEmpty ? "" : `[ -s ${qTmp} ] && `;

  if (!opts.parentDir && b64.length <= MAX_B64_WRITE_CHUNK) {
    const singleCmd =
      `{ printf '%s' '${b64}' | /system/bin/base64 -d > ${qTmp} && ` +
      `${nonEmptyGuard}mv -f ${qTmp} ${qTarget}${modeSuffix}; } || ` +
      `{ rc=$?; rm -f ${qTmp} 2>/dev/null; exit "$rc"; }`;
    const res = await execRootWithTimeout(singleCmd, 4000);
    if (res.errno !== 0) {
      return { ok: false, error: res.stderr || `errno=${res.errno}` };
    }
    return { ok: true, error: "" };
  }

  const prepCmd = opts.parentDir
    ? `mkdir -p ${shQuote(opts.parentDir)} && rm -f ${qTmp}`
    : `rm -f ${qTmp}`;
  const prepRes = await execRootWithTimeout(prepCmd, 2500);
  if (prepRes.errno !== 0) {
    return { ok: false, error: prepRes.stderr || `errno=${prepRes.errno}` };
  }

  const totalChunks = Math.max(1, Math.ceil(b64.length / MAX_B64_WRITE_CHUNK));
  for (let i = 0; i < totalChunks; i += 1) {
    const chunk = b64.slice(i * MAX_B64_WRITE_CHUNK, (i + 1) * MAX_B64_WRITE_CHUNK);
    const redir = i === 0 ? ">" : ">>";
    const chunkCmd = `printf '%s' '${chunk}' | /system/bin/base64 -d ${redir} ${qTmp}`;
    const chunkRes = await execRootWithTimeout(chunkCmd, 3500);
    if (chunkRes.errno !== 0) {
      await execRootWithTimeout(`rm -f ${qTmp} 2>/dev/null`, 1200);
      return { ok: false, error: chunkRes.stderr || `errno=${chunkRes.errno}` };
    }
  }

  const finalizeRes = await execRootWithTimeout(
    `${nonEmptyGuard}mv -f ${qTmp} ${qTarget}${modeSuffix}`,
    2500
  );
  if (finalizeRes.errno !== 0) {
    await execRootWithTimeout(`rm -f ${qTmp} 2>/dev/null`, 1200);
    return { ok: false, error: finalizeRes.stderr || `errno=${finalizeRes.errno}` };
  }
  return { ok: true, error: "" };
}

export function clampInt(raw: unknown, min: number, max: number, fallback: number): number {
  if (raw === "" || raw === null || raw === undefined) return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

export function clampFloat(raw: unknown, min: number, max: number, fallback: number): number {
  if (raw === "" || raw === null || raw === undefined) return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

export function escapeTomlString(str: unknown): string {
  return String(str ?? "")
    .replace(/\r\n|\r|\n/g, " ")
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/\x08/g, "\\b")
    .replace(/\f/g, "\\f")
    .replace(/\t/g, "\\t")
    .replace(/[\x00-\x1f\x7f]/g, (ch) =>
      `\\u${ch.charCodeAt(0).toString(16).padStart(4, "0")}`
    );
}

function parseTomlTableHeaderRoot(trimmedLine: string): string | null {
  if (!trimmedLine.startsWith("[")) return null;
  const isArrayTable = trimmedLine.startsWith("[[");
  const openLen = isArrayTable ? 2 : 1;
  const closeToken = isArrayTable ? "]]" : "]";
  let inDouble = false;
  let inSingle = false;
  let escaped = false;
  let closeIdx = -1;
  for (let i = openLen; i < trimmedLine.length; i += 1) {
    const ch = trimmedLine[i];
    if (inDouble) {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inDouble = false;
      }
      continue;
    }
    if (inSingle) {
      if (ch === "'") inSingle = false;
      continue;
    }
    if (ch === '"') {
      inDouble = true;
    } else if (ch === "'") {
      inSingle = true;
    } else if (ch === "#") {
      break;
    } else if (isArrayTable ? ch === "]" && trimmedLine[i + 1] === "]" : ch === "]") {
      closeIdx = i;
      break;
    }
  }
  if (closeIdx < 0) return null;
  const after = trimmedLine.slice(closeIdx + closeToken.length).trim();
  if (after && !after.startsWith("#")) return null;
  const inner = trimmedLine.slice(openLen, closeIdx).trim();
  if (!inner) return null;
  const segMatch = inner.match(/^(?:"((?:[^"\\]|\\.)*)"|'([^']*)'|([A-Za-z0-9_-]+))\s*(?:\.|$)/);
  if (!segMatch) return null;
  return segMatch[1] ?? segMatch[2] ?? segMatch[3] ?? null;
}

export function extractColorsTomlSections(rawToml: unknown): string {
  const text = String(rawToml ?? "");
  if (!text) return "";
  const lines = text.split(/\r?\n/);
  const sections: string[] = [];
  let current: string[] | null = null;
  let multilineDelim: '"""' | "'''" | null = null;

  const flushCurrent = () => {
    if (!current) return;
    while (current.length > 0 && current[current.length - 1].trim() === "") {
      current.pop();
    }
    if (current.length > 0) sections.push(current.join("\n"));
    current = null;
  };

  for (const line of lines) {
    const trimmed = line.trim();
    if (!multilineDelim) {
      const rootKey = parseTomlTableHeaderRoot(trimmed);
      if (rootKey !== null) {
        flushCurrent();
        if (rootKey === "colors") {
          current = [line];
        }
        continue;
      }
    }

    if (current) {
      current.push(line);
    }

    let i = 0;
    let inSingle = false;
    let inDouble = false;
    let escaped = false;
    while (i < line.length) {
      if (multilineDelim) {
        if (multilineDelim === '"""' && line[i] === "\\" && !escaped) {
          escaped = true;
          i += 1;
          continue;
        }
        if (!escaped && line.startsWith(multilineDelim, i)) {
          multilineDelim = null;
          i += 3;
          continue;
        }
        escaped = false;
        i += 1;
        continue;
      }
      const ch = line[i];
      if (inDouble) {
        if (escaped) escaped = false;
        else if (ch === "\\") escaped = true;
        else if (ch === '"') inDouble = false;
        i += 1;
        continue;
      }
      if (inSingle) {
        if (ch === "'") inSingle = false;
        i += 1;
        continue;
      }
      if (ch === "#") break;
      if (line.startsWith('"""', i)) {
        multilineDelim = '"""';
        i += 3;
      } else if (line.startsWith("'''", i)) {
        multilineDelim = "'''";
        i += 3;
      } else if (ch === '"') {
        inDouble = true;
        i += 1;
      } else if (ch === "'") {
        inSingle = true;
        i += 1;
      } else {
        i += 1;
      }
    }
  }

  flushCurrent();
  return sections.join("\n\n").trim();
}

export function normalizeHexColor(raw: unknown): string {
  const clean = String(raw || "")
    .trim()
    .replace(/^#/, "");
  if (/^[0-9a-fA-F]{6}$/.test(clean)) return `#${clean.toLowerCase()}`;
  if (/^[0-9a-fA-F]{8}$/.test(clean)) return `#${clean.slice(2, 8).toLowerCase()}`;
  if (/^[0-9a-fA-F]{3}$/.test(clean)) {
    return `#${clean
      .split("")
      .map((c) => c + c)
      .join("")
      .toLowerCase()}`;
  }
  return "";
}

export function normalizeOrientation(rawVal: unknown): OrientationMode {
  const norm = String(rawVal || "")
    .trim()
    .toLowerCase();
  return norm === "portrait" || norm === "landscape" ? norm : "auto";
}

export function parseCommaList(raw: unknown): string[] {
  const parts = Array.isArray(raw) ? raw : String(raw ?? "").split(/[,，;\n]+/);
  const seen = new Set<string>();
  const result: string[] = [];
  for (const entry of parts) {
    const trimmed = String(entry ?? "").trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    result.push(trimmed);
  }
  return result;
}

export function countChangedConfigFields(
  cfgA?: Partial<BootvineConfig> | null,
  cfgB?: Partial<BootvineConfig> | null
): number {
  const a = cfgA || {};
  const b = cfgB || {};
  let changed = 0;
  for (const key of Object.keys(DEFAULT_CONFIG) as (keyof BootvineConfig)[]) {
    const defVal = DEFAULT_CONFIG[key];
    if (key === "orientation") {
      if (normalizeOrientation(a[key] ?? defVal) !== normalizeOrientation(b[key] ?? defVal)) {
        changed += 1;
      }
      continue;
    }
    if (key === "monet_seed") {
      const normA = normalizeHexColor(a.monet_seed);
      const normB = normalizeHexColor(b.monet_seed);
      if (a.theme === "monet" || b.theme === "monet" || Boolean(normA) !== Boolean(normB)) {
        if (normA !== normB) changed += 1;
      }
      continue;
    }
    if (Array.isArray(defVal)) {
      const arrA = Array.isArray(a[key]) ? (a[key] as string[]) : defVal;
      const arrB = Array.isArray(b[key]) ? (b[key] as string[]) : defVal;
      if (arrA.length !== arrB.length || arrA.some((v, idx) => v !== arrB[idx])) {
        changed += 1;
      }
      continue;
    }
    const valA = a[key] === undefined ? defVal : a[key];
    const valB = b[key] === undefined ? defVal : b[key];
    if (valA !== valB) {
      changed += 1;
    }
  }
  return changed;
}

export function formatPreviewSpeed(rawVal: unknown): string {
  const speed = clampFloat(rawVal, 0.5, 8.0, DEFAULT_CONFIG.preview_speed);
  return Math.round(speed * 100) % 10 !== 0 ? speed.toFixed(2) : speed.toFixed(1);
}

function formatTomlStringArray(arr: unknown): string {
  if (!Array.isArray(arr) || arr.length === 0) return "[]";
  return `[${arr.map((item) => `"${escapeTomlString(item)}"`).join(", ")}]`;
}

export function serializeConfigToToml(
  cfg: Partial<BootvineConfig>,
  _fallbackMonetHex = "",
  preservedColorsToml = ""
): string {
  const keepFinishedMs = clampInt(
    cfg.keep_finished_ms,
    0,
    60000,
    DEFAULT_CONFIG.keep_finished_ms
  );
  const hideShorterMs = clampInt(cfg.hide_shorter_ms, 0, 60000, DEFAULT_CONFIG.hide_shorter_ms);
  const keepFinalMs = clampInt(cfg.keep_final_ms, 0, 60000, DEFAULT_CONFIG.keep_final_ms);
  const waitDmMs = clampInt(cfg.wait_dm_ms, 0, 60000, DEFAULT_CONFIG.wait_dm_ms);

  const fps = clampInt(cfg.fps, 15, 120, DEFAULT_CONFIG.fps);
  const previewSpeed = clampFloat(cfg.preview_speed, 0.5, 8.0, DEFAULT_CONFIG.preview_speed);
  const maxLiveSeconds = clampInt(cfg.max_live_seconds, 20, 300, DEFAULT_CONFIG.max_live_seconds);
  const sfWaitSeconds = clampInt(cfg.sf_wait_seconds, 10, 90, DEFAULT_CONFIG.sf_wait_seconds);

  const columns = clampInt(cfg.columns, 44, 128, DEFAULT_CONFIG.columns);
  const padTop = clampInt(cfg.pad_top, 0, 400, DEFAULT_CONFIG.pad_top);
  const padBottom = clampInt(cfg.pad_bottom, 0, 400, DEFAULT_CONFIG.pad_bottom);
  const padX = clampInt(cfg.pad_x, 0, 240, DEFAULT_CONFIG.pad_x);
  const lineHeightPercent = clampInt(
    cfg.line_height_percent,
    92,
    150,
    DEFAULT_CONFIG.line_height_percent
  );
  const bgOpacity = clampInt(cfg.bg_opacity, 35, 100, DEFAULT_CONFIG.bg_opacity);
  const fadeOutMs = clampInt(cfg.fade_out_ms, 0, 2500, DEFAULT_CONFIG.fade_out_ms);
  const maxTimelineRuns = clampInt(
    cfg.max_timeline_runs,
    1,
    12,
    DEFAULT_CONFIG.max_timeline_runs
  );

  const previewSpeedText = formatPreviewSpeed(previewSpeed);

  const lines = [
    "[timing]",
    `keep-finished-units-for = "${keepFinishedMs}ms"`,
    `hide-runs-shorter-than = "${hideShorterMs}ms"`,
    `keep-final-frame-for = "${keepFinalMs}ms"`,
    `wait-for-display-manager = "${waitDmMs}ms"`,
    "",
    "[android]",
    `enabled-on-boot = ${Boolean(cfg.enabled_on_boot ?? DEFAULT_CONFIG.enabled_on_boot)}`,
    `edition-mode = "${escapeTomlString(cfg.edition_mode ?? DEFAULT_CONFIG.edition_mode)}"`,
    `fps = ${fps}`,
    `preview-speed = ${previewSpeedText}`,
    `max-live-seconds = ${maxLiveSeconds}`,
    `sf-wait-seconds = ${sfWaitSeconds}`,
    `enable-kmsg = ${Boolean(cfg.enable_kmsg ?? DEFAULT_CONFIG.enable_kmsg)}`,
    `enable-logcat = ${Boolean(cfg.enable_logcat ?? DEFAULT_CONFIG.enable_logcat)}`,
    `enable-vendor-probe = ${Boolean(cfg.enable_vendor_probe ?? DEFAULT_CONFIG.enable_vendor_probe)}`,
    `show-root-modules = ${Boolean(cfg.show_root_modules ?? DEFAULT_CONFIG.show_root_modules)}`,
    `hide-kernel-suffix = ${Boolean(cfg.hide_kernel_suffix ?? DEFAULT_CONFIG.hide_kernel_suffix)}`,
    `custom-host = "${escapeTomlString(cfg.custom_host ?? DEFAULT_CONFIG.custom_host)}"`,
    `custom-system = "${escapeTomlString(cfg.custom_system ?? DEFAULT_CONFIG.custom_system)}"`,
    `extra-daemons = ${formatTomlStringArray(cfg.extra_daemons)}`,
    `ignored-failures = ${formatTomlStringArray(cfg.ignored_failures)}`,
    "",
    "[display]",
    `theme = "${escapeTomlString(cfg.theme ?? DEFAULT_CONFIG.theme)}"`,
    `style = "${escapeTomlString(cfg.style || "kmscon")}"`,
    `orientation = "${escapeTomlString(normalizeOrientation(cfg.orientation))}"`,
    ...(cfg.theme === "monet" || cfg.monet_seed
      ? [`monet-seed = "${escapeTomlString(cfg.monet_seed || "")}"`]
      : []),
    `columns = ${columns}`,
    `column-layout = "${escapeTomlString(cfg.column_layout ?? DEFAULT_CONFIG.column_layout)}"`,
    `pad-top = ${padTop}`,
    `pad-bottom = ${padBottom}`,
    `pad-x = ${padX}`,
    `line-height-percent = ${lineHeightPercent}`,
    `nerd-icons = "${escapeTomlString(cfg.nerd_icons ?? DEFAULT_CONFIG.nerd_icons)}"`,
    `bg-opacity = ${bgOpacity}`,
    `fade-out-ms = ${fadeOutMs}`,
    "",
    "[panels]",
    `show-timeline = ${Boolean(cfg.show_timeline ?? DEFAULT_CONFIG.show_timeline)}`,
    `pin-timeline = ${Boolean(cfg.pin_timeline ?? DEFAULT_CONFIG.pin_timeline)}`,
    `max-timeline-runs = ${maxTimelineRuns}`,
    `show-failures = ${Boolean(cfg.show_failures ?? DEFAULT_CONFIG.show_failures)}`,
  ];

  const preserved = String(preservedColorsToml ?? "").trim();
  if (preserved) {
    lines.push("", preserved);
  }
  lines.push("");
  return lines.join("\n");
}

export function normalizeConfigValues(rawCfg?: Partial<BootvineConfig> | null): BootvineConfig {
  const src = rawCfg || {};
  return {
    ...DEFAULT_CONFIG,
    ...src,
    orientation: normalizeOrientation(src.orientation),
    keep_finished_ms: clampInt(
      src.keep_finished_ms,
      0,
      60000,
      DEFAULT_CONFIG.keep_finished_ms
    ),
    hide_shorter_ms: clampInt(src.hide_shorter_ms, 0, 60000, DEFAULT_CONFIG.hide_shorter_ms),
    keep_final_ms: clampInt(src.keep_final_ms, 0, 60000, DEFAULT_CONFIG.keep_final_ms),
    wait_dm_ms: clampInt(src.wait_dm_ms, 0, 60000, DEFAULT_CONFIG.wait_dm_ms),
    fps: clampInt(src.fps, 15, 120, DEFAULT_CONFIG.fps),
    preview_speed: clampFloat(src.preview_speed, 0.5, 8.0, DEFAULT_CONFIG.preview_speed),
    max_live_seconds: clampInt(
      src.max_live_seconds,
      20,
      300,
      DEFAULT_CONFIG.max_live_seconds
    ),
    sf_wait_seconds: clampInt(src.sf_wait_seconds, 10, 90, DEFAULT_CONFIG.sf_wait_seconds),
    columns: clampInt(src.columns, 44, 128, DEFAULT_CONFIG.columns),
    pad_top: clampInt(src.pad_top, 0, 400, DEFAULT_CONFIG.pad_top),
    pad_bottom: clampInt(src.pad_bottom, 0, 400, DEFAULT_CONFIG.pad_bottom),
    pad_x: clampInt(src.pad_x, 0, 240, DEFAULT_CONFIG.pad_x),
    line_height_percent: clampInt(
      src.line_height_percent,
      92,
      150,
      DEFAULT_CONFIG.line_height_percent
    ),
    bg_opacity: clampInt(src.bg_opacity, 35, 100, DEFAULT_CONFIG.bg_opacity),
    fade_out_ms: clampInt(src.fade_out_ms, 0, 2500, DEFAULT_CONFIG.fade_out_ms),
    pin_timeline:
      typeof src.pin_timeline === "boolean" ? src.pin_timeline : DEFAULT_CONFIG.pin_timeline,
    max_timeline_runs: clampInt(
      src.max_timeline_runs,
      1,
      12,
      DEFAULT_CONFIG.max_timeline_runs
    ),
    extra_daemons: Array.isArray(src.extra_daemons) ? [...src.extra_daemons] : [],
    ignored_failures: Array.isArray(src.ignored_failures)
      ? [...src.ignored_failures]
      : [...DEFAULT_CONFIG.ignored_failures],
  };
}

export function cloneConfig(cfg?: Partial<BootvineConfig> | null): BootvineConfig {
  const src = cfg || {};
  return {
    ...DEFAULT_CONFIG,
    ...src,
    extra_daemons: Array.isArray(src.extra_daemons) ? [...src.extra_daemons] : [],
    ignored_failures: Array.isArray(src.ignored_failures)
      ? [...src.ignored_failures]
      : [...DEFAULT_CONFIG.ignored_failures],
  };
}

export function configsEqual(
  a?: Partial<BootvineConfig> | null,
  b?: Partial<BootvineConfig> | null
): boolean {
  if (!a || !b) return false;
  const normA: Partial<BootvineConfig> = {
    ...a,
    monet_seed: normalizeHexColor(a.monet_seed) || "",
  };
  const normB: Partial<BootvineConfig> = {
    ...b,
    monet_seed: normalizeHexColor(b.monet_seed) || "",
  };
  return serializeConfigToToml(normA, "") === serializeConfigToToml(normB, "");
}
