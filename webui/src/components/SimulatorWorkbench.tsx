import { effect } from "@preact/signals";
import { useEffect, useRef } from "preact/hooks";
import { normalizeHexColor, normalizeOrientation } from "../core/bridge";
import { buildDemoMockReport } from "../core/demo-data";
import { prefersReducedMotion } from "../core/motion";
import { langSignal, t } from "../core/i18n";
import { generateMonetTuiPalette, resolveCanvasMonetSeedHex } from "../core/theme";
import {
  extractDeviceSupportedModes,
  parseDisplayResolution,
  resolveOrientedSize,
  resolveSelectedResolution,
} from "../engine/tui-layout";
import { renderMainSimulatorFrame } from "../engine/tui-canvas-renderer";
import { cancelFadePreview, playFadePreview } from "../engine/tui-simulator";
import {
  activeTabSignal,
  bootReportSignal,
  compatReportSignal,
  hostMonetTokensSignal,
  isNativeBridgeSignal,
  setCompatReport,
  showToast,
  uiPrefsSignal,
  updateUiPrefs,
  wallpaperSeedHexSignal,
} from "../state/appStore";
import {
  draftConfigSignal,
  hasPreservedColorsComputed,
  savedConfigSignal,
  updateConfigField,
} from "../state/configStore";
import {
  resolveThemeBadgeText,
  simActiveFontStackSignal,
  simCanvasOpacitySignal,
  simLayoutSummarySignal,
  simMarginHighlightUntilSignal,
  simNerdFontLoadedSignal,
  simSceneModeSignal,
  simScrubMsSignal,
  simSessionResSignal,
  simWallpaperEnabledSignal,
  simWallpaperUrlSignal,
} from "../state/simulatorStore";
import { Md3Select } from "./Md3Select";

const THEME_PRESET_CHIPS = [
  { key: "tokyo-night", label: "Tokyo Night", c1: "#7aa2f7", c2: "#bb9af7", c3: "#9ece6a" },
  { key: "catppuccin-mocha", label: "Catppuccin", c1: "#89b4fa", c2: "#cba6f7", c3: "#a6e3a1" },
  { key: "gruvbox-dark", label: "Gruvbox", c1: "#83a598", c2: "#fabd2f", c3: "#b8bb26" },
  { key: "nord", label: "Nord", c1: "#81a1c1", c2: "#88c0d0", c3: "#a3be8c" },
  { key: "oled-mono", label: "OLED Mono", c1: "#f4f4f6", c2: "#b4b4c0", c3: "#70707c" },
  { key: "phosphor-green", label: "Phosphor", c1: "#4ef57a", c2: "#7cff9b", c3: "#287a3e" },
  { key: "amber-crt", label: "Amber CRT", c1: "#ffb642", c2: "#ffc864", c3: "#8c5e1c" },
] as const;

const CANVAS_SEED_PRESETS = [
  { hex: "#4f63ac", title: "Indigo" },
  { hex: "#2b7a5b", title: "Emerald" },
  { hex: "#8f4965", title: "Sakura" },
  { hex: "#006879", title: "Cyan" },
  { hex: "#8b5d1e", title: "Amber" },
] as const;

