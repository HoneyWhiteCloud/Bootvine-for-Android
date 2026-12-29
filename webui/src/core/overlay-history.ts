import { effect, signal } from "@preact/signals";
import {
  hostMonetTokensSignal,
  isNativeBridgeSignal,
  overlayStackSignal,
  popOverlay as rawPopOverlay,
  previewRunningSignal,
  pushOverlay as rawPushOverlay,
  showToast,
  uiPrefsSignal,
  wallpaperSeedHexSignal,
} from "../state/appStore";
import { isDirtyComputed } from "../state/configStore";
import { t } from "./i18n";
import {
  applyMd3TokensToRoot,
  cssColorToHex,
  generateMd3SchemeFromSeed,
  generateMiuixScheme,
  isDarkResolved,
  probeAndroidWallpaperSeed as coreProbeAndroidWallpaperSeed,
} from "./theme";
import { compatReportSignal } from "../state/appStore";
import { draftConfigSignal } from "../state/configStore";

export const dirtyGuardActiveSignal = signal<boolean>(false);

const suppressPopTimers: Array<ReturnType<typeof setTimeout>> = [];
let suppressPopCount = 0;
let historyDepth = 0;
let historyReconcileQueued = false;

const menuClosers = new Set<(keepResMenu?: boolean) => boolean>();

export function registerMenuCloser(fn: (keepResMenu?: boolean) => boolean): () => void {
  menuClosers.add(fn);
  return () => {
    menuClosers.delete(fn);
  };
}

export function closeAllMd3Menus(keepResMenu = false): boolean {
  let closedAny = false;
  for (const closer of menuClosers) {
    try {
      if (closer(keepResMenu)) {
        closedAny = true;
      }
    } catch {
      // Ignore individual menu closer failures
    }
  }
  return closedAny;
}

export function restoreOverlayFocus(triggerEl: Element | null | undefined): void {
  if (
    typeof HTMLElement !== "undefined" &&
    typeof document !== "undefined" &&
    triggerEl &&
    triggerEl instanceof HTMLElement &&
    document.contains(triggerEl) &&
    typeof triggerEl.focus === "function"
  ) {
    try {
      triggerEl.focus({ preventScroll: true });
    } catch {
      // Ignore focus errors in restricted WebViews
    }
  }
}

function popHistorySilently(steps = 1): void {
  if (typeof window === "undefined" || !window.history || typeof window.history.go !== "function") {
    return;
  }
  const count = Math.max(1, Math.trunc(steps));
  suppressPopCount += 1;
  let timerId: ReturnType<typeof setTimeout> | null = null;
  timerId = setTimeout(() => {
    if (timerId !== null) {
      const idx = suppressPopTimers.indexOf(timerId);
      if (idx !== -1) {
        suppressPopTimers.splice(idx, 1);
        suppressPopCount = Math.max(0, suppressPopCount - 1);
      }
    }
  }, 300);
  suppressPopTimers.push(timerId);
  try {
    window.history.go(-count);
  } catch {
    const idx = suppressPopTimers.indexOf(timerId);
    if (idx !== -1) {
      suppressPopTimers.splice(idx, 1);
      clearTimeout(timerId);
      suppressPopCount = Math.max(0, suppressPopCount - 1);
    }
  }
}

function getDesiredHistoryDepth(): number {
  return Number(dirtyGuardActiveSignal.peek()) + overlayStackSignal.peek().length +
    Number(previewRunningSignal.peek());
}

function flushHistoryReconcile(): void {
  historyReconcileQueued = false;
  if (typeof window === "undefined" || !window.history) return;
  const desired = getDesiredHistoryDepth();
  const delta = desired - historyDepth;
  if (delta > 0) {
    for (let i = 0; i < delta; i += 1) {
      historyDepth += 1;
      try {
        window.history.pushState({ bootvineHistory: true, depth: historyDepth }, "");
      } catch {
        historyDepth -= 1;
        break;
      }
    }
  } else if (delta < 0) {
    const steps = -delta;
    historyDepth = desired;
    popHistorySilently(steps);
  }
}

function scheduleHistoryReconcile(): void {
  if (historyReconcileQueued) return;
  historyReconcileQueued = true;
  if (typeof queueMicrotask === "function") {
    queueMicrotask(flushHistoryReconcile);
  } else {
    Promise.resolve().then(flushHistoryReconcile);
  }
}

