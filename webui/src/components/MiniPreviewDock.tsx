import { effect } from "@preact/signals";
import { useEffect, useRef, useState } from "preact/hooks";
import { langSignal, t } from "../core/i18n";
import { resolveTuiPalette } from "../core/theme";
import { renderMiniSimulatorFrame } from "../engine/tui-canvas-renderer";
import {
  parseDisplayResolution,
  resolveOrientedSize,
  resolveSelectedResolution,
} from "../engine/tui-layout";
import { buildSimulatedScene, buildSnapshotScene } from "../engine/tui-scene";
import {
  activeTabSignal,
  bootReportSignal,
  compatReportSignal,
  hostMonetTokensSignal,
  isNativeBridgeSignal,
  uiPrefsSignal,
  updateUiPrefs,
  wallpaperSeedHexSignal,
} from "../state/appStore";
import { draftConfigSignal } from "../state/configStore";
import {
  resolveThemeBadgeText,
  simActiveFontStackSignal,
  simCanvasOpacitySignal,
  simLayoutSummarySignal,
  simMarginHighlightUntilSignal,
  simMiniDockVisibleSignal,
  simMiniShortForceExpandSignal,
  simNerdFontLoadedSignal,
  simSceneModeSignal,
  simScrubMsSignal,
  simSessionResSignal,
  simWallpaperEnabledSignal,
  simWallpaperUrlSignal,
} from "../state/simulatorStore";

const SHORT_MINI_VIEWPORT_MAX_H = 500;

function isShortMiniViewport(): boolean {
  if (typeof window === "undefined") return false;
  return (window.innerHeight || 0) > 0 && window.innerHeight <= SHORT_MINI_VIEWPORT_MAX_H;
}

