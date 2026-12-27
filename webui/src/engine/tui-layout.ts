import { normalizeOrientation } from "../core/bridge";
import type { BootvineConfig, CompatMeta, OrientationMode } from "../core/types";
import { DEFAULT_SIM_FONT_STACK } from "../state/simulatorStore";

export const TEXT_ROW_HEIGHT = 1;
export const RULED_ROW_HEIGHT = 2;
export const PANEL_MINIMUM_HEIGHT = 4;
export const MIN_TIMELINE_HEIGHT = RULED_ROW_HEIGHT + PANEL_MINIMUM_HEIGHT;
export const PINNED_TIMELINE_MIN_HEIGHT = RULED_ROW_HEIGHT + TEXT_ROW_HEIGHT;
export const ANNOTATION_COLUMN_WIDTH = 9;
export const COLUMN_GAP_WIDTH = 1;
export const TIMELINE_LABEL_WIDTH = 28;
export const AXIS_STEPS_SEC = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800, 3600] as const;

export interface DisplayResolution {
  width: number;
  height: number;
}

export interface SupportedModesInfo {
  modes: string[];
  activeToken: string;
  nativeToken: string;
}

export interface OrientedSize {
  width: number;
  height: number;
  orient: "portrait" | "landscape";
}

export interface TextMeasureContext {
  font: string;
  measureText(text: string): { width: number };
}

export interface SurfaceGridLayout {
  width: number;
  height: number;
  padX: number;
  padTop: number;
  padBottom: number;
  usableW: number;
  usableH: number;
  textSize: number;
  cellW: number;
  cellH: number;
  cols: number;
  rows: number;
  originX: number;
  originY: number;
  compactCols: boolean;
}

export interface HeightsShare {
  tree: number;
  failures: number;
  timeline: number;
}

export interface TreeColumnLayout {
  kindColWidth: number;
  showsAnnotations: boolean;
  labelCols: number;
  kindCol: number;
  descCol: number;
  descCols: number;
}

export interface TimeAxisSpec {
  stepSec: number;
  spanSec: number;
}

export type JournalSeverity = "other" | "warning" | "error";

export interface JournalLineClassification {
  severity: JournalSeverity;
  text: string;
}

export type FailureTellingKind = "unreadable" | "journal" | "reason" | "unexplained";

export interface FailureTelling {
  kind: FailureTellingKind;
  text: string;
  severity: JournalSeverity;
  reason: string;
}

export interface FailureInputEntry {
  text?: unknown;
  severity?: unknown;
}

export interface FailureInputItem {
  name?: string;
  reason?: string;
  journalUnreadable?: boolean;
  logs?: Array<string | FailureInputEntry>;
}

export interface FailureColumnWidths {
  marker: number;
  label: number;
  telling: number;
  reason: number;
}

export type RenderedFailureLine =
  | {
      kind: "failure";
      label: string;
      tellingText: string;
      tellingColor: string;
      reasonText: string;
      widths: FailureColumnWidths;
    }
  | {
      kind: "overflow";
      text: string;
    };

export function parseDisplayResolution(raw: unknown): DisplayResolution {
  const str = String(raw || "");
  const match = str.match(/(\d{3,4})\s*[x×]\s*(\d{3,4})/i);
  if (!match) {
    return { width: 1080, height: 2376 };
  }
  const w = Math.max(320, Math.min(4096, Number(match[1]) || 1080));
  const h = Math.max(320, Math.min(4096, Number(match[2]) || 2376));
  return { width: w, height: h };
}

export function normalizeResToken(raw: unknown): string {
  const m = String(raw || "").match(/(\d{3,4})\s*[x×]\s*(\d{3,4})/i);
  return m ? `${Number(m[1])}x${Number(m[2])}` : "";
}

export function canonicalResToken(raw: unknown): string {
  const m = String(raw || "").match(/(\d{3,4})\s*[x×]\s*(\d{3,4})/i);
  if (!m) return "";
  const a = Number(m[1]);
  const b = Number(m[2]);
  return `${Math.min(a, b)}x${Math.max(a, b)}`;
}

