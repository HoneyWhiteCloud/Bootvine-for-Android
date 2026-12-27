import { useLayoutEffect } from "preact/hooks";
import { langSignal, t } from "../core/i18n";
import {
  browserPreviewBannerActiveSignal,
  buildNoticeDismissedSignal,
  buildVerdictSignal,
  isNativeBridgeSignal,
} from "../state/appStore";
import { buildVerifyController } from "../state/buildVerify";

export function TopBannerStack() {
  void langSignal.value;
  const isNative = isNativeBridgeSignal.value;
  const previewBannerActive = browserPreviewBannerActiveSignal.value;
  const verdict = buildVerdictSignal.value;
  const dismissed = buildNoticeDismissedSignal.value;

  useLayoutEffect(() => {
    buildVerifyController.renderBanner();
  }, [verdict, dismissed, previewBannerActive, isNative, langSignal.value]);

  return (
    <div class="top-banner-stack is-empty" id="topBannerStack">
      {__ENABLE_BROWSER_DEMO__ && !isNative && previewBannerActive ? (
        <div class="demo-banner" id="demoBanner" role="status">
          {t("demo_banner")}
        </div>
      ) : null}
      <div
        class="build-notice-banner hidden"
        id="buildNoticeBanner"
        role="status"
        aria-live="polite"
      >
        <svg
          class="build-notice-icon"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path d="M12 9v4" />
          <path d="M12 17h.01" />
          <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
        </svg>
        <span class="build-notice-text" id="buildNoticeText" />
        <button
          type="button"
          class="build-notice-close"
          id="btnBuildNoticeClose"
          aria-label={t("build_notice_close")}
          title={t("build_notice_close")}
          onClick={() => buildVerifyController.dismissBanner()}
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2.1"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <line x1="18" y1="6" x2="6" y2="18" />
            <line x1="6" y1="6" x2="18" y2="18" />
          </svg>
        </button>
      </div>
    </div>
  );
}
