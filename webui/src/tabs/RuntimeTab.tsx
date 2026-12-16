import { Fragment } from "preact";
import { BoundedNumberInput } from "../components/BoundedNumberInput";
import { ChipInput } from "../components/ChipInput";
import { Md3Select } from "../components/Md3Select";
import { Md3Slider } from "../components/Md3Slider";
import { formatPreviewSpeed } from "../core/bridge";
import {
  normalizeExtraDaemonToken,
  normalizeIgnoredFailureToken,
  suppressNextChipBlur,
} from "../core/chip-utils";
import { DEFAULT_CONFIG, RUNTIME_SECTION_FIELDS } from "../core/constants";
import { langSignal, t } from "../core/i18n";
import { showToast } from "../state/appStore";
import {
  clearActiveEditSession,
  draftConfigSignal,
  resetSection,
  rollbackCancelledDrag,
  updateConfigField,
} from "../state/configStore";

export function RuntimeTab() {
  void langSignal.value;
  const draft = draftConfigSignal.value;

  return (
    <Fragment>
      <div class="md-col-stack">
        <article class="md-card">
          <div class="card-header card-header-wrap">
            <h3 class="card-title">{t("card_core_strategy")}</h3>
            <button
              type="button"
              class="md-btn md-btn-outlined md-btn-compact"
              id="btnResetRuntimeDefaults"
              onPointerDown={() => suppressNextChipBlur()}
              onClick={() => {
                resetSection(RUNTIME_SECTION_FIELDS, "reset:runtime");
                showToast(t("toast_reset_section_undo"));
              }}
            >
              {t("btn_reset_section")}
            </button>
          </div>

          <label class="md-switch-row" htmlFor="cfgEnabledOnBoot">
            <div class="switch-text">
              <strong>{t("toggle_boot_title")}</strong>
              <span>{t("toggle_boot_desc")}</span>
            </div>
            <input
              type="checkbox"
              id="cfgEnabledOnBoot"
              checked={Boolean(draft.enabled_on_boot)}
              onChange={(e) =>
                updateConfigField(
                  "enabled_on_boot",
                  e.currentTarget.checked,
                  "ctrl:cfgEnabledOnBoot",
                  false
                )
              }
            />
            <span class="md-switch" aria-hidden="true">
              <span class="md-thumb" />
            </span>
          </label>

          <div class="md-field">
            <label
              class="md-block-label"
              id="cfgEditionModeLabel"
              htmlFor="cfgEditionModeTrigger"
            >
              {t("label_edition_mode")}
            </label>
            <Md3Select
              id="cfgEditionMode"
              labelId="cfgEditionModeLabel"
              value={draft.edition_mode || "auto"}
              options={[
                { value: "auto", label: t("ed_auto") },
                { value: "full", label: t("ed_full") },
                { value: "advanced", label: t("ed_advanced") },
                { value: "basic", label: t("ed_basic") },
              ]}
              onChange={(val) =>
                updateConfigField("edition_mode", val || "auto", "ctrl:cfgEditionMode", false)
              }
            />
          </div>

          <label class="md-switch-row" htmlFor="cfgEnableKmsg">
            <div class="switch-text">
              <strong>{t("toggle_kmsg_title")}</strong>
              <span>{t("toggle_kmsg_desc")}</span>
            </div>
            <input
              type="checkbox"
              id="cfgEnableKmsg"
              checked={Boolean(draft.enable_kmsg)}
              onChange={(e) =>
                updateConfigField("enable_kmsg", e.currentTarget.checked, "ctrl:cfgEnableKmsg", false)
              }
            />
            <span class="md-switch" aria-hidden="true">
              <span class="md-thumb" />
            </span>
          </label>

          <label class="md-switch-row" htmlFor="cfgEnableLogcat">
            <div class="switch-text">
              <strong>{t("toggle_logcat_title")}</strong>
              <span>{t("toggle_logcat_desc")}</span>
            </div>
            <input
              type="checkbox"
              id="cfgEnableLogcat"
              checked={Boolean(draft.enable_logcat)}
              onChange={(e) =>
                updateConfigField(
                  "enable_logcat",
                  e.currentTarget.checked,
                  "ctrl:cfgEnableLogcat",
                  false
                )
              }
            />
            <span class="md-switch" aria-hidden="true">
              <span class="md-thumb" />
            </span>
          </label>

          <label class="md-switch-row" htmlFor="cfgEnableVendorProbe">
            <div class="switch-text">
              <strong>{t("toggle_probe_title")}</strong>
              <span>{t("toggle_probe_desc")}</span>
            </div>
            <input
              type="checkbox"
              id="cfgEnableVendorProbe"
              checked={Boolean(draft.enable_vendor_probe)}
              onChange={(e) =>
                updateConfigField(
                  "enable_vendor_probe",
                  e.currentTarget.checked,
                  "ctrl:cfgEnableVendorProbe",
                  false
                )
              }
            />
            <span class="md-switch" aria-hidden="true">
              <span class="md-thumb" />
            </span>
          </label>
        </article>

        <article class="md-card" id="cardServiceFilters">
          <div class="card-header">
            <h3 class="card-title">{t("card_service_filters")}</h3>
          </div>

          <div class="md-field">
            <label class="md-block-label" htmlFor="cfgExtraDaemons">
              {t("label_extra_daemons")}
            </label>
            <ChipInput
              id="cfgExtraDaemons"
              values={draft.extra_daemons}
              normalizer={normalizeExtraDaemonToken}
              placeholder={t("chip_input_add_ph")}
              onChange={(next) =>
                updateConfigField("extra_daemons", next, "ctrl:cfgExtraDaemons", false)
              }
            />
          </div>

          <div class="md-field">
            <label class="md-block-label" htmlFor="cfgIgnoredFailures">
              {t("label_ignored_failures")}
            </label>
            <ChipInput
              id="cfgIgnoredFailures"
              values={draft.ignored_failures}
              normalizer={normalizeIgnoredFailureToken}
              placeholder={t("chip_input_add_ph")}
              onChange={(next) =>
                updateConfigField("ignored_failures", next, "ctrl:cfgIgnoredFailures", false)
              }
            />
          </div>
        </article>
      </div>

      <article class="md-card">
        <div class="card-header">
          <h3 class="card-title">{t("card_timing_fps")}</h3>
        </div>

        <Md3Slider
          id="cfgFps"
          valBadgeId="valFps"
          label={t("label_fps")}
          value={draft.fps}
          displayValue={`${draft.fps} FPS`}
          min={15}
          max={120}
          step={5}
          defaultValue={DEFAULT_CONFIG.fps}
          onInputValue={(v) => updateConfigField("fps", v, "ctrl:cfgFps", true)}
          onCommitValue={(v) => updateConfigField("fps", v, "ctrl:cfgFps", false)}
          onDragCancel={(initialVal) =>
            rollbackCancelledDrag({ ...draftConfigSignal.peek(), fps: initialVal })
          }
        />

        <Md3Slider
          id="cfgPreviewSpeed"
          valBadgeId="valPreviewSpeed"
          label={t("label_preview_speed")}
          value={draft.preview_speed}
          displayValue={`${formatPreviewSpeed(draft.preview_speed)}x`}
          min={0.5}
          max={8.0}
          step={0.5}
          defaultValue={DEFAULT_CONFIG.preview_speed}
          onInputValue={(v) => updateConfigField("preview_speed", v, "ctrl:cfgPreviewSpeed", true)}
          onCommitValue={(v) =>
            updateConfigField("preview_speed", v, "ctrl:cfgPreviewSpeed", false)
          }
          onDragCancel={(initialVal) =>
            rollbackCancelledDrag({ ...draftConfigSignal.peek(), preview_speed: initialVal })
          }
        />

        <Md3Slider
          id="cfgKeepFinished"
          valBadgeId="valKeepFinished"
          label={t("label_keep_finished")}
          value={draft.keep_finished_ms}
          displayValue={`${draft.keep_finished_ms} ms`}
          min={400}
          max={5000}
          step={200}
          defaultValue={DEFAULT_CONFIG.keep_finished_ms}
          onInputValue={(v) =>
            updateConfigField("keep_finished_ms", v, "ctrl:cfgKeepFinished", true)
          }
          onCommitValue={(v) =>
            updateConfigField("keep_finished_ms", v, "ctrl:cfgKeepFinished", false)
          }
          onDragCancel={(initialVal) =>
            rollbackCancelledDrag({ ...draftConfigSignal.peek(), keep_finished_ms: initialVal })
          }
        />

        <Md3Slider
          id="cfgHideShorter"
          valBadgeId="valHideShorter"
          label={t("label_hide_shorter")}
          value={draft.hide_shorter_ms}
          displayValue={`${draft.hide_shorter_ms} ms`}
          min={50}
          max={1500}
          step={50}
          defaultValue={DEFAULT_CONFIG.hide_shorter_ms}
          onInputValue={(v) =>
            updateConfigField("hide_shorter_ms", v, "ctrl:cfgHideShorter", true)
          }
          onCommitValue={(v) =>
            updateConfigField("hide_shorter_ms", v, "ctrl:cfgHideShorter", false)
          }
          onDragCancel={(initialVal) =>
            rollbackCancelledDrag({ ...draftConfigSignal.peek(), hide_shorter_ms: initialVal })
          }
        />

        <Md3Slider
          id="cfgKeepFinal"
          valBadgeId="valKeepFinal"
          label={t("label_keep_final")}
          value={draft.keep_final_ms}
          displayValue={`${draft.keep_final_ms} ms`}
          min={500}
          max={6000}
          step={250}
          defaultValue={DEFAULT_CONFIG.keep_final_ms}
          onInputValue={(v) => updateConfigField("keep_final_ms", v, "ctrl:cfgKeepFinal", true)}
          onCommitValue={(v) => updateConfigField("keep_final_ms", v, "ctrl:cfgKeepFinal", false)}
          onDragCancel={(initialVal) =>
            rollbackCancelledDrag({ ...draftConfigSignal.peek(), keep_final_ms: initialVal })
          }
        />

        <Md3Slider
          id="cfgWaitDm"
          valBadgeId="valWaitDm"
          label={t("label_wait_dm")}
          value={draft.wait_dm_ms}
          displayValue={`${draft.wait_dm_ms} ms`}
          min={0}
          max={15000}
          step={500}
          defaultValue={DEFAULT_CONFIG.wait_dm_ms}
          onInputValue={(v) => updateConfigField("wait_dm_ms", v, "ctrl:cfgWaitDm", true)}
          onCommitValue={(v) => updateConfigField("wait_dm_ms", v, "ctrl:cfgWaitDm", false)}
          onDragCancel={(initialVal) =>
            rollbackCancelledDrag({ ...draftConfigSignal.peek(), wait_dm_ms: initialVal })
          }
        />

        <div class="adaptive-inputs">
          <BoundedNumberInput
            id="cfgSfWait"
            label={t("label_sf_wait")}
            value={draft.sf_wait_seconds}
            min={10}
            max={90}
            fallback={DEFAULT_CONFIG.sf_wait_seconds}
            onInputValue={(v) => updateConfigField("sf_wait_seconds", v, "ctrl:cfgSfWait", true)}
            onCommitValue={(v, changed) => {
              if (changed) updateConfigField("sf_wait_seconds", v, "ctrl:cfgSfWait", false);
              else clearActiveEditSession();
            }}
          />

          <BoundedNumberInput
            id="cfgMaxLive"
            label={t("label_max_live")}
            value={draft.max_live_seconds}
            min={20}
            max={300}
            fallback={DEFAULT_CONFIG.max_live_seconds}
            onInputValue={(v) => updateConfigField("max_live_seconds", v, "ctrl:cfgMaxLive", true)}
            onCommitValue={(v, changed) => {
              if (changed) updateConfigField("max_live_seconds", v, "ctrl:cfgMaxLive", false);
              else clearActiveEditSession();
            }}
          />
        </div>
      </article>
    </Fragment>
  );
}
