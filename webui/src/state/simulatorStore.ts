import { batch, signal } from "@preact/signals";
import { t } from "../core/i18n";
import type { BootNode, BootReport } from "../core/types";
import type { SimLayoutSummary } from "../engine/tui-canvas-renderer";

export const DEFAULT_SIM_FONT_STACK =
  '"JetBrains Mono", "Fira Code", "Cascadia Mono", "SFMono-Regular", ui-monospace, Consolas, monospace';

export const simSessionResSignal = signal<string>("");
export const simSceneModeSignal = signal<"demo" | "snapshot">("demo");
export const simScrubMsSignal = signal<number>(18000);
export const simLayoutSummarySignal = signal<SimLayoutSummary | null>(null);
export const simMarginHighlightUntilSignal = signal<number>(0);
export const simCanvasOpacitySignal = signal<number>(1);
export const simWallpaperUrlSignal = signal<string>("");
export const simWallpaperEnabledSignal = signal<boolean>(true);
export const simNerdFontLoadedSignal = signal<boolean>(false);
export const simActiveFontStackSignal = signal<string>(DEFAULT_SIM_FONT_STACK);
export const simMiniDockVisibleSignal = signal<boolean>(false);
export const simMiniShortForceExpandSignal = signal<boolean>(false);

let marginClearTimer: ReturnType<typeof setTimeout> | null = null;
let lastSnapshotReportKey = "";

export function triggerMarginHighlight(durationMs = 1200): void {
  simMarginHighlightUntilSignal.value = Date.now() + durationMs;
  if (marginClearTimer !== null) {
    clearTimeout(marginClearTimer);
  }
  marginClearTimer = setTimeout(() => {
    marginClearTimer = null;
    simMarginHighlightUntilSignal.value = 0;
  }, durationMs + 30);
}

export function syncSnapshotBoundsForReport(rep: BootReport | null): {
  hasNodes: boolean;
  totalMs: number;
} {
  const hasNodes = Boolean(rep && Array.isArray(rep.nodes) && rep.nodes.length > 0);
  if (!hasNodes || !rep) {
    simSceneModeSignal.value = "demo";
    lastSnapshotReportKey = "";
    return { hasNodes: false, totalMs: 18000 };
  }
  const totalMs = Math.max(1000, Number(rep.total_ms) || 18000);
  const reportKey = `${rep.boot_id || ""}|${totalMs}|${rep.nodes.length}`;
  if (reportKey !== lastSnapshotReportKey) {
    lastSnapshotReportKey = reportKey;
    simScrubMsSignal.value = totalMs;
  } else {
    simScrubMsSignal.value = Math.max(0, Math.min(totalMs, Number(simScrubMsSignal.peek()) || 0));
  }
  return { hasNodes: true, totalMs };
}

export function locateSnapshotNode(report: BootReport, node: BootNode): boolean {
  if (!report.nodes?.length || !(report.total_ms > 0)) return false;
  const start = Math.max(0, Number(node.started_ms) || 0);
  const duration = Math.max(0, Number(node.duration_ms) || 0);
  const midpoint = start + Math.round(duration / 2);
  batch(() => {
    syncSnapshotBoundsForReport(report);
    simSceneModeSignal.value = "snapshot";
    simScrubMsSignal.value = Math.min(report.total_ms, midpoint);
  });
  return true;
}

export function resolveThemeBadgeText(summary: SimLayoutSummary | null): string {
  if (!summary) return "";
  if (summary.resolvedThemeKey === "monet") {
    const hex = (summary.monetPalette?.seedHex || summary.monetPalette?.primary || "#4F63AC").toUpperCase();
    return t("theme_monet_badge", { hex });
  }
  return summary.resolvedThemeName;
}

export function setSimWallpaperUrl(nextUrl: string): void {
  const prevUrl = simWallpaperUrlSignal.peek();
  simWallpaperUrlSignal.value = nextUrl;
  if (
    prevUrl &&
    prevUrl !== nextUrl &&
    typeof URL !== "undefined" &&
    typeof URL.revokeObjectURL === "function"
  ) {
    try {
      URL.revokeObjectURL(prevUrl);
    } catch {
      // Ignore revoke failure
    }
  }
}
