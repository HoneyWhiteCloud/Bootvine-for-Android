(() => {
  "use strict";

  const UI = (window.BootvineUI = window.BootvineUI || {});

  const MODULE_DIR = "/data/adb/modules/bootvine";
  const BIN_PATH = `${MODULE_DIR}/bin/bootvine-android`;
  const CONFIG_PATH = `${MODULE_DIR}/config.toml`;
  const LOG_PATH = "/dev/bootvine.log";
  const PREFS_KEY = "bootvine_webui_prefs_v2";
  const GITHUB_REPO_URL = "https://github.com/HoneyWhiteCloud/Bootvine-for-Android";
  const GITHUB_ISSUES_URL = `${GITHUB_REPO_URL}/issues`;
  const STARTUP_TIMEOUT_MS = 5000;
  const ENABLE_BROWSER_DEMO = /* @DEMO_FLAG_START */ true /* @DEMO_FLAG_END */;

  const DEFAULT_CONFIG = {
    keep_finished_ms: 1600,
    hide_shorter_ms: 250,
    keep_final_ms: 2000,
    wait_dm_ms: 5000,
    enabled_on_boot: true,
    edition_mode: "auto",
    fps: 60,
    preview_speed: 2.5,
    max_live_seconds: 90,
    sf_wait_seconds: 35,
    enable_kmsg: true,
    enable_logcat: true,
    enable_vendor_probe: true,
    show_root_modules: true,
    hide_kernel_suffix: true,
    custom_host: "",
    custom_system: "",
    extra_daemons: [],
    ignored_failures: ["wifisar", "catSuspendMode", "dump_mem_info"],
    theme: "tokyo-night",
    style: "kmscon",
    monet_seed: "",
    columns: 68,
    column_layout: "auto",
    pad_top: 0,
    pad_bottom: 0,
    pad_x: 0,
    line_height_percent: 104,
    nerd_icons: "auto",
    bg_opacity: 100,
    fade_out_ms: 420,
    show_timeline: true,
    max_timeline_runs: 5,
    show_failures: true,
  };

  function loadUiPrefs() {
    try {
      const raw = localStorage.getItem(PREFS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        return {
          lang: parsed.lang || "auto",
          colorMode: parsed.colorMode || "auto",
          seedSource: parsed.seedSource || "monet",
          simOrientation: parsed.simOrientation || "auto",
          simScaleMode: parsed.simScaleMode || "fit",
          simDemoRes: parsed.simDemoRes || "1080x2376",
        };
      }
    } catch (_) {}
    return {
      lang: "auto",
      colorMode: "auto",
      seedSource: "monet",
      simOrientation: "auto",
      simScaleMode: "fit",
      simDemoRes: "1080x2376",
    };
  }

  const initialUiPrefs = loadUiPrefs();

  const state = {
    isNativeBridge: false,
    currentReport: null,
    currentBootReport: null,
    config: { ...DEFAULT_CONFIG },
    savedConfig: {
      ...DEFAULT_CONFIG,
      extra_daemons: [],
      ignored_failures: [...DEFAULT_CONFIG.ignored_failures],
    },
    savedSeedSource: initialUiPrefs.seedSource,
    undoStack: [],
    isDirty: false,
    hostMonetTokens: null,
    wallpaperSeedHex: "#4f63ac",
    uiPrefs: initialUiPrefs,
    startupDiag: {
      startedAtIso: new Date().toISOString(),
      startedAtPerf: typeof performance !== "undefined" ? performance.now() : Date.now(),
      ready: false,
      attempts: 0,
      lastProbeErrno: null,
      lastProbeStderr: "",
      lastProbeStdoutHead: "",
      events: [],
    },
  };

  let cbSeq = 0;
  let toastTimer = null;

  function saveUiPrefs() {
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(state.uiPrefs));
    } catch (_) {}
  }

  function recordDiagEvent(msg) {
    const nowPerf = typeof performance !== "undefined" ? performance.now() : Date.now();
    const elapsedMs = Math.max(0, Math.round(nowPerf - state.startupDiag.startedAtPerf));
    state.startupDiag.events.push(`[+${elapsedMs}ms] ${msg}`);
    if (state.startupDiag.events.length > 40) {
      state.startupDiag.events.shift();
    }
  }

  function mapTagToLang(tag) {
    const lower = String(tag || "").trim().toLowerCase();
    if (!lower) return null;
    if (
      lower.includes("hant") ||
      lower.includes("zh-tw") ||
      lower.includes("zh_tw") ||
      lower.includes("zh-hk") ||
      lower.includes("zh_hk") ||
      lower.includes("zh-mo") ||
      lower.includes("zh_mo")
    ) {
      return "zh-TW";
    }
    if (lower.startsWith("zh")) return "zh-CN";
    return "en";
  }

  function activeLang() {
    if (state.uiPrefs.lang && state.uiPrefs.lang !== "auto") {
      return state.uiPrefs.lang;
    }
    if (state.currentReport?.meta?.detected_lang) {
      const fromDevice = mapTagToLang(state.currentReport.meta.detected_lang);
      if (fromDevice) return fromDevice;
    }
    const navList = navigator.languages || [navigator.language || "zh-CN"];
    for (const entry of navList) {
      const resolved = mapTagToLang(entry);
      if (resolved) return resolved;
    }
    return "zh-CN";
  }

  function t(key, vars = {}) {
    const lang = activeLang();
    const dict = window.BOOTVINE_I18N[lang] || window.BOOTVINE_I18N["zh-CN"];
    let str = dict[key] ?? window.BOOTVINE_I18N["zh-CN"][key] ?? key;
    for (const [k, v] of Object.entries(vars)) {
      str = str.replaceAll(`{${k}}`, String(v));
    }
    return str;
  }

  function detectNativeBridge() {
    return typeof window.ksu !== "undefined" && typeof window.ksu.exec === "function";
  }

  function execRoot(command) {
    return new Promise((resolve) => {
      if (!detectNativeBridge()) {
        resolve({ errno: 127, stdout: "", stderr: "browser-demo-mode" });
        return;
      }
      cbSeq += 1;
      const cbName = `__bootvine_cb_${Date.now()}_${cbSeq}`;
      let settled = false;
      const finish = (result) => {
        if (settled) return;
        settled = true;
        delete window[cbName];
        resolve(result);
      };
      window[cbName] = (errno, stdout, stderr) => {
        finish({
          errno: Number(errno ?? 0),
          stdout: String(stdout ?? ""),
          stderr: String(stderr ?? ""),
        });
      };
      try {
        // Android WebView @JavascriptInterface always reports Function.length === 0,
        // and the 1-arg ksu.exec(cmd) overload (ShellUtils.fastCmd) only returns the
        // last line of stdout. Always prefer the standard 3-arg async callback API.
        const maybeSync = window.ksu.exec(command, "{}", cbName);
        if (typeof maybeSync === "string") {
          finish({ errno: 0, stdout: maybeSync, stderr: "" });
        }
      } catch (asyncErr) {
        try {
          const out = window.ksu.exec(command);
          finish({ errno: 0, stdout: String(out ?? ""), stderr: "" });
        } catch (syncErr) {
          finish({ errno: 1, stdout: "", stderr: String(syncErr || asyncErr) });
        }
      }
    });
  }

  function execRootWithTimeout(command, timeoutMs = 4200) {
    return new Promise((resolve) => {
      let done = false;
      const timer = setTimeout(() => {
        if (done) return;
        done = true;
        resolve({ errno: 124, stdout: "", stderr: `ksu.exec timed out after ${timeoutMs}ms` });
      }, timeoutMs);
      execRoot(command).then((res) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve(res);
      });
    });
  }

  const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms));

  function parseJsonFromStdout(raw) {
    const trimmed = String(raw ?? "").trim();
    const start = trimmed.indexOf("{");
    const end = trimmed.lastIndexOf("}");
    if (start < 0 || end <= start) return null;
    try {
      return JSON.parse(trimmed.slice(start, end + 1));
    } catch (_) {
      return null;
    }
  }

  function showToast(msg) {
    if (typeof window.ksu !== "undefined" && typeof window.ksu.toast === "function") {
      try {
        window.ksu.toast(msg);
      } catch (_) {}
    }
    const box = document.getElementById("toastBox");
    if (!box) return;
    box.textContent = msg;
    box.classList.add("show");
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => box.classList.remove("show"), 2400);
  }

  function utf8ToBase64(str) {
    const bytes = new TextEncoder().encode(str);
    let binary = "";
    for (let i = 0; i < bytes.length; i += 1) {
      binary += String.fromCharCode(bytes[i]);
    }
    return btoa(binary);
  }

  function shQuote(str) {
    return `'${String(str ?? "").replace(/'/g, "'\\''")}'`;
  }

  function escapeTomlString(str) {
    return String(str ?? "")
      .replace(/\\/g, "\\\\")
      .replace(/"/g, '\\"')
      .replace(/\n/g, " ");
  }

  function formatTomlStringArray(arr) {
    if (!Array.isArray(arr) || arr.length === 0) return "[]";
    return `[${arr.map((item) => `"${escapeTomlString(item)}"`).join(", ")}]`;
  }

  function serializeConfigToToml(cfg, fallbackMonetHex = "#4f63ac") {
    return [
      "[timing]",
      `keep-finished-units-for = "${Math.round(cfg.keep_finished_ms)}ms"`,
      `hide-runs-shorter-than = "${Math.round(cfg.hide_shorter_ms)}ms"`,
      `keep-final-frame-for = "${Math.round(cfg.keep_final_ms)}ms"`,
      `wait-for-display-manager = "${Math.round(cfg.wait_dm_ms)}ms"`,
      "",
      "[android]",
      `enabled-on-boot = ${Boolean(cfg.enabled_on_boot)}`,
      `edition-mode = "${escapeTomlString(cfg.edition_mode)}"`,
      `fps = ${Math.round(cfg.fps)}`,
      `preview-speed = ${Number(cfg.preview_speed).toFixed(1)}`,
      `max-live-seconds = ${Math.round(cfg.max_live_seconds)}`,
      `sf-wait-seconds = ${Math.round(cfg.sf_wait_seconds)}`,
      `enable-kmsg = ${Boolean(cfg.enable_kmsg)}`,
      `enable-logcat = ${Boolean(cfg.enable_logcat)}`,
      `enable-vendor-probe = ${Boolean(cfg.enable_vendor_probe)}`,
      `show-root-modules = ${Boolean(cfg.show_root_modules)}`,
      `hide-kernel-suffix = ${Boolean(cfg.hide_kernel_suffix)}`,
      `custom-host = "${escapeTomlString(cfg.custom_host)}"`,
      `custom-system = "${escapeTomlString(cfg.custom_system)}"`,
      `extra-daemons = ${formatTomlStringArray(cfg.extra_daemons)}`,
      `ignored-failures = ${formatTomlStringArray(cfg.ignored_failures)}`,
      "",
      "[display]",
      `theme = "${escapeTomlString(cfg.theme)}"`,
      `style = "${escapeTomlString(cfg.style || "kmscon")}"`,
      ...(cfg.theme === "monet" || cfg.monet_seed
        ? [`monet-seed = "${escapeTomlString(cfg.monet_seed || fallbackMonetHex)}"`]
        : []),
      `columns = ${Math.round(cfg.columns)}`,
      `column-layout = "${escapeTomlString(cfg.column_layout)}"`,
      `pad-top = ${Math.round(cfg.pad_top)}`,
      `pad-bottom = ${Math.round(cfg.pad_bottom)}`,
      `pad-x = ${Math.round(cfg.pad_x)}`,
      `line-height-percent = ${Math.round(cfg.line_height_percent)}`,
      `nerd-icons = "${escapeTomlString(cfg.nerd_icons)}"`,
      `bg-opacity = ${Math.round(cfg.bg_opacity)}`,
      `fade-out-ms = ${Math.round(cfg.fade_out_ms)}`,
      "",
      "[panels]",
      `show-timeline = ${Boolean(cfg.show_timeline)}`,
      `max-timeline-runs = ${Math.round(cfg.max_timeline_runs)}`,
      `show-failures = ${Boolean(cfg.show_failures)}`,
      "",
    ].join("\n");
  }

  UI.constants = {
    MODULE_DIR,
    BIN_PATH,
    CONFIG_PATH,
    LOG_PATH,
    PREFS_KEY,
    GITHUB_REPO_URL,
    GITHUB_ISSUES_URL,
    STARTUP_TIMEOUT_MS,
    ENABLE_BROWSER_DEMO,
    DEFAULT_CONFIG,
  };
  UI.state = state;
  UI.bridge = {
    saveUiPrefs,
    recordDiagEvent,
    mapTagToLang,
    activeLang,
    t,
    detectNativeBridge,
    execRoot,
    execRootWithTimeout,
    sleepMs,
    parseJsonFromStdout,
    showToast,
    utf8ToBase64,
    shQuote,
    serializeConfigToToml,
  };
})();