export function parseNativePhysicalToken(raw: unknown): string {
  const str = String(raw || "");
  const matches = str.match(/(\d{3,4})\s*[x×]\s*(\d{3,4})/gi);
  if (!matches || matches.length < 2) return "";
  return normalizeResToken(matches[1]);
}

export function extractDeviceSupportedModes(meta?: CompatMeta | null): SupportedModesInfo {
  const info = meta || {};
  const activeToken = normalizeResToken(info.display_resolution);
  const rawNativeToken = parseNativePhysicalToken(info.display_resolution);
  const nativeToken =
    rawNativeToken && canonicalResToken(rawNativeToken) !== canonicalResToken(activeToken)
      ? rawNativeToken
      : "";
  const seenCanon = new Set<string>();
  const modes: string[] = [];
  const pushMode = (val: unknown) => {
    const tok = normalizeResToken(val);
    const canon = canonicalResToken(tok);
    if (tok && canon && !seenCanon.has(canon)) {
      seenCanon.add(canon);
      modes.push(tok);
    }
  };
  if (Array.isArray(info.display_modes)) {
    info.display_modes.forEach(pushMode);
  }
  pushMode(activeToken);
  pushMode(nativeToken);
  return { modes, activeToken, nativeToken };
}

export function resolveSelectedResolution(
  meta?: CompatMeta | null,
  opts: { isNativeBridge?: boolean; simSessionRes?: string; simDemoRes?: string } = {}
): string {
  const { modes, activeToken } = extractDeviceSupportedModes(meta);
  const pref = normalizeResToken(opts.isNativeBridge ? opts.simSessionRes : opts.simDemoRes);
  if (pref && modes.includes(pref)) {
    return pref;
  }
  return activeToken || modes[0] || (meta && meta.display_resolution) || "1080x2376";
}

export function resolveOrientedSize(
  rawW: number,
  rawH: number,
  orientation: OrientationMode | string | undefined
): OrientedSize {
  const pref = normalizeOrientation(orientation);
  const minDim = Math.min(rawW, rawH);
  const maxDim = Math.max(rawW, rawH);
  if (pref === "portrait") {
    return { width: minDim, height: maxDim, orient: "portrait" };
  }
  if (pref === "landscape") {
    return { width: maxDim, height: minDim, orient: "landscape" };
  }
  return {
    width: rawW,
    height: rawH,
    orient: rawW > rawH ? "landscape" : "portrait",
  };
}

