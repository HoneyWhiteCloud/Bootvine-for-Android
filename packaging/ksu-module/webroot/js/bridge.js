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
    ignored_failures: [],
    theme: "tokyo-night",
    style: "kmscon",
    orientation: "auto",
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
    pin_timeline: true,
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
          simScaleMode: parsed.simScaleMode || "fit",
          simDemoRes: parsed.simDemoRes || "1080x2376",
          miniPreviewCollapsed: Boolean(parsed.miniPreviewCollapsed),
        };
      }
    } catch (_) {}
    return {
      lang: "auto",
      colorMode: "auto",
      seedSource: "monet",
      simScaleMode: "fit",
      simDemoRes: "1080x2376",
      miniPreviewCollapsed: false,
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
    preservedColorsToml: "",
    preservedColorsLoaded: false,
    undoStack: [],
    isDirty: false,
    buildNoticeDismissed: false,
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
      const escapedKey = k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      str = str.replace(new RegExp(`\\{${escapedKey}\\}`, "g"), () => String(v));
    }
    return str;
  }

  function detectNativeBridge() {
    return typeof window.ksu !== "undefined" && typeof window.ksu.exec === "function";
  }

  function execRoot(command, timeoutMs = 0) {
    return new Promise((resolve) => {
      if (!detectNativeBridge()) {
        resolve({ errno: 127, stdout: "", stderr: "browser-demo-mode" });
        return;
      }
      cbSeq += 1;
      const cbName = `__bootvine_cb_${Date.now()}_${cbSeq}`;
      let settled = false;
      let timer = null;
      const finish = (result) => {
        if (settled) return;
        settled = true;
        if (timer) {
          clearTimeout(timer);
          timer = null;
        }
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
      if (timeoutMs > 0) {
        timer = setTimeout(() => {
          if (settled) return;
          settled = true;
          timer = null;
          window[cbName] = () => {
            delete window[cbName];
          };
          setTimeout(() => {
            delete window[cbName];
          }, 30000);
          resolve({ errno: 124, stdout: "", stderr: `ksu.exec timed out after ${timeoutMs}ms` });
        }, timeoutMs);
      }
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
    return execRoot(command, timeoutMs);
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
    const box = document.getElementById("toastBox");
    if (box) {
      box.textContent = msg;
      box.classList.add("show");
      if (toastTimer) clearTimeout(toastTimer);
      toastTimer = setTimeout(() => box.classList.remove("show"), 2400);
      return;
    }
    if (typeof window.ksu !== "undefined" && typeof window.ksu.toast === "function") {
      try {
        window.ksu.toast(msg);
      } catch (_) {}
    }
  }

  async function copyTextToClipboard(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (_) {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      ta.style.pointerEvents = "none";
      document.body.appendChild(ta);
      ta.select();
      let ok = false;
      try {
        ok = document.execCommand("copy");
      } catch (_) {}
      ta.remove();
      return ok;
    }
  }

  function createMenuCheckSvg() {
    const svgNS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(svgNS, "svg");
    svg.setAttribute("class", "md-menu-check");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "2.4");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    svg.setAttribute("aria-hidden", "true");
    const poly = document.createElementNS(svgNS, "polyline");
    poly.setAttribute("points", "20 6 9 17 4 12");
    svg.appendChild(poly);
    return svg;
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

  function clampInt(raw, min, max, fallback) {
    if (raw === "" || raw === null || raw === undefined) return fallback;
    const n = Number(raw);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(min, Math.min(max, Math.round(n)));
  }

  function clampFloat(raw, min, max, fallback) {
    if (raw === "" || raw === null || raw === undefined) return fallback;
    const n = Number(raw);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(min, Math.min(max, n));
  }

  function escapeTomlString(str) {
    return String(str ?? "")
      .replace(/\r\n|\r|\n/g, " ")
      .replace(/\\/g, "\\\\")
      .replace(/"/g, '\\"')
      .replace(/\x08/g, "\\b")
      .replace(/\f/g, "\\f")
      .replace(/\t/g, "\\t")
      .replace(/[\x00-\x1f\x7f]/g, (ch) =>
        `\\u${ch.charCodeAt(0).toString(16).padStart(4, "0")}`
      );
  }

  function parseTomlTableHeaderRoot(trimmedLine) {
    if (!trimmedLine.startsWith("[")) return null;
    const isArrayTable = trimmedLine.startsWith("[[");
    const openLen = isArrayTable ? 2 : 1;
    const closeToken = isArrayTable ? "]]" : "]";
    let inDouble = false;
    let inSingle = false;
    let escaped = false;
    let closeIdx = -1;
    for (let i = openLen; i < trimmedLine.length; i += 1) {
      const ch = trimmedLine[i];
      if (inDouble) {
        if (escaped) {
          escaped = false;
        } else if (ch === "\\") {
          escaped = true;
        } else if (ch === '"') {
          inDouble = false;
        }
        continue;
      }
      if (inSingle) {
        if (ch === "'") inSingle = false;
        continue;
      }
      if (ch === '"') {
        inDouble = true;
      } else if (ch === "'") {
        inSingle = true;
      } else if (ch === "#") {
        break;
      } else if (isArrayTable ? ch === "]" && trimmedLine[i + 1] === "]" : ch === "]") {
        closeIdx = i;
        break;
      }
    }
    if (closeIdx < 0) return null;
    const after = trimmedLine.slice(closeIdx + closeToken.length).trim();
    if (after && !after.startsWith("#")) return null;
    const inner = trimmedLine.slice(openLen, closeIdx).trim();
    if (!inner) return null;
    const segMatch = inner.match(/^(?:"((?:[^"\\]|\\.)*)"|'([^']*)'|([A-Za-z0-9_-]+))\s*(?:\.|$)/);
    if (!segMatch) return null;
    return segMatch[1] ?? segMatch[2] ?? segMatch[3] ?? null;
  }

  function extractColorsTomlSections(rawToml) {
    const text = String(rawToml ?? "");
    if (!text) return "";
    const lines = text.split(/\r?\n/);
    const sections = [];
    let current = null;
    let multilineDelim = null;

    const flushCurrent = () => {
      if (!current) return;
      while (current.length > 0 && current[current.length - 1].trim() === "") {
        current.pop();
      }
      if (current.length > 0) sections.push(current.join("\n"));
      current = null;
    };

    for (const line of lines) {
      const trimmed = line.trim();
      if (!multilineDelim) {
        const rootKey = parseTomlTableHeaderRoot(trimmed);
        if (rootKey !== null) {
          flushCurrent();
          if (rootKey === "colors") {
            current = [line];
          }
          continue;
        }
      }

      if (current) {
        current.push(line);
      }

      let i = 0;
      let inSingle = false;
      let inDouble = false;
      let escaped = false;
      while (i < line.length) {
        if (multilineDelim) {
          if (multilineDelim === '"""' && line[i] === "\\" && !escaped) {
            escaped = true;
            i += 1;
            continue;
          }
          if (!escaped && line.startsWith(multilineDelim, i)) {
            multilineDelim = null;
            i += 3;
            continue;
          }
          escaped = false;
          i += 1;
          continue;
        }
        const ch = line[i];
        if (inDouble) {
          if (escaped) escaped = false;
          else if (ch === "\\") escaped = true;
          else if (ch === '"') inDouble = false;
          i += 1;
          continue;
        }
        if (inSingle) {
          if (ch === "'") inSingle = false;
          i += 1;
          continue;
        }
        if (ch === "#") break;
        if (line.startsWith('"""', i)) {
          multilineDelim = '"""';
          i += 3;
        } else if (line.startsWith("'''", i)) {
          multilineDelim = "'''";
          i += 3;
        } else if (ch === '"') {
          inDouble = true;
          i += 1;
        } else if (ch === "'") {
          inSingle = true;
          i += 1;
        } else {
          i += 1;
        }
      }
    }

    flushCurrent();
    return sections.join("\n\n").trim();
  }

  function normalizeOrientation(rawVal) {
    const norm = String(rawVal || "").trim().toLowerCase();
    return norm === "portrait" || norm === "landscape" ? norm : "auto";
  }

  function parseCommaList(raw) {
    const parts = Array.isArray(raw) ? raw : String(raw ?? "").split(/[,，;\n]+/);
    const seen = new Set();
    const result = [];
    for (const entry of parts) {
      const trimmed = String(entry ?? "").trim();
      if (!trimmed || seen.has(trimmed)) continue;
      seen.add(trimmed);
      result.push(trimmed);
    }
    return result;
  }

  function normalizeMonetSeedHex(raw) {
    if (UI.theme && typeof UI.theme.normalizeHexColor === "function") {
      return UI.theme.normalizeHexColor(raw);
    }
    const clean = String(raw || "").trim().replace(/^#/, "");
    if (/^[0-9a-fA-F]{6}$/.test(clean)) return `#${clean.toLowerCase()}`;
    if (/^[0-9a-fA-F]{8}$/.test(clean)) return `#${clean.slice(2, 8).toLowerCase()}`;
    if (/^[0-9a-fA-F]{3}$/.test(clean)) {
      return `#${clean
        .split("")
        .map((c) => c + c)
        .join("")
        .toLowerCase()}`;
    }
    return "";
  }

  function countChangedConfigFields(cfgA, cfgB) {
    const a = cfgA || {};
    const b = cfgB || {};
    let changed = 0;
    for (const key of Object.keys(DEFAULT_CONFIG)) {
      const defVal = DEFAULT_CONFIG[key];
      if (key === "orientation") {
        if (normalizeOrientation(a[key] ?? defVal) !== normalizeOrientation(b[key] ?? defVal)) {
          changed += 1;
        }
        continue;
      }
      if (key === "monet_seed") {
        const normA = normalizeMonetSeedHex(a.monet_seed);
        const normB = normalizeMonetSeedHex(b.monet_seed);
        if (a.theme === "monet" || b.theme === "monet" || Boolean(normA) !== Boolean(normB)) {
          if (normA !== normB) changed += 1;
        }
        continue;
      }
      if (Array.isArray(defVal)) {
        const arrA = Array.isArray(a[key]) ? a[key] : defVal;
        const arrB = Array.isArray(b[key]) ? b[key] : defVal;
        if (arrA.length !== arrB.length || arrA.some((v, idx) => v !== arrB[idx])) {
          changed += 1;
        }
        continue;
      }
      const valA = a[key] === undefined ? defVal : a[key];
      const valB = b[key] === undefined ? defVal : b[key];
      if (valA !== valB) {
        changed += 1;
      }
    }
    return changed;
  }

  function formatPreviewSpeed(rawVal) {
    const speed = clampFloat(rawVal, 0.5, 8.0, DEFAULT_CONFIG.preview_speed);
    return Math.round(speed * 100) % 10 !== 0 ? speed.toFixed(2) : speed.toFixed(1);
  }

  function formatTomlStringArray(arr) {
    if (!Array.isArray(arr) || arr.length === 0) return "[]";
    return `[${arr.map((item) => `"${escapeTomlString(item)}"`).join(", ")}]`;
  }

  function serializeConfigToToml(cfg, _fallbackMonetHex = "", preservedColorsToml = "") {
    const keepFinishedMs = clampInt(cfg.keep_finished_ms, 0, 60000, DEFAULT_CONFIG.keep_finished_ms);
    const hideShorterMs = clampInt(cfg.hide_shorter_ms, 0, 60000, DEFAULT_CONFIG.hide_shorter_ms);
    const keepFinalMs = clampInt(cfg.keep_final_ms, 0, 60000, DEFAULT_CONFIG.keep_final_ms);
    const waitDmMs = clampInt(cfg.wait_dm_ms, 0, 60000, DEFAULT_CONFIG.wait_dm_ms);

    const fps = clampInt(cfg.fps, 15, 120, DEFAULT_CONFIG.fps);
    const previewSpeed = clampFloat(cfg.preview_speed, 0.5, 8.0, DEFAULT_CONFIG.preview_speed);
    const maxLiveSeconds = clampInt(cfg.max_live_seconds, 20, 300, DEFAULT_CONFIG.max_live_seconds);
    const sfWaitSeconds = clampInt(cfg.sf_wait_seconds, 10, 90, DEFAULT_CONFIG.sf_wait_seconds);

    const columns = clampInt(cfg.columns, 44, 128, DEFAULT_CONFIG.columns);
    const padTop = clampInt(cfg.pad_top, 0, 400, DEFAULT_CONFIG.pad_top);
    const padBottom = clampInt(cfg.pad_bottom, 0, 400, DEFAULT_CONFIG.pad_bottom);
    const padX = clampInt(cfg.pad_x, 0, 240, DEFAULT_CONFIG.pad_x);
    const lineHeightPercent = clampInt(
      cfg.line_height_percent,
      92,
      150,
      DEFAULT_CONFIG.line_height_percent
    );
    const bgOpacity = clampInt(cfg.bg_opacity, 35, 100, DEFAULT_CONFIG.bg_opacity);
    const fadeOutMs = clampInt(cfg.fade_out_ms, 0, 2500, DEFAULT_CONFIG.fade_out_ms);
    const maxTimelineRuns = clampInt(
      cfg.max_timeline_runs,
      1,
      12,
      DEFAULT_CONFIG.max_timeline_runs
    );

    const previewSpeedText = formatPreviewSpeed(previewSpeed);

    const lines = [
      "[timing]",
      `keep-finished-units-for = "${keepFinishedMs}ms"`,
      `hide-runs-shorter-than = "${hideShorterMs}ms"`,
      `keep-final-frame-for = "${keepFinalMs}ms"`,
      `wait-for-display-manager = "${waitDmMs}ms"`,
      "",
      "[android]",
      `enabled-on-boot = ${Boolean(cfg.enabled_on_boot)}`,
      `edition-mode = "${escapeTomlString(cfg.edition_mode)}"`,
      `fps = ${fps}`,
      `preview-speed = ${previewSpeedText}`,
      `max-live-seconds = ${maxLiveSeconds}`,
      `sf-wait-seconds = ${sfWaitSeconds}`,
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
      `orientation = "${escapeTomlString(normalizeOrientation(cfg.orientation))}"`,
      ...(cfg.theme === "monet" || cfg.monet_seed
        ? [`monet-seed = "${escapeTomlString(cfg.monet_seed || "")}"`]
        : []),
      `columns = ${columns}`,
      `column-layout = "${escapeTomlString(cfg.column_layout)}"`,
      `pad-top = ${padTop}`,
      `pad-bottom = ${padBottom}`,
      `pad-x = ${padX}`,
      `line-height-percent = ${lineHeightPercent}`,
      `nerd-icons = "${escapeTomlString(cfg.nerd_icons)}"`,
      `bg-opacity = ${bgOpacity}`,
      `fade-out-ms = ${fadeOutMs}`,
      "",
      "[panels]",
      `show-timeline = ${Boolean(cfg.show_timeline)}`,
      `pin-timeline = ${Boolean(cfg.pin_timeline)}`,
      `max-timeline-runs = ${maxTimelineRuns}`,
      `show-failures = ${Boolean(cfg.show_failures)}`,
    ];

    const preserved = String(preservedColorsToml ?? "").trim();
    if (preserved) {
      lines.push("", preserved);
    }
    lines.push("");
    return lines.join("\n");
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
    copyTextToClipboard,
    createMenuCheckSvg,
    utf8ToBase64,
    shQuote,
    clampInt,
    clampFloat,
    normalizeOrientation,
    parseCommaList,
    countChangedConfigFields,
    formatPreviewSpeed,
    escapeTomlString,
    extractColorsTomlSections,
    serializeConfigToToml,
  };
})();