export function pushOverlay(
  id: string,
  closeFn: (opts?: { fromOverlayStack?: boolean }) => void,
  triggerEl: Element | null = typeof document !== "undefined" ? document.activeElement : null
): void {
  const prevLen = overlayStackSignal.peek().length;
  rawPushOverlay(id, closeFn, triggerEl);
  if (overlayStackSignal.peek().length !== prevLen) {
    scheduleHistoryReconcile();
  }
}

export function popOverlay(id: string): boolean {
  const entry = rawPopOverlay(id);
  if (!entry) return false;
  if (typeof entry.closeFn === "function") {
    try {
      entry.closeFn({ fromOverlayStack: true });
    } catch {
      // Ignore close callback failure
    }
  }
  restoreOverlayFocus(entry.triggerEl);
  scheduleHistoryReconcile();
  return true;
}

export function dismissOverlay(id: string, restoreFocus = true): boolean {
  const entry = rawPopOverlay(id);
  if (!entry) return false;
  if (restoreFocus) {
    restoreOverlayFocus(entry.triggerEl);
  }
  scheduleHistoryReconcile();
  return true;
}

export function closeTopOverlay(): boolean {
  const current = overlayStackSignal.peek();
  if (current.length === 0) return false;
  const top = current[current.length - 1];
  return Boolean(top && popOverlay(top.id));
}

export function hasOpenOverlay(): boolean {
  return overlayStackSignal.value.length > 0;
}

export function syncDirtyHistoryGuard(isDirty: boolean): void {
  const dirty = Boolean(isDirty);
  if (dirty !== dirtyGuardActiveSignal.peek()) {
    dirtyGuardActiveSignal.value = dirty;
    scheduleHistoryReconcile();
  }
}

export function resetOverlayHistoryForTests(): void {
  overlayStackSignal.value = [];
  dirtyGuardActiveSignal.value = false;
  historyDepth = 0;
  historyReconcileQueued = false;
  suppressPopCount = 0;
  while (suppressPopTimers.length > 0) {
    const id = suppressPopTimers.pop();
    if (id !== undefined) clearTimeout(id);
  }
}

export function bindOverlayHistoryListeners(onAbortLivePreview?: () => void): () => void {
  if (typeof window === "undefined") return () => {};

  // The native surface can take time to fade. Keep Back above the draft guard
  // until the preview really ends, including while a stop is in flight.
  const disposePreview = effect(() => {
    void previewRunningSignal.value;
    scheduleHistoryReconcile();
  });

  const onPopState = () => {
    if (suppressPopCount > 0) {
      suppressPopCount -= 1;
      const timerId = suppressPopTimers.shift();
      if (timerId !== undefined) clearTimeout(timerId);
      return;
    }
    historyDepth = Math.max(0, historyDepth - 1);
    if (previewRunningSignal.peek()) {
      onAbortLivePreview?.();
      scheduleHistoryReconcile();
      return;
    }
    const current = overlayStackSignal.peek();
    if (current.length > 0) {
      const top = current[current.length - 1];
      overlayStackSignal.value = current.slice(0, -1);
      if (top && typeof top.closeFn === "function") {
        try {
          top.closeFn({ fromOverlayStack: true });
        } catch {
          // Ignore close handler error
        }
      }
      restoreOverlayFocus(top ? top.triggerEl : null);
      scheduleHistoryReconcile();
      return;
    }
    if (dirtyGuardActiveSignal.peek()) {
      dirtyGuardActiveSignal.value = false;
      if (isDirtyComputed.peek()) {
        showToast(t("toast_unsaved_back_guard"));
      }
      scheduleHistoryReconcile();
    }
  };

  const onBeforeUnload = (e: BeforeUnloadEvent) => {
    if (isDirtyComputed.peek()) {
      e.preventDefault();
      e.returnValue = "";
    }
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== "Escape") return;
    if (previewRunningSignal.peek()) {
      e.preventDefault();
      onAbortLivePreview?.();
      return;
    }
    if (closeAllMd3Menus(false)) {
      e.preventDefault();
      return;
    }
    if (closeTopOverlay()) {
      e.preventDefault();
    }
  };

  if (typeof window.addEventListener === "function") {
    window.addEventListener("popstate", onPopState);
    window.addEventListener("beforeunload", onBeforeUnload);
  }
  if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
    document.addEventListener("keydown", onKeyDown);
  }

  return () => {
    disposePreview();
    if (typeof window.removeEventListener === "function") {
      window.removeEventListener("popstate", onPopState);
      window.removeEventListener("beforeunload", onBeforeUnload);
    }
    if (typeof document !== "undefined" && typeof document.removeEventListener === "function") {
      document.removeEventListener("keydown", onKeyDown);
    }
  };
}

