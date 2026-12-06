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
    utf8ToBase64,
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
          ? t(meta.sdk_int >= 33 ? "chk_sdk_blast" : "chk_sdk_legacy", { rel: meta.android_release || "?", sdk: meta.sdk_int })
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

    let effSum = hwSum;
    if (hwId !== "unsupported") {
      if (!state.config.enabled_on_boot) {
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
      if (state.isNativeBridge && !state.hostMonetTokens && state.uiPrefs.seedSource === "monet") {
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
    document.getElementById("valPreviewSpeed").textContent = `${Number(cfg.preview_speed).toFixed(1)}x`;
    document.getElementById("valKeepFinished").textContent = `${cfg.keep_finished_ms} ms`;
    document.getElementById("valHideShorter").textContent = `${cfg.hide_shorter_ms} ms`;
    document.getElementById("valKeepFinal").textContent = `${cfg.keep_final_ms} ms`;
    document.getElementById("valMaxTimelineRuns").textContent = t("runs_unit", { n: cfg.max_timeline_runs });
  }

  function populateControlsFromConfig(cfg) {
    state.config = {
      ...DEFAULT_CONFIG,
      ...cfg,
      extra_daemons: Array.isArray(cfg.extra_daemons) ? [...cfg.extra_daemons] : [],
      ignored_failures: Array.isArray(cfg.ignored_failures)
        ? [...cfg.ignored_failures]
        : [...DEFAULT_CONFIG.ignored_failures],
    };

    const c = state.config;
    document.getElementById("cfgColumns").value = c.columns;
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
    document.getElementById("cfgMaxTimelineRuns").value = c.max_timeline_runs;
    document.getElementById("cfgShowFailures").checked = Boolean(c.show_failures);
    document.getElementById("cfgShowModules").checked = Boolean(c.show_root_modules);
    document.getElementById("cfgHideKernelSuffix").checked = Boolean(c.hide_kernel_suffix);

    document.getElementById("cfgCustomHost").value = c.custom_host || "";
    document.getElementById("cfgCustomSystem").value = c.custom_system || "";
    document.getElementById("cfgExtraDaemons").value = c.extra_daemons.join(", ");
    document.getElementById("cfgIgnoredFailures").value = c.ignored_failures.join(", ");

    refreshDynamicValueLabels();
    if (nav && typeof nav.syncMd3Selects === "function") nav.syncMd3Selects();
    if (nav && typeof nav.syncMd3Sliders === "function") nav.syncMd3Sliders();
    sim.sync();
    refreshTomlPreview();
  }

  let activeEditSession = null;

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
    const fallbackHex = theme.resolveCanvasMonetSeedHex();
    return (
      serializeConfigToToml(a, a.monet_seed || fallbackHex) ===
      serializeConfigToToml(b, b.monet_seed || fallbackHex)
    );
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
    clearActiveEditSession();
    const snap = state.undoStack.pop() || {
      config: state.savedConfig,
      seedSource: state.savedSeedSource,
    };
    if (snap.seedSource && snap.seedSource !== state.uiPrefs.seedSource) {
      state.uiPrefs.seedSource = snap.seedSource;
      saveUiPrefs();
      theme.applyMd3DynamicTheme();
    }
    populateControlsFromConfig(snap.config);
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

  function collectConfigFromControls(event) {
    const prevSnapshot = {
      config: cloneConfig(state.config),
      seedSource: state.uiPrefs.seedSource,
    };
    const c = state.config;
    c.columns = Number(document.getElementById("cfgColumns").value) || 68;
    c.column_layout = document.getElementById("cfgColumnLayout").value || "auto";
    c.line_height_percent = Number(document.getElementById("cfgLineHeight").value) || 104;
    c.style = document.getElementById("cfgDisplayStyle").value || "kmscon";
    const nerdEl = document.getElementById("cfgNerdIcons");
    c.nerd_icons = nerdEl.value;
    nerdEl.disabled = c.style === "console";
    c.bg_opacity = Number(document.getElementById("cfgBgOpacity").value) || 100;
    c.fade_out_ms = Number(document.getElementById("cfgFadeMs").value) || 0;
    c.pad_top = Math.max(0, Number(document.getElementById("cfgPadTop").value) || 0);
    c.pad_bottom = Math.max(0, Number(document.getElementById("cfgPadBottom").value) || 0);
    c.pad_x = Math.max(0, Number(document.getElementById("cfgPadX").value) || 0);

    c.enabled_on_boot = document.getElementById("cfgEnabledOnBoot").checked;
    c.edition_mode = document.getElementById("cfgEditionMode").value;
    c.enable_kmsg = document.getElementById("cfgEnableKmsg").checked;
    c.enable_logcat = document.getElementById("cfgEnableLogcat").checked;
    c.enable_vendor_probe = document.getElementById("cfgEnableVendorProbe").checked;

    c.fps = Number(document.getElementById("cfgFps").value) || 60;
    c.preview_speed = Number(document.getElementById("cfgPreviewSpeed").value) || 2.5;
    c.keep_finished_ms = Number(document.getElementById("cfgKeepFinished").value) || 1600;
    c.hide_shorter_ms = Number(document.getElementById("cfgHideShorter").value) || 250;
    c.keep_final_ms = Number(document.getElementById("cfgKeepFinal").value) || 2000;
    c.sf_wait_seconds = Math.max(10, Number(document.getElementById("cfgSfWait").value) || 35);
    c.max_live_seconds = Math.max(20, Number(document.getElementById("cfgMaxLive").value) || 90);

    c.show_timeline = document.getElementById("cfgShowTimeline").checked;
    c.max_timeline_runs = Number(document.getElementById("cfgMaxTimelineRuns").value) || 5;
    c.show_failures = document.getElementById("cfgShowFailures").checked;
    c.show_root_modules = document.getElementById("cfgShowModules").checked;
    c.hide_kernel_suffix = document.getElementById("cfgHideKernelSuffix").checked;

    c.custom_host = document.getElementById("cfgCustomHost").value.trim();
    c.custom_system = document.getElementById("cfgCustomSystem").value.trim();
    c.extra_daemons = parseCommaList(document.getElementById("cfgExtraDaemons").value);
    c.ignored_failures = parseCommaList(document.getElementById("cfgIgnoredFailures").value);

    refreshDynamicValueLabels();
    if (nav && typeof nav.syncMd3Selects === "function") nav.syncMd3Selects();
    const targetId = event?.target?.id || "ctrl";
    if (targetId === "cfgPadTop" || targetId === "cfgPadBottom" || targetId === "cfgPadX") {
      sim.setMarginHighlight(1200);
    } else {
      sim.sync();
    }
    refreshTomlPreview();
    syncDirtyAndUndo(prevSnapshot, `ctrl:${targetId}`, event?.type === "input");
  }

  function refreshTomlPreview() {
    document.getElementById("tomlPreviewBox").textContent = serializeConfigToToml(
      state.config,
      theme.resolveCanvasMonetSeedHex()
    );
  }

  function markDirty(dirty) {
    state.isDirty = dirty;
    document.getElementById("saveBar").classList.toggle("visible", dirty);
  }

  async function loadProbeAndConfig(preserveUnsaved, opts = {}) {
    if (!state.isNativeBridge) {
      /* @DEMO_START */
      if (ENABLE_BROWSER_DEMO && UI.demo) {
        const banner = document.getElementById("demoBanner");
        if (banner) banner.classList.remove("hidden");
        const mock = UI.demo.buildDemoMockReport(state.config);
        if (!preserveUnsaved) {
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
    state.startupDiag.lastProbeErrno = res.errno;
    state.startupDiag.lastProbeStderr = (res.stderr || "").trim().slice(0, 300);
    state.startupDiag.lastProbeStdoutHead = (res.stdout || "").trim().slice(0, 300);

    const parsed = res.errno === 0 ? parseJsonFromStdout(res.stdout) : null;
    if (parsed) {
      recordDiagEvent("probe-json parsed successfully");
      state.currentReport = parsed;
      if (!preserveUnsaved && parsed.config) {
        populateControlsFromConfig(parsed.config);
        commitSavedBaseline();
      }
      if (state.uiPrefs.lang === "auto") {
        applyStaticTranslations();
      } else {
        renderCompatReport(parsed);
      }
      await logs.loadBootLog();
      await bootReport.loadBootReport();
      return true;
    }

    const detail = (res.stderr || res.stdout || `errno=${res.errno}`).trim().slice(0, 120);
    recordDiagEvent(`probe-json failed: ${detail}`);
    if (!opts.silentError) {
      showToast(t("toast_save_err", { err: detail || "probe failed" }));
    }
    return false;
  }

  async function saveConfig() {
    const tomlText = serializeConfigToToml(state.config, theme.resolveCanvasMonetSeedHex());
    if (!state.isNativeBridge) {
      /* @DEMO_START */
      if (ENABLE_BROWSER_DEMO && UI.demo) {
        renderCompatReport(UI.demo.buildDemoMockReport(state.config));
        commitSavedBaseline();
        showToast(t("toast_saved"));
      }
      /* @DEMO_END */
      return;
    }

    const b64 = utf8ToBase64(tomlText);
    const cmd =
      `printf '%s' '${b64}' | /system/bin/base64 -d > "${CONFIG_PATH}.tmp" && ` +
      `mv -f "${CONFIG_PATH}.tmp" "${CONFIG_PATH}" && ` +
      `chmod 0644 "${CONFIG_PATH}" && ` +
      `"${BIN_PATH}" --mode probe-json --module-dir "${MODULE_DIR}" > "${MODULE_DIR}/compat-report.json" && ` +
      `cat "${MODULE_DIR}/compat-report.json"`;

    const res = await execRootWithTimeout(cmd, 5000);
    if (res.errno === 0) {
      commitSavedBaseline();
      const parsed = parseJsonFromStdout(res.stdout);
      if (parsed) renderCompatReport(parsed);
      showToast(t("toast_saved"));
    } else {
      showToast(t("toast_save_err", { err: res.stderr || res.errno }));
    }
  }

  async function triggerLivePreview() {
    if (state.isDirty) await saveConfig();
    if (!state.isNativeBridge) {
      /* @DEMO_START */
      if (ENABLE_BROWSER_DEMO) {
        showToast(t("toast_demo_preview"));
      }
      /* @DEMO_END */
      return;
    }
    showToast(t("toast_preview"));
    await execRootWithTimeout(
      `nohup "${BIN_PATH}" --mode preview --module-dir "${MODULE_DIR}" </dev/null >>"${LOG_PATH}" 2>&1 &`,
      2500
    );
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
    try {
      await navigator.clipboard.writeText(text);
    } catch (_) {
      const ta = document.createElement("textarea");
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
    }
    showToast(t("toast_copied"));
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

    document.querySelectorAll(".seed-dot").forEach((dot) => {
      dot.addEventListener("click", () => {
        const prevSnapshot = {
          config: cloneConfig(state.config),
          seedSource: state.uiPrefs.seedSource,
        };
        state.uiPrefs.seedSource = dot.dataset.seed;
        saveUiPrefs();
        theme.applyMd3DynamicTheme();
        if (state.config.theme === "monet") {
          state.config.monet_seed = theme.resolveCanvasMonetSeedHex();
          refreshTomlPreview();
          syncDirtyAndUndo(prevSnapshot, "seed:monet", false);
        }
      });
    });

    const picker = document.getElementById("customSeedPicker");
    picker.addEventListener("input", () => {
      const prevSnapshot = {
        config: cloneConfig(state.config),
        seedSource: state.uiPrefs.seedSource,
      };
      state.uiPrefs.seedSource = picker.value;
      saveUiPrefs();
      theme.applyMd3DynamicTheme();
      if (state.config.theme === "monet") {
        state.config.monet_seed = theme.resolveCanvasMonetSeedHex();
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
          state.config.theme === "monet" ? theme.resolveCanvasMonetSeedHex() : "";
        sim.sync();
        refreshTomlPreview();
        syncDirtyAndUndo(prevSnapshot, "theme", false);
      });
    });

    const controlIds = [
      "cfgColumns", "cfgColumnLayout", "cfgLineHeight", "cfgDisplayStyle", "cfgNerdIcons", "cfgBgOpacity", "cfgFadeMs",
      "cfgPadTop", "cfgPadBottom", "cfgPadX", "cfgEnabledOnBoot", "cfgEditionMode", "cfgEnableKmsg",
      "cfgEnableLogcat", "cfgEnableVendorProbe", "cfgFps", "cfgPreviewSpeed", "cfgKeepFinished",
      "cfgHideShorter", "cfgKeepFinal", "cfgSfWait", "cfgMaxLive", "cfgShowTimeline",
      "cfgMaxTimelineRuns", "cfgShowFailures", "cfgShowModules", "cfgHideKernelSuffix",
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
    document.getElementById("btnTopPreview").addEventListener("click", triggerLivePreview);
    document.getElementById("btnRescanCompat").addEventListener("click", async () => {
      showToast(t("toast_rescan"));
      sim.probeLockscreenWallpaper();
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

      while (!state.isNativeBridge) {
        await sleepMs(400);
        state.isNativeBridge = detectNativeBridge();
      }
      nav.setupEdgeToEdgeInsets();
    }

    state.hostMonetTokens = await theme.tryInjectKernelSuMonetCss();
    if (!state.hostMonetTokens) {
      await Promise.race([theme.probeAndroidWallpaperSeed(), sleepMs(600)]);
    }
    theme.applyMd3DynamicTheme();
    sim.probeLockscreenWallpaper();

    while (!state.startupDiag.ready) {
      const ok = await loadProbeAndConfig(false, { silentError: true });
      if (ok) {
        state.startupDiag.ready = true;
        clearTimeout(timeoutTimer);
        nav.dismissStartupOverlay();
        return;
      }
      await sleepMs(1200);
    }
  }

  document.addEventListener("DOMContentLoaded", () => {
    recordDiagEvent("DOMContentLoaded");
    state.isNativeBridge = detectNativeBridge();
    nav.setupEdgeToEdgeInsets();

    bindUi();
    applyStaticTranslations();
    populateControlsFromConfig(DEFAULT_CONFIG);
    commitSavedBaseline();
    theme.applyMd3DynamicTheme();

    runStartupSequence();
  });
})();
