import {
  formatConfidenceMeta,
  formatMsDuration,
  formatSourceLabel,
  isNodeFailureIgnored,
  resolveIgnoreToken,
  selectedBootNodeSignal,
  toggleIgnoredFailureForNode,
} from "../core/boot-report-service";
import { langSignal, t } from "../core/i18n";
import { prefersReducedMotion } from "../core/motion";
import { activeTabSignal, bootReportSignal, setActiveTab } from "../state/appStore";
import { locateSnapshotNode } from "../state/simulatorStore";
import { draftConfigSignal } from "../state/configStore";
import { Md3Modal } from "../components/Md3Modal";

export function NodeDetailModal() {
  void langSignal.value;
  const selected = selectedBootNodeSignal.value;
  const report = bootReportSignal.value;
  const ignoredList = selected ? draftConfigSignal.value.ignored_failures : [];
  const node = selected?.node || null;
  const confMeta = node ? formatConfidenceMeta(node.confidence) : null;
  const ignoreToken = node?.failed ? resolveIgnoreToken(node) : "";
  const alreadyIgnored = node?.failed ? isNodeFailureIgnored(node, ignoredList) : false;

  const close = () => {
    selectedBootNodeSignal.value = null;
  };

  const locate = () => {
    if (!node || !report || !locateSnapshotNode(report, node)) return;
    close();
    setActiveTab("panel-display");
    // The display tab can still be waiting for its first deferred mount.
    requestAnimationFrame(() => {
      if (activeTabSignal.peek() !== "panel-display") return;
      const timeline = document.getElementById("simSnapshotBar");
      const stage = document.getElementById("tuiSimStage");
      if (!timeline || !stage) return;
      document.getElementById("simTimelineScrubber")?.focus({ preventScroll: true });
      const panel = document.getElementById("panel-display");
      if (!panel) return;
      const offsetWithin = (el: HTMLElement, root: HTMLElement): number => {
        let top = 0;
        let cur: Element | null = el;
        while (cur && cur !== root && cur instanceof HTMLElement) {
          top += cur.offsetTop;
          cur = cur.offsetParent;
        }
        return top;
      };
      const pane = stage.closest<HTMLElement>(".md-sticky-pane");
      const paneOverflowY = pane ? getComputedStyle(pane).overflowY : "";
      const scroller =
        pane && (paneOverflowY === "auto" || paneOverflowY === "scroll") ? pane : panel;
      const mainTop = panel.parentElement?.getBoundingClientRect().top || 0;
      const scrollerViewportTop =
        scroller === panel ? mainTop : mainTop + offsetWithin(scroller, panel);
      const bannerBottom = document.getElementById("topBannerStack")?.getBoundingClientRect().bottom || 0;
      const dock = document.querySelector(".md-save-dock.visible") ||
        (window.innerWidth < 768 ? document.querySelector(".md-nav-bar") : null);
      const dockTop = dock?.getBoundingClientRect().top || window.innerHeight;
      const visibleTop = Math.max(0, bannerBottom - scrollerViewportTop);
      const visibleBottom = Math.min(scroller.clientHeight, dockTop - scrollerViewportTop);
      const row = document.getElementById("simScrubRow");
      const reveal = row ? row.scrollHeight - row.clientHeight : 0;
      const timelineTop = offsetWithin(timeline, scroller) - scroller.scrollTop;
      const stageBottom = offsetWithin(stage, scroller) + stage.offsetHeight + reveal - scroller.scrollTop;
      if (timelineTop < visibleTop || stageBottom > visibleBottom) {
        timeline.scrollIntoView({
          block: "start",
          behavior: prefersReducedMotion() ? "auto" : "smooth",
        });
      }
    });
  };

  return (
    <Md3Modal
      id="nodeDetailModal"
      open={Boolean(node)}
      onClose={close}
      labelledBy="ndLabel"
      sheetClass="nd-modal-sheet"
      triggerEl={selected?.triggerEl}
    >
      <div class="save-modal-head">
        <div class="nd-title-wrap">
          <h3 class="save-modal-title" id="ndLabel">
            {node ? node.label || node.unit || "--" : "--"}
          </h3>
          <code class="nd-unit-code" id="ndUnit">
            {node?.unit || "--"}
          </code>
        </div>
        <button
          type="button"
          class="md-icon-btn"
          id="btnNodeModalClose"
          aria-label={t("btn_close")}
          onClick={close}
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
          >
            <line x1="18" y1="6" x2="6" y2="18" />
            <line x1="6" y1="6" x2="18" y2="18" />
          </svg>
        </button>
      </div>

      <div class="nd-meta-grid">
        <div class="nd-meta-cell">
          <span class="info-key">{t("nd_stage")}</span>
          <strong class="info-val" id="ndStage">
            {node?.stage === "stage1" ? "Stage 1" : "Stage 2"}
          </strong>
        </div>
        <div class="nd-meta-cell">
          <span class="info-key">{t("nd_parent")}</span>
          <strong class="info-val" id="ndParent">
            {node?.parent || "--"}
          </strong>
        </div>
        <div class="nd-meta-cell">
          <span class="info-key">{t("nd_window")}</span>
          <strong class="info-val tabular" id="ndWindow">
            {node
              ? `${formatMsDuration(node.started_ms)} → ${formatMsDuration(node.finished_ms)}`
              : "--"}
          </strong>
        </div>
        <div class="nd-meta-cell">
          <span class="info-key">{t("nd_duration")}</span>
          <strong class="info-val tabular" id="ndDuration">
            {node ? formatMsDuration(node.duration_ms) : "--"}
          </strong>
        </div>
      </div>

      <div
        class="nd-provenance-box"
        id="ndProvenanceBox"
        data-confidence={node?.confidence || "synthetic"}
      >
        <div class="nd-prov-badges">
          <span class="md-chip" id="ndSourceBadge">
            {node ? formatSourceLabel(node.source) : "--"}
          </span>
          <span
            class={confMeta ? `status-pill ${confMeta.pillClass}` : "status-pill ok"}
            id="ndConfidenceBadge"
          >
            {confMeta?.label || "--"}
          </span>
        </div>
        <p class="nd-prov-desc" id="ndConfidenceDesc">
          {confMeta?.desc || "--"}
        </p>
      </div>

      <div
        class={node?.failed ? "nd-failure-wrap" : "nd-failure-wrap hidden"}
        id="ndFailureWrap"
      >
        <span class="info-key">{t("nd_failure_reason")}</span>
        <strong class="nd-failure-text" id="ndFailureReason">
          {node?.failed ? node.failure_reason || "--" : "--"}
        </strong>
        {node?.failed && ignoreToken ? (
          <button
            type="button"
            class="md-btn md-btn-tonal md-btn-compact nd-ignore-btn"
            id="btnNodeIgnoreFailure"
            onClick={() => toggleIgnoredFailureForNode(node)}
          >
            {t(alreadyIgnored ? "nd_btn_unignore_failure" : "nd_btn_ignore_failure")}
          </button>
        ) : null}
      </div>

      <div>
        <span class="info-key">{t("nd_evidence")}</span>
        <pre class="md-code-block nd-evidence-box" id="ndEvidence">
          {node?.evidence || "--"}
        </pre>
      </div>
      {node && report?.nodes?.length && report.total_ms > 0 ? (
        <button type="button" class="md-btn md-btn-filled" id="btnLocateNode" onClick={locate}>
          {t("nd_locate")}
        </button>
      ) : null}
    </Md3Modal>
  );
}
