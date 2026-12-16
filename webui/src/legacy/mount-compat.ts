import {
  clampFloat,
  clampInt,
  cloneConfig,
  copyTextToClipboard,
  countChangedConfigFields,
  createMenuCheckSvg,
  detectNativeBridge,
  escapeTomlString,
  execRoot,
  execRootWithTimeout,
  extractColorsTomlSections,
  formatPreviewSpeed,
  normalizeHexColor,
  normalizeOrientation,
  parseCommaList,
  parseJsonFromStdout,
  serializeConfigToToml,
  shQuote,
  sleepMs,
  utf8ToBase64,
} from "../core/bridge";
import { createBuildVerifyController } from "../core/build-verify";
import {
  BIN_PATH,
  CONFIG_PATH,
  DEFAULT_CONFIG,
  ENABLE_BROWSER_DEMO,
  GITHUB_ISSUES_URL,
  GITHUB_REPO_URL,
  LOG_PATH,
  MODULE_DIR,
  MODULE_VERSION,
  PREFS_KEY,
  STARTUP_TIMEOUT_MS,
} from "../core/constants";
import {
  buildDemoBootReport,
  buildDemoMockReport,
  DEMO_BOOT_LOG_TEXT,
  DEMO_DEVICE_MODES,
  DEMO_DISPLAY_PRESETS,
} from "../core/demo-data";
import { activeLang, BOOTVINE_I18N, mapTagToLang, t } from "../core/i18n";
import {
  applyMd3TokensToRoot,
  generateMd3SchemeFromSeed,
  generateMonetTuiPalette as coreGenerateMonetTuiPalette,
  isDarkResolved,
  probeAndroidWallpaperSeed as coreProbeAndroidWallpaperSeed,
  resolveCanvasMonetSeedHex as coreResolveCanvasMonetSeedHex,
  resolveTuiPalette as coreResolveTuiPalette,
  syncMonetCanvasSwatch as coreSyncMonetCanvasSwatch,
  THEME_PALETTES,
  tryInjectKernelSuMonetCss,
} from "../core/theme";
import type {
  BootReport,
  BootvineConfig,
  BuildNotice,
  CompatReport,
  Md3ColorTokens,
  StartupDiag,
  TuiPalette,
  UiPrefs,
  UndoSnapshot,
} from "../core/types";
import * as appStore from "../state/appStore";
import * as configStore from "../state/configStore";

