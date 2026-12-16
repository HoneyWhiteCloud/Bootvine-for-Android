import {
  bootLogTextSignal,
  browserPreviewBannerActiveSignal,
  compatReportSignal,
  hostMonetTokensSignal,
  isNativeBridgeSignal,
  recordDiagEvent,
  setBootReport,
  setCompatReport,
  showToast,
  startupDiagSignal,
  startupOverlayPhaseSignal,
} from "../state/appStore";
import { buildVerifyController } from "../state/buildVerify";
import {
  commitSavedBaseline,
  configRevisionSignal,
  currentConfigProbeSeq,
  isDirtyComputed,
  isProbingSignal,
  loadConfigAndProbe,
  loadPreservedColorsToml,
  nextConfigProbeSeq,
  preservedColorsLoadedSignal,
  preservedColorsTomlSignal,
  replaceDraftConfig,
} from "../state/configStore";
import { loadBootReport } from "./boot-report-service";
import {
  detectNativeBridge,
  execRootWithTimeout,
  extractColorsTomlSections,
  normalizeHexColor,
  parseJsonFromStdout,
  sleepMs,
} from "./bridge";
import { BIN_PATH, CONFIG_PATH, LOG_PATH, MODULE_DIR, STARTUP_TIMEOUT_MS } from "./constants";
import { DEMO_BOOT_LOG_TEXT } from "./demo-data";
import { t } from "./i18n";
import { loadBootLog } from "./logs-service";
import {
  applyMd3DynamicTheme,
  probeAndroidWallpaperSeed,
  setupEdgeToEdgeInsets,
} from "./overlay-history";
import { tryInjectKernelSuMonetCss } from "./theme";
import type { BootReport, CompatReport } from "./types";

function extractCompoundSection(raw: unknown, startMarker: string, endMarker: string): string | null {
  const text = String(raw ?? "");
  const startIdx = text.indexOf(startMarker);
  if (startIdx < 0) return null;
  const bodyStart = startIdx + startMarker.length;
  const endIdx = text.indexOf(endMarker, bodyStart);
  if (endIdx < 0) return null;
  return text.slice(bodyStart, endIdx).replace(/^\r?\n/, "");
}

function sectionHasError(section: string | null): boolean {
  return section === null || /(?:^|\r?\n)__BV_ERR__:\d+\s*$/.test(section);
}

interface CompoundStartupResult {
  ok: boolean;
  parsedProbe?: CompatReport;
  parsedReport?: BootReport | null;
  logText?: string | null;
}

