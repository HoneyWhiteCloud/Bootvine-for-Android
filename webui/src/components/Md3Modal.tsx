import type { ComponentChildren, JSX } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";
import { usePresence } from "./usePresence";
import { dismissOverlay, pushOverlay } from "../core/overlay-history";

export interface Md3ModalProps {
  id: string;
  open: boolean;
  onClose: () => void;
  labelledBy: string;
  sheetClass?: string;
  triggerEl?: HTMLElement | null;
  children: ComponentChildren;
}

export function Md3Modal({
  id,
  open,
  onClose,
  labelledBy,
  sheetClass,
  triggerEl,
  children,
}: Md3ModalProps) {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const closedByStackRef = useRef(false);

  const dialogRef = useRef<HTMLDivElement>(null);
  const lastContent = useRef<ComponentChildren>(null);
  if (open) lastContent.current = children;

  useLayoutEffect(() => {
    if (!open) return;
    closedByStackRef.current = false;
    const opener =
      triggerEl !== undefined
        ? triggerEl
        : typeof document !== "undefined"
          ? document.activeElement
          : null;

    pushOverlay(
      id,
      (opts) => {
        if (opts?.fromOverlayStack) {
          closedByStackRef.current = true;
          onCloseRef.current();
        }
      },
      opener
    );

    const dialog = dialogRef.current;
    dialog?.querySelector<HTMLElement>("button:not(:disabled)")?.focus({ preventScroll: true });

    return () => {
      const wasStack = closedByStackRef.current;
      closedByStackRef.current = false;
      if (!wasStack) {
        dismissOverlay(id, true);
      }
    };
  }, [id, open, triggerEl]);

  const present = usePresence(open, dialogRef);
  if (!present) {
    lastContent.current = null;
    return null;
  }

  const handleTab = (e: JSX.TargetedKeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "Tab" || !open) return;
    const controls = e.currentTarget.querySelectorAll<HTMLElement>(
      "button:not(:disabled), input:not(:disabled), [tabindex='0']"
    );
    const first = controls[0];
    const last = controls[controls.length - 1];
    if (!first || !last) return;
    if (e.target === (e.shiftKey ? first : last) || e.target === e.currentTarget) {
      e.preventDefault();
      (e.shiftKey ? last : first).focus();
    }
  };

  const handleBackdropClick = (e: JSX.TargetedMouseEvent<HTMLDivElement>) => {
    if (e.target === e.currentTarget) {
      onClose();
    }
  };

  return (
    <div
      ref={dialogRef}
      class="md-modal-backdrop"
      inert={!open}
      aria-hidden={!open}
      onKeyDown={handleTab}
      id={id}
      role="dialog"
      aria-modal="true"
      aria-labelledby={labelledBy}
      onClick={handleBackdropClick}
    >
      <div class={sheetClass ? `md-modal-sheet ${sheetClass}` : "md-modal-sheet"}>
        {lastContent.current}
      </div>
    </div>
  );
}