export function MiniPreviewDock() {
  void langSignal.value;

  const dockRef = useRef<HTMLDivElement | null>(null);
  const bezelRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const [dockVisible, setDockVisible] = useState(false);
  const [shortViewport, setShortViewport] = useState(() => isShortMiniViewport());
  const dockVisibleRef = useRef(false);
  const lastViewportWasShortRef = useRef(isShortMiniViewport());

  const prefs = uiPrefsSignal.value;
  const forceExpand = simMiniShortForceExpandSignal.value;
  const miniCollapsed = prefs.miniPreviewCollapsed || (shortViewport && !forceExpand);

  const layoutSummary = simLayoutSummarySignal.value;
  const draft = draftConfigSignal.value;
  const report = compatReportSignal.value;
  const meta = report?.meta || {};
  const isNative = isNativeBridgeSignal.value;
  const selectedRes = resolveSelectedResolution(meta, {
    isNativeBridge: isNative,
    simSessionRes: simSessionResSignal.value,
    simDemoRes: prefs.simDemoRes,
  });
  const { width: rawW, height: rawH } = parseDisplayResolution(selectedRes);
  const oriented = resolveOrientedSize(rawW, rawH, draft.orientation);

  const wallpaperUrl = simWallpaperUrlSignal.value;
  const wallpaperEnabled = simWallpaperEnabledSignal.value;
  const showWallpaper = Boolean(wallpaperUrl && wallpaperEnabled);
  const canvasOpacity = simCanvasOpacitySignal.value;

  const specText = layoutSummary
    ? t("sim_mini_spec_tpl", {
        w: layoutSummary.width,
        h: layoutSummary.height,
        cols: layoutSummary.cols,
        rows: layoutSummary.rows,
      })
    : `${oriented.width}×${oriented.height} · ${draft.columns}×42`;

  const themeBadge =
    resolveThemeBadgeText(layoutSummary) ||
    resolveTuiPalette(draft.theme || "tokyo-night", {
      configMonetSeed: draft.monet_seed,
      reportMonetSeed: meta.monet_seed,
      isNativeBridge: isNative,
      hostMonetTokens: hostMonetTokensSignal.value,
      wallpaperSeedHex: wallpaperSeedHexSignal.value,
    }).palette.name;

  useEffect(() => {
    let drawRafId = 0;
    const scheduleMiniDraw = () => {
      if (drawRafId) return;
      drawRafId = requestAnimationFrame(() => {
        drawRafId = 0;
        const canvas = canvasRef.current;
        const bezel = bezelRef.current;
        const dock = dockRef.current;
        if (!canvas || !bezel || !dockVisibleRef.current) return;

        const curCfg = draftConfigSignal.peek();
        const curReport = compatReportSignal.peek();
        const curMeta = curReport?.meta || {};
        const curPrefs = uiPrefsSignal.peek();
        const isShort = isShortMiniViewport();
        const collapsed =
          curPrefs.miniPreviewCollapsed || (isShort && !simMiniShortForceExpandSignal.peek());
        if (collapsed) return;

        const curNative = isNativeBridgeSignal.peek();
        const resStr = resolveSelectedResolution(curMeta, {
          isNativeBridge: curNative,
          simSessionRes: simSessionResSignal.peek(),
          simDemoRes: curPrefs.simDemoRes,
        });
        const { width, height } = parseDisplayResolution(resStr);
        const curOriented = resolveOrientedSize(width, height, curCfg.orientation);

        const resolved = resolveTuiPalette(curCfg.theme || "tokyo-night", {
          configMonetSeed: curCfg.monet_seed,
          reportMonetSeed: curMeta.monet_seed,
          isNativeBridge: curNative,
          hostMonetTokens: hostMonetTokensSignal.peek(),
          wallpaperSeedHex: wallpaperSeedHexSignal.peek(),
        });
        const pal = {
          ...resolved.palette,
          accent: resolved.palette.accent || resolved.palette.teal || resolved.palette.primary,
          segText: resolved.palette.segText || "#1a1b26",
        };

        const bootRep = bootReportSignal.peek();
        const nerdFontLoaded = simNerdFontLoadedSignal.peek();
        const canSnap =
          simSceneModeSignal.peek() === "snapshot" &&
          Boolean(bootRep && Array.isArray(bootRep.nodes) && bootRep.nodes.length > 0);
        const scene =
          canSnap && bootRep
            ? buildSnapshotScene(
                curCfg,
                bootRep,
                simScrubMsSignal.peek(),
                curMeta,
                curReport?.hardware_tier,
                nerdFontLoaded
              )
            : buildSimulatedScene(
                curCfg,
                curMeta,
                curReport?.hardware_tier,
                nerdFontLoaded,
                curReport?.checks
              );

        renderMiniSimulatorFrame(canvas, bezel, dock, {
          cfg: curCfg,
          pal,
          scene,
          oriented: curOriented,
          marginHighlightActive: simMarginHighlightUntilSignal.peek() > Date.now(),
          fontStack: simActiveFontStackSignal.peek(),
        });
      });
    };

    const evaluateVisibility = () => {
      if (typeof document === "undefined" || typeof window === "undefined") return;
      const panelDisplay = document.getElementById("panel-display");
      const dock = dockRef.current;
      if (!panelDisplay || !dock) return;

      const isNarrow = window.innerWidth < 840;
      const isShort = isShortMiniViewport();
      if (!isShort && lastViewportWasShortRef.current) {
        simMiniShortForceExpandSignal.value = false;
      }
      lastViewportWasShortRef.current = isShort;
      setShortViewport(isShort);

      if (!isNarrow && panelDisplay.scrollTop !== 0) {
        panelDisplay.scrollTop = 0;
      }

      const isDisplayActive =
        panelDisplay.classList.contains("active") && !panelDisplay.classList.contains("leaving");

      let scrolledPast = false;
      if (isNarrow && isDisplayActive) {
        const stageEl = document.getElementById("tuiSimStage");
        if (stageEl) {
          const stageRect = stageEl.getBoundingClientRect();
          const panelRect = panelDisplay.getBoundingClientRect();
          if (stageRect.height > 0) {
            scrolledPast = dockVisibleRef.current
              ? stageRect.bottom <= panelRect.top + 68
              : stageRect.bottom < panelRect.top + 38;
          } else {
            scrolledPast = dockVisibleRef.current
              ? panelDisplay.scrollTop > 220
              : panelDisplay.scrollTop > 260;
          }
        } else {
          scrolledPast = dockVisibleRef.current
            ? panelDisplay.scrollTop > 220
            : panelDisplay.scrollTop > 260;
        }
      }

      const shouldShow = isNarrow && isDisplayActive && scrolledPast;
      const entering = shouldShow && !dockVisibleRef.current;
      dockVisibleRef.current = shouldShow;
      simMiniDockVisibleSignal.value = shouldShow;
      setDockVisible(shouldShow);

      if ("inert" in dock) {
        (dock as HTMLElement & { inert: boolean }).inert = !shouldShow;
      }

      const curPrefs = uiPrefsSignal.peek();
      const collapsedNow =
        curPrefs.miniPreviewCollapsed || (isShort && !simMiniShortForceExpandSignal.peek());
      panelDisplay.classList.toggle("has-mini-dock", shouldShow && !collapsedNow);

      if (entering && !collapsedNow) {
        scheduleMiniDraw();
      }
    };

    const panelDisplay =
      typeof document !== "undefined" ? document.getElementById("panel-display") : null;
    let scrollRafId = 0;
    const onPanelScroll = () => {
      if (scrollRafId) return;
      scrollRafId = requestAnimationFrame(() => {
        scrollRafId = 0;
        evaluateVisibility();
      });
    };

    if (panelDisplay) {
      panelDisplay.addEventListener("scroll", onPanelScroll, { passive: true });
    }
    const onResize = () => {
      evaluateVisibility();
      if (dockVisibleRef.current) scheduleMiniDraw();
    };
    window.addEventListener("resize", onResize, { passive: true });

    let mo: MutationObserver | null = null;
    if (typeof MutationObserver !== "undefined" && panelDisplay) {
      mo = new MutationObserver(() => evaluateVisibility());
      mo.observe(panelDisplay, {
        attributes: true,
        attributeFilter: ["class"],
      });
    }

    const dispose = effect(() => {
      void activeTabSignal.value;
      void simMiniShortForceExpandSignal.value;
      void uiPrefsSignal.value.miniPreviewCollapsed;
      evaluateVisibility();
    });

    const disposeDraw = effect(() => {
      if (!simMiniDockVisibleSignal.value) return;
      void simMiniShortForceExpandSignal.value;
      void draftConfigSignal.value;
      void compatReportSignal.value;
      void bootReportSignal.value;
      void langSignal.value;
      void uiPrefsSignal.value;
      void simSessionResSignal.value;
      void simSceneModeSignal.value;
      void simScrubMsSignal.value;
      void simMarginHighlightUntilSignal.value;
      void simNerdFontLoadedSignal.value;
      void simActiveFontStackSignal.value;
      void wallpaperSeedHexSignal.value;
      void hostMonetTokensSignal.value;
      scheduleMiniDraw();
    });

    return () => {
      dispose();
      disposeDraw();
      if (panelDisplay) {
        panelDisplay.removeEventListener("scroll", onPanelScroll);
        panelDisplay.classList.remove("has-mini-dock");
      }
      window.removeEventListener("resize", onResize);
      if (mo) mo.disconnect();
      if (scrollRafId) cancelAnimationFrame(scrollRafId);
      if (drawRafId) cancelAnimationFrame(drawRafId);
    };
  }, []);

  const handleToggle = () => {
    if (isShortMiniViewport()) {
      const prefCollapsed = uiPrefsSignal.peek().miniPreviewCollapsed;
      const currentlyCollapsed = prefCollapsed || !simMiniShortForceExpandSignal.peek();
      if (currentlyCollapsed) {
        simMiniShortForceExpandSignal.value = true;
        if (prefCollapsed) {
          updateUiPrefs({ miniPreviewCollapsed: false });
        }
      } else {
        simMiniShortForceExpandSignal.value = false;
      }
    } else {
      updateUiPrefs({ miniPreviewCollapsed: !uiPrefsSignal.peek().miniPreviewCollapsed });
    }
  };

  const dockClass = [
    "sim-mini-dock",
    dockVisible ? "is-visible" : "",
    miniCollapsed ? "is-collapsed" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div
      ref={dockRef}
      class={dockClass}
      id="simMiniDock"
      aria-hidden={dockVisible ? "false" : "true"}
      aria-label="Live Canvas Mini Preview"
    >
      <span class="sim-mini-title">{t("sim_mini_title")}</span>
      <div class="sim-mini-stage" id="simMiniStage">
        <div ref={bezelRef} class="sim-mini-bezel" id="tuiMiniBezel">
          <div
            class={showWallpaper ? "tui-sim-backdrop has-wallpaper" : "tui-sim-backdrop"}
            id="tuiMiniBackdrop"
            style={showWallpaper ? { backgroundImage: `url("${wallpaperUrl}")` } : undefined}
            aria-hidden="true"
          />
          <canvas
            ref={canvasRef}
            id="tuiMiniCanvas"
            style={{ opacity: canvasOpacity }}
            aria-label="Bootvine Live Mini Preview"
          />
        </div>
      </div>
      <div class="sim-mini-footer">
        <div class="sim-mini-info">
          <strong class="sim-mini-theme" id="simMiniThemeName">
            {themeBadge}
          </strong>
          <span class="sim-mini-spec tabular" id="simMiniSpec">
            {specText}
          </span>
        </div>
        <button
          type="button"
          class="tui-sim-btn sim-mini-toggle"
          id="btnSimMiniToggle"
          tabIndex={dockVisible ? 0 : -1}
          aria-expanded={!miniCollapsed ? "true" : "false"}
          onClick={handleToggle}
        >
          <span id="btnSimMiniToggleLabel">
            {t(miniCollapsed ? "sim_mini_expand" : "sim_mini_collapse")}
          </span>
        </button>
      </div>
    </div>
  );
}
