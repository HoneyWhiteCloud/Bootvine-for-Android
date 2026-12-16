export function bindLegacyConfigTabs() {
  const UI = (window.BootvineUI = window.BootvineUI || {});
  const { DEFAULT_CONFIG } = UI.constants;
  const { bridge, theme, nav, sim, stores, signals } = UI;
  const {
    t,
    showToast,
    clampInt,
    clampFloat,
    cloneConfig,
    configsEqual,
    normalizeOrientation,
    formatPreviewSpeed,
    suppressNextChipBlur,
  } = bridge;
  const {
    draftConfigSignal,
    externalSyncNonceSignal,
    hasPreservedColorsComputed,
    clearActiveEditSession,
    replaceDraftConfig,
    rollbackCancelledDrag,
    updateConfigField,
    resetSection,
  } = stores.config;
  const { wallpaperSeedHexSignal } = stores.app;
  const { effect, langSignal } = signals;

  function describeColumns(cols) {
    if (cols <= 60) return t("cols_large", { n: cols });
    if (cols <= 82) return t("cols_std", { n: cols });
    return t("cols_dense", { n: cols });
  }

  function refreshDynamicValueLabels(cfg) {
    const c = cfg || draftConfigSignal.peek();
    const setText = (id, txt) => {
      const el = document.getElementById(id);
      if (el) el.textContent = txt;
    };
    setText("valColumns", describeColumns(c.columns));
    setText("valLineHeight", `${c.line_height_percent}%`);
    setText(
      "valBgOpacity",
      c.bg_opacity >= 100 ? t("opacity_pure") : t("opacity_semi", { n: c.bg_opacity })
    );
    setText("valFadeMs", `${c.fade_out_ms} ms`);
    setText("valFps", `${c.fps} FPS`);
    setText("valPreviewSpeed", `${formatPreviewSpeed(c.preview_speed)}x`);
    setText("valKeepFinished", `${c.keep_finished_ms} ms`);
    setText("valHideShorter", `${c.hide_shorter_ms} ms`);
    setText("valKeepFinal", `${c.keep_final_ms} ms`);
    setText("valMaxTimelineRuns", t("runs_unit", { n: c.max_timeline_runs }));
  }

  function syncCanvasMonetPanel(cfg) {
    const panel = document.getElementById("canvasMonetPanel");
    if (!panel) return;
    const isMonet = cfg.theme === "monet";
    panel.classList.toggle("hidden", !isMonet);
    const seedHex = theme.normalizeHexColor(cfg.monet_seed);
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
    if (picker && document.activeElement !== picker) {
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

  let lastAppliedSyncNonce = -1;

  function syncControlsFromConfig(cfg, forceTextInputs) {
    const c = cfg || draftConfigSignal.peek();
    const setVal = (id, val, isTextLike = false) => {
      const el = document.getElementById(id);
      if (!el) return;
      if (isTextLike && !forceTextInputs && document.activeElement === el) return;
      const nextStr = String(val);
      if (el.value !== nextStr) el.value = nextStr;
    };
    const setChecked = (id, val) => {
      const el = document.getElementById(id);
      if (el) el.checked = Boolean(val);
    };

    setVal("cfgColumns", c.columns);
    setVal("cfgOrientation", c.orientation || "auto");
    setVal("cfgColumnLayout", c.column_layout || "auto");
    setVal("cfgLineHeight", c.line_height_percent);
    setVal("cfgDisplayStyle", c.style || "kmscon");
    const nerdEl = document.getElementById("cfgNerdIcons");
    if (nerdEl) {
      nerdEl.value = c.nerd_icons;
      nerdEl.disabled = (c.style || "kmscon") === "console";
    }
    setVal("cfgBgOpacity", c.bg_opacity);
    setVal("cfgFadeMs", c.fade_out_ms);
    setVal("cfgPadTop", c.pad_top, true);
    setVal("cfgPadBottom", c.pad_bottom, true);
    setVal("cfgPadX", c.pad_x, true);

    setChecked("cfgEnabledOnBoot", c.enabled_on_boot);
    setVal("cfgEditionMode", c.edition_mode);
    setChecked("cfgEnableKmsg", c.enable_kmsg);
    setChecked("cfgEnableLogcat", c.enable_logcat);
    setChecked("cfgEnableVendorProbe", c.enable_vendor_probe);

    setVal("cfgFps", c.fps);
    setVal("cfgPreviewSpeed", c.preview_speed);
    setVal("cfgKeepFinished", c.keep_finished_ms);
    setVal("cfgHideShorter", c.hide_shorter_ms);
    setVal("cfgKeepFinal", c.keep_final_ms);
    setVal("cfgSfWait", c.sf_wait_seconds, true);
    setVal("cfgMaxLive", c.max_live_seconds, true);

    setChecked("cfgShowTimeline", c.show_timeline);
    setChecked("cfgPinTimeline", c.pin_timeline);
    setVal("cfgMaxTimelineRuns", c.max_timeline_runs);
    syncTimelineDependentControls(c.show_timeline);
    setChecked("cfgShowFailures", c.show_failures);
    setChecked("cfgShowModules", c.show_root_modules);
    setChecked("cfgHideKernelSuffix", c.hide_kernel_suffix);

    setVal("cfgCustomHost", c.custom_host || "", true);
    setVal("cfgCustomSystem", c.custom_system || "", true);

    document.querySelectorAll("#themeGrid .md-filter-chip[data-theme]").forEach((chip) => {
      chip.classList.toggle("active", chip.dataset.theme === c.theme);
    });

    refreshDynamicValueLabels(c);
    syncCanvasMonetPanel(c);
    if (nav && typeof nav.syncMd3Selects === "function") nav.syncMd3Selects();
    if (nav && typeof nav.syncMd3Sliders === "function") nav.syncMd3Sliders();
    if (sim && typeof sim.sync === "function") sim.sync();
  }

  function applyStaticTranslationsForLegacy() {
    document
      .querySelectorAll(
        "#simMiniDock [data-i18n], #panel-display [data-i18n], #panel-runtime article:not(#cardServiceFilters) [data-i18n]"
      )
      .forEach((el) => {
        el.textContent = t(el.getAttribute("data-i18n"));
      });
    document
      .querySelectorAll(
        "#panel-display [data-i18n-placeholder], #panel-runtime article:not(#cardServiceFilters) [data-i18n-placeholder]"
      )
      .forEach((el) => {
        el.setAttribute("placeholder", t(el.getAttribute("data-i18n-placeholder")));
      });
    if (nav && typeof nav.syncMd3Selects === "function") nav.syncMd3Selects();
    if (nav && typeof nav.syncMd3Sliders === "function") nav.syncMd3Sliders();
    refreshDynamicValueLabels(draftConfigSignal.peek());
    if (sim && typeof sim.sync === "function") sim.sync();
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
  };

  function collectConfigFromControls(event) {
    const prevSnapshotConfig = cloneConfig(draftConfigSignal.peek());
    const nextCfg = cloneConfig(prevSnapshotConfig);
    const isCommit = event?.type === "change" || event?.type === "blur";
    const eventTargetId = event?.target?.id;
    const singleUpdater =
      eventTargetId && Object.prototype.hasOwnProperty.call(CONTROL_UPDATERS, eventTargetId)
        ? CONTROL_UPDATERS[eventTargetId]
        : null;

    if (!singleUpdater) return;
    singleUpdater(nextCfg, event.target, isCommit);

    const dragCancelled = event?.target?.dataset?.dragCancelled === "1";
    const unchanged = configsEqual(prevSnapshotConfig, nextCfg);
    if (unchanged && isCommit && !dragCancelled) {
      clearActiveEditSession();
      return;
    }

    if (dragCancelled) {
      rollbackCancelledDrag(nextCfg);
      return;
    }

    replaceDraftConfig(nextCfg, {
      recordUndo: true,
      sessionKey: `ctrl:${eventTargetId}`,
      isContinuous: event?.type === "input",
    });

    if (eventTargetId === "cfgPadTop" || eventTargetId === "cfgPadBottom" || eventTargetId === "cfgPadX") {
      sim?.setMarginHighlight?.(1200);
    }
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

  nav.bindMd3Selects();
  nav.bindMd3Sliders();
  sim.bindSimulatorUi();

  document.querySelectorAll(".md-filter-chip[data-theme]").forEach((btn) => {
    btn.addEventListener("click", () => {
      updateConfigField("theme", btn.dataset.theme || "tokyo-night", "theme", false);
    });
  });

  const btnCanvasAuto = document.getElementById("btnCanvasMonetAuto");
  if (btnCanvasAuto) {
    btnCanvasAuto.addEventListener("click", () => {
      updateConfigField("monet_seed", "", "canvas-monet", false);
      theme.syncMonetCanvasSwatch();
    });
  }

  document.querySelectorAll("#canvasMonetControls .canvas-seed-dot").forEach((dot) => {
    dot.addEventListener("click", () => {
      const hex = theme.normalizeHexColor(dot.dataset.canvasSeed);
      if (!hex) return;
      updateConfigField("monet_seed", hex, "canvas-monet", false);
      theme.syncMonetCanvasSwatch();
    });
  });

  const canvasPicker = document.getElementById("cfgCanvasMonetPicker");
  if (canvasPicker) {
    const onCanvasPickerUpdate = (e) => {
      const hex = theme.normalizeHexColor(canvasPicker.value);
      if (!hex) return;
      updateConfigField("monet_seed", hex, "canvas-monet-picker", e.type === "input");
      theme.syncMonetCanvasSwatch();
    };
    canvasPicker.addEventListener("input", onCanvasPickerUpdate);
    canvasPicker.addEventListener("change", onCanvasPickerUpdate);
  }

  const controlIds = Object.keys(CONTROL_UPDATERS);
  for (const id of controlIds) {
    const el = document.getElementById(id);
    if (!el) continue;
    el.addEventListener("input", collectConfigFromControls);
    el.addEventListener("change", collectConfigFromControls);
    if (DEBOUNCED_NUMBER_IDS.has(id)) {
      el.addEventListener("blur", collectConfigFromControls);
    }
  }

  const btnResetDisplay = document.getElementById("btnResetDisplayDefaults");
  if (btnResetDisplay) {
    btnResetDisplay.addEventListener("pointerdown", () => suppressNextChipBlur());
    btnResetDisplay.addEventListener("click", () => {
      resetSection(DISPLAY_SECTION_FIELDS, "reset:display");
      showToast(t("toast_reset_section_undo"));
    });
  }

  const btnResetRuntime = document.getElementById("btnResetRuntimeDefaults");
  if (btnResetRuntime) {
    btnResetRuntime.addEventListener("pointerdown", () => suppressNextChipBlur());
    btnResetRuntime.addEventListener("click", () => {
      resetSection(RUNTIME_SECTION_FIELDS, "reset:runtime");
      showToast(t("toast_reset_section_undo"));
    });
  }

  effect(() => {
    void langSignal.value;
    applyStaticTranslationsForLegacy();
  });

  effect(() => {
    const cfg = draftConfigSignal.value;
    const syncNonce = externalSyncNonceSignal.value;
    void wallpaperSeedHexSignal.value;
    const forceTextInputs = syncNonce !== lastAppliedSyncNonce;
    lastAppliedSyncNonce = syncNonce;
    syncControlsFromConfig(cfg, forceTextInputs);
  });

  effect(() => {
    const hasPreservedColors = hasPreservedColorsComputed.value;
    document
      .getElementById("displayColorsPreservedBadge")
      ?.classList.toggle("hidden", !hasPreservedColors);
  });
}
