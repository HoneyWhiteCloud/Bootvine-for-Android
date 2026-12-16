import { signal } from "@preact/signals";
import {
  bootLogTextSignal,
  compatReportSignal,
  isNativeBridgeSignal,
  showToast,
  startupDiagSignal,
  uiPrefsSignal,
} from "../state/appStore";
import { recordDiagEvent } from "../state/appStore";
import { tomlPreviewComputed } from "../state/configStore";
import {
  copyTextToClipboard,
  detectNativeBridge,
  execRootWithTimeout,
  shQuote,
  utf8ToBase64,
} from "./bridge";
import { localizeCheckItem } from "./compat-helpers";
import { CONFIG_PATH, LOG_PATH, MODULE_DIR, MODULE_VERSION } from "./constants";
import { activeLang, t } from "./i18n";

export const SAVE_DIR_PREF_KEY = "bootvine_export_dir_v1";
export const DEFAULT_SAVE_DIR = "/sdcard/Download";

export interface ParsedLogLine {
  level: "" | "is-err" | "is-warn" | "is-ok";
  ts: string;
  msg: string;
  raw: string;
}

export interface SaveLogModalState {
  open: boolean;
  defaultFileName: string;
  triggerEl: HTMLElement | null;
}

export const saveLogModalStateSignal = signal<SaveLogModalState>({
  open: false,
  defaultFileName: "",
  triggerEl: null,
});
export const saveLogBusySignal = signal<boolean>(false);

const TS_LINE_RE = /^(\[(?:bootvine|SurfaceHost)[^\]]*\]|\[\s*\d+\.\d+s?\])\s?(.*)$/;
const ERR_LINE_RE = /\b(error|failed|fatal|panic|exception|abort|denied)\b/i;
const ERRNO_LINE_RE = /errno=[1-9]\d*/i;
const BANG_ERR_RE = /^!\s/;
const WARN_LINE_RE = /\b(warn|warning|timeout|timed out|degraded|fallback|skipping|stale)\b/i;
const OK_LINE_RE = /\b(cleanly|ready|connected|finished)\b/i;

export function parseLogLines(rawText: unknown): ParsedLogLine[] {
  const trimmed = String(rawText ?? "").trim();
  if (!trimmed) return [];
  return trimmed.split(/\r?\n/).map((line) => {
    let level: ParsedLogLine["level"] = "";
    if (ERR_LINE_RE.test(line) || ERRNO_LINE_RE.test(line) || BANG_ERR_RE.test(line)) {
      level = "is-err";
    } else if (WARN_LINE_RE.test(line)) {
      level = "is-warn";
    } else if (OK_LINE_RE.test(line)) {
      level = "is-ok";
    }
    const m = line.match(TS_LINE_RE);
    if (m) {
      return {
        level,
        ts: m[1],
        msg: m[2] ? ` ${m[2]}` : "",
        raw: line,
      };
    }
    return {
      level,
      ts: "",
      msg: "",
      raw: line,
    };
  });
}

export function normalizeSaveDir(raw: unknown): string {
  let p = String(raw ?? "");
  if (!p.trim()) p = DEFAULT_SAVE_DIR;
  p = p.replace(/\\/g, "/");
  p = p.replace(/^\/storage\/emulated\/0(?=\/|$)/, "/sdcard");
  p = p.replace(/^\/storage\/self\/primary(?=\/|$)/, "/sdcard");
  p = p.replace(/\/+/g, "/");
  if (p.length > 1 && p.endsWith("/")) p = p.slice(0, -1);
  if (p !== "/sdcard" && !p.startsWith("/sdcard/")) {
    return DEFAULT_SAVE_DIR;
  }
  if (p.split("/").includes("..")) {
    return DEFAULT_SAVE_DIR;
  }
  return p;
}

