import { Component, Fragment } from "preact";
import { normalizeExtraDaemonToken, normalizeIgnoredFailureToken } from "../core/chip-utils";
import { langSignal, t } from "../core/i18n";
import { draftConfigSignal, updateConfigField } from "../state/configStore";
import { ChipInput } from "./ChipInput";

class RuntimeStrategyCardHost extends Component {
  shouldComponentUpdate(): boolean {
    return false;
  }

  render() {
    return (
      <article class="md-card">
        <div class="card-header card-header-wrap">
          <h3 class="card-title" data-i18n="card_core_strategy">
            核心运行策略与数据源
          </h3>
          <button
            type="button"
            class="md-btn md-btn-outlined md-btn-compact"
            id="btnResetRuntimeDefaults"
            data-i18n="btn_reset_section"
          >
            恢复本页默认
          </button>
        </div>

        <label class="md-switch-row" htmlFor="cfgEnabledOnBoot">
          <div class="switch-text">
            <strong data-i18n="toggle_boot_title" />
            <span data-i18n="toggle_boot_desc" />
          </div>
          <input type="checkbox" id="cfgEnabledOnBoot" defaultChecked />
          <span class="md-switch" aria-hidden="true">
            <span class="md-thumb" />
          </span>
        </label>

        <div class="md-field">
          <label class="md-block-label" htmlFor="cfgEditionMode" data-i18n="label_edition_mode" />
          <select id="cfgEditionMode" class="md-select">
            <option value="auto" data-i18n="ed_auto" />
            <option value="full" data-i18n="ed_full" />
            <option value="advanced" data-i18n="ed_advanced" />
            <option value="basic" data-i18n="ed_basic" />
          </select>
        </div>

        <label class="md-switch-row" htmlFor="cfgEnableKmsg">
          <div class="switch-text">
            <strong data-i18n="toggle_kmsg_title" />
            <span data-i18n="toggle_kmsg_desc" />
          </div>
          <input type="checkbox" id="cfgEnableKmsg" defaultChecked />
          <span class="md-switch" aria-hidden="true">
            <span class="md-thumb" />
          </span>
        </label>

        <label class="md-switch-row" htmlFor="cfgEnableLogcat">
          <div class="switch-text">
            <strong data-i18n="toggle_logcat_title" />
            <span data-i18n="toggle_logcat_desc" />
          </div>
          <input type="checkbox" id="cfgEnableLogcat" defaultChecked />
          <span class="md-switch" aria-hidden="true">
            <span class="md-thumb" />
          </span>
        </label>

        <label class="md-switch-row" htmlFor="cfgEnableVendorProbe">
          <div class="switch-text">
            <strong data-i18n="toggle_probe_title" />
            <span data-i18n="toggle_probe_desc" />
          </div>
          <input type="checkbox" id="cfgEnableVendorProbe" defaultChecked />
          <span class="md-switch" aria-hidden="true">
            <span class="md-thumb" />
          </span>
        </label>
      </article>
    );
  }
}

class RuntimeTimingCardHost extends Component {
  shouldComponentUpdate(): boolean {
    return false;
  }

  render() {
    return (
      <article class="md-card">
        <div class="card-header">
          <h3 class="card-title" data-i18n="card_timing_fps">
            帧率、预览倍速与时间阈值
          </h3>
        </div>

        <div class="md-field">
          <div class="md-field-head">
            <label htmlFor="cfgFps" data-i18n="label_fps" />
            <span class="md-val-badge tabular" id="valFps">
              60 FPS
            </span>
          </div>
          <input
            type="range"
            class="md-slider"
            id="cfgFps"
            min="15"
            max="120"
            step="5"
            defaultValue="60"
          />
        </div>

        <div class="md-field">
          <div class="md-field-head">
            <label htmlFor="cfgPreviewSpeed" data-i18n="label_preview_speed" />
            <span class="md-val-badge tabular" id="valPreviewSpeed">
              2.5x
            </span>
          </div>
          <input
            type="range"
            class="md-slider"
            id="cfgPreviewSpeed"
            min="0.5"
            max="8.0"
            step="0.5"
            defaultValue="2.5"
          />
        </div>

        <div class="md-field">
          <div class="md-field-head">
            <label htmlFor="cfgKeepFinished" data-i18n="label_keep_finished" />
            <span class="md-val-badge tabular" id="valKeepFinished">
              1600 ms
            </span>
          </div>
          <input
            type="range"
            class="md-slider"
            id="cfgKeepFinished"
            min="400"
            max="5000"
            step="200"
            defaultValue="1600"
          />
        </div>

        <div class="md-field">
          <div class="md-field-head">
            <label htmlFor="cfgHideShorter" data-i18n="label_hide_shorter" />
            <span class="md-val-badge tabular" id="valHideShorter">
              250 ms
            </span>
          </div>
          <input
            type="range"
            class="md-slider"
            id="cfgHideShorter"
            min="50"
            max="1500"
            step="50"
            defaultValue="250"
          />
        </div>

        <div class="md-field">
          <div class="md-field-head">
            <label htmlFor="cfgKeepFinal" data-i18n="label_keep_final" />
            <span class="md-val-badge tabular" id="valKeepFinal">
              2000 ms
            </span>
          </div>
          <input
            type="range"
            class="md-slider"
            id="cfgKeepFinal"
            min="500"
            max="6000"
            step="250"
            defaultValue="2000"
          />
        </div>

        <div class="adaptive-inputs">
          <div class="md-input-box">
            <label htmlFor="cfgSfWait" data-i18n="label_sf_wait" />
            <input
              type="number"
              class="md-input tabular"
              id="cfgSfWait"
              min="10"
              max="90"
              defaultValue="35"
            />
          </div>
          <div class="md-input-box">
            <label htmlFor="cfgMaxLive" data-i18n="label_max_live" />
            <input
              type="number"
              class="md-input tabular"
              id="cfgMaxLive"
              min="20"
              max="300"
              defaultValue="90"
            />
          </div>
        </div>
      </article>
    );
  }
}

function ServiceFiltersCard() {
  void langSignal.value;
  const draft = draftConfigSignal.value;

  return (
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
  );
}

export function LegacyRuntimeTabHost() {
  return (
    <Fragment>
      <div class="md-col-stack">
        <RuntimeStrategyCardHost />
        <ServiceFiltersCard />
      </div>
      <RuntimeTimingCardHost />
    </Fragment>
  );
}