export function hexToRgba(hex: string, alpha: number): string {
  const clean = String(hex || "#000000").replace(/^#/, "");
  const full =
    clean.length === 3
      ? clean
          .split("")
          .map((c) => c + c)
          .join("")
      : clean.slice(0, 6).padEnd(6, "0");
  const r = Number.parseInt(full.slice(0, 2), 16) || 0;
  const g = Number.parseInt(full.slice(2, 4), 16) || 0;
  const b = Number.parseInt(full.slice(4, 6), 16) || 0;
  return `rgba(${r}, ${g}, ${b}, ${Math.max(0, Math.min(1, alpha))})`;
}

export function clampNum(lo: number, hi: number, value: number): number {
  return Math.max(lo, Math.min(hi, value));
}

export function truncateChars(text: string, maxChars: number): string {
  const s = String(text || "");
  if (maxChars <= 0) return "";
  if (s.length <= maxChars) return s;
  // Supplementary Nerd Font icons (e.g. nf-md-swap_horizontal) occupy one cell.
  const chars = Array.from(s);
  if (chars.length <= maxChars) return s;
  if (maxChars === 1) return "…";
  return chars.slice(0, maxChars - 1).join("") + "…";
}

export function computeEffectiveColumns(width: number, height: number, targetCols: number): number {
  const clamped = Math.max(44, Math.min(128, Number(targetCols) || 68));
  if (width <= 0 || height <= 0) return clamped;
  const aspect = width / height;
  if (aspect <= 0.75) return clamped;
  const boost = Math.min(1.62, 1.0 + (aspect - 0.75) * 0.65);
  return Math.min(168, Math.max(clamped, Math.round(clamped * boost)));
}

export function computeSurfaceGridLayout(
  ctx: TextMeasureContext,
  width: number,
  height: number,
  cfg: Partial<BootvineConfig>,
  fontStack: string = DEFAULT_SIM_FONT_STACK
): SurfaceGridLayout {
  const padXRaw = Math.max(0, Math.min(240, Number(cfg.pad_x) || 0));
  const padTopRaw = Math.max(0, Math.min(400, Number(cfg.pad_top) || 0));
  const padBottomRaw = Math.max(0, Math.min(400, Number(cfg.pad_bottom) || 0));

  const padX = padXRaw > 0 ? padXRaw : Math.max(24, Math.floor(width / 36));
  const padTop = padTopRaw > 0 ? padTopRaw : Math.max(80, Math.floor(height / 25));
  const padBottom = padBottomRaw > 0 ? padBottomRaw : Math.max(48, Math.floor(height / 36));

  const usableW = Math.max(1, width - padX * 2);
  const usableH = Math.max(1, height - padTop - padBottom);

  const targetCols = Math.max(44, Math.min(128, Number(cfg.columns) || 68));
  const effectiveCols = computeEffectiveColumns(width, height, targetCols);

  const targetCellWidth = usableW / effectiveCols;
  let cellW = Math.max(8, Math.round(targetCellWidth));
  const probeSize = 48;
  ctx.font = `400 ${probeSize}px ${fontStack}`;
  const measured = ctx.measureText("M").width || probeSize * 0.6;
  let textSize = Math.max(1, Math.min(96, (targetCellWidth / measured) * probeSize));

  ctx.font = `400 ${textSize}px ${fontStack}`;
  const mWidth = ctx.measureText("M").width || textSize * 0.6;
  if (mWidth > 0.5) {
    textSize = Math.max(1, Math.min(96, textSize * (targetCellWidth / mWidth)));
  }

  const lineHeightRatio = Math.max(
    0.92,
    Math.min(1.5, (Number(cfg.line_height_percent) || 104) / 100)
  );
  let cellH = Math.max(14, Math.round(textSize * 1.14 * lineHeightRatio));

  if (20 * cellH > usableH || 44 * cellW > width) {
    const scaleH = 20 * cellH > usableH ? usableH / (20 * cellH) : 1;
    const scaleW = 44 * cellW > width ? width / (44 * cellW) : 1;
    const minScale = Math.min(scaleH, scaleW);
    textSize = Math.max(1, textSize * minScale);
    const maxCellW = Math.max(1, Math.floor(width / 44));
    const maxCellH = Math.max(1, Math.floor(usableH / 20));
    cellW = Math.min(maxCellW, Math.max(1, Math.floor(targetCellWidth * minScale)));
    cellH = Math.min(maxCellH, Math.max(1, Math.floor(textSize * 1.14 * lineHeightRatio)));
  }

  const maxCols = Math.max(1, Math.floor(width / cellW));
  const maxRows = Math.max(1, Math.floor(usableH / cellH));
  const cols = Math.min(maxCols, Math.max(44, Math.floor(usableW / cellW)));
  const rows = Math.min(maxRows, Math.max(20, Math.floor(usableH / cellH)));
  const originX = Math.max(0, Math.floor((width - cols * cellW) / 2));
  const maxOriginY = Math.max(0, height - padBottom - rows * cellH);
  const originY = Math.max(
    0,
    Math.min(padTop + Math.max(0, Math.floor((usableH - rows * cellH) / 4)), maxOriginY)
  );

  const layoutMode = cfg.column_layout || "auto";
  const compactCols =
    layoutMode === "compact" ? true : layoutMode === "multi" ? false : cols < 92;

  return {
    width,
    height,
    padX,
    padTop,
    padBottom,
    usableW,
    usableH,
    textSize,
    cellW,
    cellH,
    cols,
    rows,
    originX,
    originY,
    compactCols,
  };
}

export function computeHeightsShare(
  free: number,
  treeNeed: number,
  failuresNeed: number,
  timelineNeed: number,
  pinTimeline = false
): HeightsShare {
  if (!pinTimeline || timelineNeed <= 0) {
    const reserved = Math.min(
      PANEL_MINIMUM_HEIGHT,
      failuresNeed,
      Math.max(0, free - PANEL_MINIMUM_HEIGHT)
    );
    const failuresRaw = Math.max(reserved, Math.min(failuresNeed, Math.max(0, free - treeNeed)));
    const failures = failuresRaw >= RULED_ROW_HEIGHT ? failuresRaw : 0;
    const leftover = Math.max(0, free - treeNeed - failures);
    const timeline = leftover >= MIN_TIMELINE_HEIGHT ? Math.min(timelineNeed, leftover) : 0;
    const tree = Math.max(0, free - failures - timeline);
    return { tree, failures, timeline };
  }

  const treeFloor = Math.min(PANEL_MINIMUM_HEIGHT, treeNeed);
  const rawFailuresFloor = Math.min(
    PANEL_MINIMUM_HEIGHT,
    failuresNeed,
    Math.max(0, free - treeFloor)
  );
  const failuresFloor = rawFailuresFloor >= RULED_ROW_HEIGHT ? rawFailuresFloor : 0;
  const nonFailureFree = Math.max(0, free - failuresFloor);
  const availForTimeline = Math.max(0, nonFailureFree - treeFloor);
  const timelineCap = Math.max(Math.floor(nonFailureFree / 2), MIN_TIMELINE_HEIGHT);
  const rawTimelineFloor = Math.min(timelineNeed, timelineCap, availForTimeline);
  const timelineFloor = rawTimelineFloor >= PINNED_TIMELINE_MIN_HEIGHT ? rawTimelineFloor : 0;

  const treeBudget = free - failuresFloor - timelineFloor;
  const treeUsed = Math.min(treeNeed, treeBudget);
  const failuresBudget = free - treeUsed - timelineFloor;
  const failuresRaw = Math.max(failuresFloor, Math.min(failuresNeed, failuresBudget));
  const failures = failuresRaw >= RULED_ROW_HEIGHT ? failuresRaw : 0;
  const timelineBudget = free - treeUsed - failures;
  const timeline = timelineFloor > 0 ? Math.min(timelineNeed, timelineBudget) : 0;
  const tree = Math.max(0, free - failures - timeline);
  return { tree, failures, timeline };
}

export function isStageHeadingRole(role?: string): boolean {
  return role === "reached_stage" || role === "current_stage" || role === "upcoming_stage";
}

export function formatUnitKindTag(kind: string, nerd: boolean, role = ""): string {
  if (isStageHeadingRole(role)) {
    return "";
  }
  switch (String(kind || "").toLowerCase()) {
    case "service":
      return `${nerd ? "\uf013 " : ""}Service`;
    case "target":
      return `${nerd ? "\uf140 " : ""}Target`;
    case "mount":
      return `${nerd ? "\uf07b " : ""}Mount`;
    case "scope":
      return `${nerd ? "\uf1b2 " : ""}Scope`;
    case "slice":
    case "module":
      return `${nerd ? "\uf0e8 " : ""}Slice`;
    case "socket":
      return `${nerd ? "\uf1e6 " : ""}Socket`;
    case "timer":
      return `${nerd ? "\uf017 " : ""}Timer`;
    case "device":
      return `${nerd ? "\uf0a0 " : ""}Device`;
    case "automount":
      return `${nerd ? "\uf07c " : ""}Automount`;
    case "swap":
      return `${nerd ? "\u{f04e1} " : ""}Swap`;
    case "path":
      return `${nerd ? "\uf15b " : ""}Path`;
    default:
      return "";
  }
}

export function inferUnitKind(unitName: string, isRootModule: boolean): string {
  if (isRootModule) return "slice";
  const u = String(unitName || "").trim().toLowerCase();
  if (!u) return "service";
  if (u.endsWith(".target")) return "target";
  if (u.endsWith(".mount")) return "mount";
  if (u.endsWith(".automount")) return "automount";
  if (u.endsWith(".device")) return "device";
  if (u.endsWith(".swap")) return "swap";
  if (u.endsWith(".timer")) return "timer";
  if (u.endsWith(".path")) return "path";
  if (u.endsWith(".slice")) return "slice";
  if (u.endsWith(".scope")) return "scope";
  if (u.endsWith(".socket")) return "socket";

  const base = u.endsWith(".service") ? u.slice(0, -8) : u;
  if (
    base === "ksu.post-fs-data" ||
    base.startsWith("ksu.post-fs-data") ||
    base.startsWith("ksu-mod-") ||
    base.startsWith("mod:") ||
    base.startsWith("root-modules-") ||
    base.startsWith("ksud-")
  ) {
    return "slice";
  }
  if (
    base.startsWith("timing-") ||
    base.startsWith("pms-scan") ||
    base.startsWith("zygote-preload") ||
    base.startsWith("zygote-gc") ||
    base.startsWith("vold-checkfs") ||
    base.startsWith("restorecon-data") ||
    base.startsWith("kernelsu-init") ||
    /^init-.*-stage/.test(base)
  ) {
    return "scope";
  }
  if (
    base.startsWith("servicemanager") ||
    base.startsWith("hwservicemanager") ||
    base.startsWith("vndservicemanager")
  ) {
    return "socket";
  }
  return "service";
}

export function computeTreeColumnLayout(
  cols: number,
  compactCols: boolean,
  scene: { nerd: boolean; treeRows?: ReadonlyArray<{ desc?: string; kind?: string; role?: string }> }
): TreeColumnLayout {
  const kindColWidth = scene.nerd ? ANNOTATION_COLUMN_WIDTH + 2 : ANNOTATION_COLUMN_WIDTH;
  const flexTotal = Math.max(
    0,
    cols - kindColWidth - ANNOTATION_COLUMN_WIDTH - COLUMN_GAP_WIDTH * 3
  );
  const candLabelCols = Math.floor((flexTotal * 3) / 5);
  const candDescCols = flexTotal - candLabelCols;
  const hasAnnotatedRows = (scene.treeRows || []).some((r) =>
    Boolean((r.desc && String(r.desc).trim()) || formatUnitKindTag(r.kind || "", scene.nerd, r.role))
  );
  const showsAnnotations =
    !compactCols && hasAnnotatedRows && candDescCols >= ANNOTATION_COLUMN_WIDTH;

  const labelCols = showsAnnotations
    ? candLabelCols
    : Math.max(16, cols - ANNOTATION_COLUMN_WIDTH - COLUMN_GAP_WIDTH);
  const kindCol = labelCols + COLUMN_GAP_WIDTH;
  const descCol = kindCol + kindColWidth + COLUMN_GAP_WIDTH;
  return {
    kindColWidth,
    showsAnnotations,
    labelCols,
    kindCol,
    descCol,
    descCols: candDescCols,
  };
}

export function computeTimeAxis(nowSec: number, barCols: number): TimeAxisSpec {
  const safeNow = Number.isFinite(nowSec) ? Math.max(0, nowSec) : 0;
  const elapsed = Math.max(AXIS_STEPS_SEC[0], safeNow);
  const maxLabels = Math.max(1, Math.floor(Math.max(0, barCols) / ANNOTATION_COLUMN_WIDTH));
  let stepSec: number | undefined = AXIS_STEPS_SEC.find(
    (step) => Math.ceil(elapsed / step) <= maxLabels
  );
  if (stepSec === undefined) {
    let scaled: number = AXIS_STEPS_SEC[AXIS_STEPS_SEC.length - 1];
    while (Math.ceil(elapsed / scaled) > maxLabels) {
      const doubled = scaled * 2;
      if (!Number.isFinite(doubled) || doubled <= scaled) {
        scaled = elapsed;
        break;
      }
      scaled = doubled;
    }
    stepSec = scaled;
  }
  const steps = Math.max(1, Math.min(maxLabels, Math.ceil(elapsed / stepSec)));
  return {
    stepSec,
    spanSec: stepSec * steps,
  };
}

const JOURNAL_ERROR_MARKERS = [
  "ERROR",
  "ERR",
  "FATAL",
  "CRITICAL",
  "CRIT",
  "ALERT",
  "EMERG",
] as const;
const JOURNAL_WARNING_MARKERS = ["WARNING", "WARN"] as const;
const SEVERITY_RANK: Record<JournalSeverity, number> = { other: 0, warning: 1, error: 2 };
const UNREADABLE_JOURNAL_TEXT = "the journal of this unit could not be read";
const TELLING_LINE_MIN_WIDTH = 16;
const MIN_TELLING_RESERVE_WIDTH = 8;

function normalizeSeverity(sev: unknown): JournalSeverity {
  const s = String(sev || "").toLowerCase();
  if (s === "error" || s === "warning") return s;
  return "other";
}

function moreSevere(a: unknown, b: unknown): JournalSeverity {
  const na = normalizeSeverity(a);
  const nb = normalizeSeverity(b);
  return SEVERITY_RANK[na] >= SEVERITY_RANK[nb] ? na : nb;
}

function matchSeverityMarkerRest(text: string, marker: string): string | null {
  const afterBracket =
    text.startsWith("[") || text.startsWith("(") || text.startsWith("<")
      ? text.slice(1)
      : text;
  if (afterBracket.length < marker.length) return null;
  const keyword = afterBracket.slice(0, marker.length);
  if (keyword.toUpperCase() !== marker) return null;
  const afterKeyword = afterBracket.slice(marker.length);
  const closed = afterKeyword.replace(/^[!:\])>]+/, "");
  if (closed.length < afterKeyword.length) {
    return closed;
  }
  if (keyword === marker && afterKeyword.startsWith(" ")) {
    return afterKeyword;
  }
  return null;
}

