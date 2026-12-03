(() => {
  "use strict";

  const MODULE_DIR = "/data/adb/modules/bootvine";
  const BIN_PATH = `${MODULE_DIR}/bin/bootvine-android`;
  const CONFIG_PATH = `${MODULE_DIR}/config.toml`;
  const LOG_PATH = "/dev/bootvine.log";
  const PREFS_KEY = "bootvine_webui_prefs_v2";

  const THEME_PALETTES = {
    "tokyo-night": {
      name: "Tokyo Night",
      bg: "#000000",
      fg: "#c0caf5",
      soft: "#a9b1d6",
      muted: "#565f89",
      primary: "#7aa2f7",
      secondary: "#bb9af7",
      teal: "#73daca",
      ok: "#9ece6a",
      warn: "#ff9e64",
    },
    "catppuccin-mocha": {
      name: "Catppuccin Mocha",
      bg: "#000000",
      fg: "#cdd6f4",
      soft: "#a6adc8",
      muted: "#6c7086",
      primary: "#89b4fa",
      secondary: "#cba6f7",
      teal: "#94e2d5",
      ok: "#a6e3a1",
      warn: "#fab387",
    },
    "gruvbox-dark": {
      name: "Gruvbox Dark",
      bg: "#000000",
      fg: "#ebdbb2",
      soft: "#d5c4a1",
      muted: "#928374",
      primary: "#83a598",
      secondary: "#d3869b",
      teal: "#8ec07c",
      ok: "#b8bb26",
      warn: "#fe8019",
    },
    nord: {
      name: "Nord",
      bg: "#000000",
      fg: "#eceff4",
      soft: "#d8dee9",
      muted: "#616e88",
      primary: "#81a1c1",
      secondary: "#b48ead",
      teal: "#8fbcbb",
      ok: "#a3be8c",
      warn: "#ebcb8b",
    },
    "oled-mono": {
      name: "OLED Mono",
      bg: "#000000",
      fg: "#f4f4f6",
      soft: "#b8b8c2",
      muted: "#686873",
      primary: "#e4e4ea",
      secondary: "#b4b4c0",
      teal: "#9e9eaa",
      ok: "#e8e8ee",
      warn: "#ffffff",
    },
    "phosphor-green": {
      name: "Phosphor CRT",
      bg: "#000000",
      fg: "#7cff9b",
      soft: "#52d672",
      muted: "#287a3e",
      primary: "#4ef57a",
      secondary: "#36c95e",
      teal: "#64e889",
      ok: "#7cff9b",
      warn: "#d2ff6e",
    },
    "amber-crt": {
      name: "Amber CRT",
      bg: "#000000",
      fg: "#ffc864",
      soft: "#e0a242",
      muted: "#8c5e1c",
      primary: "#ffb642",
      secondary: "#e89125",
      teal: "#f5a638",
      ok: "#ffc864",
      warn: "#ffe49e",
    },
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
    if (currentReport) {
      renderCompatReport(currentReport);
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
        module_version: "v0.2.4",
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

    document.getElementById("headerDeviceSub").textContent = `${meta.host_label || "Android"} · ${effName}`;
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
    const palette = THEME_PALETTES[themeKey] || THEME_PALETTES["tokyo-night"];
    const mock = document.getElementById("tuiMock");
    mock.style.setProperty("--tui-bg", palette.bg);
    mock.style.setProperty("--tui-fg", palette.fg);
    mock.style.setProperty("--tui-soft", palette.soft);
    mock.style.setProperty("--tui-muted", palette.muted);
    mock.style.setProperty("--tui-primary", palette.primary);
    mock.style.setProperty("--tui-secondary", palette.secondary);
    mock.style.setProperty("--tui-teal", palette.teal);
    mock.style.setProperty("--tui-ok", palette.ok);
    mock.style.setProperty("--tui-warn", palette.warn);
    document.getElementById("previewThemeName").textContent = palette.name;

    document.querySelectorAll(".md-filter-chip").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.theme === themeKey);
    });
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

  async function loadProbeAndConfig(preserveUnsaved) {
    if (!isNativeBridge) {
      document.getElementById("demoBanner").classList.remove("hidden");
      const mock = buildDemoMockReport(stateConfig);
      if (!preserveUnsaved) populateControlsFromConfig(mock.config);
      renderCompatReport(mock);
      document.getElementById("bootLogBox").textContent =
        "[bootvine 4.532s] live mode starting (edition_mode=auto, fps=60)\n" +
        "[bootvine 6.184s] SurfaceFlinger ready; entering render loop\n" +
        "[bootvine 6.312s] SurfaceHost connected (68x52, compact_cols=true)\n" +
        "[bootvine 17.948s] detected sys.boot_completed=1\n" +
        "[bootvine 19.952s] live mode finished cleanly";
      return;
    }

    const res = await execRoot(`chmod 0755 "${BIN_PATH}" 2>/dev/null; "${BIN_PATH}" --mode probe-json --module-dir "${MODULE_DIR}"`);
    const parsed = res.errno === 0 ? parseJsonFromStdout(res.stdout) : null;
    if (parsed) {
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
    } else {
      const detail = (res.stderr || res.stdout || `errno=${res.errno}`).trim().slice(0, 120);
      showToast(t("toast_save_err", { err: detail || "probe failed" }));
    }
    await loadBootLog();
  }

  async function loadBootLog() {
    if (!isNativeBridge) return;
    const res = await execRoot(`if [ -f "${LOG_PATH}" ]; then tail -n 120 "${LOG_PATH}"; fi`);
    const text = (res.stdout || "").trim();
    document.getElementById("bootLogBox").textContent = text || t("log_empty");
  }

  async function saveConfig() {
    const tomlText = serializeConfigToToml(stateConfig);
    if (!isNativeBridge) {
      renderCompatReport(buildDemoMockReport(stateConfig));
      markDirty(false);
      showToast(t("toast_saved"));
      return;
    }

    const b64 = utf8ToBase64(tomlText);
    const cmd =
      `printf '%s' '${b64}' | /system/bin/base64 -d > "${CONFIG_PATH}.tmp" && ` +
      `mv -f "${CONFIG_PATH}.tmp" "${CONFIG_PATH}" && ` +
      `chmod 0644 "${CONFIG_PATH}" && ` +
      `"${BIN_PATH}" --mode probe-json --module-dir "${MODULE_DIR}" > "${MODULE_DIR}/compat-report.json" && ` +
      `cat "${MODULE_DIR}/compat-report.json"`;

    const res = await execRoot(cmd);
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
      showToast(t("toast_demo_preview"));
      return;
    }
    showToast(t("toast_preview"));
    await execRoot(`nohup "${BIN_PATH}" --mode preview --module-dir "${MODULE_DIR}" </dev/null >>"${LOG_PATH}" 2>&1 &`);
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

  function bindUi() {
    window.addEventListener("scroll", () => {
      document.getElementById("topAppBar").classList.toggle("scrolled", window.scrollY > 6);
    }, { passive: true });

    const btnSheet = document.getElementById("btnToggleAppearance");
    const sheet = document.getElementById("appearanceSheet");
    btnSheet.addEventListener("click", () => {
      const open = sheet.classList.toggle("hidden") === false;
      btnSheet.setAttribute("aria-expanded", String(open));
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
      });
    });

    const picker = document.getElementById("customSeedPicker");
    picker.addEventListener("input", () => {
      uiPrefs.seedSource = picker.value;
      saveUiPrefs();
      applyMd3DynamicTheme();
    });

    if (window.matchMedia) {
      window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
        if (uiPrefs.colorMode === "auto") applyMd3DynamicTheme();
      });
    }

    document.querySelectorAll(".md-nav-item").forEach((btn) => {
      btn.addEventListener("click", () => {
        const targetId = btn.dataset.target;
        document.querySelectorAll(".md-nav-item").forEach((b) => b.classList.toggle("active", b === btn));
        document.querySelectorAll(".tab-view").forEach((p) => p.classList.toggle("active", p.id === targetId));
        window.scrollTo({ top: 0, behavior: "instant" });
      });
    });

    document.querySelectorAll(".md-filter-chip").forEach((btn) => {
      btn.addEventListener("click", () => {
        stateConfig.theme = btn.dataset.theme;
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
    document.getElementById("btnRescanCompat").addEventListener("click", async () => {
      showToast(t("toast_rescan"));
      await loadProbeAndConfig(isDirty);
    });
    document.getElementById("btnCopyReport").addEventListener("click", copyFeedbackReport);
    document.getElementById("btnRefreshLog").addEventListener("click", async () => {
      await loadBootLog();
      showToast(t("toast_log_refreshed"));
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

  document.addEventListener("DOMContentLoaded", async () => {
    isNativeBridge = detectNativeBridge();
    setupEdgeToEdgeInsets();

    bindUi();
    applyStaticTranslations();
    populateControlsFromConfig(DEFAULT_CONFIG);
    markDirty(false);
    applyMd3DynamicTheme();

    hostMonetTokens = await tryInjectKernelSuMonetCss();
    if (!hostMonetTokens) {
      await probeAndroidWallpaperSeed();
    }
    applyMd3DynamicTheme();
    await loadProbeAndConfig(false);
  });
})();
