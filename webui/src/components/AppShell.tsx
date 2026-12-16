import { effect } from "@preact/signals";
import { Fragment } from "preact";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { applyCompatReportSideEffects } from "../core/compat-helpers";
import { langSignal } from "../core/i18n";
import { abortLivePreview } from "../core/live-preview";
import {
  applyMd3DynamicTheme,
  bindKeyboardAvoidance,
  bindMd3Ripples,
  bindOverlayHistoryListeners,
  closeAllMd3Menus,
  installSpringCssVariables,
  setupEdgeToEdgeInsets,
} from "../core/overlay-history";
import type { TabId } from "../core/types";
import {
  activeTabSignal,
  bootReportSignal,
  compatReportSignal,
  hostMonetTokensSignal,
  startupOverlayPhaseSignal,
  tabReselectSeqSignal,
  topBarScrolledSignal,
  uiPrefsSignal,
  wallpaperSeedHexSignal,
} from "../state/appStore";
import { syncSnapshotBoundsForReport } from "../state/simulatorStore";
import { CompatTab } from "../tabs/CompatTab";
import { DisplayTab } from "../tabs/DisplayTab";
import { LogsTab } from "../tabs/LogsTab";
import { NodeDetailModal } from "../tabs/NodeDetailModal";
import { ReportTab } from "../tabs/ReportTab";
import { RuntimeTab } from "../tabs/RuntimeTab";
import { SavePathModal } from "../tabs/SavePathModal";
import { BottomNavBar } from "./BottomNavBar";
import { FloatingSaveBar } from "./FloatingSaveBar";
import { LivePreviewShield } from "./LivePreviewShield";
import { MiniPreviewDock } from "./MiniPreviewDock";
import { SnackbarToast } from "./SnackbarToast";
import { StartupOverlay } from "./StartupOverlay";
import { TopAppBar } from "./TopAppBar";
import { TopBannerStack } from "./TopBannerStack";

const TAB_ORDER: readonly TabId[] = [
  "panel-report",
  "panel-compat",
  "panel-display",
  "panel-runtime",
  "panel-logs",
];

export function selectNextDeferredTab(
  mounted: ReadonlySet<TabId>,
  order: readonly TabId[] = TAB_ORDER
): TabId | null {
  for (const tab of order) {
    if (!mounted.has(tab)) return tab;
  }
  return null;
}

function readTransformState(panel: HTMLElement): { x: number; y: number; scale: number } {
  const raw = getComputedStyle(panel).transform;
  if (!raw || raw === "none") return { x: 0, y: 0, scale: 1 };
  try {
    const mat = new DOMMatrixReadOnly(raw);
    return {
      x: mat.m41 || 0,
      y: mat.m42 || 0,
      scale: mat.m11 > 0 ? mat.m11 : 1,
    };
  } catch {
    const match = raw.match(/matrix(?:3d)?\(([^)]+)\)/);
    if (!match) return { x: 0, y: 0, scale: 1 };
    const values = match[1].split(",").map(Number);
    if (raw.startsWith("matrix3d(")) {
      return {
        x: values[12] || 0,
        y: values[13] || 0,
        scale: values[0] > 0 ? values[0] : 1,
      };
    }
    return {
      x: values[4] || 0,
      y: values[5] || 0,
      scale: values[0] > 0 ? values[0] : 1,
    };
  }
}

function readOpacity(panel: HTMLElement): number {
  const val = Number.parseFloat(getComputedStyle(panel).opacity);
  return Number.isFinite(val) ? val : 1;
}

function getInnerScrollPanes(panel: HTMLElement | null): HTMLElement[] {
  return panel ? Array.from(panel.querySelectorAll<HTMLElement>(".md-sticky-pane, .md-col-stack")) : [];
}

interface ActiveTransition {
  id: number;
  outgoing: HTMLElement | null;
  outgoingIndex: number;
  incoming: HTMLElement;
  anims: Animation[];
}

