import { useCallback, useLayoutEffect, useRef, useState } from "preact/hooks";
import { normalizeHexColor } from "../core/bridge";
import { effectiveTierComputed, formatNeuroVersionBadge, subtitleTierLabel } from "../core/compat-helpers";
import { MODULE_VERSION } from "../core/constants";
import { langSignal, t } from "../core/i18n";
import { triggerLivePreview } from "../core/live-preview";
import { dismissOverlay, pushOverlay } from "../core/overlay-history";
import type { ColorMode, LangPref } from "../core/types";
import {
  compatReportSignal,
  previewRunningSignal,
  topBarScrolledSignal,
  uiPrefsSignal,
  updateUiPrefs,
  wallpaperSeedHexSignal,
} from "../state/appStore";
import { isDirtyComputed } from "../state/configStore";
import { Md3Select } from "./Md3Select";

const SEED_PRESETS = [
  { seed: "monet", title: "Monet Wallpaper Auto" },
  { seed: "#4f63ac", title: "Indigo" },
  { seed: "#2b7a5b", title: "Emerald" },
  { seed: "#8f4965", title: "Sakura" },
  { seed: "#006879", title: "Cyan" },
  { seed: "#8b5d1e", title: "Amber" },
] as const;

function UnsavedTopBadge() {
  void langSignal.value;
  const isDirty = isDirtyComputed.value;
  return (
    <span
      class={isDirty ? "unsaved-dot-badge" : "unsaved-dot-badge hidden"}
      id="unsavedTopBadge"
    >
      {t("badge_unsaved")}
    </span>
  );
}

