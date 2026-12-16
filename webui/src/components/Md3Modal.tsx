import type { ComponentChildren, JSX } from "preact";
import { useEffect, useRef } from "preact/hooks";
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

  useEffect(() => {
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

    return () => {
      const wasStack = closedByStackRef.current;
      closedByStackRef.current = false;
      if (!wasStack) {
        dismissOverlay(id, true);
      }
    };
  }, [id, open, triggerEl]);

  if (!open) return null;

  const handleBackdropClick = (e: JSX.TargetedMouseEvent<HTMLDivElement>) => {
    if (e.target === e.currentTarget) {
      onClose();
    }
  };

  return (
    <div
      class="md-modal-backdrop"
      id={id}
      role="dialog"
      aria-modal="true"
      aria-labelledby={labelledBy}
      onClick={handleBackdropClick}
    >
      <div class={sheetClass ? `md-modal-sheet ${sheetClass}` : "md-modal-sheet"}>
        {children}
      </div>
    </div>
  );
}
