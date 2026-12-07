(() => {
  "use strict";

  const UI = (window.BootvineUI = window.BootvineUI || {});
  const { state } = UI;
  const { t, detectNativeBridge, execRootWithTimeout } = UI.bridge;

  const THEME_PALETTES = {
    "tokyo-night": {
      name: "Tokyo Night",
      bg: "#000000",
      segText: "#1a1b26",
      fg: "#c0caf5",
      soft: "#a9b1d6",
      muted: "#565f89",
      rule: "#414868",
      primary: "#7aa2f7",
      secondary: "#bb9af7",
      accent: "#7dcfff",
      teal: "#73daca",
      ok: "#9ece6a",
      warn: "#ff9e64",
      err: "#f7768e",
    },
    "catppuccin-mocha": {
      name: "Catppuccin Mocha",
      bg: "#000000",
      segText: "#1e1e2e",
      fg: "#cdd6f4",
      soft: "#a6adc8",
      muted: "#6c7086",
      rule: "#45475a",
      primary: "#89b4fa",
      secondary: "#cba6f7",
      accent: "#89dceb",
      teal: "#94e2d5",
      ok: "#a6e3a1",
      warn: "#fab387",
      err: "#f38ba8",
    },
    "gruvbox-dark": {
      name: "Gruvbox Dark",
      bg: "#000000",
      segText: "#1d2021",
      fg: "#ebdbb2",
      soft: "#d5c4a1",
      muted: "#928374",
      rule: "#504945",
      primary: "#83a598",
      secondary: "#d3869b",
      accent: "#fabd2f",
      teal: "#8ec07c",
      ok: "#b8bb26",
      warn: "#fe8019",
      err: "#fb4934",
    },
    nord: {
      name: "Nord",
      bg: "#000000",
      segText: "#2e3440",
      fg: "#eceff4",
      soft: "#d8dee9",
      muted: "#616e88",
      rule: "#434c5e",
      primary: "#81a1c1",
      secondary: "#b48ead",
      accent: "#88c0d0",
      teal: "#8fbcbb",
      ok: "#a3be8c",
      warn: "#ebcb8b",
      err: "#bf616a",
    },
    "oled-mono": {
      name: "OLED Mono",
      bg: "#000000",
      segText: "#000000",
      fg: "#f4f4f6",
      soft: "#b8b8c2",
      muted: "#686873",
      rule: "#303038",
      primary: "#e4e4ea",
      secondary: "#b4b4c0",
      accent: "#d4d4dc",
      teal: "#9e9eaa",
      ok: "#e8e8ee",
      warn: "#ffffff",
      err: "#ff5c70",
    },
    "phosphor-green": {
      name: "Phosphor CRT",
      bg: "#000000",
      segText: "#041207",
      fg: "#7cff9b",
      soft: "#52d672",
      muted: "#287a3e",
      rule: "#164a24",
      primary: "#4ef57a",
      secondary: "#36c95e",
      accent: "#9dffb3",
      teal: "#64e889",
      ok: "#7cff9b",
      warn: "#d2ff6e",
      err: "#ff6666",
    },
    "amber-crt": {
      name: "Amber CRT",
      bg: "#000000",
      segText: "#160c02",
      fg: "#ffc864",
      soft: "#e0a242",
      muted: "#8c5e1c",
      rule: "#4d320c",
      primary: "#ffb642",
      secondary: "#e89125",
      accent: "#ffdc8a",
      teal: "#f5a638",
      ok: "#ffc864",
      warn: "#ffe49e",
      err: "#ff5c40",
    },
  };

  function hexToHsl(hex) {
    const normalized = normalizeHexColor(hex) || "#4f63ac";
    const full = normalized.slice(1);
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
    const fromCfg = normalizeHexColor(state.config?.monet_seed);
    if (fromCfg) return fromCfg;
    if (
      state.config?.theme !== "monet" &&
      state.uiPrefs.seedSource &&
      state.uiPrefs.seedSource !== "monet"
    ) {
      const explicit = normalizeHexColor(state.uiPrefs.seedSource);
      if (explicit) return explicit;
    }
    const fromReport = normalizeHexColor(state.currentReport?.meta?.monet_seed);
    if (fromReport) return fromReport;
    if (state.isNativeBridge) {
      const fromHost = cssColorToHex(state.hostMonetTokens?.["--md-sys-color-primary"]);
      if (fromHost) return fromHost;
      const fromWall = normalizeHexColor(state.wallpaperSeedHex);
      if (fromWall) return fromWall;
    }
    return normalizeHexColor(state.wallpaperSeedHex) || "#4f63ac";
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
    const accHue = (h - 28 + 360) % 360;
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
      accent: hslToHex(accHue, pSat, 78),
      teal: hslToHex(tealHue, Math.max(38, Math.min(68, pSat * 0.78)), 73),
      ok: hslToHex(okHue, okSat, 72),
      warn: hslToHex(warnHue, warnSat, 74),
      err: hslToHex(errHue, errSat, 73),
    };
  }

  function resolveTuiPalette(themeKey) {
    const monetPalette = generateMonetTuiPalette(resolveCanvasMonetSeedHex());
    const isMonet = themeKey === "monet" || themeKey === "monet-auto";
    const resolvedKey = isMonet ? "monet" : THEME_PALETTES[themeKey] ? themeKey : "tokyo-night";
    const palette = isMonet ? monetPalette : THEME_PALETTES[resolvedKey];
    return { resolvedKey, palette, monetPalette };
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
    if (state.uiPrefs.colorMode === "dark") return true;
    if (state.uiPrefs.colorMode === "light") return false;
    return !window.matchMedia || window.matchMedia("(prefers-color-scheme: dark)").matches;
  }

  const MANAGED_MD3_TOKENS = [
    "--md-sys-color-background",
    "--md-sys-color-on-background",
    "--md-sys-color-surface",
    "--md-sys-color-surface-container-lowest",
    "--md-sys-color-surface-container-low",
    "--md-sys-color-surface-container",
    "--md-sys-color-surface-container-high",
    "--md-sys-color-surface-container-highest",
    "--md-sys-color-on-surface",
    "--md-sys-color-on-surface-variant",
    "--md-sys-color-outline",
    "--md-sys-color-outline-variant",
    "--md-sys-color-primary",
    "--md-sys-color-on-primary",
    "--md-sys-color-primary-container",
    "--md-sys-color-on-primary-container",
    "--md-sys-color-secondary",
    "--md-sys-color-on-secondary",
    "--md-sys-color-secondary-container",
    "--md-sys-color-on-secondary-container",
    "--md-sys-color-tertiary",
    "--md-sys-color-on-tertiary",
    "--md-sys-color-tertiary-container",
    "--md-sys-color-on-tertiary-container",
    "--md-sys-color-error",
    "--md-sys-color-on-error",
    "--md-sys-color-error-container",
    "--md-sys-color-on-error-container",
  ];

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
        "--md-sys-color-error": "#ffb4ab",
        "--md-sys-color-on-error": "#690005",
        "--md-sys-color-error-container": "#93000a",
        "--md-sys-color-on-error-container": "#ffdad6",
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
      "--md-sys-color-error": "#ba1a1a",
      "--md-sys-color-on-error": "#ffffff",
      "--md-sys-color-error-container": "#ffdad6",
      "--md-sys-color-on-error-container": "#410002",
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
            "--md-sys-color-error": cs.getPropertyValue("--error").trim(),
            "--md-sys-color-on-error": cs.getPropertyValue("--onError").trim(),
            "--md-sys-color-error-container": cs.getPropertyValue("--errorContainer").trim(),
            "--md-sys-color-on-error-container": cs.getPropertyValue("--onErrorContainer").trim(),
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
    if (!state.isNativeBridge) return;
    const res = await execRootWithTimeout(
      "/system/bin/settings get secure theme_customization_overlay_packages 2>/dev/null",
      1500
    );
    if (res.errno !== 0 || !res.stdout) return;
    const match =
      res.stdout.match(/"android\.theme\.customization\.system_palette"\s*:\s*"#?([0-9a-fA-F]{6,8})"/) ||
      res.stdout.match(/"android\.theme\.customization\.accent_color"\s*:\s*"#?([0-9a-fA-F]{6,8})"/);
    if (match && match[1]) {
      const nextSeed = normalizeHexColor(match[1]);
      if (nextSeed && nextSeed !== state.wallpaperSeedHex) {
        state.wallpaperSeedHex = nextSeed;
        if (!state.hostMonetTokens && state.uiPrefs.seedSource === "monet") {
          applyMd3DynamicTheme();
        } else {
          syncMonetCanvasSwatch();
          if (UI.sim) UI.sim.sync();
        }
      }
    }
  }

  function applyMd3DynamicTheme() {
    const dark = isDarkResolved();
    document.documentElement.setAttribute("data-scheme", dark ? "dark" : "light");

    let tokens = null;
    if (
      state.uiPrefs.seedSource === "monet" &&
      state.uiPrefs.colorMode === "auto" &&
      state.hostMonetTokens
    ) {
      tokens = state.hostMonetTokens;
    } else {
      const seed = state.uiPrefs.seedSource === "monet" ? state.wallpaperSeedHex : state.uiPrefs.seedSource;
      tokens = generateMd3SchemeFromSeed(seed, dark);
    }

    const rootStyle = document.documentElement.style;
    for (const prop of MANAGED_MD3_TOKENS) {
      const val = tokens[prop];
      if (val) {
        rootStyle.setProperty(prop, val);
      } else {
        rootStyle.removeProperty(prop);
      }
    }

    document.querySelectorAll("#colorModeSeg .seg-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.mode === state.uiPrefs.colorMode);
    });
    document.querySelectorAll(".seed-dot").forEach((d) => {
      d.classList.toggle("active", d.dataset.seed === state.uiPrefs.seedSource);
    });

    if (UI.sim) {
      UI.sim.sync();
    }
  }

  UI.theme = {
    THEME_PALETTES,
    normalizeHexColor,
    resolveCanvasMonetSeedHex,
    generateMonetTuiPalette,
    resolveTuiPalette,
    syncMonetCanvasSwatch,
    tryInjectKernelSuMonetCss,
    probeAndroidWallpaperSeed,
    applyMd3DynamicTheme,
  };
})();