export function buildSpringLinear(
  stiffness: number,
  dampingRatio: number,
  durationSec: number,
  samples = 40
): string {
  const wn = Math.sqrt(stiffness);
  const zeta = dampingRatio;
  const sampleAt = (time: number): number => {
    if (time <= 0) return 0;
    if (zeta >= 1) {
      return 1 - (1 + wn * time) * Math.exp(-wn * time);
    }
    const wd = wn * Math.sqrt(1 - zeta * zeta);
    return (
      1 -
      Math.exp(-zeta * wn * time) *
        (Math.cos(wd * time) + ((zeta * wn) / wd) * Math.sin(wd * time))
    );
  };
  const endVal = sampleAt(durationSec) || 1;
  const stops = ["0"];
  for (let i = 1; i < samples; i += 1) {
    const normalized = sampleAt((i / samples) * durationSec) / endVal;
    stops.push(normalized.toFixed(4));
  }
  stops.push("1");
  return `linear(${stops.join(", ")})`;
}

export function installSpringCssVariables(): {
  spatialSpringEasing: string;
  pillSpringEasing: string;
  supportsLinearEasing: boolean;
} {
  const supportsLinearEasing =
    typeof CSS !== "undefined" &&
    typeof CSS.supports === "function" &&
    CSS.supports("animation-timing-function", "linear(0, 0.5, 1)");

  const spatialSpringEasing = supportsLinearEasing
    ? buildSpringLinear(290, 1.0, 0.38, 40)
    : "cubic-bezier(0.2, 0, 0, 1)";
  const pillSpringEasing = supportsLinearEasing
    ? buildSpringLinear(420, 0.8, 0.36, 36)
    : "cubic-bezier(0.2, 0, 0, 1)";

  if (supportsLinearEasing && typeof document !== "undefined" && document.documentElement) {
    document.documentElement.style.setProperty("--ease-m3-spring", spatialSpringEasing);
    document.documentElement.style.setProperty("--ease-m3-pill-spring", pillSpringEasing);
    const folme = (damping: number, response: number) =>
      buildSpringLinear((2 * Math.PI / response) ** 2, damping, response);
    const style = document.documentElement.style;
    style.setProperty("--ease-folme-spatial", folme(0.9, 0.34));
    style.setProperty("--ease-folme-dialog", folme(0.82, 0.30));
    style.setProperty("--ease-folme-control", folme(0.60, 0.346));
  }
  return { spatialSpringEasing, pillSpringEasing, supportsLinearEasing };
}

