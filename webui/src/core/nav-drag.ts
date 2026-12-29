const DRAG_SLOP = 8;

// Measure once per gesture. Moving the indicator must not mount or animate intermediate pages.
export function bindNavDrag(nav: HTMLElement, select: (index: number) => void): () => void {
  const items = Array.from(nav.querySelectorAll<HTMLButtonElement>(".md-nav-item"));
  const last = items.length - 1;
  let gesture: {
    id: number;
    vertical: boolean;
    start: number;
    cross: number;
    origin: number;
    pitch: number;
    preview: number;
  } | null = null;
  let suppressClick = false;

  function cancel(event?: PointerEvent) {
    if (!gesture || (event && event.pointerId !== gesture.id)) return;
    if (gesture.preview >= 0) {
      delete items[gesture.preview].dataset.preview;
      delete nav.dataset.dragging;
      nav.style.removeProperty("--nav-position");
    }
    gesture = null;
    suppressClick = true;
  }

  function resize() {
    cancel();
    // Leave vertical panning to the scrollable rail on very short screens.
    nav.toggleAttribute("data-scrollable", nav.scrollHeight > nav.clientHeight);
  }

  function start(event: PointerEvent) {
    if (!event.isPrimary || event.button !== 0 || gesture) return;
    suppressClick = false;
    if (nav.hasAttribute("data-scrollable") || !(event.target instanceof Element)) return;
    const button = event.target.closest("button");
    if (!button) return;
    const firstRect = items[0].getBoundingClientRect();
    const lastRect = items[last].getBoundingClientRect();
    const vertical = lastRect.top > firstRect.top;
    const pitch = (vertical ? lastRect.top - firstRect.top : lastRect.left - firstRect.left) / last;
    if (pitch <= 0) return;
    button.setPointerCapture(event.pointerId);
    gesture = {
      id: event.pointerId,
      vertical,
      start: vertical ? event.clientY : event.clientX,
      cross: vertical ? event.clientX : event.clientY,
      origin: items.indexOf(button),
      pitch,
      preview: -1,
    };
  }

  function move(event: PointerEvent) {
    const g = gesture;
    if (!g || event.pointerId !== g.id) return;
    const distance = (g.vertical ? event.clientY : event.clientX) - g.start;
    const cross = (g.vertical ? event.clientX : event.clientY) - g.cross;
    if (g.preview < 0) {
      if (Math.max(Math.abs(distance), Math.abs(cross)) < DRAG_SLOP) return;
      if (Math.abs(cross) > Math.abs(distance)) return cancel();
      nav.dataset.dragging = "";
    }
    const position = Math.max(0, Math.min(last, g.origin + distance / g.pitch));
    nav.style.setProperty("--nav-position", String(position));
    const next = Math.round(position);
    if (g.preview === next) return;
    if (g.preview >= 0) delete items[g.preview].dataset.preview;
    items[next].dataset.preview = "";
    g.preview = next;
  }

  function end(event: PointerEvent) {
    move(event);
    if (!gesture || event.pointerId !== gesture.id) return;
    const { preview } = gesture;
    if (preview < 0) {
      gesture = null; // Let the native click handle a tap, including reselect.
      return;
    }
    cancel();
    select(preview);
    items[preview].focus({ preventScroll: true });
  }

  function onClick(event: MouseEvent) {
    // Some WebViews still synthesize a click on the captured button after a drag.
    if (suppressClick && event.detail !== 0) {
      event.preventDefault();
      event.stopPropagation();
    }
  }

  function onTouchMove(event: TouchEvent) {
    // A fast scrub can otherwise start a Chromium fling that consumes the next tap.
    if (gesture && gesture.preview >= 0 && event.touches.length === 1 && event.cancelable) {
      event.preventDefault();
    }
  }

  const onBlur = () => cancel();
  const observer = typeof ResizeObserver === "function" ? new ResizeObserver(resize) : null;
  observer?.observe(nav);
  resize();
  window.addEventListener("resize", resize);
  window.addEventListener("blur", onBlur);
  nav.addEventListener("pointerdown", start);
  nav.addEventListener("pointermove", move);
  nav.addEventListener("pointerup", end);
  nav.addEventListener("pointercancel", cancel);
  nav.addEventListener("lostpointercapture", cancel);
  nav.addEventListener("touchmove", onTouchMove, { passive: false });
  nav.addEventListener("click", onClick, true);
  return () => {
    cancel();
    observer?.disconnect();
    window.removeEventListener("resize", resize);
    window.removeEventListener("blur", onBlur);
    nav.removeEventListener("pointerdown", start);
    nav.removeEventListener("pointermove", move);
    nav.removeEventListener("pointerup", end);
    nav.removeEventListener("pointercancel", cancel);
    nav.removeEventListener("lostpointercapture", cancel);
    nav.removeEventListener("touchmove", onTouchMove);
    nav.removeEventListener("click", onClick, true);
  };
}
