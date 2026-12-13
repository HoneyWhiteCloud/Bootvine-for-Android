(() => {
  "use strict";

  const UI = (window.BootvineUI = window.BootvineUI || {});
  const { MODULE_DIR, BIN_PATH, ENABLE_BROWSER_DEMO } = UI.constants;
  const { state } = UI;
  const { t, execRootWithTimeout, parseJsonFromStdout, showToast, copyTextToClipboard } = UI.bridge;

  let nodeFilter = "all";
  let nodeSearchQuery = "";

  function formatMsDuration(ms) {
    const val = Math.max(0, Number(ms) || 0);
    if (val >= 1000) return `${(val / 1000).toFixed(2)}s`;
    return `${Math.round(val)}ms`;
  }

  function formatSourceLabel(source) {
    const map = {
      kmsg: "src_kmsg",
      "ksud-kmsg": "src_ksud_kmsg",
      phoenix: "src_phoenix",
      bootprof: "src_bootprof",
      "boot-kpi": "src_boot_kpi",
      "boot-progress": "src_boot_progress",
      logcat: "src_logcat",
      "boottime-prop": "src_boottime_prop",
      fallback: "src_fallback",
    };
    return t(map[source] || "src_fallback");
  }

  function formatConfidenceMeta(conf) {
    switch (conf) {
      case "exact":
        return { label: t("conf_exact"), desc: t("conf_desc_exact"), pillClass: "ok" };
      case "inferred":
        return { label: t("conf_inferred"), desc: t("conf_desc_inferred"), pillClass: "ok" };
      case "shared-window":
        return { label: t("conf_shared_window"), desc: t("conf_desc_shared_window"), pillClass: "degraded" };
      default:
        return { label: t("conf_synthetic"), desc: t("conf_desc_synthetic"), pillClass: "degraded" };
    }
  }

  function openNodeDetailModal(node) {
    if (!node) return;
    const modal = document.getElementById("nodeDetailModal");
    if (!modal) return;
    const confMeta = formatConfidenceMeta(node.confidence);
    document.getElementById("ndLabel").textContent = node.label || node.unit || "--";
    document.getElementById("ndUnit").textContent = node.unit || "--";
    document.getElementById("ndStage").textContent = node.stage === "stage1" ? "Stage 1" : "Stage 2";
    document.getElementById("ndParent").textContent = node.parent || "--";
    document.getElementById("ndWindow").textContent =
      `${formatMsDuration(node.started_ms)} → ${formatMsDuration(node.finished_ms)}`;
    document.getElementById("ndDuration").textContent = formatMsDuration(node.duration_ms);

    const provBox = document.getElementById("ndProvenanceBox");
    provBox.dataset.confidence = node.confidence || "synthetic";
    document.getElementById("ndSourceBadge").textContent = formatSourceLabel(node.source);
    const confBadge = document.getElementById("ndConfidenceBadge");
    confBadge.className = `status-pill ${confMeta.pillClass}`;
    confBadge.textContent = confMeta.label;
    document.getElementById("ndConfidenceDesc").textContent = confMeta.desc;

    const failWrap = document.getElementById("ndFailureWrap");
    if (node.failed) {
      failWrap.classList.remove("hidden");
      document.getElementById("ndFailureReason").textContent = node.failure_reason || "--";
    } else {
      failWrap.classList.add("hidden");
    }
    document.getElementById("ndEvidence").textContent = node.evidence || "--";
    modal.classList.remove("hidden");
  }

  function closeNodeDetailModal() {
    const modal = document.getElementById("nodeDetailModal");
    if (modal) modal.classList.add("hidden");
  }

  function renderBootNodesList(report) {
    const listEl = document.getElementById("repNodesList");
    const countEl = document.getElementById("repNodesCount");
    if (!listEl || !countEl) return;

    const allNodes = Array.isArray(report?.nodes) ? report.nodes : [];
    const query = nodeSearchQuery.trim().toLowerCase();
    const filtered = allNodes.filter((node) => {
      if (nodeFilter === "stage1" && node.stage !== "stage1") return false;
      if (nodeFilter === "stage2" && node.stage !== "stage2") return false;
      if (nodeFilter === "module" && !node.is_root_module) return false;
      if (nodeFilter === "failed" && !node.failed) return false;
      if (!query) return true;
      const hay = `${node.label} ${node.unit} ${node.source} ${formatSourceLabel(node.source)}`.toLowerCase();
      return hay.includes(query);
    });

    countEl.textContent = String(filtered.length);
    if (filtered.length === 0) {
      const empty = document.createElement("div");
      empty.className = "rep-empty-state";
      empty.textContent = t("rep_nodes_empty");
      listEl.replaceChildren(empty);
      return;
    }

    const frag = document.createDocumentFragment();
    for (const node of filtered) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "rep-node-btn";
      const confMeta = formatConfidenceMeta(node.confidence);

      const top = document.createElement("div");
      top.className = "rep-node-top";
      const label = document.createElement("span");
      label.className = "rep-node-label";
      label.textContent = node.label || node.unit || "--";
      const dur = document.createElement("span");
      dur.className = "rep-node-dur tabular";
      dur.textContent = formatMsDuration(node.duration_ms);
      top.append(label, dur);

      const meta = document.createElement("div");
      meta.className = "rep-node-meta";

      const stTag = document.createElement("span");
      stTag.className = "rep-tag";
      stTag.textContent = node.stage === "stage1" ? "Stage 1" : "Stage 2";
      meta.appendChild(stTag);

      const srcTag = document.createElement("span");
      srcTag.className = "rep-tag";
      srcTag.textContent = formatSourceLabel(node.source);
      meta.appendChild(srcTag);

      const confTag = document.createElement("span");
      confTag.className = `rep-tag conf-${node.confidence || "synthetic"}`;
      confTag.textContent = confMeta.label;
      meta.appendChild(confTag);

      if (node.failed) {
        const failTag = document.createElement("span");
        failTag.className = "rep-tag is-fail";
        failTag.textContent = t("rep_filter_fail");
        meta.appendChild(failTag);
      }

      btn.append(top, meta);
      btn.addEventListener("click", () => openNodeDetailModal(node));
      frag.appendChild(btn);
    }
    listEl.replaceChildren(frag);
  }

  function renderBootReport(report) {
    state.currentBootReport = report;
    const rawTotalMs = Math.max(0, Number(report.total_ms) || 0);
    const s1Ms = Math.max(0, Number(report.stage1_ms) || 0);
    const s2Ms = Math.max(0, Number(report.stage2_ms) || 0);
    const hasDuration = rawTotalMs > 0 && s1Ms + s2Ms > 0;
    const s1Pct = hasDuration
      ? Math.max(0, Math.min(100, Math.round((s1Ms / rawTotalMs) * 100)))
      : 0;
    const s2Pct = hasDuration && s2Ms > 0 ? Math.max(0, 100 - s1Pct) : 0;

    document.getElementById("repTotalTime").textContent = formatMsDuration(report.total_ms);
    document.getElementById("repCaptureBadge").textContent =
      report.capture_mode === "live-tmpfs" ? t("rep_cap_live") : t("rep_cap_reconstructed");
    document.getElementById("repSummaryText").textContent = t("rep_summary_tpl", {
      s1: formatMsDuration(s1Ms),
      u1: report.stage1_units ?? 0,
      s2: formatMsDuration(s2Ms),
      u2: report.stage2_units ?? 0,
      fails: report.failure_count ?? 0,
    });

    const seg1El = document.getElementById("repStage1Seg");
    const seg2El = document.getElementById("repStage2Seg");
    seg1El.style.width = `${s1Pct}%`;
    seg2El.style.width = `${s2Pct}%`;
    seg1El.classList.toggle("is-empty", s1Pct <= 0);
    seg2El.classList.toggle("is-empty", s2Pct <= 0);
    document.getElementById("repStage1Stat").textContent = t("rep_stage1_stat", {
      dur: formatMsDuration(s1Ms),
      pct: s1Pct,
    });
    document.getElementById("repStage2Stat").textContent = t("rep_stage2_stat", {
      dur: formatMsDuration(s2Ms),
      pct: s2Pct,
    });

    const msWrap = document.getElementById("repMilestones");
    const msFrag = document.createDocumentFragment();
    for (const ms of report.milestones || []) {
      const pill = document.createElement("span");
      pill.className = "rep-ms-pill tabular";
      const nameSpan = document.createElement("span");
      nameSpan.textContent = t(`rep_ms_${ms.id}`);
      const timeStrong = document.createElement("strong");
      timeStrong.textContent = formatMsDuration(ms.at_ms);
      pill.append(nameSpan, timeStrong);
      msFrag.appendChild(pill);
    }
    msWrap.replaceChildren(msFrag);

    const failCard = document.getElementById("repFailureCard");
    if (report.first_failure) {
      const ff = report.first_failure;
      failCard.classList.remove("hidden");
      document.getElementById("repFailAtPill").textContent = formatMsDuration(ff.at_ms);
      document.getElementById("repFailUnit").textContent = ff.label || ff.unit;
      document.getElementById("repFailStage").textContent = ff.stage === "stage1" ? "Stage 1" : "Stage 2";
      document.getElementById("repFailReason").textContent = ff.reason;
      document.getElementById("repFailLog").textContent = ff.log_line;
    } else {
      failCard.classList.add("hidden");
    }

    const slowList = document.getElementById("repSlowList");
    const slowTasks = Array.isArray(report.slow_tasks) ? report.slow_tasks : [];
    document.getElementById("repSlowCount").textContent = String(slowTasks.length);
    if (slowTasks.length === 0) {
      const empty = document.createElement("div");
      empty.className = "rep-empty-state";
      empty.textContent = t("rep_slow_empty");
      slowList.replaceChildren(empty);
    } else {
      const slowDurations = slowTasks.map((task) => Math.max(0, Number(task.duration_ms) || 0));
      const maxSlow = Math.max(1, ...slowDurations);
      const frag = document.createDocumentFragment();
      for (const [idx, task] of slowTasks.entries()) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "rep-slow-btn";
        const confMeta = formatConfidenceMeta(task.confidence);
        const taskMs = slowDurations[idx];
        const pct = Math.max(6, Math.min(100, Math.round((taskMs / maxSlow) * 100)));

        const top = document.createElement("div");
        top.className = "rep-slow-top";
        const label = document.createElement("span");
        label.className = "rep-slow-label";
        label.textContent = task.label || task.unit || "--";
        const dur = document.createElement("span");
        dur.className = "rep-slow-dur tabular";
        dur.textContent = formatMsDuration(taskMs);
        top.append(label, dur);

        const barBg = document.createElement("div");
        barBg.className = "rep-slow-bar-bg";
        const barFill = document.createElement("span");
        barFill.className = "rep-slow-bar-fill";
        barFill.style.width = `${pct}%`;
        barBg.appendChild(barFill);

        const meta = document.createElement("div");
        meta.className = "rep-slow-meta";
        const stTag = document.createElement("span");
        stTag.className = "rep-tag";
        stTag.textContent = task.stage === "stage1" ? "Stage 1" : "Stage 2";
        const srcTag = document.createElement("span");
        srcTag.className = "rep-tag";
        srcTag.textContent = formatSourceLabel(task.source);
        const confTag = document.createElement("span");
        confTag.className = `rep-tag conf-${task.confidence || "synthetic"}`;
        confTag.textContent = confMeta.label;
        meta.append(stTag, srcTag, confTag);

        btn.append(top, barBg, meta);
        btn.addEventListener("click", () => openNodeDetailModal(task));
        frag.appendChild(btn);
      }
      slowList.replaceChildren(frag);
    }

    renderBootNodesList(report);
  }

  let reportLoadSeq = 0;
  let reportLoadInFlight = 0;

  async function loadBootReport({ forceReconstruct = false } = {}) {
    const seq = (reportLoadSeq += 1);
    const refreshBtn = document.getElementById("btnRefreshReport");
    reportLoadInFlight += 1;
    if (refreshBtn) refreshBtn.disabled = true;

    try {
      if (!state.isNativeBridge) {
        /* @DEMO_START */
        if (ENABLE_BROWSER_DEMO && UI.demo) {
          if (seq !== reportLoadSeq) return false;
          renderBootReport(UI.demo.buildDemoBootReport(state.config));
          return true;
        }
        /* @DEMO_END */
        return false;
      }
      const flag = forceReconstruct ? " --reconstruct" : "";
      const res = await execRootWithTimeout(
        `"${BIN_PATH}" --mode report-json${flag} --module-dir "${MODULE_DIR}"`,
        4500
      );
      if (seq !== reportLoadSeq) return false;
      const parsed = res.errno === 0 ? parseJsonFromStdout(res.stdout) : null;
      if (parsed) {
        renderBootReport(parsed);
        return true;
      }
      return false;
    } finally {
      reportLoadInFlight = Math.max(0, reportLoadInFlight - 1);
      if (refreshBtn) refreshBtn.disabled = reportLoadInFlight > 0;
    }
  }

  async function copyBootReportSummary() {
    const r = state.currentBootReport;
    if (!r) return;
    const lines = [
      t("rep_copy_header"),
      `${r.host || "--"} · ${r.system || "--"} · ${r.kernel || "--"}`,
      `${t("rep_eyebrow")}: ${formatMsDuration(r.total_ms)} (Stage 1 ${formatMsDuration(r.stage1_ms)} / Stage 2 ${formatMsDuration(r.stage2_ms)})`,
      `Mode: ${r.capture_mode || "--"} | Failures: ${r.failure_count ?? 0}`,
      "--- Slowest Reliable Tasks ---",
      ...(r.slow_tasks || []).map(
        (n) => `- ${n.label || n.unit || "--"}: ${formatMsDuration(n.duration_ms)} [${n.stage || "--"}, ${n.source || "--"}/${n.confidence || "--"}]`
      ),
    ];
    if (r.first_failure) {
      lines.push(
        "--- First Failure ---",
        `${r.first_failure.label || r.first_failure.unit || "--"} @ ${formatMsDuration(r.first_failure.at_ms)}: ${r.first_failure.reason || "--"}`
      );
    }
    const text = lines.join("\n");
    const ok = await copyTextToClipboard(text);
    showToast(t(ok ? "toast_rep_copied" : "toast_copy_err"));
  }

  function bindBootReportUi() {
    document.getElementById("btnRefreshReport")?.addEventListener("click", async () => {
      if (reportLoadInFlight > 0) return;
      const ok = await loadBootReport({ forceReconstruct: true });
      showToast(t(ok ? "toast_rep_refreshed" : "toast_rep_refresh_err"));
    });
    document.getElementById("btnCopyBootSummary")?.addEventListener("click", copyBootReportSummary);
    document.getElementById("btnInspectFirstFailure")?.addEventListener("click", () => {
      const ff = state.currentBootReport?.first_failure;
      if (!ff) return;
      const failures = state.currentBootReport?.nodes || [];
      const matched =
        failures.find((n) => n.failed && n.unit === ff.unit && n.stage === ff.stage) ||
        failures.find((n) => n.failed && n.unit === ff.unit) ||
        failures.find((n) => n.unit === ff.unit);
      if (matched) {
        openNodeDetailModal(matched);
      } else {
        openNodeDetailModal({
          unit: ff.unit,
          label: ff.label,
          stage: ff.stage,
          parent: "--",
          is_root_module: false,
          failed: true,
          started_ms: ff.at_ms,
          finished_ms: ff.at_ms,
          duration_ms: 0,
          source: ff.stage === "stage1" ? "kmsg" : "logcat",
          confidence: "synthetic",
          failure_reason: ff.reason,
          evidence: ff.log_line,
        });
      }
    });
    document.querySelectorAll("#repNodeFilterBar .md-filter-chip").forEach((chip) => {
      chip.addEventListener("click", () => {
        nodeFilter = chip.dataset.filter || "all";
        document.querySelectorAll("#repNodeFilterBar .md-filter-chip").forEach((b) => {
          b.classList.toggle("active", b === chip);
        });
        if (state.currentBootReport) renderBootNodesList(state.currentBootReport);
      });
    });
    document.getElementById("repNodeSearch")?.addEventListener("input", (e) => {
      nodeSearchQuery = e.target.value || "";
      if (state.currentBootReport) renderBootNodesList(state.currentBootReport);
    });
    document.getElementById("btnNodeModalClose")?.addEventListener("click", closeNodeDetailModal);
    document.getElementById("nodeDetailModal")?.addEventListener("click", (e) => {
      if (e.target === e.currentTarget) closeNodeDetailModal();
    });
  }

  UI.bootReport = {
    renderBootReport,
    loadBootReport,
    closeNodeDetailModal,
    bindBootReportUi,
  };
})();