export function bindPressFeedback(): () => void {
  if (typeof document === "undefined" || typeof window === "undefined") {
    return () => {};
  }
  const reducedMotionMq =
    typeof window.matchMedia === "function"
      ? window.matchMedia("(prefers-reduced-motion: reduce)")
      : null;

  const selectionSelector = ".md-nav-item, .md-filter-chip, .seg-btn, .tui-scene-btn";
  const controlSelector = `${selectionSelector}, .md-btn, .md-icon-btn, .rep-slow-btn, .rep-node-btn, .tui-sim-btn, .md-select-trigger, .md-menu-option`;
  let pressed: { button: HTMLElement; pointerId: number } | null = null;

  const clearPress = () => {
    if (!pressed) return;
    delete pressed.button.dataset.pressed;
    pressed = null;
  };
  const releasePress = (e: PointerEvent) => {
    if (pressed?.pointerId === e.pointerId) clearPress();
  };

  const onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0 || !e.isPrimary) return;
    if (typeof Element === "undefined" || !(e.target instanceof Element)) return;

    const control = e.target.closest<HTMLElement>(controlSelector);
    if (!control || (control as HTMLButtonElement).disabled) return;
    // Touch :active can outlast pointerup. End the press before click changes selection.
    if (control.matches(selectionSelector)) {
      clearPress();
      pressed = { button: control, pointerId: e.pointerId };
      control.dataset.pressed = "";
      return;
    }
    if (reducedMotionMq?.matches) return;
    if (document.documentElement?.getAttribute("data-ui-style") === "miuix") return;
    if (typeof control.animate !== "function") return;

    const rect = control.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const localX = e.clientX - rect.left;
    const localY = e.clientY - rect.top;
    const maxDx = Math.max(localX, rect.width - localX);
    const maxDy = Math.max(localY, rect.height - localY);
    const diameter = Math.ceil(Math.hypot(maxDx, maxDy) * 2.15);

    const ripple = document.createElement("span");
    ripple.className = "md-ripple";
    ripple.style.width = `${diameter}px`;
    ripple.style.height = `${diameter}px`;
    ripple.style.left = `${localX - diameter / 2}px`;
    ripple.style.top = `${localY - diameter / 2}px`;
    control.appendChild(ripple);

    const peakAlpha = 0.13;
    const startedAt = performance.now();
    const expandAnim = ripple.animate(
      [
        { transform: "scale(0.18)", opacity: peakAlpha * 0.55 },
        { transform: "scale(1)", opacity: peakAlpha },
      ],
      {
        duration: 280,
        easing: "cubic-bezier(0.2, 0, 0, 1)",
        fill: "forwards",
      }
    );

    let released = false;
    const fadeOut = () => {
      window.removeEventListener("pointerup", fadeOut);
      window.removeEventListener("pointercancel", fadeOut);
      if (released) return;
      released = true;
      const elapsed = performance.now() - startedAt;
      const waitMs = Math.max(0, 140 - elapsed);
      setTimeout(() => {
        const fadeAnim = ripple.animate([{ opacity: peakAlpha }, { opacity: 0 }], {
          duration: 200,
          easing: "linear",
          fill: "forwards",
        });
        fadeAnim.onfinish = () => {
          expandAnim.cancel();
          fadeAnim.cancel();
          ripple.remove();
        };
      }, waitMs);
    };

    window.addEventListener("pointerup", fadeOut, { passive: true });
    window.addEventListener("pointercancel", fadeOut, { passive: true });
  };

  document.addEventListener("pointerdown", onPointerDown, { passive: true });
  window.addEventListener("pointerup", releasePress, { passive: true });
  window.addEventListener("pointercancel", releasePress, { passive: true });
  window.addEventListener("blur", clearPress);
  return () => {
    document.removeEventListener("pointerdown", onPointerDown);
    window.removeEventListener("pointerup", releasePress);
    window.removeEventListener("pointercancel", releasePress);
    window.removeEventListener("blur", clearPress);
    clearPress();
  };
}

const NON_TEXT_INPUT_TYPES = new Set(["checkbox", "radio", "range", "color", "button", "hidden"]);

function isTextEntryTarget(el: unknown): el is HTMLInputElement | HTMLTextAreaElement {
  if (typeof HTMLTextAreaElement !== "undefined" && el instanceof HTMLTextAreaElement) {
    return !el.disabled && !el.readOnly;
  }
  if (typeof HTMLInputElement !== "undefined" && el instanceof HTMLInputElement) {
    return !el.disabled && !el.readOnly && !NON_TEXT_INPUT_TYPES.has(el.type);
  }
  return false;
}

