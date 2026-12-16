import { signal } from "@preact/signals";
import {
  bootReportSignal,
  isNativeBridgeSignal,
  setBootReport,
  showToast,
} from "../state/appStore";
import { draftConfigSignal, updateConfigField } from "../state/configStore";
import { copyTextToClipboard, execRootWithTimeout, parseJsonFromStdout } from "./bridge";
import { normalizeIgnoredFailureToken } from "./chip-utils";
import { BIN_PATH, MODULE_DIR } from "./constants";
import { buildDemoBootReport } from "./demo-data";
import { t } from "./i18n";
import type { BootFailure, BootNode, BootReport } from "./types";

export const BASELINE_STORAGE_KEY = "bootvine_boot_baseline_v1";

export type NodeFilter = "all" | "stage1" | "stage2" | "module" | "failed";
export type NodeSortMode = "order" | "duration";

export interface BootBaseline {
  boot_id: string;
  total_ms: number;
  stage1_ms: number;
  stage2_ms: number;
  host: string;
  pinned_at: string;
}

export interface DeltaBadgeInfo {
  text: string;
  variant: "is-faster" | "is-slower" | "is-same";
}

export function loadBootBaseline(): BootBaseline | null {
  try {
    if (typeof localStorage === "undefined") return null;
    const raw = localStorage.getItem(BASELINE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object") return null;
    if (!Number.isFinite(Number(parsed.total_ms))) return null;
    return {
      boot_id: String(parsed.boot_id || ""),
      total_ms: Math.max(0, Number(parsed.total_ms) || 0),
      stage1_ms: Math.max(0, Number(parsed.stage1_ms) || 0),
      stage2_ms: Math.max(0, Number(parsed.stage2_ms) || 0),
      host: String(parsed.host || ""),
      pinned_at: String(parsed.pinned_at || ""),
    };
  } catch {
    return null;
  }
}

export const bootBaselineSignal = signal<BootBaseline | null>(loadBootBaseline());
export const reportLoadingSignal = signal<boolean>(false);
export const selectedBootNodeSignal = signal<{
  node: BootNode;
  triggerEl: HTMLElement | null;
} | null>(null);

export function saveBootBaseline(report: BootReport | null | undefined): boolean {
  if (!report) return false;
  const payload: BootBaseline = {
    boot_id: String(report.boot_id || ""),
    total_ms: Math.max(0, Number(report.total_ms) || 0),
    stage1_ms: Math.max(0, Number(report.stage1_ms) || 0),
    stage2_ms: Math.max(0, Number(report.stage2_ms) || 0),
    host: String(report.host || ""),
    pinned_at: new Date().toISOString(),
  };
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(BASELINE_STORAGE_KEY, JSON.stringify(payload));
    }
    bootBaselineSignal.value = payload;
    return true;
  } catch {
    return false;
  }
}

export function clearBootBaseline(): boolean {
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.removeItem(BASELINE_STORAGE_KEY);
    }
    bootBaselineSignal.value = null;
    return true;
  } catch {
    return false;
  }
}

export function formatMsDuration(ms: unknown): string {
  const val = Math.max(0, Number(ms) || 0);
  if (val >= 1000) return `${(val / 1000).toFixed(2)}s`;
  return `${Math.round(val)}ms`;
}

export function computeDeltaBadge(currentMs: unknown, baseMs: unknown): DeltaBadgeInfo {
  const diff = Math.max(0, Number(currentMs) || 0) - Math.max(0, Number(baseMs) || 0);
  if (diff < -20) {
    return { text: `-${formatMsDuration(-diff)} ↓`, variant: "is-faster" };
  }
  if (diff > 20) {
    return { text: `+${formatMsDuration(diff)} ↑`, variant: "is-slower" };
  }
  return { text: "±0ms", variant: "is-same" };
}

