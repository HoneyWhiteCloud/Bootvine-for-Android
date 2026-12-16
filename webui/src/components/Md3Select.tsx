import type { JSX } from "preact";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import {
  closeAllMd3Menus,
  dismissOverlay,
  pushOverlay,
  registerMenuCloser,
} from "../core/overlay-history";
import { BodyPortal } from "./BodyPortal";

export interface Md3SelectOption {
  value: string;
  label: string;
}

export interface Md3SelectProps {
  id: string;
  labelId?: string;
  value: string;
  options: readonly Md3SelectOption[];
  onChange: (nextValue: string) => void;
  size?: "md" | "sm";
  disabled?: boolean;
  ownerSheet?: string;
  ariaLabel?: string;
}

export function splitOptionLabel(rawText: string): { main: string; sub: string } {
  const text = String(rawText || "").trim();
  const match = text.match(/^(.+?)\s*[（(]([^（）()]+)[）)]\s*$/);
  if (!match) {
    return { main: text, sub: "" };
  }
  return { main: match[1].trim(), sub: match[2].trim() };
}

function positionPopover(trigger: HTMLButtonElement, menu: HTMLDivElement): void {
  const rect = trigger.getBoundingClientRect();
  const vw = typeof window !== "undefined" ? window.innerWidth || 390 : 390;
  const vh = typeof window !== "undefined" ? window.innerHeight || 780 : 780;
  const width = Math.min(vw - 24, Math.max(rect.width, 180));
  const left = Math.max(12, Math.min(rect.left, vw - width - 12));

  menu.style.width = `${Math.round(width)}px`;
  menu.style.left = `${Math.round(left)}px`;
  menu.style.maxHeight = "";

  const gap = 6;
  const edgePad = 12;
  const spaceBelow = Math.max(0, vh - rect.bottom - gap - edgePad);
  const spaceAbove = Math.max(0, rect.top - gap - edgePad);
  const naturalH = Math.min(340, menu.scrollHeight || 240);

  if (spaceBelow < naturalH && spaceAbove > spaceBelow) {
    const maxH = Math.max(48, Math.min(340, spaceAbove));
    const renderedH = Math.min(naturalH, maxH);
    const top = Math.max(edgePad, rect.top - renderedH - gap);
    menu.setAttribute("data-placement", "top");
    menu.style.maxHeight = `${Math.round(maxH)}px`;
    menu.style.top = `${Math.round(top)}px`;
  } else {
    const maxH = Math.max(48, Math.min(340, spaceBelow));
    const renderedH = Math.min(naturalH, maxH);
    const top = Math.max(edgePad, Math.min(vh - edgePad - renderedH, rect.bottom + gap));
    menu.setAttribute("data-placement", "bottom");
    menu.style.maxHeight = `${Math.round(maxH)}px`;
    menu.style.top = `${Math.round(top)}px`;
  }
}

