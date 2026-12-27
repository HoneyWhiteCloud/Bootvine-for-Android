import { effect, signal } from "@preact/signals";
import { DEFAULT_UI_PREFS, PREFS_KEY } from "../core/constants";
import { detectedLangSignal, langPrefSignal } from "../core/i18n";
import type {
  BootReport,
  BuildNotice,
  CompatReport,
  Md3ColorTokens,
  OverlayEntry,
  StartupDiag,
  TabId,
  ToastState,
  UiPrefs,
} from "../core/types";

export type StartupOverlayPhase = "loading" | "timeout" | "stalled" | "dismissing" | "hidden";

export function loadUiPrefs(): UiPrefs {
  try {
    if (typeof localStorage !== "undefined") {
      const raw = localStorage.getItem(PREFS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<UiPrefs>;
        return {
          uiStyle: parsed.uiStyle === "miuix" ? "miuix" : DEFAULT_UI_PREFS.uiStyle,
          lang: parsed.lang || DEFAULT_UI_PREFS.lang,
          colorMode: parsed.colorMode || DEFAULT_UI_PREFS.colorMode,
          seedSource: parsed.seedSource || DEFAULT_UI_PREFS.seedSource,
          simScaleMode: parsed.simScaleMode || DEFAULT_UI_PREFS.simScaleMode,
          simDemoRes: parsed.simDemoRes || DEFAULT_UI_PREFS.simDemoRes,
          miniPreviewCollapsed: Boolean(parsed.miniPreviewCollapsed),
        };
      }
    }
  } catch {
    // Ignore storage read / JSON errors
  }
  return { ...DEFAULT_UI_PREFS };
}

const initialPrefs = loadUiPrefs();

export const activeTabSignal = signal<TabId>("panel-report");
export const tabReselectSeqSignal = signal<{ tab: TabId; seq: number }>({
  tab: "panel-report",
  seq: 0,
});
export const topBarScrolledSignal = signal<boolean>(false);
export const browserPreviewBannerActiveSignal = signal<boolean>(false);
export const startupOverlayPhaseSignal = signal<StartupOverlayPhase>("loading");
export const previewRunningSignal = signal<boolean>(false);
export const bootLogTextSignal = signal<string>("");

export const uiPrefsSignal = signal<UiPrefs>(initialPrefs);
export const isNativeBridgeSignal = signal<boolean>(false);
export const compatReportSignal = signal<CompatReport | null>(null);
export const bootReportSignal = signal<BootReport | null>(null);
export const buildVerdictSignal = signal<BuildNotice | null>(null);
export const buildNoticeDismissedSignal = signal<boolean>(false);
export const hostMonetTokensSignal = signal<Md3ColorTokens | null>(null);
export const wallpaperSeedHexSignal = signal<string>("#4f63ac");
export const savedSeedSourceSignal = signal<string>(initialPrefs.seedSource);
export const toastSignal = signal<ToastState>({ message: "", visible: false, seq: 0 });
export const overlayStackSignal = signal<OverlayEntry[]>([]);
export const startupDiagSignal = signal<StartupDiag>({
  startedAtIso: new Date().toISOString(),
  startedAtPerf: typeof performance !== "undefined" ? performance.now() : Date.now(),
  ready: false,
  attempts: 0,
  lastProbeErrno: null,
  lastProbeStderr: "",
  lastProbeStdoutHead: "",
  events: [],
});

export function persistUiPrefs(prefs: UiPrefs = uiPrefsSignal.peek()): void {
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
    }
  } catch {
    // Ignore storage quota errors
  }
}

let prefsEffectInitialized = false;
effect(() => {
  const prefs = uiPrefsSignal.value;
  langPrefSignal.value = prefs.lang;
  if (!prefsEffectInitialized) {
    prefsEffectInitialized = true;
    return;
  }
  persistUiPrefs(prefs);
});

export function setActiveTab(tab: TabId): void {
  activeTabSignal.value = tab;
}

export function triggerTabReselect(tab: TabId): void {
  const cur = tabReselectSeqSignal.peek();
  tabReselectSeqSignal.value = { tab, seq: cur.seq + 1 };
}

export function updateUiPrefs(patch: Partial<UiPrefs>): void {
  uiPrefsSignal.value = {
    ...uiPrefsSignal.peek(),
    ...patch,
  };
}

export function setCompatReport(report: CompatReport | null): void {
  compatReportSignal.value = report;
  detectedLangSignal.value = report?.meta?.detected_lang ?? "";
}

export function setBootReport(report: BootReport | null): void {
  bootReportSignal.value = report;
}

let toastTimer: ReturnType<typeof setTimeout> | null = null;

export function dismissToast(seq: number): void {
  const current = toastSignal.peek();
  if (!current.visible || seq !== current.seq) return;
  if (toastTimer !== null) clearTimeout(toastTimer);
  toastTimer = null;
  toastSignal.value = { ...current, visible: false };
}

export function showToast(msg: string): void {
  const nextSeq = toastSignal.peek().seq + 1;
  toastSignal.value = { message: msg, visible: true, seq: nextSeq };

  if (toastTimer !== null) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => dismissToast(nextSeq), 2400);

  const hasToastBox = typeof document !== "undefined" && Boolean(document.getElementById("toastBox"));
  if (
    !hasToastBox &&
    typeof window !== "undefined" &&
    typeof window.ksu !== "undefined" &&
    typeof window.ksu.toast === "function"
  ) {
    try {
      window.ksu.toast(msg);
    } catch {
      // Ignore native toast failure
    }
  }
}

export function pushOverlay(
  id: string,
  closeFn: (opts?: { fromOverlayStack?: boolean }) => void,
  triggerEl: Element | null = typeof document !== "undefined" ? document.activeElement : null
): void {
  const current = overlayStackSignal.peek();
  const existing = current.find((entry) => entry.id === id);
  if (existing) {
    overlayStackSignal.value = current.map((entry) =>
      entry.id === id ? { ...entry, closeFn } : entry
    );
    return;
  }
  const htmlTrigger =
    typeof HTMLElement !== "undefined" && triggerEl instanceof HTMLElement ? triggerEl : null;
  overlayStackSignal.value = [
    ...current,
    {
      id,
      closeFn,
      triggerEl: htmlTrigger,
    },
  ];
}

export function popOverlay(id: string): OverlayEntry | null {
  const current = overlayStackSignal.peek();
  const idx = current.findIndex((entry) => entry.id === id);
  if (idx === -1) return null;
  const entry = current[idx];
  overlayStackSignal.value = [...current.slice(0, idx), ...current.slice(idx + 1)];
  return entry;
}

export function closeTopOverlay(): OverlayEntry | null {
  const current = overlayStackSignal.peek();
  if (current.length === 0) return null;
  const entry = current[current.length - 1];
  overlayStackSignal.value = current.slice(0, -1);
  return entry;
}

export function hasOpenOverlay(): boolean {
  return overlayStackSignal.value.length > 0;
}

export function recordDiagEvent(msg: string): void {
  const diag = startupDiagSignal.peek();
  const nowPerf = typeof performance !== "undefined" ? performance.now() : Date.now();
  const elapsedMs = Math.max(0, Math.round(nowPerf - diag.startedAtPerf));
  const nextEvents = [...diag.events, `[+${elapsedMs}ms] ${msg}`];
  if (nextEvents.length > 40) {
    nextEvents.shift();
  }
  diag.events = nextEvents;
}
