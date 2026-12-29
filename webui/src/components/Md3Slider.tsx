import type { JSX } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { langSignal, t } from "../core/i18n";
import { showToast } from "../state/appStore";

export interface Md3SliderProps {
  id: string;
  valBadgeId?: string;
  label: string;
  value: number;
  displayValue: string;
  min: number;
  max: number;
  step: number;
  defaultValue: number;
  disabled?: boolean;
  hint?: string;
  onInputValue: (val: number) => void;
  onCommitValue: (val: number) => void;
  onDragCancel?: (initialVal: number) => void;
}

function getStepPrecision(step: number): number {
  const s = String(step);
  const dotIdx = s.indexOf(".");
  return dotIdx >= 0 ? s.length - dotIdx - 1 : 0;
}

function snapRatioToValue(ratio: number, min: number, max: number, step: number): number {
  const lo = Number.isFinite(min) ? min : 0;
  const hi = Number.isFinite(max) ? max : 100;
  const clampedRatio = Math.max(0, Math.min(1, ratio));
  const raw = lo + clampedRatio * (hi - lo);
  const decimals = getStepPrecision(step);
  const stepped =
    Number.isFinite(step) && step > 0 ? lo + Math.round((raw - lo) / step) * step : raw;
  return Math.max(lo, Math.min(hi, Number(stepped.toFixed(decimals))));
}

function clampStepped(raw: number, min: number, max: number, step: number): number {
  const lo = Number.isFinite(min) ? min : 0;
  const hi = Number.isFinite(max) ? max : 100;
  const decimals = getStepPrecision(step);
  const clamped = Math.max(lo, Math.min(hi, Number.isFinite(raw) ? raw : lo));
  return Number(clamped.toFixed(decimals));
}