export function TopAppBar() {
  const [sheetOpen, setSheetOpen] = useState(false);
  const toggleBtnRef = useRef<HTMLButtonElement | null>(null);
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const closedByStackRef = useRef(false);

  void langSignal.value;
  const scrolled = topBarScrolledSignal.value;
  const report = compatReportSignal.value;
  const prefs = uiPrefsSignal.value;
  const wallpaperHex = wallpaperSeedHexSignal.value;
  const previewRunning = previewRunningSignal.value;

  const meta = report?.meta || {};
  const effectiveTier = effectiveTierComputed.value;
  const subtitle =
    report && effectiveTier
      ? `${meta.host_label || "Android"} · ${subtitleTierLabel(effectiveTier)}`
      : "...";
  const versionText = formatNeuroVersionBadge(meta.module_version || MODULE_VERSION);

  const preferredPickerHex =
    (prefs.seedSource && prefs.seedSource !== "monet"
      ? normalizeHexColor(prefs.seedSource)
      : "") ||
    normalizeHexColor(wallpaperHex) ||
    "#4f63ac";

  const closeSheet = useCallback(() => {
    setSheetOpen(false);
  }, []);

  useLayoutEffect(() => {
    if (!sheetOpen) return;
    closedByStackRef.current = false;

    pushOverlay(
      "appearanceSheet",
      (opts) => {
        if (opts?.fromOverlayStack) {
          closedByStackRef.current = true;
          setSheetOpen(false);
        }
      },
      toggleBtnRef.current
    );

    const onPointerDown = (e: PointerEvent) => {
      const target = e.target;
      if (
        typeof Node !== "undefined" &&
        target instanceof Node &&
        ((sheetRef.current && sheetRef.current.contains(target)) ||
          (toggleBtnRef.current && toggleBtnRef.current.contains(target)))
      ) {
        return;
      }
      if (
        typeof Element !== "undefined" &&
        target instanceof Element &&
        target.closest('[data-owner-sheet="appearanceSheet"]')
      ) {
        return;
      }
      closeSheet();
    };

    document.addEventListener("pointerdown", onPointerDown, { passive: true });
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      const wasStack = closedByStackRef.current;
      closedByStackRef.current = false;
      if (!wasStack) {
        dismissOverlay("appearanceSheet", false);
      }
    };
  }, [sheetOpen, closeSheet]);

  const langOptions = [
    { value: "auto", label: t("lang_auto") },
    { value: "zh-CN", label: "简体中文" },
    { value: "zh-TW", label: "繁體中文" },
    { value: "en", label: "English" },
  ];

  const colorModes: Array<{ mode: ColorMode; labelKey: string }> = [
    { mode: "auto", labelKey: "mode_auto" },
    { mode: "dark", labelKey: "mode_dark" },
    { mode: "light", labelKey: "mode_light" },
  ];

  return (
    <header class={scrolled ? "md-top-bar scrolled" : "md-top-bar"} id="topAppBar">
      <div class="md-top-bar-inner">
        <div class="app-brand">
          <div class="app-logo" aria-hidden="true">
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
            >
              <path d="M6 3v12" />
              <circle cx="18" cy="6" r="3" />
              <circle cx="6" cy="18" r="3" />
              <path d="M18 9a9 9 0 0 1-9 9" />
            </svg>
          </div>
          <div class="app-title-wrap">
            <div class="app-title-line">
              <h1 class="app-title">{t("app_title")}</h1>
              <span class="md-badge tabular" id="moduleVersionPill">
                {versionText}
              </span>
            </div>
            <p class="app-subtitle" id="headerDeviceSub">
              {subtitle}
            </p>
          </div>
        </div>

        <div class="top-actions">
          <UnsavedTopBadge />
          <button
            ref={toggleBtnRef}
            type="button"
            class="md-icon-btn"
            id="btnToggleAppearance"
            aria-expanded={sheetOpen ? "true" : "false"}
            aria-controls="appearanceSheet"
            title={t("sheet_appearance_title")}
            onClick={() => setSheetOpen((prev) => !prev)}
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="1.9"
              stroke-linecap="round"
              stroke-linejoin="round"
            >
              <circle cx="13.5" cy="6.5" r=".6" fill="currentColor" />
              <circle cx="17.5" cy="10.5" r=".6" fill="currentColor" />
              <circle cx="8.5" cy="7.5" r=".6" fill="currentColor" />
              <circle cx="6.5" cy="12.5" r=".6" fill="currentColor" />
              <path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.93 0 1.65-.75 1.65-1.69 0-.44-.18-.84-.44-1.13-.29-.29-.44-.65-.44-1.13a1.64 1.64 0 0 1 1.67-1.67h2c3.05 0 5.56-2.5 5.56-5.55C21.97 6.01 17.46 2 12 2z" />
            </svg>
          </button>
          <button
            type="button"
            class={
              previewRunning
                ? "md-btn md-btn-tonal md-btn-compact is-running"
                : "md-btn md-btn-tonal md-btn-compact"
            }
            id="btnTopPreview"
            aria-label={t(previewRunning ? "btn_preview_running" : "btn_preview")}
            disabled={previewRunning}
            onClick={() => {
              void triggerLivePreview();
            }}
          >
            <svg class="md-icon" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path d="M8 5.14v14l11-7-11-7z" />
            </svg>
            <span id="btnTopPreviewLabel">
              {t(previewRunning ? "btn_preview_running" : "btn_preview")}
            </span>
          </button>
        </div>
      </div>

      <div
        ref={sheetRef}
        class="appearance-sheet"
        inert={!sheetOpen}
        aria-hidden={!sheetOpen}
        id="appearanceSheet"
      >
        <div class="appearance-inner">
          <h2 class="sheet-title">{t("sheet_appearance_title")}</h2>

          <div class="sheet-row">
            <label class="sheet-label" id="selUiLangLabel" htmlFor="selUiLangTrigger">
              {t("label_ui_lang")}
            </label>
            <Md3Select
              id="selUiLang"
              labelId="selUiLangLabel"
              size="sm"
              ownerSheet="appearanceSheet"
              value={prefs.lang}
              options={langOptions}
              onChange={(nextVal) => {
                updateUiPrefs({ lang: nextVal as LangPref });
              }}
            />
          </div>

          <div class="sheet-row">
            <span class="sheet-label" id="uiStyleLabel">{t("label_ui_style")}</span>
            <div class="segmented-group" id="uiStyleSeg" role="group" aria-labelledby="uiStyleLabel">
              {(["md3", "miuix"] as const).map((uiStyle) => (
                <button
                  key={uiStyle}
                  type="button"
                  class={prefs.uiStyle === uiStyle ? "seg-btn active" : "seg-btn"}
                  aria-pressed={prefs.uiStyle === uiStyle}
                  data-style={uiStyle}
                  onClick={() => updateUiPrefs({ uiStyle })}
                >
                  {t(uiStyle === "miuix" ? "style_miuix" : "style_md3")}
                </button>
              ))}
            </div>
          </div>

          <div class="sheet-row">
            <span class="sheet-label">{t("label_color_mode")}</span>
            <div class="segmented-group" id="colorModeSeg">
              {colorModes.map((item) => (
                <button
                  key={item.mode}
                  type="button"
                  class={prefs.colorMode === item.mode ? "seg-btn active" : "seg-btn"}
                  data-mode={item.mode}
                  aria-pressed={prefs.colorMode === item.mode}
                  onClick={() => updateUiPrefs({ colorMode: item.mode })}
                >
                  {t(item.labelKey)}
                </button>
              ))}
            </div>
          </div>

          <div class="sheet-row">
            <span class="sheet-label">{t("label_monet_source")}</span>
            <div class="monet-palette-bar">
              {SEED_PRESETS.map((preset) => (
                <button
                  key={preset.seed}
                  type="button"
                  class={prefs.seedSource === preset.seed ? "seed-dot active" : "seed-dot"}
                  data-seed={preset.seed}
                  aria-pressed={prefs.seedSource === preset.seed}
                  style={preset.seed === "monet" ? undefined : `--dot:${preset.seed}`}
                  title={preset.title}
                  onClick={() => updateUiPrefs({ seedSource: preset.seed })}
                >
                  {preset.seed === "monet" ? <span class="monet-ring" /> : null}
                </button>
              ))}
              <label class="seed-picker-wrap" title={t("theme_custom")}>
                <input
                  type="color"
                  id="customSeedPicker"
                  aria-label={`${t("theme_custom")} · ${t("label_monet_source")}`}
                  value={preferredPickerHex}
                  onInput={(e) => updateUiPrefs({ seedSource: e.currentTarget.value })}
                />
                <span>+</span>
              </label>
            </div>
            <p class="md-hint sheet-hint">{t("label_webui_monet_hint")}</p>
          </div>
        </div>
      </div>
    </header>
  );
}
