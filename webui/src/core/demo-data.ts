import { MODULE_VERSION } from "./constants";
import type { BootNode, BootReport, BootvineConfig, CompatReport } from "./types";

export const DEMO_DEVICE_MODES = ["1080x2376", "1440x3168", "2560x1600"] as const;

export const DEMO_DISPLAY_PRESETS: Record<string, string> = {
  "1080x2376": "1080x2376 (1440x3168)",
  "1440x3168": "1440x3168",
  "2560x1600": "2560x1600",
};

export const DEMO_BOOT_LOG_TEXT =
  "[bootvine 4.532s] live mode starting (edition_mode=auto, fps=60)\n" +
  "[bootvine 6.184s] SurfaceFlinger ready; entering render loop\n" +
  "[bootvine 6.312s] SurfaceHost connected (68x52, compact_cols=true)\n" +
  "[bootvine 17.948s] detected sys.boot_completed=1\n" +
  "[bootvine 19.952s] live mode finished cleanly";

export function buildDemoMockReport(
  cfg: BootvineConfig,
  chosenRes = "1080x2376"
): CompatReport {
  const kmsgActive = cfg.edition_mode !== "basic" && cfg.enable_kmsg;
  const logcatActive = cfg.edition_mode !== "basic" && cfg.enable_logcat;
  const probeActive =
    cfg.edition_mode !== "basic" &&
    cfg.edition_mode !== "advanced" &&
    cfg.enable_vendor_probe;

  let effectiveTier = "basic";
  if (kmsgActive && logcatActive && probeActive) effectiveTier = "full";
  else if (kmsgActive || logcatActive) effectiveTier = "advanced";

  const displayRes = DEMO_DISPLAY_PRESETS[chosenRes] || DEMO_DISPLAY_PRESETS["1080x2376"];

  return {
    hardware_tier: "full",
    effective_tier: effectiveTier,
    meta: {
      module_version: MODULE_VERSION,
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
      display_resolution: displayRes,
      display_modes: [...DEMO_DEVICE_MODES],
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
      {
        id: "surface_host_deps",
        category: "system",
        supported: true,
        required: true,
        detail: "app_process=OK services=OK SF=OK",
      },
      {
        id: "root_early_exec",
        category: "system",
        supported: true,
        required: true,
        detail: "KernelSU (Enforcing)",
      },
      { id: "dev_kmsg_read", category: "kernel", supported: true, required: false, detail: "" },
      {
        id: "printk_monotonic_ts",
        category: "kernel",
        supported: true,
        required: false,
        detail: "",
      },
      { id: "ksu_kernel_hooks", category: "kernel", supported: true, required: false, detail: "" },
      { id: "tmpfs_log_ramdisk", category: "kernel", supported: true, required: false, detail: "" },
      {
        id: "vendor_boot_probe",
        category: "device",
        supported: true,
        required: false,
        detail: "",
      },
      {
        id: "aosp_boot_progress",
        category: "device",
        supported: true,
        required: false,
        detail: "",
      },
      {
        id: "framework_logcat_timing",
        category: "device",
        supported: true,
        required: false,
        detail: "",
      },
      {
        id: "boottime_properties",
        category: "device",
        supported: true,
        required: false,
        detail: "",
      },
      { id: "nerd_font_asset", category: "device", supported: true, required: false, detail: "" },
    ],
    config: {
      ...cfg,
      extra_daemons: [...cfg.extra_daemons],
      ignored_failures: [...cfg.ignored_failures],
    },
  };
}

export function buildDemoBootReport(cfg: BootvineConfig): BootReport {
  const baseNodes: BootNode[] = [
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

  const ignoredSet = new Set<string>();
  for (const item of Array.isArray(cfg.ignored_failures) ? cfg.ignored_failures : []) {
    const raw = String(item ?? "").trim();
    if (raw) ignoredSet.add(raw);
    const clean = raw.replace(/^(?:s2-)?fail-/, "").replace(/\.service$/, "").trim();
    if (clean) ignoredSet.add(clean);
  }
  const nodes = baseNodes.filter((n) => {
    if (!cfg.show_root_modules && n.is_root_module) return false;
    if (n.failed && (ignoredSet.has(n.label) || ignoredSet.has(n.unit))) return false;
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
          reason: failedNode.failure_reason || "",
          log_line: failedNode.evidence,
        }
      : null,
    failure_count: failedNode ? 1 : 0,
    slow_tasks,
    nodes,
  };
}
