import { batch, computed, signal } from "@preact/signals";
import {
  cloneConfig,
  configsEqual,
  countChangedConfigFields,
  execRootWithTimeout,
  extractColorsTomlSections,
  normalizeConfigValues,
  parseJsonFromStdout,
  serializeConfigToToml,
  utf8ToBase64,
  writeBase64FileChunked,
} from "../core/bridge";
import { clearPendingChipDrafts, flushPendingChips } from "../core/chip-utils";
import { computeEffectiveTierForConfig } from "../core/compat-tier";
import { BIN_PATH, CONFIG_PATH, DEFAULT_CONFIG, MODULE_DIR } from "../core/constants";
import { buildDemoMockReport } from "../core/demo-data";
import { t } from "../core/i18n";
import type { BootvineConfig, CompatReport, UndoSnapshot } from "../core/types";
import {
  compatReportSignal,
  isNativeBridgeSignal,
  recordDiagEvent,
  savedSeedSourceSignal,
  setCompatReport,
  showToast,
  startupDiagSignal,
  uiPrefsSignal,
} from "./appStore";

export const savedConfigSignal = signal<BootvineConfig>(cloneConfig(DEFAULT_CONFIG));
export const draftConfigSignal = signal<BootvineConfig>(cloneConfig(DEFAULT_CONFIG));
export const preservedColorsTomlSignal = signal<string>("");
export const preservedColorsLoadedSignal = signal<boolean>(false);
export const undoStackSignal = signal<UndoSnapshot[]>([]);
export const configRevisionSignal = signal<number>(0);
export const externalSyncNonceSignal = signal<number>(0);
export const isSavingSignal = signal<boolean>(false);
export const isProbingSignal = signal<boolean>(false);

export const isDirtyComputed = computed<boolean>(
  () => !configsEqual(draftConfigSignal.value, savedConfigSignal.value)
);

export const changedFieldCountComputed = computed<number>(() =>
  countChangedConfigFields(draftConfigSignal.value, savedConfigSignal.value)
);

export const tomlPreviewComputed = computed<string>(() =>
  serializeConfigToToml(draftConfigSignal.value, "", preservedColorsTomlSignal.value)
);

export const hasPreservedColorsComputed = computed<boolean>(() =>
  Boolean(preservedColorsTomlSignal.value.trim())
);

let activeEditSession: { key: string; timer: ReturnType<typeof setTimeout> | null } | null = null;
let probeSeq = 0;

export function bumpExternalSyncNonce(): void {
  externalSyncNonceSignal.value = externalSyncNonceSignal.peek() + 1;
}

export function clearActiveEditSession(): void {
  if (activeEditSession && activeEditSession.timer !== null) {
    clearTimeout(activeEditSession.timer);
  }
  activeEditSession = null;
}

export function syncDirtyAndUndo(
  prevSnapshot: UndoSnapshot,
  sessionKey: string,
  isContinuous = false
): void {
  const currentDraft = draftConfigSignal.peek();
  let nextStack = [...undoStackSignal.peek()];

  if (!configsEqual(prevSnapshot.config, currentDraft)) {
    configRevisionSignal.value = configRevisionSignal.peek() + 1;
    if (!activeEditSession || activeEditSession.key !== sessionKey) {
      nextStack.push(prevSnapshot);
      if (nextStack.length > 50) {
        nextStack.shift();
      }
    }
    while (
      nextStack.length > 0 &&
      configsEqual(currentDraft, nextStack[nextStack.length - 1].config)
    ) {
      nextStack.pop();
    }
    if (isContinuous) {
      clearActiveEditSession();
      activeEditSession = {
        key: sessionKey,
        timer: setTimeout(clearActiveEditSession, 900),
      };
    } else {
      clearActiveEditSession();
    }
  } else if (!isContinuous) {
    clearActiveEditSession();
  }

  const dirty = !configsEqual(currentDraft, savedConfigSignal.peek());
  if (!dirty) {
    nextStack = [];
    clearActiveEditSession();
  }
  undoStackSignal.value = nextStack;
}

export function rollbackCancelledDrag(nextCfg: Partial<BootvineConfig>): void {
  const current = normalizeConfigValues(nextCfg);
  draftConfigSignal.value = current;
  configRevisionSignal.value = configRevisionSignal.peek() + 1;
  clearActiveEditSession();
  const nextStack = [...undoStackSignal.peek()];
  while (
    nextStack.length > 0 &&
    configsEqual(current, nextStack[nextStack.length - 1].config)
  ) {
    nextStack.pop();
  }
  undoStackSignal.value = !configsEqual(current, savedConfigSignal.peek()) ? nextStack : [];
  bumpExternalSyncNonce();
}

