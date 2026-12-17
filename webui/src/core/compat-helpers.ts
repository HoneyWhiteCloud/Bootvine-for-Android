import { computed } from "@preact/signals";
import {
  buildVerdictSignal,
  compatReportSignal,
  hostMonetTokensSignal,
  isNativeBridgeSignal,
  showToast,
  uiPrefsSignal,
  wallpaperSeedHexSignal,
} from "../state/appStore";
import { buildVerifyController } from "../state/buildVerify";
import { draftConfigSignal, isDirtyComputed, savedConfigSignal } from "../state/configStore";
import { copyTextToClipboard, normalizeHexColor } from "./bridge";
import { t } from "./i18n";
import { applyMd3DynamicTheme } from "./overlay-history";
import type { BootvineConfig, CompatCheck, CompatMeta, CompatReport, TierId } from "./types";

export function formatNeuroVersionBadge(version: string): string {
  const trimmed = String(version || "").trim();
  if (!trimmed || /\[[ACMDES]\]/.test(trimmed)) {
    return trimmed;
  }
  if (/^v?\d+\.\d+\.\d+$/.test(trimmed)) {
    return `${trimmed} [E]`;
  }
  if (/-(?:rc|beta)(?:\.\d+)?$/i.test(trimmed)) {
    return `${trimmed} [D]`;
  }
  if (/(?:-alpha\.0\.\d{8}|^canary)$/i.test(trimmed)) {
    return `${trimmed} [C]`;
  }
  if (/(?:-alpha\.\d{8}|^nightly)$/i.test(trimmed)) {
    return `${trimmed} [M]`;
  }
  if (/-alpha(?:\.\d+)?$/i.test(trimmed)) {
    return `${trimmed} [A]`;
  }
  return trimmed;
}

export function tierLabel(tierId: string): string {
  if (tierId === "full") return t("tier_full");
  if (tierId === "advanced") return t("tier_advanced");
  if (tierId === "basic") return t("tier_basic");
  return t("tier_unsupported");
}

export function subtitleTierLabel(tierId: string): string {
  if (tierId === "full") return t("sub_tier_full");
  if (tierId === "advanced") return t("sub_tier_advanced");
  if (tierId === "basic") return t("sub_tier_basic");
  return t("sub_tier_unsupported");
}

export function localizeCheckItem(
  item: CompatCheck,
  meta: CompatMeta = {}
): { name: string; detail: string } {
  const id = item.id;
  const ok = Boolean(item.supported);
  switch (id) {
    case "arch_arm64":
      return {
        name: t("chk_arch_arm64"),
        detail: t("chk_arch_arm64_d", { arch: meta.arch || "aarch64" }),
      };
    case "sdk_supported": {
      const description = meta.sdk_int
        ? t(meta.sdk_int >= 31 ? "chk_sdk_blast" : "chk_sdk_legacy", {
            rel: meta.android_release || "?",
            sdk: meta.sdk_int,
          })
        : t("chk_sdk_unknown");
      return {
        name: t("chk_sdk_supported"),
        detail: [description, meta.sdk_diagnostics].filter(Boolean).join(" · "),
      };
    }
    case "surface_host_deps":
      return { name: t("chk_surface_host_deps"), detail: item.detail };
    case "root_early_exec":
      return {
        name: t("chk_root_early_exec"),
        detail: `${meta.root_provider || "Root"} (${meta.selinux_mode || "Enforcing"})`,
      };
    case "dev_kmsg_read":
      return {
        name: t("chk_dev_kmsg_read"),
        detail: `/dev/kmsg=${ok ? "OK" : "NO"} · printk.devkmsg=${meta.printk_devkmsg || "on"}`,
      };
    case "printk_monotonic_ts":
      return {
        name: t("chk_printk_monotonic_ts"),
        detail: ok ? t("chk_printk_ts_ok") : t("chk_printk_ts_no"),
      };
    case "ksu_kernel_hooks":
      return {
        name: t("chk_ksu_kernel_hooks"),
        detail: ok ? t("chk_ksu_ok") : t("chk_ksu_no"),
      };
    case "tmpfs_log_ramdisk":
      return { name: t("chk_tmpfs_log_ramdisk"), detail: t("chk_tmpfs_d") };
    case "vendor_boot_probe":
      return {
        name: t("chk_vendor_boot_probe"),
        detail: meta.vendor_probe_id === "none" ? t("probe_none") : meta.vendor_probe_name || "--",
      };
    case "aosp_boot_progress":
      return {
        name: t("chk_aosp_boot_progress"),
        detail: ok ? t("chk_aosp_ok") : t("chk_aosp_no"),
      };
    case "framework_logcat_timing":
      return {
        name: t("chk_framework_logcat_timing"),
        detail: ok ? t("chk_logcat_ok") : t("chk_logcat_no"),
      };
    case "boottime_properties":
      return {
        name: t("chk_boottime_properties"),
        detail: t("chk_boottime_d", { n: meta.boottime_count ?? 0 }),
      };
    case "nerd_font_asset":
      return {
        name: t("chk_nerd_font_asset"),
        detail: ok ? t("chk_font_ok") : t("chk_font_no"),
      };
    default:
      return { name: item.name || id, detail: item.detail };
  }
}

