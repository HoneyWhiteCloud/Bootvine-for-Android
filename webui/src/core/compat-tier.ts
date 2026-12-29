import type { BootvineConfig, CompatCheck, TierId } from "./types";

export function computeEffectiveTierForConfig(
  hwTier: string,
  cfg: Partial<BootvineConfig> | null | undefined,
  checks: readonly CompatCheck[] = []
): TierId {
  if (hwTier === "unsupported") return "unsupported";
  if (hwTier === "basic" || cfg?.edition_mode === "basic") return "basic";

  // Mirror evaluate_tiers_localized. Older reports can omit individual checks.
  const available = (id: string) => checks.find((check) => check.id === id)?.supported !== false;
  const kmsg = cfg?.enable_kmsg && available("dev_kmsg_read") && available("printk_monotonic_ts");
  const logcat = cfg?.enable_logcat && available("framework_logcat_timing");
  if (!kmsg && !logcat) return "basic";
  // A Full hardware tier already implies a vendor or AOSP stage probe.
  const probe = hwTier === "full" && cfg?.edition_mode !== "advanced" && cfg?.enable_vendor_probe;
  return kmsg && logcat && probe ? "full" : "advanced";
}
