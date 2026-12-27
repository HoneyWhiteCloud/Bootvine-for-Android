import { useLayoutEffect, useState } from "preact/hooks";
import { prefersReducedMotion } from "../core/motion";

// History and focus follow `open` immediately. Only the inert DOM survives the exit.
export function usePresence(open: boolean, ref: { current: HTMLElement | null }): boolean {
  const [retained, setRetained] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (open) {
      setRetained(true);
      // Establish the initial frame on WebViews without @starting-style.
      if (!prefersReducedMotion()) void el.offsetWidth;
      el.setAttribute("data-shown", "");
      return;
    }

    el.removeAttribute("data-shown");
    if (prefersReducedMotion()) {
      setRetained(false);
      return;
    }
    const cleanup = () => {
      clearTimeout(timer);
      el.removeEventListener("transitionend", onEnd);
    };
    const finish = () => {
      cleanup();
      setRetained(false);
    };
    const onEnd = (event: TransitionEvent) => {
      if (event.target === el && event.propertyName === "opacity") finish();
    };
    el.addEventListener("transitionend", onEnd);
    const timer = setTimeout(finish, 250);
    return cleanup;
  }, [open, ref]);
  return open || retained;
}