export function classifyJournalLine(
  text: unknown,
  reported: unknown = "other"
): JournalLineClassification {
  const raw = String(text ?? "");
  const baseSev = normalizeSeverity(reported);
  let matched: { severity: JournalSeverity; rest: string } | null = null;
  for (const marker of JOURNAL_ERROR_MARKERS) {
    const rest = matchSeverityMarkerRest(raw, marker);
    if (rest !== null) {
      matched = { severity: "error", rest };
      break;
    }
  }
  if (!matched) {
    for (const marker of JOURNAL_WARNING_MARKERS) {
      const rest = matchSeverityMarkerRest(raw, marker);
      if (rest !== null) {
        matched = { severity: "warning", rest };
        break;
      }
    }
  }
  if (matched && matched.rest.trim().length > 0) {
    return {
      severity: moreSevere(baseSev, matched.severity),
      text: matched.rest.replace(/^\s+/, ""),
    };
  }
  return { severity: baseSev, text: raw };
}

export function selectFailureTelling(fail?: FailureInputItem | null): FailureTelling {
  const reason = fail && fail.reason ? String(fail.reason) : "";
  if (fail && fail.journalUnreadable) {
    return {
      kind: "unreadable",
      text: UNREADABLE_JOURNAL_TEXT,
      severity: "other",
      reason,
    };
  }
  const rawLogs = fail && Array.isArray(fail.logs) ? fail.logs : [];
  const classified = rawLogs
    .map((entry) => {
      if (entry && typeof entry === "object") {
        return classifyJournalLine(entry.text ?? "", entry.severity || "other");
      }
      return classifyJournalLine(entry ?? "", "other");
    })
    .filter((line) => line.text.trim().length > 0);
  if (classified.length > 0) {
    let chosen: JournalLineClassification | null = null;
    for (let i = classified.length - 1; i >= 0; i -= 1) {
      if (classified[i].severity === "error") {
        chosen = classified[i];
        break;
      }
    }
    if (!chosen) {
      for (let i = classified.length - 1; i >= 0; i -= 1) {
        if (classified[i].severity === "warning") {
          chosen = classified[i];
          break;
        }
      }
    }
    if (!chosen) {
      chosen = classified[classified.length - 1];
    }
    return {
      kind: "journal",
      text: chosen.text,
      severity: chosen.severity,
      reason,
    };
  }
  if (reason) {
    return {
      kind: "reason",
      text: reason,
      severity: "other",
      reason: "",
    };
  }
  return {
    kind: "unexplained",
    text: "",
    severity: "other",
    reason: "",
  };
}

