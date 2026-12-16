import { toastSignal } from "../state/appStore";

export function SnackbarToast() {
  const toast = toastSignal.value;
  return (
    <div
      class={toast.visible ? "md-snackbar show" : "md-snackbar"}
      id="toastBox"
      role="status"
      aria-live="polite"
    >
      {toast.message}
    </div>
  );
}