export function buildLocalizedSummaries(
  report: CompatReport,
  savedEnabledOnBoot: boolean = Boolean(savedConfigSignal.peek().enabled_on_boot)
): { hwName: string; effName: string; effSum: string } {
  const hwId = report.hardware_tier || "full";
  const effId = report.effective_tier || "full";
  const hwName = tierLabel(hwId);
  const effName = tierLabel(effId);
  const hasVendor = Boolean(report.meta?.vendor_probe_id && report.meta.vendor_probe_id !== "none");

  let hwSum = t("sum_hw_unsup");
  if (hwId === "full") hwSum = hasVendor ? t("sum_hw_full_vendor") : t("sum_hw_full_aosp");
  else if (hwId === "advanced") hwSum = t("sum_hw_adv");
  else if (hwId === "basic") hwSum = t("sum_hw_basic");

  const enabledOnBoot =
    report.config && typeof report.config.enabled_on_boot === "boolean"
      ? report.config.enabled_on_boot
      : savedEnabledOnBoot;
  let effSum = hwSum;
  if (hwId !== "unsupported") {
    if (!enabledOnBoot) {
      effSum = t("sum_eff_paused", { hw: hwName, eff: effName });
    } else if (effId === hwId) {
      effSum = `${t("sum_eff_max", { hw: hwName })} ${hwSum}`;
    } else {
      effSum = t("sum_eff_limited", { hw: hwName, eff: effName });
    }
  }
  return { hwName, effName, effSum };
}

const TIER_RANK: Record<string, number> = {
  unsupported: 0,
  basic: 1,
  advanced: 2,
  full: 3,
};
const RANK_TO_TIER: TierId[] = ["unsupported", "basic", "advanced", "full"];

export function computeEffectiveTierForConfig(
  hwTier: string,
  cfg: Partial<BootvineConfig> | null | undefined
): TierId {
  const hwRank = TIER_RANK[hwTier] ?? TIER_RANK.full;
  if (hwRank === 0) return "unsupported";
  const mode = cfg?.edition_mode || "auto";
  let capRank = hwRank;
  if (mode === "basic") capRank = Math.min(capRank, TIER_RANK.basic);
  else if (mode === "advanced") capRank = Math.min(capRank, TIER_RANK.advanced);
  else if (mode === "full") capRank = Math.min(capRank, TIER_RANK.full);

  if (capRank >= TIER_RANK.full && !cfg?.enable_vendor_probe) {
    capRank = TIER_RANK.advanced;
  }
  if (capRank >= TIER_RANK.advanced && !cfg?.enable_kmsg && !cfg?.enable_logcat) {
    capRank = TIER_RANK.basic;
  }
  return RANK_TO_TIER[capRank] || "basic";
}