export function Md3Slider({
  id,
  valBadgeId,
  label,
  value,
  displayValue,
  min,
  max,
  step,
  defaultValue,
  disabled = false,
  hint,
  onInputValue,
  onCommitValue,
  onDragCancel,
}: Md3SliderProps) {
  void langSignal.value;

  const [dragging, setDragging] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const thumbRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const latestValue = useRef(value);
  latestValue.current = value;
  const activeCleanupRef = useRef<(() => void) | null>(null);
  const badgeTapRef = useRef<{ at: number; x: number; y: number }>({ at: 0, x: 0, y: 0 });

  const lo = Number.isFinite(min) ? min : 0;
  const hi = Number.isFinite(max) ? max : 100;
  const cur = Number.isFinite(value) ? value : lo;
  const ratio = hi > lo ? Math.max(0, Math.min(1, (cur - lo) / (hi - lo))) : 0;

  useEffect(() => {
    return () => {
      activeCleanupRef.current?.();
      activeCleanupRef.current = null;
    };
  }, []);

  const repeatedButton = useRef<HTMLButtonElement | null>(null);
  const stepValue = (start: number, dir: -1 | 1) => {
    const decimals = getStepPrecision(step);
    const effStep = Number.isFinite(step) && step > 0 ? step : 1;
    return Math.max(lo, Math.min(hi, Number((start + dir * effStep).toFixed(decimals))));
  };

  const startRepeat = (e: JSX.TargetedPointerEvent<HTMLButtonElement>, dir: -1 | 1) => {
    if (disabled || !e.isPrimary || e.button !== 0) return;
    activeCleanupRef.current?.();
    repeatedButton.current = null;
    const button = e.currentTarget;
    const pointerId = e.pointerId;
    let current = cur;
    let timer: ReturnType<typeof setTimeout>;
    const stop = () => {
      clearTimeout(timer);
      window.removeEventListener("pointerup", release);
      window.removeEventListener("pointercancel", release);
      window.removeEventListener("pointermove", checkBounds);
      window.removeEventListener("blur", stop);
      button.removeEventListener("pointerleave", release);
      activeCleanupRef.current = null;
      // Finalize the same continuous edit used by a drag, including on cancellation.
      if (repeatedButton.current === button && latestValue.current === current) {
        onCommitValue(current);
      }
    };
    const release = (ev: PointerEvent) => {
      if (ev.pointerId === pointerId) stop();
    };
    const checkBounds = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      // Touch has implicit pointer capture and may not send pointerleave.
      const rect = button.getBoundingClientRect();
      if (
        ev.clientX < rect.left || ev.clientX > rect.right ||
        ev.clientY < rect.top || ev.clientY > rect.bottom
      ) stop();
    };
    const repeat = () => {
      const next = stepValue(current, dir);
      if (button.disabled || latestValue.current !== current || next === current || button.closest("[inert]")) {
        stop();
        return;
      }
      repeatedButton.current = button;
      current = next;
      latestValue.current = next;
      onInputValue(current);
      if (current === lo || current === hi) stop();
      else timer = setTimeout(repeat, 75);
    };
    activeCleanupRef.current = stop;
    window.addEventListener("pointerup", release);
    window.addEventListener("pointercancel", release);
    window.addEventListener("pointermove", checkBounds, { passive: true });
    window.addEventListener("blur", stop);
    button.addEventListener("pointerleave", release);
    timer = setTimeout(repeat, 380);
  };

  const stepSlider = (e: JSX.TargetedMouseEvent<HTMLButtonElement>, dir: -1 | 1) => {
    if (disabled || (e.detail !== 0 && repeatedButton.current === e.currentTarget)) return;
    const next = stepValue(cur, dir);
    if (next !== cur) onCommitValue(next);
  };

  const resetToDefault = () => {
    if (disabled) return;
    const target = clampStepped(defaultValue, lo, hi, step);
    if (Math.abs(cur - target) > 1e-9) {
      onCommitValue(target);
      showToast(t("toast_field_reset"));
    }
  };

  const handleBadgePointerUp = (e: JSX.TargetedPointerEvent<HTMLSpanElement>) => {
    if (e.pointerType === "mouse" || !e.isPrimary) return;
    const now = typeof performance !== "undefined" ? performance.now() : Date.now();
    const prev = badgeTapRef.current;
    if (prev.at > 0 && now - prev.at < 320 && Math.hypot(e.clientX - prev.x, e.clientY - prev.y) < 36) {
      badgeTapRef.current = { at: 0, x: 0, y: 0 };
      e.preventDefault();
      resetToDefault();
    } else {
      badgeTapRef.current = { at: now, x: e.clientX, y: e.clientY };
    }
  };

  const handleWrapPointerDown = (e: JSX.TargetedPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !e.isPrimary || disabled) return;
    const wrapEl = wrapRef.current;
    const trackEl = trackRef.current;
    const thumbEl = thumbRef.current;
    if (!wrapEl || !trackEl || !thumbEl) return;

    const trackRect = trackEl.getBoundingClientRect();
    if (trackRect.width <= 0) return;

    const thumbCenterX = trackRect.left + ratio * trackRect.width;
    const hitThumbEl =
      e.target === thumbEl || (typeof Node !== "undefined" && e.target instanceof Node && thumbEl.contains(e.target));
    const grabRadius = e.pointerType === "mouse" ? 24 : 34;

    if (!hitThumbEl && Math.abs(e.clientX - thumbCenterX) > grabRadius) {
      const tapPointerId = e.pointerId;
      const tapStartX = e.clientX;
      const tapStartY = e.clientY;
      const tapStartedAt = typeof performance !== "undefined" ? performance.now() : Date.now();
      let scrolled = false;

      const onTapScroll = () => {
        scrolled = true;
      };

      const cleanupTap = () => {
        window.removeEventListener("pointerup", onTapUp);
        window.removeEventListener("pointercancel", onTapCancel);
        window.removeEventListener("scroll", onTapScroll, true);
        if (activeCleanupRef.current === cleanupTap) {
          activeCleanupRef.current = null;
        }
      };

      const onTapCancel = (ev: PointerEvent) => {
        if (ev.pointerId !== tapPointerId) return;
        cleanupTap();
      };

      const onTapUp = (ev: PointerEvent) => {
        if (ev.pointerId !== tapPointerId) return;
        cleanupTap();
        const now = typeof performance !== "undefined" ? performance.now() : Date.now();
        if (
          scrolled ||
          disabled ||
          now - tapStartedAt >= 260 ||
          Math.hypot(ev.clientX - tapStartX, ev.clientY - tapStartY) >= 6
        ) {
          return;
        }
        const liveRect = trackEl.getBoundingClientRect();
        const rect = liveRect.width > 0 ? liveRect : trackRect;
        if (rect.width <= 0) return;
        const clampedX = Math.max(rect.left, Math.min(rect.right, ev.clientX));
        const nextRatio = (clampedX - rect.left) / rect.width;
        const nextVal = snapRatioToValue(nextRatio, lo, hi, step);
        if (Math.abs(nextVal - cur) > 1e-9) {
          onCommitValue(nextVal);
        }
      };

      activeCleanupRef.current?.();
      activeCleanupRef.current = cleanupTap;
      window.addEventListener("pointerup", onTapUp);
      window.addEventListener("pointercancel", onTapCancel);
      window.addEventListener("scroll", onTapScroll, { capture: true, passive: true });
      return;
    }

    if (e.pointerType === "mouse") {
      e.preventDefault();
      inputRef.current?.focus({ preventScroll: true });
    }

    const captureEl: Element = hitThumbEl ? thumbEl : wrapEl;
    const pointerId = e.pointerId;
    const startX = e.clientX;
    const startY = e.clientY;
    const grabOffset = e.clientX - thumbCenterX;
    const initialVal = cur;
    let liveVal = cur;
    let isDraggingNow = false;
    let captured = false;
    let finished = false;
    let lostCaptureTimer: ReturnType<typeof setTimeout> | null = null;

    if (hitThumbEl) {
      try {
        captureEl.setPointerCapture(pointerId);
        captured = true;
      } catch {
        // Ignore capture failure in unsupported WebViews
      }
    }

    const onTouchMove = (te: TouchEvent) => {
      if (isDraggingNow && te.cancelable) {
        te.preventDefault();
      }
    };

    const cleanup = () => {
      if (lostCaptureTimer !== null) {
        clearTimeout(lostCaptureTimer);
        lostCaptureTimer = null;
      }
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onFinish);
      window.removeEventListener("pointercancel", onFinish);
      captureEl.removeEventListener("lostpointercapture", onLostCapture);
      if (!hitThumbEl && e.pointerType !== "mouse") {
        window.removeEventListener("touchmove", onTouchMove);
      }
      setDragging(false);
      if (captured) {
        captured = false;
        try {
          if (captureEl.hasPointerCapture && captureEl.hasPointerCapture(pointerId)) {
            captureEl.releasePointerCapture(pointerId);
          }
        } catch {
          // Ignore release failure
        }
      }
      if (activeCleanupRef.current === cleanup) {
        activeCleanupRef.current = null;
      }
    };

    const rollbackDrag = (wasDragging: boolean) => {
      if (!wasDragging) return;
      if (onDragCancel) {
        onDragCancel(initialVal);
      } else {
        onCommitValue(initialVal);
      }
    };

    const onMove = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId || finished) return;
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;

      if (!isDraggingNow) {
        if (hitThumbEl) {
          if (Math.abs(dx) < 2) return;
        } else if (ev.pointerType !== "mouse") {
          if (Math.abs(dy) > 8 && Math.abs(dy) > Math.abs(dx) * 1.25) {
            finished = true;
            cleanup();
            return;
          }
          if (Math.abs(dx) < 4 || Math.abs(dx) < Math.abs(dy) * 0.8) {
            return;
          }
        } else if (Math.abs(dx) < 2) {
          return;
        }

        isDraggingNow = true;
        setDragging(true);
        if (!captured) {
          try {
            captureEl.setPointerCapture(pointerId);
            captured = true;
          } catch {
            // Ignore capture failure
          }
        }
      }

      const liveRect = trackEl.getBoundingClientRect();
      const rect = liveRect.width > 0 ? liveRect : trackRect;
      if (rect.width <= 0) return;
      const clampedX = Math.max(rect.left, Math.min(rect.right, ev.clientX - grabOffset));
      const nextRatio = (clampedX - rect.left) / rect.width;
      const nextVal = snapRatioToValue(nextRatio, lo, hi, step);
      if (Math.abs(nextVal - liveVal) > 1e-9) {
        liveVal = nextVal;
        onInputValue(nextVal);
      }
    };

    const onFinish = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId || finished) return;
      finished = true;
      const wasDragging = isDraggingNow;
      cleanup();
      if (ev.type === "pointercancel") {
        rollbackDrag(wasDragging);
        return;
      }
      if (wasDragging && Math.abs(liveVal - initialVal) > 1e-9) {
        onCommitValue(liveVal);
      }
    };

    const onLostCapture = (ev: Event) => {
      if (ev.target !== captureEl || !(ev instanceof PointerEvent) || ev.pointerId !== pointerId || finished) {
        return;
      }
      captured = false;
      if (lostCaptureTimer !== null) return;
      lostCaptureTimer = setTimeout(() => {
        lostCaptureTimer = null;
        if (finished) return;
        finished = true;
        const wasDragging = isDraggingNow;
        cleanup();
        rollbackDrag(wasDragging);
      }, 50);
    };

    activeCleanupRef.current?.();
    activeCleanupRef.current = cleanup;
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onFinish);
    window.addEventListener("pointercancel", onFinish);
    captureEl.addEventListener("lostpointercapture", onLostCapture);
    if (!hitThumbEl && e.pointerType !== "mouse") {
      window.addEventListener("touchmove", onTouchMove, { passive: false });
    }
  };

  const wrapClass = [
    "md-slider-wrap",
    dragging ? "dragging" : "",
    disabled ? "disabled" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div class="md-field">
      <div class="md-field-head">
        <label htmlFor={id}>{label}</label>
        <span
          class="md-val-badge tabular"
          id={valBadgeId}
          title={t("slider_reset_hint")}
          aria-label={`${label} ${displayValue} · ${t("slider_reset_hint")}`}
          role="button"
          tabIndex={disabled ? -1 : 0}
          aria-disabled={disabled}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              resetToDefault();
            }
          }}
          onDblClick={(e) => {
            e.preventDefault();
            resetToDefault();
          }}
          onClick={(e) => {
            if (e.detail === 0) resetToDefault();
          }}
          onPointerUp={handleBadgePointerUp}
        >
          {displayValue}
        </span>
      </div>
      <div class="md-slider-row">
        <button
          type="button"
          class="md-slider-step"
          data-dir="-1"
          aria-label={`${t("slider_step_dec")} ${label}`}
          disabled={disabled || cur <= lo + 1e-9}
          onPointerDown={(e) => startRepeat(e, -1)}
          onContextMenu={(e) => e.preventDefault()}
          onClick={(e) => stepSlider(e, -1)}
        >
          {"\u2212"}
        </button>
        <div
          ref={wrapRef}
          class={wrapClass}
          style={`--slider-pct:${(ratio * 100).toFixed(3)}%`}
          onPointerDown={handleWrapPointerDown}
        >
          <input
            ref={inputRef}
            type="range"
            class="md-slider md-slider-native"
            id={id}
            min={lo}
            max={hi}
            step={step}
            value={cur}
            aria-valuetext={displayValue}
            disabled={disabled}
            onInput={(e) => {
              const v = clampStepped(Number(e.currentTarget.value), lo, hi, step);
              if (Math.abs(v - cur) > 1e-9) {
                onInputValue(v);
              }
            }}
            onChange={(e) => {
              const v = clampStepped(Number(e.currentTarget.value), lo, hi, step);
              onCommitValue(v);
            }}
          />
          <div ref={trackRef} class="md-slider-track" aria-hidden="true">
            <div class="md-slider-fill" />
            <div ref={thumbRef} class="md-slider-thumb" />
          </div>
        </div>
        <button
          type="button"
          class="md-slider-step"
          data-dir="1"
          aria-label={`${t("slider_step_inc")} ${label}`}
          disabled={disabled || cur >= hi - 1e-9}
          onPointerDown={(e) => startRepeat(e, 1)}
          onContextMenu={(e) => e.preventDefault()}
          onClick={(e) => stepSlider(e, 1)}
        >
          +
        </button>
      </div>
      {hint ? <p class="md-hint">{hint}</p> : null}
    </div>
  );
}