export function updateConfigField<K extends keyof BootvineConfig>(
  key: K,
  val: BootvineConfig[K],
  sessionKey = `field:${String(key)}`,
  isContinuous = false
): void {
  const prevSnapshot: UndoSnapshot = { config: cloneConfig(draftConfigSignal.peek()) };
  const nextDraft = cloneConfig({
    ...prevSnapshot.config,
    [key]: val,
  });
  draftConfigSignal.value = nextDraft;
  syncDirtyAndUndo(prevSnapshot, sessionKey, isContinuous);
}

export function replaceDraftConfig(
  nextCfg: Partial<BootvineConfig>,
  opts: {
    recordUndo?: boolean;
    sessionKey?: string;
    isContinuous?: boolean;
    external?: boolean;
  } = {}
): void {
  const prevSnapshot: UndoSnapshot = { config: cloneConfig(draftConfigSignal.peek()) };
  draftConfigSignal.value = normalizeConfigValues(nextCfg);
  if (opts.recordUndo) {
    syncDirtyAndUndo(prevSnapshot, opts.sessionKey || "replace", Boolean(opts.isContinuous));
  }
  if (opts.external) {
    bumpExternalSyncNonce();
  }
}

export function commitSavedBaseline(): void {
  savedConfigSignal.value = cloneConfig(draftConfigSignal.peek());
  savedSeedSourceSignal.value = uiPrefsSignal.peek().seedSource;
  undoStackSignal.value = [];
  clearActiveEditSession();
  bumpExternalSyncNonce();
}

export function undoConfig(): boolean {
  if (!isDirtyComputed.peek()) return false;
  clearPendingChipDrafts();
  configRevisionSignal.value = configRevisionSignal.peek() + 1;
  clearActiveEditSession();
  const stack = [...undoStackSignal.peek()];
  const snap = stack.pop() || { config: savedConfigSignal.peek() };
  undoStackSignal.value = stack;
  draftConfigSignal.value = normalizeConfigValues(snap.config);
  if (!isDirtyComputed.peek()) {
    undoStackSignal.value = [];
  }
  bumpExternalSyncNonce();
  return true;
}

export function resetSection(
  fields?: readonly (keyof BootvineConfig)[],
  sessionKey = "reset:section"
) {
  clearPendingChipDrafts();
  const previous = draftConfigSignal.peek();
  const defaults = fields
    ? { ...previous, ...Object.fromEntries(fields.map((key) => [key, DEFAULT_CONFIG[key]])) }
    : DEFAULT_CONFIG;
  replaceDraftConfig(defaults, { recordUndo: true, sessionKey, external: true });
  // No-op resets leave Undo pointing at an unrelated change on another page.
  if (configsEqual(previous, draftConfigSignal.peek())) return "toast_already_default";
  if (!isDirtyComputed.peek()) return "toast_reset_clean";
  return fields ? "toast_reset_section_undo" : "toast_reset";
}

export async function loadPreservedColorsToml(timeoutMs = 2000): Promise<boolean> {
  if (!isNativeBridgeSignal.peek()) return true;
  const res = await execRootWithTimeout(
    `if [ -f "${CONFIG_PATH}" ]; then cat "${CONFIG_PATH}"; fi`,
    timeoutMs
  );
  if (res.errno === 0) {
    preservedColorsTomlSignal.value = extractColorsTomlSections(res.stdout);
    preservedColorsLoadedSignal.value = true;
    return true;
  }
  recordDiagEvent(
    `loadPreservedColorsToml failed: ${(res.stderr || `errno=${res.errno}`).trim().slice(0, 120)}`
  );
  return false;
}

export function nextConfigProbeSeq(): number {
  probeSeq += 1;
  return probeSeq;
}

export function currentConfigProbeSeq(): number {
  return probeSeq;
}

