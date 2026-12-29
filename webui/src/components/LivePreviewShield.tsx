import { useLayoutEffect, useRef } from "preact/hooks";
import { langSignal, t } from "../core/i18n";
import { abortLivePreview, previewCanStopSignal } from "../core/live-preview";
import { restoreOverlayFocus } from "../core/overlay-history";
import { previewRunningSignal } from "../state/appStore";

export function LivePreviewShield() {
  void langSignal.value;
  const running = previewRunningSignal.value;
  const canStop = previewCanStopSignal.value;
  const shieldRef = useRef<HTMLDivElement | null>(null);
  const lastTapRef = useRef<{ at: number; x: number; y: number }>({ at: 0, x: 0, y: 0 });

  useLayoutEffect(() => {
    if (!running) return;
    lastTapRef.current = { at: 0, x: 0, y: 0 };
    shieldRef.current?.focus({ preventScroll: true });
    return () => {
      // The launch button is disabled until TopAppBar has rendered the end of the preview.
      Promise.resolve().then(() => {
        if (!previewRunningSignal.peek()) restoreOverlayFocus(document.getElementById("btnTopPreview"));
      });
    };
  }, [running]);

  return (
    <div
      ref={shieldRef}
      class={running ? "live-preview-shield" : "live-preview-shield hidden"}
      id="livePreviewShield"
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-labelledby="livePreviewHint"
      aria-keyshortcuts={canStop ? "Escape" : undefined}
      onKeyDown={(e) => {
        if (e.key === "Tab") e.preventDefault();
      }}
      onPointerUp={(e) => {
        if (!previewRunningSignal.peek()) return;
        if (!e.isPrimary || (e.pointerType === "mouse" && e.button !== 0)) return;
        const now = performance.now();
        const dt = now - lastTapRef.current.at;
        const dist = Math.hypot(e.clientX - lastTapRef.current.x, e.clientY - lastTapRef.current.y);
        if (dt > 0 && dt < 350 && dist < 48) {
          lastTapRef.current.at = 0;
          void abortLivePreview();
        } else {
          lastTapRef.current = { at: now, x: e.clientX, y: e.clientY };
        }
      }}
    >
      <div class="live-preview-shield-pill">
        <span class="shield-live-dot" aria-hidden="true" />
        <span id="livePreviewHint" aria-live="polite">
          {t(canStop ? "preview_shield_hint" : "preview_stop_unavailable")}
        </span>
      </div>
    </div>
  );
}