export function Md3Select({
  id,
  labelId,
  value,
  options,
  onChange,
  size = "md",
  disabled = false,
  ownerSheet,
  ariaLabel,
}: Md3SelectProps) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const closedByStackRef = useRef(false);
  const restoreFocusOnCloseRef = useRef(false);

  const selectedOpt = options.find((opt) => opt.value === value) || options[0];
  const selectedLabel = splitOptionLabel(selectedOpt ? selectedOpt.label : "");
  const overlayId = `md3-select:${id}`;
  const triggerId = `${id}Trigger`;

  const closeMenu = useCallback((restoreFocus = false) => {
    restoreFocusOnCloseRef.current = restoreFocus;
    setOpen(false);
  }, []);

  useEffect(() => {
    if (disabled && open) {
      closeMenu(false);
    }
  }, [disabled, open, closeMenu]);

  useEffect(() => {
    return registerMenuCloser(() => {
      if (!open) return false;
      closeMenu(false);
      return true;
    });
  }, [open, closeMenu]);

  useLayoutEffect(() => {
    if (!open || !triggerRef.current || !menuRef.current) return;
    const trigger = triggerRef.current;
    const menu = menuRef.current;
    positionPopover(trigger, menu);
    const activeOpt =
      menu.querySelector<HTMLButtonElement>('.md-menu-option[aria-selected="true"]') ||
      menu.querySelector<HTMLButtonElement>(".md-menu-option");
    if (activeOpt) {
      activeOpt.focus({ preventScroll: true });
    }
  }, [open, options.length]);

  useEffect(() => {
    if (!open) return;
    closedByStackRef.current = false;
    const trigger = triggerRef.current;

    pushOverlay(
      overlayId,
      (opts) => {
        if (opts?.fromOverlayStack) {
          closedByStackRef.current = true;
          restoreFocusOnCloseRef.current = true;
          setOpen(false);
        }
      },
      trigger
    );

    const onPointerDown = (e: PointerEvent) => {
      const target = e.target;
      if (
        typeof Node !== "undefined" &&
        target instanceof Node &&
        ((menuRef.current && menuRef.current.contains(target)) ||
          (triggerRef.current && triggerRef.current.contains(target)))
      ) {
        return;
      }
      closeMenu(false);
    };

    const onScroll = (e: Event) => {
      if (typeof Element !== "undefined" && e.target instanceof Element && e.target.closest(".md-menu-popover")) {
        return;
      }
      closeMenu(false);
    };

    const onResize = () => {
      if (triggerRef.current && menuRef.current) {
        positionPopover(triggerRef.current, menuRef.current);
      }
    };

    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("scroll", onScroll, { capture: true, passive: true });
    window.addEventListener("resize", onResize, { passive: true });

    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onResize);

      const wasStack = closedByStackRef.current;
      const shouldRestore = restoreFocusOnCloseRef.current;
      closedByStackRef.current = false;
      restoreFocusOnCloseRef.current = false;
      if (!wasStack) {
        dismissOverlay(overlayId, shouldRestore);
      }
    };
  }, [open, overlayId, closeMenu]);

  const handleOpen = () => {
    if (disabled) return;
    closeAllMd3Menus(false);
    setOpen(true);
  };

  const handleTriggerKeyDown = (e: JSX.TargetedKeyboardEvent<HTMLButtonElement>) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "Enter" || e.key === " ") {
      if (!open) {
        e.preventDefault();
        handleOpen();
      }
    } else if (e.key === "Escape" && open) {
      e.preventDefault();
      e.stopPropagation();
      closeMenu(true);
    }
  };

  const handleMenuKeyDown = (e: JSX.TargetedKeyboardEvent<HTMLDivElement>) => {
    if (!menuRef.current) return;
    const opts = Array.from(menuRef.current.querySelectorAll<HTMLButtonElement>(".md-menu-option"));
    if (!opts.length) return;
    const idx = opts.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      closeMenu(true);
    } else if (e.key === "Tab") {
      closeMenu(false);
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      opts[(idx + 1) % opts.length].focus();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      opts[idx <= 0 ? opts.length - 1 : idx - 1].focus();
    } else if (e.key === "Home") {
      e.preventDefault();
      opts[0].focus();
    } else if (e.key === "End") {
      e.preventDefault();
      opts[opts.length - 1].focus();
    }
  };

  return (
    <div class={size === "sm" ? "md-select-wrap md-select-wrap-sm" : "md-select-wrap"}>
      <button
        ref={triggerRef}
        type="button"
        class="md-select-trigger"
        id={triggerId}
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open ? "true" : "false"}
        aria-labelledby={labelId ? `${labelId} ${triggerId}` : undefined}
        aria-label={!labelId ? ariaLabel : undefined}
        onClick={(e) => {
          e.stopPropagation();
          if (open) {
            closeMenu(false);
          } else {
            handleOpen();
          }
        }}
        onKeyDown={handleTriggerKeyDown}
      >
        <span class="md-select-value">
          <span>{selectedLabel.main || "--"}</span>
          {selectedLabel.sub ? <span class="md-select-value-sub">({selectedLabel.sub})</span> : null}
        </span>
        <svg
          class="md-select-chevron"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <polyline points="6 9 12 15 18 9" />
        </svg>
      </button>

      {open ? (
        <BodyPortal>
          <div
            ref={menuRef}
            class="md-menu-popover md-select-popover"
            role="listbox"
            tabIndex={-1}
            data-owner-sheet={ownerSheet}
            onKeyDown={handleMenuKeyDown}
          >
            {options.map((opt) => {
              const { main, sub } = splitOptionLabel(opt.label);
              const isSelected = opt.value === value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  class="md-menu-option"
                  role="option"
                  data-value={opt.value}
                  aria-selected={isSelected ? "true" : "false"}
                  onClick={() => {
                    closeMenu(true);
                    if (opt.value !== value) {
                      onChange(opt.value);
                    }
                  }}
                >
                  <svg
                    class="md-menu-check"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="2.4"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    aria-hidden="true"
                  >
                    <polyline points="20 6 9 17 4 12" />
                  </svg>
                  <span class="md-menu-item-body">
                    <span class="md-menu-item-main">{main || opt.value}</span>
                    {sub ? <span class="md-menu-item-sub">{sub}</span> : null}
                  </span>
                </button>
              );
            })}
          </div>
        </BodyPortal>
      ) : null}
    </div>
  );
}
