import { simCanvasOpacitySignal } from "../state/simulatorStore";

export * from "./tui-layout";
export * from "./tui-scene";
export * from "./tui-canvas-renderer";
export * from "./wallpaper-probe";
export * from "./nerd-font-loader";

let fadeAnimId = 0;
let fadeHoldTimer: ReturnType<typeof setTimeout> | null = null;

export function cancelFadePreview(): void {
  if (fadeAnimId && typeof cancelAnimationFrame === "function") {
    cancelAnimationFrame(fadeAnimId);
  }
  fadeAnimId = 0;
  if (fadeHoldTimer !== null) {
    clearTimeout(fadeHoldTimer);
    fadeHoldTimer = null;
  }
  simCanvasOpacitySignal.value = 1;
}

export function playFadePreview(fadeOutMs: number, onZeroMs?: () => void): void {
  cancelFadePreview();

  const fadeMs = Number(fadeOutMs) || 0;
  if (fadeMs <= 0) {
    simCanvasOpacitySignal.value = 1;
    onZeroMs?.();
    return;
  }

  if (typeof requestAnimationFrame !== "function" || typeof performance === "undefined") {
    return;
  }

  const startTime = performance.now();
  const step = (now: number) => {
    const elapsed = now - startTime;
    const progress = Math.min(1, elapsed / fadeMs);
    const alpha = 0.5 * (1 + Math.cos(Math.PI * progress));
    simCanvasOpacitySignal.value = Number(alpha.toFixed(4));
    if (progress < 1) {
      fadeAnimId = requestAnimationFrame(step);
    } else {
      fadeAnimId = 0;
      fadeHoldTimer = setTimeout(() => {
        fadeHoldTimer = null;
        simCanvasOpacitySignal.value = 1;
      }, 380);
    }
  };
  fadeAnimId = requestAnimationFrame(step);
}