export function AppShell() {
  const mainRef = useRef<HTMLElement | null>(null);
  const panelRefs = useRef<Array<HTMLElement | null>>([null, null, null, null, null]);
  const [mountedTabs, setMountedTabs] = useState<Set<TabId>>(
    () => new Set<TabId>([activeTabSignal.peek()])
  );

  const markTabMounted = useCallback((tab: TabId) => {
    setMountedTabs((prev) => {
      if (prev.has(tab)) return prev;
      const next = new Set(prev);
      next.add(tab);
      return next;
    });
  }, []);

  useEffect(() => {
    let cancelled = false;
    let idleKind: "idle" | "timeout" | null = null;
    let idleHandle = 0;

    const clearScheduled = () => {
      if (
        idleKind === "idle" &&
        typeof window !== "undefined" &&
        typeof window.cancelIdleCallback === "function"
      ) {
        window.cancelIdleCallback(idleHandle);
      } else if (idleKind === "timeout") {
        clearTimeout(idleHandle);
      }
      idleKind = null;
      idleHandle = 0;
    };

    const disposeOverlay = effect(() => {
      const hidden = startupOverlayPhaseSignal.value === "hidden";
      clearScheduled();
      if (!hidden || cancelled) return;

      const nextTab = selectNextDeferredTab(mountedTabs);
      if (!nextTab) return;

      const mountOne = () => {
        idleKind = null;
        idleHandle = 0;
        if (!cancelled) {
          markTabMounted(nextTab);
        }
      };

      if (typeof window !== "undefined" && typeof window.requestIdleCallback === "function") {
        idleKind = "idle";
        idleHandle = window.requestIdleCallback(mountOne, { timeout: 1000 });
      } else {
        idleKind = "timeout";
        idleHandle = Number(setTimeout(mountOne, 50));
      }
    });

    return () => {
      cancelled = true;
      disposeOverlay();
      clearScheduled();
    };
  }, [mountedTabs, markTabMounted]);

  useLayoutEffect(() => {
    const panels = panelRefs.current;
    const initialIdx = Math.max(0, TAB_ORDER.indexOf(activeTabSignal.peek()));
    panels.forEach((p, idx) => {
      if (p) {
        p.classList.toggle("active", idx === initialIdx);
      }
    });
  }, []);

  useEffect(() => {
    const { spatialSpringEasing } = installSpringCssVariables();
    const unbindRipples = bindMd3Ripples();
    const unbindKeyboard = bindKeyboardAvoidance();
    const unbindHistory = bindOverlayHistoryListeners(() => {
      void abortLivePreview();
    });
    setupEdgeToEdgeInsets();

    const reducedMotionMq =
      typeof window !== "undefined" && typeof window.matchMedia === "function"
        ? window.matchMedia("(prefers-reduced-motion: reduce)")
        : null;
    const colorSchemeMq =
      typeof window !== "undefined" && typeof window.matchMedia === "function"
        ? window.matchMedia("(prefers-color-scheme: dark)")
        : null;

    const onColorSchemeChange = () => {
      if (uiPrefsSignal.peek().colorMode === "auto") {
        applyMd3DynamicTheme();
      }
    };
    if (colorSchemeMq && typeof colorSchemeMq.addEventListener === "function") {
      colorSchemeMq.addEventListener("change", onColorSchemeChange);
    }

    const disposeLang = effect(() => {
      const lang = langSignal.value;
      if (typeof document !== "undefined" && document.documentElement) {
        document.documentElement.lang = lang;
      }
    });

    const disposeTheme = effect(() => {
      void uiPrefsSignal.value.colorMode;
      void uiPrefsSignal.value.seedSource;
      void hostMonetTokensSignal.value;
      void wallpaperSeedHexSignal.value;
      applyMd3DynamicTheme();
    });

    const disposeCompat = effect(() => {
      applyCompatReportSideEffects(compatReportSignal.value);
    });

    const disposeBootSnap = effect(() => {
      syncSnapshotBoundsForReport(bootReportSignal.value);
    });

    const mainEl = mainRef.current;
    const panels = panelRefs.current;
    let cachedWindowWidth = typeof window !== "undefined" ? window.innerWidth || 390 : 390;
    let cachedViewportWidth = mainEl ? mainEl.clientWidth : cachedWindowWidth;
    let cachedViewportHeight =
      mainEl ? mainEl.clientHeight : typeof window !== "undefined" ? window.innerHeight || 780 : 780;

    const onResize = () => {
      cachedWindowWidth = window.innerWidth || 390;
      cachedViewportWidth = mainEl ? mainEl.clientWidth : cachedWindowWidth;
      cachedViewportHeight = mainEl ? mainEl.clientHeight : window.innerHeight || 780;
    };
    window.addEventListener("resize", onResize, { passive: true });

    let activeIndex = Math.max(0, TAB_ORDER.indexOf(activeTabSignal.peek()));
    let latestTxId = 0;
    let currentTransition: ActiveTransition | null = null;

    const syncTopBarScrolled = () => {
      const activePanel = panels[activeIndex];
      if (!activePanel) return;
      const isScrolled =
        activePanel.scrollTop > 6 ||
        getInnerScrollPanes(activePanel).some((pane) => pane.scrollTop > 6);
      topBarScrolledSignal.value = isScrolled;
    };

    const onAnyScroll = (e: Event) => {
      const activePanel = panels[activeIndex];
      if (!activePanel) return;
      const target = e.target;
      if (
        target === activePanel ||
        (typeof Element !== "undefined" &&
          target instanceof Element &&
          activePanel.contains(target) &&
          target.matches(".md-sticky-pane, .md-col-stack"))
      ) {
        syncTopBarScrolled();
      }
    };
    if (mainEl) {
      mainEl.addEventListener("scroll", onAnyScroll, { capture: true, passive: true });
    }
    syncTopBarScrolled();

    const activateTab = (index: number) => {
      const reducedMotion = Boolean(reducedMotionMq && reducedMotionMq.matches);
      if (index === activeIndex) return;

      const prevPanel = panels[activeIndex];
      const nextPanel = panels[index];
      if (!prevPanel || !nextPanel) return;

      closeAllMd3Menus(false);

      const canAnimate = typeof nextPanel.animate === "function";

      let visualOutgoing: HTMLElement | null = prevPanel;
      let outgoingIndex = activeIndex;
      let outgoingStartX = 0;
      let outgoingStartY = 0;
      let outgoingStartScale = 1;
      let outgoingStartOpacity = 1;
      let incomingStartX: number | null = null;
      let incomingStartY: number | null = null;
      let incomingStartScale: number | null = null;
      let incomingStartOpacity = 0;

      if (canAnimate && currentTransition) {
        const prevLiveOpacity = readOpacity(prevPanel);
        const prevLiveTf = readTransformState(prevPanel);
        const oldOut = currentTransition.outgoing;
        const oldOutOpacity = oldOut ? readOpacity(oldOut) : 0;
        const oldOutTf = oldOut ? readTransformState(oldOut) : { x: 0, y: 0, scale: 1 };

        if (nextPanel === oldOut && prevLiveOpacity < 0.06 && oldOutOpacity > 0.08) {
          visualOutgoing = null;
          incomingStartX = oldOutTf.x;
          incomingStartY = oldOutTf.y;
          incomingStartScale = oldOutTf.scale;
          incomingStartOpacity = oldOutOpacity;
        } else if (prevLiveOpacity < 0.08 && oldOut && oldOutOpacity > prevLiveOpacity) {
          visualOutgoing = oldOut;
          outgoingIndex = currentTransition.outgoingIndex;
          outgoingStartX = oldOutTf.x;
          outgoingStartY = oldOutTf.y;
          outgoingStartScale = oldOutTf.scale;
          outgoingStartOpacity = oldOutOpacity;
        } else {
          visualOutgoing = prevPanel;
          outgoingIndex = activeIndex;
          outgoingStartX = prevLiveTf.x;
          outgoingStartY = prevLiveTf.y;
          outgoingStartScale = prevLiveTf.scale;
          outgoingStartOpacity = prevLiveOpacity;
          if (nextPanel === oldOut && oldOutOpacity > 0.08) {
            incomingStartX = oldOutTf.x;
            incomingStartY = oldOutTf.y;
            incomingStartScale = oldOutTf.scale;
            incomingStartOpacity = oldOutOpacity;
          }
        }
      }

      const direction = index > outgoingIndex ? 1 : -1;
      const stepSpan = Math.max(1, Math.abs(index - outgoingIndex));

      if (
        visualOutgoing &&
        document.activeElement &&
        visualOutgoing.contains(document.activeElement) &&
        document.activeElement instanceof HTMLElement &&
        typeof document.activeElement.blur === "function"
      ) {
        document.activeElement.blur();
      }

      latestTxId += 1;
      const txId = latestTxId;

      if (currentTransition) {
        currentTransition.anims.forEach((anim) => anim.cancel());
        currentTransition = null;
      }

      panels.forEach((panel, idx) => {
        if (!panel) return;
        const isTarget = idx === index;
        const isOutgoing = canAnimate && panel === visualOutgoing && !isTarget;
        panel.classList.toggle("active", isTarget);
        panel.classList.toggle("leaving", isOutgoing);
        panel.classList.toggle("animating", canAnimate && isTarget);
      });

      activeIndex = index;
      syncTopBarScrolled();

      if (!canAnimate) return;

      const anims: Animation[] = [];
      let exitDone = !visualOutgoing;
      let enterDone = false;
      const maybeClearTransition = () => {
        if (exitDone && enterDone && currentTransition && currentTransition.id === txId) {
          currentTransition = null;
        }
      };

      if (reducedMotion) {
        const reducedOpts: KeyframeAnimationOptions = {
          duration: 150,
          easing: "cubic-bezier(0, 0, 0.2, 1)",
        };

        if (visualOutgoing) {
          const outEl = visualOutgoing;
          const exitOpacity = outEl.animate(
            [{ opacity: outgoingStartOpacity }, { opacity: 0 }],
            { ...reducedOpts, fill: "forwards" }
          );
          anims.push(exitOpacity);
          exitOpacity.onfinish = () => {
            if (txId !== latestTxId) return;
            outEl.classList.remove("leaving", "animating");
            exitOpacity.cancel();
            if (currentTransition && currentTransition.id === txId) {
              currentTransition.outgoing = null;
            }
            exitDone = true;
            maybeClearTransition();
          };
        }

        const enterOpacity = nextPanel.animate(
          [{ opacity: incomingStartOpacity }, { opacity: 1 }],
          reducedOpts
        );
        anims.push(enterOpacity);
        enterOpacity.onfinish = () => {
          if (txId !== latestTxId) return;
          nextPanel.classList.remove("animating");
          enterDone = true;
          maybeClearTransition();
        };
      } else {
        const isRailAxisY = cachedWindowWidth >= 768;
        const spatialDuration = 380;
        const baseScale = isRailAxisY ? 0.988 : 0.985;

        let slideDist = 0;
        let exitEndX = 0;
        let exitEndY = 0;
        if (isRailAxisY) {
          slideDist = Math.round(
            Math.min(88, Math.max(54, cachedViewportHeight * 0.09)) + (stepSpan - 1) * 10
          );
          const exitDistY = Math.round(slideDist * 0.76);
          exitEndY =
            direction > 0
              ? Math.min(-exitDistY, outgoingStartY - 18)
              : Math.max(exitDistY, outgoingStartY + 18);
        } else {
          const contentWidth = Math.min(692, Math.max(280, cachedViewportWidth - 28));
          slideDist = Math.round(
            Math.min(136, Math.max(84, contentWidth * 0.19)) + (stepSpan - 1) * 14
          );
          const exitDistX = Math.round(slideDist * 0.76);
          exitEndX =
            direction > 0
              ? Math.min(-exitDistX, outgoingStartX - 24)
              : Math.max(exitDistX, outgoingStartX + 24);
        }

        if (visualOutgoing) {
          const outEl = visualOutgoing;
          const exitFadeMs = Math.max(75, Math.round(140 * Math.min(1, outgoingStartOpacity)));

          const exitTransform = outEl.animate(
            [
              {
                transform: `translate3d(${outgoingStartX}px, ${outgoingStartY}px, 0) scale(${outgoingStartScale})`,
              },
              { transform: `translate3d(${exitEndX}px, ${exitEndY}px, 0) scale(${baseScale})` },
            ],
            {
              duration: spatialDuration,
              easing: spatialSpringEasing,
              fill: "forwards",
            }
          );
          const exitOpacity = outEl.animate(
            [{ opacity: outgoingStartOpacity }, { opacity: 0 }],
            {
              duration: exitFadeMs,
              easing: "cubic-bezier(0.3, 0, 0.8, 0.25)",
              fill: "forwards",
            }
          );
          anims.push(exitTransform, exitOpacity);
          exitOpacity.onfinish = () => {
            if (txId !== latestTxId) return;
            outEl.classList.remove("leaving", "animating");
            exitTransform.cancel();
            exitOpacity.cancel();
            if (currentTransition && currentTransition.id === txId) {
              currentTransition.outgoing = null;
            }
            exitDone = true;
            maybeClearTransition();
          };
        }

        const enterFadeMs = visualOutgoing ? 255 : 185;
        const enterStartX = incomingStartX ?? (isRailAxisY ? 0 : direction * slideDist);
        const enterStartY = incomingStartY ?? (isRailAxisY ? direction * slideDist : 0);
        const enterStartScale = incomingStartScale ?? baseScale;
        const handoffOpacity = incomingStartOpacity + (1 - incomingStartOpacity) * 0.18;
        const directFade = !visualOutgoing || incomingStartOpacity > 0.12;
        const enterOpacityFrames: Keyframe[] = directFade
          ? [{ opacity: incomingStartOpacity }, { opacity: 1 }]
          : [
              {
                opacity: incomingStartOpacity,
                offset: 0,
                easing: "cubic-bezier(0.2, 0, 0.6, 1)",
              },
              {
                opacity: handoffOpacity,
                offset: 0.16,
                easing: "cubic-bezier(0, 0, 0.2, 1)",
              },
              { opacity: 1, offset: 1 },
            ];

        const enterTransform = nextPanel.animate(
          [
            {
              transform: `translate3d(${enterStartX}px, ${enterStartY}px, 0) scale(${enterStartScale})`,
            },
            { transform: "translate3d(0, 0, 0) scale(1)" },
          ],
          {
            duration: spatialDuration,
            easing: spatialSpringEasing,
          }
        );
        const enterOpacity = nextPanel.animate(enterOpacityFrames, {
          duration: enterFadeMs,
          easing: directFade ? "cubic-bezier(0, 0, 0.2, 1)" : "linear",
        });
        anims.push(enterTransform, enterOpacity);
        enterTransform.onfinish = () => {
          if (txId !== latestTxId) return;
          nextPanel.classList.remove("animating");
          enterDone = true;
          maybeClearTransition();
        };
      }

      currentTransition = {
        id: txId,
        outgoing: visualOutgoing,
        outgoingIndex,
        incoming: nextPanel,
        anims,
      };
    };

    const disposeTabSwitch = effect(() => {
      const nextTab = activeTabSignal.value;
      markTabMounted(nextTab);
      const idx = TAB_ORDER.indexOf(nextTab);
      if (idx >= 0 && idx !== activeIndex) {
        activateTab(idx);
      }
    });

    const disposeTabReselect = effect(() => {
      const reselect = tabReselectSeqSignal.value;
      if (reselect.seq <= 0) return;
      const idx = TAB_ORDER.indexOf(reselect.tab);
      if (idx !== activeIndex) return;
      const activePanel = panels[activeIndex];
      if (!activePanel) return;
      const reducedMotion = Boolean(reducedMotionMq && reducedMotionMq.matches);
      const scrollOpts: ScrollToOptions = {
        top: 0,
        behavior: reducedMotion ? "auto" : "smooth",
      };
      activePanel.scrollTo(scrollOpts);
      getInnerScrollPanes(activePanel).forEach((pane) => {
        if (pane.scrollTop > 0) pane.scrollTo(scrollOpts);
      });
    });

    return () => {
      disposeLang();
      disposeTheme();
      disposeCompat();
      disposeBootSnap();
      disposeTabSwitch();
      disposeTabReselect();
      if (colorSchemeMq && typeof colorSchemeMq.removeEventListener === "function") {
        colorSchemeMq.removeEventListener("change", onColorSchemeChange);
      }
      window.removeEventListener("resize", onResize);
      if (mainEl) {
        mainEl.removeEventListener("scroll", onAnyScroll, { capture: true });
      }
      if (currentTransition) {
        currentTransition.anims.forEach((anim) => anim.cancel());
        currentTransition = null;
      }
      unbindRipples();
      unbindKeyboard();
      unbindHistory();
    };
  }, [markTabMounted]);

  return (
    <Fragment>
      <StartupOverlay />
      <TopAppBar />

      <main class="md-main" ref={mainRef}>
        <TopBannerStack />
        <MiniPreviewDock />

        <section
          class="tab-view"
          id="panel-report"
          aria-labelledby="nav-report"
          ref={(el) => {
            panelRefs.current[0] = el;
          }}
        >
          {mountedTabs.has("panel-report") ? <ReportTab /> : null}
        </section>

        <section
          class="tab-view"
          id="panel-compat"
          aria-labelledby="nav-compat"
          ref={(el) => {
            panelRefs.current[1] = el;
          }}
        >
          {mountedTabs.has("panel-compat") ? <CompatTab /> : null}
        </section>

        <section
          class="tab-view"
          id="panel-display"
          aria-labelledby="nav-display"
          ref={(el) => {
            panelRefs.current[2] = el;
          }}
        >
          {mountedTabs.has("panel-display") ? <DisplayTab /> : null}
        </section>

        <section
          class="tab-view"
          id="panel-runtime"
          aria-labelledby="nav-runtime"
          ref={(el) => {
            panelRefs.current[3] = el;
          }}
        >
          {mountedTabs.has("panel-runtime") ? <RuntimeTab /> : null}
        </section>

        <section
          class="tab-view"
          id="panel-logs"
          aria-labelledby="nav-logs"
          ref={(el) => {
            panelRefs.current[4] = el;
          }}
        >
          {mountedTabs.has("panel-logs") ? <LogsTab /> : null}
        </section>
      </main>

      <FloatingSaveBar />
      <SavePathModal />
      <NodeDetailModal />
      <LivePreviewShield />
      <SnackbarToast />
      <BottomNavBar />
    </Fragment>
  );
}