async function loadCompoundStartupBundle(): Promise<CompoundStartupResult> {
  if (!isNativeBridgeSignal.peek()) return { ok: false };
  const seq = nextConfigProbeSeq();
  const startRev = configRevisionSignal.peek();
  isProbingSignal.value = true;

  try {
    const diag = startupDiagSignal.peek();
    diag.attempts += 1;
    recordDiagEvent(`compound startup bundle attempt #${diag.attempts}`);
    const compoundCmd =
      `chmod 0755 "${BIN_PATH}" 2>/dev/null; ` +
      `printf '<<<BV_SEC_PROBE>>>\\n'; ` +
      `"${BIN_PATH}" --mode probe-json --module-dir "${MODULE_DIR}" || echo "__BV_ERR__:$?"; ` +
      `printf '\\n<<<BV_SEC_CONFIG>>>\\n'; ` +
      `if [ -f "${CONFIG_PATH}" ]; then cat "${CONFIG_PATH}" || echo "__BV_ERR__:$?"; fi; ` +
      `printf '\\n<<<BV_SEC_REPORT>>>\\n'; ` +
      `"${BIN_PATH}" --mode report-json --module-dir "${MODULE_DIR}" || echo "__BV_ERR__:$?"; ` +
      `printf '\\n<<<BV_SEC_LOG>>>\\n'; ` +
      `if [ -f "${LOG_PATH}" ]; then tail -n 120 "${LOG_PATH}" || echo "__BV_ERR__:$?"; fi; ` +
      `printf '\\n<<<BV_SEC_END>>>\\n'`;

    const res = await execRootWithTimeout(compoundCmd, 6500);
    if (seq !== currentConfigProbeSeq()) return { ok: false };

    diag.lastProbeErrno = res.errno;
    diag.lastProbeStderr = (res.stderr || "").trim().slice(0, 300);
    diag.lastProbeStdoutHead = (res.stdout || "").trim().slice(0, 300);

    const probeSec = extractCompoundSection(res.stdout, "<<<BV_SEC_PROBE>>>", "<<<BV_SEC_CONFIG>>>");
    const configSec = extractCompoundSection(res.stdout, "<<<BV_SEC_CONFIG>>>", "<<<BV_SEC_REPORT>>>");
    const reportSec = extractCompoundSection(res.stdout, "<<<BV_SEC_REPORT>>>", "<<<BV_SEC_LOG>>>");
    const logSec = extractCompoundSection(res.stdout, "<<<BV_SEC_LOG>>>", "<<<BV_SEC_END>>>");

    const parsedProbe = !sectionHasError(probeSec)
      ? parseJsonFromStdout<CompatReport>(probeSec)
      : null;
    if (!parsedProbe) {
      const detail = (res.stderr || probeSec || `errno=${res.errno}`).trim().slice(0, 120);
      recordDiagEvent(`compound startup probe failed: ${detail}`);
      return { ok: false };
    }

    recordDiagEvent("compound startup bundle parsed successfully");
    if (!sectionHasError(configSec)) {
      preservedColorsTomlSignal.value = extractColorsTomlSections(configSec);
      preservedColorsLoadedSignal.value = true;
    } else {
      await loadPreservedColorsToml();
      if (seq !== currentConfigProbeSeq()) return { ok: false };
    }

    setCompatReport(parsedProbe);
    if (!isDirtyComputed.peek() && startRev === configRevisionSignal.peek() && parsedProbe.config) {
      replaceDraftConfig(parsedProbe.config, { external: true });
      commitSavedBaseline();
    }

    const parsedReport = !sectionHasError(reportSec)
      ? parseJsonFromStdout<BootReport>(reportSec)
      : null;
    const logText = !sectionHasError(logSec) ? logSec : null;
    return { ok: true, parsedProbe, parsedReport, logText };
  } finally {
    isProbingSignal.value = false;
  }
}

export function dismissStartupOverlay(): void {
  const cur = startupOverlayPhaseSignal.peek();
  if (cur === "hidden" || cur === "dismissing") return;
  startupOverlayPhaseSignal.value = "dismissing";
  setTimeout(() => {
    startupOverlayPhaseSignal.value = "hidden";
  }, 230);
}

export function revealStartupTimeoutPanel(): void {
  const cur = startupOverlayPhaseSignal.peek();
  if (cur === "loading") {
    startupOverlayPhaseSignal.value = "timeout";
  }
}

function stallStartup(timeoutTimer: ReturnType<typeof setTimeout>): void {
  clearTimeout(timeoutTimer);
  startupOverlayPhaseSignal.value = "stalled";
}

function callSimHook(method: "probeLockscreenWallpaper" | "loadBundledNerdFont"): void {
  if (typeof window === "undefined") return;
  const win = window as unknown as {
    BootvineUI?: { sim?: Record<string, (() => unknown) | undefined> };
  };
  const fn = win.BootvineUI?.sim?.[method];
  if (typeof fn === "function") {
    fn();
  }
}

export async function rescanCompatibility(): Promise<void> {
  if (isProbingSignal.peek()) return;
  showToast(t("toast_rescan"));
  callSimHook("probeLockscreenWallpaper");
  void buildVerifyController.verifyLiveAndRefresh();
  const ok = await loadConfigAndProbe({ preserveUnsaved: isDirtyComputed.peek() });
  if (!isNativeBridgeSignal.peek()) {
    if (__ENABLE_BROWSER_DEMO__) {
      await loadBootReport();
    }
    return;
  }
  if (ok) {
    await Promise.allSettled([loadBootReport(), loadBootLog()]);
  }
}