export function computeFailurePanelHeight(failures: readonly FailureInputItem[]): number {
  const list = Array.isArray(failures) ? failures : [];
  if (list.length === 0) return 0;
  return TEXT_ROW_HEIGHT + list.length;
}

export function computeFailureColumnWidths(
  shownItems: ReadonlyArray<{ label?: string; telling: FailureTelling }>,
  widthCols: number,
  markerCols = 1
): FailureColumnWidths {
  const gap = COLUMN_GAP_WIDTH;
  const width = Math.max(0, Math.floor(Number(widthCols) || 0));
  const marker = Math.max(1, Math.floor(Number(markerCols) || 1));
  if (width <= marker + gap) {
    return { marker: Math.min(marker, width), label: 0, telling: 0, reason: 0 };
  }
  const afterMarker = width - marker - gap;
  const widestLabel = shownItems.reduce(
    (mx, item) => Math.max(mx, String(item.label || "").length),
    0
  );
  const hasTelling = shownItems.some((item) => item.telling.kind !== "unexplained");
  if (!hasTelling) {
    return { marker, label: Math.min(widestLabel, afterMarker), telling: 0, reason: 0 };
  }

  let label: number;
  if (widestLabel + gap < afterMarker) {
    label = widestLabel;
  } else if (afterMarker >= TELLING_LINE_MIN_WIDTH + gap) {
    label = Math.min(
      widestLabel,
      Math.max(0, afterMarker - gap - MIN_TELLING_RESERVE_WIDTH)
    );
  } else {
    label = Math.min(widestLabel, afterMarker);
  }

  const afterLabel = Math.max(0, afterMarker - label - gap);
  if (afterLabel === 0) {
    return { marker, label, telling: 0, reason: 0 };
  }

  const widestReason = shownItems.reduce(
    (mx, item) => Math.max(mx, String(item.telling.reason || "").length),
    0
  );
  const showReason =
    widestReason > 0 && afterLabel >= widestReason + gap + TELLING_LINE_MIN_WIDTH;
  const reason = showReason ? widestReason : 0;
  const telling = showReason ? Math.max(0, afterLabel - gap - reason) : afterLabel;
  return { marker, label, telling, reason };
}

