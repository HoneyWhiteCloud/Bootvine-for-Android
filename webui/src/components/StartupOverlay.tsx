import { GITHUB_ISSUES_URL } from "../core/constants";
import { t } from "../core/i18n";
import { exportDiagnosticLogs, openExternalUrl } from "../core/logs-service";
import { startupOverlayPhaseSignal } from "../state/appStore";

export function StartupOverlay() {
  const phase = startupOverlayPhaseSignal.value;
  if (phase === "hidden") return null;

  const showTimeoutPanel = phase === "timeout" || phase === "stalled";
  const cls = [
    "md-startup-overlay",
    phase === "dismissing" ? "dismissing" : "",
    phase === "stalled" ? "stalled" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div class={cls} id="startupOverlay" role="status" aria-live="polite">
      <div class="startup-content">
        <div class="startup-spinner-badge" aria-hidden="true">
          <svg class="md3-circular-progress" viewBox="0 0 48 48">
            <circle
              class="md3-progress-track"
              cx="24"
              cy="24"
              r="20"
              fill="none"
              stroke-width="4.2"
            />
            <circle
              class="md3-progress-arc"
              cx="24"
              cy="24"
              r="20"
              fill="none"
              stroke-width="4.2"
              stroke-linecap="round"
            />
          </svg>
          <svg
            class="md3-loader-glyph"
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
        <h2 class="startup-title">{t("loading_title")}</h2>
        <p class="startup-status" id="startupStatusText">
          {t("loading_status")}
        </p>

        <div
          class={showTimeoutPanel ? "startup-timeout-panel" : "startup-timeout-panel hidden"}
          id="startupTimeoutPanel"
        >
          <p class="startup-timeout-msg">{t("loading_timeout_msg")}</p>
          <div class="startup-timeout-actions">
            <button
              type="button"
              class="md-btn md-btn-filled"
              id="btnStartupExportLog"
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
              class="md-btn md-btn-tonal"
              id="btnStartupOpenGithub"
              onClick={() => {
                void openExternalUrl(GITHUB_ISSUES_URL);
              }}
            >
              <svg class="md-icon" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <path d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12" />
              </svg>
              <span>{t("btn_open_github_issue")}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
