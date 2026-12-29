import { Fragment } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import {
  bootBaselineSignal,
  clearBootBaseline,
  computeDeltaBadge,
  copyBootReportSummary,
  filterAndSortBootNodes,
  formatConfidenceMeta,
  formatMsDuration,
  formatSourceLabel,
  isSameAsBaseline,
  loadBootReport,
  type NodeFilter,
  type NodeSortMode,
  openNodeDetail,
  reportLoadingSignal,
  resolveFailureModalNode,
  saveBootBaseline,
} from "../core/boot-report-service";
import { langSignal, t } from "../core/i18n";
import { bootReportSignal, showToast } from "../state/appStore";

const COLLAPSED_NODE_COUNT = 30;
const FILTER_DEFS: Array<{ id: NodeFilter; labelKey: string }> = [
  { id: "all", labelKey: "rep_filter_all" },
  { id: "stage1", labelKey: "rep_filter_s1" },
  { id: "stage2", labelKey: "rep_filter_s2" },
  { id: "module", labelKey: "rep_filter_mod" },
  { id: "failed", labelKey: "rep_filter_fail" },
];

export function ReportTab() {
  void langSignal.value;
  const report = bootReportSignal.value;
  const baseline = bootBaselineSignal.value;
  const isLoading = reportLoadingSignal.value;

  const [filter, setFilter] = useState<NodeFilter>("all");
  const [sortMode, setSortMode] = useState<NodeSortMode>("order");
  const [searchQuery, setSearchQuery] = useState("");
  const [expandedAll, setExpandedAll] = useState(false);
  const [isNarrowViewport, setIsNarrowViewport] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth < 840 : true
  );
  const nodesRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    // The wide-screen explorer scrolls independently of the report.
    if (nodesRef.current) nodesRef.current.scrollTop = 0;
  }, [filter, searchQuery, sortMode, report]);

  const lastBootIdRef = useRef("");

  const curBootId = String(report?.boot_id ?? "");
  useEffect(() => {
    if (curBootId !== lastBootIdRef.current) {
      lastBootIdRef.current = curBootId;
      setExpandedAll(false);
    }
  }, [curBootId]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    let resizeTimer: ReturnType<typeof setTimeout> | null = null;
    const onResize = () => {
      if (resizeTimer !== null) clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        resizeTimer = null;
        const nextNarrow = window.innerWidth < 840;
        setIsNarrowViewport((prev) => (prev === nextNarrow ? prev : nextNarrow));
      }, 120);
    };
    window.addEventListener("resize", onResize, { passive: true });
    return () => {
      if (resizeTimer !== null) clearTimeout(resizeTimer);
      window.removeEventListener("resize", onResize);
    };
  }, []);

  const rawTotalMs = Math.max(0, Number(report?.total_ms) || 0);
  const s1Ms = Math.max(0, Number(report?.stage1_ms) || 0);
  const s2Ms = Math.max(0, Number(report?.stage2_ms) || 0);
  const hasDuration = Boolean(report && rawTotalMs > 0 && s1Ms + s2Ms > 0);
  const s1Pct = hasDuration
    ? Math.max(0, Math.min(100, Math.round((s1Ms / rawTotalMs) * 100)))
    : 0;
  const s2Pct = hasDuration && s2Ms > 0 ? Math.max(0, 100 - s1Pct) : 0;

  const sameBaseline = Boolean(report && baseline && isSameAsBaseline(report, baseline));
  const showDeltas = Boolean(report && baseline && !sameBaseline);
  const totalDelta = showDeltas && baseline ? computeDeltaBadge(rawTotalMs, baseline.total_ms) : null;
  const s1Delta = showDeltas && baseline ? computeDeltaBadge(s1Ms, baseline.stage1_ms) : null;
  const s2Delta = showDeltas && baseline ? computeDeltaBadge(s2Ms, baseline.stage2_ms) : null;

  const milestones = report?.milestones || [];
  const firstFailure = report?.first_failure || null;
  const slowTasks = Array.isArray(report?.slow_tasks) ? report.slow_tasks : [];
  const slowDurations = slowTasks.map((task) => Math.max(0, Number(task.duration_ms) || 0));
  const maxSlow = Math.max(1, ...slowDurations);

  const allNodes = Array.isArray(report?.nodes) ? report.nodes : [];
  const sortedNodes = filterAndSortBootNodes(allNodes, filter, sortMode, searchQuery);
  const canCollapseToggle =
    isNarrowViewport &&
    filter === "all" &&
    !searchQuery.trim() &&
    sortedNodes.length > COLLAPSED_NODE_COUNT;
  const shouldCollapse = canCollapseToggle && !expandedAll;
  const visibleNodes = shouldCollapse ? sortedNodes.slice(0, COLLAPSED_NODE_COUNT) : sortedNodes;
  const totalMsForBar = Math.max(1, rawTotalMs);

  const handleRefresh = async () => {
    if (reportLoadingSignal.peek()) return;
    const ok = await loadBootReport({ forceReconstruct: true });
    showToast(t(ok ? "toast_rep_refreshed" : "toast_rep_refresh_err"));
  };

  return (
    <Fragment>
      <article class="md-card md-hero-card" id="bootReportHeroCard" data-tier="full">
        <div class="hero-top">
          <div class="hero-copy">
            <span class="hero-eyebrow">{t("rep_eyebrow")}</span>
            <div class="rep-headline-row">
              <h2 class="hero-headline tabular" id="repTotalTime">
                {report ? formatMsDuration(report.total_ms) : "--"}
              </h2>
              <span
                class={
                  totalDelta
                    ? `rep-delta-badge tabular ${totalDelta.variant}`
                    : "rep-delta-badge tabular hidden"
                }
                id="repTotalDelta"
              >
                {totalDelta?.text || ""}
              </span>
              <span
                class={sameBaseline ? "rep-baseline-tag" : "rep-baseline-tag hidden"}
                id="repBaselineActiveTag"
              >
                {t("rep_badge_is_baseline")}
              </span>
            </div>
            {report && (
              <span
                class="hero-subchip"
                id="repCaptureBadge"
                title={report.capture_mode === "live-tmpfs" ? "/dev/bootvine-report.json" : undefined}
              >
                {t(report.capture_mode === "live-tmpfs" ? "rep_cap_live" : "rep_cap_reconstructed")}
              </span>
            )}
          </div>
          <div class="hero-badge-icon" aria-hidden="true">
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
            >
              <circle cx="12" cy="13" r="8" />
              <path d="M12 9v4l2.5 2.5" />
              <path d="M9 2h6" />
            </svg>
          </div>
        </div>

        <p class="hero-summary" id="repSummaryText" role="status">
          {report
            ? t("rep_summary_tpl", {
                u1: report.stage1_units ?? 0,
                u2: report.stage2_units ?? 0,
                fails: report.failure_count ?? 0,
              })
            : t(isLoading ? "rep_loading" : "rep_unavailable")}
        </p>

        <div class="rep-stage-wrap" hidden={!report}>
          <div class="rep-stage-bar" aria-hidden="true">
            <span
              class={s1Pct <= 0 && report ? "rep-stage-seg seg-s1 is-empty" : "rep-stage-seg seg-s1"}
              id="repStage1Seg"
              style={`width: ${report ? s1Pct : 50}%`}
            />
            <span
              class={s2Pct <= 0 && report ? "rep-stage-seg seg-s2 is-empty" : "rep-stage-seg seg-s2"}
              id="repStage2Seg"
              style={`width: ${report ? s2Pct : 50}%`}
            />
          </div>
          <div class="rep-stage-stats">
            <div class="rep-stage-stat-wrap">
              <span class="rep-stage-stat tabular" id="repStage1Stat">
                {report
                  ? t("rep_stage1_stat", { dur: formatMsDuration(s1Ms), pct: s1Pct })
                  : "Stage 1: --"}
              </span>
              <span
                class={
                  s1Delta
                    ? `rep-delta-badge rep-delta-sm tabular ${s1Delta.variant}`
                    : "rep-delta-badge rep-delta-sm tabular hidden"
                }
                id="repStage1Delta"
              >
                {s1Delta?.text || ""}
              </span>
            </div>
            <div class="rep-stage-stat-wrap">
              <span class="rep-stage-stat rep-stage-stat-s2 tabular" id="repStage2Stat">
                {report
                  ? t("rep_stage2_stat", { dur: formatMsDuration(s2Ms), pct: s2Pct })
                  : "Stage 2: --"}
              </span>
              <span
                class={
                  s2Delta
                    ? `rep-delta-badge rep-delta-sm tabular ${s2Delta.variant}`
                    : "rep-delta-badge rep-delta-sm tabular hidden"
                }
                id="repStage2Delta"
              >
                {s2Delta?.text || ""}
              </span>
            </div>
          </div>
        </div>

        <div class="rep-milestone-strip" id="repMilestones">
          {milestones.map((ms) => (
            <span key={`${ms.id}:${ms.at_ms}`} class="rep-ms-pill tabular">
              <span>{t(`rep_ms_${ms.id}`)}</span>
              <strong>{formatMsDuration(ms.at_ms)}</strong>
            </span>
          ))}
        </div>

        <div class="hero-actions">
          <button
            type="button"
            class="md-btn md-btn-filled"
            id="btnRefreshReport"
            disabled={isLoading}
            onClick={() => {
              void handleRefresh();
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
            >
              <path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
              <path d="M3 3v5h5" />
              <path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16" />
              <path d="M16 16h5v5" />
            </svg>
            <span>{t(isLoading ? "rep_loading" : "rep_btn_refresh")}</span>
          </button>
          <button
            type="button"
            class="md-btn md-btn-outlined"
            id="btnCopyBootSummary"
            disabled={!report}
            onClick={() => {
              void copyBootReportSummary();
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
            >
              <rect x="9" y="9" width="13" height="13" rx="2" />
              <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
            </svg>
            <span>{t("rep_btn_copy")}</span>
          </button>
          <button
            type="button"
            class="md-btn md-btn-outlined"
            id="btnPinBaseline"
            disabled={!report || sameBaseline}
            onClick={() => {
              showToast(t(saveBootBaseline(report) ? "toast_baseline_pinned" : "toast_baseline_error"));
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
              <path d="M12 17v5" />
              <path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z" />
            </svg>
            <span id="btnPinBaselineLabel">
              {t(baseline ? "rep_btn_update_baseline" : "rep_btn_pin_baseline")}
            </span>
          </button>
          <button
            type="button"
            class={baseline ? "md-btn md-btn-outlined" : "md-btn md-btn-outlined hidden"}
            id="btnClearBaseline"
            onClick={() => {
              showToast(t(clearBootBaseline() ? "toast_baseline_cleared" : "toast_baseline_error"));
            }}
          >
            {t("rep_btn_clear_baseline")}
          </button>
        </div>
      </article>

      <article
        class={firstFailure ? "md-card rep-failure-card" : "md-card rep-failure-card hidden"}
        id="repFailureCard"
      >
        <div class="card-header">
          <h3 class="card-title">{t("rep_fail_title")}</h3>
          <span class="status-pill fail tabular" id="repFailAtPill">
            {firstFailure ? formatMsDuration(firstFailure.at_ms) : "--"}
          </span>
        </div>
        <button
          type="button"
          class="rep-fail-btn"
          id="btnInspectFirstFailure"
          onClick={(e) => {
            if (!firstFailure) return;
            const node = resolveFailureModalNode(firstFailure, allNodes);
            openNodeDetail(node, e.currentTarget);
          }}
        >
          <div class="rep-fail-head">
            <strong class="rep-fail-unit" id="repFailUnit">
              {firstFailure ? firstFailure.label || firstFailure.unit : "--"}
            </strong>
            <span class="rep-fail-stage" id="repFailStage">
              {firstFailure
                ? firstFailure.stage === "stage1"
                  ? "Stage 1"
                  : "Stage 2"
                : "--"}
            </span>
          </div>
          <p class="rep-fail-reason" id="repFailReason">
            {firstFailure?.reason || "--"}
          </p>
          <code class="rep-fail-log" id="repFailLog">
            {firstFailure?.log_line || "--"}
          </code>
        </button>
      </article>

      <article class="md-card" id="repSlowCard">
        <div class="card-header">
          <div class="card-title-group">
            <h3 class="card-title">{t("rep_slow_title")}</h3>
            <p class="card-subtitle">{t("rep_slow_hint")}</p>
          </div>
          <span class="md-chip tabular" id="repSlowCount">
            {slowTasks.length}
          </span>
        </div>
        <div class="rep-slow-list" id="repSlowList">
          {slowTasks.length === 0 ? (
            <div class="rep-empty-state">{t("rep_slow_empty")}</div>
          ) : (
            slowTasks.map((task, idx) => {
              const confMeta = formatConfidenceMeta(task.confidence);
              const taskMs = slowDurations[idx];
              const pct = Math.max(6, Math.min(100, Math.round((taskMs / maxSlow) * 100)));
              return (
                <button
                  key={`${task.unit}:${task.started_ms}:${idx}`}
                  type="button"
                  class="rep-slow-btn"
                  onClick={(e) => openNodeDetail(task, e.currentTarget)}
                >
                  <div class="rep-slow-top">
                    <span class="rep-slow-label">{task.label || task.unit || "--"}</span>
                    <span class="rep-slow-dur tabular">{formatMsDuration(taskMs)}</span>
                  </div>
                  <div class="rep-slow-bar-bg">
                    <span class="rep-slow-bar-fill" style={`width: ${pct}%`} />
                  </div>
                  <div class="rep-slow-meta">
                    <span class="rep-tag">
                      {task.stage === "stage1" ? "Stage 1" : "Stage 2"}
                    </span>
                    <span class="rep-tag">{formatSourceLabel(task.source)}</span>
                    <span class={`rep-tag conf-${task.confidence || "synthetic"}`}>
                      {confMeta.label}
                    </span>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </article>

      <article class="md-card" id="repNodesCard">
        <div class="card-header">
          <h3 class="card-title">{t("rep_nodes_title")}</h3>
          <span class="md-chip tabular" id="repNodesCount">
            {sortedNodes.length}
          </span>
        </div>
        <div class="rep-filter-bar" id="repNodeFilterBar" role="group">
          {FILTER_DEFS.map((item) => {
            const active = filter === item.id;
            return (
              <button
                key={item.id}
                type="button"
                class={active ? "md-filter-chip active" : "md-filter-chip"}
                data-filter={item.id}
                aria-pressed={active ? "true" : "false"}
                onClick={() => setFilter(item.id)}
              >
                {t(item.labelKey)}
              </button>
            );
          })}
        </div>
        <div class="rep-sort-bar" id="repNodeSortBar" role="group">
          <span class="rep-sort-label">{t("rep_sort_label")}</span>
          <button
            type="button"
            class={sortMode === "order" ? "rep-sort-chip active" : "rep-sort-chip"}
            data-sort="order"
            aria-pressed={sortMode === "order" ? "true" : "false"}
            onClick={() => setSortMode("order")}
          >
            {t("rep_sort_order")}
          </button>
          <button
            type="button"
            class={sortMode === "duration" ? "rep-sort-chip active" : "rep-sort-chip"}
            data-sort="duration"
            aria-pressed={sortMode === "duration" ? "true" : "false"}
            onClick={() => setSortMode("duration")}
          >
            {t("rep_sort_duration")}
          </button>
        </div>
        <input
          type="search"
          class="md-input rep-search-input"
          id="repNodeSearch"
          value={searchQuery}
          aria-label={t("rep_search_ph")}
          placeholder={t("rep_search_ph")}
          onInput={(e) => setSearchQuery(e.currentTarget.value)}
        />
        <div ref={nodesRef} class="rep-nodes-list" id="repNodesList">
          {sortedNodes.length === 0 ? (
            <div class="rep-empty-state">{t("rep_nodes_empty")}</div>
          ) : (
            <Fragment>
              {visibleNodes.map((node, idx) => {
                const confMeta = formatConfidenceMeta(node.confidence);
                const startPct = Math.max(
                  0,
                  Math.min(98, ((Number(node.started_ms) || 0) / totalMsForBar) * 100)
                );
                const widthPct = Math.max(
                  2,
                  Math.min(100 - startPct, ((Number(node.duration_ms) || 0) / totalMsForBar) * 100)
                );
                const fillState = node.failed
                  ? "is-fail"
                  : node.stage === "stage1"
                    ? "is-s1"
                    : "is-s2";
                return (
                  <button
                    key={`${node.unit}:${node.stage}:${node.started_ms}:${idx}`}
                    type="button"
                    class="rep-node-btn"
                    onClick={(e) => openNodeDetail(node, e.currentTarget)}
                  >
                    <div class="rep-node-top">
                      <span class="rep-node-label">{node.label || node.unit || "--"}</span>
                      <span class="rep-node-dur tabular">
                        {formatMsDuration(node.duration_ms)}
                      </span>
                    </div>
                    <div class="rep-node-win-track" aria-hidden="true">
                      <span
                        class={`rep-node-win-fill ${fillState}`}
                        style={`left: ${startPct.toFixed(1)}%; width: ${widthPct.toFixed(1)}%`}
                      />
                    </div>
                    <div class="rep-node-meta">
                      <span class="rep-tag">
                        {node.stage === "stage1" ? "Stage 1" : "Stage 2"}
                      </span>
                      <span class="rep-tag">{formatSourceLabel(node.source)}</span>
                      <span class={`rep-tag conf-${node.confidence || "synthetic"}`}>
                        {confMeta.label}
                      </span>
                      {node.failed ? (
                        <span class="rep-tag is-fail">{t("rep_filter_fail")}</span>
                      ) : null}
                    </div>
                  </button>
                );
              })}
              {canCollapseToggle ? (
                <button
                  type="button"
                  class="md-btn md-btn-outlined rep-expand-nodes-btn"
                  aria-expanded={expandedAll}
                  onClick={(e) => {
                    const keyboard = e.detail === 0;
                    setExpandedAll(!expandedAll);
                    if (keyboard && !expandedAll) {
                      requestAnimationFrame(() => {
                        nodesRef.current?.querySelectorAll<HTMLButtonElement>(".rep-node-btn")[COLLAPSED_NODE_COUNT]?.focus();
                      });
                    }
                  }}
                >
                  {expandedAll
                    ? t("sim_mini_collapse")
                    : t("rep_btn_expand_nodes", { n: sortedNodes.length })}
                </button>
              ) : null}
            </Fragment>
          )}
        </div>
      </article>
    </Fragment>
  );
}
