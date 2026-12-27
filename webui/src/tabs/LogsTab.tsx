import { Fragment } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { clearPendingChipDrafts, suppressNextChipBlur } from "../core/chip-utils";
import { DEFAULT_CONFIG, GITHUB_REPO_URL } from "../core/constants";
import { langSignal, t } from "../core/i18n";
import {
  clearBootLog,
  copyBootLog,
  copyTomlPreview,
  exportDiagnosticLogs,
  loadBootLog,
  openExternalUrl,
  parseLogLines,
} from "../core/logs-service";
import { activeTabSignal, bootLogTextSignal, showToast } from "../state/appStore";
import {
  hasPreservedColorsComputed,
  replaceDraftConfig,
  tomlPreviewComputed,
} from "../state/configStore";

export function LogsTab() {
  void langSignal.value;
  const rawLogText = bootLogTextSignal.value;
  const tomlPreview = tomlPreviewComputed.value;
  const hasPreservedColors = hasPreservedColorsComputed.value;

  const [confirmReset, setConfirmReset] = useState(false);
  const resetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (resetTimerRef.current !== null) {
        clearTimeout(resetTimerRef.current);
      }
    };
  }, []);

  const clearConfirm = () => {
    if (resetTimerRef.current !== null) {
      clearTimeout(resetTimerRef.current);
      resetTimerRef.current = null;
    }
    setConfirmReset(false);
  };

  const active = activeTabSignal.value === "panel-logs";
  useEffect(() => {
    if (!active) clearConfirm();
  }, [active]);

  const handleResetDefaults = () => {
    if (!confirmReset) {
      setConfirmReset(true);
      showToast(t("toast_reset_confirm_hint"));
      if (resetTimerRef.current !== null) {
        clearTimeout(resetTimerRef.current);
      }
      resetTimerRef.current = setTimeout(() => {
        resetTimerRef.current = null;
        setConfirmReset(false);
      }, 3000);
      return;
    }
    clearConfirm();
    clearPendingChipDrafts();
    replaceDraftConfig(DEFAULT_CONFIG, {
      recordUndo: true,
      sessionKey: "reset",
      external: true,
    });
    showToast(t("toast_reset"));
  };

  const parsedLines = parseLogLines(rawLogText);

  return (
    <Fragment>
      <article class="md-card">
        <div class="card-header card-header-wrap">
          <h3 class="card-title">{t("card_logs")}</h3>
          <div class="card-header-actions">
            <button
              type="button"
              class="md-btn md-btn-outlined md-btn-compact"
              id="btnCopyBootLog"
              onClick={() => {
                void copyBootLog();
              }}
            >
              <svg
                class="md-icon"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"
              >
                <rect x="9" y="9" width="13" height="13" rx="2" />
                <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
              </svg>
              <span>{t("btn_copy_code")}</span>
            </button>
            <button
              type="button"
              class="md-btn md-btn-outlined md-btn-compact"
              id="btnClearBootLog"
              onClick={() => {
                void clearBootLog();
              }}
            >
              {t("btn_clear_log")}
            </button>
            <button
              type="button"
              class="md-btn md-btn-tonal md-btn-compact"
              id="btnRefreshLog"
              onClick={async () => {
                const ok = await loadBootLog();
                if (ok) showToast(t("toast_log_refreshed"));
              }}
            >
              {t("btn_refresh_log")}
            </button>
          </div>
        </div>
        <p class="md-hint">{t("hint_logs")}</p>
        <pre class="md-code-block" id="bootLogBox">
          {parsedLines.length === 0 ? (
            <span class="log-empty-msg">{t("log_empty")}</span>
          ) : (
            parsedLines.map((line, idx) => (
              <Fragment key={idx}>
                <span class={line.level ? `log-line ${line.level}` : "log-line"}>
                  {line.ts ? (
                    <Fragment>
                      <span class="log-ts">{line.ts}</span>
                      <span class="log-msg">{line.msg}</span>
                    </Fragment>
                  ) : (
                    line.raw
                  )}
                </span>
                {idx < parsedLines.length - 1 ? "\n" : null}
              </Fragment>
            ))
          )}
        </pre>
        <div class="log-card-actions">
          <button
            type="button"
            class="md-btn md-btn-filled"
            id="btnExportLog"
            onClick={(e) => {
              void exportDiagnosticLogs(e.currentTarget);
            }}
          >
            <svg
              class="md-icon"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
              <polyline points="7 10 12 15 17 10" />
              <line x1="12" y1="15" x2="12" y2="3" />
            </svg>
            <span>{t("btn_export_log")}</span>
          </button>
          <button
            type="button"
            class="md-btn md-btn-outlined"
            id="btnLogsOpenGithub"
            onClick={() => {
              void openExternalUrl(GITHUB_REPO_URL);
            }}
          >
            <svg class="md-icon" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12" />
            </svg>
            <span>{t("btn_open_repo")}</span>
          </button>
        </div>
      </article>

      <article class="md-card">
        <div class="card-header card-header-wrap">
          <div class="card-title-group">
            <h3 class="card-title">{t("card_toml")}</h3>
            <span
              class={
                hasPreservedColors
                  ? "md-chip preserved-colors-chip"
                  : "md-chip preserved-colors-chip hidden"
              }
              id="tomlColorsPreservedBadge"
            >
              {t("badge_colors_preserved")}
            </span>
          </div>
          <div class="card-header-actions">
            <button
              type="button"
              class="md-btn md-btn-outlined md-btn-compact"
              id="btnCopyToml"
              onClick={() => {
                void copyTomlPreview();
              }}
            >
              <svg
                class="md-icon"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"
              >
                <rect x="9" y="9" width="13" height="13" rx="2" />
                <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
              </svg>
              <span>{t("btn_copy_code")}</span>
            </button>
            <button
              type="button"
              class="md-btn md-btn-outlined md-btn-compact"
              id="btnResetDefaults"
              data-confirming={confirmReset ? "1" : undefined}
              onPointerDown={() => {
                if (confirmReset) {
                  suppressNextChipBlur();
                }
              }}
              onClick={handleResetDefaults}
            >
              {t(confirmReset ? "btn_reset_confirm" : "btn_reset")}
            </button>
          </div>
        </div>
        <pre class="md-code-block" id="tomlPreviewBox">
          {tomlPreview}
        </pre>
      </article>
    </Fragment>
  );
}