export function isSameAsBaseline(
  report: BootReport | null | undefined,
  baseline: BootBaseline | null | undefined
): boolean {
  if (!report || !baseline) return false;
  const curBootId = String(report.boot_id || "");
  const curTotal = Math.max(0, Number(report.total_ms) || 0);
  const curS1 = Math.max(0, Number(report.stage1_ms) || 0);
  const curS2 = Math.max(0, Number(report.stage2_ms) || 0);
  return (
    baseline.boot_id === curBootId &&
    baseline.total_ms === curTotal &&
    baseline.stage1_ms === curS1 &&
    baseline.stage2_ms === curS2
  );
}

export function formatSourceLabel(source: unknown): string {
  const map: Record<string, string> = {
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
  const key = typeof source === "string" && map[source] ? map[source] : "src_fallback";
  return t(key);
}

export function formatConfidenceMeta(conf: unknown): {
  label: string;
  desc: string;
  pillClass: "ok" | "degraded";
} {
  switch (conf) {
    case "exact":
      return { label: t("conf_exact"), desc: t("conf_desc_exact"), pillClass: "ok" };
    case "inferred":
      return { label: t("conf_inferred"), desc: t("conf_desc_inferred"), pillClass: "ok" };
    case "shared-window":
      return {
        label: t("conf_shared_window"),
        desc: t("conf_desc_shared_window"),
        pillClass: "degraded",
      };
    default:
      return {
        label: t("conf_synthetic"),
        desc: t("conf_desc_synthetic"),
        pillClass: "degraded",
      };
  }
}

export function resolveIgnoreToken(node: Pick<BootNode, "label" | "unit"> | null | undefined): string {
  const label = (node?.label || "").trim();
  if (label) return label;
  return String(node?.unit || "")
    .replace(/^(?:s2-)?(?:fail-)?/, "")
    .replace(/\.service$/, "")
    .trim();
}

export function isNodeFailureIgnored(
  node: Pick<BootNode, "label" | "unit"> | null | undefined,
  ignoredList: readonly string[]
): boolean {
  if (!node) return false;
  const token = resolveIgnoreToken(node);
  const unitTrimmed = String(node.unit || "").trim();
  return (
    (token.length > 0 && ignoredList.includes(token)) ||
    (unitTrimmed.length > 0 && ignoredList.includes(unitTrimmed))
  );
}

export function resolveFailureModalNode(
  ff: BootFailure,
  nodes: readonly BootNode[]
): BootNode {
  const matched =
    nodes.find((n) => n.failed && n.unit === ff.unit && n.stage === ff.stage) ||
    nodes.find((n) => n.failed && n.unit === ff.unit) ||
    nodes.find((n) => n.unit === ff.unit);
  if (matched) return matched;
  return {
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
  };
}

export function filterAndSortBootNodes(
  nodes: readonly BootNode[],
  filter: NodeFilter,
  sortMode: NodeSortMode,
  rawQuery: string
): BootNode[] {
  const query = rawQuery.trim().toLowerCase();
  const filtered = nodes.filter((node) => {
    if (filter === "stage1" && node.stage !== "stage1") return false;
    if (filter === "stage2" && node.stage !== "stage2") return false;
    if (filter === "module" && !node.is_root_module) return false;
    if (filter === "failed" && !node.failed) return false;
    if (!query) return true;
    const hay =
      `${node.label} ${node.unit} ${node.source} ${formatSourceLabel(node.source)}`.toLowerCase();
    return hay.includes(query);
  });

  return filtered.slice().sort((a, b) => {
    if (sortMode === "duration") {
      return (
        (Number(b.duration_ms) || 0) - (Number(a.duration_ms) || 0) ||
        (Number(a.started_ms) || 0) - (Number(b.started_ms) || 0)
      );
    }
    return (
      (Number(a.started_ms) || 0) - (Number(b.started_ms) || 0) ||
      (Number(a.finished_ms) || 0) - (Number(b.finished_ms) || 0)
    );
  });
}

export function buildBootReportSummaryText(report: BootReport): string {
  const lines = [
    t("rep_copy_header"),
    `${report.host || "--"} · ${report.system || "--"} · ${report.kernel || "--"}`,
    `${t("rep_eyebrow")}: ${formatMsDuration(report.total_ms)} (Stage 1 ${formatMsDuration(report.stage1_ms)} / Stage 2 ${formatMsDuration(report.stage2_ms)})`,
    `Mode: ${report.capture_mode || "--"} | Failures: ${report.failure_count ?? 0}`,
    "--- Slowest Reliable Tasks ---",
    ...(report.slow_tasks || []).map(
      (n) =>
        `- ${n.label || n.unit || "--"}: ${formatMsDuration(n.duration_ms)} [${n.stage || "--"}, ${n.source || "--"}/${n.confidence || "--"}]`
    ),
  ];
  if (report.first_failure) {
    lines.push(
      "--- First Failure ---",
      `${report.first_failure.label || report.first_failure.unit || "--"} @ ${formatMsDuration(report.first_failure.at_ms)}: ${report.first_failure.reason || "--"}`
    );
  }
  return lines.join("\n");
}

export async function copyBootReportSummary(): Promise<boolean> {
  const r = bootReportSignal.peek();
  if (!r) return false;
  const text = buildBootReportSummaryText(r);
  const ok = await copyTextToClipboard(text);
  showToast(t(ok ? "toast_rep_copied" : "toast_copy_err"));
  return ok;
}

export function openNodeDetail(node: BootNode, triggerEl?: Element | null): void {
  const fallbackEl =
    typeof HTMLElement !== "undefined" && typeof document !== "undefined" && document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;
  const el =
    typeof HTMLElement !== "undefined" && triggerEl instanceof HTMLElement
      ? triggerEl
      : fallbackEl;
  selectedBootNodeSignal.value = { node, triggerEl: el };
}

export function closeNodeDetail(): void {
  selectedBootNodeSignal.value = null;
}

export function toggleIgnoredFailureForNode(node: BootNode): boolean {
  const token = normalizeIgnoredFailureToken(resolveIgnoreToken(node));
  if (!token) return false;
  const current = Array.isArray(draftConfigSignal.peek().ignored_failures)
    ? draftConfigSignal.peek().ignored_failures
    : [];
  const unitTrimmed = String(node.unit || "").trim();
  const unitNorm = normalizeIgnoredFailureToken(unitTrimmed);
  const alreadyIgnored = isNodeFailureIgnored(node, current);

  let nextList: string[];
  if (alreadyIgnored) {
    nextList = current.filter(
      (item) =>
        item !== token &&
        item !== unitTrimmed &&
        normalizeIgnoredFailureToken(item) !== token &&
        (!unitNorm || normalizeIgnoredFailureToken(item) !== unitNorm)
    );
  } else {
    nextList = [...current, token];
  }

  updateConfigField("ignored_failures", nextList, "ignore-failure", false);
  showToast(t(alreadyIgnored ? "toast_failure_unignored" : "toast_failure_ignored", { unit: token }));

  if (__ENABLE_BROWSER_DEMO__ && !isNativeBridgeSignal.peek()) {
    setBootReport(buildDemoBootReport(draftConfigSignal.peek()));
  }
  return !alreadyIgnored;
}

let reportLoadSeq = 0;
let reportLoadInFlight = 0;

export async function loadBootReport(opts: { forceReconstruct?: boolean } = {}): Promise<boolean> {
  const seq = (reportLoadSeq += 1);
  reportLoadInFlight += 1;
  reportLoadingSignal.value = true;

  try {
    if (!isNativeBridgeSignal.peek()) {
      if (__ENABLE_BROWSER_DEMO__) {
        if (seq !== reportLoadSeq) return false;
        setBootReport(buildDemoBootReport(draftConfigSignal.peek()));
        return true;
      }
      return false;
    }
    const flag = opts.forceReconstruct ? " --reconstruct" : "";
    const res = await execRootWithTimeout(
      `"${BIN_PATH}" --mode report-json${flag} --module-dir "${MODULE_DIR}"`,
      4500
    );
    if (seq !== reportLoadSeq) return false;
    const parsed = res.errno === 0 ? parseJsonFromStdout<BootReport>(res.stdout) : null;
    if (parsed) {
      setBootReport(parsed);
      return true;
    }
    return false;
  } finally {
    reportLoadInFlight = Math.max(0, reportLoadInFlight - 1);
    reportLoadingSignal.value = reportLoadInFlight > 0;
  }
}
