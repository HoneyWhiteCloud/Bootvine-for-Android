(() => {
  "use strict";

  const MODULE_DIR = "/data/adb/modules/bootvine";
  const BIN_PATH = `${MODULE_DIR}/bin/bootvine-android`;
  const CONFIG_PATH = `${MODULE_DIR}/config.toml`;
  const LOG_PATH = "/dev/bootvine.log";
  const PREFS_KEY = "bootvine_webui_prefs_v2";
  const GITHUB_REPO_URL = "https://github.com/HoneyWhiteCloud/Bootvine-for-Android";
  const GITHUB_ISSUES_URL = `${GITHUB_REPO_URL}/issues`;
  const STARTUP_TIMEOUT_MS = 5000;
  const ENABLE_BROWSER_DEMO = /* @DEMO_FLAG_START */ true /* @DEMO_FLAG_END */;

  const startupDiag = {
    startedAtIso: new Date().toISOString(),
    startedAtPerf: typeof performance !== "undefined" ? performance.now() : Date.now(),
    ready: false,
    attempts: 0,
    lastProbeErrno: null,
    lastProbeStderr: "",
    lastProbeStdoutHead: "",
    events: [],
  };

  function recordDiagEvent(msg) {
    const nowPerf = typeof performance !== "undefined" ? performance.now() : Date.now();
    const elapsedMs = Math.max(0, Math.round(nowPerf - startupDiag.startedAtPerf));
    startupDiag.events.push(`[+${elapsedMs}ms] ${msg}`);
    if (startupDiag.events.length > 40) {
      startupDiag.events.shift();
    }
  }

  const THEME_PALETTES = {
    "tokyo-night": {
      name: "Tokyo Night",
      bg: "#000000",
      fg: "#c0caf5",
      soft: "#a9b1d6",
      muted: "#565f89",
      rule: "#414868",
      primary: "#7aa2f7",
      secondary: "#bb9af7",
      teal: "#73daca",
      ok: "#9ece6a",
      warn: "#ff9e64",
      err: "#f7768e",
    },
    "catppuccin-mocha": {
      name: "Catppuccin Mocha",
      bg: "#000000",
      fg: "#cdd6f4",
      soft: "#a6adc8",
      muted: "#6c7086",
      rule: "#45475a",
      primary: "#89b4fa",
      secondary: "#cba6f7",
      teal: "#94e2d5",
      ok: "#a6e3a1",
      warn: "#fab387",
      err: "#f38ba8",
    },
    "gruvbox-dark": {
      name: "Gruvbox Dark",
      bg: "#000000",
      fg: "#ebdbb2",
      soft: "#d5c4a1",
      muted: "#928374",
      rule: "#504945",
      primary: "#83a598",
      secondary: "#d3869b",
      teal: "#8ec07c",
      ok: "#b8bb26",
      warn: "#fe8019",
      err: "#fb4934",
    },
    nord: {
      name: "Nord",
      bg: "#000000",
      fg: "#eceff4",
      soft: "#d8dee9",
      muted: "#616e88",
      rule: "#4c566a",
      primary: "#81a1c1",
      secondary: "#b48ead",
      teal: "#8fbcbb",
      ok: "#a3be8c",
      warn: "#ebcb8b",
      err: "#bf616a",
    },
    "oled-mono": {
      name: "OLED Mono",
      bg: "#000000",
      fg: "#f4f4f6",
      soft: "#b8b8c2",
      muted: "#686873",
      rule: "#3e3e46",
      primary: "#e4e4ea",
      secondary: "#b4b4c0",
      teal: "#9e9eaa",
      ok: "#e8e8ee",
      warn: "#ffffff",
      err: "#ff8a8a",
    },
    "phosphor-green": {
      name: "Phosphor CRT",
      bg: "#000000",
      fg: "#7cff9b",
      soft: "#52d672",
      muted: "#287a3e",
      rule: "#1e5c2f",
      primary: "#4ef57a",
      secondary: "#36c95e",
      teal: "#64e889",
      ok: "#7cff9b",
      warn: "#d2ff6e",
      err: "#ff7a7a",
    },
    "amber-crt": {
      name: "Amber CRT",
      bg: "#000000",
      fg: "#ffc864",
      soft: "#e0a242",
      muted: "#8c5e1c",
      rule: "#634214",
      primary: "#ffb642",
      secondary: "#e89125",
      teal: "#f5a638",
      ok: "#ffc864",
      warn: "#ffe49e",
      err: "#ff785a",
    },
  };

  const MOCK_AXIS_SPAN_SEC = 18;
  const MOCK_TIMELINE_MILESTONES = [
    { label: "Stage 1 (28 units)", start: 0.0, end: 9.4 },
    { label: "phase-100 (11 units)", start: 9.4, end: 12.6 },
  ];
  const MOCK_TIMELINE_FINISHED = [
    { label: "vold · fscrypt", start: 1.6, end: 5.1, isModule: false },
    { label: "ksu-post-fs-data", start: 4.8, end: 6.9, isModule: true },
    { label: "surfaceflinger", start: 6.0, end: 8.8, isModule: false },
    { label: "Zygote64 Preload", start: 9.4, end: 13.3, isModule: false },
    { label: "SystemServerInit", start: 10.8, end: 14.4, isModule: false },
    { label: "StorageManager", start: 12.6, end: 14.7, isModule: false },
    { label: "ConnectivityService", start: 13.8, end: 15.6, isModule: false },
    { label: "InputMethodManager", start: 15.1, end: 16.0, isModule: false },
    { label: "AudioService", start: 15.8, end: 16.5, isModule: false },
    { label: "BiometricService", start: 16.1, end: 16.55, isModule: false },
  ];
  const MOCK_TIMELINE_RUNNING = {
    label: "PackageManager",
    queuedAt: 13.4,
    since: 16.38,
    now: 17.8,
  };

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

  let cbSeq = 0;
  let isNativeBridge = false;
  let currentReport = null;
  let currentBootReport = null;
  let nodeFilter = "all";
  let nodeSearchQuery = "";
  let stateConfig = { ...DEFAULT_CONFIG };
  let isDirty = false;
  let toastTimer = null;
  let hostMonetTokens = null;
  let wallpaperSeedHex = "#4f63ac";

  const uiPrefs = loadUiPrefs();

  function loadUiPrefs() {
    try {
      const raw = localStorage.getItem(PREFS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        return {
          lang: parsed.lang || "auto",
          colorMode: parsed.colorMode || "auto",
          seedSource: parsed.seedSource || "monet",
        };
      }
    } catch (_) {}
    return { lang: "auto", colorMode: "auto", seedSource: "monet" };
  }

  function saveUiPrefs() {
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(uiPrefs));
    } catch (_) {}
  }

  /* ======================== i18n Engine ======================== */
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
    if (uiPrefs.lang && uiPrefs.lang !== "auto") {
      return uiPrefs.lang;
    }
    if (currentReport?.meta?.detected_lang) {
      const fromDevice = mapTagToLang(currentReport.meta.detected_lang);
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

  function applyStaticTranslations() {
    const lang = activeLang();
    document.documentElement.lang = lang;
    document.querySelectorAll("[data-i18n]").forEach((el) => {
      const key = el.getAttribute("data-i18n");
      el.textContent = t(key);
    });
    document.querySelectorAll("[data-i18n-placeholder]").forEach((el) => {
      const key = el.getAttribute("data-i18n-placeholder");
      el.setAttribute("placeholder", t(key));
    });
    refreshDynamicValueLabels();
    applyThemeToMock(stateConfig.theme);
    if (currentReport) {
      renderCompatReport(currentReport);
    }
    if (currentBootReport) {
      renderBootReport(currentBootReport);
    }
  }

  /* ======================== MD3 Monet Dynamic Color Engine ======================== */
  function hexToHsl(hex) {
    const clean = String(hex).replace("#", "").trim();
    const full =
      clean.length === 3
        ? clean
            .split("")
            .map((c) => c + c)
            .join("")
        : clean.padEnd(6, "0").slice(0, 6);
    const num = Number.parseInt(full, 16);
    const r = ((num >> 16) & 255) / 255;
    const g = ((num >> 8) & 255) / 255;
    const b = (num & 255) / 255;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    let h = 0;
    let s = 0;
    const l = (max + min) / 2;
    if (max !== min) {
      const d = max - min;
      s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
      switch (max) {
        case r:
          h = (g - b) / d + (g < b ? 6 : 0);
          break;
        case g:
          h = (b - r) / d + 2;
          break;
        default:
          h = (r - g) / d + 4;
          break;
      }
      h *= 60;
    }
    return { h: Math.round(h), s: Math.round(s * 100), l: Math.round(l * 100) };
  }

  function hsl(h, s, l) {
    const hue = ((h % 360) + 360) % 360;
    const sat = Math.max(0, Math.min(100, Math.round(s)));
    const lig = Math.max(0, Math.min(100, Math.round(l)));
    return `hsl(${hue} ${sat}% ${lig}%)`;
  }

  function normalizeHexColor(raw) {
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

  function hslToHex(h, sPct, lPct) {
    const hue = ((h % 360) + 360) % 360;
    const s = Math.max(0, Math.min(1, sPct / 100));
    const l = Math.max(0, Math.min(1, lPct / 100));
    const c = (1 - Math.abs(2 * l - 1)) * s;
    const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
    const m = l - c / 2;
    let r1 = 0;
    let g1 = 0;
    let b1 = 0;
    if (hue < 60) [r1, g1, b1] = [c, x, 0];
    else if (hue < 120) [r1, g1, b1] = [x, c, 0];
    else if (hue < 180) [r1, g1, b1] = [0, c, x];
    else if (hue < 240) [r1, g1, b1] = [0, x, c];
    else if (hue < 300) [r1, g1, b1] = [x, 0, c];
    else [r1, g1, b1] = [c, 0, x];
    const toHex = (v) =>
      Math.max(0, Math.min(255, Math.round((v + m) * 255)))
        .toString(16)
        .padStart(2, "0");
    return `#${toHex(r1)}${toHex(g1)}${toHex(b1)}`;
  }

  function cssColorToHex(raw) {
    const direct = normalizeHexColor(raw);
    if (direct) return direct;
    const str = String(raw || "").trim();
    const rgbMatch = str.match(/^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/i);
    if (rgbMatch) {
      const toHex = (n) =>
        Math.max(0, Math.min(255, Math.round(Number(n) || 0)))
          .toString(16)
          .padStart(2, "0");
      return `#${toHex(rgbMatch[1])}${toHex(rgbMatch[2])}${toHex(rgbMatch[3])}`;
    }
    const hslMatch = str.match(/^hsla?\(\s*([-\d.]+)(?:deg)?[\s,]+([\d.]+)%[\s,]+([\d.]+)%/i);
    if (hslMatch) {
      return hslToHex(Number(hslMatch[1]), Number(hslMatch[2]), Number(hslMatch[3]));
    }
    return "";
  }

  function harmonizeHue(designHue, seedHue, amount, maxShift) {
    const diff = ((((seedHue - designHue + 540) % 360) + 360) % 360) - 180;
    const shift = Math.max(-maxShift, Math.min(maxShift, diff * amount));
    return (((designHue + shift) % 360) + 360) % 360;
  }

  function resolveCanvasMonetSeedHex() {
    if (uiPrefs.seedSource && uiPrefs.seedSource !== "monet") {
      const explicit = normalizeHexColor(uiPrefs.seedSource);
      if (explicit) return explicit;
    }
    const fromReport = normalizeHexColor(currentReport?.meta?.monet_seed);
    if (fromReport) return fromReport;
    if (isNativeBridge) {
      const fromHost = cssColorToHex(hostMonetTokens?.["--md-sys-color-primary"]);
      if (fromHost) return fromHost;
      const fromWall = normalizeHexColor(wallpaperSeedHex);
      if (fromWall) return fromWall;
    }
    const fromCfg = normalizeHexColor(stateConfig.monet_seed);
    if (fromCfg) return fromCfg;
    return normalizeHexColor(wallpaperSeedHex) || "#4f63ac";
  }

  function generateMonetTuiPalette(seedHex) {
    const cleanHex = normalizeHexColor(seedHex) || "#4f63ac";
    const { h, s } = hexToHsl(cleanHex);
    let pSat = 12;
    let sSat = 10;
    let nSat = 4;
    let okSat = 46;
    let warnSat = 68;
    let errSat = 68;
    if (s >= 8) {
      pSat = Math.max(54, Math.min(86, s + 16));
      sSat = Math.max(44, Math.min(78, pSat * 0.86));
      nSat = Math.max(10, Math.min(20, pSat * 0.22));
      okSat = 62;
      warnSat = 86;
      errSat = 82;
    }

    const secHue = (h + 44) % 360;
    const tealHue = harmonizeHue(176, h, 0.28, 28);
    const okHue = harmonizeHue(136, h, 0.2, 20);
    const warnHue = harmonizeHue(32, h, 0.2, 20);
    const errHue = harmonizeHue(350, h, 0.18, 18);

    return {
      name: t("theme_monet_badge", { hex: cleanHex.toUpperCase() }),
      seedHex: cleanHex,
      bg: "#000000",
      segText: hslToHex(h, nSat, 7),
      fg: hslToHex(h, nSat, 91),
      soft: hslToHex(h, nSat + 4, 74),
      muted: hslToHex(h, nSat + 6, 47),
      rule: hslToHex(h, nSat + 6, 27),
      primary: hslToHex(h, pSat, 76),
      secondary: hslToHex(secHue, sSat, 77),
      teal: hslToHex(tealHue, Math.max(38, Math.min(68, pSat * 0.78)), 73),
      ok: hslToHex(okHue, okSat, 72),
      warn: hslToHex(warnHue, warnSat, 74),
      err: hslToHex(errHue, errSat, 73),
    };
  }

  function syncMonetCanvasSwatch(monetPalette) {
    const swatch = document.getElementById("monetCanvasSwatch");
    if (!swatch) return;
    const p = monetPalette || generateMonetTuiPalette(resolveCanvasMonetSeedHex());
    swatch.style.setProperty("--c1", p.primary);
    swatch.style.setProperty("--c2", p.secondary);
    swatch.style.setProperty("--c3", p.ok);
  }

  function isDarkResolved() {
    if (uiPrefs.colorMode === "dark") return true;
    if (uiPrefs.colorMode === "light") return false;
    return !window.matchMedia || window.matchMedia("(prefers-color-scheme: dark)").matches;
  }

  function generateMd3SchemeFromSeed(seedHex, dark) {
    const { h, s } = hexToHsl(seedHex);
    const pSat = Math.max(46, Math.min(84, s + 12));
    const sSat = Math.max(16, Math.min(32, Math.round(pSat * 0.34)));
    const nSat = Math.max(6, Math.min(14, Math.round(pSat * 0.14)));
    const tHue = (h + 52) % 360;
    const tSat = Math.max(32, Math.min(62, Math.round(pSat * 0.68)));

    if (dark) {
      return {
        "--md-sys-color-background": hsl(h, nSat, 7),
        "--md-sys-color-on-background": hsl(h, nSat, 90),
        "--md-sys-color-surface": hsl(h, nSat, 7),
        "--md-sys-color-surface-container-lowest": hsl(h, nSat, 5),
        "--md-sys-color-surface-container-low": hsl(h, nSat, 10),
        "--md-sys-color-surface-container": hsl(h, nSat, 13),
        "--md-sys-color-surface-container-high": hsl(h, nSat, 17),
        "--md-sys-color-surface-container-highest": hsl(h, nSat, 22),
        "--md-sys-color-on-surface": hsl(h, nSat, 91),
        "--md-sys-color-on-surface-variant": hsl(h, sSat, 78),
        "--md-sys-color-outline": hsl(h, sSat, 56),
        "--md-sys-color-outline-variant": hsl(h, sSat, 28),
        "--md-sys-color-primary": hsl(h, pSat, 80),
        "--md-sys-color-on-primary": hsl(h, pSat, 18),
        "--md-sys-color-primary-container": hsl(h, pSat - 8, 29),
        "--md-sys-color-on-primary-container": hsl(h, pSat, 91),
        "--md-sys-color-secondary": hsl(h, sSat, 79),
        "--md-sys-color-on-secondary": hsl(h, sSat, 20),
        "--md-sys-color-secondary-container": hsl(h, sSat + 4, 29),
        "--md-sys-color-on-secondary-container": hsl(h, sSat + 8, 91),
        "--md-sys-color-tertiary": hsl(tHue, tSat, 80),
        "--md-sys-color-on-tertiary": hsl(tHue, tSat, 20),
        "--md-sys-color-tertiary-container": hsl(tHue, tSat, 30),
        "--md-sys-color-on-tertiary-container": hsl(tHue, tSat, 92),
      };
    }

    return {
      "--md-sys-color-background": hsl(h, nSat, 98),
      "--md-sys-color-on-background": hsl(h, nSat, 11),
      "--md-sys-color-surface": hsl(h, nSat, 98),
      "--md-sys-color-surface-container-lowest": "#ffffff",
      "--md-sys-color-surface-container-low": hsl(h, nSat + 4, 95),
      "--md-sys-color-surface-container": hsl(h, nSat + 5, 92),
      "--md-sys-color-surface-container-high": hsl(h, nSat + 6, 89),
      "--md-sys-color-surface-container-highest": hsl(h, nSat + 6, 85),
      "--md-sys-color-on-surface": hsl(h, nSat, 11),
      "--md-sys-color-on-surface-variant": hsl(h, sSat, 30),
      "--md-sys-color-outline": hsl(h, sSat, 46),
      "--md-sys-color-outline-variant": hsl(h, sSat, 79),
      "--md-sys-color-primary": hsl(h, pSat, 38),
      "--md-sys-color-on-primary": "#ffffff",
      "--md-sys-color-primary-container": hsl(h, pSat, 90),
      "--md-sys-color-on-primary-container": hsl(h, pSat, 14),
      "--md-sys-color-secondary": hsl(h, sSat, 38),
      "--md-sys-color-on-secondary": "#ffffff",
      "--md-sys-color-secondary-container": hsl(h, sSat + 8, 89),
      "--md-sys-color-on-secondary-container": hsl(h, sSat + 8, 16),
      "--md-sys-color-tertiary": hsl(tHue, tSat, 38),
      "--md-sys-color-on-tertiary": "#ffffff",
      "--md-sys-color-tertiary-container": hsl(tHue, tSat, 90),
      "--md-sys-color-on-tertiary-container": hsl(tHue, tSat, 15),
    };
  }

  function tryInjectKernelSuMonetCss() {
    if (!detectNativeBridge()) return Promise.resolve(null);
    return new Promise((resolve) => {
      let settled = false;
      const done = (res) => {
        if (settled) return;
        settled = true;
        resolve(res);
      };

      const insetsLink = document.createElement("link");
      insetsLink.rel = "stylesheet";
      insetsLink.href = "https://mui.kernelsu.org/internal/insets.css";
      document.head.appendChild(insetsLink);

      const colorsLink = document.createElement("link");
      colorsLink.rel = "stylesheet";
      colorsLink.href = "https://mui.kernelsu.org/internal/colors.css";
      colorsLink.onload = () => {
        const cs = getComputedStyle(document.documentElement);
        const primary = cs.getPropertyValue("--primary").trim();
        if (primary) {
          done({
            "--md-sys-color-background": cs.getPropertyValue("--background").trim(),
            "--md-sys-color-on-background": cs.getPropertyValue("--onBackground").trim(),
            "--md-sys-color-surface": cs.getPropertyValue("--surface").trim(),
            "--md-sys-color-surface-container-lowest": cs.getPropertyValue("--surfaceContainerLowest").trim(),
            "--md-sys-color-surface-container-low": cs.getPropertyValue("--surfaceContainerLow").trim(),
            "--md-sys-color-surface-container": cs.getPropertyValue("--surfaceContainer").trim(),
            "--md-sys-color-surface-container-high": cs.getPropertyValue("--surfaceContainerHigh").trim(),
            "--md-sys-color-surface-container-highest": cs.getPropertyValue("--surfaceContainerHighest").trim(),
            "--md-sys-color-on-surface": cs.getPropertyValue("--onSurface").trim(),
            "--md-sys-color-on-surface-variant": cs.getPropertyValue("--onSurfaceVariant").trim(),
            "--md-sys-color-outline": cs.getPropertyValue("--outline").trim(),
            "--md-sys-color-outline-variant": cs.getPropertyValue("--outlineVariant").trim(),
            "--md-sys-color-primary": primary,
            "--md-sys-color-on-primary": cs.getPropertyValue("--onPrimary").trim(),
            "--md-sys-color-primary-container": cs.getPropertyValue("--primaryContainer").trim(),
            "--md-sys-color-on-primary-container": cs.getPropertyValue("--onPrimaryContainer").trim(),
            "--md-sys-color-secondary": cs.getPropertyValue("--secondary").trim(),
            "--md-sys-color-on-secondary": cs.getPropertyValue("--onSecondary").trim(),
            "--md-sys-color-secondary-container": cs.getPropertyValue("--secondaryContainer").trim(),
            "--md-sys-color-on-secondary-container": cs.getPropertyValue("--onSecondaryContainer").trim(),
            "--md-sys-color-tertiary": cs.getPropertyValue("--tertiary").trim(),
            "--md-sys-color-on-tertiary": cs.getPropertyValue("--onTertiary").trim(),
            "--md-sys-color-tertiary-container": cs.getPropertyValue("--tertiaryContainer").trim(),
            "--md-sys-color-on-tertiary-container": cs.getPropertyValue("--onTertiaryContainer").trim(),
          });
        } else {
          done(null);
        }
      };
      colorsLink.onerror = () => done(null);
      document.head.appendChild(colorsLink);
      setTimeout(() => done(null), 350);
    });
  }

  async function probeAndroidWallpaperSeed() {
    if (!isNativeBridge) return;
    const res = await execRoot("/system/bin/settings get secure theme_customization_overlay_packages 2>/dev/null");
    if (res.errno !== 0 || !res.stdout) return;
    const match =
      res.stdout.match(/"android\.theme\.customization\.system_palette"\s*:\s*"#?([0-9a-fA-F]{6,8})"/) ||
      res.stdout.match(/"android\.theme\.customization\.accent_color"\s*:\s*"#?([0-9a-fA-F]{6,8})"/);
    if (match && match[1]) {
      const hex6 = match[1].slice(-6);
      wallpaperSeedHex = `#${hex6}`;
    }
  }

  function applyMd3DynamicTheme() {
    const dark = isDarkResolved();
    document.documentElement.setAttribute("data-scheme", dark ? "dark" : "light");

    let tokens = null;
    if (
      uiPrefs.seedSource === "monet" &&
      uiPrefs.colorMode === "auto" &&
      hostMonetTokens
    ) {
      tokens = hostMonetTokens;
    } else {
      const seed = uiPrefs.seedSource === "monet" ? wallpaperSeedHex : uiPrefs.seedSource;
      tokens = generateMd3SchemeFromSeed(seed, dark);
    }

    const rootStyle = document.documentElement.style;
    for (const [prop, val] of Object.entries(tokens)) {
      if (val) rootStyle.setProperty(prop, val);
    }

    document.querySelectorAll("#colorModeSeg .seg-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.mode === uiPrefs.colorMode);
    });
    document.querySelectorAll(".seed-dot").forEach((d) => {
      d.classList.toggle("active", d.dataset.seed === uiPrefs.seedSource);
    });

    if (stateConfig.theme === "monet") {
      applyThemeToMock("monet");
      refreshTomlPreview();
    } else {
      syncMonetCanvasSwatch();
    }
  }

  /* ======================== Native Root Bridge ======================== */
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

  function serializeConfigToToml(cfg) {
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
      ...(cfg.theme === "monet" || cfg.monet_seed
        ? [`monet-seed = "${escapeTomlString(cfg.monet_seed || resolveCanvasMonetSeedHex())}"`]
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

  /* ======================== Localized Compatibility Rendering ======================== */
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
      if (!stateConfig.enabled_on_boot) {
        effSum = t("sum_eff_paused", { hw: hwName, eff: effName });
      } else if (effId === hwId) {
        effSum = `${t("sum_eff_max", { hw: hwName })} ${hwSum}`;
      } else {
        effSum = t("sum_eff_limited", { hw: hwName, eff: effName });
      }
    }
    return { hwName, effName, effSum };
  }

  /* @DEMO_START */
  function buildDemoMockReport(cfg) {
    const kmsgActive = cfg.edition_mode !== "basic" && cfg.enable_kmsg;
    const logcatActive = cfg.edition_mode !== "basic" && cfg.enable_logcat;
    const probeActive =
      cfg.edition_mode !== "basic" &&
      cfg.edition_mode !== "advanced" &&
      cfg.enable_vendor_probe;

    let effectiveTier = "basic";
    if (kmsgActive && logcatActive && probeActive) effectiveTier = "full";
    else if (kmsgActive || logcatActive) effectiveTier = "advanced";

    return {
      hardware_tier: "full",
      effective_tier: effectiveTier,
      meta: {
        module_version: "v0.2.6",
        detected_lang: "",
        arch: "aarch64",
        sdk_int: 36,
        sdk_diagnostics: "installer_api=36 system_build_prop=36 source=installer_api",
        android_release: "16",
        host_label: "OnePlus 13 (CPH2653)",
        rom_label: "ColorOS 16.0.7.201(EX01)",
        kernel_release: "6.6.144-android15-8-g93e223c276e7",
        selinux_mode: "Enforcing",
        root_provider: "KernelSU / BakaSU (35285)",
        display_resolution: "1080x2376 (1440x3168)",
        vendor_probe_id: "phoenix",
        vendor_probe_name: "OPlus Phoenix (/proc/phoenix)",
        printk_devkmsg: "on",
        boottime_count: 26,
        log_file_present: true,
        monet_seed: "#4f63ac",
      },
      checks: [
        { id: "arch_arm64", category: "system", supported: true, required: true, detail: "aarch64" },
        { id: "sdk_supported", category: "system", supported: true, required: true, detail: "SDK 36" },
        { id: "surface_host_deps", category: "system", supported: true, required: true, detail: "app_process=OK services=OK SF=OK" },
        { id: "root_early_exec", category: "system", supported: true, required: true, detail: "KernelSU (Enforcing)" },
        { id: "dev_kmsg_read", category: "kernel", supported: true, required: false, detail: "" },
        { id: "printk_monotonic_ts", category: "kernel", supported: true, required: false, detail: "" },
        { id: "ksu_kernel_hooks", category: "kernel", supported: true, required: false, detail: "" },
        { id: "tmpfs_log_ramdisk", category: "kernel", supported: true, required: false, detail: "" },
        { id: "vendor_boot_probe", category: "device", supported: true, required: false, detail: "" },
        { id: "aosp_boot_progress", category: "device", supported: true, required: false, detail: "" },
        { id: "framework_logcat_timing", category: "device", supported: true, required: false, detail: "" },
        { id: "boottime_properties", category: "device", supported: true, required: false, detail: "" },
        { id: "nerd_font_asset", category: "device", supported: true, required: false, detail: "" },
      ],
      config: { ...cfg },
    };
  }

  function buildDemoBootReport(cfg) {
    const baseNodes = [
      {
        unit: "fstab-mountall.mount",
        label: "Mount Partitions (fstab)",
        stage: "stage1",
        parent: "early-mount.target",
        is_root_module: false,
        failed: false,
        started_ms: 2204,
        finished_ms: 3596,
        duration_ms: 1392,
        source: "phoenix",
        confidence: "exact",
        failure_reason: null,
        evidence: "phoenix: mount_all start -> end",
      },
      {
        unit: "vold-checkfs.service",
        label: "Filesystem Check (vold)",
        stage: "stage1",
        parent: "fstab-mountall.mount",
        is_root_module: false,
        failed: false,
        started_ms: 2808,
        finished_ms: 3159,
        duration_ms: 351,
        source: "phoenix",
        confidence: "exact",
        failure_reason: null,
        evidence: "phoenix: fsck start -> end",
      },
      {
        unit: "ksud-post-fs-data.service",
        label: "ksud post-fs-data",
        stage: "stage1",
        parent: "ksu-modules.target",
        is_root_module: false,
        failed: false,
        started_ms: 4527,
        finished_ms: 6897,
        duration_ms: 2370,
        source: "ksud-kmsg",
        confidence: "exact",
        failure_reason: null,
        evidence: "kmsg: ksud exec #1 -> #2 post-fs-data stage",
      },
      {
        unit: "ksu-mod-zygisksu.service",
        label: "mod:Zygisk Next",
        stage: "stage1",
        parent: "ksud-post-fs-data.service",
        is_root_module: true,
        failed: false,
        started_ms: 4527,
        finished_ms: 6897,
        duration_ms: 2370,
        source: "ksud-kmsg",
        confidence: "shared-window",
        failure_reason: null,
        evidence: "kmsg: shared ksud post-fs-data batch window (per-module duration not isolated)",
      },
      {
        unit: "ksu-mod-shamiko.service",
        label: "mod:Shamiko",
        stage: "stage1",
        parent: "ksud-post-fs-data.service",
        is_root_module: true,
        failed: false,
        started_ms: 4527,
        finished_ms: 6897,
        duration_ms: 2370,
        source: "ksud-kmsg",
        confidence: "shared-window",
        failure_reason: null,
        evidence: "kmsg: shared ksud post-fs-data batch window (per-module duration not isolated)",
      },
      {
        unit: "zygote-preload.service",
        label: "Zygote Class Preload",
        stage: "stage1",
        parent: "native-core.target",
        is_root_module: false,
        failed: false,
        started_ms: 6381,
        finished_ms: 7345,
        duration_ms: 964,
        source: "phoenix",
        confidence: "exact",
        failure_reason: null,
        evidence: "phoenix: zygote preload start -> end",
      },
      {
        unit: "surfaceflinger.service",
        label: "surfaceflinger",
        stage: "stage1",
        parent: "native-core.target",
        is_root_module: false,
        failed: false,
        started_ms: 5980,
        finished_ms: 6300,
        duration_ms: 320,
        source: "boottime-prop",
        confidence: "synthetic",
        failure_reason: null,
        evidence: "getprop: ro.boottime.surfaceflinger (+320ms synthetic)",
      },
      {
        unit: "timing-StartPackageManagerService.service",
        label: "PackageManagerService",
        stage: "stage2",
        parent: "phase-100.target",
        is_root_module: false,
        failed: false,
        started_ms: 10131,
        finished_ms: 11926,
        duration_ms: 1795,
        source: "logcat",
        confidence: "inferred",
        failure_reason: null,
        evidence: "logcat: closed by next timing step on same thread",
      },
      {
        unit: "pms-scan.service",
        label: "APK & APEX Package Scan",
        stage: "stage2",
        parent: "timing-StartPackageManagerService.service",
        is_root_module: false,
        failed: false,
        started_ms: 10139,
        finished_ms: 11590,
        duration_ms: 1451,
        source: "phoenix",
        confidence: "exact",
        failure_reason: null,
        evidence: "phoenix: pms scan start -> end",
      },
      {
        unit: "ssm-StorageManagerService.service",
        label: "StorageManagerService",
        stage: "stage2",
        parent: "phase-200.target",
        is_root_module: false,
        failed: false,
        started_ms: 12180,
        finished_ms: 13310,
        duration_ms: 1130,
        source: "logcat",
        confidence: "inferred",
        failure_reason: null,
        evidence: "logcat: closed by next service on same thread",
      },
      {
        unit: "timing-StartNetworkManagementService.service",
        label: "NetworkManagement",
        stage: "stage2",
        parent: "phase-480.target",
        is_root_module: false,
        failed: false,
        started_ms: 13640,
        finished_ms: 14320,
        duration_ms: 680,
        source: "logcat",
        confidence: "exact",
        failure_reason: null,
        evidence: "logcat: SystemServerTiming StartNetworkManagementService took 680ms",
      },
      {
        unit: "vendor.qti.dsp-hal.service",
        label: "vendor.qti.dsp-hal",
        stage: "stage1",
        parent: "native-core.target",
        is_root_module: false,
        failed: true,
        started_ms: 4050,
        finished_ms: 4100,
        duration_ms: 50,
        source: "kmsg",
        confidence: "synthetic",
        failure_reason: "exited with status 1",
        evidence: "init: Service 'vendor.qti.dsp-hal' exited with status 1",
      },
    ];

    const ignored = cfg.ignored_failures || [];
    const nodes = baseNodes.filter((n) => {
      if (!cfg.show_root_modules && n.is_root_module) return false;
      if (n.failed && ignored.some((ig) => n.label.includes(ig))) return false;
      return true;
    });
    const minMs = Math.max(0, Number(cfg.hide_shorter_ms) || 250);
    const slow_tasks = nodes
      .filter((n) => (n.confidence === "exact" || n.confidence === "inferred") && n.duration_ms >= minMs)
      .slice()
      .sort((a, b) => b.duration_ms - a.duration_ms)
      .slice(0, 8);
    const failedNode = nodes.find((n) => n.failed);

    return {
      schema_version: 1,
      boot_id: "demo-boot-id",
      capture_mode: "live-tmpfs",
      host: "OnePlus 13 (CPH2653)",
      system: "ColorOS 16",
      kernel: "Linux 6.6.144-android15",
      total_ms: 17927,
      stage1_ms: 9395,
      stage2_ms: 8532,
      stage1_units: nodes.filter((n) => n.stage === "stage1").length,
      stage2_units: nodes.filter((n) => n.stage === "stage2").length,
      milestones: [
        { id: "post_fs_data", at_ms: 4527, source: "ksud-kmsg" },
        { id: "zygote_preload", at_ms: 6381, source: "phoenix" },
        { id: "switch_root", at_ms: 9395, source: "phoenix" },
        { id: "pms_scan_end", at_ms: 11590, source: "phoenix" },
        { id: "ams_ready", at_ms: 15120, source: "phoenix" },
        { id: "boot_completed", at_ms: 17927, source: "phoenix" },
      ],
      first_failure: failedNode
        ? {
            unit: failedNode.unit,
            label: failedNode.label,
            stage: failedNode.stage,
            at_ms: failedNode.finished_ms,
            reason: failedNode.failure_reason,
            log_line: failedNode.evidence,
          }
        : null,
      failure_count: failedNode ? 1 : 0,
      slow_tasks,
      nodes,
    };
  }
  /* @DEMO_END */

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

  function formatMilestoneLabel(id) {
    return t(`rep_ms_${id}`);
  }

  function openNodeDetailModal(node) {
    if (!node) return;
    const modal = document.getElementById("nodeDetailModal");
    if (!modal) return;
    const confMeta = formatConfidenceMeta(node.confidence);
    document.getElementById("ndLabel").textContent = node.label;
    document.getElementById("ndUnit").textContent = node.unit;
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
    if (node.failed && node.failure_reason) {
      failWrap.classList.remove("hidden");
      document.getElementById("ndFailureReason").textContent = node.failure_reason;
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
      label.textContent = node.label;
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
    currentBootReport = report;
    const totalMs = Math.max(1, Number(report.total_ms) || 0);
    const s1Ms = Math.max(0, Number(report.stage1_ms) || 0);
    const s2Ms = Math.max(0, Number(report.stage2_ms) || 0);
    const s1Pct = Math.max(0, Math.min(100, Math.round((s1Ms / totalMs) * 100)));
    const s2Pct = Math.max(0, 100 - s1Pct);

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

    document.getElementById("repStage1Seg").style.width = `${s1Pct}%`;
    document.getElementById("repStage2Seg").style.width = `${s2Pct}%`;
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
      nameSpan.textContent = formatMilestoneLabel(ms.id);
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
      const maxSlow = Math.max(1, slowTasks[0].duration_ms || 1);
      const frag = document.createDocumentFragment();
      for (const task of slowTasks) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "rep-slow-btn";
        const confMeta = formatConfidenceMeta(task.confidence);
        const pct = Math.max(6, Math.min(100, Math.round((task.duration_ms / maxSlow) * 100)));

        const top = document.createElement("div");
        top.className = "rep-slow-top";
        const label = document.createElement("span");
        label.className = "rep-slow-label";
        label.textContent = task.label;
        const dur = document.createElement("span");
        dur.className = "rep-slow-dur tabular";
        dur.textContent = formatMsDuration(task.duration_ms);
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

  async function loadBootReport({ forceReconstruct = false } = {}) {
    if (!isNativeBridge) {
      /* @DEMO_START */
      if (ENABLE_BROWSER_DEMO) {
        renderBootReport(buildDemoBootReport(stateConfig));
      }
      /* @DEMO_END */
      return true;
    }
    const flag = forceReconstruct ? " --reconstruct" : "";
    const res = await execRootWithTimeout(
      `"${BIN_PATH}" --mode report-json${flag} --module-dir "${MODULE_DIR}"`,
      4500
    );
    const parsed = res.errno === 0 ? parseJsonFromStdout(res.stdout) : null;
    if (parsed) {
      renderBootReport(parsed);
      return true;
    }
    return false;
  }

  async function copyBootReportSummary() {
    if (!currentBootReport) return;
    const r = currentBootReport;
    const lines = [
      t("rep_copy_header"),
      `${r.host || "--"} · ${r.system || "--"} · ${r.kernel || "--"}`,
      `${t("rep_eyebrow")}: ${formatMsDuration(r.total_ms)} (Stage 1 ${formatMsDuration(r.stage1_ms)} / Stage 2 ${formatMsDuration(r.stage2_ms)})`,
      `Mode: ${r.capture_mode} | Failures: ${r.failure_count}`,
      "--- Slowest Reliable Tasks ---",
      ...(r.slow_tasks || []).map(
        (n) => `- ${n.label}: ${formatMsDuration(n.duration_ms)} [${n.stage}, ${n.source}/${n.confidence}]`
      ),
    ];
    if (r.first_failure) {
      lines.push(
        "--- First Failure ---",
        `${r.first_failure.label} @ ${formatMsDuration(r.first_failure.at_ms)}: ${r.first_failure.reason}`
      );
    }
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
    showToast(t("toast_rep_copied"));
  }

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
    currentReport = report;
    const meta = report.meta || {};
    const reportSeed = normalizeHexColor(meta.monet_seed);
    if (reportSeed && reportSeed !== wallpaperSeedHex) {
      wallpaperSeedHex = reportSeed;
      if (isNativeBridge && !hostMonetTokens && uiPrefs.seedSource === "monet") {
        applyMd3DynamicTheme();
      }
    }
    if (stateConfig.theme === "monet") {
      applyThemeToMock("monet");
      refreshTomlPreview();
    } else {
      syncMonetCanvasSwatch();
    }
    if (meta.module_version) {
      const pill = document.getElementById("moduleVersionPill");
      if (pill) pill.textContent = meta.module_version;
    }
    const { hwName, effName, effSum } = buildLocalizedSummaries(report);

    const verdictCard = document.getElementById("verdictCard");
    verdictCard.dataset.tier = report.effective_tier || "full";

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

    updateMockOriginLabels();
  }

  function updateMockOriginLabels() {
    const meta = currentReport?.meta || {};
    const hostText = (stateConfig.custom_host.trim() || meta.host_label || "Android").split(" (")[0];
    const sysText = (stateConfig.custom_system.trim() || meta.rom_label || "System").split("(")[0];
    const rawKernel = meta.kernel_release || "6.6.0-android15";
    const shortKernel = stateConfig.hide_kernel_suffix
      ? rawKernel.split("-").slice(0, 2).join("-")
      : rawKernel;
    document.getElementById("mockHostSeg").textContent = hostText.slice(0, 16);
    document.getElementById("mockOsSeg").textContent = sysText.slice(0, 16);
    document.getElementById("mockKernelSeg").textContent = `Linux ${shortKernel}`.slice(0, 18);
  }

  function applyThemeToMock(themeKey) {
    const monetPalette = generateMonetTuiPalette(resolveCanvasMonetSeedHex());
    syncMonetCanvasSwatch(monetPalette);

    const isMonet = themeKey === "monet" || themeKey === "monet-auto";
    const resolvedKey = isMonet ? "monet" : THEME_PALETTES[themeKey] ? themeKey : "tokyo-night";
    const palette = isMonet ? monetPalette : THEME_PALETTES[resolvedKey];
    if (isMonet) {
      stateConfig.monet_seed = monetPalette.seedHex;
    }

    const mock = document.getElementById("tuiMock");
    if (mock) {
      mock.style.setProperty("--tui-bg", palette.bg);
      mock.style.setProperty("--tui-seg-text", palette.segText || "#0b0d14");
      mock.style.setProperty("--tui-fg", palette.fg);
      mock.style.setProperty("--tui-soft", palette.soft);
      mock.style.setProperty("--tui-muted", palette.muted);
      mock.style.setProperty("--tui-rule", palette.rule);
      mock.style.setProperty("--tui-primary", palette.primary);
      mock.style.setProperty("--tui-secondary", palette.secondary);
      mock.style.setProperty("--tui-teal", palette.teal);
      mock.style.setProperty("--tui-ok", palette.ok);
      mock.style.setProperty("--tui-warn", palette.warn);
      mock.style.setProperty("--tui-err", palette.err);
    }
    const nameEl = document.getElementById("previewThemeName");
    if (nameEl) nameEl.textContent = palette.name;

    document.querySelectorAll(".md-filter-chip[data-theme]").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.theme === resolvedKey);
    });
  }

  function createGanttRow({ mark, markClass, label, labelClass, segments, durationText, isRunning }) {
    const row = document.createElement("div");
    row.className = "tui-gantt-row";

    const labelEl = document.createElement("div");
    labelEl.className = `tui-gantt-label ${labelClass || ""}`.trim();
    const markSpan = document.createElement("span");
    markSpan.className = markClass;
    markSpan.textContent = `${mark} `;
    labelEl.append(markSpan, document.createTextNode(label));

    const track = document.createElement("div");
    track.className = "tui-gantt-track";
    for (const seg of segments) {
      const bar = document.createElement("span");
      bar.className = `tui-gantt-seg ${seg.extraClass || ""}`.trim();
      const leftPct = Math.max(0, Math.min(100, (seg.from / MOCK_AXIS_SPAN_SEC) * 100));
      const widthPct = Math.max(1.5, Math.min(100 - leftPct, ((seg.to - seg.from) / MOCK_AXIS_SPAN_SEC) * 100));
      bar.style.setProperty("--left", `${leftPct.toFixed(2)}%`);
      bar.style.setProperty("--width", `${widthPct.toFixed(2)}%`);
      if (seg.colorVar) {
        bar.style.setProperty("--seg-color", `var(${seg.colorVar})`);
      }
      track.appendChild(bar);
    }

    const durEl = document.createElement("span");
    durEl.className = `tui-gantt-dur tabular ${isRunning ? "is-running" : ""}`.trim();
    durEl.textContent = durationText;

    row.append(labelEl, track, durEl);
    return row;
  }

  function syncTuiMockState() {
    const mock = document.getElementById("tuiMock");
    if (!mock) return;

    const plainAscii = stateConfig.nerd_icons === "never";
    const doneMark = plainAscii ? "+" : "✓";
    const runMark = plainAscii ? ">" : "►";
    const failMark = plainAscii ? "x" : "×";

    mock.dataset.cols = stateConfig.column_layout || "auto";
    mock.dataset.showTimeline = String(Boolean(stateConfig.show_timeline));
    mock.dataset.showFailures = String(Boolean(stateConfig.show_failures));

    const lhRatio = Math.max(1.22, Math.min(1.85, (stateConfig.line_height_percent || 104) * 0.0136));
    const bgAlpha = Math.max(0.4, Math.min(1, (stateConfig.bg_opacity || 100) / 100));
    mock.style.setProperty("--tui-line-height", lhRatio.toFixed(2));
    mock.style.setProperty("--tui-bg-alpha", bgAlpha.toFixed(2));

    const ganttContainer = document.getElementById("tuiGanttRows");
    if (!ganttContainer) return;

    const minSec = (stateConfig.hide_shorter_ms || 250) / 1000;
    const maxRuns = Math.max(1, Math.min(10, Math.round(stateConfig.max_timeline_runs || 5)));
    const selectedRuns = MOCK_TIMELINE_FINISHED.filter(
      (run) =>
        (stateConfig.show_root_modules || !run.isModule) &&
        run.end - run.start >= minSec
    )
      .slice()
      .sort((a, b) => b.end - b.start - (a.end - a.start))
      .slice(0, maxRuns)
      .sort((a, b) => a.start - b.start);

    const frag = document.createDocumentFragment();

    for (const ms of MOCK_TIMELINE_MILESTONES) {
      frag.appendChild(
        createGanttRow({
          mark: doneMark,
          markClass: "tui-target",
          label: ms.label,
          labelClass: "is-milestone",
          segments: [{ from: ms.start, to: ms.end, colorVar: "--tui-teal" }],
          durationText: `${(ms.end - ms.start).toFixed(1)}s`,
          isRunning: false,
        })
      );
    }

    for (const run of selectedRuns) {
      frag.appendChild(
        createGanttRow({
          mark: doneMark,
          markClass: "tui-ok",
          label: run.label,
          labelClass: "",
          segments: [{ from: run.start, to: run.end, colorVar: "--tui-ok" }],
          durationText: `${(run.end - run.start).toFixed(1)}s`,
          isRunning: false,
        })
      );
    }

    frag.appendChild(
      createGanttRow({
        mark: runMark,
        markClass: "tui-run",
        label: MOCK_TIMELINE_RUNNING.label,
        labelClass: "is-running",
        segments: [
          {
            from: MOCK_TIMELINE_RUNNING.queuedAt,
            to: MOCK_TIMELINE_RUNNING.since,
            extraClass: "seg-queued",
          },
          {
            from: MOCK_TIMELINE_RUNNING.since,
            to: MOCK_TIMELINE_RUNNING.now,
            colorVar: "--tui-warn",
            extraClass: "seg-running",
          },
        ],
        durationText: `${(MOCK_TIMELINE_RUNNING.now - MOCK_TIMELINE_RUNNING.since).toFixed(2)}s`,
        isRunning: true,
      })
    );

    ganttContainer.replaceChildren(frag);

    const failedTally = document.getElementById("tuiFailedTally");
    if (failedTally) {
      const ignored = (stateConfig.ignored_failures || []).some((name) =>
        "vendor.qti.dsp-hal".includes(name)
      );
      const failCount = ignored ? 0 : 1;
      failedTally.className = failCount > 0 ? "tui-err" : "tui-muted";
      failedTally.innerHTML = `${failMark} <span class="tabular">${failCount}</span> failed`;
      if (ignored) {
        mock.dataset.showFailures = "false";
      }
    }
  }

  function describeColumns(cols) {
    if (cols <= 60) return t("cols_large", { n: cols });
    if (cols <= 82) return t("cols_std", { n: cols });
    return t("cols_dense", { n: cols });
  }

  function refreshDynamicValueLabels() {
    document.getElementById("valColumns").textContent = describeColumns(stateConfig.columns);
    document.getElementById("valLineHeight").textContent = `${stateConfig.line_height_percent}%`;
    document.getElementById("valBgOpacity").textContent =
      stateConfig.bg_opacity >= 100
        ? t("opacity_pure")
        : t("opacity_semi", { n: stateConfig.bg_opacity });
    document.getElementById("valFadeMs").textContent = `${stateConfig.fade_out_ms} ms`;
    document.getElementById("valFps").textContent = `${stateConfig.fps} FPS`;
    document.getElementById("valPreviewSpeed").textContent = `${Number(stateConfig.preview_speed).toFixed(1)}x`;
    document.getElementById("valKeepFinished").textContent = `${stateConfig.keep_finished_ms} ms`;
    document.getElementById("valHideShorter").textContent = `${stateConfig.hide_shorter_ms} ms`;
    document.getElementById("valKeepFinal").textContent = `${stateConfig.keep_final_ms} ms`;
    document.getElementById("valMaxTimelineRuns").textContent = t("runs_unit", { n: stateConfig.max_timeline_runs });
  }

  function populateControlsFromConfig(cfg) {
    stateConfig = {
      ...DEFAULT_CONFIG,
      ...cfg,
      extra_daemons: Array.isArray(cfg.extra_daemons) ? [...cfg.extra_daemons] : [],
      ignored_failures: Array.isArray(cfg.ignored_failures)
        ? [...cfg.ignored_failures]
        : [...DEFAULT_CONFIG.ignored_failures],
    };

    document.getElementById("cfgColumns").value = stateConfig.columns;
    document.getElementById("cfgColumnLayout").value = stateConfig.column_layout || "auto";
    document.getElementById("cfgLineHeight").value = stateConfig.line_height_percent;
    document.getElementById("cfgNerdIcons").value = stateConfig.nerd_icons;
    document.getElementById("cfgBgOpacity").value = stateConfig.bg_opacity;
    document.getElementById("cfgFadeMs").value = stateConfig.fade_out_ms;
    document.getElementById("cfgPadTop").value = stateConfig.pad_top;
    document.getElementById("cfgPadBottom").value = stateConfig.pad_bottom;
    document.getElementById("cfgPadX").value = stateConfig.pad_x;

    document.getElementById("cfgEnabledOnBoot").checked = Boolean(stateConfig.enabled_on_boot);
    document.getElementById("cfgEditionMode").value = stateConfig.edition_mode;
    document.getElementById("cfgEnableKmsg").checked = Boolean(stateConfig.enable_kmsg);
    document.getElementById("cfgEnableLogcat").checked = Boolean(stateConfig.enable_logcat);
    document.getElementById("cfgEnableVendorProbe").checked = Boolean(stateConfig.enable_vendor_probe);

    document.getElementById("cfgFps").value = stateConfig.fps;
    document.getElementById("cfgPreviewSpeed").value = stateConfig.preview_speed;
    document.getElementById("cfgKeepFinished").value = stateConfig.keep_finished_ms;
    document.getElementById("cfgHideShorter").value = stateConfig.hide_shorter_ms;
    document.getElementById("cfgKeepFinal").value = stateConfig.keep_final_ms;
    document.getElementById("cfgSfWait").value = stateConfig.sf_wait_seconds;
    document.getElementById("cfgMaxLive").value = stateConfig.max_live_seconds;

    document.getElementById("cfgShowTimeline").checked = Boolean(stateConfig.show_timeline);
    document.getElementById("cfgMaxTimelineRuns").value = stateConfig.max_timeline_runs;
    document.getElementById("cfgShowFailures").checked = Boolean(stateConfig.show_failures);
    document.getElementById("cfgShowModules").checked = Boolean(stateConfig.show_root_modules);
    document.getElementById("cfgHideKernelSuffix").checked = Boolean(stateConfig.hide_kernel_suffix);

    document.getElementById("cfgCustomHost").value = stateConfig.custom_host || "";
    document.getElementById("cfgCustomSystem").value = stateConfig.custom_system || "";
    document.getElementById("cfgExtraDaemons").value = stateConfig.extra_daemons.join(", ");
    document.getElementById("cfgIgnoredFailures").value = stateConfig.ignored_failures.join(", ");

    refreshDynamicValueLabels();
    applyThemeToMock(stateConfig.theme);
    syncTuiMockState();
    refreshTomlPreview();
  }

  function parseCommaList(raw) {
    return String(raw ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
  }

  function collectConfigFromControls() {
    stateConfig.columns = Number(document.getElementById("cfgColumns").value) || 68;
    stateConfig.column_layout = document.getElementById("cfgColumnLayout").value || "auto";
    stateConfig.line_height_percent = Number(document.getElementById("cfgLineHeight").value) || 104;
    stateConfig.nerd_icons = document.getElementById("cfgNerdIcons").value;
    stateConfig.bg_opacity = Number(document.getElementById("cfgBgOpacity").value) || 100;
    stateConfig.fade_out_ms = Number(document.getElementById("cfgFadeMs").value) || 0;
    stateConfig.pad_top = Math.max(0, Number(document.getElementById("cfgPadTop").value) || 0);
    stateConfig.pad_bottom = Math.max(0, Number(document.getElementById("cfgPadBottom").value) || 0);
    stateConfig.pad_x = Math.max(0, Number(document.getElementById("cfgPadX").value) || 0);

    stateConfig.enabled_on_boot = document.getElementById("cfgEnabledOnBoot").checked;
    stateConfig.edition_mode = document.getElementById("cfgEditionMode").value;
    stateConfig.enable_kmsg = document.getElementById("cfgEnableKmsg").checked;
    stateConfig.enable_logcat = document.getElementById("cfgEnableLogcat").checked;
    stateConfig.enable_vendor_probe = document.getElementById("cfgEnableVendorProbe").checked;

    stateConfig.fps = Number(document.getElementById("cfgFps").value) || 60;
    stateConfig.preview_speed = Number(document.getElementById("cfgPreviewSpeed").value) || 2.5;
    stateConfig.keep_finished_ms = Number(document.getElementById("cfgKeepFinished").value) || 1600;
    stateConfig.hide_shorter_ms = Number(document.getElementById("cfgHideShorter").value) || 250;
    stateConfig.keep_final_ms = Number(document.getElementById("cfgKeepFinal").value) || 2000;
    stateConfig.sf_wait_seconds = Math.max(10, Number(document.getElementById("cfgSfWait").value) || 35);
    stateConfig.max_live_seconds = Math.max(20, Number(document.getElementById("cfgMaxLive").value) || 90);

    stateConfig.show_timeline = document.getElementById("cfgShowTimeline").checked;
    stateConfig.max_timeline_runs = Number(document.getElementById("cfgMaxTimelineRuns").value) || 5;
    stateConfig.show_failures = document.getElementById("cfgShowFailures").checked;
    stateConfig.show_root_modules = document.getElementById("cfgShowModules").checked;
    stateConfig.hide_kernel_suffix = document.getElementById("cfgHideKernelSuffix").checked;

    stateConfig.custom_host = document.getElementById("cfgCustomHost").value.trim();
    stateConfig.custom_system = document.getElementById("cfgCustomSystem").value.trim();
    stateConfig.extra_daemons = parseCommaList(document.getElementById("cfgExtraDaemons").value);
    stateConfig.ignored_failures = parseCommaList(document.getElementById("cfgIgnoredFailures").value);

    refreshDynamicValueLabels();
    updateMockOriginLabels();
    syncTuiMockState();
    refreshTomlPreview();
    markDirty(true);
  }

  function refreshTomlPreview() {
    document.getElementById("tomlPreviewBox").textContent = serializeConfigToToml(stateConfig);
  }

  function markDirty(dirty) {
    isDirty = dirty;
    document.getElementById("saveBar").classList.toggle("visible", dirty);
  }

  async function loadProbeAndConfig(preserveUnsaved, opts = {}) {
    if (!isNativeBridge) {
      /* @DEMO_START */
      if (ENABLE_BROWSER_DEMO) {
        const banner = document.getElementById("demoBanner");
        if (banner) banner.classList.remove("hidden");
        const mock = buildDemoMockReport(stateConfig);
        if (!preserveUnsaved) populateControlsFromConfig(mock.config);
        renderCompatReport(mock);
        await loadBootReport();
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

    startupDiag.attempts += 1;
    recordDiagEvent(`probe-json attempt #${startupDiag.attempts}`);
    const res = await execRootWithTimeout(
      `chmod 0755 "${BIN_PATH}" 2>/dev/null; "${BIN_PATH}" --mode probe-json --module-dir "${MODULE_DIR}"`,
      4200
    );
    startupDiag.lastProbeErrno = res.errno;
    startupDiag.lastProbeStderr = (res.stderr || "").trim().slice(0, 300);
    startupDiag.lastProbeStdoutHead = (res.stdout || "").trim().slice(0, 300);

    const parsed = res.errno === 0 ? parseJsonFromStdout(res.stdout) : null;
    if (parsed) {
      recordDiagEvent("probe-json parsed successfully");
      currentReport = parsed;
      if (!preserveUnsaved && parsed.config) {
        populateControlsFromConfig(parsed.config);
        markDirty(false);
      }
      if (uiPrefs.lang === "auto") {
        applyStaticTranslations();
      } else {
        renderCompatReport(parsed);
      }
      await loadBootLog();
      await loadBootReport();
      return true;
    }

    const detail = (res.stderr || res.stdout || `errno=${res.errno}`).trim().slice(0, 120);
    recordDiagEvent(`probe-json failed: ${detail}`);
    if (!opts.silentError) {
      showToast(t("toast_save_err", { err: detail || "probe failed" }));
    }
    return false;
  }

  async function loadBootLog() {
    if (!isNativeBridge) return;
    const res = await execRootWithTimeout(`if [ -f "${LOG_PATH}" ]; then tail -n 120 "${LOG_PATH}"; fi`, 2500);
    const text = (res.stdout || "").trim();
    document.getElementById("bootLogBox").textContent = text || t("log_empty");
  }

  async function saveConfig() {
    const tomlText = serializeConfigToToml(stateConfig);
    if (!isNativeBridge) {
      /* @DEMO_START */
      if (ENABLE_BROWSER_DEMO) {
        renderCompatReport(buildDemoMockReport(stateConfig));
        markDirty(false);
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
      markDirty(false);
      const parsed = parseJsonFromStdout(res.stdout);
      if (parsed) {
        renderCompatReport(parsed);
      }
      showToast(t("toast_saved"));
    } else {
      showToast(t("toast_save_err", { err: res.stderr || res.errno }));
    }
  }

  async function triggerLivePreview() {
    if (isDirty) await saveConfig();
    if (!isNativeBridge) {
      /* @DEMO_START */
      if (ENABLE_BROWSER_DEMO) {
        showToast(t("toast_demo_preview"));
      }
      /* @DEMO_END */
      return;
    }
    showToast(t("toast_preview"));
    await execRootWithTimeout(`nohup "${BIN_PATH}" --mode preview --module-dir "${MODULE_DIR}" </dev/null >>"${LOG_PATH}" 2>&1 &`, 2500);
  }

  function formatExportTimestamp(date = new Date()) {
    const pad = (n) => String(n).padStart(2, "0");
    return (
      `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-` +
      `${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
    );
  }

  async function buildDiagnosticBundleText() {
    const nowIso = new Date().toISOString();
    const versionText = document.getElementById("moduleVersionPill")?.textContent?.trim() || "unknown";
    const lines = [
      "=== Bootvine for Android WebUI & Runtime Diagnostic Log ===",
      `Exported At: ${nowIso}`,
      `Module Version: ${versionText}`,
      `UI Locale: ${activeLang()} (pref=${uiPrefs.lang}, colorMode=${uiPrefs.colorMode}, seed=${uiPrefs.seedSource})`,
      `Viewport: ${window.innerWidth}x${window.innerHeight} @ ${window.devicePixelRatio || 1}x`,
      `Location: ${location.href}`,
      `User-Agent: ${navigator.userAgent}`,
      `Bridge Status: isNativeBridge=${isNativeBridge}, ksu=${typeof window.ksu}, ksu_download=${typeof window.ksu_download}`,
      `Startup State: ready=${startupDiag.ready}, attempts=${startupDiag.attempts}, lastErrno=${startupDiag.lastProbeErrno ?? "none"}`,
    ];

    if (startupDiag.lastProbeStderr) {
      lines.push(`Last Probe Stderr: ${startupDiag.lastProbeStderr}`);
    }
    if (startupDiag.events.length > 0) {
      lines.push("", "--- WebUI Startup Timeline ---", ...startupDiag.events);
    }

    if (currentReport) {
      const meta = currentReport.meta || {};
      const checks = Array.isArray(currentReport.checks) ? currentReport.checks : [];
      lines.push(
        "",
        "--- Compatibility Probe Summary ---",
        `Device: ${meta.host_label || "--"}`,
        `ROM: ${meta.rom_label || "--"} (Android ${meta.android_release || "?"}, SDK ${meta.sdk_int || "?"})`,
        `SDK Diagnostics: ${meta.sdk_diagnostics || "--"}`,
        `Kernel: ${meta.kernel_release || "--"}`,
        `Display: ${meta.display_resolution || "--"}`,
        `Root & SELinux: ${meta.root_provider || "--"} | ${meta.selinux_mode || "--"}`,
        `Hardware Tier: ${currentReport.hardware_tier || "--"} | Effective Tier: ${currentReport.effective_tier || "--"}`,
        ...checks.map((c) => {
          const loc = localizeCheckItem(c, meta);
          return `[${c.supported ? "OK" : "NO"}] ${c.id} (${loc.name}): ${loc.detail}`;
        })
      );
    }

    if (detectNativeBridge()) {
      const shellDumpCmd =
        `echo ">>> /dev/bootvine.log <<<"; ` +
        `if [ -f "${LOG_PATH}" ]; then tail -n 240 "${LOG_PATH}"; else echo "(not present)"; fi; ` +
        `echo ""; echo ">>> config.toml <<<"; ` +
        `if [ -f "${CONFIG_PATH}" ]; then cat "${CONFIG_PATH}"; else echo "(not present)"; fi; ` +
        `echo ""; echo ">>> compat-report.json <<<"; ` +
        `if [ -f "${MODULE_DIR}/compat-report.json" ]; then cat "${MODULE_DIR}/compat-report.json"; else echo "(not present)"; fi; ` +
        `echo ""; echo ">>> /dev/bootvine-report.json <<<"; ` +
        `if [ -f "/dev/bootvine-report.json" ]; then cat "/dev/bootvine-report.json"; else echo "(not present)"; fi; ` +
        `echo ""; echo ">>> kernel/dmesg bootvine tail <<<"; ` +
        `dmesg 2>/dev/null | grep -iE 'bootvine|SurfaceHost' | tail -n 40 || true`;
      const dumpRes = await execRootWithTimeout(shellDumpCmd, 2000);
      lines.push(
        "",
        `--- Device Shell Snapshot (errno=${dumpRes.errno}) ---`,
        (dumpRes.stdout || dumpRes.stderr || "(empty)").trim()
      );
    } else {
      const domLog = document.getElementById("bootLogBox")?.textContent?.trim() || "(empty)";
      lines.push(
        "",
        "--- In-Memory Serialized config.toml ---",
        serializeConfigToToml(stateConfig).trim(),
        "",
        "--- UI Log Buffer ---",
        domLog
      );
    }

    lines.push("");
    return lines.join("\n");
  }

  const SAVE_DIR_PREF_KEY = "bootvine_export_dir_v1";
  const DEFAULT_SAVE_DIR = "/sdcard/Download";
  let currentSaveDir = DEFAULT_SAVE_DIR;
  let saveDirLoadSeq = 0;
  let saveInProgress = false;

  function shQuote(str) {
    return `'${String(str ?? "").replace(/'/g, "'\\''")}'`;
  }

  function normalizeSaveDir(raw) {
    let p = String(raw || DEFAULT_SAVE_DIR).trim().replace(/\\/g, "/");
    p = p.replace(/^\/storage\/emulated\/0(?=\/|$)/, "/sdcard");
    p = p.replace(/^\/storage\/self\/primary(?=\/|$)/, "/sdcard");
    p = p.replace(/\/+/g, "/");
    if (p.length > 1 && p.endsWith("/")) p = p.slice(0, -1);
    if (p !== "/sdcard" && !p.startsWith("/sdcard/")) {
      return DEFAULT_SAVE_DIR;
    }
    if (p.split("/").includes("..")) {
      return DEFAULT_SAVE_DIR;
    }
    return p;
  }

  function sanitizeExportFileName(raw, fallback) {
    const cleaned = String(raw || "")
      .trim()
      .replace(/[\\/:*?"<>|\x00-\x1f]/g, "_")
      .replace(/^\.+/, "");
    return cleaned || fallback;
  }

  function renderSaveDirEmptyState(listEl, message) {
    const empty = document.createElement("div");
    empty.className = "save-dir-empty";
    empty.textContent = message;
    listEl.replaceChildren(empty);
  }

  async function loadSaveSubdirectories(dir) {
    const normalized = normalizeSaveDir(dir);
    currentSaveDir = normalized;
    const pathEl = document.getElementById("saveCurrentPath");
    const upBtn = document.getElementById("btnSaveDirUp");
    const listEl = document.getElementById("saveDirList");
    if (pathEl) pathEl.textContent = normalized;
    if (upBtn) upBtn.disabled = normalized === "/sdcard";

    document.querySelectorAll("#saveQuickDirs .save-dir-chip").forEach((chip) => {
      chip.classList.toggle("active", chip.dataset.dir === normalized);
    });

    if (!listEl) return;
    saveDirLoadSeq += 1;
    const seq = saveDirLoadSeq;
    renderSaveDirEmptyState(listEl, t("save_dir_loading"));

    const listCmd =
      `mkdir -p ${shQuote(normalized)} 2>/dev/null || true; ` +
      `cd ${shQuote(normalized)} 2>/dev/null && ` +
      `for d in */; do [ -d "$d" ] && printf '%s\\n' "\${d%/}"; done`;
    const res = await execRootWithTimeout(listCmd, 2500);
    if (seq !== saveDirLoadSeq) return;

    const folders = (res.stdout || "")
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter((s) => s.length > 0 && s !== "*" && !s.startsWith("."))
      .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));

    if (folders.length === 0) {
      renderSaveDirEmptyState(listEl, t("save_dir_empty"));
      return;
    }

    const frag = document.createDocumentFragment();
    for (const name of folders) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "save-dir-item";
      btn.innerHTML =
        `<svg class="dir-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">` +
        `<path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />` +
        `</svg>` +
        `<span class="dir-name"></span>` +
        `<svg class="dir-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">` +
        `<path d="m9 18 6-6-6-6" />` +
        `</svg>`;
      btn.querySelector(".dir-name").textContent = name;
      btn.addEventListener("click", () => {
        loadSaveSubdirectories(`${normalized}/${name}`);
      });
      frag.appendChild(btn);
    }
    listEl.replaceChildren(frag);
  }

  function openSaveLogModal(defaultFileName) {
    const modal = document.getElementById("saveLogModal");
    if (!modal) return;
    let initialDir = DEFAULT_SAVE_DIR;
    try {
      initialDir = normalizeSaveDir(localStorage.getItem(SAVE_DIR_PREF_KEY) || DEFAULT_SAVE_DIR);
    } catch (_) {}

    const inputEl = document.getElementById("saveFileNameInput");
    if (inputEl) inputEl.value = defaultFileName;

    modal.classList.remove("hidden");
    loadSaveSubdirectories(initialDir);
  }

  function closeSaveLogModal() {
    const modal = document.getElementById("saveLogModal");
    if (modal) modal.classList.add("hidden");
  }

  async function confirmSaveLogModal() {
    if (saveInProgress) return;
    saveInProgress = true;
    const confirmBtn = document.getElementById("btnSaveModalConfirm");
    if (confirmBtn) confirmBtn.disabled = true;

    try {
      const fallbackName = `bootvine-diagnostic-${formatExportTimestamp()}.log`;
      const inputEl = document.getElementById("saveFileNameInput");
      const fileName = sanitizeExportFileName(inputEl?.value, fallbackName);
      const targetDir = normalizeSaveDir(currentSaveDir);
      const fullPath = `${targetDir}/${fileName}`;

      const content = await buildDiagnosticBundleText();
      const b64 = utf8ToBase64(content);

      let savedViaKsuDownload = false;
      if (
        targetDir === "/sdcard/Download" &&
        typeof window.ksu_download !== "undefined" &&
        typeof window.ksu_download.save === "function"
      ) {
        try {
          await execRootWithTimeout(`rm -f ${shQuote(fullPath)} 2>/dev/null || true`, 1200);
          window.ksu_download.save(b64, fileName);
          await sleepMs(380);
          const checkRes = await execRootWithTimeout(
            `[ -s ${shQuote(fullPath)} ] && echo OK || echo MISS`,
            1500
          );
          if ((checkRes.stdout || "").includes("OK")) {
            savedViaKsuDownload = true;
          }
        } catch (_) {}
      }

      if (!savedViaKsuDownload) {
        const writeCmd =
          `mkdir -p ${shQuote(targetDir)} && ` +
          `printf '%s' '${b64}' | /system/bin/base64 -d > ${shQuote(fullPath)} && ` +
          `chmod 0664 ${shQuote(fullPath)} 2>/dev/null || true; ` +
          `/system/bin/am broadcast -a android.intent.action.MEDIA_SCANNER_SCAN_FILE -d ${shQuote("file://" + fullPath)} >/dev/null 2>&1 || true; ` +
          `[ -s ${shQuote(fullPath)} ]`;
        const writeRes = await execRootWithTimeout(writeCmd, 3500);
        if (writeRes.errno !== 0) {
          showToast(t("toast_export_err", { err: writeRes.stderr || `errno=${writeRes.errno}` }));
          return;
        }
      }

      try {
        localStorage.setItem(SAVE_DIR_PREF_KEY, targetDir);
      } catch (_) {}

      closeSaveLogModal();
      showToast(t("toast_log_saved_path", { path: fullPath }));
    } catch (err) {
      showToast(t("toast_export_err", { err: String(err?.message || err) }));
    } finally {
      saveInProgress = false;
      if (confirmBtn) confirmBtn.disabled = false;
    }
  }

  async function exportDiagnosticLogs() {
    const fileName = `bootvine-diagnostic-${formatExportTimestamp()}.log`;

    // Native Android Root WebUI (KernelSU / BakaSU / ReSukiSU / APatch / MMRL):
    // Android System WebView disables WebViewFileSystemAccess by default (causing
    // window.showSaveFilePicker to immediately reject with AbortError). Open our
    // live MD3 directory & filename picker backed by the root bridge.
    if (detectNativeBridge()) {
      openSaveLogModal(fileName);
      return;
    }

    // Desktop / Standard Web Browser: File System Access API (opens native OS Save-As picker)
    const isAndroidWebView = /\bwv\b/i.test(navigator.userAgent || "");
    if (!isAndroidWebView && typeof window.showSaveFilePicker === "function") {
      let pickerBlurred = false;
      const onBlur = () => {
        pickerBlurred = true;
      };
      window.addEventListener("blur", onBlur, { once: true, passive: true });
      const startedAt = performance.now();
      try {
        const fileHandle = await window.showSaveFilePicker({
          suggestedName: fileName,
          types: [
            {
              description: "Bootvine Diagnostic Log",
              accept: { "text/plain": [".log", ".txt"] },
            },
          ],
        });
        window.removeEventListener("blur", onBlur);
        const content = await buildDiagnosticBundleText();
        const writable = await fileHandle.createWritable();
        await writable.write(content);
        await writable.close();
        showToast(t("toast_log_exported"));
        return;
      } catch (err) {
        window.removeEventListener("blur", onBlur);
        const elapsed = performance.now() - startedAt;
        if (err && err.name === "AbortError" && (pickerBlurred || elapsed > 450)) {
          return;
        }
        recordDiagEvent(`showSaveFilePicker fallback: ${err?.name || err}`);
      }
    }

    // Fallback: Standard Blob ObjectURL anchor download
    try {
      const content = await buildDiagnosticBundleText();
      const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
      const blobUrl = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = blobUrl;
      anchor.download = fileName;
      anchor.style.display = "none";
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(blobUrl), 15000);
      showToast(t("toast_log_exported"));
    } catch (err) {
      showToast(t("toast_export_err", { err: String(err?.message || err) }));
    }
  }

  async function openExternalUrl(targetUrl) {
    try {
      if (
        typeof window.ksu_download !== "undefined" &&
        typeof window.ksu_download.openExternal === "function"
      ) {
        window.ksu_download.openExternal(targetUrl);
        return;
      }
      if (detectNativeBridge()) {
        const res = await execRootWithTimeout(
          `/system/bin/am start -a android.intent.action.VIEW -d '${targetUrl}' >/dev/null 2>&1`,
          1800
        );
        if (res.errno === 0) return;
      }
    } catch (_) {}
    window.open(targetUrl, "_blank", "noopener,noreferrer");
  }

  async function copyFeedbackReport() {
    if (!currentReport) return;
    const meta = currentReport.meta || {};
    const { hwName, effName } = buildLocalizedSummaries(currentReport);
    const checks = Array.isArray(currentReport.checks) ? currentReport.checks : [];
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

  function buildSpringLinear(stiffness, dampingRatio, durationSec, samples = 40) {
    const wn = Math.sqrt(stiffness);
    const zeta = dampingRatio;
    const sampleAt = (t) => {
      if (t <= 0) return 0;
      if (zeta >= 1) {
        return 1 - (1 + wn * t) * Math.exp(-wn * t);
      }
      const wd = wn * Math.sqrt(1 - zeta * zeta);
      return (
        1 -
        Math.exp(-zeta * wn * t) *
          (Math.cos(wd * t) + ((zeta * wn) / wd) * Math.sin(wd * t))
      );
    };
    const endVal = sampleAt(durationSec) || 1;
    const stops = ["0"];
    for (let i = 1; i < samples; i += 1) {
      const normalized = sampleAt((i / samples) * durationSec) / endVal;
      stops.push(normalized.toFixed(4));
    }
    stops.push("1");
    return `linear(${stops.join(", ")})`;
  }

  function readTransformState(panel) {
    const raw = getComputedStyle(panel).transform;
    if (!raw || raw === "none") return { x: 0, y: 0, scale: 1 };
    try {
      const mat = new DOMMatrixReadOnly(raw);
      return {
        x: mat.m41 || 0,
        y: mat.m42 || 0,
        scale: mat.m11 > 0 ? mat.m11 : 1,
      };
    } catch (_) {
      const match = raw.match(/matrix(?:3d)?\(([^)]+)\)/);
      if (!match) return { x: 0, y: 0, scale: 1 };
      const values = match[1].split(",").map(Number);
      if (raw.startsWith("matrix3d(")) {
        return {
          x: values[12] || 0,
          y: values[13] || 0,
          scale: values[0] > 0 ? values[0] : 1,
        };
      }
      return {
        x: values[4] || 0,
        y: values[5] || 0,
        scale: values[0] > 0 ? values[0] : 1,
      };
    }
  }

  function readOpacity(panel) {
    const val = Number.parseFloat(getComputedStyle(panel).opacity);
    return Number.isFinite(val) ? val : 1;
  }

  function bindMd3Ripples(reducedMotionMq) {
    document.addEventListener(
      "pointerdown",
      (e) => {
        if (e.button !== 0 || !e.isPrimary) return;
        if (reducedMotionMq && reducedMotionMq.matches) return;
        if (!(e.target instanceof Element)) return;

        const control = e.target.closest(
          ".md-nav-item, .md-btn, .md-icon-btn, .md-filter-chip, .seg-btn, .rep-slow-btn, .rep-node-btn"
        );
        if (!control || control.disabled) return;

        const host = control;
        if (!host || typeof host.animate !== "function") return;

        const rect = host.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return;

        const localX = e.clientX - rect.left;
        const localY = e.clientY - rect.top;
        const maxDx = Math.max(localX, rect.width - localX);
        const maxDy = Math.max(localY, rect.height - localY);
        const diameter = Math.ceil(Math.hypot(maxDx, maxDy) * 2.15);

        const ripple = document.createElement("span");
        ripple.className = "md-ripple";
        ripple.style.width = `${diameter}px`;
        ripple.style.height = `${diameter}px`;
        ripple.style.left = `${localX - diameter / 2}px`;
        ripple.style.top = `${localY - diameter / 2}px`;
        host.appendChild(ripple);

        const peakAlpha = control.classList.contains("md-nav-item") ? 0.16 : 0.13;
        const startedAt = performance.now();
        const expandAnim = ripple.animate(
          [
            { transform: "scale(0.18)", opacity: peakAlpha * 0.55 },
            { transform: "scale(1)", opacity: peakAlpha },
          ],
          {
            duration: 280,
            easing: "cubic-bezier(0.2, 0, 0, 1)",
            fill: "forwards",
          }
        );

        let released = false;
        const fadeOut = () => {
          if (released) return;
          released = true;
          const elapsed = performance.now() - startedAt;
          const waitMs = Math.max(0, 140 - elapsed);
          setTimeout(() => {
            const fadeAnim = ripple.animate(
              [{ opacity: peakAlpha }, { opacity: 0 }],
              { duration: 200, easing: "linear", fill: "forwards" }
            );
            fadeAnim.onfinish = () => {
              expandAnim.cancel();
              fadeAnim.cancel();
              ripple.remove();
            };
          }, waitMs);
        };

        window.addEventListener("pointerup", fadeOut, { once: true, passive: true });
        window.addEventListener("pointercancel", fadeOut, { once: true, passive: true });
      },
      { passive: true }
    );
  }

  function bindTabNavigation() {
    const topBar = document.getElementById("topAppBar");
    const mainEl = document.querySelector(".md-main");
    const buttons = Array.from(document.querySelectorAll(".md-nav-item"));
    const panels = buttons.map((button) => document.getElementById(button.dataset.target));
    const reducedMotionMq = window.matchMedia
      ? window.matchMedia("(prefers-reduced-motion: reduce)")
      : null;

    const supportsLinearEasing =
      typeof CSS !== "undefined" &&
      typeof CSS.supports === "function" &&
      CSS.supports("animation-timing-function", "linear(0, 0.5, 1)");

    // Jetpack Compose Material 3 Critically-Damped Spatial Spring (zeta = 1.0, zero bounce)
    // and M3 Expressive NavigationBar Pill Spring (zeta = 0.80, subtle 1.5% cushion).
    const spatialSpringEasing = supportsLinearEasing
      ? buildSpringLinear(290, 1.0, 0.38, 40)
      : "cubic-bezier(0.2, 0, 0, 1)";
    const pillSpringEasing = supportsLinearEasing
      ? buildSpringLinear(420, 0.8, 0.36, 36)
      : "cubic-bezier(0.2, 0, 0, 1)";

    if (supportsLinearEasing) {
      document.documentElement.style.setProperty("--ease-m3-spring", spatialSpringEasing);
      document.documentElement.style.setProperty("--ease-m3-pill-spring", pillSpringEasing);
    }

    bindMd3Ripples(reducedMotionMq);

    let cachedWindowWidth = window.innerWidth || 390;
    let cachedViewportWidth = mainEl ? mainEl.clientWidth : cachedWindowWidth;
    let cachedViewportHeight = mainEl ? mainEl.clientHeight : window.innerHeight || 780;
    window.addEventListener(
      "resize",
      () => {
        cachedWindowWidth = window.innerWidth || 390;
        cachedViewportWidth = mainEl ? mainEl.clientWidth : cachedWindowWidth;
        cachedViewportHeight = mainEl ? mainEl.clientHeight : window.innerHeight || 780;
      },
      { passive: true }
    );

    let activeIndex = Math.max(
      0,
      buttons.findIndex((button) => button.classList.contains("active"))
    );
    let latestTxId = 0;
    let currentTransition = null;

    const syncTopBarScrolled = () => {
      const activePanel = panels[activeIndex];
      if (topBar && activePanel) {
        topBar.classList.toggle("scrolled", activePanel.scrollTop > 6);
      }
    };

    buttons.forEach((btn, idx) => {
      if (idx === activeIndex) {
        btn.setAttribute("aria-current", "page");
      } else {
        btn.removeAttribute("aria-current");
      }
    });

    panels.forEach((panel, idx) => {
      if (!panel) return;
      panel.addEventListener(
        "scroll",
        () => {
          if (idx === activeIndex) syncTopBarScrolled();
        },
        { passive: true }
      );
    });
    syncTopBarScrolled();

    const activateTab = (index) => {
      const reducedMotion = Boolean(reducedMotionMq && reducedMotionMq.matches);

      if (index === activeIndex) {
        const activePanel = panels[activeIndex];
        if (activePanel) {
          activePanel.scrollTo({ top: 0, behavior: reducedMotion ? "instant" : "smooth" });
        }
        return;
      }

      const prevPanel = panels[activeIndex];
      const nextPanel = panels[index];
      if (!prevPanel || !nextPanel) return;

      const canAnimate = typeof nextPanel.animate === "function";

      let visualOutgoing = prevPanel;
      let outgoingIndex = activeIndex;
      let outgoingStartX = 0;
      let outgoingStartY = 0;
      let outgoingStartScale = 1;
      let outgoingStartOpacity = 1;
      let incomingStartX = null;
      let incomingStartY = null;
      let incomingStartScale = null;
      let incomingStartOpacity = 0;

      if (canAnimate && currentTransition) {
        const prevLiveOpacity = readOpacity(prevPanel);
        const prevLiveTf = readTransformState(prevPanel);
        const oldOut = currentTransition.outgoing;
        const oldOutOpacity = oldOut ? readOpacity(oldOut) : 0;
        const oldOutTf = oldOut ? readTransformState(oldOut) : { x: 0, y: 0, scale: 1 };

        if (nextPanel === oldOut && prevLiveOpacity < 0.06 && oldOutOpacity > 0.08) {
          // Interrupted before incoming screen became visible: catch outgoing and spring home.
          visualOutgoing = null;
          incomingStartX = oldOutTf.x;
          incomingStartY = oldOutTf.y;
          incomingStartScale = oldOutTf.scale;
          incomingStartOpacity = oldOutOpacity;
        } else if (prevLiveOpacity < 0.08 && oldOut && oldOutOpacity > prevLiveOpacity) {
          // Skipped across an intermediate tab: continue exiting from the visible screen.
          visualOutgoing = oldOut;
          outgoingIndex = currentTransition.outgoingIndex;
          outgoingStartX = oldOutTf.x;
          outgoingStartY = oldOutTf.y;
          outgoingStartScale = oldOutTf.scale;
          outgoingStartOpacity = oldOutOpacity;
        } else {
          visualOutgoing = prevPanel;
          outgoingIndex = activeIndex;
          outgoingStartX = prevLiveTf.x;
          outgoingStartY = prevLiveTf.y;
          outgoingStartScale = prevLiveTf.scale;
          outgoingStartOpacity = prevLiveOpacity;
          if (nextPanel === oldOut && oldOutOpacity > 0.08) {
            incomingStartX = oldOutTf.x;
            incomingStartY = oldOutTf.y;
            incomingStartScale = oldOutTf.scale;
            incomingStartOpacity = oldOutOpacity;
          }
        }
      }

      const direction = index > outgoingIndex ? 1 : -1;
      const stepSpan = Math.max(1, Math.abs(index - outgoingIndex));

      if (
        visualOutgoing &&
        document.activeElement &&
        visualOutgoing.contains(document.activeElement) &&
        typeof document.activeElement.blur === "function"
      ) {
        document.activeElement.blur();
      }

      latestTxId += 1;
      const txId = latestTxId;

      if (currentTransition) {
        currentTransition.anims.forEach((anim) => anim.cancel());
        currentTransition = null;
      }

      buttons.forEach((btn, idx) => {
        const isTarget = idx === index;
        btn.classList.toggle("active", isTarget);
        if (isTarget) {
          btn.setAttribute("aria-current", "page");
        } else {
          btn.removeAttribute("aria-current");
        }
      });

      // All 4 destination screens stay mounted & pre-laid-out inside the Scaffold;
      // toggling classes only updates `visibility`, `z-index`, and `pointer-events` (0 reflows).
      panels.forEach((panel, idx) => {
        if (!panel) return;
        const isTarget = idx === index;
        const isOutgoing = canAnimate && panel === visualOutgoing && !isTarget;
        panel.classList.toggle("active", isTarget);
        panel.classList.toggle("leaving", isOutgoing);
        panel.classList.toggle("animating", canAnimate && isTarget);
      });

      activeIndex = index;
      syncTopBarScrolled();

      if (!canAnimate) return;

      const anims = [];
      let exitDone = !visualOutgoing;
      let enterDone = false;
      const maybeClearTransition = () => {
        if (exitDone && enterDone && currentTransition && currentTransition.id === txId) {
          currentTransition = null;
        }
      };

      if (reducedMotion) {
        const reducedOpts = { duration: 150, easing: "cubic-bezier(0, 0, 0.2, 1)" };

        if (visualOutgoing) {
          const exitOpacity = visualOutgoing.animate(
            [{ opacity: outgoingStartOpacity }, { opacity: 0 }],
            { ...reducedOpts, fill: "forwards" }
          );
          anims.push(exitOpacity);
          exitOpacity.onfinish = () => {
            if (txId !== latestTxId) return;
            visualOutgoing.classList.remove("leaving", "animating");
            exitOpacity.cancel();
            if (currentTransition && currentTransition.id === txId) {
              currentTransition.outgoing = null;
            }
            exitDone = true;
            maybeClearTransition();
          };
        }

        const enterOpacity = nextPanel.animate(
          [{ opacity: incomingStartOpacity }, { opacity: 1 }],
          reducedOpts
        );
        anims.push(enterOpacity);
        enterOpacity.onfinish = () => {
          if (txId !== latestTxId) return;
          nextPanel.classList.remove("animating");
          enterDone = true;
          maybeClearTransition();
        };
      } else {
        // Authentic Android Jetpack Compose Material 3 Shared-Axis + Depth Arrival:
        // - < 768px (Bottom NavigationBar): Horizontal Shared-Axis X
        // - >= 768px (Left NavigationRail): Vertical Shared-Axis Y
        const isRailAxisY = cachedWindowWidth >= 768;
        const spatialDuration = 380;
        const baseScale = isRailAxisY ? 0.988 : 0.985;

        let slideDist = 0;
        let exitEndX = 0;
        let exitEndY = 0;
        if (isRailAxisY) {
          slideDist = Math.round(
            Math.min(88, Math.max(54, cachedViewportHeight * 0.09)) + (stepSpan - 1) * 10
          );
          const exitDistY = Math.round(slideDist * 0.76);
          exitEndY =
            direction > 0
              ? Math.min(-exitDistY, outgoingStartY - 18)
              : Math.max(exitDistY, outgoingStartY + 18);
        } else {
          const contentWidth = Math.min(692, Math.max(280, cachedViewportWidth - 28));
          slideDist = Math.round(
            Math.min(136, Math.max(84, contentWidth * 0.19)) + (stepSpan - 1) * 14
          );
          const exitDistX = Math.round(slideDist * 0.76);
          exitEndX =
            direction > 0
              ? Math.min(-exitDistX, outgoingStartX - 24)
              : Math.max(exitDistX, outgoingStartX + 24);
        }

        if (visualOutgoing) {
          const exitFadeMs = Math.max(
            75,
            Math.round(140 * Math.min(1, outgoingStartOpacity))
          );

          const exitTransform = visualOutgoing.animate(
            [
              {
                transform: `translate3d(${outgoingStartX}px, ${outgoingStartY}px, 0) scale(${outgoingStartScale})`,
              },
              { transform: `translate3d(${exitEndX}px, ${exitEndY}px, 0) scale(${baseScale})` },
            ],
            {
              duration: spatialDuration,
              easing: spatialSpringEasing,
              fill: "forwards",
            }
          );
          const exitOpacity = visualOutgoing.animate(
            [{ opacity: outgoingStartOpacity }, { opacity: 0 }],
            {
              duration: exitFadeMs,
              easing: "cubic-bezier(0.3, 0, 0.8, 0.25)",
              fill: "forwards",
            }
          );
          anims.push(exitTransform, exitOpacity);
          exitOpacity.onfinish = () => {
            if (txId !== latestTxId) return;
            visualOutgoing.classList.remove("leaving", "animating");
            exitTransform.cancel();
            exitOpacity.cancel();
            if (currentTransition && currentTransition.id === txId) {
              currentTransition.outgoing = null;
            }
            exitDone = true;
            maybeClearTransition();
          };
        }

        const enterFadeMs = visualOutgoing ? 255 : 185;
        const enterStartX = incomingStartX ?? (isRailAxisY ? 0 : direction * slideDist);
        const enterStartY = incomingStartY ?? (isRailAxisY ? direction * slideDist : 0);
        const enterStartScale = incomingStartScale ?? baseScale;
        const handoffOpacity = incomingStartOpacity + (1 - incomingStartOpacity) * 0.18;
        const directFade = !visualOutgoing || incomingStartOpacity > 0.12;
        const enterOpacityFrames = directFade
          ? [{ opacity: incomingStartOpacity }, { opacity: 1 }]
          : [
              {
                opacity: incomingStartOpacity,
                offset: 0,
                easing: "cubic-bezier(0.2, 0, 0.6, 1)",
              },
              {
                opacity: handoffOpacity,
                offset: 0.16,
                easing: "cubic-bezier(0, 0, 0.2, 1)",
              },
              { opacity: 1, offset: 1 },
            ];

        const enterTransform = nextPanel.animate(
          [
            {
              transform: `translate3d(${enterStartX}px, ${enterStartY}px, 0) scale(${enterStartScale})`,
            },
            { transform: "translate3d(0, 0, 0) scale(1)" },
          ],
          {
            duration: spatialDuration,
            easing: spatialSpringEasing,
          }
        );
        const enterOpacity = nextPanel.animate(enterOpacityFrames, {
          duration: enterFadeMs,
          easing: directFade ? "cubic-bezier(0, 0, 0.2, 1)" : "linear",
        });
        anims.push(enterTransform, enterOpacity);
        enterTransform.onfinish = () => {
          if (txId !== latestTxId) return;
          nextPanel.classList.remove("animating");
          enterDone = true;
          maybeClearTransition();
        };
      }

      currentTransition = {
        id: txId,
        outgoing: visualOutgoing,
        outgoingIndex,
        incoming: nextPanel,
        anims,
      };
    };

    buttons.forEach((button, index) => {
      let pointerSeq = 0;
      let pendingClickSeq = 0;
      button.addEventListener("pointerdown", (e) => {
        if (e.button !== 0 || !e.isPrimary) return;
        if (e.pointerType === "mouse" || e.pointerType === "pen") {
          pointerSeq += 1;
          const seq = pointerSeq;
          pendingClickSeq = seq;
          const clearSeq = () => {
            setTimeout(() => {
              if (pendingClickSeq === seq) pendingClickSeq = 0;
            }, 0);
          };
          window.addEventListener("pointerup", clearSeq, { once: true, passive: true });
          window.addEventListener("pointercancel", clearSeq, { once: true, passive: true });
          activateTab(index);
        }
      });
      button.addEventListener("click", (e) => {
        if (pendingClickSeq !== 0 && e.detail !== 0) {
          pendingClickSeq = 0;
          return;
        }
        activateTab(index);
      });
    });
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
        if (e.target instanceof Node && (sheet.contains(e.target) || btnSheet.contains(e.target))) {
          return;
        }
        closeAppearanceSheet();
      },
      { passive: true }
    );
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") closeAppearanceSheet();
    });

    const selLang = document.getElementById("selUiLang");
    selLang.value = uiPrefs.lang;
    selLang.addEventListener("change", () => {
      uiPrefs.lang = selLang.value;
      saveUiPrefs();
      applyStaticTranslations();
    });

    document.querySelectorAll("#colorModeSeg .seg-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        uiPrefs.colorMode = btn.dataset.mode;
        saveUiPrefs();
        applyMd3DynamicTheme();
      });
    });

    document.querySelectorAll(".seed-dot").forEach((dot) => {
      dot.addEventListener("click", () => {
        uiPrefs.seedSource = dot.dataset.seed;
        saveUiPrefs();
        applyMd3DynamicTheme();
        if (stateConfig.theme === "monet") markDirty(true);
      });
    });

    const picker = document.getElementById("customSeedPicker");
    picker.addEventListener("input", () => {
      uiPrefs.seedSource = picker.value;
      saveUiPrefs();
      applyMd3DynamicTheme();
      if (stateConfig.theme === "monet") markDirty(true);
    });

    if (window.matchMedia) {
      window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
        if (uiPrefs.colorMode === "auto") applyMd3DynamicTheme();
      });
    }

    bindTabNavigation();

    document.querySelectorAll(".md-filter-chip[data-theme]").forEach((btn) => {
      btn.addEventListener("click", () => {
        stateConfig.theme = btn.dataset.theme;
        stateConfig.monet_seed =
          stateConfig.theme === "monet" ? resolveCanvasMonetSeedHex() : "";
        applyThemeToMock(stateConfig.theme);
        refreshTomlPreview();
        markDirty(true);
      });
    });

    const controlIds = [
      "cfgColumns",
      "cfgColumnLayout",
      "cfgLineHeight",
      "cfgNerdIcons",
      "cfgBgOpacity",
      "cfgFadeMs",
      "cfgPadTop",
      "cfgPadBottom",
      "cfgPadX",
      "cfgEnabledOnBoot",
      "cfgEditionMode",
      "cfgEnableKmsg",
      "cfgEnableLogcat",
      "cfgEnableVendorProbe",
      "cfgFps",
      "cfgPreviewSpeed",
      "cfgKeepFinished",
      "cfgHideShorter",
      "cfgKeepFinal",
      "cfgSfWait",
      "cfgMaxLive",
      "cfgShowTimeline",
      "cfgMaxTimelineRuns",
      "cfgShowFailures",
      "cfgShowModules",
      "cfgHideKernelSuffix",
      "cfgCustomHost",
      "cfgCustomSystem",
      "cfgExtraDaemons",
      "cfgIgnoredFailures",
    ];
    for (const id of controlIds) {
      const el = document.getElementById(id);
      if (!el) continue;
      el.addEventListener("input", collectConfigFromControls);
      el.addEventListener("change", collectConfigFromControls);
    }

    document.getElementById("btnSaveConfig").addEventListener("click", saveConfig);
    document.getElementById("btnTopPreview").addEventListener("click", triggerLivePreview);
    document.getElementById("btnRefreshReport")?.addEventListener("click", async () => {
      await loadBootReport({ forceReconstruct: true });
      showToast(t("toast_rep_refreshed"));
    });
    document.getElementById("btnCopyBootSummary")?.addEventListener("click", copyBootReportSummary);
    document.getElementById("btnInspectFirstFailure")?.addEventListener("click", () => {
      const ff = currentBootReport?.first_failure;
      if (!ff) return;
      const matched = (currentBootReport?.nodes || []).find((n) => n.unit === ff.unit);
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
        if (currentBootReport) renderBootNodesList(currentBootReport);
      });
    });
    document.getElementById("repNodeSearch")?.addEventListener("input", (e) => {
      nodeSearchQuery = e.target.value || "";
      if (currentBootReport) renderBootNodesList(currentBootReport);
    });
    document.getElementById("btnNodeModalClose")?.addEventListener("click", closeNodeDetailModal);
    document.getElementById("nodeDetailModal")?.addEventListener("click", (e) => {
      if (e.target === e.currentTarget) closeNodeDetailModal();
    });
    document.getElementById("btnRescanCompat").addEventListener("click", async () => {
      showToast(t("toast_rescan"));
      await loadProbeAndConfig(isDirty);
    });
    document.getElementById("btnCopyReport").addEventListener("click", copyFeedbackReport);
    document.getElementById("btnRefreshLog").addEventListener("click", async () => {
      await loadBootLog();
      showToast(t("toast_log_refreshed"));
    });
    document.getElementById("btnExportLog")?.addEventListener("click", exportDiagnosticLogs);
    document.getElementById("btnLogsOpenGithub")?.addEventListener("click", () => {
      openExternalUrl(GITHUB_REPO_URL);
    });
    document.getElementById("btnStartupExportLog")?.addEventListener("click", exportDiagnosticLogs);
    document.getElementById("btnStartupOpenGithub")?.addEventListener("click", () => {
      openExternalUrl(GITHUB_ISSUES_URL);
    });
    document.getElementById("btnSaveModalClose")?.addEventListener("click", closeSaveLogModal);
    document.getElementById("btnSaveModalCancel")?.addEventListener("click", closeSaveLogModal);
    document.getElementById("btnSaveModalConfirm")?.addEventListener("click", confirmSaveLogModal);
    document.getElementById("btnSaveDirUp")?.addEventListener("click", () => {
      if (currentSaveDir === "/sdcard") return;
      const parent = currentSaveDir.slice(0, currentSaveDir.lastIndexOf("/")) || "/sdcard";
      loadSaveSubdirectories(parent);
    });
    document.querySelectorAll("#saveQuickDirs .save-dir-chip").forEach((chip) => {
      chip.addEventListener("click", () => {
        if (chip.dataset.dir) loadSaveSubdirectories(chip.dataset.dir);
      });
    });
    document.getElementById("saveLogModal")?.addEventListener("click", (e) => {
      if (e.target === e.currentTarget) closeSaveLogModal();
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        closeSaveLogModal();
        closeNodeDetailModal();
      }
    });
    document.getElementById("btnResetDefaults").addEventListener("click", () => {
      populateControlsFromConfig(DEFAULT_CONFIG);
      markDirty(true);
      showToast(t("toast_reset"));
    });
  }

  function setupEdgeToEdgeInsets() {
    const root = document.documentElement;
    let portraitTopFloorPx = 0;

    const syncTopFloor = () => {
      const isPortrait = window.innerHeight >= window.innerWidth;
      if (!isPortrait) {
        root.style.setProperty("--bootvine-inset-top-floor", "0px");
        return;
      }
      const rawTop =
        root.style.getPropertyValue("--safe-area-inset-top") ||
        getComputedStyle(root).getPropertyValue("--window-inset-top");
      const parsed = parseFloat(rawTop);
      if (Number.isFinite(parsed) && parsed > portraitTopFloorPx) {
        portraitTopFloorPx = parsed;
      }
      if (portraitTopFloorPx > 0) {
        root.style.setProperty("--bootvine-inset-top-floor", `${portraitTopFloorPx}px`);
      }
    };

    const observer = new MutationObserver(syncTopFloor);
    observer.observe(root, { attributes: true, attributeFilter: ["style"] });
    window.addEventListener("resize", syncTopFloor, { passive: true });
    syncTopFloor();

    if (typeof window.ksu === "undefined") return;
    try {
      // Prefer MD3 edge-to-edge mode (keeps status bar visible and avoids BakaSU's
      // 0px top-inset drop when systemBars are hidden without displayCutout union).
      if (typeof window.ksu.enableEdgeToEdge === "function") {
        window.ksu.enableEdgeToEdge(true);
      } else if (typeof window.ksu.enableInsets === "function") {
        window.ksu.enableInsets(true);
      } else if (typeof window.ksu.fullScreen === "function") {
        window.ksu.fullScreen(true);
      }
    } catch (_) {}
  }

  function dismissStartupOverlay() {
    const overlay = document.getElementById("startupOverlay");
    if (!overlay || overlay.classList.contains("hidden")) return;
    overlay.classList.add("dismissing");
    setTimeout(() => {
      overlay.classList.add("hidden");
      overlay.classList.remove("dismissing");
    }, 230);
  }

  function revealStartupTimeoutPanel() {
    const panel = document.getElementById("startupTimeoutPanel");
    if (panel) {
      panel.classList.remove("hidden");
    }
  }

  async function runStartupSequence() {
    let simulateTimeout = false;
    /* @DEMO_START */
    simulateTimeout = new URLSearchParams(window.location.search).get("simulate_timeout") === "1";
    /* @DEMO_END */

    const timeoutTimer = setTimeout(() => {
      if (!startupDiag.ready) {
        recordDiagEvent("5000ms startup timeout reached; showing rescue panel");
        revealStartupTimeoutPanel();
      }
    }, STARTUP_TIMEOUT_MS);

    // Allow late-attaching WebView JS bridges up to ~300ms before deciding demo vs native wait
    if (!isNativeBridge) {
      for (let i = 0; i < 4 && !isNativeBridge; i += 1) {
        await sleepMs(75);
        isNativeBridge = detectNativeBridge();
      }
    }
    recordDiagEvent(`initial bridge check: isNativeBridge=${isNativeBridge}`);

    if (simulateTimeout) {
      recordDiagEvent("simulate_timeout=1 active; holding startup loader");
      return;
    }

    if (!isNativeBridge) {
      /* @DEMO_START */
      if (ENABLE_BROWSER_DEMO) {
        applyMd3DynamicTheme();
        await loadProbeAndConfig(false, { silentError: true });
        startupDiag.ready = true;
        clearTimeout(timeoutTimer);
        dismissStartupOverlay();
        return;
      }
      /* @DEMO_END */

      // Production build without ksu bridge yet: keep waiting on MD3 loader (5s timer will surface rescue UI)
      while (!isNativeBridge) {
        await sleepMs(400);
        isNativeBridge = detectNativeBridge();
      }
      setupEdgeToEdgeInsets();
    }

    hostMonetTokens = await tryInjectKernelSuMonetCss();
    if (!hostMonetTokens) {
      await Promise.race([probeAndroidWallpaperSeed(), sleepMs(600)]);
    }
    applyMd3DynamicTheme();

    while (!startupDiag.ready) {
      const ok = await loadProbeAndConfig(false, { silentError: true });
      if (ok) {
        startupDiag.ready = true;
        clearTimeout(timeoutTimer);
        dismissStartupOverlay();
        return;
      }
      await sleepMs(1200);
    }
  }

  document.addEventListener("DOMContentLoaded", () => {
    recordDiagEvent("DOMContentLoaded");
    isNativeBridge = detectNativeBridge();
    setupEdgeToEdgeInsets();

    bindUi();
    applyStaticTranslations();
    populateControlsFromConfig(DEFAULT_CONFIG);
    markDirty(false);
    applyMd3DynamicTheme();

    runStartupSequence();
  });
})();
