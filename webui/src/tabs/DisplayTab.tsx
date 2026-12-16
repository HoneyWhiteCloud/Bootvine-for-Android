import { Fragment } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { normalizeOrientation } from "../core/bridge";
import { suppressNextChipBlur } from "../core/chip-utils";
import { DEFAULT_CONFIG, DISPLAY_SECTION_FIELDS } from "../core/constants";
import { langSignal, t } from "../core/i18n";
import { BoundedNumberInput } from "../components/BoundedNumberInput";
import { Md3Select } from "../components/Md3Select";
import { Md3Slider } from "../components/Md3Slider";
import { SimulatorWorkbench } from "../components/SimulatorWorkbench";
import { showToast } from "../state/appStore";
import {
  clearActiveEditSession,
  draftConfigSignal,
  externalSyncNonceSignal,
  resetSection,
  rollbackCancelledDrag,
  updateConfigField,
} from "../state/configStore";
import { triggerMarginHighlight } from "../state/simulatorStore";

function describeColumns(cols: number): string {
  if (cols <= 60) return t("cols_large", { n: cols });
  if (cols <= 82) return t("cols_std", { n: cols });
  return t("cols_dense", { n: cols });
}

interface SyncedTextInputProps {
  id: string;
  label: string;
  placeholder: string;
  value: string;
  onInputTrimmed: (trimmed: string) => void;
  onCommitTrimmed: (trimmed: string, changed: boolean) => void;
}

function SyncedTextInput({
  id,
  label,
  placeholder,
  value,
  onInputTrimmed,
  onCommitTrimmed,
}: SyncedTextInputProps) {
  const syncNonce = externalSyncNonceSignal.value;
  const [rawText, setRawText] = useState(value);
  const focusedRef = useRef(false);
  const lastSyncNonceRef = useRef(syncNonce);

  useEffect(() => {
    const nonceChanged = syncNonce !== lastSyncNonceRef.current;
    lastSyncNonceRef.current = syncNonce;
    if (!focusedRef.current || nonceChanged) {
      setRawText(value);
    }
  }, [value, syncNonce]);

  return (
    <div class="md-input-box">
      <label htmlFor={id}>{label}</label>
      <input
        type="text"
        class="md-input"
        id={id}
        placeholder={placeholder}
        value={rawText}
        onFocus={() => {
          focusedRef.current = true;
        }}
        onInput={(e) => {
          const nextRaw = e.currentTarget.value;
          setRawText(nextRaw);
          onInputTrimmed(nextRaw.trim());
        }}
        onBlur={() => {
          focusedRef.current = false;
          const trimmed = rawText.trim();
          setRawText(trimmed);
          onCommitTrimmed(trimmed, trimmed !== value);
        }}
      />
    </div>
  );
}

