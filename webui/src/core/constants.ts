import type { BootvineConfig, UiPrefs } from "./types";

export const MODULE_DIR = "/data/adb/modules/bootvine";
export const BIN_PATH = `${MODULE_DIR}/bin/bootvine-android`;
export const CONFIG_PATH = `${MODULE_DIR}/config.toml`;
export const LOG_PATH = "/dev/bootvine.log";
export const PREFS_KEY = "bootvine_webui_prefs_v2";
export const GITHUB_REPO_URL = "https://github.com/HoneyWhiteCloud/Bootvine-for-Android";
export const GITHUB_ISSUES_URL = `${GITHUB_REPO_URL}/issues`;
export const STARTUP_TIMEOUT_MS = 5000;

export const ENABLE_BROWSER_DEMO: boolean = __ENABLE_BROWSER_DEMO__;
export const MODULE_VERSION: string = __BOOTVINE_MODULE_VERSION__;

export const CORE_REQUIRED_MANIFEST_FILES = [
  "action.sh",
  "bin/bootvine-surface.jar",
  "fonts/bootvine-mono.ttf",
  "module.prop",
  "post-fs-data.sh",
  "webroot/app.js",
  "webroot/index.html",
] as const;

export const DEFAULT_CONFIG: Readonly<BootvineConfig> = {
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

export const DEFAULT_UI_PREFS: Readonly<UiPrefs> = {
  uiStyle: "md3",
  lang: "auto",
  colorMode: "auto",
  seedSource: "monet",
  simScaleMode: "fit",
  simDemoRes: "1080x2376",
  miniPreviewCollapsed: false,
};

export const DISPLAY_SECTION_FIELDS: readonly (keyof BootvineConfig)[] = [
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

export const RUNTIME_SECTION_FIELDS: readonly (keyof BootvineConfig)[] = [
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
  "wait_dm_ms",
  "sf_wait_seconds",
  "max_live_seconds",
  "extra_daemons",
  "ignored_failures",
];
