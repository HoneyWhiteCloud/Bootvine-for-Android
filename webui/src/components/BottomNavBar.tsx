import type { JSX } from "preact";
import { useRef } from "preact/hooks";
import { langSignal, t } from "../core/i18n";
import type { TabId } from "../core/types";
import { activeTabSignal, setActiveTab, triggerTabReselect } from "../state/appStore";

interface NavItemDef {
  id: string;
  target: TabId;
  labelKey: string;
  renderOutline: () => JSX.Element;
  renderFilled: () => JSX.Element;
}

const NAV_ITEMS: NavItemDef[] = [
  {
    id: "nav-report",
    target: "panel-report",
    labelKey: "nav_report",
    renderOutline: () => (
      <svg
        class="md-nav-icon icon-outline"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="1.9"
        stroke-linecap="round"
        stroke-linejoin="round"
      >
        <path d="M3 3v18h18" />
        <path d="M7 15v-4" />
        <path d="M12 15V7" />
        <path d="M17 15v-6" />
      </svg>
    ),
    renderFilled: () => (
      <svg class="md-nav-icon icon-filled" viewBox="0 0 24 24" fill="currentColor">
        <path d="M4 3a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h17a1 1 0 1 0 0-2H5V4a1 1 0 0 0-1-1zm3 8a1 1 0 0 1 1 1v4a1 1 0 1 1-2 0v-4a1 1 0 0 1 1-1zm5-4a1 1 0 0 1 1 1v8a1 1 0 1 1-2 0V8a1 1 0 0 1 1-1zm5 2a1 1 0 0 1 1 1v6a1 1 0 1 1-2 0v-6a1 1 0 0 1 1-1z" />
      </svg>
    ),
  },
  {
    id: "nav-compat",
    target: "panel-compat",
    labelKey: "nav_compat",
    renderOutline: () => (
      <svg
        class="md-nav-icon icon-outline"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="1.9"
        stroke-linecap="round"
        stroke-linejoin="round"
      >
        <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
        <path d="m9 12 2 2 4-4" />
      </svg>
    ),
    renderFilled: () => (
      <svg class="md-nav-icon icon-filled" viewBox="0 0 24 24" fill="currentColor">
        <path d="M12 2 4 5v7c0 6 8 10 8 10s8-4 8-10V5l-8-3zm-1.4 13.4-3-3 1.4-1.4 1.6 1.6 4-4 1.4 1.4-5.4 5.4z" />
      </svg>
    ),
  },
  {
    id: "nav-display",
    target: "panel-display",
    labelKey: "nav_display",
    renderOutline: () => (
      <svg
        class="md-nav-icon icon-outline"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="1.9"
        stroke-linecap="round"
        stroke-linejoin="round"
      >
        <rect x="3" y="4" width="18" height="16" rx="3" />
        <path d="M7 9h10M7 13h6" />
      </svg>
    ),
    renderFilled: () => (
      <svg class="md-nav-icon icon-filled" viewBox="0 0 24 24" fill="currentColor">
        <path d="M19 4H5a3 3 0 0 0-3 3v10a3 3 0 0 0 3 3h14a3 3 0 0 0 3-3V7a3 3 0 0 0-3-3zm-2 6H7V8h10v2zm-4 4H7v-2h6v2z" />
      </svg>
    ),
  },
  {
    id: "nav-runtime",
    target: "panel-runtime",
    labelKey: "nav_runtime",
    renderOutline: () => (
      <svg
        class="md-nav-icon icon-outline"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="1.9"
        stroke-linecap="round"
        stroke-linejoin="round"
      >
        <line x1="4" y1="21" x2="4" y2="14" />
        <line x1="4" y1="10" x2="4" y2="3" />
        <line x1="12" y1="21" x2="12" y2="12" />
        <line x1="12" y1="8" x2="12" y2="3" />
        <line x1="20" y1="21" x2="20" y2="16" />
        <line x1="20" y1="12" x2="20" y2="3" />
        <line x1="1" y1="14" x2="7" y2="14" />
        <line x1="9" y1="8" x2="15" y2="8" />
        <line x1="17" y1="16" x2="23" y2="16" />
      </svg>
    ),
    renderFilled: () => (
      <svg class="md-nav-icon icon-filled" viewBox="0 0 24 24" fill="currentColor">
        <path d="M3 13h2v8H3v-8zm0-10h2v6H3V3zm8 8h2v10h-2V11zm0-8h2v4h-2V3zm8 12h2v6h-2v-6zm0-12h2v8h-2V3zM1 13h6v2H1v-2zm8-6h6v2H9V7zm8 8h6v2h-6v-2z" />
      </svg>
    ),
  },
  {
    id: "nav-logs",
    target: "panel-logs",
    labelKey: "nav_logs",
    renderOutline: () => (
      <svg
        class="md-nav-icon icon-outline"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="1.9"
        stroke-linecap="round"
        stroke-linejoin="round"
      >
        <polyline points="4 17 10 11 4 5" />
        <line x1="12" y1="19" x2="20" y2="19" />
      </svg>
    ),
    renderFilled: () => (
      <svg class="md-nav-icon icon-filled" viewBox="0 0 24 24" fill="currentColor">
        <path d="M3 4a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V4zm3.3 3.7 3.6 3.3-3.6 3.3 1.4 1.4 5.1-4.7-5.1-4.7-1.4 1.4zM12 16h6v-2h-6v2z" />
      </svg>
    ),
  },
];

export function BottomNavBar() {
  void langSignal.value;
  const activeTab = activeTabSignal.value;
  const pointerSeqRef = useRef<number>(0);
  const pendingClickSeqRef = useRef<Record<string, number>>({});

  const activateOrReselect = (target: TabId) => {
    if (activeTabSignal.peek() === target) {
      triggerTabReselect(target);
    } else {
      setActiveTab(target);
    }
  };

  return (
    <nav class="md-nav-bar" aria-label="Primary">
      {NAV_ITEMS.map((item) => {
        const isActive = activeTab === item.target;
        return (
          <button
            key={item.id}
            type="button"
            class={isActive ? "md-nav-item active" : "md-nav-item"}
            id={item.id}
            data-target={item.target}
            aria-current={isActive ? "page" : undefined}
            onPointerDown={(e) => {
              if (e.button !== 0 || !e.isPrimary) return;
              if (e.pointerType === "mouse" || e.pointerType === "pen") {
                pointerSeqRef.current += 1;
                const seq = pointerSeqRef.current;
                pendingClickSeqRef.current[item.id] = seq;
                const clearSeq = () => {
                  window.removeEventListener("pointerup", clearSeq);
                  window.removeEventListener("pointercancel", clearSeq);
                  setTimeout(() => {
                    if (pendingClickSeqRef.current[item.id] === seq) {
                      pendingClickSeqRef.current[item.id] = 0;
                    }
                  }, 0);
                };
                window.addEventListener("pointerup", clearSeq, { passive: true });
                window.addEventListener("pointercancel", clearSeq, { passive: true });
                activateOrReselect(item.target);
              }
            }}
            onClick={(e) => {
              if (pendingClickSeqRef.current[item.id] && e.detail !== 0) {
                pendingClickSeqRef.current[item.id] = 0;
                return;
              }
              activateOrReselect(item.target);
            }}
          >
            <span class="md-nav-pill">
              {item.renderOutline()}
              {item.renderFilled()}
            </span>
            <span class="md-nav-label">{t(item.labelKey)}</span>
          </button>
        );
      })}
    </nav>
  );
}