function normalizeTierId(raw: unknown): TierId {
  if (raw === "unsupported" || raw === "basic" || raw === "advanced" || raw === "full") {
    return raw;
  }
  return "full";
}

const tierConfigKeyComputed = computed<string>(() => {
  const cfg = draftConfigSignal.value;
  return `${cfg.edition_mode}|${cfg.enable_vendor_probe ? 1 : 0}|${cfg.enable_kmsg ? 1 : 0}|${cfg.enable_logcat ? 1 : 0}`;
});

export const effectiveTierComputed = computed<TierId | null>(() => {
  const report = compatReportSignal.value;
  if (!report) return null;
  if (!isDirtyComputed.value) {
    return normalizeTierId(report.effective_tier);
  }
  void tierConfigKeyComputed.value;
  const cfg = draftConfigSignal.peek();
  return computeEffectiveTierForConfig(report.hardware_tier || "full", {
    edition_mode: cfg.edition_mode,
    enable_vendor_probe: cfg.enable_vendor_probe,
    enable_kmsg: cfg.enable_kmsg,
    enable_logcat: cfg.enable_logcat,
  });
});

function checkSortRank(item: CompatCheck): number {
  if (!item.supported && item.required) return 0;
  if (!item.supported) return 1;
  return 2;
}

export function sortCategoryChecks(
  checks: readonly CompatCheck[],
  category: string
): { items: CompatCheck[]; supportedCount: number; allSupported: boolean } {
  const filtered = checks.filter((item) => item.category === category);
  const supportedCount = filtered.filter((item) => item.supported).length;
  const items = filtered
    .map((item, idx) => ({ item, idx }))
    .sort((a, b) => checkSortRank(a.item) - checkSortRank(b.item) || a.idx - b.idx)
    .map((entry) => entry.item);
  return {
    items,
    supportedCount,
    allSupported: filtered.length > 0 && supportedCount === filtered.length,
  };
}

export function buildFeedbackReportText(report: CompatReport): string {
  const meta = report.meta || {};
  const { hwName, effName } = buildLocalizedSummaries(report);
  const checks = Array.isArray(report.checks) ? report.checks : [];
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
  return lines.join("\n");
}

export async function copyFeedbackReport(): Promise<boolean> {
  const report = compatReportSignal.peek();
  if (!report) return false;
  const text = buildFeedbackReportText(report);
  const ok = await copyTextToClipboard(text);
  showToast(t(ok ? "toast_copied" : "toast_copy_err"));
  return ok;
}

export function applyCompatReportSideEffects(report: CompatReport | null): void {
  if (!report) return;
  const meta = report.meta || {};
  const reportSeed = normalizeHexColor(meta.monet_seed);
  if (reportSeed && reportSeed !== wallpaperSeedHexSignal.peek()) {
    wallpaperSeedHexSignal.value = reportSeed;
    if (!hostMonetTokensSignal.peek() && uiPrefsSignal.peek().seedSource === "monet") {
      applyMd3DynamicTheme();
    }
  }
  if (isNativeBridgeSignal.peek()) {
    buildVerifyController.reconcileWithNativeMeta(meta);
    const nativeCleanRelease =
      meta.build_official_sig === true &&
      meta.build_integrity_ok === true &&
      meta.build_status === "release" &&
      meta.build_channel === "release";
    const curNotice = buildVerdictSignal.peek();
    if (!nativeCleanRelease && (!curNotice || !curNotice.visible)) {
      const status = meta.build_status || "";
      const fallbackKind =
        status === "prerelease" || status === "ci" || status === "ci_unsigned"
          ? status
          : "local";
      const fallbackMeta =
        [meta.module_version, meta.build_commit]
          .filter((x): x is string => typeof x === "string" && x.trim().length > 0 && x.trim() !== "unknown")
          .join(" · ") || "local";
      buildVerdictSignal.value = {
        visible: true,
        kind: fallbackKind,
        meta: fallbackMeta,
      };
      buildVerifyController.renderBanner();
    }
  }
}