export function bindKeyboardAvoidance(): () => void {
  if (typeof document === "undefined" || typeof window === "undefined") {
    return () => {};
  }

  let focusedEntry: HTMLInputElement | HTMLTextAreaElement | null = null;
  let sawViewportShrink = false;
  let blurTimer: ReturnType<typeof setTimeout> | null = null;
  const baselineByOrient = {
    portrait: 0,
    landscape: 0,
  };

  const getViewportHeight = (): number =>
    (window.visualViewport && Number.isFinite(window.visualViewport.height)
      ? window.visualViewport.height
      : window.innerHeight) || 0;

  const getOrientationKey = (): "portrait" | "landscape" => {
    // adjustResize can make a portrait WebView wider than it is tall.
    const screen = window.screen;
    const type = screen?.orientation?.type;
    if (type) return type.startsWith("portrait") ? "portrait" : "landscape";
    const width = screen?.width || window.innerWidth;
    const height = screen?.height || window.innerHeight;
    return height >= width ? "portrait" : "landscape";
  };

  const updateBaselineIfIdle = () => {
    if (focusedEntry) return;
    const key = getOrientationKey();
    const curH = getViewportHeight();
    if (curH > 0) {
      baselineByOrient[key] = curH;
    }
  };

  const getBaselineHeight = (): number => {
    const key = getOrientationKey();
    return baselineByOrient[key] || window.innerHeight || getViewportHeight();
  };

  const SHRINK_OPEN_PX = 80;
  const SHRINK_CLOSE_PX = 36;
  const CRAMPED_VIEWPORT_H = 340;

  const applyKeyboardState = (isOpen: boolean, curH: number) => {
    if (!document.body) return;
    document.body.classList.toggle("is-keyboard-open", isOpen);
    document.body.classList.toggle(
      "is-keyboard-cramped",
      Boolean(isOpen && curH > 0 && curH < CRAMPED_VIEWPORT_H)
    );
  };

  updateBaselineIfIdle();

  const onFocusIn = (e: FocusEvent) => {
    const target = e.target;
    if (!isTextEntryTarget(target)) return;
    if (blurTimer !== null) {
      clearTimeout(blurTimer);
      blurTimer = null;
    }
    updateBaselineIfIdle();
    focusedEntry = target;
    const curH = getViewportHeight();
    const shrunk = getBaselineHeight() - curH > SHRINK_OPEN_PX;
    sawViewportShrink = shrunk;
    applyKeyboardState(shrunk, curH);
  };

  const onFocusOut = () => {
    if (blurTimer !== null) {
      clearTimeout(blurTimer);
    }
    blurTimer = setTimeout(() => {
      blurTimer = null;
      if (!isTextEntryTarget(document.activeElement)) {
        focusedEntry = null;
        sawViewportShrink = false;
        applyKeyboardState(false, 0);
        updateBaselineIfIdle();
      }
    }, 75);
  };

  const onViewportResize = () => {
    if (!focusedEntry) {
      if (sawViewportShrink) {
        sawViewportShrink = false;
        applyKeyboardState(false, 0);
      }
      updateBaselineIfIdle();
      return;
    }
    const baselineH = getBaselineHeight();
    const curH = getViewportHeight();
    const shrink = baselineH - curH;
    if (shrink > SHRINK_OPEN_PX) {
      const wasOpen = sawViewportShrink;
      sawViewportShrink = true;
      applyKeyboardState(true, curH);
      if (!wasOpen && document.contains(focusedEntry)) {
        try {
          focusedEntry.scrollIntoView({ block: "nearest" });
        } catch {
          // Ignore scroll errors
        }
      }
    } else if (sawViewportShrink && shrink < SHRINK_CLOSE_PX) {
      sawViewportShrink = false;
      applyKeyboardState(false, curH);
    }
  };

  document.addEventListener("focusin", onFocusIn);
  document.addEventListener("focusout", onFocusOut);
  window.addEventListener("resize", onViewportResize, { passive: true });
  const vv = window.visualViewport;
  if (vv && typeof vv.addEventListener === "function") {
    vv.addEventListener("resize", onViewportResize, { passive: true });
  }

  return () => {
    if (blurTimer !== null) clearTimeout(blurTimer);
    document.removeEventListener("focusin", onFocusIn);
    document.removeEventListener("focusout", onFocusOut);
    window.removeEventListener("resize", onViewportResize);
    if (vv && typeof vv.removeEventListener === "function") {
      vv.removeEventListener("resize", onViewportResize);
    }
  };
}

let edgeToEdgeListenersBound = false;

