export type LangCode = "zh-CN" | "zh-TW" | "en";
export type LangPref = "auto" | LangCode;
export type UiStyle = "md3" | "miuix";
export type ColorMode = "auto" | "dark" | "light";
export type SimScaleMode = "fit" | "fill";
export type EditionMode = "auto" | "full" | "advanced" | "basic";
export type TierId = "unsupported" | "basic" | "advanced" | "full";
export type DisplayStyle = "kmscon" | "console";
export type OrientationMode = "auto" | "portrait" | "landscape";
export type ColumnLayoutMode = "auto" | "compact" | "multi";
export type NerdIconsMode = "auto" | "always" | "never";
export type TabId =
  | "panel-report"
  | "panel-compat"
  | "panel-display"
  | "panel-runtime"
  | "panel-logs";

export interface BootvineConfig {
  keep_finished_ms: number;
  hide_shorter_ms: number;
  keep_final_ms: number;
  wait_dm_ms: number;
  enabled_on_boot: boolean;
  edition_mode: EditionMode | string;
  fps: number;
  preview_speed: number;
  max_live_seconds: number;
  sf_wait_seconds: number;
  enable_kmsg: boolean;
  enable_logcat: boolean;
  enable_vendor_probe: boolean;
  show_root_modules: boolean;
  hide_kernel_suffix: boolean;
  custom_host: string;
  custom_system: string;
  extra_daemons: string[];
  ignored_failures: string[];
  theme: string;
  style: DisplayStyle | string;
  orientation: OrientationMode;
  monet_seed: string;
  columns: number;
  column_layout: ColumnLayoutMode | string;
  pad_top: number;
  pad_bottom: number;
  pad_x: number;
  line_height_percent: number;
  nerd_icons: NerdIconsMode | string;
  bg_opacity: number;
  fade_out_ms: number;
  show_timeline: boolean;
  pin_timeline: boolean;
  max_timeline_runs: number;
  show_failures: boolean;
}

export interface UiPrefs {
  uiStyle: UiStyle;
  lang: LangPref;
  colorMode: ColorMode;
  seedSource: string;
  simScaleMode: SimScaleMode;
  simDemoRes: string;
  miniPreviewCollapsed: boolean;
}

export interface ExecResult {
  errno: number;
  stdout: string;
  stderr: string;
}

export interface CompatCheck {
  id: string;
  category: "system" | "kernel" | "device" | string;
  name?: string;
  short_name?: string;
  supported: boolean;
  required: boolean;
  detail: string;
}

export interface CompatMeta {
  module_version?: string;
  build_channel?: string;
  build_commit?: string;
  build_official_sig?: boolean;
  build_integrity_ok?: boolean;
  build_status?: string;
  detected_lang?: string;
  arch?: string;
  sdk_int?: number;
  sdk_diagnostics?: string;
  android_release?: string;
  host_label?: string;
  rom_label?: string;
  kernel_release?: string;
  selinux_mode?: string;
  root_provider?: string;
  display_resolution?: string;
  display_modes?: string[];
  vendor_probe_id?: string;
  vendor_probe_name?: string;
  printk_devkmsg?: string;
  boottime_count?: number;
  log_file_present?: boolean;
  monet_seed?: string;
}

export interface CompatReport {
  hardware_tier: TierId | string;
  effective_tier: TierId | string;
  meta: CompatMeta;
  checks: CompatCheck[];
  config?: Partial<BootvineConfig>;
}

export interface BootMilestone {
  id: string;
  at_ms: number;
  source: string;
}

export interface BootFailure {
  unit: string;
  label: string;
  stage: "stage1" | "stage2" | string;
  at_ms: number;
  reason: string;
  log_line: string;
}

export interface BootNode {
  unit: string;
  label: string;
  stage: "stage1" | "stage2" | string;
  parent: string;
  is_root_module: boolean;
  failed: boolean;
  started_ms: number;
  finished_ms: number;
  duration_ms: number;
  source: string;
  confidence: "exact" | "inferred" | "shared-window" | "synthetic" | string;
  failure_reason: string | null;
  evidence: string;
}

export interface BootReport {
  schema_version: number;
  boot_id: string;
  capture_mode: "live-tmpfs" | "reconstructed" | string;
  host: string;
  system: string;
  kernel: string;
  total_ms: number;
  stage1_ms: number;
  stage2_ms: number;
  stage1_units: number;
  stage2_units: number;
  milestones: BootMilestone[];
  first_failure: BootFailure | null;
  failure_count: number;
  slow_tasks: BootNode[];
  nodes: BootNode[];
}

export type BuildChannel = "release" | "prerelease" | "ci" | "local";
export type BuildVerdictKind =
  | "release"
  | "prerelease"
  | "ci"
  | "unverified"
  | "ci_unsigned"
  | "local"
  | "browser";

export interface BuildInfoManifest {
  schema: number;
  channel: BuildChannel | string;
  version: string;
  versionCode: number;
  commit: string;
  bins: string[];
  files: Record<string, string>;
  signature: string;
}

export interface BuildNotice {
  visible: boolean;
  kind: BuildVerdictKind;
  meta: string;
}

export interface TuiPalette {
  name: string;
  seedHex?: string;
  bg: string;
  segText: string;
  fg: string;
  soft: string;
  muted: string;
  rule: string;
  primary: string;
  secondary: string;
  accent: string;
  teal: string;
  ok: string;
  warn: string;
  err: string;
}

export type Md3ColorTokens = Record<string, string>;

export interface StartupDiag {
  startedAtIso: string;
  startedAtPerf: number;
  ready: boolean;
  attempts: number;
  lastProbeErrno: number | null;
  lastProbeStderr: string;
  lastProbeStdoutHead: string;
  events: string[];
}

export interface OverlayEntry {
  id: string;
  closeFn: (opts?: { fromOverlayStack?: boolean }) => void;
  triggerEl: HTMLElement | null;
}

export interface ToastState {
  message: string;
  visible: boolean;
  seq: number;
}

export interface UndoSnapshot {
  config: BootvineConfig;
}