export function SimulatorWorkbench() {
  void langSignal.value;

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const bezelRef = useRef<HTMLDivElement | null>(null);

  const draft = draftConfigSignal.value;
  const report = compatReportSignal.value;
  const bootReport = bootReportSignal.value;
  const prefs = uiPrefsSignal.value;
  const isNative = isNativeBridgeSignal.value;
  const hostTokens = hostMonetTokensSignal.value;
  const wallSeed = wallpaperSeedHexSignal.value;
  const sessionRes = simSessionResSignal.value;
  const sceneMode = simSceneModeSignal.value;
  const scrubMs = simScrubMsSignal.value;
  const layoutSummary = simLayoutSummarySignal.value;
  const canvasOpacity = simCanvasOpacitySignal.value;
  const wallpaperUrl = simWallpaperUrlSignal.value;
  const wallpaperEnabled = simWallpaperEnabledSignal.value;
  const hasPreservedColors = hasPreservedColorsComputed.value;

  const meta = report?.meta || {};
  const { modes, activeToken, nativeToken } = extractDeviceSupportedModes(meta);
  const selectedRes = resolveSelectedResolution(meta, {
    isNativeBridge: isNative,
    simSessionRes: sessionRes,
    simDemoRes: prefs.simDemoRes,
  });
  const { width: rawW, height: rawH } = parseDisplayResolution(selectedRes);
  const oriented = resolveOrientedSize(rawW, rawH, draft.orientation);

  const orientPref = normalizeOrientation(draft.orientation);
  const scaleMode = prefs.simScaleMode || "fit";

  const hasBootNodes = Boolean(
    bootReport && Array.isArray(bootReport.nodes) && bootReport.nodes.length > 0
  );
  const showScrubber = hasBootNodes && sceneMode === "snapshot";
  const totalSnapshotMs = Math.max(1000, Number(bootReport?.total_ms) || 18000);
  const clampedScrubMs = Math.max(0, Math.min(totalSnapshotMs, Number(scrubMs) || 0));

  const seedCtx = {
    configMonetSeed: draft.monet_seed,
    reportMonetSeed: meta.monet_seed,
    isNativeBridge: isNative,
    hostMonetTokens: hostTokens,
    wallpaperSeedHex: wallSeed,
  };
  const resolvedCanvasSeedHex = resolveCanvasMonetSeedHex(seedCtx);
  const monetSwatchPalette = generateMonetTuiPalette(resolvedCanvasSeedHex);
  const cfgSeedHex = normalizeHexColor(draft.monet_seed);
  const showWallpaper = Boolean(wallpaperUrl && wallpaperEnabled);

  const specSubtitle = layoutSummary
    ? t("sim_spec_tpl", {
        w: layoutSummary.width,
        h: layoutSummary.height,
        cols: layoutSummary.cols,
        rows: layoutSummary.rows,
        orient: t(
          layoutSummary.orient === "landscape" ? "sim_orient_landscape" : "sim_orient_portrait"
        ),
      })
    : `${oriented.width}×${oriented.height} · ${draft.columns}×42 · ${t(
        oriented.orient === "landscape" ? "sim_orient_landscape" : "sim_orient_portrait"
      )}`;

  const resOptions = modes.map((mode) => {
    let tagText = "";
    if (mode === activeToken && (!nativeToken || nativeToken === activeToken)) {
      tagText = t("sim_res_active");
    } else if (mode === nativeToken && nativeToken !== activeToken) {
      tagText = t("sim_res_native");
    } else if (mode === activeToken) {
      tagText = t("sim_res_active");
    }
    return {
      value: mode,
      label: mode.replace("x", "×"),
      tag: tagText || undefined,
    };
  });

  useEffect(() => {
    let rafId = 0;

    const drawNow = () => {
      const canvas = canvasRef.current;
      const stageEl = stageRef.current;
      const bezelEl = bezelRef.current;
      if (!canvas || !stageEl || !bezelEl) return;

      const curCfg = draftConfigSignal.peek();
      const curReport = compatReportSignal.peek();
      const curMeta = curReport?.meta || {};
      const curPrefs = uiPrefsSignal.peek();
      const curNative = isNativeBridgeSignal.peek();
      const curBootReport = bootReportSignal.peek();
      const highlightUntil = simMarginHighlightUntilSignal.peek();

      const res = renderMainSimulatorFrame(canvas, stageEl, bezelEl, {
        cfg: curCfg,
        meta: curMeta,
        hardwareTier: curReport?.hardware_tier,
        checks: curReport?.checks,
        bootReport: curBootReport,
        sceneMode: simSceneModeSignal.peek(),
        scrubMs: simScrubMsSignal.peek(),
        scaleMode: curPrefs.simScaleMode || "fit",
        isNativeBridge: curNative,
        sessionRes: simSessionResSignal.peek(),
        demoRes: curPrefs.simDemoRes,
        seedCtx: {
          configMonetSeed: curCfg.monet_seed,
          reportMonetSeed: curMeta.monet_seed,
          isNativeBridge: curNative,
          hostMonetTokens: hostMonetTokensSignal.peek(),
          wallpaperSeedHex: wallpaperSeedHexSignal.peek(),
        },
        marginHighlightActive: highlightUntil > Date.now(),
        fontStack: simActiveFontStackSignal.peek(),
        nerdFontLoaded: simNerdFontLoadedSignal.peek(),
      });
      if (res) {
        simLayoutSummarySignal.value = res.summary;
      }
    };

    const scheduleDraw = () => {
      if (activeTabSignal.peek() !== "panel-display") return;
      if (rafId) return;
      rafId = requestAnimationFrame(() => {
        rafId = 0;
        if (activeTabSignal.peek() !== "panel-display") return;
        drawNow();
      });
    };

    const dispose = effect(() => {
      const tab = activeTabSignal.value;
      void draftConfigSignal.value;
      void bootReportSignal.value;
      void compatReportSignal.value;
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
      if (tab === "panel-display") {
        scheduleDraw();
      }
    });

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined" && stageRef.current) {
      ro = new ResizeObserver(() => {
        scheduleDraw();
      });
      ro.observe(stageRef.current);
    }

    return () => {
      dispose();
      if (ro) ro.disconnect();
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      cancelFadePreview();
    };
  }, []);

  return (
    <article class="md-card md-sticky-pane">
      <div class="card-header">
        <div class="card-title-group">
          <h3 class="card-title">{t("card_tui_preview")}</h3>
          <p class="card-subtitle tabular" id="simSpecSub">
            {specSubtitle}
          </p>
        </div>
        <span class="md-chip" id="previewThemeName">
          {draft.theme === "custom" ? t("theme_custom") : resolveThemeBadgeText(layoutSummary) || "Tokyo Night"}
        </span>
      </div>

      <div class="tui-sim-toolbar">
        <button
          type="button"
          class="tui-sim-btn"
          id="btnSimRotate"
          aria-pressed={orientPref !== "auto" ? "true" : "false"}
          onClick={() => {
            const order: Array<"auto" | "portrait" | "landscape"> = [
              "auto",
              "portrait",
              "landscape",
            ];
            const next = order[(order.indexOf(orientPref) + 1) % order.length];
            updateConfigField("orientation", next, "orientation", false);
          }}
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8" />
            <path d="M21 3v5h-5" />
          </svg>
          <span data-sim-rotate-label>
            {t(
              orientPref === "landscape"
                ? "sim_orient_landscape"
                : orientPref === "portrait"
                ? "sim_orient_portrait"
                : "sim_orient_auto"
            )}
          </span>
        </button>

        <button
          type="button"
          class="tui-sim-btn"
          id="btnSimScaleMode"
          aria-pressed={scaleMode === "fill" ? "true" : "false"}
          onClick={() => {
            updateUiPrefs({ simScaleMode: scaleMode === "fill" ? "fit" : "fill" });
          }}
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <polyline points="15 3 21 3 21 9" />
            <polyline points="9 21 3 21 3 15" />
            <line x1="21" y1="3" x2="14" y2="10" />
            <line x1="3" y1="21" x2="10" y2="14" />
          </svg>
          <span data-sim-scale-label>
            {t(scaleMode === "fill" ? "sim_scale_fill" : "sim_scale_fit")}
          </span>
        </button>

        <button
          type="button"
          class="tui-sim-btn"
          id="btnSimFade"
          onClick={() => {
            if (prefersReducedMotion()) {
              showToast(t("sim_reduced_motion"));
              return;
            }
            playFadePreview(draftConfigSignal.peek().fade_out_ms, () => {
              showToast(t("toast_fade_zero"));
            });
          }}
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <polygon points="5 3 19 12 5 21 5 3" />
          </svg>
          <span>{t("sim_btn_fade")}</span>
        </button>

        {wallpaperUrl ? (
          <button
            type="button"
            class="tui-sim-btn"
            id="btnSimWallpaper"
            aria-pressed={wallpaperEnabled ? "true" : "false"}
            onClick={() => {
              simWallpaperEnabledSignal.value = !simWallpaperEnabledSignal.peek();
            }}
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <rect x="3" y="3" width="18" height="18" rx="2" />
              <circle cx="8.5" cy="8.5" r="1.5" />
              <polyline points="21 15 16 10 5 21" />
            </svg>
            <span>{t("sim_btn_wallpaper")}</span>
          </button>
        ) : null}

        {modes.length > 1 ? (
          <Md3Select
            id="simRes"
            variant="toolbar"
            wrapId="simResDropdown"
            triggerId="btnSimRes"
            menuId="simResMenu"
            ariaLabel="Device Display Resolution"
            value={selectedRes}
            triggerText={selectedRes.replace("x", "×")}
            options={resOptions}
            onChange={(chosen) => {
              if (isNativeBridgeSignal.peek()) {
                simSessionResSignal.value = chosen === activeToken ? "" : chosen;
              } else {
                updateUiPrefs({ simDemoRes: chosen });
                if (__ENABLE_BROWSER_DEMO__) {
                  setCompatReport(buildDemoMockReport(savedConfigSignal.peek(), chosen));
                }
              }
            }}
          />
        ) : null}
      </div>

      <div
        class={hasBootNodes ? "tui-sim-snapshot-bar" : "tui-sim-snapshot-bar hidden"}
        id="simSnapshotBar"
        hidden={!hasBootNodes}
      >
        <div class="tui-scene-switch" id="simSceneSwitch" role="group">
          <button
            type="button"
            class={
              sceneMode === "demo" ? "tui-sim-btn tui-scene-btn active" : "tui-sim-btn tui-scene-btn"
            }
            id="btnSimSceneDemo"
            data-scene="demo"
            aria-pressed={sceneMode === "demo" ? "true" : "false"}
            onClick={() => {
              if (simSceneModeSignal.peek() !== "demo") {
                simSceneModeSignal.value = "demo";
              }
            }}
          >
            {t("sim_scene_demo")}
          </button>
          <button
            type="button"
            class={
              hasBootNodes && sceneMode === "snapshot"
                ? "tui-sim-btn tui-scene-btn active"
                : "tui-sim-btn tui-scene-btn"
            }
            id="btnSimSceneSnapshot"
            data-scene="snapshot"
            aria-pressed={hasBootNodes && sceneMode === "snapshot" ? "true" : "false"}
            onClick={() => {
              if (!hasBootNodes) return;
              if (simSceneModeSignal.peek() !== "snapshot") {
                simSceneModeSignal.value = "snapshot";
              }
            }}
          >
            {t("sim_scene_snapshot")}
          </button>
        </div>

        <div class="reveal-grid" id="simScrubRow" inert={!showScrubber} aria-hidden={!showScrubber}>
          <div class="tui-scrub-row">
            <label class="tui-scrub-label" htmlFor="simTimelineScrubber">{t("sim_scrub_label")}</label>
            <input
              type="range"
              class="tui-scrub-range"
              id="simTimelineScrubber"
              disabled={!showScrubber}
              min={0}
              max={totalSnapshotMs}
              step={1}
              value={Math.round(clampedScrubMs)}
              style={{ "--scrub-pct": (clampedScrubMs / totalSnapshotMs) * 100 + "%" }}
              onKeyDown={(e) => {
                // Keep the original keyboard stride while allowing millisecond node locations.
                const forward = e.key === "ArrowRight" || e.key === "ArrowUp";
                if (!forward && e.key !== "ArrowLeft" && e.key !== "ArrowDown") return;
                e.preventDefault();
                const next = simScrubMsSignal.peek() + (forward ? 50 : -50);
                simScrubMsSignal.value = Math.max(0, Math.min(totalSnapshotMs, next));
              }}
              onInput={(e) => {
                simScrubMsSignal.value = Number(e.currentTarget.value);
              }}
            />
            <span class="tui-scrub-time tabular" id="simScrubTime">
              {(clampedScrubMs / 1000).toFixed(1)}s / {(totalSnapshotMs / 1000).toFixed(1)}s
            </span>
          </div>
        </div>
      </div>

      <div
        ref={stageRef}
        class="tui-sim-stage"
        id="tuiSimStage"
        data-scale={scaleMode}
        data-orient={oriented.orient}
      >
        <div ref={bezelRef} class="tui-sim-bezel" id="tuiSimBezel">
          <div
            class={showWallpaper ? "tui-sim-backdrop has-wallpaper" : "tui-sim-backdrop"}
            id="tuiSimBackdrop"
            style={showWallpaper ? { backgroundImage: `url("${wallpaperUrl}")` } : undefined}
            aria-hidden="true"
          />
          <canvas
            ref={canvasRef}
            id="tuiSimCanvas"
            style={{ opacity: canvasOpacity }}
            aria-label="Bootvine Live TUI Simulator"
          />
        </div>
      </div>

      <div class="theme-chip-list" id="themeGrid">
        <button
          type="button"
          class={draft.theme === "monet" ? "md-filter-chip active" : "md-filter-chip"}
          data-theme="monet"
          aria-pressed={draft.theme === "monet"}
          id="chipThemeMonet"
          onClick={() => updateConfigField("theme", "monet", "theme", false)}
        >
          <span
            class="swatch swatch-monet"
            id="monetCanvasSwatch"
            style={`--c1:${monetSwatchPalette.primary};--c2:${monetSwatchPalette.secondary};--c3:${monetSwatchPalette.ok}`}
          />
          <span>{t("theme_monet_auto")}</span>
        </button>

        {(hasPreservedColors || draft.theme === "custom" || savedConfigSignal.value.theme === "custom") && (
          <button
            type="button"
            class={draft.theme === "custom" ? "md-filter-chip active" : "md-filter-chip"}
            data-theme="custom"
            aria-pressed={draft.theme === "custom"}
            onClick={() => updateConfigField("theme", "custom", "theme", false)}
          >
            {t("theme_custom")}
          </button>
        )}

        {THEME_PRESET_CHIPS.map((chip) => (
          <button
            key={chip.key}
            type="button"
            class={draft.theme === chip.key ? "md-filter-chip active" : "md-filter-chip"}
            data-theme={chip.key}
            aria-pressed={draft.theme === chip.key}
            onClick={() => updateConfigField("theme", chip.key, "theme", false)}
          >
            <span class="swatch" style={`--c1:${chip.c1};--c2:${chip.c2};--c3:${chip.c3}`} />
            <span>{chip.label}</span>
          </button>
        ))}
      </div>

      <div
        class={hasPreservedColors || draft.theme === "custom" ? "preserved-colors-note" : "preserved-colors-note hidden"}
        id="displayColorsPreservedBadge"
      >
        {t(draft.theme === "custom" ? "theme_custom_hint" : "badge_colors_preserved")}
      </div>

      <div
        class={draft.theme === "monet" ? "canvas-monet-panel" : "canvas-monet-panel hidden"}
        id="canvasMonetPanel"
      >
        <div class="canvas-monet-head">
          <span class="canvas-monet-label">{t("label_canvas_monet_seed")}</span>
          <span class="md-chip tabular" id="canvasMonetHexBadge">
            {cfgSeedHex ? cfgSeedHex.toUpperCase() : "AUTO"}
          </span>
        </div>
        <div class="canvas-monet-controls" id="canvasMonetControls">
          <button
            type="button"
            class={!cfgSeedHex ? "md-filter-chip active" : "md-filter-chip"}
            id="btnCanvasMonetAuto"
            aria-pressed={!cfgSeedHex}
            data-canvas-seed=""
            onClick={() => updateConfigField("monet_seed", "", "canvas-monet", false)}
          >
            {t("canvas_monet_auto")}
          </button>
          {CANVAS_SEED_PRESETS.map((preset) => (
            <button
              key={preset.hex}
              type="button"
              class={cfgSeedHex === preset.hex ? "canvas-seed-dot active" : "canvas-seed-dot"}
              data-canvas-seed={preset.hex}
              style={`--dot:${preset.hex}`}
              title={preset.title}
              aria-label={`${preset.title} ${preset.hex}`}
              aria-pressed={cfgSeedHex === preset.hex}
              onClick={() => updateConfigField("monet_seed", preset.hex, "canvas-monet", false)}
            />
          ))}
          <label class="canvas-seed-picker-wrap" title={t("theme_custom")}>
            <input
              type="color"
              id="cfgCanvasMonetPicker"
              aria-label={`${t("theme_custom")} · ${t("label_canvas_monet_seed")}`}
              value={cfgSeedHex || resolvedCanvasSeedHex}
              onInput={(e) => {
                const hex = normalizeHexColor(e.currentTarget.value);
                if (hex) updateConfigField("monet_seed", hex, "canvas-monet-picker", true);
              }}
              onChange={(e) => {
                const hex = normalizeHexColor(e.currentTarget.value);
                if (hex) updateConfigField("monet_seed", hex, "canvas-monet-picker", false);
              }}
            />
            <span>+</span>
          </label>
        </div>
      </div>
    </article>
  );
}