export function buildFailureLines(
  failures: readonly FailureInputItem[],
  innerRows: number,
  widthCols: number,
  scene: { failed?: string; ellipsis?: string },
  pal: { err: string; warn: string; soft: string }
): RenderedFailureLine[] {
  const list = Array.isArray(failures) ? failures : [];
  if (innerRows <= 0 || list.length === 0) return [];
  const hasOverflow = list.length > innerRows;
  const shownCount = hasOverflow ? Math.max(0, innerRows - 1) : list.length;
  const shown = list.slice(0, shownCount);
  const items = shown.map((fail) => ({
    fail,
    label: fail && fail.name ? String(fail.name) : "",
    telling: selectFailureTelling(fail),
  }));
  const markerCols = Math.max(1, String(scene.failed || "×").length);
  const widths = computeFailureColumnWidths(items, widthCols, markerCols);
  const lines: RenderedFailureLine[] = items.map((item) => {
    const tellingColor =
      item.telling.severity === "error"
        ? pal.err
        : item.telling.severity === "warning"
        ? pal.warn
        : pal.soft;
    return {
      kind: "failure",
      label: truncateChars(item.label, widths.label),
      tellingText: truncateChars(item.telling.text, widths.telling),
      tellingColor,
      reasonText: truncateChars(item.telling.reason, widths.reason),
      widths,
    };
  });
  if (hasOverflow) {
    lines.push({
      kind: "overflow",
      text: `${scene.ellipsis || "…"} ${list.length - shownCount} more failed`,
    });
  }
  return lines;
}
