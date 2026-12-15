(() => {
  "use strict";

  const UI = (window.BootvineUI = window.BootvineUI || {});
  const { MODULE_DIR, BIN_PATH, CONFIG_PATH, LOG_PATH, STARTUP_TIMEOUT_MS, ENABLE_BROWSER_DEMO, DEFAULT_CONFIG } =
    UI.constants;
  const { state, bridge, theme, bootReport, logs, nav, sim } = UI;
  const {
    saveUiPrefs,
    recordDiagEvent,
    activeLang,
    t,
    detectNativeBridge,
    execRootWithTimeout,
    sleepMs,
    parseJsonFromStdout,
    showToast,
    copyTextToClipboard,
    utf8ToBase64,
    shQuote,
    clampInt,
    clampFloat,
    normalizeOrientation,
    formatPreviewSpeed,
    extractColorsTomlSections,
    serializeConfigToToml,
  } = bridge;

  function tierLabel(tierId) {
    if (tierId === "full") return t("tier_full");
    if (tierId === "advanced") return t("tier_advanced");
    if (tierId === "basic") return t("tier_basic");
    return t("tier_unsupported");
  }

  function subtitleTierLabel(tierId) {
    if (tierId === "full") return t("sub_tier_full");
    if (tierId === "advanced") return t("sub_tier_advanced");
    if (tierId === "basic") return t("sub_tier_basic");
    return t("sub_tier_unsupported");
  }

  function localizeCheckItem(item, meta) {
    const id = item.id;
    const ok = Boolean(item.supported);
    switch (id) {
      case "arch_arm64":
        return { name: t("chk_arch_arm64"), detail: t("chk_arch_arm64_d", { arch: meta.arch || "aarch64" }) };
      case "sdk_supported": {
        const description = meta.sdk_int
          ? t(meta.sdk_int >= 31 ? "chk_sdk_blast" : "chk_sdk_legacy", { rel: meta.android_release || "?", sdk: meta.sdk_int })
          : t("chk_sdk_unknown");
        return {
          name: t("chk_sdk_supported"),
          detail: [description, meta.sdk_diagnostics].filter(Boolean).join(" · "),
        };
      }
      case "surface_host_deps":
        return { name: t("chk_surface_host_deps"), detail: item.detail };
      case "root_early_exec":
        return { name: t("chk_root_early_exec"), detail: `${meta.root_provider || "Root"} (${meta.selinux_mode || "Enforcing"})` };
      case "dev_kmsg_read":
        return { name: t("chk_dev_kmsg_read"), detail: `/dev/kmsg=${ok ? "OK" : "NO"} · printk.devkmsg=${meta.printk_devkmsg || "on"}` };
      case "printk_monotonic_ts":
        return { name: t("chk_printk_monotonic_ts"), detail: ok ? t("chk_printk_ts_ok") : t("chk_printk_ts_no") };
      case "ksu_kernel_hooks":
        return { name: t("chk_ksu_kernel_hooks"), detail: ok ? t("chk_ksu_ok") : t("chk_ksu_no") };
      case "tmpfs_log_ramdisk":
        return { name: t("chk_tmpfs_log_ramdisk"), detail: t("chk_tmpfs_d") };
      case "vendor_boot_probe":
        return {
          name: t("chk_vendor_boot_probe"),
          detail: meta.vendor_probe_id === "none" ? t("probe_none") : meta.vendor_probe_name,
        };
      case "aosp_boot_progress":
        return { name: t("chk_aosp_boot_progress"), detail: ok ? t("chk_aosp_ok") : t("chk_aosp_no") };
      case "framework_logcat_timing":
        return { name: t("chk_framework_logcat_timing"), detail: ok ? t("chk_logcat_ok") : t("chk_logcat_no") };
      case "boottime_properties":
        return { name: t("chk_boottime_properties"), detail: t("chk_boottime_d", { n: meta.boottime_count ?? 0 }) };
      case "nerd_font_asset":
        return { name: t("chk_nerd_font_asset"), detail: ok ? t("chk_font_ok") : t("chk_font_no") };
      default:
        return { name: item.name, detail: item.detail };
    }
  }

  function buildLocalizedSummaries(report) {
    const hwId = report.hardware_tier || "full";
    const effId = report.effective_tier || "full";
    const hwName = tierLabel(hwId);
    const effName = tierLabel(effId);
    const hasVendor = report.meta?.vendor_probe_id && report.meta.vendor_probe_id !== "none";

    let hwSum = t("sum_hw_unsup");
    if (hwId === "full") hwSum = hasVendor ? t("sum_hw_full_vendor") : t("sum_hw_full_aosp");
    else if (hwId === "advanced") hwSum = t("sum_hw_adv");
    else if (hwId === "basic") hwSum = t("sum_hw_basic");

    const enabledOnBoot =
      report.config && typeof report.config.enabled_on_boot === "boolean"
        ? report.config.enabled_on_boot
        : Boolean(state.savedConfig?.enabled_on_boot);
    let effSum = hwSum;
    if (hwId !== "unsupported") {
      if (!enabledOnBoot) {
        effSum = t("sum_eff_paused", { hw: hwName, eff: effName });
      } else if (effId === hwId) {
        effSum = `${t("sum_eff_max", { hw: hwName })} ${hwSum}`;
      } else {
        effSum = t("sum_eff_limited", { hw: hwName, eff: effName });
      }
    }
    return { hwName, effName, effSum };
  }

  UI.compat = { localizeCheckItem, buildLocalizedSummaries };

  const TIER_RANK = { unsupported: 0, basic: 1, advanced: 2, full: 3 };
  const RANK_TO_TIER = ["unsupported", "basic", "advanced", "full"];

  function computeEffectiveTierForConfig(hwTier, cfg) {
    const hwRank = TIER_RANK[hwTier] ?? TIER_RANK.full;
    if (hwRank === 0) return "unsupported";
    const mode = cfg?.edition_mode || "auto";
    let capRank = hwRank;
    if (mode === "basic") capRank = Math.min(capRank, TIER_RANK.basic);
    else if (mode === "advanced") capRank = Math.min(capRank, TIER_RANK.advanced);
    else if (mode === "full") capRank = Math.min(capRank, TIER_RANK.full);

    if (capRank >= TIER_RANK.full && !cfg?.enable_vendor_probe) {
      capRank = TIER_RANK.advanced;
    }
    if (capRank >= TIER_RANK.advanced && !cfg?.enable_kmsg && !cfg?.enable_logcat) {
      capRank = TIER_RANK.basic;
    }
    return RANK_TO_TIER[capRank] || "basic";
  }

  function syncTierStepperClasses(effectiveTier) {
    const cfgEdition = state.config?.edition_mode || "auto";
    document.querySelectorAll(".tier-stepper .tier-item[data-edition]").forEach((item) => {
      const ed = item.dataset.edition;
      item.classList.toggle("active", effectiveTier === ed);
      item.classList.toggle("is-configured", cfgEdition === ed);
      item.setAttribute("aria-pressed", String(cfgEdition === ed));
    });
  }

  function syncVerdictCardForConfiguredEdition() {
    if (!state.currentReport) return;
    const hwTier = state.currentReport.hardware_tier || "full";
    const nextEffective = state.isDirty
      ? computeEffectiveTierForConfig(hwTier, state.config)
      : state.currentReport.effective_tier || "full";
    const viewReport = state.isDirty
      ? {
          ...state.currentReport,
          effective_tier: nextEffective,
          config: { ...state.config },
        }
      : state.currentReport;
    const { hwName, effName, effSum } = buildLocalizedSummaries(viewReport);
    const verdictCard = document.getElementById("verdictCard");
    if (verdictCard) verdictCard.dataset.tier = nextEffective;
    const effLabel = document.getElementById("effectiveTierLabel");
    if (effLabel) effLabel.textContent = effName;
    const hwChip = document.getElementById("hardwareTierChip");
    if (hwChip) hwChip.textContent = `${t("hw_cap_prefix")}: ${hwName}`;
    const effSummary = document.getElementById("effectiveSummaryText");
    if (effSummary) effSummary.textContent = effSum;
    syncTierStepperClasses(nextEffective);
    const meta = state.currentReport.meta || {};
    const subEl = document.getElementById("headerDeviceSub");
    if (subEl) {
      subEl.textContent = `${meta.host_label || "Android"} · ${subtitleTierLabel(nextEffective)}`;
    }
  }

  function checkSortRank(item) {
    if (!item.supported && item.required) return 0;
    if (!item.supported) return 1;
    return 2;
  }

  function renderCheckCategory(containerId, countId, checks, meta, category) {
    const container = document.getElementById(containerId);
    const countEl = document.getElementById(countId);
    const filtered = checks.filter((item) => item.category === category);
    const supportedCount = filtered.filter((item) => item.supported).length;
    countEl.textContent = t("ready_ratio", { ok: supportedCount, total: filtered.length });

    const sorted = filtered
      .map((item, idx) => ({ item, idx }))
      .sort((a, b) => checkSortRank(a.item) - checkSortRank(b.item) || a.idx - b.idx)
      .map((entry) => entry.item);

    container.replaceChildren();
    for (const item of sorted) {
      const loc = localizeCheckItem(item, meta);
      const row = document.createElement("div");
      row.className = item.supported ? "check-row" : "check-row is-unmet";

      const main = document.createElement("div");
      main.className = "check-main";

      const title = document.createElement("div");
      title.className = "check-title";
      title.textContent = loc.name;

      if (item.required) {
        const req = document.createElement("span");
        req.className = "req-tag";
        req.textContent = t("pill_req");
        title.appendChild(req);
      }

      const detail = document.createElement("div");
      detail.className = "check-detail";
      detail.textContent = loc.detail;

      main.appendChild(title);
      main.appendChild(detail);

      const badge = document.createElement("span");
      if (item.supported) {
        badge.className = "status-pill ok";
        badge.textContent = t("pill_ok");
      } else if (item.required) {
        badge.className = "status-pill fail";
        badge.textContent = t("pill_fail");
      } else {
        badge.className = "status-pill degraded";
        badge.textContent = t("pill_degraded");
      }

      row.appendChild(main);
      row.appendChild(badge);
      container.appendChild(row);
    }

    const card = container.closest(".check-cat-card");
    const header = card ? card.querySelector(".card-header") : null;
    if (card && header) {
      const allSupported = filtered.length > 0 && supportedCount === filtered.length;
      if (allSupported) {
        card.classList.add("is-collapsible");
        header.setAttribute("role", "button");
        header.setAttribute("tabindex", "0");
        header.setAttribute("aria-controls", containerId);
        if (header.dataset.collapseBound !== "1") {
          header.dataset.collapseBound = "1";
          const toggleCollapse = () => {
            if (!card.classList.contains("is-collapsible")) return;
            const nextCollapsed = card.classList.toggle("is-collapsed");
            card.dataset.userCollapse = nextCollapsed ? "1" : "0";
            header.setAttribute("aria-expanded", String(!nextCollapsed));
          };
          header.addEventListener("click", toggleCollapse);
          header.addEventListener("keydown", (e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              toggleCollapse();
            }
          });
        }
        const shouldCollapse =
          card.dataset.userCollapse !== undefined ? card.dataset.userCollapse === "1" : true;
        card.classList.toggle("is-collapsed", shouldCollapse);
        header.setAttribute("aria-expanded", String(!shouldCollapse));
      } else {
        card.classList.remove("is-collapsible", "is-collapsed");
        header.removeAttribute("role");
        header.removeAttribute("tabindex");
        header.setAttribute("aria-expanded", "true");
      }
    }
  }

  function renderCompatReport(report) {
    state.currentReport = report;
    const meta = report.meta || {};
    const reportSeed = theme.normalizeHexColor(meta.monet_seed);
    if (reportSeed && reportSeed !== state.wallpaperSeedHex) {
      state.wallpaperSeedHex = reportSeed;
      if (!state.hostMonetTokens && state.uiPrefs.seedSource === "monet") {
        theme.applyMd3DynamicTheme();
      }
    }
    if (state.config.theme === "monet") {
      syncCanvasMonetPanel();
      refreshTomlPreview();
    } else {
      theme.syncMonetCanvasSwatch();
    }
    if (meta.module_version) {
      const pill = document.getElementById("moduleVersionPill");
      if (pill) pill.textContent = meta.module_version;
    }
    if (state.isNativeBridge) {
      if (UI.buildVerify && typeof UI.buildVerify.reconcileWithNativeMeta === "function") {
        UI.buildVerify.reconcileWithNativeMeta(meta);
      }
      const nativeCleanRelease =
        meta.build_official_sig === true &&
        meta.build_integrity_ok === true &&
        meta.build_status === "release" &&
        meta.build_channel === "release";
      if (!nativeCleanRelease && (!state.buildNotice || !state.buildNotice.visible)) {
        const fallbackKind = ["prerelease", "ci", "ci_unsigned"].includes(meta.build_status)
          ? meta.build_status
          : "local";
        const fallbackMeta =
          [meta.module_version, meta.build_commit]
            .filter((x) => typeof x === "string" && x.trim() && x.trim() !== "unknown")
            .join(" · ") || "local";
        state.buildNotice = { visible: true, kind: fallbackKind, meta: fallbackMeta };
        if (UI.buildVerify && typeof UI.buildVerify.renderBanner === "function") {
          UI.buildVerify.renderBanner();
        } else if (!state.buildNoticeDismissed) {
          const banner = document.getElementById("buildNoticeBanner");
          const textEl = document.getElementById("buildNoticeText");
          if (banner && textEl) {
            const keyMap = {
              ci: "build_notice_ci",
              ci_unsigned: "build_notice_ci_unsigned",
              prerelease: "build_notice_prerelease",
              local: "build_notice_local",
            };
            banner.dataset.kind = fallbackKind;
            textEl.textContent = t(keyMap[fallbackKind] || "build_notice_local", { meta: fallbackMeta });
            banner.classList.remove("hidden");
          }
        }
      }
    }
    syncVerdictCardForConfiguredEdition();

    document.getElementById("metaHost").textContent = meta.host_label || "--";
    document.getElementById("metaRom").textContent =
      `${meta.rom_label || "--"} (Android ${meta.android_release || "?"}, SDK ${meta.sdk_int || "?"})`;
    document.getElementById("metaKernel").textContent = meta.kernel_release || "--";
    document.getElementById("metaResolution").textContent = meta.display_resolution || "--";
    document.getElementById("metaRoot").textContent =
      `${meta.root_provider || "--"} · SELinux ${meta.selinux_mode || "--"}`;
    document.getElementById("metaVendorProbe").textContent =
      meta.vendor_probe_id === "none" ? t("probe_none") : meta.vendor_probe_name || "--";

    const checks = Array.isArray(report.checks) ? report.checks : [];
    const totalSupported = checks.filter((c) => c.supported).length;
    document.getElementById("probeSummaryTag").textContent = t("ready_ratio", {
      ok: totalSupported,
      total: checks.length,
    });

    renderCheckCategory("checkListSystem", "countSystem", checks, meta, "system");
    renderCheckCategory("checkListKernel", "countKernel", checks, meta, "kernel");
    renderCheckCategory("checkListDevice", "countDevice", checks, meta, "device");

    sim.sync();
  }

  function describeColumns(cols) {
    if (cols <= 60) return t("cols_large", { n: cols });
    if (cols <= 82) return t("cols_std", { n: cols });
    return t("cols_dense", { n: cols });
  }

  function refreshDynamicValueLabels() {
    const cfg = state.config;
    document.getElementById("valColumns").textContent = describeColumns(cfg.columns);
    document.getElementById("valLineHeight").textContent = `${cfg.line_height_percent}%`;
    document.getElementById("valBgOpacity").textContent =
      cfg.bg_opacity >= 100 ? t("opacity_pure") : t("opacity_semi", { n: cfg.bg_opacity });
    document.getElementById("valFadeMs").textContent = `${cfg.fade_out_ms} ms`;
    document.getElementById("valFps").textContent = `${cfg.fps} FPS`;
    document.getElementById("valPreviewSpeed").textContent = `${formatPreviewSpeed(cfg.preview_speed)}x`;
    document.getElementById("valKeepFinished").textContent = `${cfg.keep_finished_ms} ms`;
    document.getElementById("valHideShorter").textContent = `${cfg.hide_shorter_ms} ms`;
    document.getElementById("valKeepFinal").textContent = `${cfg.keep_final_ms} ms`;
    document.getElementById("valMaxTimelineRuns").textContent = t("runs_unit", { n: cfg.max_timeline_runs });
  }

  function normalizeConfigValues(rawCfg) {
    const src = rawCfg || {};
    return {
      ...DEFAULT_CONFIG,
      ...src,
      orientation: normalizeOrientation(src.orientation),
      keep_finished_ms: clampInt(src.keep_finished_ms, 0, 60000, DEFAULT_CONFIG.keep_finished_ms),
      hide_shorter_ms: clampInt(src.hide_shorter_ms, 0, 60000, DEFAULT_CONFIG.hide_shorter_ms),
      keep_final_ms: clampInt(src.keep_final_ms, 0, 60000, DEFAULT_CONFIG.keep_final_ms),
      wait_dm_ms: clampInt(src.wait_dm_ms, 0, 60000, DEFAULT_CONFIG.wait_dm_ms),
      fps: clampInt(src.fps, 15, 120, DEFAULT_CONFIG.fps),
      preview_speed: clampFloat(src.preview_speed, 0.5, 8.0, DEFAULT_CONFIG.preview_speed),
      max_live_seconds: clampInt(src.max_live_seconds, 20, 300, DEFAULT_CONFIG.max_live_seconds),
      sf_wait_seconds: clampInt(src.sf_wait_seconds, 10, 90, DEFAULT_CONFIG.sf_wait_seconds),
      columns: clampInt(src.columns, 44, 128, DEFAULT_CONFIG.columns),
      pad_top: clampInt(src.pad_top, 0, 400, DEFAULT_CONFIG.pad_top),
      pad_bottom: clampInt(src.pad_bottom, 0, 400, DEFAULT_CONFIG.pad_bottom),
      pad_x: clampInt(src.pad_x, 0, 240, DEFAULT_CONFIG.pad_x),
      line_height_percent: clampInt(
        src.line_height_percent,
        92,
        150,
        DEFAULT_CONFIG.line_height_percent
      ),
      bg_opacity: clampInt(src.bg_opacity, 35, 100, DEFAULT_CONFIG.bg_opacity),
      fade_out_ms: clampInt(src.fade_out_ms, 0, 2500, DEFAULT_CONFIG.fade_out_ms),
      pin_timeline:
        typeof src.pin_timeline === "boolean" ? src.pin_timeline : DEFAULT_CONFIG.pin_timeline,
      max_timeline_runs: clampInt(src.max_timeline_runs, 1, 12, DEFAULT_CONFIG.max_timeline_runs),
      extra_daemons: Array.isArray(src.extra_daemons) ? [...src.extra_daemons] : [],
      ignored_failures: Array.isArray(src.ignored_failures)
        ? [...src.ignored_failures]
        : [...DEFAULT_CONFIG.ignored_failures],
    };
  }

  function syncCustomSeedPicker() {
    const picker = document.getElementById("customSeedPicker");
    if (!picker) return;
    const preferred =
      (state.uiPrefs.seedSource && state.uiPrefs.seedSource !== "monet"
        ? theme.normalizeHexColor(state.uiPrefs.seedSource)
        : "") || theme.normalizeHexColor(state.wallpaperSeedHex);
    if (preferred) {
      picker.value = preferred;
    }
  }

  function syncCanvasMonetPanel() {
    const panel = document.getElementById("canvasMonetPanel");
    if (!panel) return;
    const isMonet = state.config.theme === "monet";
    panel.classList.toggle("hidden", !isMonet);
    const seedHex = theme.normalizeHexColor(state.config.monet_seed);
    const badge = document.getElementById("canvasMonetHexBadge");
    if (badge) {
      badge.textContent = seedHex ? seedHex.toUpperCase() : "AUTO";
    }
    const autoBtn = document.getElementById("btnCanvasMonetAuto");
    if (autoBtn) {
      autoBtn.classList.toggle("active", !seedHex);
    }
    document.querySelectorAll("#canvasMonetControls .canvas-seed-dot").forEach((dot) => {
      const dotHex = theme.normalizeHexColor(dot.dataset.canvasSeed);
      dot.classList.toggle("active", Boolean(seedHex && dotHex === seedHex));
    });
    const picker = document.getElementById("cfgCanvasMonetPicker");
    if (picker) {
      const resolved = seedHex || theme.resolveCanvasMonetSeedHex();
      if (resolved) picker.value = resolved;
    }
  }

  function syncTimelineDependentControls(showTimeline) {
    const enabled = Boolean(showTimeline);
    const pinEl = document.getElementById("cfgPinTimeline");
    if (pinEl) {
      pinEl.disabled = !enabled;
      const row = pinEl.closest(".md-switch-row");
      if (row) row.classList.toggle("disabled", !enabled);
    }
    const maxRunsEl = document.getElementById("cfgMaxTimelineRuns");
    if (maxRunsEl) {
      maxRunsEl.disabled = !enabled;
    }
  }

  function populateControlsFromConfig(cfg) {
    state.config = normalizeConfigValues(cfg);

    const c = state.config;
    document.getElementById("cfgColumns").value = c.columns;
    const orientEl = document.getElementById("cfgOrientation");
    if (orientEl) orientEl.value = c.orientation || "auto";
    document.getElementById("cfgColumnLayout").value = c.column_layout || "auto";
    document.getElementById("cfgLineHeight").value = c.line_height_percent;
    document.getElementById("cfgDisplayStyle").value = c.style || "kmscon";
    const nerdEl = document.getElementById("cfgNerdIcons");
    nerdEl.value = c.nerd_icons;
    nerdEl.disabled = (c.style || "kmscon") === "console";
    document.getElementById("cfgBgOpacity").value = c.bg_opacity;
    document.getElementById("cfgFadeMs").value = c.fade_out_ms;
    document.getElementById("cfgPadTop").value = c.pad_top;
    document.getElementById("cfgPadBottom").value = c.pad_bottom;
    document.getElementById("cfgPadX").value = c.pad_x;

    document.getElementById("cfgEnabledOnBoot").checked = Boolean(c.enabled_on_boot);
    document.getElementById("cfgEditionMode").value = c.edition_mode;
    document.getElementById("cfgEnableKmsg").checked = Boolean(c.enable_kmsg);
    document.getElementById("cfgEnableLogcat").checked = Boolean(c.enable_logcat);
    document.getElementById("cfgEnableVendorProbe").checked = Boolean(c.enable_vendor_probe);

    document.getElementById("cfgFps").value = c.fps;
    document.getElementById("cfgPreviewSpeed").value = c.preview_speed;
    document.getElementById("cfgKeepFinished").value = c.keep_finished_ms;
    document.getElementById("cfgHideShorter").value = c.hide_shorter_ms;
    document.getElementById("cfgKeepFinal").value = c.keep_final_ms;
    document.getElementById("cfgSfWait").value = c.sf_wait_seconds;
    document.getElementById("cfgMaxLive").value = c.max_live_seconds;

    document.getElementById("cfgShowTimeline").checked = Boolean(c.show_timeline);
    document.getElementById("cfgPinTimeline").checked = Boolean(c.pin_timeline);
    document.getElementById("cfgMaxTimelineRuns").value = c.max_timeline_runs;
    syncTimelineDependentControls(c.show_timeline);
    document.getElementById("cfgShowFailures").checked = Boolean(c.show_failures);
    document.getElementById("cfgShowModules").checked = Boolean(c.show_root_modules);
    document.getElementById("cfgHideKernelSuffix").checked = Boolean(c.hide_kernel_suffix);

    document.getElementById("cfgCustomHost").value = c.custom_host || "";
    document.getElementById("cfgCustomSystem").value = c.custom_system || "";
    document.getElementById("cfgExtraDaemons").value = c.extra_daemons.join(", ");
    document.getElementById("cfgIgnoredFailures").value = c.ignored_failures.join(", ");

    refreshDynamicValueLabels();
    syncCustomSeedPicker();
    syncCanvasMonetPanel();
    syncChipInputs();
    if (nav && typeof nav.syncMd3Selects === "function") nav.syncMd3Selects();
    if (nav && typeof nav.syncMd3Sliders === "function") nav.syncMd3Sliders();
    sim.sync();
    refreshTomlPreview();
  }

  let activeEditSession = null;
  let configRevision = 0;

  function cloneConfig(cfg) {
    const src = cfg || {};
    return {
      ...DEFAULT_CONFIG,
      ...src,
      extra_daemons: Array.isArray(src.extra_daemons) ? [...src.extra_daemons] : [],
      ignored_failures: Array.isArray(src.ignored_failures)
        ? [...src.ignored_failures]
        : [...DEFAULT_CONFIG.ignored_failures],
    };
  }

  function configsEqual(a, b) {
    if (!a || !b) return false;
    const normA = { ...a, monet_seed: theme.normalizeHexColor(a.monet_seed) || "" };
    const normB = { ...b, monet_seed: theme.normalizeHexColor(b.monet_seed) || "" };
    return serializeConfigToToml(normA, "") === serializeConfigToToml(normB, "");
  }

  function clearActiveEditSession() {
    if (activeEditSession && activeEditSession.timer) {
      clearTimeout(activeEditSession.timer);
    }
    activeEditSession = null;
  }

  function commitSavedBaseline() {
    state.savedConfig = cloneConfig(state.config);
    state.savedSeedSource = state.uiPrefs.seedSource;
    state.undoStack = [];
    clearActiveEditSession();
    markDirty(false);
  }

  function syncDirtyAndUndo(prevSnapshot, sessionKey, isContinuous) {
    if (!configsEqual(prevSnapshot.config, state.config)) {
      configRevision += 1;
      if (!activeEditSession || activeEditSession.key !== sessionKey) {
        state.undoStack.push(prevSnapshot);
        if (state.undoStack.length > 50) {
          state.undoStack.shift();
        }
      }
      while (
        state.undoStack.length > 0 &&
        configsEqual(state.config, state.undoStack[state.undoStack.length - 1].config)
      ) {
        state.undoStack.pop();
      }
      if (isContinuous) {
        clearActiveEditSession();
        activeEditSession = {
          key: sessionKey,
          timer: setTimeout(clearActiveEditSession, 900),
        };
      } else {
        clearActiveEditSession();
      }
    } else if (!isContinuous) {
      clearActiveEditSession();
    }

    const dirty = !configsEqual(state.config, state.savedConfig);
    if (!dirty) {
      state.undoStack = [];
      clearActiveEditSession();
    }
    markDirty(dirty);
  }

  function undoConfigChanges() {
    if (!state.isDirty) return;
    configRevision += 1;
    clearActiveEditSession();
    const snap = state.undoStack.pop() || {
      config: state.savedConfig,
    };
    populateControlsFromConfig(snap.config);
    const stillDirty = !configsEqual(state.config, state.savedConfig);
    if (!stillDirty) {
      state.undoStack = [];
    }
    markDirty(stillDirty);
    if (state.currentReport) syncVerdictCardForConfiguredEdition();
    showToast(t("toast_undone"));
  }

  function parseCommaList(raw) {
    if (typeof bridge.parseCommaList === "function") {
      return bridge.parseCommaList(raw);
    }
    const seen = new Set();
    const out = [];
    for (const part of String(raw ?? "").split(/[,，;\n]+/)) {
      const trimmed = part.trim();
      if (trimmed && !seen.has(trimmed)) {
        seen.add(trimmed);
        out.push(trimmed);
      }
    }
    return out;
  }

  const chipInputRecords = [];
  const DISCARD_CHIP_BLUR_SELECTOR =
    "#btnUndoConfig, #btnResetRuntimeDefaults, #btnResetDisplayDefaults, #btnResetDefaults[data-confirming=\"1\"]";
  let discardPendingChipBlur = false;
  let chipDiscardGlobalsBound = false;

  function normalizeChipTokenForField(id, rawTok) {
    const trimmed = String(rawTok ?? "").trim();
    if (!trimmed) return "";
    if (id === "cfgIgnoredFailures") {
      return trimmed.replace(/^(?:s2-)?fail-/, "").replace(/\.service$/, "").trim() || trimmed;
    }
    if (id === "cfgExtraDaemons") {
      return trimmed.replace(/\.service$/, "").trim() || trimmed;
    }
    return trimmed;
  }

  function parseNormalizedChipList(id, raw) {
    const seen = new Set();
    const out = [];
    for (const tok of parseCommaList(raw)) {
      const norm = normalizeChipTokenForField(id, tok);
      if (norm && !seen.has(norm)) {
        seen.add(norm);
        out.push(norm);
      }
    }
    return out;
  }

  function readEffectiveChipTokens(id, rawEl) {
    const committed = parseNormalizedChipList(id, rawEl ? rawEl.value : "");
    const rec = chipInputRecords.find((item) => item.id === id);
    if (!rec || !rec.entryEl || !rec.entryEl.value.trim()) {
      return committed;
    }
    const seen = new Set(committed);
    for (const draftTok of parseNormalizedChipList(id, rec.entryEl.value)) {
      if (!seen.has(draftTok)) {
        seen.add(draftTok);
        committed.push(draftTok);
      }
    }
    return committed;
  }

  function flushPendingChipInputs() {
    for (const rec of chipInputRecords) {
      if (rec.entryEl && rec.entryEl.value.trim() && typeof rec.commitEntryTokens === "function") {
        rec.commitEntryTokens(rec.entryEl.value);
      }
    }
  }

  function renderChipInput(rec) {
    const tokens = parseCommaList(rec.rawInput.value);
    const hasItems = tokens.length > 0;
    const frag = document.createDocumentFragment();
    for (const item of tokens) {
      const chip = document.createElement("span");
      chip.className = "md-input-chip";

      const label = document.createElement("span");
      label.className = "md-input-chip-text";
      label.textContent = item;

      const rmBtn = document.createElement("button");
      rmBtn.type = "button";
      rmBtn.className = "md-input-chip-remove";
      rmBtn.textContent = "×";
      rmBtn.setAttribute("aria-label", t("chip_remove_aria", { item }));
      rmBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        const next = parseCommaList(rec.rawInput.value).filter((tok) => tok !== item);
        rec.rawInput.value = next.join(", ");
        renderChipInput(rec);
        rec.rawInput.dispatchEvent(new Event("change", { bubbles: true }));
      });

      chip.appendChild(label);
      chip.appendChild(rmBtn);
      frag.appendChild(chip);
    }
    rec.itemsEl.replaceChildren(frag);
    rec.box.classList.toggle("has-chips", hasItems);
    rec.entryEl.placeholder = hasItems ? "" : t("chip_input_add_ph");
  }

  function syncChipInputs() {
    for (const rec of chipInputRecords) {
      if (rec.entryEl) {
        rec.entryEl.value = "";
      }
      renderChipInput(rec);
    }
  }

  function bindChipInputs() {
    const chipIds = ["cfgExtraDaemons", "cfgIgnoredFailures"];
    for (const id of chipIds) {
      const rawInput = document.getElementById(id);
      if (!rawInput || rawInput.dataset.chipBound === "1") continue;
      rawInput.dataset.chipBound = "1";
      rawInput.classList.add("hidden");

      const box = document.createElement("div");
      box.className = "md-chip-box";

      const itemsEl = document.createElement("div");
      itemsEl.className = "md-chip-items";

      const entryEl = document.createElement("input");
      entryEl.type = "text";
      entryEl.className = "md-chip-entry";
      entryEl.size = 1;
      entryEl.autocomplete = "off";
      entryEl.spellcheck = false;

      box.appendChild(itemsEl);
      box.appendChild(entryEl);
      rawInput.insertAdjacentElement("afterend", box);

      const rec = { id, rawInput, box, itemsEl, entryEl };
      chipInputRecords.push(rec);

      const fieldLabel = rawInput.closest(".md-field")?.querySelector(`label[for="${id}"]`);
      if (fieldLabel) {
        fieldLabel.addEventListener("click", (e) => {
          e.preventDefault();
          entryEl.focus();
        });
      }

      box.addEventListener("click", (e) => {
        if (e.target instanceof Element && e.target.closest(".md-input-chip-remove")) return;
        entryEl.focus();
      });

      const commitEntryTokens = (rawText) => {
        const added = parseNormalizedChipList(id, rawText);
        entryEl.value = "";
        if (added.length === 0) {
          renderChipInput(rec);
          rawInput.dispatchEvent(new Event("change", { bubbles: true }));
          return;
        }
        const current = parseNormalizedChipList(id, rawInput.value);
        const seen = new Set(current);
        let changed = false;
        for (const tok of added) {
          if (!seen.has(tok)) {
            seen.add(tok);
            current.push(tok);
            changed = true;
          }
        }
        if (changed) {
          rawInput.value = current.join(", ");
        }
        renderChipInput(rec);
        rawInput.dispatchEvent(new Event("change", { bubbles: true }));
      };
      rec.commitEntryTokens = commitEntryTokens;

      entryEl.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === "," || e.key === "，" || e.key === ";") {
          e.preventDefault();
          commitEntryTokens(entryEl.value);
        } else if (e.key === "Backspace" && entryEl.value === "") {
          const current = parseCommaList(rawInput.value);
          if (current.length > 0) {
            e.preventDefault();
            current.pop();
            rawInput.value = current.join(", ");
            renderChipInput(rec);
            rawInput.dispatchEvent(new Event("change", { bubbles: true }));
          }
        }
      });

      entryEl.addEventListener("input", () => {
        if (/[,，;\n]/.test(entryEl.value)) {
          commitEntryTokens(entryEl.value);
        } else {
          rec.box.classList.toggle(
            "has-chips",
            parseCommaList(rawInput.value).length > 0 || entryEl.value.length > 0
          );
          rawInput.dispatchEvent(new Event("input", { bubbles: true }));
        }
      });

      entryEl.addEventListener("paste", (e) => {
        const pasted = e.clipboardData?.getData("text") || "";
        if (/[,，;\n]/.test(pasted)) {
          e.preventDefault();
          commitEntryTokens(`${entryEl.value},${pasted}`);
        }
      });

      entryEl.addEventListener("blur", (e) => {
        if (
          discardPendingChipBlur ||
          (e.relatedTarget instanceof Element && e.relatedTarget.closest(DISCARD_CHIP_BLUR_SELECTOR))
        ) {
          return;
        }
        if (entryEl.value.trim()) {
          commitEntryTokens(entryEl.value);
        } else if (entryEl.value !== "") {
          entryEl.value = "";
          renderChipInput(rec);
        }
      });

      renderChipInput(rec);
    }

    if (!chipDiscardGlobalsBound) {
      chipDiscardGlobalsBound = true;
      const scheduleDiscardCleanup = () => {
        if (!discardPendingChipBlur) return;
        setTimeout(() => {
          discardPendingChipBlur = false;
          for (const rec of chipInputRecords) {
            if (
              rec.entryEl &&
              rec.entryEl.value.trim() &&
              document.activeElement !== rec.entryEl &&
              typeof rec.commitEntryTokens === "function"
            ) {
              rec.commitEntryTokens(rec.entryEl.value);
            }
          }
        }, 0);
      };
      document.addEventListener(
        "pointerdown",
        (e) => {
          discardPendingChipBlur = Boolean(
            e.target instanceof Element && e.target.closest(DISCARD_CHIP_BLUR_SELECTOR)
          );
        },
        true
      );
      document.addEventListener("pointerup", scheduleDiscardCleanup, true);
      document.addEventListener("pointercancel", scheduleDiscardCleanup, true);
    }
  }

  function applyBoundedNumberInput(c, key, el, min, max, fallback, isCommit) {
    const raw = String(el.value ?? "").trim();
    if (!isCommit) {
      if (raw === "") return;
      const n = Number(raw);
      if (!Number.isFinite(n)) return;
      const rounded = Math.round(n);
      if (rounded < min && raw.length < String(max).length) return;
      if (rounded >= min && rounded <= max) {
        c[key] = rounded;
        return;
      }
      c[key] = clampInt(raw, min, max, fallback);
      return;
    }
    const v = clampInt(raw, min, max, fallback);
    c[key] = v;
    el.value = String(v);
  }

  const DEBOUNCED_NUMBER_IDS = new Set([
    "cfgPadTop",
    "cfgPadBottom",
    "cfgPadX",
    "cfgSfWait",
    "cfgMaxLive",
  ]);

  const CONTROL_UPDATERS = {
    cfgOrientation: (c, el) => {
      c.orientation = normalizeOrientation(el.value);
    },
    cfgColumns: (c, el) => {
      c.columns = clampInt(el.value, 44, 128, DEFAULT_CONFIG.columns);
    },
    cfgColumnLayout: (c, el) => {
      c.column_layout = el.value || "auto";
    },
    cfgLineHeight: (c, el) => {
      c.line_height_percent = clampInt(el.value, 92, 150, DEFAULT_CONFIG.line_height_percent);
    },
    cfgDisplayStyle: (c, el) => {
      c.style = el.value || "kmscon";
      const nerdEl = document.getElementById("cfgNerdIcons");
      if (nerdEl) nerdEl.disabled = c.style === "console";
    },
    cfgNerdIcons: (c, el) => {
      c.nerd_icons = el.value;
    },
    cfgBgOpacity: (c, el) => {
      c.bg_opacity = clampInt(el.value, 35, 100, DEFAULT_CONFIG.bg_opacity);
    },
    cfgFadeMs: (c, el) => {
      c.fade_out_ms = clampInt(el.value, 0, 2500, DEFAULT_CONFIG.fade_out_ms);
    },
    cfgPadTop: (c, el, isCommit) => {
      applyBoundedNumberInput(c, "pad_top", el, 0, 400, DEFAULT_CONFIG.pad_top, isCommit);
    },
    cfgPadBottom: (c, el, isCommit) => {
      applyBoundedNumberInput(c, "pad_bottom", el, 0, 400, DEFAULT_CONFIG.pad_bottom, isCommit);
    },
    cfgPadX: (c, el, isCommit) => {
      applyBoundedNumberInput(c, "pad_x", el, 0, 240, DEFAULT_CONFIG.pad_x, isCommit);
    },
    cfgEnabledOnBoot: (c, el) => {
      c.enabled_on_boot = Boolean(el.checked);
    },
    cfgEditionMode: (c, el) => {
      c.edition_mode = el.value;
    },
    cfgEnableKmsg: (c, el) => {
      c.enable_kmsg = Boolean(el.checked);
    },
    cfgEnableLogcat: (c, el) => {
      c.enable_logcat = Boolean(el.checked);
    },
    cfgEnableVendorProbe: (c, el) => {
      c.enable_vendor_probe = Boolean(el.checked);
    },
    cfgFps: (c, el) => {
      c.fps = clampInt(el.value, 15, 120, DEFAULT_CONFIG.fps);
    },
    cfgPreviewSpeed: (c, el) => {
      c.preview_speed = clampFloat(el.value, 0.5, 8.0, DEFAULT_CONFIG.preview_speed);
    },
    cfgKeepFinished: (c, el) => {
      c.keep_finished_ms = clampInt(el.value, 0, 60000, DEFAULT_CONFIG.keep_finished_ms);
    },
    cfgHideShorter: (c, el) => {
      c.hide_shorter_ms = clampInt(el.value, 0, 60000, DEFAULT_CONFIG.hide_shorter_ms);
    },
    cfgKeepFinal: (c, el) => {
      c.keep_final_ms = clampInt(el.value, 0, 60000, DEFAULT_CONFIG.keep_final_ms);
    },
    cfgSfWait: (c, el, isCommit) => {
      applyBoundedNumberInput(c, "sf_wait_seconds", el, 10, 90, DEFAULT_CONFIG.sf_wait_seconds, isCommit);
    },
    cfgMaxLive: (c, el, isCommit) => {
      applyBoundedNumberInput(c, "max_live_seconds", el, 20, 300, DEFAULT_CONFIG.max_live_seconds, isCommit);
    },
    cfgShowTimeline: (c, el) => {
      c.show_timeline = Boolean(el.checked);
      syncTimelineDependentControls(c.show_timeline);
    },
    cfgPinTimeline: (c, el) => {
      c.pin_timeline = Boolean(el.checked);
    },
    cfgMaxTimelineRuns: (c, el) => {
      c.max_timeline_runs = clampInt(el.value, 1, 12, DEFAULT_CONFIG.max_timeline_runs);
    },
    cfgShowFailures: (c, el) => {
      c.show_failures = Boolean(el.checked);
    },
    cfgShowModules: (c, el) => {
      c.show_root_modules = Boolean(el.checked);
    },
    cfgHideKernelSuffix: (c, el) => {
      c.hide_kernel_suffix = Boolean(el.checked);
    },
    cfgCustomHost: (c, el) => {
      c.custom_host = el.value.trim();
    },
    cfgCustomSystem: (c, el) => {
      c.custom_system = el.value.trim();
    },
    cfgExtraDaemons: (c, el) => {
      c.extra_daemons = readEffectiveChipTokens("cfgExtraDaemons", el);
    },
    cfgIgnoredFailures: (c, el) => {
      c.ignored_failures = readEffectiveChipTokens("cfgIgnoredFailures", el);
    },
  };

  const VERDICT_AFFECTING_CONTROL_IDS = new Set([
    "cfgEnabledOnBoot",
    "cfgEditionMode",
    "cfgEnableKmsg",
    "cfgEnableLogcat",
    "cfgEnableVendorProbe",
  ]);

  function collectConfigFromControls(event) {
    const prevSnapshot = {
      config: cloneConfig(state.config),
    };
    const c = state.config;
    const isCommit = event?.type === "change" || event?.type === "blur";
    const eventTargetId = event?.target?.id;
    const singleUpdater =
      eventTargetId && Object.prototype.hasOwnProperty.call(CONTROL_UPDATERS, eventTargetId)
        ? CONTROL_UPDATERS[eventTargetId]
        : null;

    if (singleUpdater) {
      singleUpdater(c, event.target, isCommit);
    } else {
      for (const [id, updater] of Object.entries(CONTROL_UPDATERS)) {
        const el = document.getElementById(id);
        if (el) updater(c, el, isCommit);
      }
    }

    const dragCancelled = event?.target?.dataset?.dragCancelled === "1";
    const unchanged = configsEqual(prevSnapshot.config, state.config);
    if (unchanged && isCommit && !dragCancelled) {
      clearActiveEditSession();
      return;
    }

    refreshDynamicValueLabels();
    if (nav && typeof nav.syncMd3Selects === "function") nav.syncMd3Selects();
    if (nav && typeof nav.syncMd3Sliders === "function") nav.syncMd3Sliders();
    const targetId = eventTargetId || "ctrl";
    if (targetId === "cfgPadTop" || targetId === "cfgPadBottom" || targetId === "cfgPadX") {
      sim.setMarginHighlight(1200);
    } else {
      sim.sync();
    }
    refreshTomlPreview();
    if (dragCancelled) {
      configRevision += 1;
      clearActiveEditSession();
      while (
        state.undoStack.length > 0 &&
        configsEqual(state.config, state.undoStack[state.undoStack.length - 1].config)
      ) {
        state.undoStack.pop();
      }
      const dirty = !configsEqual(state.config, state.savedConfig);
      if (!dirty) state.undoStack = [];
      markDirty(dirty);
      return;
    }
    syncDirtyAndUndo(prevSnapshot, `ctrl:${targetId}`, event?.type === "input");
    if (state.currentReport && (!eventTargetId || VERDICT_AFFECTING_CONTROL_IDS.has(eventTargetId))) {
      syncVerdictCardForConfiguredEdition();
    }
  }

  function refreshTomlPreview() {
    const tomlBox = document.getElementById("tomlPreviewBox");
    if (tomlBox) {
      tomlBox.textContent = serializeConfigToToml(
        state.config,
        "",
        state.preservedColorsToml
      );
    }
    const hasPreservedColors = Boolean(
      state.preservedColorsToml && state.preservedColorsToml.trim()
    );
    document
      .getElementById("tomlColorsPreservedBadge")
      ?.classList.toggle("hidden", !hasPreservedColors);
    document
      .getElementById("displayColorsPreservedBadge")
      ?.classList.toggle("hidden", !hasPreservedColors);
  }

  UI.setOrientation = (nextOrient) => {
    const normalized = normalizeOrientation(nextOrient);
    if (normalizeOrientation(state.config.orientation) === normalized) return;
    const prevSnapshot = {
      config: cloneConfig(state.config),
    };
    state.config.orientation = normalized;
    const orientEl = document.getElementById("cfgOrientation");
    if (orientEl) orientEl.value = normalized;
    if (nav && typeof nav.syncMd3Selects === "function") nav.syncMd3Selects();
    sim.sync(true);
    refreshTomlPreview();
    syncDirtyAndUndo(prevSnapshot, "orientation", false);
  };

  UI.addIgnoredFailure = (rawToken) => {
    const token = normalizeChipTokenForField("cfgIgnoredFailures", rawToken);
    if (!token) return false;
    const current = Array.isArray(state.config.ignored_failures)
      ? state.config.ignored_failures
      : [];
    if (current.includes(token)) return false;
    const prevSnapshot = {
      config: cloneConfig(state.config),
    };
    state.config.ignored_failures = [...current, token];
    const ignoredEl = document.getElementById("cfgIgnoredFailures");
    if (ignoredEl) ignoredEl.value = state.config.ignored_failures.join(", ");
    syncChipInputs();
    sim.sync();
    refreshTomlPreview();
    syncDirtyAndUndo(prevSnapshot, "ignore-failure", false);
    showToast(t("toast_failure_ignored", { unit: token }));
    /* @DEMO_START */
    if (!state.isNativeBridge && ENABLE_BROWSER_DEMO && UI.demo) {
      bootReport.renderBootReport(UI.demo.buildDemoBootReport(state.config));
    }
    /* @DEMO_END */
    return true;
  };

  async function loadPreservedColorsToml(timeoutMs = 2000) {
    if (!state.isNativeBridge) return true;
    const res = await execRootWithTimeout(
      `if [ -f "${CONFIG_PATH}" ]; then cat "${CONFIG_PATH}"; fi`,
      timeoutMs
    );
    if (res.errno === 0) {
      state.preservedColorsToml = extractColorsTomlSections(res.stdout);
      state.preservedColorsLoaded = true;
      return true;
    }
    recordDiagEvent(
      `loadPreservedColorsToml failed: ${(res.stderr || `errno=${res.errno}`).trim().slice(0, 120)}`
    );
    return false;
  }

  function syncSaveBarLabel() {
    const labelEl = document.getElementById("saveBarLabel");
    if (!labelEl) return;
    if (state.isDirty) {
      const count =
        typeof bridge.countChangedConfigFields === "function"
          ? bridge.countChangedConfigFields(state.config, state.savedConfig)
          : 1;
      const n = Math.max(1, count);
      labelEl.textContent = t("save_prompt_count", { n });
    } else {
      labelEl.textContent = t("save_prompt");
    }
  }

  function markDirty(dirty) {
    state.isDirty = dirty;
    document.getElementById("saveBar")?.classList.toggle("visible", dirty);
    if (document.body) {
      document.body.classList.toggle("has-save-dock", dirty);
    }
    document.getElementById("unsavedTopBadge")?.classList.toggle("hidden", !dirty);
    if (nav && typeof nav.syncDirtyHistoryGuard === "function") {
      nav.syncDirtyHistoryGuard(dirty);
    }
    syncSaveBarLabel();
  }

  let probeSeq = 0;
  let activeProbeCount = 0;

  function extractCompoundSection(raw, startMarker, endMarker) {
    const text = String(raw ?? "");
    const startIdx = text.indexOf(startMarker);
    if (startIdx < 0) return null;
    const bodyStart = startIdx + startMarker.length;
    const endIdx = text.indexOf(endMarker, bodyStart);
    if (endIdx < 0) return null;
    return text.slice(bodyStart, endIdx).replace(/^\r?\n/, "");
  }

  function sectionHasError(section) {
    return section === null || /(?:^|\r?\n)__BV_ERR__:\d+\s*$/.test(section);
  }

  async function loadCompoundStartupBundle() {
    if (!state.isNativeBridge) return { ok: false };
    const seq = (probeSeq += 1);
    const startRev = configRevision;
    const rescanBtn = document.getElementById("btnRescanCompat");
    activeProbeCount += 1;
    if (rescanBtn) rescanBtn.disabled = true;

    try {
      state.startupDiag.attempts += 1;
      recordDiagEvent(`compound startup bundle attempt #${state.startupDiag.attempts}`);
      const compoundCmd =
        `chmod 0755 "${BIN_PATH}" 2>/dev/null; ` +
        `printf '<<<BV_SEC_PROBE>>>\\n'; ` +
        `"${BIN_PATH}" --mode probe-json --module-dir "${MODULE_DIR}" || echo "__BV_ERR__:$?"; ` +
        `printf '\\n<<<BV_SEC_CONFIG>>>\\n'; ` +
        `if [ -f "${CONFIG_PATH}" ]; then cat "${CONFIG_PATH}" || echo "__BV_ERR__:$?"; fi; ` +
        `printf '\\n<<<BV_SEC_REPORT>>>\\n'; ` +
        `"${BIN_PATH}" --mode report-json --module-dir "${MODULE_DIR}" || echo "__BV_ERR__:$?"; ` +
        `printf '\\n<<<BV_SEC_LOG>>>\\n'; ` +
        `if [ -f "${LOG_PATH}" ]; then tail -n 120 "${LOG_PATH}" || echo "__BV_ERR__:$?"; fi; ` +
        `printf '\\n<<<BV_SEC_END>>>\\n'`;

      const res = await execRootWithTimeout(compoundCmd, 6500);
      if (seq !== probeSeq) return { ok: false };

      state.startupDiag.lastProbeErrno = res.errno;
      state.startupDiag.lastProbeStderr = (res.stderr || "").trim().slice(0, 300);
      state.startupDiag.lastProbeStdoutHead = (res.stdout || "").trim().slice(0, 300);

      const probeSec = extractCompoundSection(res.stdout, "<<<BV_SEC_PROBE>>>", "<<<BV_SEC_CONFIG>>>");
      const configSec = extractCompoundSection(res.stdout, "<<<BV_SEC_CONFIG>>>", "<<<BV_SEC_REPORT>>>");
      const reportSec = extractCompoundSection(res.stdout, "<<<BV_SEC_REPORT>>>", "<<<BV_SEC_LOG>>>");
      const logSec = extractCompoundSection(res.stdout, "<<<BV_SEC_LOG>>>", "<<<BV_SEC_END>>>");

      const parsedProbe = !sectionHasError(probeSec) ? parseJsonFromStdout(probeSec) : null;
      if (!parsedProbe) {
        const detail = (res.stderr || probeSec || `errno=${res.errno}`).trim().slice(0, 120);
        recordDiagEvent(`compound startup probe failed: ${detail}`);
        return { ok: false };
      }

      recordDiagEvent("compound startup bundle parsed successfully");
      if (!sectionHasError(configSec)) {
        state.preservedColorsToml = extractColorsTomlSections(configSec);
        state.preservedColorsLoaded = true;
      } else {
        await loadPreservedColorsToml();
        if (seq !== probeSeq) return { ok: false };
      }

      state.currentReport = parsedProbe;
      if (!state.isDirty && startRev === configRevision && parsedProbe.config) {
        populateControlsFromConfig(parsedProbe.config);
        commitSavedBaseline();
      } else {
        refreshTomlPreview();
      }

      const parsedReport = !sectionHasError(reportSec) ? parseJsonFromStdout(reportSec) : null;
      const logText = !sectionHasError(logSec) ? logSec : null;
      return { ok: true, parsedProbe, parsedReport, logText };
    } finally {
      activeProbeCount = Math.max(0, activeProbeCount - 1);
      if (rescanBtn) rescanBtn.disabled = activeProbeCount > 0;
    }
  }

  async function loadProbeAndConfig(preserveUnsaved, opts = {}) {
    const seq = (probeSeq += 1);
    const startRev = configRevision;
    const rescanBtn = document.getElementById("btnRescanCompat");
    activeProbeCount += 1;
    if (rescanBtn) rescanBtn.disabled = true;

    try {
      if (!state.isNativeBridge) {
        /* @DEMO_START */
        if (ENABLE_BROWSER_DEMO && UI.demo) {
          if (seq !== probeSeq) return false;
          const banner = document.getElementById("demoBanner");
          if (banner) banner.classList.remove("hidden");
          if (UI.buildVerify && typeof UI.buildVerify.syncBannerOffset === "function") {
            UI.buildVerify.syncBannerOffset();
          }
          const mock = UI.demo.buildDemoMockReport(state.config);
          if (!preserveUnsaved && !state.isDirty && startRev === configRevision) {
            populateControlsFromConfig(mock.config);
            commitSavedBaseline();
          }
          renderCompatReport(mock);
          await bootReport.loadBootReport();
          const demoLogText =
            "[bootvine 4.532s] live mode starting (edition_mode=auto, fps=60)\n" +
            "[bootvine 6.184s] SurfaceFlinger ready; entering render loop\n" +
            "[bootvine 6.312s] SurfaceHost connected (68x52, compact_cols=true)\n" +
            "[bootvine 17.948s] detected sys.boot_completed=1\n" +
            "[bootvine 19.952s] live mode finished cleanly";
          if (logs && typeof logs.renderBootLogText === "function") {
            logs.renderBootLogText(demoLogText);
          } else {
            const box = document.getElementById("bootLogBox");
            if (box) box.textContent = demoLogText;
          }
          return true;
        }
        /* @DEMO_END */
        return false;
      }

      state.startupDiag.attempts += 1;
      recordDiagEvent(`probe-json attempt #${state.startupDiag.attempts}`);
      const res = await execRootWithTimeout(
        `chmod 0755 "${BIN_PATH}" 2>/dev/null; "${BIN_PATH}" --mode probe-json --module-dir "${MODULE_DIR}"`,
        4200
      );
      if (seq !== probeSeq) return false;

      state.startupDiag.lastProbeErrno = res.errno;
      state.startupDiag.lastProbeStderr = (res.stderr || "").trim().slice(0, 300);
      state.startupDiag.lastProbeStdoutHead = (res.stdout || "").trim().slice(0, 300);

      const parsed = res.errno === 0 ? parseJsonFromStdout(res.stdout) : null;
      if (parsed) {
        recordDiagEvent("probe-json parsed successfully");
        await loadPreservedColorsToml();
        if (seq !== probeSeq) return false;

        state.currentReport = parsed;
        if (!preserveUnsaved && !state.isDirty && startRev === configRevision && parsed.config) {
          populateControlsFromConfig(parsed.config);
          commitSavedBaseline();
        } else {
          refreshTomlPreview();
        }
        if (state.uiPrefs.lang === "auto") {
          applyStaticTranslations();
        } else {
          renderCompatReport(parsed);
        }
        if (!opts.deferSecondary) {
          Promise.allSettled([logs.loadBootLog(), bootReport.loadBootReport()]);
        }
        return true;
      }

      const detail = (res.stderr || res.stdout || `errno=${res.errno}`).trim().slice(0, 120);
      recordDiagEvent(`probe-json failed: ${detail}`);
      if (!opts.silentError) {
        showToast(t("toast_save_err", { err: detail || "probe failed" }));
      }
      return false;
    } finally {
      activeProbeCount = Math.max(0, activeProbeCount - 1);
      if (rescanBtn) rescanBtn.disabled = activeProbeCount > 0;
    }
  }

  let saveInProgress = false;

  async function saveConfig() {
    if (saveInProgress) return false;
    flushPendingChipInputs();
    saveInProgress = true;
    const saveBtn = document.getElementById("btnSaveConfig");
    if (saveBtn) saveBtn.disabled = true;

    try {
      if (state.isNativeBridge && !state.preservedColorsLoaded) {
        await loadPreservedColorsToml(3000);
      }
      if (state.isNativeBridge && !state.preservedColorsLoaded) {
        recordDiagEvent("saveConfig aborted: existing [colors] sections could not be loaded");
        showToast(t("toast_save_err", { err: "unable to read existing config.toml [colors]" }));
        return false;
      }

      const savedSnapshot = cloneConfig(state.config);
      const savedSeedSource = state.uiPrefs.seedSource;
      const tomlText = serializeConfigToToml(
        savedSnapshot,
        "",
        state.preservedColorsToml
      );

      if (!state.isNativeBridge) {
        /* @DEMO_START */
        if (ENABLE_BROWSER_DEMO && UI.demo) {
          configRevision += 1;
          state.savedConfig = savedSnapshot;
          state.savedSeedSource = savedSeedSource;
          const stillDirty = !configsEqual(state.config, state.savedConfig);
          if (!stillDirty) {
            state.undoStack = [];
            clearActiveEditSession();
          }
          markDirty(stillDirty);
          renderCompatReport(UI.demo.buildDemoMockReport(savedSnapshot));
          showToast(t("toast_saved"));
          return true;
        }
        /* @DEMO_END */
        return false;
      }

      const b64 = utf8ToBase64(tomlText);
      const writeCmd =
        `{ printf '%s' '${b64}' | /system/bin/base64 -d > "${CONFIG_PATH}.tmp" && ` +
        `mv -f "${CONFIG_PATH}.tmp" "${CONFIG_PATH}" && ` +
        `chmod 0644 "${CONFIG_PATH}"; } || { rc=$?; rm -f "${CONFIG_PATH}.tmp" 2>/dev/null; exit "$rc"; }`;

      const writeRes = await execRootWithTimeout(writeCmd, 4000);
      if (writeRes.errno !== 0) {
        showToast(t("toast_save_err", { err: writeRes.stderr || writeRes.errno }));
        return false;
      }

      configRevision += 1;
      state.savedConfig = savedSnapshot;
      state.savedSeedSource = savedSeedSource;
      const stillDirty = !configsEqual(state.config, state.savedConfig);
      if (!stillDirty) {
        state.undoStack = [];
        clearActiveEditSession();
      }
      markDirty(stillDirty);
      showToast(t("toast_saved"));

      const refreshSeq = (probeSeq += 1);
      const reportTmp = `${MODULE_DIR}/compat-report.json.tmp`;
      const reportPath = `${MODULE_DIR}/compat-report.json`;
      const probeCmd =
        `{ "${BIN_PATH}" --mode probe-json --module-dir "${MODULE_DIR}" > "${reportTmp}" && ` +
        `mv -f "${reportTmp}" "${reportPath}" && ` +
        `cat "${reportPath}"; } || { rc=$?; rm -f "${reportTmp}" 2>/dev/null; exit "$rc"; }`;

      const probeRes = await execRootWithTimeout(probeCmd, 9000);
      if (refreshSeq === probeSeq && probeRes.errno === 0) {
        const parsed = parseJsonFromStdout(probeRes.stdout);
        if (parsed) renderCompatReport(parsed);
      } else if (probeRes.errno !== 0) {
        recordDiagEvent(
          `post-save probe-json skipped: ${(probeRes.stderr || `errno=${probeRes.errno}`).trim().slice(0, 120)}`
        );
      }
      return true;
    } finally {
      saveInProgress = false;
      if (saveBtn) saveBtn.disabled = false;
    }
  }

  let previewInProgress = false;
  let previewAbortInFlight = false;
  let previewAbortResetTimer = null;
  let lastShieldTapAt = 0;
  let lastShieldTapX = 0;
  let lastShieldTapY = 0;

  async function abortLivePreview() {
    if (!previewInProgress || previewAbortInFlight || !state.isNativeBridge) return;
    previewAbortInFlight = true;
    showToast(t("toast_preview_stopping"));
    const abortCmd =
      `if [ -f /dev/bootvine.pid ]; then ` +
      `pid="$(tr -d ' \\t\\r\\n' < /dev/bootvine.pid 2>/dev/null)"; ` +
      `case "$pid" in ''|*[!0-9]*) exit 0 ;; esac; ` +
      `if [ -r "/proc/$pid/cmdline" ] && tr '\\0' ' ' < "/proc/$pid/cmdline" 2>/dev/null | grep -Eq 'bootvine-android|action\\.sh'; then ` +
      `for sf in /proc/[0-9]*/stat; do ` +
      `[ -r "$sf" ] || continue; ` +
      `cpid="\${sf#/proc/}"; cpid="\${cpid%/stat}"; ` +
      `IFS= read -r st < "$sf" 2>/dev/null || continue; ` +
      `rest="\${st##*) }"; set -- $rest; ` +
      `if [ "$2" = "$pid" ] && [ -r "/proc/$cpid/cmdline" ]; then ` +
      `ccmd="$(tr '\\0' ' ' < "/proc/$cpid/cmdline" 2>/dev/null)"; ` +
      `case "$ccmd" in *app_process*|*SurfaceHost*) ;; *bootvine-android*) kill -TERM "$cpid" 2>/dev/null ;; esac; ` +
      `fi; ` +
      `done; ` +
      `kill -TERM "$pid" 2>/dev/null; ` +
      `fi; ` +
      `fi`;
    try {
      await execRootWithTimeout(abortCmd, 2500);
    } finally {
      if (previewAbortResetTimer) clearTimeout(previewAbortResetTimer);
      previewAbortResetTimer = setTimeout(() => {
        previewAbortInFlight = false;
        previewAbortResetTimer = null;
      }, 1000);
    }
  }

  async function triggerLivePreview() {
    if (previewInProgress) return;
    flushPendingChipInputs();
    previewInProgress = true;
    previewAbortInFlight = false;
    const previewBtn = document.getElementById("btnTopPreview");
    const previewLabel = document.getElementById("btnTopPreviewLabel");
    const shield = document.getElementById("livePreviewShield");
    if (previewBtn) previewBtn.disabled = true;
    let launchedNative = false;

    try {
      if (!state.isNativeBridge) {
        /* @DEMO_START */
        if (ENABLE_BROWSER_DEMO) {
          showToast(t("toast_demo_preview"));
        }
        /* @DEMO_END */
        return;
      }

      if (state.isDirty) {
        // RAM-only (tmpfs) unique temp config: never touches /data or the module dir, so
        // WebUI hot-upgrade scans stay clean and concurrent previews cannot clobber each other.
        const previewConfigPath = `/dev/bootvine-preview-${Date.now()}.toml`;
        const tomlText = serializeConfigToToml(state.config, "", state.preservedColorsToml);
        const b64 = utf8ToBase64(tomlText);
        const writePreviewCmd =
          `{ printf '%s' '${b64}' | /system/bin/base64 -d > "${previewConfigPath}.tmp" && ` +
          `mv -f "${previewConfigPath}.tmp" "${previewConfigPath}" && ` +
          `chmod 0644 "${previewConfigPath}"; } || { rc=$?; rm -f "${previewConfigPath}.tmp" "${previewConfigPath}" 2>/dev/null; exit "$rc"; }`;
        const writeRes = await execRootWithTimeout(writePreviewCmd, 4000);
        if (writeRes.errno !== 0) {
          showToast(t("toast_save_err", { err: writeRes.stderr || writeRes.errno }));
          return;
        }

        showToast(t("toast_preview"));
        const previewScript =
          `p="$1"; cpid=""; pid_owned=0; ` +
          `cl() { [ "$pid_owned" -eq 1 ] && rm -f /dev/bootvine.pid 2>/dev/null; rm -f "$p" 2>/dev/null; }; ` +
          `st() { if [ -n "$cpid" ]; then kill -TERM "$cpid" 2>/dev/null; wait "$cpid" 2>/dev/null; cpid=""; fi; }; ` +
          `trap cl EXIT; trap 'st; cl; exit 130' INT; trap 'st; cl; exit 143' TERM; trap 'st; cl; exit 129' HUP; ` +
          `if [ -f "$2/action.sh" ] && grep -q -- '--config' "$2/action.sh" 2>/dev/null; then ` +
          `/system/bin/sh "$2/action.sh" --config "$p" & cpid=$!; wait "$cpid"; rc=$?; cpid=""; exit "$rc"; ` +
          `else ` +
          `printf '%s\\n' "$$" > /dev/bootvine.pid; pid_owned=1; ` +
          `"$3" --mode preview --module-dir "$2" --config "$p" & cpid=$!; wait "$cpid"; rc=$?; cpid=""; exit "$rc"; ` +
          `fi`;
        const launchRes = await execRootWithTimeout(
          `nohup /system/bin/sh -c ${shQuote(previewScript)} _ ` +
            `"${previewConfigPath}" "${MODULE_DIR}" "${BIN_PATH}" </dev/null >>"${LOG_PATH}" 2>&1 &`,
          2500
        );
        if (launchRes.errno !== 0 && launchRes.errno !== 124) {
          await execRootWithTimeout(`rm -f "${previewConfigPath}" 2>/dev/null`, 1500);
          showToast(t("toast_save_err", { err: launchRes.stderr || launchRes.errno }));
          return;
        }
        launchedNative = true;
      } else {
        showToast(t("toast_preview"));
        const fallbackPreviewScript =
          `cpid=""; ` +
          `cl() { rm -f /dev/bootvine.pid 2>/dev/null; }; ` +
          `st() { if [ -n "$cpid" ]; then kill -TERM "$cpid" 2>/dev/null; wait "$cpid" 2>/dev/null; cpid=""; fi; }; ` +
          `trap cl EXIT; trap 'st; cl; exit 130' INT; trap 'st; cl; exit 143' TERM; trap 'st; cl; exit 129' HUP; ` +
          `printf '%s\\n' "$$" > /dev/bootvine.pid; ` +
          `"$2" --mode preview --module-dir "$1" & cpid=$!; wait "$cpid"; rc=$?; cpid=""; exit "$rc"`;
        const launchRes = await execRootWithTimeout(
          `if [ -f "${MODULE_DIR}/action.sh" ]; then ` +
            `nohup /system/bin/sh "${MODULE_DIR}/action.sh" </dev/null >>"${LOG_PATH}" 2>&1 & ` +
            `else ` +
            `nohup /system/bin/sh -c ${shQuote(fallbackPreviewScript)} _ "${MODULE_DIR}" "${BIN_PATH}" </dev/null >>"${LOG_PATH}" 2>&1 & ` +
            `fi`,
          2500
        );
        if (launchRes.errno !== 0 && launchRes.errno !== 124) {
          showToast(t("toast_save_err", { err: launchRes.stderr || launchRes.errno }));
          return;
        }
        launchedNative = true;
      }

      if (previewBtn) previewBtn.classList.add("is-running");
      if (previewLabel) previewLabel.textContent = t("btn_preview_running");
      lastShieldTapAt = 0;
      if (shield) {
        shield.classList.remove("hidden");
        shield.focus({ preventScroll: true });
      }

      const pollCmd =
        `alive=0; ` +
        `if [ -f /dev/bootvine.pid ]; then ` +
        `pid="$(tr -d ' \\t\\r\\n' < /dev/bootvine.pid 2>/dev/null)"; ` +
        `case "$pid" in ''|*[!0-9]*) ;; *) ` +
        `if kill -0 "$pid" 2>/dev/null && [ -r "/proc/$pid/cmdline" ] && tr '\\0' ' ' < "/proc/$pid/cmdline" 2>/dev/null | grep -Eq 'bootvine-android|action\\.sh'; then alive=1; fi ;; esac; ` +
        `fi; ` +
        `if [ "$alive" -eq 1 ]; then echo "ALIVE"; ` +
        `elif [ -d /dev/.bootvine.lock ]; then echo "LOCK"; ` +
        `else echo "GONE"; fi`;

      const MAX_POLLS = 480;
      const GRACE_POLLS = 4;
      let seenAlive = false;
      for (let i = 0; i < MAX_POLLS; i += 1) {
        await sleepMs(400);
        const pollRes = await execRootWithTimeout(pollCmd, 2000);
        const status = (pollRes.stdout || "").trim();
        if (status === "ALIVE") {
          seenAlive = true;
          continue;
        }
        if (status === "LOCK" && !seenAlive && i < GRACE_POLLS) {
          continue;
        }
        if (seenAlive || i >= GRACE_POLLS) {
          break;
        }
      }
    } finally {
      if (previewAbortResetTimer) {
        clearTimeout(previewAbortResetTimer);
        previewAbortResetTimer = null;
      }
      lastShieldTapAt = 0;
      if (shield) shield.classList.add("hidden");
      if (previewBtn) {
        previewBtn.disabled = false;
        previewBtn.classList.remove("is-running");
      }
      if (previewLabel) previewLabel.textContent = t("btn_preview");
      previewInProgress = false;
      previewAbortInFlight = false;
      if (launchedNative) {
        logs.loadBootLog();
        if (state.isNativeBridge && state.config.fade_out_ms > 0) {
          setTimeout(() => {
            logs.loadBootLog();
          }, 550);
        }
      }
    }
  }

  async function copyFeedbackReport() {
    if (!state.currentReport) return;
    const meta = state.currentReport.meta || {};
    const { hwName, effName } = buildLocalizedSummaries(state.currentReport);
    const checks = Array.isArray(state.currentReport.checks) ? state.currentReport.checks : [];
    const lines = [
      t("report_header"),
      `${t("env_device")}: ${meta.host_label || "--"}`,
      `${t("env_rom")}: ${meta.rom_label || "--"} (Android ${meta.android_release || "?"}, SDK ${meta.sdk_int || "?"})`,
      `${t("env_kernel")}: ${meta.kernel_release || "--"}`,
      `${t("env_canvas")}: ${meta.display_resolution || "--"}`,
      `${t("env_root")}: ${meta.root_provider || "--"} | SELinux: ${meta.selinux_mode || "--"}`,
      `${t("hw_cap_prefix")}: ${hwName} | Active: ${effName}`,
      "---",
      ...checks.map((c) => {
        const loc = localizeCheckItem(c, meta);
        return `[${c.supported ? "✓" : "✗"}] ${loc.name}: ${loc.detail}`;
      }),
    ];
    const text = lines.join("\n");
    const ok = await copyTextToClipboard(text);
    showToast(t(ok ? "toast_copied" : "toast_copy_err"));
  }

  function applyStaticTranslations() {
    document.documentElement.lang = activeLang();
    document.querySelectorAll("[data-i18n]").forEach((el) => {
      el.textContent = t(el.getAttribute("data-i18n"));
    });
    document.querySelectorAll("[data-i18n-placeholder]").forEach((el) => {
      el.setAttribute("placeholder", t(el.getAttribute("data-i18n-placeholder")));
    });
    if (previewInProgress) {
      const previewLabel = document.getElementById("btnTopPreviewLabel");
      if (previewLabel) previewLabel.textContent = t("btn_preview_running");
    }
    const resetBtn = document.getElementById("btnResetDefaults");
    if (resetBtn && resetBtn.dataset.confirming === "1") {
      resetBtn.textContent = t("btn_reset_confirm");
    }
    if (nav && typeof nav.syncMd3Selects === "function") nav.syncMd3Selects();
    if (nav && typeof nav.syncMd3Sliders === "function") nav.syncMd3Sliders();
    if (UI.buildVerify) UI.buildVerify.renderBanner();
    refreshDynamicValueLabels();
    syncSaveBarLabel();
    syncChipInputs();
    sim.sync();
    if (state.currentReport) renderCompatReport(state.currentReport);
    if (state.currentBootReport) bootReport.renderBootReport(state.currentBootReport);
  }

  const DISPLAY_SECTION_FIELDS = [
    "theme",
    "monet_seed",
    "style",
    "nerd_icons",
    "orientation",
    "column_layout",
    "columns",
    "line_height_percent",
    "bg_opacity",
    "fade_out_ms",
    "pad_top",
    "pad_bottom",
    "pad_x",
    "show_timeline",
    "pin_timeline",
    "max_timeline_runs",
    "show_failures",
    "show_root_modules",
    "hide_kernel_suffix",
    "custom_host",
    "custom_system",
  ];

  const RUNTIME_SECTION_FIELDS = [
    "enabled_on_boot",
    "edition_mode",
    "enable_kmsg",
    "enable_logcat",
    "enable_vendor_probe",
    "fps",
    "preview_speed",
    "keep_finished_ms",
    "hide_shorter_ms",
    "keep_final_ms",
    "sf_wait_seconds",
    "max_live_seconds",
    "extra_daemons",
    "ignored_failures",
  ];

  function resetConfigSection(fields, sessionKey) {
    const prevSnapshot = { config: cloneConfig(state.config) };
    const nextCfg = cloneConfig(state.config);
    for (const key of fields) {
      const defVal = DEFAULT_CONFIG[key];
      nextCfg[key] = Array.isArray(defVal) ? [...defVal] : defVal;
    }
    populateControlsFromConfig(nextCfg);
    syncDirtyAndUndo(prevSnapshot, sessionKey, false);
    if (state.currentReport) syncVerdictCardForConfiguredEdition();
    showToast(t("toast_reset_section_undo"));
  }

  function bindUi() {
    const btnSheet = document.getElementById("btnToggleAppearance");
    const sheet = document.getElementById("appearanceSheet");
    const openAppearanceSheet = () => {
      if (!sheet.classList.contains("hidden")) return;
      sheet.classList.remove("hidden");
      btnSheet.setAttribute("aria-expanded", "true");
      if (nav && typeof nav.pushOverlay === "function") {
        nav.pushOverlay("appearanceSheet", (o) => closeAppearanceSheet(o), btnSheet);
      }
    };
    const closeAppearanceSheet = (opts = {}) => {
      if (sheet.classList.contains("hidden")) return;
      if (!opts.fromOverlayStack && nav && typeof nav.popOverlay === "function") {
        if (nav.popOverlay("appearanceSheet")) return;
      }
      sheet.classList.add("hidden");
      btnSheet.setAttribute("aria-expanded", "false");
    };
    btnSheet.addEventListener("click", () => {
      if (sheet.classList.contains("hidden")) {
        openAppearanceSheet();
      } else {
        closeAppearanceSheet();
      }
    });
    document.addEventListener(
      "pointerdown",
      (e) => {
        if (sheet.classList.contains("hidden")) return;
        if (e.target instanceof Node && (sheet.contains(e.target) || btnSheet.contains(e.target))) return;
        if (e.target instanceof Element && e.target.closest('[data-owner-sheet="appearanceSheet"]')) return;
        closeAppearanceSheet();
      },
      { passive: true }
    );

    const selLang = document.getElementById("selUiLang");
    selLang.value = state.uiPrefs.lang;
    selLang.addEventListener("change", () => {
      state.uiPrefs.lang = selLang.value;
      saveUiPrefs();
      applyStaticTranslations();
    });
    nav.bindMd3Selects();
    nav.bindMd3Sliders();

    document.querySelectorAll("#colorModeSeg .seg-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.uiPrefs.colorMode = btn.dataset.mode;
        saveUiPrefs();
        theme.applyMd3DynamicTheme();
      });
    });

    document.querySelectorAll("#appearanceSheet .seed-dot").forEach((dot) => {
      dot.addEventListener("click", () => {
        state.uiPrefs.seedSource = dot.dataset.seed;
        saveUiPrefs();
        syncCustomSeedPicker();
        theme.applyMd3DynamicTheme();
      });
    });

    const picker = document.getElementById("customSeedPicker");
    syncCustomSeedPicker();
    if (picker) {
      picker.addEventListener("input", () => {
        state.uiPrefs.seedSource = picker.value;
        saveUiPrefs();
        theme.applyMd3DynamicTheme();
      });
    }

    if (window.matchMedia) {
      window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
        if (state.uiPrefs.colorMode === "auto") theme.applyMd3DynamicTheme();
      });
    }

    nav.bindTabNavigation();
    sim.bindSimulatorUi();
    bootReport.bindBootReportUi();
    logs.bindLogsUi();

    document.querySelectorAll(".md-filter-chip[data-theme]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const prevSnapshot = { config: cloneConfig(state.config) };
        state.config.theme = btn.dataset.theme;
        syncCanvasMonetPanel();
        sim.sync();
        refreshTomlPreview();
        syncDirtyAndUndo(prevSnapshot, "theme", false);
      });
    });

    const btnCanvasAuto = document.getElementById("btnCanvasMonetAuto");
    if (btnCanvasAuto) {
      btnCanvasAuto.addEventListener("click", () => {
        const prevSnapshot = { config: cloneConfig(state.config) };
        state.config.monet_seed = "";
        syncCanvasMonetPanel();
        theme.syncMonetCanvasSwatch();
        sim.sync();
        refreshTomlPreview();
        syncDirtyAndUndo(prevSnapshot, "canvas-monet", false);
      });
    }

    document.querySelectorAll("#canvasMonetControls .canvas-seed-dot").forEach((dot) => {
      dot.addEventListener("click", () => {
        const hex = theme.normalizeHexColor(dot.dataset.canvasSeed);
        if (!hex) return;
        const prevSnapshot = { config: cloneConfig(state.config) };
        state.config.monet_seed = hex;
        syncCanvasMonetPanel();
        theme.syncMonetCanvasSwatch();
        sim.sync();
        refreshTomlPreview();
        syncDirtyAndUndo(prevSnapshot, "canvas-monet", false);
      });
    });

    const canvasPicker = document.getElementById("cfgCanvasMonetPicker");
    if (canvasPicker) {
      const onCanvasPickerUpdate = (e) => {
        const hex = theme.normalizeHexColor(canvasPicker.value);
        if (!hex) return;
        const prevSnapshot = { config: cloneConfig(state.config) };
        state.config.monet_seed = hex;
        syncCanvasMonetPanel();
        theme.syncMonetCanvasSwatch();
        sim.sync();
        refreshTomlPreview();
        syncDirtyAndUndo(prevSnapshot, "canvas-monet-picker", e.type === "input");
      };
      canvasPicker.addEventListener("input", onCanvasPickerUpdate);
      canvasPicker.addEventListener("change", onCanvasPickerUpdate);
    }

    const applyEditionFromStepper = (item) => {
      const edition = item.dataset.edition;
      if (!edition) return;
      const prevSnapshot = { config: cloneConfig(state.config) };
      state.config.edition_mode = edition;
      const edSelect = document.getElementById("cfgEditionMode");
      if (edSelect) edSelect.value = edition;
      if (nav && typeof nav.syncMd3Selects === "function") nav.syncMd3Selects();
      sim.sync();
      refreshTomlPreview();
      syncDirtyAndUndo(prevSnapshot, "edition-stepper", false);
      syncVerdictCardForConfiguredEdition();
      showToast(t("toast_tier_switched", { tier: tierLabel(edition) }));
    };

    document.querySelectorAll(".tier-stepper .tier-item[data-edition]").forEach((item) => {
      item.addEventListener("click", () => applyEditionFromStepper(item));
      item.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          applyEditionFromStepper(item);
        }
      });
    });

    const controlIds = [
      "cfgOrientation", "cfgColumns", "cfgColumnLayout", "cfgLineHeight", "cfgDisplayStyle", "cfgNerdIcons", "cfgBgOpacity", "cfgFadeMs",
      "cfgPadTop", "cfgPadBottom", "cfgPadX", "cfgEnabledOnBoot", "cfgEditionMode", "cfgEnableKmsg",
      "cfgEnableLogcat", "cfgEnableVendorProbe", "cfgFps", "cfgPreviewSpeed", "cfgKeepFinished",
      "cfgHideShorter", "cfgKeepFinal", "cfgSfWait", "cfgMaxLive", "cfgShowTimeline",
      "cfgPinTimeline", "cfgMaxTimelineRuns", "cfgShowFailures", "cfgShowModules",
      "cfgHideKernelSuffix",
      "cfgCustomHost", "cfgCustomSystem", "cfgExtraDaemons", "cfgIgnoredFailures",
    ];
    for (const id of controlIds) {
      const el = document.getElementById(id);
      if (!el) continue;
      el.addEventListener("input", collectConfigFromControls);
      el.addEventListener("change", collectConfigFromControls);
      if (DEBOUNCED_NUMBER_IDS.has(id)) {
        el.addEventListener("blur", collectConfigFromControls);
      }
    }

    bindChipInputs();

    const shield = document.getElementById("livePreviewShield");
    if (shield) {
      shield.addEventListener("pointerup", (e) => {
        if (!previewInProgress) return;
        if (!e.isPrimary || (e.pointerType === "mouse" && e.button !== 0)) return;
        const now = performance.now();
        const dt = now - lastShieldTapAt;
        const dist = Math.hypot(e.clientX - lastShieldTapX, e.clientY - lastShieldTapY);
        if (dt > 0 && dt < 350 && dist < 48) {
          lastShieldTapAt = 0;
          abortLivePreview();
        } else {
          lastShieldTapAt = now;
          lastShieldTapX = e.clientX;
          lastShieldTapY = e.clientY;
        }
      });
    }

    document.getElementById("btnUndoConfig").addEventListener("click", undoConfigChanges);
    document.getElementById("btnSaveConfig").addEventListener("click", saveConfig);
    const btnBuildNoticeClose = document.getElementById("btnBuildNoticeClose");
    if (btnBuildNoticeClose) {
      btnBuildNoticeClose.addEventListener("click", () => {
        if (UI.buildVerify && typeof UI.buildVerify.dismissBanner === "function") {
          UI.buildVerify.dismissBanner();
        } else {
          state.buildNoticeDismissed = true;
          const banner = document.getElementById("buildNoticeBanner");
          if (banner && !banner.classList.contains("hidden") && !banner.classList.contains("is-closing")) {
            const finishClose = () => {
              banner.classList.remove("is-closing");
              banner.classList.add("hidden");
            };
            banner.addEventListener("transitionend", finishClose, { once: true });
            window.setTimeout(finishClose, 260);
            banner.classList.add("is-closing");
          }
        }
      });
    }
    document.getElementById("btnTopPreview").addEventListener("click", triggerLivePreview);
    document.getElementById("btnRescanCompat").addEventListener("click", async () => {
      if (activeProbeCount > 0) return;
      showToast(t("toast_rescan"));
      sim.probeLockscreenWallpaper();
      if (UI.buildVerify) UI.buildVerify.verifyLiveAndRefresh();
      await loadProbeAndConfig(state.isDirty);
    });
    document.getElementById("btnCopyReport").addEventListener("click", copyFeedbackReport);
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        if (previewInProgress) {
          e.preventDefault();
          abortLivePreview();
          return;
        }
        if (nav && typeof nav.closeAllMd3Menus === "function" && nav.closeAllMd3Menus(false)) {
          e.preventDefault();
          return;
        }
        if (nav && typeof nav.closeTopOverlay === "function" && nav.closeTopOverlay()) {
          e.preventDefault();
          return;
        }
        closeAppearanceSheet();
        logs.closeSaveLogModal();
        bootReport.closeNodeDetailModal();
      }
    });

    const btnResetDisplay = document.getElementById("btnResetDisplayDefaults");
    if (btnResetDisplay) {
      btnResetDisplay.addEventListener("click", () => {
        resetConfigSection(DISPLAY_SECTION_FIELDS, "reset:display");
      });
    }

    const btnResetRuntime = document.getElementById("btnResetRuntimeDefaults");
    if (btnResetRuntime) {
      btnResetRuntime.addEventListener("click", () => {
        resetConfigSection(RUNTIME_SECTION_FIELDS, "reset:runtime");
      });
    }

    let resetConfirmTimer = null;
    const resetDefaultsBtn = document.getElementById("btnResetDefaults");
    const clearResetConfirmState = () => {
      if (resetConfirmTimer) {
        clearTimeout(resetConfirmTimer);
        resetConfirmTimer = null;
      }
      if (resetDefaultsBtn) {
        delete resetDefaultsBtn.dataset.confirming;
        resetDefaultsBtn.textContent = t("btn_reset");
      }
    };
    if (resetDefaultsBtn) {
      resetDefaultsBtn.addEventListener("click", () => {
        if (resetDefaultsBtn.dataset.confirming !== "1") {
          resetDefaultsBtn.dataset.confirming = "1";
          resetDefaultsBtn.textContent = t("btn_reset_confirm");
          showToast(t("toast_reset_confirm_hint"));
          if (resetConfirmTimer) clearTimeout(resetConfirmTimer);
          resetConfirmTimer = setTimeout(clearResetConfirmState, 3000);
          return;
        }
        clearResetConfirmState();
        const prevSnapshot = { config: cloneConfig(state.config) };
        populateControlsFromConfig(DEFAULT_CONFIG);
        syncDirtyAndUndo(prevSnapshot, "reset", false);
        if (state.currentReport) syncVerdictCardForConfiguredEdition();
        showToast(t("toast_reset"));
      });
    }
  }

  async function runStartupSequence() {
    let simulateTimeout = false;
    /* @DEMO_START */
    simulateTimeout = new URLSearchParams(window.location.search).get("simulate_timeout") === "1";
    /* @DEMO_END */

    const timeoutTimer = setTimeout(() => {
      if (!state.startupDiag.ready) {
        recordDiagEvent("5000ms startup timeout reached; showing rescue panel");
        nav.revealStartupTimeoutPanel();
      }
    }, STARTUP_TIMEOUT_MS);

    if (!state.isNativeBridge) {
      for (let i = 0; i < 4 && !state.isNativeBridge; i += 1) {
        await sleepMs(75);
        state.isNativeBridge = detectNativeBridge();
      }
    }
    recordDiagEvent(`initial bridge check: isNativeBridge=${state.isNativeBridge}`);

    if (simulateTimeout) {
      recordDiagEvent("simulate_timeout=1 active; holding startup loader");
      return;
    }

    if (!state.isNativeBridge) {
      /* @DEMO_START */
      if (ENABLE_BROWSER_DEMO) {
        theme.applyMd3DynamicTheme();
        await loadProbeAndConfig(false, { silentError: true });
        state.startupDiag.ready = true;
        clearTimeout(timeoutTimer);
        nav.dismissStartupOverlay();
        return;
      }
      /* @DEMO_END */

      const MAX_BRIDGE_WAIT_ATTEMPTS = 25;
      for (let i = 0; i < MAX_BRIDGE_WAIT_ATTEMPTS && !state.isNativeBridge; i += 1) {
        await sleepMs(400);
        state.isNativeBridge = detectNativeBridge();
      }
      if (!state.isNativeBridge) {
        recordDiagEvent("native bridge not detected after max wait; stopping startup retries");
        stallStartup(timeoutTimer);
        return;
      }
    }

    // The bridge may have been injected after DOMContentLoaded (during the short/long waits
    // above), so always (re)apply the idempotent edge-to-edge setup once it is confirmed.
    nav.setupEdgeToEdgeInsets();

    if (UI.buildVerify) {
      UI.buildVerify.evaluateInitialSync();
      UI.buildVerify.verifyLiveAndRefresh();
    }

    const [hostMonetTokens, compoundResult] = await Promise.all([
      theme.tryInjectKernelSuMonetCss(),
      loadCompoundStartupBundle(),
    ]);
    state.hostMonetTokens = hostMonetTokens;

    if (compoundResult && compoundResult.ok) {
      if (compoundResult.parsedReport) {
        bootReport.renderBootReport(compoundResult.parsedReport);
      } else {
        bootReport.loadBootReport();
      }
      if (compoundResult.logText !== null) {
        if (logs && typeof logs.renderBootLogText === "function") {
          logs.renderBootLogText(compoundResult.logText);
        } else {
          const box = document.getElementById("bootLogBox");
          if (box) box.textContent = compoundResult.logText.trim() || t("log_empty");
        }
      } else {
        logs.loadBootLog();
      }
      if (state.uiPrefs.lang === "auto") {
        applyStaticTranslations();
      } else {
        renderCompatReport(compoundResult.parsedProbe);
      }
      theme.applyMd3DynamicTheme();
      if (
        !state.hostMonetTokens &&
        !theme.normalizeHexColor(state.currentReport?.meta?.monet_seed)
      ) {
        theme.probeAndroidWallpaperSeed();
      }
      sim.probeLockscreenWallpaper();
      if (sim && typeof sim.loadBundledNerdFont === "function") {
        sim.loadBundledNerdFont();
      }
      state.startupDiag.ready = true;
      clearTimeout(timeoutTimer);
      nav.dismissStartupOverlay();
      return;
    }

    theme.applyMd3DynamicTheme();
    sim.probeLockscreenWallpaper();
    if (sim && typeof sim.loadBundledNerdFont === "function") {
      sim.loadBundledNerdFont();
    }

    const MAX_STARTUP_PROBE_ATTEMPTS = 12;
    for (
      let attempt = 0;
      attempt < MAX_STARTUP_PROBE_ATTEMPTS && !state.startupDiag.ready;
      attempt += 1
    ) {
      const ok = await loadProbeAndConfig(false, { silentError: true, deferSecondary: true });
      if (ok) {
        if (
          !state.hostMonetTokens &&
          !theme.normalizeHexColor(state.currentReport?.meta?.monet_seed)
        ) {
          theme.probeAndroidWallpaperSeed();
        }
        await Promise.allSettled([bootReport.loadBootReport(), logs.loadBootLog()]);
        state.startupDiag.ready = true;
        clearTimeout(timeoutTimer);
        nav.dismissStartupOverlay();
        return;
      }
      if (attempt + 1 < MAX_STARTUP_PROBE_ATTEMPTS) {
        await sleepMs(1200);
      }
    }
    if (!state.startupDiag.ready) {
      recordDiagEvent(`startup probe stopped after ${MAX_STARTUP_PROBE_ATTEMPTS} attempts`);
      stallStartup(timeoutTimer);
    }
  }

  // Retries are exhausted: stop the endless spinner, cancel the pending 5s timer and leave the
  // rescue panel (export log / GitHub issue) as the only call to action.
  function stallStartup(timeoutTimer) {
    clearTimeout(timeoutTimer);
    nav.revealStartupTimeoutPanel();
    const overlay = document.getElementById("startupOverlay");
    if (overlay) overlay.classList.add("stalled");
  }

  document.addEventListener("DOMContentLoaded", () => {
    recordDiagEvent("DOMContentLoaded");
    state.isNativeBridge = detectNativeBridge();
    nav.setupEdgeToEdgeInsets();

    bindUi();
    applyStaticTranslations();
    if (UI.buildVerify) UI.buildVerify.evaluateInitialSync();
    populateControlsFromConfig(DEFAULT_CONFIG);
    commitSavedBaseline();
    theme.applyMd3DynamicTheme();

    runStartupSequence();
  });
})();
