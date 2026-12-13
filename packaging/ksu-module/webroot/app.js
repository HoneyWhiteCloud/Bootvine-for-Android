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

  function renderCheckCategory(containerId, countId, checks, meta, category) {
    const container = document.getElementById(containerId);
    const countEl = document.getElementById(countId);
    const filtered = checks.filter((item) => item.category === category);
    const supportedCount = filtered.filter((item) => item.supported).length;
    countEl.textContent = t("ready_ratio", { ok: supportedCount, total: filtered.length });

    container.replaceChildren();
    for (const item of filtered) {
      const loc = localizeCheckItem(item, meta);
      const row = document.createElement("div");
      row.className = "check-row";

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
    const { hwName, effName, effSum } = buildLocalizedSummaries(report);

    document.getElementById("verdictCard").dataset.tier = report.effective_tier || "full";
    document.getElementById("effectiveTierLabel").textContent = effName;
    document.getElementById("hardwareTierChip").textContent = `${t("hw_cap_prefix")}: ${hwName}`;
    document.getElementById("effectiveSummaryText").textContent = effSum;

    document.getElementById("stepBasic").classList.toggle("active", report.effective_tier === "basic");
    document.getElementById("stepAdvanced").classList.toggle("active", report.effective_tier === "advanced");
    document.getElementById("stepFull").classList.toggle("active", report.effective_tier === "full");

    const subEffName = subtitleTierLabel(report.effective_tier || "full");
    document.getElementById("headerDeviceSub").textContent = `${meta.host_label || "Android"} · ${subEffName}`;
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
        : "") || theme.normalizeHexColor(state.config?.monet_seed);
    if (preferred) {
      picker.value = preferred;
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
      seedSource: state.savedSeedSource,
    };
    if (snap.seedSource && snap.seedSource !== state.uiPrefs.seedSource) {
      state.uiPrefs.seedSource = snap.seedSource;
      saveUiPrefs();
    }
    populateControlsFromConfig(snap.config);
    syncCustomSeedPicker();
    theme.applyMd3DynamicTheme();
    const stillDirty = !configsEqual(state.config, state.savedConfig);
    if (!stillDirty) {
      state.undoStack = [];
    }
    markDirty(stillDirty);
    showToast(t("toast_undone"));
  }

  function parseCommaList(raw) {
    return String(raw ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
  }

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
    cfgPadTop: (c, el, isChange) => {
      c.pad_top = clampInt(el.value, 0, 400, DEFAULT_CONFIG.pad_top);
      if (isChange) el.value = c.pad_top;
    },
    cfgPadBottom: (c, el, isChange) => {
      c.pad_bottom = clampInt(el.value, 0, 400, DEFAULT_CONFIG.pad_bottom);
      if (isChange) el.value = c.pad_bottom;
    },
    cfgPadX: (c, el, isChange) => {
      c.pad_x = clampInt(el.value, 0, 240, DEFAULT_CONFIG.pad_x);
      if (isChange) el.value = c.pad_x;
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
    cfgSfWait: (c, el, isChange) => {
      c.sf_wait_seconds = clampInt(el.value, 10, 90, DEFAULT_CONFIG.sf_wait_seconds);
      if (isChange) el.value = c.sf_wait_seconds;
    },
    cfgMaxLive: (c, el, isChange) => {
      c.max_live_seconds = clampInt(el.value, 20, 300, DEFAULT_CONFIG.max_live_seconds);
      if (isChange) el.value = c.max_live_seconds;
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
      c.extra_daemons = parseCommaList(el.value);
    },
    cfgIgnoredFailures: (c, el) => {
      c.ignored_failures = parseCommaList(el.value);
    },
  };

  function collectConfigFromControls(event) {
    const prevSnapshot = {
      config: cloneConfig(state.config),
      seedSource: state.uiPrefs.seedSource,
    };
    const c = state.config;
    const isChange = event?.type === "change";
    const eventTargetId = event?.target?.id;
    const singleUpdater =
      eventTargetId && Object.prototype.hasOwnProperty.call(CONTROL_UPDATERS, eventTargetId)
        ? CONTROL_UPDATERS[eventTargetId]
        : null;

    if (singleUpdater) {
      singleUpdater(c, event.target, isChange);
    } else {
      for (const [id, updater] of Object.entries(CONTROL_UPDATERS)) {
        const el = document.getElementById(id);
        if (el) updater(c, el, isChange);
      }
    }

    const dragCancelled = event?.target?.dataset?.dragCancelled === "1";
    const unchanged = configsEqual(prevSnapshot.config, state.config);
    if (unchanged && isChange && !dragCancelled) {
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
  }

  function refreshTomlPreview() {
    document.getElementById("tomlPreviewBox").textContent = serializeConfigToToml(
      state.config,
      "",
      state.preservedColorsToml
    );
  }

  UI.setOrientation = (nextOrient) => {
    const normalized = normalizeOrientation(nextOrient);
    if (normalizeOrientation(state.config.orientation) === normalized) return;
    const prevSnapshot = {
      config: cloneConfig(state.config),
      seedSource: state.uiPrefs.seedSource,
    };
    state.config.orientation = normalized;
    const orientEl = document.getElementById("cfgOrientation");
    if (orientEl) orientEl.value = normalized;
    if (nav && typeof nav.syncMd3Selects === "function") nav.syncMd3Selects();
    sim.sync(true);
    refreshTomlPreview();
    syncDirtyAndUndo(prevSnapshot, "orientation", false);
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

  function markDirty(dirty) {
    state.isDirty = dirty;
    document.getElementById("saveBar").classList.toggle("visible", dirty);
    if (document.body) {
      document.body.classList.toggle("has-save-dock", dirty);
    }
    if (sim && typeof sim.syncStickyColumns === "function") {
      sim.syncStickyColumns(false);
    }
  }

  let probeSeq = 0;
  let activeProbeCount = 0;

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
          document.getElementById("bootLogBox").textContent =
            "[bootvine 4.532s] live mode starting (edition_mode=auto, fps=60)\n" +
            "[bootvine 6.184s] SurfaceFlinger ready; entering render loop\n" +
            "[bootvine 6.312s] SurfaceHost connected (68x52, compact_cols=true)\n" +
            "[bootvine 17.948s] detected sys.boot_completed=1\n" +
            "[bootvine 19.952s] live mode finished cleanly";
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
        Promise.allSettled([logs.loadBootLog(), bootReport.loadBootReport()]);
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

  async function triggerLivePreview() {
    if (previewInProgress) return;
    previewInProgress = true;
    const previewBtn = document.getElementById("btnTopPreview");
    if (previewBtn) previewBtn.disabled = true;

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
          `p="$1"; cl() { rm -f "$p" 2>/dev/null; }; ` +
          `trap cl EXIT; trap 'exit 130' INT; trap 'exit 143' TERM; trap 'exit 129' HUP; ` +
          `if [ -f "$2/action.sh" ]; then /system/bin/sh "$2/action.sh" --config "$p"; ` +
          `else "$3" --mode preview --module-dir "$2" --config "$p"; fi`;
        const launchRes = await execRootWithTimeout(
          `nohup /system/bin/sh -c ${shQuote(previewScript)} _ ` +
            `"${previewConfigPath}" "${MODULE_DIR}" "${BIN_PATH}" </dev/null >>"${LOG_PATH}" 2>&1 &`,
          2500
        );
        if (launchRes.errno !== 0 && launchRes.errno !== 124) {
          await execRootWithTimeout(`rm -f "${previewConfigPath}" 2>/dev/null`, 1500);
          showToast(t("toast_save_err", { err: launchRes.stderr || launchRes.errno }));
        }
        return;
      }

      showToast(t("toast_preview"));
      await execRootWithTimeout(
        `if [ -f "${MODULE_DIR}/action.sh" ]; then ` +
          `nohup /system/bin/sh "${MODULE_DIR}/action.sh" </dev/null >>"${LOG_PATH}" 2>&1 & ` +
          `else ` +
          `nohup "${BIN_PATH}" --mode preview --module-dir "${MODULE_DIR}" </dev/null >>"${LOG_PATH}" 2>&1 & ` +
          `fi`,
        2500
      );
    } finally {
      previewInProgress = false;
      if (previewBtn) previewBtn.disabled = false;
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
    if (nav && typeof nav.syncMd3Selects === "function") nav.syncMd3Selects();
    if (UI.buildVerify) UI.buildVerify.renderBanner();
    refreshDynamicValueLabels();
    sim.sync();
    if (state.currentReport) renderCompatReport(state.currentReport);
    if (state.currentBootReport) bootReport.renderBootReport(state.currentBootReport);
  }

  function bindUi() {
    const btnSheet = document.getElementById("btnToggleAppearance");
    const sheet = document.getElementById("appearanceSheet");
    const closeAppearanceSheet = () => {
      if (!sheet.classList.contains("hidden")) {
        sheet.classList.add("hidden");
        btnSheet.setAttribute("aria-expanded", "false");
      }
    };
    btnSheet.addEventListener("click", () => {
      const open = sheet.classList.toggle("hidden") === false;
      btnSheet.setAttribute("aria-expanded", String(open));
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

    const desiredMonetSeedForConfig = () => {
      if (state.uiPrefs.seedSource && state.uiPrefs.seedSource !== "monet") {
        return theme.normalizeHexColor(state.uiPrefs.seedSource) || "";
      }
      return "";
    };

    document.querySelectorAll(".seed-dot").forEach((dot) => {
      dot.addEventListener("click", () => {
        const prevSnapshot = {
          config: cloneConfig(state.config),
          seedSource: state.uiPrefs.seedSource,
        };
        state.uiPrefs.seedSource = dot.dataset.seed;
        saveUiPrefs();
        if (state.config.theme === "monet") {
          state.config.monet_seed = desiredMonetSeedForConfig();
        }
        theme.applyMd3DynamicTheme();
        if (state.config.theme === "monet") {
          refreshTomlPreview();
          syncDirtyAndUndo(prevSnapshot, "seed:monet", false);
        }
      });
    });

    const picker = document.getElementById("customSeedPicker");
    syncCustomSeedPicker();
    picker.addEventListener("input", () => {
      const prevSnapshot = {
        config: cloneConfig(state.config),
        seedSource: state.uiPrefs.seedSource,
      };
      state.uiPrefs.seedSource = picker.value;
      saveUiPrefs();
      if (state.config.theme === "monet") {
        state.config.monet_seed = desiredMonetSeedForConfig();
      }
      theme.applyMd3DynamicTheme();
      if (state.config.theme === "monet") {
        refreshTomlPreview();
        syncDirtyAndUndo(prevSnapshot, "seed:monet", true);
      }
    });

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
        const prevSnapshot = {
          config: cloneConfig(state.config),
          seedSource: state.uiPrefs.seedSource,
        };
        state.config.theme = btn.dataset.theme;
        state.config.monet_seed =
          state.config.theme === "monet" ? desiredMonetSeedForConfig() : "";
        sim.sync();
        refreshTomlPreview();
        syncDirtyAndUndo(prevSnapshot, "theme", false);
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
              if (sim && typeof sim.syncStickyColumns === "function") {
                sim.syncStickyColumns(false);
              }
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
        nav.closeAllMd3Menus(false);
        closeAppearanceSheet();
        logs.closeSaveLogModal();
        bootReport.closeNodeDetailModal();
      }
    });
    document.getElementById("btnResetDefaults").addEventListener("click", () => {
      const prevSnapshot = {
        config: cloneConfig(state.config),
        seedSource: state.uiPrefs.seedSource,
      };
      populateControlsFromConfig(DEFAULT_CONFIG);
      syncDirtyAndUndo(prevSnapshot, "reset", false);
      showToast(t("toast_reset"));
    });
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

    state.hostMonetTokens = await theme.tryInjectKernelSuMonetCss();
    if (!state.hostMonetTokens) {
      await Promise.race([theme.probeAndroidWallpaperSeed(), sleepMs(600)]);
    }
    theme.applyMd3DynamicTheme();
    sim.probeLockscreenWallpaper();

    const MAX_STARTUP_PROBE_ATTEMPTS = 12;
    for (
      let attempt = 0;
      attempt < MAX_STARTUP_PROBE_ATTEMPTS && !state.startupDiag.ready;
      attempt += 1
    ) {
      const ok = await loadProbeAndConfig(false, { silentError: true });
      if (ok) {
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