export function DisplayTab() {
  void langSignal.value;
  const draft = draftConfigSignal.value;
  const isConsoleStyle = (draft.style || "kmscon") === "console";
  const showTimeline = Boolean(draft.show_timeline);

  return (
    <Fragment>
      <SimulatorWorkbench />

      <div class="md-col-stack">
        <article class="md-card">
          <div class="card-header card-header-wrap">
            <h3 class="card-title">{t("card_typography")}</h3>
            <button
              type="button"
              class="md-btn md-btn-outlined md-btn-compact"
              id="btnResetDisplayDefaults"
              onPointerDown={() => suppressNextChipBlur()}
              onClick={() => {
                resetSection(DISPLAY_SECTION_FIELDS, "reset:display");
                showToast(t("toast_reset_section_undo"));
              }}
            >
              {t("btn_reset_section")}
            </button>
          </div>

          <div class="md-field">
            <label
              class="md-block-label"
              id="cfgDisplayStyleLabel"
              htmlFor="cfgDisplayStyleTrigger"
            >
              {t("label_display_style")}
            </label>
            <Md3Select
              id="cfgDisplayStyle"
              labelId="cfgDisplayStyleLabel"
              value={draft.style || "kmscon"}
              options={[
                { value: "kmscon", label: t("style_kmscon") },
                { value: "console", label: t("style_console") },
              ]}
              onChange={(val) => updateConfigField("style", val || "kmscon", "ctrl:cfgDisplayStyle", false)}
            />
            <p class="md-hint">{t("hint_display_style")}</p>
          </div>

          <div class="md-field">
            <label class="md-block-label" id="cfgNerdIconsLabel" htmlFor="cfgNerdIconsTrigger">
              {t("label_nerd_icons")}
            </label>
            <Md3Select
              id="cfgNerdIcons"
              labelId="cfgNerdIconsLabel"
              disabled={isConsoleStyle}
              value={draft.nerd_icons || "auto"}
              options={[
                { value: "auto", label: t("nerd_auto") },
                { value: "always", label: t("nerd_always") },
                { value: "never", label: t("nerd_never") },
              ]}
              onChange={(val) => updateConfigField("nerd_icons", val, "ctrl:cfgNerdIcons", false)}
            />
          </div>

          <div class="md-field">
            <label class="md-block-label" id="cfgOrientationLabel" htmlFor="cfgOrientationTrigger">
              {t("label_orientation")}
            </label>
            <Md3Select
              id="cfgOrientation"
              labelId="cfgOrientationLabel"
              value={draft.orientation || "auto"}
              options={[
                { value: "auto", label: t("orient_opt_auto") },
                { value: "portrait", label: t("orient_opt_portrait") },
                { value: "landscape", label: t("orient_opt_landscape") },
              ]}
              onChange={(val) =>
                updateConfigField("orientation", normalizeOrientation(val), "ctrl:cfgOrientation", false)
              }
            />
          </div>

          <div class="md-field">
            <label
              class="md-block-label"
              id="cfgColumnLayoutLabel"
              htmlFor="cfgColumnLayoutTrigger"
            >
              {t("label_col_layout")}
            </label>
            <Md3Select
              id="cfgColumnLayout"
              labelId="cfgColumnLayoutLabel"
              value={draft.column_layout || "auto"}
              options={[
                { value: "auto", label: t("col_layout_auto") },
                { value: "compact", label: t("col_layout_compact") },
                { value: "multi", label: t("col_layout_multi") },
              ]}
              onChange={(val) =>
                updateConfigField("column_layout", val || "auto", "ctrl:cfgColumnLayout", false)
              }
            />
          </div>

          <Md3Slider
            id="cfgColumns"
            valBadgeId="valColumns"
            label={t("label_columns")}
            value={draft.columns}
            displayValue={describeColumns(draft.columns)}
            min={44}
            max={128}
            step={2}
            defaultValue={DEFAULT_CONFIG.columns}
            hint={t("hint_columns")}
            onInputValue={(v) => updateConfigField("columns", v, "ctrl:cfgColumns", true)}
            onCommitValue={(v) => updateConfigField("columns", v, "ctrl:cfgColumns", false)}
            onDragCancel={(initialVal) =>
              rollbackCancelledDrag({ ...draftConfigSignal.peek(), columns: initialVal })
            }
          />

          <Md3Slider
            id="cfgLineHeight"
            valBadgeId="valLineHeight"
            label={t("label_line_height")}
            value={draft.line_height_percent}
            displayValue={`${draft.line_height_percent}%`}
            min={92}
            max={150}
            step={2}
            defaultValue={DEFAULT_CONFIG.line_height_percent}
            onInputValue={(v) =>
              updateConfigField("line_height_percent", v, "ctrl:cfgLineHeight", true)
            }
            onCommitValue={(v) =>
              updateConfigField("line_height_percent", v, "ctrl:cfgLineHeight", false)
            }
            onDragCancel={(initialVal) =>
              rollbackCancelledDrag({
                ...draftConfigSignal.peek(),
                line_height_percent: initialVal,
              })
            }
          />
        </article>

        <article class="md-card">
          <div class="card-header">
            <h3 class="card-title">{t("card_backdrop_margins")}</h3>
          </div>

          <Md3Slider
            id="cfgBgOpacity"
            valBadgeId="valBgOpacity"
            label={t("label_bg_opacity")}
            value={draft.bg_opacity}
            displayValue={
              draft.bg_opacity >= 100
                ? t("opacity_pure")
                : t("opacity_semi", { n: draft.bg_opacity })
            }
            min={35}
            max={100}
            step={5}
            defaultValue={DEFAULT_CONFIG.bg_opacity}
            hint={t("hint_bg_opacity")}
            onInputValue={(v) => updateConfigField("bg_opacity", v, "ctrl:cfgBgOpacity", true)}
            onCommitValue={(v) => updateConfigField("bg_opacity", v, "ctrl:cfgBgOpacity", false)}
            onDragCancel={(initialVal) =>
              rollbackCancelledDrag({ ...draftConfigSignal.peek(), bg_opacity: initialVal })
            }
          />

          <Md3Slider
            id="cfgFadeMs"
            valBadgeId="valFadeMs"
            label={t("label_fade_ms")}
            value={draft.fade_out_ms}
            displayValue={`${draft.fade_out_ms} ms`}
            min={0}
            max={2500}
            step={20}
            defaultValue={DEFAULT_CONFIG.fade_out_ms}
            onInputValue={(v) => updateConfigField("fade_out_ms", v, "ctrl:cfgFadeMs", true)}
            onCommitValue={(v) => updateConfigField("fade_out_ms", v, "ctrl:cfgFadeMs", false)}
            onDragCancel={(initialVal) =>
              rollbackCancelledDrag({ ...draftConfigSignal.peek(), fade_out_ms: initialVal })
            }
          />

          <div class="adaptive-inputs">
            <BoundedNumberInput
              id="cfgPadTop"
              label={t("label_pad_top")}
              value={draft.pad_top}
              min={0}
              max={400}
              fallback={DEFAULT_CONFIG.pad_top}
              onActiveEdit={() => triggerMarginHighlight(1200)}
              onInputValue={(v) => updateConfigField("pad_top", v, "ctrl:cfgPadTop", true)}
              onCommitValue={(v, changed) => {
                if (changed) updateConfigField("pad_top", v, "ctrl:cfgPadTop", false);
                else clearActiveEditSession();
              }}
            />

            <BoundedNumberInput
              id="cfgPadBottom"
              label={t("label_pad_bottom")}
              value={draft.pad_bottom}
              min={0}
              max={400}
              fallback={DEFAULT_CONFIG.pad_bottom}
              onActiveEdit={() => triggerMarginHighlight(1200)}
              onInputValue={(v) => updateConfigField("pad_bottom", v, "ctrl:cfgPadBottom", true)}
              onCommitValue={(v, changed) => {
                if (changed) updateConfigField("pad_bottom", v, "ctrl:cfgPadBottom", false);
                else clearActiveEditSession();
              }}
            />

            <BoundedNumberInput
              id="cfgPadX"
              label={t("label_pad_x")}
              value={draft.pad_x}
              min={0}
              max={240}
              fallback={DEFAULT_CONFIG.pad_x}
              onActiveEdit={() => triggerMarginHighlight(1200)}
              onInputValue={(v) => updateConfigField("pad_x", v, "ctrl:cfgPadX", true)}
              onCommitValue={(v, changed) => {
                if (changed) updateConfigField("pad_x", v, "ctrl:cfgPadX", false);
                else clearActiveEditSession();
              }}
            />
          </div>
          <p class="md-hint">{t("hint_margins")}</p>
        </article>

        <article class="md-card" id="cardPanelsOrigin">
          <div class="card-header">
            <h3 class="card-title">{t("card_panels_origin")}</h3>
          </div>

          <label class="md-switch-row" htmlFor="cfgShowTimeline">
            <div class="switch-text">
              <strong>{t("toggle_timeline_title")}</strong>
              <span>{t("toggle_timeline_desc")}</span>
            </div>
            <input
              type="checkbox"
              id="cfgShowTimeline"
              checked={showTimeline}
              onChange={(e) =>
                updateConfigField("show_timeline", e.currentTarget.checked, "ctrl:cfgShowTimeline", false)
              }
            />
            <span class="md-switch" aria-hidden="true">
              <span class="md-thumb" />
            </span>
          </label>

          <label
            class={showTimeline ? "md-switch-row" : "md-switch-row disabled"}
            htmlFor="cfgPinTimeline"
          >
            <div class="switch-text">
              <strong>{t("toggle_pin_timeline_title")}</strong>
              <span>{t("toggle_pin_timeline_desc")}</span>
            </div>
            <input
              type="checkbox"
              id="cfgPinTimeline"
              checked={Boolean(draft.pin_timeline)}
              disabled={!showTimeline}
              onChange={(e) =>
                updateConfigField("pin_timeline", e.currentTarget.checked, "ctrl:cfgPinTimeline", false)
              }
            />
            <span class="md-switch" aria-hidden="true">
              <span class="md-thumb" />
            </span>
          </label>

          <Md3Slider
            id="cfgMaxTimelineRuns"
            valBadgeId="valMaxTimelineRuns"
            label={t("label_max_runs")}
            value={draft.max_timeline_runs}
            displayValue={t("runs_unit", { n: draft.max_timeline_runs })}
            min={1}
            max={12}
            step={1}
            defaultValue={DEFAULT_CONFIG.max_timeline_runs}
            disabled={!showTimeline}
            onInputValue={(v) =>
              updateConfigField("max_timeline_runs", v, "ctrl:cfgMaxTimelineRuns", true)
            }
            onCommitValue={(v) =>
              updateConfigField("max_timeline_runs", v, "ctrl:cfgMaxTimelineRuns", false)
            }
            onDragCancel={(initialVal) =>
              rollbackCancelledDrag({ ...draftConfigSignal.peek(), max_timeline_runs: initialVal })
            }
          />

          <label class="md-switch-row" htmlFor="cfgShowFailures">
            <div class="switch-text">
              <strong>{t("toggle_failures_title")}</strong>
              <span>{t("toggle_failures_desc")}</span>
            </div>
            <input
              type="checkbox"
              id="cfgShowFailures"
              checked={Boolean(draft.show_failures)}
              onChange={(e) =>
                updateConfigField("show_failures", e.currentTarget.checked, "ctrl:cfgShowFailures", false)
              }
            />
            <span class="md-switch" aria-hidden="true">
              <span class="md-thumb" />
            </span>
          </label>

          <label class="md-switch-row" htmlFor="cfgShowModules">
            <div class="switch-text">
              <strong>{t("toggle_modules_title")}</strong>
              <span>{t("toggle_modules_desc")}</span>
            </div>
            <input
              type="checkbox"
              id="cfgShowModules"
              checked={Boolean(draft.show_root_modules)}
              onChange={(e) =>
                updateConfigField(
                  "show_root_modules",
                  e.currentTarget.checked,
                  "ctrl:cfgShowModules",
                  false
                )
              }
            />
            <span class="md-switch" aria-hidden="true">
              <span class="md-thumb" />
            </span>
          </label>

          <label class="md-switch-row" htmlFor="cfgHideKernelSuffix">
            <div class="switch-text">
              <strong>{t("toggle_short_kernel_title")}</strong>
              <span>{t("toggle_short_kernel_desc")}</span>
            </div>
            <input
              type="checkbox"
              id="cfgHideKernelSuffix"
              checked={Boolean(draft.hide_kernel_suffix)}
              onChange={(e) =>
                updateConfigField(
                  "hide_kernel_suffix",
                  e.currentTarget.checked,
                  "ctrl:cfgHideKernelSuffix",
                  false
                )
              }
            />
            <span class="md-switch" aria-hidden="true">
              <span class="md-thumb" />
            </span>
          </label>

          <div class="adaptive-inputs">
            <SyncedTextInput
              id="cfgCustomHost"
              label={t("label_custom_host")}
              placeholder={t("ph_custom_host")}
              value={draft.custom_host || ""}
              onInputTrimmed={(trimmed) =>
                updateConfigField("custom_host", trimmed, "ctrl:cfgCustomHost", true)
              }
              onCommitTrimmed={(trimmed, changed) => {
                if (changed) updateConfigField("custom_host", trimmed, "ctrl:cfgCustomHost", false);
                else clearActiveEditSession();
              }}
            />
            <SyncedTextInput
              id="cfgCustomSystem"
              label={t("label_custom_sys")}
              placeholder={t("ph_custom_sys")}
              value={draft.custom_system || ""}
              onInputTrimmed={(trimmed) =>
                updateConfigField("custom_system", trimmed, "ctrl:cfgCustomSystem", true)
              }
              onCommitTrimmed={(trimmed, changed) => {
                if (changed) updateConfigField("custom_system", trimmed, "ctrl:cfgCustomSystem", false);
                else clearActiveEditSession();
              }}
            />
          </div>
        </article>
      </div>
    </Fragment>
  );
}
