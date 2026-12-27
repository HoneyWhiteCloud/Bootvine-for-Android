import { useRef } from "preact/hooks";
import { t } from "../core/i18n";
import { dismissToast, toastSignal } from "../state/appStore";

export function SnackbarToast() {
  const toast = toastSignal.value;
  const start = useRef<{ id: number; y: number; seq: number } | null>(null);
  return (
    <div
      class={toast.visible ? "md-snackbar show" : "md-snackbar"}
      id="toastBox"
      role="status"
      aria-live="polite"
      aria-atomic="true"
    >
      <button
        key={toast.seq}
        type="button"
        class="toast-action"
        disabled={!toast.visible}
        title={t("dismiss_toast")}
        onClick={() => dismissToast(toast.seq)}
        onPointerDown={(e) => {
          if (!e.isPrimary || e.button !== 0) return;
          start.current = { id: e.pointerId, y: e.clientY, seq: toast.seq };
          e.currentTarget.setPointerCapture?.(e.pointerId);
        }}
        onPointerUp={(e) => {
          const down = start.current;
          if (!down || e.pointerId !== down.id) return;
          start.current = null;
          if (down.y - e.clientY > 24) dismissToast(down.seq);
        }}
        onPointerCancel={() => { start.current = null; }}
      >
        {toast.message}
      </button>
    </div>
  );
}