export function sanitizeExportFileName(raw: unknown, fallback: string): string {
  const cleaned = String(raw ?? "")
    .trim()
    .replace(/[\\/:*?"<>|\x00-\x1f]/g, "_")
    .replace(/^\.+/, "");
  return cleaned || fallback;
}

export function formatExportTimestamp(date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return (
    `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-` +
    `${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
  );
}

export async function loadBootLog(): Promise<boolean> {
  if (!isNativeBridgeSignal.peek()) return true;
  const res = await execRootWithTimeout(
    `if [ -f "${LOG_PATH}" ]; then tail -n 120 "${LOG_PATH}"; fi`,
    2500
  );
  if (res.errno !== 0) {
    return false;
  }
  bootLogTextSignal.value = String(res.stdout ?? "").trim();
  return true;
}

export async function clearBootLog(): Promise<boolean> {
  if (isNativeBridgeSignal.peek()) {
    const res = await execRootWithTimeout(
      `if [ -f "${LOG_PATH}" ]; then : > "${LOG_PATH}"; fi`,
      2500
    );
    if (res.errno !== 0) {
      showToast(t("toast_save_err", { err: res.stderr || String(res.errno) }));
      return false;
    }
  }
  bootLogTextSignal.value = "";
  showToast(t("toast_log_cleared"));
  return true;
}

export async function copyBootLog(): Promise<boolean> {
  const text = bootLogTextSignal.peek().trim() || t("log_empty");
  const ok = await copyTextToClipboard(text);
  showToast(t(ok ? "toast_log_copied" : "toast_copy_err"));
  return ok;
}

export async function copyTomlPreview(): Promise<boolean> {
  const text = tomlPreviewComputed.peek();
  const ok = await copyTextToClipboard(text);
  showToast(t(ok ? "toast_toml_copied" : "toast_copy_err"));
  return ok;
}

export async function buildDiagnosticBundleText(): Promise<string> {
  const nowIso = new Date().toISOString();
  const report = compatReportSignal.peek();
  const prefs = uiPrefsSignal.peek();
  const diag = startupDiagSignal.peek();
  const versionText = report?.meta?.module_version?.trim() || MODULE_VERSION || "unknown";
  const innerW = typeof window !== "undefined" ? window.innerWidth || 0 : 0;
  const innerH = typeof window !== "undefined" ? window.innerHeight || 0 : 0;
  const dpr = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
  const locHref = typeof location !== "undefined" ? location.href : "";
  const ua = typeof navigator !== "undefined" ? navigator.userAgent : "";
  const ksuType = typeof window !== "undefined" ? typeof window.ksu : "undefined";
  const ksuDlType = typeof window !== "undefined" ? typeof window.ksu_download : "undefined";

  const lines = [
    "=== Bootvine for Android WebUI & Runtime Diagnostic Log ===",
    `Exported At: ${nowIso}`,
    `Module Version: ${versionText}`,
    `UI Locale: ${activeLang()} (pref=${prefs.lang}, colorMode=${prefs.colorMode}, seed=${prefs.seedSource})`,
    `Viewport: ${innerW}x${innerH} @ ${dpr}x`,
    `Location: ${locHref}`,
    `User-Agent: ${ua}`,
    `Bridge Status: isNativeBridge=${isNativeBridgeSignal.peek()}, ksu=${ksuType}, ksu_download=${ksuDlType}`,
    `Startup State: ready=${diag.ready}, attempts=${diag.attempts}, lastErrno=${diag.lastProbeErrno ?? "none"}`,
  ];

  if (diag.lastProbeStderr) {
    lines.push(`Last Probe Stderr: ${diag.lastProbeStderr}`);
  }
  if (diag.events.length > 0) {
    lines.push("", "--- WebUI Startup Timeline ---", ...diag.events);
  }

  if (report) {
    const meta = report.meta || {};
    const checks = Array.isArray(report.checks) ? report.checks : [];
    lines.push(
      "",
      "--- Compatibility Probe Summary ---",
      `Device: ${meta.host_label || "--"}`,
      `ROM: ${meta.rom_label || "--"} (Android ${meta.android_release || "?"}, SDK ${meta.sdk_int || "?"})`,
      `SDK Diagnostics: ${meta.sdk_diagnostics || "--"}`,
      `Kernel: ${meta.kernel_release || "--"}`,
      `Display: ${meta.display_resolution || "--"}`,
      `Root & SELinux: ${meta.root_provider || "--"} | ${meta.selinux_mode || "--"}`,
      `Hardware Tier: ${report.hardware_tier || "--"} | Effective Tier: ${report.effective_tier || "--"}`,
      ...checks.map((c) => {
        const loc = localizeCheckItem(c, meta);
        return `[${c.supported ? "OK" : "NO"}] ${c.id} (${loc.name}): ${loc.detail}`;
      })
    );
  }

  if (detectNativeBridge()) {
    const shellDumpCmd =
      `echo ">>> /dev/bootvine.log <<<"; ` +
      `if [ -f "${LOG_PATH}" ]; then tail -n 240 "${LOG_PATH}"; else echo "(not present)"; fi; ` +
      `echo ""; echo ">>> config.toml <<<"; ` +
      `if [ -f "${CONFIG_PATH}" ]; then cat "${CONFIG_PATH}"; else echo "(not present)"; fi; ` +
      `echo ""; echo ">>> compat-report.json <<<"; ` +
      `if [ -f "${MODULE_DIR}/compat-report.json" ]; then cat "${MODULE_DIR}/compat-report.json"; else echo "(not present)"; fi; ` +
      `echo ""; echo ">>> /dev/bootvine-report.json <<<"; ` +
      `if [ -f "/dev/bootvine-report.json" ]; then cat "/dev/bootvine-report.json"; else echo "(not present)"; fi; ` +
      `echo ""; echo ">>> kernel/dmesg bootvine tail <<<"; ` +
      `dmesg 2>/dev/null | grep -iE 'bootvine|SurfaceHost' | tail -n 40 || true`;
    const dumpRes = await execRootWithTimeout(shellDumpCmd, 2000);
    lines.push(
      "",
      `--- Device Shell Snapshot (errno=${dumpRes.errno}) ---`,
      (dumpRes.stdout || dumpRes.stderr || "(empty)").trim()
    );
  } else {
    const domLog = bootLogTextSignal.peek().trim() || "(empty)";
    lines.push(
      "",
      "--- In-Memory Serialized config.toml ---",
      tomlPreviewComputed.peek().trim(),
      "",
      "--- UI Log Buffer ---",
      domLog
    );
  }

  lines.push("");
  return lines.join("\n");
}

export async function listSaveSubdirectories(dir: string): Promise<string[]> {
  const normalized = normalizeSaveDir(dir);
  const listCmd =
    `if [ -d ${shQuote(normalized)} ]; then ` +
    `cd ${shQuote(normalized)} 2>/dev/null && ` +
    `for d in */; do [ -d "$d" ] && printf '%s\\n' "\${d%/}"; done; ` +
    `fi`;
  const res = await execRootWithTimeout(listCmd, 2500);
  return (res.stdout || "")
    .split(/\r?\n/)
    .filter((s) => s.length > 0 && s !== "*" && !s.startsWith("."))
    .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));
}

export function openSaveLogModal(defaultFileName: string, triggerEl?: Element | null): void {
  const fallbackEl =
    typeof HTMLElement !== "undefined" && typeof document !== "undefined" && document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;
  const el =
    typeof HTMLElement !== "undefined" && triggerEl instanceof HTMLElement
      ? triggerEl
      : fallbackEl;
  saveLogModalStateSignal.value = {
    open: true,
    defaultFileName,
    triggerEl: el,
  };
}

export function closeSaveLogModal(): void {
  const cur = saveLogModalStateSignal.peek();
  if (!cur.open) return;
  saveLogModalStateSignal.value = { ...cur, open: false };
}

export async function saveDiagnosticLogToPath(dir: string, rawFileName: string): Promise<boolean> {
  if (saveLogBusySignal.peek()) return false;
  saveLogBusySignal.value = true;

  try {
    const fallbackName = `bootvine-diagnostic-${formatExportTimestamp()}.log`;
    const fileName = sanitizeExportFileName(rawFileName, fallbackName);
    const targetDir = normalizeSaveDir(dir);
    const fullPath = `${targetDir}/${fileName}`;

    const content = await buildDiagnosticBundleText();
    const b64 = utf8ToBase64(content);

    let writeErr: string | null = null;
    if (detectNativeBridge()) {
      const tmpPath = `${fullPath}.tmp`;
      const MAX_B64_CHUNK = 49152;
      const mkdirRes = await execRootWithTimeout(
        `mkdir -p ${shQuote(targetDir)} && rm -f ${shQuote(tmpPath)}`,
        2500
      );
      if (mkdirRes.errno !== 0) {
        writeErr = mkdirRes.stderr || `errno=${mkdirRes.errno}`;
      } else {
        const totalChunks = Math.max(1, Math.ceil(b64.length / MAX_B64_CHUNK));
        for (let i = 0; i < totalChunks; i += 1) {
          const chunk = b64.slice(i * MAX_B64_CHUNK, (i + 1) * MAX_B64_CHUNK);
          const redir = i === 0 ? ">" : ">>";
          const chunkCmd = `printf '%s' '${chunk}' | /system/bin/base64 -d ${redir} ${shQuote(tmpPath)}`;
          const chunkRes = await execRootWithTimeout(chunkCmd, 3500);
          if (chunkRes.errno !== 0) {
            writeErr = chunkRes.stderr || `errno=${chunkRes.errno}`;
            break;
          }
        }

        if (writeErr !== null) {
          await execRootWithTimeout(`rm -f ${shQuote(tmpPath)} 2>/dev/null`, 1200);
        } else {
          const finalizeRes = await execRootWithTimeout(
            `[ -s ${shQuote(tmpPath)} ] && mv -f ${shQuote(tmpPath)} ${shQuote(fullPath)}`,
            2500
          );
          if (finalizeRes.errno !== 0) {
            await execRootWithTimeout(`rm -f ${shQuote(tmpPath)} 2>/dev/null`, 1200);
            writeErr = finalizeRes.stderr || `errno=${finalizeRes.errno}`;
          } else {
            await execRootWithTimeout(
              `chmod 0664 ${shQuote(fullPath)} 2>/dev/null; ` +
                `/system/bin/am broadcast -a android.intent.action.MEDIA_SCANNER_SCAN_FILE -d ${shQuote("file://" + fullPath)} >/dev/null 2>&1; ` +
                `true`,
              2500
            );
          }
        }
      }
    } else {
      writeErr = "native bridge unavailable";
    }

    if (writeErr !== null) {
      let savedViaFallback = false;
      if (
        targetDir === "/sdcard/Download" &&
        typeof window !== "undefined" &&
        typeof window.ksu_download !== "undefined" &&
        typeof window.ksu_download.save === "function"
      ) {
        try {
          window.ksu_download.save(b64, fileName);
          savedViaFallback = true;
        } catch (dlErr) {
          const msg = dlErr instanceof Error ? dlErr.message : String(dlErr || writeErr);
          writeErr = msg || writeErr;
        }
      }
      if (!savedViaFallback) {
        showToast(t("toast_export_err", { err: writeErr }));
        return false;
      }
    }

    try {
      if (typeof localStorage !== "undefined") {
        localStorage.setItem(SAVE_DIR_PREF_KEY, targetDir);
      }
    } catch {
      // Ignore storage error
    }

    closeSaveLogModal();
    showToast(t("toast_log_saved_path", { path: fullPath }));
    return true;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    showToast(t("toast_export_err", { err: msg }));
    return false;
  } finally {
    saveLogBusySignal.value = false;
  }
}

export async function exportDiagnosticLogs(triggerEl?: Element | null): Promise<void> {
  const fileName = `bootvine-diagnostic-${formatExportTimestamp()}.log`;
  if (detectNativeBridge()) {
    openSaveLogModal(fileName, triggerEl);
    return;
  }

  // Manager WebViews (e.g. MMRL) may expose a native download bridge without ksu.exec;
  // `<a download>` blob links frequently fail there, so prefer the bridge when present.
  if (
    typeof window !== "undefined" &&
    typeof window.ksu_download !== "undefined" &&
    typeof window.ksu_download.save === "function"
  ) {
    try {
      const bridgeContent = await buildDiagnosticBundleText();
      window.ksu_download.save(utf8ToBase64(bridgeContent), fileName);
      showToast(t("toast_log_exported"));
      return;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      recordDiagEvent(`ksu_download.save fallback: ${msg}`);
    }
  }

  const ua = typeof navigator !== "undefined" ? navigator.userAgent || "" : "";
  const isAndroidWebView = /\bwv\b/i.test(ua);
  const win = typeof window !== "undefined" ? window : null;
  if (!isAndroidWebView && win && typeof win.showSaveFilePicker === "function") {
    let pickerBlurred = false;
    const onBlur = () => {
      pickerBlurred = true;
    };
    win.addEventListener("blur", onBlur, { once: true, passive: true });
    const startedAt = performance.now();
    try {
      const fileHandle = await win.showSaveFilePicker({
        suggestedName: fileName,
        types: [
          {
            description: "Bootvine Diagnostic Log",
            accept: { "text/plain": [".log", ".txt"] },
          },
        ],
      });
      win.removeEventListener("blur", onBlur);
      const content = await buildDiagnosticBundleText();
      const writable = await fileHandle.createWritable();
      await writable.write(content);
      await writable.close();
      showToast(t("toast_log_exported"));
      return;
    } catch (err) {
      win.removeEventListener("blur", onBlur);
      const elapsed = performance.now() - startedAt;
      if (
        err &&
        typeof err === "object" &&
        "name" in err &&
        err.name === "AbortError" &&
        (pickerBlurred || elapsed > 450)
      ) {
        return;
      }
      const errName = err && typeof err === "object" && "name" in err ? String(err.name) : String(err);
      recordDiagEvent(`showSaveFilePicker fallback: ${errName}`);
    }
  }

  try {
    const content = await buildDiagnosticBundleText();
    const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
    const blobUrl = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = blobUrl;
    anchor.download = fileName;
    anchor.style.display = "none";
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(blobUrl), 15000);
    showToast(t("toast_log_exported"));
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    showToast(t("toast_export_err", { err: msg }));
  }
}

export async function openExternalUrl(targetUrl: string): Promise<void> {
  try {
    if (
      typeof window !== "undefined" &&
      typeof window.ksu_download !== "undefined" &&
      typeof window.ksu_download.openExternal === "function"
    ) {
      window.ksu_download.openExternal(targetUrl);
      return;
    }
    if (detectNativeBridge()) {
      const res = await execRootWithTimeout(
        `/system/bin/am start -a android.intent.action.VIEW -d ${shQuote(targetUrl)} >/dev/null 2>&1`,
        1800
      );
      if (res.errno === 0) return;
    }
  } catch {
    // Fallback to window.open below
  }
  if (typeof window !== "undefined" && typeof window.open === "function") {
    window.open(targetUrl, "_blank", "noopener,noreferrer");
  }
}