export async function loadConfigAndProbe(
  opts: { preserveUnsaved?: boolean; silentError?: boolean } = {}
): Promise<CompatReport | null> {
  const seq = (probeSeq += 1);
  const startRev = configRevisionSignal.peek();
  isProbingSignal.value = true;

  try {
    if (!isNativeBridgeSignal.peek()) {
      if (__ENABLE_BROWSER_DEMO__) {
        if (seq !== probeSeq) return null;
        const mock = buildDemoMockReport(
          savedConfigSignal.peek(),
          uiPrefsSignal.peek().simDemoRes
        );
        if (
          !opts.preserveUnsaved &&
          !isDirtyComputed.peek() &&
          startRev === configRevisionSignal.peek() &&
          mock.config
        ) {
          draftConfigSignal.value = normalizeConfigValues(mock.config);
          commitSavedBaseline();
        }
        setCompatReport(mock);
        return mock;
      }
      return null;
    }

    const diag = startupDiagSignal.peek();
    diag.attempts += 1;
    recordDiagEvent(`probe-json attempt #${diag.attempts}`);

    const res = await execRootWithTimeout(
      `chmod 0755 "${BIN_PATH}" 2>/dev/null; "${BIN_PATH}" --mode probe-json --module-dir "${MODULE_DIR}"`,
      4200
    );
    if (seq !== probeSeq) return null;

    diag.lastProbeErrno = res.errno;
    diag.lastProbeStderr = (res.stderr || "").trim().slice(0, 300);
    diag.lastProbeStdoutHead = (res.stdout || "").trim().slice(0, 300);

    const parsed = res.errno === 0 ? parseJsonFromStdout<CompatReport>(res.stdout) : null;
    if (parsed) {
      recordDiagEvent("probe-json parsed successfully");
      await loadPreservedColorsToml();
      if (seq !== probeSeq) return null;

      setCompatReport(parsed);
      if (
        !opts.preserveUnsaved &&
        !isDirtyComputed.peek() &&
        startRev === configRevisionSignal.peek() &&
        parsed.config
      ) {
        draftConfigSignal.value = normalizeConfigValues(parsed.config);
        commitSavedBaseline();
      }
      return parsed;
    }

    const detail = (res.stderr || res.stdout || `errno=${res.errno}`).trim().slice(0, 120);
    recordDiagEvent(`probe-json failed: ${detail}`);
    if (!opts.silentError) {
      showToast(t("toast_save_err", { err: detail || "probe failed" }));
    }
    return null;
  } finally {
    isProbingSignal.value = false;
  }
}

export async function saveConfigToDevice(): Promise<boolean> {
  if (isSavingSignal.peek()) return false;
  flushPendingChips();
  isSavingSignal.value = true;

  try {
    const isNative = isNativeBridgeSignal.peek();
    if (isNative && !preservedColorsLoadedSignal.peek()) {
      await loadPreservedColorsToml(3000);
    }
    if (isNative && !preservedColorsLoadedSignal.peek()) {
      recordDiagEvent("saveConfig aborted: existing [colors] sections could not be loaded");
      showToast(t("toast_save_err", { err: "unable to read existing config.toml [colors]" }));
      return false;
    }

    const savedSnapshot = cloneConfig(draftConfigSignal.peek());
    const savedSeedSource = uiPrefsSignal.peek().seedSource;
    if (isNative) {
      const tomlText = serializeConfigToToml(savedSnapshot, "", preservedColorsTomlSignal.peek());
      const b64 = utf8ToBase64(tomlText);
      const writeRes = await writeBase64FileChunked(CONFIG_PATH, b64, { mode: "0644" });
      if (!writeRes.ok) {
        showToast(t("toast_save_err", { err: writeRes.error }));
        return false;
      }
    } else if (!__ENABLE_BROWSER_DEMO__) {
      return false;
    }

    // Publish the written snapshot and its tier together, even if the next probe times out.
    batch(() => {
      configRevisionSignal.value = configRevisionSignal.peek() + 1;
      savedConfigSignal.value = savedSnapshot;
      savedSeedSourceSignal.value = savedSeedSource;
      if (!isDirtyComputed.peek()) {
        undoStackSignal.value = [];
        clearActiveEditSession();
      }
      const report = compatReportSignal.peek();
      if (__ENABLE_BROWSER_DEMO__ && !isNative) {
        setCompatReport(buildDemoMockReport(savedSnapshot, uiPrefsSignal.peek().simDemoRes));
        bumpExternalSyncNonce();
      } else if (report) {
        setCompatReport({
          ...report,
          config: savedSnapshot,
          effective_tier: computeEffectiveTierForConfig(
            report.hardware_tier,
            savedSnapshot,
            report.checks
          ),
        });
      }
    });
    showToast(t("toast_saved"));
    if (!isNative) return true;

    const refreshSeq = (probeSeq += 1);
    const reportTmp = `${MODULE_DIR}/compat-report.json.tmp`;
    const reportPath = `${MODULE_DIR}/compat-report.json`;
    const probeCmd =
      `{ "${BIN_PATH}" --mode probe-json --module-dir "${MODULE_DIR}" > "${reportTmp}" && ` +
      `mv -f "${reportTmp}" "${reportPath}" && ` +
      `cat "${reportPath}"; } || { rc=$?; rm -f "${reportTmp}" 2>/dev/null; exit "$rc"; }`;

    const probeRes = await execRootWithTimeout(probeCmd, 9000);
    if (refreshSeq === probeSeq && probeRes.errno === 0) {
      const parsed = parseJsonFromStdout<CompatReport>(probeRes.stdout);
      if (parsed) setCompatReport(parsed);
    } else if (probeRes.errno !== 0) {
      recordDiagEvent(
        `post-save probe-json skipped: ${(probeRes.stderr || `errno=${probeRes.errno}`).trim().slice(0, 120)}`
      );
    }
    return true;
  } finally {
    isSavingSignal.value = false;
  }
}