export interface CompatUiNamespace extends Record<string, unknown> {
  constants?: Record<string, unknown>;
  stores?: {
    app: typeof appStore;
    config: typeof configStore;
  };
  state?: Record<string, unknown>;
  bridge?: Record<string, unknown>;
  buildVerify?: ReturnType<typeof createBuildVerifyController>;
  theme?: Record<string, unknown>;
  demo?: Record<string, unknown>;
  sim?: {
    sync?: (force?: boolean) => void;
    syncStickyColumns?: (force?: boolean) => void;
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

export function mountCompatBridge(): CompatUiNamespace {
  const g = globalThis as unknown as {
    window?: Record<string, unknown>;
    BOOTVINE_I18N?: unknown;
    BootvineUI?: CompatUiNamespace;
  };
  const win = g.window || (g as Record<string, unknown>);
  win.BOOTVINE_I18N = BOOTVINE_I18N;
  g.BOOTVINE_I18N = BOOTVINE_I18N;

  const UI: CompatUiNamespace = (win.BootvineUI as CompatUiNamespace) || {};
  win.BootvineUI = UI;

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
    MODULE_VERSION,
    DEFAULT_CONFIG,
  };

  UI.stores = {
    app: appStore,
    config: configStore,
  };

  const stateProxy: Record<string, unknown> = {};
  Object.defineProperties(stateProxy, {
    isNativeBridge: {
      enumerable: true,
      get: () => appStore.isNativeBridgeSignal.peek(),
      set: (v: boolean) => {
        appStore.isNativeBridgeSignal.value = Boolean(v);
      },
    },
    currentReport: {
      enumerable: true,
      get: () => appStore.compatReportSignal.peek(),
      set: (v: CompatReport | null) => {
        appStore.setCompatReport(v);
      },
    },
    currentBootReport: {
      enumerable: true,
      get: () => appStore.bootReportSignal.peek(),
      set: (v: BootReport | null) => {
        appStore.setBootReport(v);
      },
    },
    config: {
      enumerable: true,
      get: () => configStore.draftConfigSignal.peek(),
      set: (v: Partial<BootvineConfig>) => {
        configStore.draftConfigSignal.value = cloneConfig(v);
      },
    },
    savedConfig: {
      enumerable: true,
      get: () => configStore.savedConfigSignal.peek(),
      set: (v: Partial<BootvineConfig>) => {
        configStore.savedConfigSignal.value = cloneConfig(v);
      },
    },
    savedSeedSource: {
      enumerable: true,
      get: () => appStore.savedSeedSourceSignal.peek(),
      set: (v: string) => {
        appStore.savedSeedSourceSignal.value = String(v ?? "monet");
      },
    },
    preservedColorsToml: {
      enumerable: true,
      get: () => configStore.preservedColorsTomlSignal.peek(),
      set: (v: string) => {
        configStore.preservedColorsTomlSignal.value = String(v ?? "");
      },
    },
    preservedColorsLoaded: {
      enumerable: true,
      get: () => configStore.preservedColorsLoadedSignal.peek(),
      set: (v: boolean) => {
        configStore.preservedColorsLoadedSignal.value = Boolean(v);
      },
    },
    undoStack: {
      enumerable: true,
      get: () => configStore.undoStackSignal.peek(),
      set: (v: UndoSnapshot[]) => {
        configStore.undoStackSignal.value = Array.isArray(v) ? v : [];
      },
    },
    isDirty: {
      enumerable: true,
      get: () => configStore.isDirtyComputed.value,
      set: () => {
        configStore.draftConfigSignal.value = cloneConfig(configStore.draftConfigSignal.peek());
      },
    },
    buildNotice: {
      enumerable: true,
      get: () => appStore.buildVerdictSignal.peek(),
      set: (v: BuildNotice | null) => {
        appStore.buildVerdictSignal.value = v;
      },
    },
    buildNoticeDismissed: {
      enumerable: true,
      get: () => appStore.buildNoticeDismissedSignal.peek(),
      set: (v: boolean) => {
        appStore.buildNoticeDismissedSignal.value = Boolean(v);
      },
    },
    hostMonetTokens: {
      enumerable: true,
      get: () => appStore.hostMonetTokensSignal.peek(),
      set: (v: Md3ColorTokens | null) => {
        appStore.hostMonetTokensSignal.value = v;
      },
    },
    wallpaperSeedHex: {
      enumerable: true,
      get: () => appStore.wallpaperSeedHexSignal.peek(),
      set: (v: string) => {
        appStore.wallpaperSeedHexSignal.value = String(v ?? "#4f63ac");
      },
    },
    uiPrefs: {
      enumerable: true,
      get: () => appStore.uiPrefsSignal.peek(),
      set: (v: UiPrefs) => {
        appStore.uiPrefsSignal.value = { ...v };
      },
    },
    startupDiag: {
      enumerable: true,
      get: () => appStore.startupDiagSignal.peek(),
      set: (v: StartupDiag) => {
        appStore.startupDiagSignal.value = v;
      },
    },
  });
  UI.state = stateProxy;

  function saveUiPrefs(): void {
    const cur = appStore.uiPrefsSignal.peek();
    appStore.updateUiPrefs({ ...cur });
    appStore.persistUiPrefs(appStore.uiPrefsSignal.peek());
  }

  UI.bridge = {
    saveUiPrefs,
    recordDiagEvent: appStore.recordDiagEvent,
    mapTagToLang,
    activeLang,
    t,
    detectNativeBridge,
    execRoot,
    execRootWithTimeout,
    sleepMs,
    parseJsonFromStdout,
    showToast: appStore.showToast,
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

  UI.buildVerify = createBuildVerifyController({
    getIsNativeBridge: () => appStore.isNativeBridgeSignal.peek(),
    getBuildNotice: () => appStore.buildVerdictSignal.peek(),
    setBuildNotice: (notice) => {
      appStore.buildVerdictSignal.value = notice;
    },
    getDismissed: () => appStore.buildNoticeDismissedSignal.peek(),
    setDismissed: (dismissed) => {
      appStore.buildNoticeDismissedSignal.value = dismissed;
    },
    recordDiagEvent: appStore.recordDiagEvent,
    onSyncStickyColumns: () => {
      if (UI.sim && typeof UI.sim.syncStickyColumns === "function") {
        UI.sim.syncStickyColumns(false);
      }
    },
  });

  const getSeedCtx = () => ({
    configMonetSeed: configStore.draftConfigSignal.peek().monet_seed,
    reportMonetSeed: appStore.compatReportSignal.peek()?.meta?.monet_seed,
    isNativeBridge: appStore.isNativeBridgeSignal.peek(),
    hostMonetTokens: appStore.hostMonetTokensSignal.peek(),
    wallpaperSeedHex: appStore.wallpaperSeedHexSignal.peek(),
  });

  const resolveCanvasMonetSeedHex = () => coreResolveCanvasMonetSeedHex(getSeedCtx());
  const syncMonetCanvasSwatch = (monetPalette?: TuiPalette | null) =>
    coreSyncMonetCanvasSwatch(monetPalette, getSeedCtx());

  function applyMd3DynamicTheme(): void {
    const prefs = appStore.uiPrefsSignal.peek();
    const dark = isDarkResolved(prefs.colorMode);

    let tokens: Md3ColorTokens;
    const hostTokens = appStore.hostMonetTokensSignal.peek();
    if (prefs.seedSource === "monet" && prefs.colorMode === "auto" && hostTokens) {
      tokens = hostTokens;
    } else {
      const seed =
        prefs.seedSource === "monet" ? appStore.wallpaperSeedHexSignal.peek() : prefs.seedSource;
      tokens = generateMd3SchemeFromSeed(seed, dark);
    }

    applyMd3TokensToRoot(tokens, dark);

    if (typeof document !== "undefined") {
      document.querySelectorAll<HTMLElement>("#colorModeSeg .seg-btn").forEach((b) => {
        b.classList.toggle("active", b.dataset.mode === prefs.colorMode);
      });
      document.querySelectorAll<HTMLElement>("#appearanceSheet .seed-dot").forEach((d) => {
        d.classList.toggle("active", d.dataset.seed === prefs.seedSource);
      });
    }

    if (UI.sim && typeof UI.sim.sync === "function") {
      UI.sim.sync();
    }
  }

  async function probeAndroidWallpaperSeed(): Promise<void> {
    const nextSeed = await coreProbeAndroidWallpaperSeed(
      appStore.isNativeBridgeSignal.peek(),
      appStore.wallpaperSeedHexSignal.peek()
    );
    if (!nextSeed) return;
    appStore.wallpaperSeedHexSignal.value = nextSeed;
    if (
      !appStore.hostMonetTokensSignal.peek() &&
      appStore.uiPrefsSignal.peek().seedSource === "monet"
    ) {
      applyMd3DynamicTheme();
    } else {
      syncMonetCanvasSwatch();
      if (UI.sim && typeof UI.sim.sync === "function") {
        UI.sim.sync();
      }
    }
  }

  UI.theme = {
    THEME_PALETTES,
    normalizeHexColor,
    resolveCanvasMonetSeedHex,
    generateMonetTuiPalette: coreGenerateMonetTuiPalette,
    resolveTuiPalette: (themeKey: string) => coreResolveTuiPalette(themeKey, getSeedCtx()),
    syncMonetCanvasSwatch,
    tryInjectKernelSuMonetCss,
    probeAndroidWallpaperSeed,
    applyMd3DynamicTheme,
  };

  if (__ENABLE_BROWSER_DEMO__) {
    UI.demo = {
      DEMO_DEVICE_MODES,
      DEMO_DISPLAY_PRESETS,
      DEMO_BOOT_LOG_TEXT,
      buildDemoMockReport: (cfg: BootvineConfig) =>
        buildDemoMockReport(cfg, appStore.uiPrefsSignal.peek().simDemoRes || "1080x2376"),
      buildDemoBootReport,
    };
  }

  return UI;
}
