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
import { draftConfigSignal } from "../state/configStore";
import { Md3Modal } from "../components/Md3Modal";

export function NodeDetailModal() {
  void langSignal.value;
  const selected = selectedBootNodeSignal.value;
  const ignoredList = draftConfigSignal.value.ignored_failures;
  const node = selected?.node || null;
  const confMeta = node ? formatConfidenceMeta(node.confidence) : null;
  const ignoreToken = node?.failed ? resolveIgnoreToken(node) : "";
  const alreadyIgnored = node?.failed ? isNodeFailureIgnored(node, ignoredList) : false;

  const close = () => {
    selectedBootNodeSignal.value = null;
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
          aria-label="Close"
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
    </Md3Modal>
  );
}