export async function runStartupSequence(): Promise<void> {
  recordDiagEvent("startup sequence begin");
  isNativeBridgeSignal.value = detectNativeBridge();
  setupEdgeToEdgeInsets();
  buildVerifyController.evaluateInitialSync();
  applyMd3DynamicTheme();

  let simulateTimeout = false;
  if (__ENABLE_BROWSER_DEMO__ && typeof window !== "undefined" && window.location) {
    simulateTimeout = new URLSearchParams(window.location.search).get("simulate_timeout") === "1";
  }

  const timeoutTimer = setTimeout(() => {
    if (!startupDiagSignal.peek().ready) {
      recordDiagEvent("5000ms startup timeout reached; showing rescue panel");
      revealStartupTimeoutPanel();
    }
  }, STARTUP_TIMEOUT_MS);

  if (!isNativeBridgeSignal.peek()) {
    for (let i = 0; i < 4 && !isNativeBridgeSignal.peek(); i += 1) {
      await sleepMs(75);
      isNativeBridgeSignal.value = detectNativeBridge();
    }
  }
  recordDiagEvent(`initial bridge check: isNativeBridge=${isNativeBridgeSignal.peek()}`);

  if (simulateTimeout) {
    recordDiagEvent("simulate_timeout=1 active; holding startup loader");
    return;
  }

  if (!isNativeBridgeSignal.peek()) {
    if (__ENABLE_BROWSER_DEMO__) {
      browserPreviewBannerActiveSignal.value = true;
      applyMd3DynamicTheme();
      await loadConfigAndProbe({ silentError: true });
      await loadBootReport();
      bootLogTextSignal.value = DEMO_BOOT_LOG_TEXT.trim();
      startupDiagSignal.peek().ready = true;
      clearTimeout(timeoutTimer);
      dismissStartupOverlay();
      return;
    }

    const MAX_BRIDGE_WAIT_ATTEMPTS = 25;
    for (let i = 0; i < MAX_BRIDGE_WAIT_ATTEMPTS && !isNativeBridgeSignal.peek(); i += 1) {
      await sleepMs(400);
      isNativeBridgeSignal.value = detectNativeBridge();
    }
    if (!isNativeBridgeSignal.peek()) {
      recordDiagEvent("native bridge not detected after max wait; stopping startup retries");
      stallStartup(timeoutTimer);
      return;
    }
  }

  // The bridge may have been injected after DOMContentLoaded, so re-run idempotent setup.
  setupEdgeToEdgeInsets();
  buildVerifyController.evaluateInitialSync();
  void buildVerifyController.verifyLiveAndRefresh();

  const [hostMonetTokens, compoundResult] = await Promise.all([
    tryInjectKernelSuMonetCss(),
    loadCompoundStartupBundle(),
  ]);
  hostMonetTokensSignal.value = hostMonetTokens;

  if (compoundResult.ok) {
    if (compoundResult.parsedReport) {
      setBootReport(compoundResult.parsedReport);
    } else {
      void loadBootReport();
    }
    if (compoundResult.logText !== null && compoundResult.logText !== undefined) {
      bootLogTextSignal.value = compoundResult.logText.trim();
    } else {
      void loadBootLog();
    }
    applyMd3DynamicTheme();
    if (
      !hostMonetTokensSignal.peek() &&
      !normalizeHexColor(compatReportSignal.peek()?.meta?.monet_seed)
    ) {
      void probeAndroidWallpaperSeed();
    }
    callSimHook("probeLockscreenWallpaper");
    callSimHook("loadBundledNerdFont");
    startupDiagSignal.peek().ready = true;
    clearTimeout(timeoutTimer);
    dismissStartupOverlay();
    return;
  }

  applyMd3DynamicTheme();
  callSimHook("probeLockscreenWallpaper");
  callSimHook("loadBundledNerdFont");

  const MAX_STARTUP_PROBE_ATTEMPTS = 12;
  for (
    let attempt = 0;
    attempt < MAX_STARTUP_PROBE_ATTEMPTS && !startupDiagSignal.peek().ready;
    attempt += 1
  ) {
    const parsed = await loadConfigAndProbe({ silentError: true });
    if (parsed) {
      if (
        !hostMonetTokensSignal.peek() &&
        !normalizeHexColor(compatReportSignal.peek()?.meta?.monet_seed)
      ) {
        void probeAndroidWallpaperSeed();
      }
      await Promise.allSettled([loadBootReport(), loadBootLog()]);
      startupDiagSignal.peek().ready = true;
      clearTimeout(timeoutTimer);
      dismissStartupOverlay();
      return;
    }
    if (attempt + 1 < MAX_STARTUP_PROBE_ATTEMPTS) {
      await sleepMs(1200);
    }
  }
  if (!startupDiagSignal.peek().ready) {
    recordDiagEvent(`startup probe stopped after ${MAX_STARTUP_PROBE_ATTEMPTS} attempts`);
    stallStartup(timeoutTimer);
  }
}
