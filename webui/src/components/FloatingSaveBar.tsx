import { useLayoutEffect } from "preact/hooks";
import { suppressNextChipBlur } from "../core/chip-utils";
import { langSignal, t } from "../core/i18n";
import { syncDirtyHistoryGuard } from "../core/overlay-history";
import { showToast } from "../state/appStore";
import {
  changedFieldCountComputed,
  isDirtyComputed,
  isSavingSignal,
  saveConfigToDevice,
  undoConfig,
} from "../state/configStore";

export function FloatingSaveBar() {
  void langSignal.value;
  const isDirty = isDirtyComputed.value;
  const changedCount = changedFieldCountComputed.value;
  const isSaving = isSavingSignal.value;

  const visible = isDirty || isSaving;
  useLayoutEffect(() => {
    if (typeof document !== "undefined" && document.body) {
      document.body.classList.toggle("has-save-dock", visible);
    }
    syncDirtyHistoryGuard(isDirty);
  }, [isDirty, visible]);

  const label = isDirty
    ? t("save_prompt_count", { n: Math.max(1, changedCount) })
    : t("save_prompt");

  return (
    <div
      class={visible ? "md-save-dock visible" : "md-save-dock"}
      id="saveBar"
      inert={!visible}
      aria-hidden={!visible}
      aria-busy={isSaving}
    >
      <div class="md-save-dock-inner">
        <span class="save-label" id="saveBarLabel">
          {isSaving ? t("save_busy") : label}
        </span>
        <div class="save-dock-actions">
          <button
            type="button"
            class="md-btn md-btn-tonal md-btn-compact"
            id="btnUndoConfig"
            disabled={!isDirty || isSaving}
            onPointerDown={() => suppressNextChipBlur()}
            onClick={() => {
              if (undoConfig()) {
                showToast(t("toast_undone"));
              }
            }}
          >
            <svg
              class="md-icon"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2.1"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <path d="M9 14 4 9l5-5" />
              <path d="M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5a5.5 5.5 0 0 1-5.5 5.5H11" />
            </svg>
            <span>{t("btn_undo")}</span>
          </button>
          <button
            type="button"
            class="md-btn md-btn-filled md-btn-compact"
            id="btnSaveConfig"
            disabled={!isDirty || isSaving}
            onClick={() => {
              void saveConfigToDevice();
            }}
          >
            <svg
              class="md-icon"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2.2"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <path d="M20 6 9 17l-5-5" />
            </svg>
            <span>{t("btn_save")}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