export function setupEdgeToEdgeInsets(): void {
  if (typeof document === "undefined" || typeof window === "undefined") return;

  if (!edgeToEdgeListenersBound && document.documentElement) {
    edgeToEdgeListenersBound = true;
    const root = document.documentElement;
    let portraitTopFloorPx = 0;
    let lastAppliedFloor = "";
    let updatingFloor = false;

    const syncTopFloor = () => {
      if (updatingFloor) return;
      const isPortrait = window.innerHeight >= window.innerWidth;
      if (!isPortrait) {
        if (lastAppliedFloor !== "0px") {
          updatingFloor = true;
          lastAppliedFloor = "0px";
          root.style.setProperty("--bootvine-inset-top-floor", "0px");
          updatingFloor = false;
        }
        return;
      }
      const rawTop =
        root.style.getPropertyValue("--safe-area-inset-top") ||
        (typeof getComputedStyle === "function"
          ? getComputedStyle(root).getPropertyValue("--window-inset-top")
          : "");
      const parsed = Number.parseFloat(rawTop);
      if (Number.isFinite(parsed) && parsed > portraitTopFloorPx) {
        portraitTopFloorPx = parsed;
      }
      if (portraitTopFloorPx > 0) {
        const nextFloor = `${portraitTopFloorPx}px`;
        if (lastAppliedFloor !== nextFloor) {
          updatingFloor = true;
          lastAppliedFloor = nextFloor;
          root.style.setProperty("--bootvine-inset-top-floor", nextFloor);
          updatingFloor = false;
        }
      }
    };

    if (typeof MutationObserver === "function") {
      const observer = new MutationObserver(syncTopFloor);
      observer.observe(root, { attributes: true, attributeFilter: ["style"] });
    }
    window.addEventListener("resize", syncTopFloor, { passive: true });
    syncTopFloor();
  }

  if (typeof window.ksu === "undefined") return;
  try {
    if (typeof window.ksu.enableEdgeToEdge === "function") {
      window.ksu.enableEdgeToEdge(true);
    } else if (typeof window.ksu.enableInsets === "function") {
      window.ksu.enableInsets(true);
    } else if (typeof window.ksu.fullScreen === "function") {
      window.ksu.fullScreen(true);
    }
  } catch {
    // Ignore bridge edge-to-edge failure
  }
}

export function getSeedContextSnapshot() {
  return {
    configMonetSeed: draftConfigSignal.peek().monet_seed,
    reportMonetSeed: compatReportSignal.peek()?.meta?.monet_seed,
    isNativeBridge: isNativeBridgeSignal.peek(),
    hostMonetTokens: hostMonetTokensSignal.peek(),
    wallpaperSeedHex: wallpaperSeedHexSignal.peek(),
  };
}

export function applyDynamicTheme(): void {
  const prefs = uiPrefsSignal.peek();
  const dark = isDarkResolved(prefs.colorMode);
  const hostTokens = hostMonetTokensSignal.peek();
  const autoSeed = prefs.seedSource === "monet";
  const seed = autoSeed ? wallpaperSeedHexSignal.peek() : prefs.seedSource;
  if (typeof document !== "undefined") {
    document.documentElement?.setAttribute("data-ui-style", prefs.uiStyle);
  }
  if (prefs.uiStyle === "miuix") {
    const hostSeed = autoSeed ? cssColorToHex(hostTokens?.["--md-sys-color-primary"]) : "";
    // The browser and devices without a palette use the MD3 fallback seed.
    const hasSeed = Boolean(hostSeed) || !autoSeed || seed !== "#4f63ac";
    applyMd3TokensToRoot(generateMiuixScheme(hostSeed || seed, dark, hasSeed), dark);
    return;
  }
  const tokens = autoSeed && prefs.colorMode === "auto" && hostTokens
    ? hostTokens
    : generateMd3SchemeFromSeed(seed, dark);
  applyMd3TokensToRoot(tokens, dark);
}

// Keep the startup and probe API compatible.
export const applyMd3DynamicTheme = applyDynamicTheme;

export async function probeAndroidWallpaperSeed(): Promise<void> {
  const isNative = isNativeBridgeSignal.peek();
  const nextSeed = await coreProbeAndroidWallpaperSeed(isNative, wallpaperSeedHexSignal.peek());
  if (!nextSeed) return;
  wallpaperSeedHexSignal.value = nextSeed;
  if (!hostMonetTokensSignal.peek() && uiPrefsSignal.peek().seedSource === "monet") {
    applyMd3DynamicTheme();
  }
}
