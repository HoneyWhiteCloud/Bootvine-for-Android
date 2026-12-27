import { normalizeIgnoredFailureToken } from "../core/chip-utils";
import type { BootReport, BootvineConfig, CompatMeta } from "../core/types";
import { inferUnitKind, type FailureInputItem } from "./tui-layout";

export interface SceneGlyphs {
  isConsole: boolean;
  nerd: boolean;
  nerdFontLoaded: boolean;
  done: string;
  failed: string;
  runningMark: string;
  spinner: string;
  waiting: string;
  stageCur: string;
  stageUp: string;
  lastBranch: string;
  stageDoneMark: string;
  ruleCorner: string;
  sep: string;
  sumMark: string;
  ellipsis: string;
  bracketed: boolean;
  powerline: boolean;
  beadBars: boolean;
}

export type TreeRowRole =
  | "reached_stage"
  | "current_stage"
  | "upcoming_stage"
  | "running_unit"
  | "waiting_unit"
  | "failed_unit"
  | "done_unit";

export interface SceneTreeRow {
  prefix: string;
  role: TreeRowRole;
  name: string;
  kind: string;
  desc: string;
  elapsedMs: number;
}

export interface SceneFailure extends FailureInputItem {
  name: string;
  reason: string;
  logs: string[];
}

export interface SceneMilestone {
  label: string;
  fromSec: number;
  toSec: number;
}

export interface SceneFinishedRun {
  label: string;
  fromSec: number;
  toSec: number;
  durMs: number;
  failed?: boolean;
}

export interface SceneRunningRun {
  label: string;
  queuedSec: number;
  sinceSec: number;
}

export interface TuiScene extends SceneGlyphs {
  hostLabel: string;
  sysLabel: string;
  kernelLabel: string;
  nowSec: number;
  stage1EndSec: number;
  hideMs: number;
  maxRuns: number;
  stage1: {
    label: string;
    tookText: string;
    unitsText: string;
    failedCount: number;
    running: boolean;
  };
  stage2: {
    label: string;
    elapsedText: string;
  };
  treeRows: SceneTreeRow[];
  failures: SceneFailure[];
  milestones: SceneMilestone[];
  finishedCandidates: SceneFinishedRun[];
  runningRuns: SceneRunningRun[];
  footerCounts: {
    done: number;
    running: number;
    waiting: number;
    failed: number;
  };
  tier: string;
}

const TIER_RANK: Record<string, number> = { basic: 1, advanced: 2, full: 3 };

export function computeEffectiveTier(
  cfg: Partial<BootvineConfig>,
  hardwareTier?: string
): string {
  const mode = cfg.edition_mode || "auto";
  let requested = "basic";
  if (mode !== "basic") {
    const kmsg = Boolean(cfg.enable_kmsg);
    const logcat = Boolean(cfg.enable_logcat);
    const probe = Boolean(cfg.enable_vendor_probe);
    if (mode === "advanced") {
      requested = kmsg || logcat ? "advanced" : "basic";
    } else if (kmsg && logcat && probe) {
      requested = "full";
    } else if (kmsg || logcat) {
      requested = "advanced";
    }
  }

  if (hardwareTier === "unsupported") return "basic";
  const hwRank = hardwareTier ? TIER_RANK[hardwareTier] : undefined;
  if (hwRank && TIER_RANK[requested] > hwRank) {
    return hardwareTier as string;
  }
  return requested;
}

export function formatKernelLabel(rawKernel?: string, hideSuffix = true): string {
  const k = String(rawKernel || "6.6.144-android15-8").trim();
  if (!k) return "Linux 6.6";
  const clean = hideSuffix ? k.split("-").slice(0, 2).join("-") : k;
  return `Linux ${clean}`;
}

// Match screen_glyphs/tier_glyph_sets.rs. The browser demo has no bundled font,
// so it draws the same layout with vector icons and non-private status marks.
const NERD_SPINNER = "\uee06\uee07\uee08\uee09\uee0a\uee0b";
const PLAIN_SPINNER = "|/-\\";
const PREVIEW_SPINNER = "◐◓◑◒";

export function resolveSceneGlyphs(
  cfg: Partial<BootvineConfig>,
  atMs = 0,
  nerdFontLoaded = true
): SceneGlyphs {
  const isConsole = (cfg.style || "kmscon") === "console";
  const nerd = !isConsole && (cfg.nerd_icons || "auto") !== "never";
  const icons = nerd && nerdFontLoaded;
  const done = icons ? "\uf00c" : nerd ? "✓" : "√";
  const failed = icons ? "\uf00d" : "×";
  const runningMark = icons ? "\uf04b" : isConsole || nerd ? "►" : "→";
  const frames = icons ? NERD_SPINNER : nerd ? PREVIEW_SPINNER : PLAIN_SPINNER;
  const spinner = frames[Math.floor(Math.max(0, atMs) / 100) % frames.length];
  const waiting = icons ? "\uf04c" : nerd ? "⏸" : " ";
  const stageCur = icons ? "\uf111" : isConsole ? "◆" : "●";
  const stageUp = icons ? "\uf10c" : "○";
  const lastBranch = isConsole ? "└─ " : "╰─ ";
  const stageDoneMark = isConsole ? "■" : done;
  const ruleCorner = isConsole ? "─" : "╭─";
  const sep = icons ? " \ue0b1 " : " │ ";
  const sumMark = isConsole ? "" : "∑ ";
  const ellipsis = "…";
  const bracketed = !nerd;
  const powerline = nerd;
  const beadBars = isConsole;
  return {
    isConsole,
    nerd,
    nerdFontLoaded,
    done,
    failed,
    runningMark,
    spinner,
    waiting,
    stageCur,
    stageUp,
    lastBranch,
    stageDoneMark,
    ruleCorner,
    sep,
    sumMark,
    ellipsis,
    bracketed,
    powerline,
    beadBars,
  };
}

function buildIgnoredFailureSet(list: unknown): Set<string> {
  const out = new Set<string>();
  for (const item of Array.isArray(list) ? list : []) {
    const raw = String(item ?? "").trim();
    if (raw) out.add(raw);
    const clean = normalizeIgnoredFailureToken(raw);
    if (clean) out.add(clean);
  }
  return out;
}

export function buildSimulatedScene(
  cfg: Partial<BootvineConfig>,
  meta: CompatMeta = {},
  hardwareTier?: string,
  nerdFontLoaded = true
): TuiScene {
  const tier = computeEffectiveTier(cfg, hardwareTier);
  const nowSec = 17.8;
  const g = resolveSceneGlyphs(cfg, nowSec * 1000, nerdFontLoaded);

  const hostLabel = (cfg.custom_host || "").trim() || meta.host_label || "OnePlus 13";
  const sysLabel = (cfg.custom_system || "").trim() || meta.rom_label || "ColorOS 16";
  const kernelLabel = formatKernelLabel(meta.kernel_release, cfg.hide_kernel_suffix !== false);

  const stage1 = {
    label: "Initrd",
    tookText: "9.4s",
    unitsText: tier === "basic" ? "14 units" : "28 units",
    failedCount: 0,
    running: false,
  };
  const stage2 = {
    label: "Stage 2",
    elapsedText: "8.4s",
  };

  const treeRows: SceneTreeRow[] = [];
  if (tier === "basic") {
    treeRows.push({
      prefix: "   ├─ ",
      role: "done_unit",
      name: "servicemanager",
      kind: "socket",
      desc: "/system/bin/servicemanager",
      elapsedMs: 0,
    });
    treeRows.push({
      prefix: "   ├─ ",
      role: "done_unit",
      name: "surfaceflinger",
      kind: "service",
      desc: "Display compositor",
      elapsedMs: 0,
    });
    treeRows.push({
      prefix: "   ├─ ",
      role: "running_unit",
      name: "bootanim",
      kind: "service",
      desc: "Graphics & surface sync",
      elapsedMs: 4120,
    });
  } else {
    treeRows.push({
      prefix: "   ├─ ",
      role: "reached_stage",
      name: "phase-100.target",
      kind: "target",
      desc: "Bootstrap & Package Manager",
      elapsedMs: 0,
    });
    treeRows.push({
      prefix: "   ├─ ",
      role: "current_stage",
      name: "phase-200.target",
      kind: "target",
      desc: "Core & System Services",
      elapsedMs: 0,
    });
    treeRows.push({
      prefix: "   │  ├─ ",
      role: "done_unit",
      name: "ActivityManagerService",
      kind: "service",
      desc: "Activity & process lifecycle",
      elapsedMs: 0,
    });
    treeRows.push({
      prefix: "   │  ├─ ",
      role: "running_unit",
      name: tier === "full" ? "APK & APEX Package Scan" : "PackageManagerService",
      kind: tier === "full" ? "scope" : "service",
      desc: "/system, /product, /data/app",
      elapsedMs: 1420,
    });
    if (cfg.show_root_modules !== false) {
      treeRows.push({
        prefix: "   │  ├─ ",
        role: "done_unit",
        name: "ksu.post-fs-data",
        kind: "slice",
        desc: "zygisk_next, shamiko",
        elapsedMs: 0,
      });
    }
    treeRows.push({
      prefix: `   │  ${g.lastBranch}`,
      role: "waiting_unit",
      name: "WindowManagerService",
      kind: "service",
      desc: "Display & input compositor",
      elapsedMs: 0,
    });
  }

  const extraList = Array.isArray(cfg.extra_daemons) ? cfg.extra_daemons : [];
  extraList.slice(0, 2).forEach((d) => {
    const name = String(d || "").trim();
    if (name) {
      treeRows.push({
        prefix: "   ├─ ",
        role: "done_unit",
        name,
        kind: inferUnitKind(name, false),
        desc: "custom extra_daemons",
        elapsedMs: 0,
      });
    }
  });

  treeRows.push({
    prefix: `   ${g.lastBranch}`,
    role: "upcoming_stage",
    name: "boot-done.target",
    kind: "target",
    desc: "Android Boot Completed",
    elapsedMs: 0,
  });

  const ignored = buildIgnoredFailureSet(cfg.ignored_failures);
  const candidateFailures: SceneFailure[] = [
    {
      name: "vendor.qti.dsp-hal",
      reason: "exited with status 1",
      logs: ["ERROR! service 'vendor.dsp-hal' (pid 1048) exited"],
    },
    {
      name: "wifisar",
      reason: "exit code 255",
      logs: ["[WARN] wifisar exited while probing SAR table"],
    },
  ];
  const failures = candidateFailures.filter((f) => !ignored.has(f.name));

  const hideMs = Number(cfg.hide_shorter_ms) || 0;
  const maxRuns = Math.max(1, Math.min(12, Number(cfg.max_timeline_runs) || 5));

  const milestones: SceneMilestone[] = [
    {
      label: `${stage1.label} (${stage1.unitsText})`,
      fromSec: 0,
      toSec: 9.4,
    },
  ];

  const finishedPool: SceneFinishedRun[] = [
    { label: "Mount Partitions (fstab)", fromSec: 2.2, toSec: 3.6, durMs: 1400 },
    { label: "SurfaceFlinger Init", fromSec: 3.3, toSec: 4.2, durMs: 900 },
    { label: "Zygote64 Preload", fromSec: 4.3, toSec: 8.2, durMs: 3900 },
    ...(cfg.show_root_modules !== false
      ? [{ label: "ksu.post-fs-data", fromSec: 1.5, toSec: 1.99, durMs: 490 }]
      : []),
    { label: "SystemUI Boot Ready", fromSec: 12.8, toSec: 13.34, durMs: 540 },
    { label: "dex2oat Background", fromSec: 11.2, toSec: 11.51, durMs: 310 },
  ];
  const finishedCandidates = finishedPool.filter((item) => item.durMs >= hideMs);

  const runningRuns: SceneRunningRun[] =
    tier === "basic"
      ? [{ label: "bootanim", queuedSec: 13.2, sinceSec: 13.68 }]
      : [
          {
            label: tier === "full" ? "APK & APEX Package Scan" : "PackageManagerService",
            queuedSec: 15.8,
            sinceSec: 16.38,
          },
        ];

  return {
    ...g,
    hostLabel,
    sysLabel,
    kernelLabel,
    nowSec,
    stage1EndSec: 9.4,
    hideMs,
    maxRuns,
    stage1,
    stage2,
    treeRows,
    failures: cfg.show_failures ? failures : [],
    milestones,
    finishedCandidates,
    runningRuns,
    footerCounts: {
      done: 38,
      running: 2,
      waiting: 4,
      failed: failures.length,
    },
    tier,
  };
}

interface NormalizedSnapshotNode {
  label: string;
  unit: string;
  stage: "stage1" | "stage2";
  parent: string;
  isRootModule: boolean;
  failed: boolean;
  startMs: number;
  finishMs: number;
  durMs: number;
  reason: string;
  evidence: string;
  source: string;
}

export function buildSnapshotScene(
  cfg: Partial<BootvineConfig>,
  rep: BootReport,
  atMs: number,
  meta: CompatMeta = {},
  hardwareTier?: string,
  nerdFontLoaded = true
): TuiScene {
  const tier = computeEffectiveTier(cfg, hardwareTier);

  const hostLabel = (cfg.custom_host || "").trim() || rep.host || meta.host_label || "OnePlus 13";
  const sysLabel = (cfg.custom_system || "").trim() || rep.system || meta.rom_label || "ColorOS 16";
  const rawKernel = String(rep.kernel || meta.kernel_release || "").replace(/^Linux\s+/i, "");
  const kernelLabel = formatKernelLabel(rawKernel, cfg.hide_kernel_suffix !== false);

  const totalMs = Math.max(1000, Number(rep.total_ms) || 18000);
  const clampedMs = Math.max(0, Math.min(totalMs, Number(atMs) || 0));
  const g = resolveSceneGlyphs(cfg, clampedMs, nerdFontLoaded);
  const nowSec = clampedMs / 1000;
  const rawStage1Ms = Number(rep.stage1_ms);
  const stage1EndMs = Math.max(
    0,
    Math.min(
      totalMs,
      Number.isFinite(rawStage1Ms) && rawStage1Ms > 0 ? rawStage1Ms : Math.round(totalMs * 0.5)
    )
  );
  const stage1EndSec = stage1EndMs / 1000;
  const inStage1 = clampedMs < stage1EndMs;
  const isFinalSummary = clampedMs >= totalMs - 55;

  const ignoredSet = buildIgnoredFailureSet(cfg.ignored_failures);
  const isIgnoredFailure = (n: { failed?: boolean; label?: string; unit?: string }): boolean => {
    if (!n.failed || ignoredSet.size === 0) return false;
    const label = String(n.label || "").trim();
    const unit = String(n.unit || "").trim();
    const bareUnit = normalizeIgnoredFailureToken(unit);
    return (
      (label !== "" && ignoredSet.has(label)) ||
      (unit !== "" && ignoredSet.has(unit)) ||
      (bareUnit !== "" && ignoredSet.has(bareUnit))
    );
  };

  const rawNodes = Array.isArray(rep.nodes) ? rep.nodes : [];
  const filtered: NormalizedSnapshotNode[] = [];
  for (const n of rawNodes) {
    if (!n) continue;
    if (cfg.show_root_modules === false && n.is_root_module) continue;
    if (isIgnoredFailure(n)) continue;
    const startMs = Math.max(0, Number(n.started_ms) || 0);
    const rawDur = Math.max(0, Number(n.duration_ms) || 0);
    const parsedEnd = Number(n.finished_ms);
    const finishMs = Math.max(startMs, Number.isFinite(parsedEnd) ? parsedEnd : startMs + rawDur);
    filtered.push({
      label: String(n.label || n.unit || "unit"),
      unit: String(n.unit || n.label || "unit"),
      stage: n.stage === "stage1" ? "stage1" : "stage2",
      parent: String(n.parent || (n.stage === "stage1" ? "stage1.target" : "stage2.target")),
      isRootModule: Boolean(n.is_root_module),
      failed: Boolean(n.failed),
      startMs,
      finishMs,
      durMs: Math.max(0, finishMs - startMs),
      reason: n.failure_reason ? String(n.failure_reason) : "failed",
      evidence: n.evidence ? String(n.evidence) : "",
      source: n.source ? String(n.source) : "",
    });
  }

  const doneNodes: NormalizedSnapshotNode[] = [];
  const failNodes: NormalizedSnapshotNode[] = [];
  const runNodes: NormalizedSnapshotNode[] = [];
  const waitNodes: NormalizedSnapshotNode[] = [];

  for (const item of filtered) {
    if (item.finishMs <= clampedMs && !item.failed) {
      doneNodes.push(item);
    } else if (item.finishMs <= clampedMs && item.failed) {
      failNodes.push(item);
    } else if (item.startMs <= clampedMs && item.finishMs > clampedMs) {
      runNodes.push(item);
    } else {
      waitNodes.push(item);
    }
  }

  const s1DoneCount = doneNodes.filter((n) => n.stage === "stage1").length;
  const s1FailedCount = failNodes.filter((n) => n.stage === "stage1").length;
  const stage1 = {
    label: "Initrd",
    tookText: `${(inStage1 ? nowSec : stage1EndSec).toFixed(1)}s`,
    unitsText: s1DoneCount === 1 ? "1 unit" : `${s1DoneCount} units`,
    failedCount: s1FailedCount,
    running: inStage1,
  };
  const stage2 = inStage1
    ? {
        label: "Initrd",
        elapsedText: `${nowSec.toFixed(1)}s`,
      }
    : {
        label: "Stage 2",
        elapsedText: `${Math.max(0, (clampedMs - stage1EndMs) / 1000).toFixed(1)}s`,
      };

  const keepFinishedMs = Math.max(0, cfg.keep_finished_ms ?? 1600);
  const activeStage = inStage1 ? "stage1" : "stage2";
  const hasStage2 = filtered.some((n) => n.stage === "stage2");
  const treeStage = isFinalSummary && hasStage2 ? "stage2" : activeStage;

  const groups = new Map<
    string,
    {
      parent: string;
      all: NormalizedSnapshotNode[];
      visible: Array<{ role: TreeRowRole; item: NormalizedSnapshotNode; elapsedMs: number }>;
    }
  >();
  let waitingBudget = 4;
  const sortedForTree = [...filtered].sort((a, b) => a.startMs - b.startMs);

  for (const item of sortedForTree) {
    const isRunning = item.startMs <= clampedMs && item.finishMs > clampedMs;
    const isDone = item.finishMs <= clampedMs && !item.failed;
    const isWait = item.startMs > clampedMs;
    const recentlyDone = isDone && (isFinalSummary || clampedMs - item.finishMs <= keepFinishedMs);

    const relevant = item.stage === treeStage || isRunning || (!isFinalSummary && recentlyDone);
    if (!relevant) continue;

    let group = groups.get(item.parent);
    if (!group) {
      group = { parent: item.parent, all: [], visible: [] };
      groups.set(item.parent, group);
    }
    group.all.push(item);

    if (isRunning) {
      group.visible.push({
        role: "running_unit",
        item,
        elapsedMs: Math.max(0, clampedMs - item.startMs),
      });
    } else if (item.failed && item.finishMs <= clampedMs) {
      group.visible.push({ role: "failed_unit", item, elapsedMs: 0 });
    } else if (recentlyDone) {
      group.visible.push({
        role: "done_unit",
        item,
        elapsedMs: 0,
      });
    } else if (isWait && item.stage === treeStage && waitingBudget > 0) {
      waitingBudget -= 1;
      group.visible.push({
        role: "waiting_unit",
        item,
        elapsedMs: 0,
      });
    }
  }

  const treeRows: SceneTreeRow[] = [];
  let currentStageFound = false;
  for (const group of groups.values()) {
    const hasRunning = group.all.some((it) => it.startMs <= clampedMs && it.finishMs > clampedMs);
    const allFinished = group.all.every((it) => it.finishMs <= clampedMs);
    if (group.visible.length === 0) continue;

    // Only a top-level target is a stage. A service/scope with children is
    // still a unit, and retains its kind tag and unit marker.
    const kind = inferUnitKind(group.parent, false);
    let role: TreeRowRole;
    if (kind === "target") {
      role = allFinished ? "reached_stage" : currentStageFound ? "upcoming_stage" : "current_stage";
      if (role === "current_stage") currentStageFound = true;
    } else {
      role = hasRunning ? "running_unit" : allFinished ? "done_unit" : "waiting_unit";
    }

    treeRows.push({
      prefix: "   ├─ ",
      role,
      name: group.parent,
      kind,
      desc: `${group.all.length} unit${group.all.length === 1 ? "" : "s"}`,
      elapsedMs: 0,
    });

    group.visible.forEach((entry, idx) => {
      const isLastChild = idx === group.visible.length - 1;
      treeRows.push({
        prefix: isLastChild ? `   │  ${g.lastBranch}` : "   │  ├─ ",
        role: entry.role,
        name: entry.item.label,
        kind: inferUnitKind(entry.item.unit, entry.item.isRootModule),
        desc: entry.item.evidence || entry.item.source,
        elapsedMs: entry.elapsedMs,
      });
    });
  }

  treeRows.push({
    prefix: `   ${g.lastBranch}`,
    role: isFinalSummary ? "reached_stage" : "upcoming_stage",
    name: "boot-done.target",
    kind: "target",
    desc: "Android Boot Completed",
    elapsedMs: 0,
  });

  const failures: SceneFailure[] = cfg.show_failures
    ? failNodes.map((item) => ({
        name: item.label,
        reason: item.reason,
        logs: item.evidence ? [item.evidence] : [],
      }))
    : [];

  const hideMs = Number(cfg.hide_shorter_ms) || 0;
  const maxRuns = Math.max(1, Math.min(12, Number(cfg.max_timeline_runs) || 5));

  const milestones: SceneMilestone[] = inStage1
    ? []
    : [{ label: `${stage1.label} (${stage1.unitsText})`, fromSec: 0, toSec: stage1EndSec }];

  const finishedCandidates: SceneFinishedRun[] = [...doneNodes, ...failNodes]
    .filter((item) => item.durMs >= hideMs)
    .map((item) => ({
      label: item.label,
      fromSec: item.startMs / 1000,
      toSec: item.finishMs / 1000,
      durMs: item.durMs,
      failed: item.failed,
    }));

  const runningRuns: SceneRunningRun[] = runNodes.map((item) => ({
    label: item.label,
    queuedSec: Math.max(0, (item.startMs - 120) / 1000),
    sinceSec: item.startMs / 1000,
  }));

  return {
    ...g,
    hostLabel,
    sysLabel,
    kernelLabel,
    nowSec,
    stage1EndSec,
    hideMs,
    maxRuns,
    stage1,
    stage2,
    treeRows,
    failures,
    milestones,
    finishedCandidates,
    runningRuns,
    footerCounts: {
      done: doneNodes.length,
      running: runNodes.length,
      waiting: waitNodes.length,
      failed: failNodes.length,
    },
    tier,
  };
}

export interface MiniChildEntry {
  row: SceneTreeRow;
  origIdx: number;
}

export function curateMiniBlockChildren(
  children: readonly MiniChildEntry[],
  limit: number,
  showRootModules?: boolean
): MiniChildEntry[] {
  if (limit <= 0 || !Array.isArray(children) || children.length === 0) return [];
  if (children.length <= limit) return children.slice();

  const chosen: number[] = [];
  const picked = new Set<number>();
  const isRootMod = (r: SceneTreeRow) =>
    r.kind === "module" ||
    r.kind === "slice" ||
    /^(?:mod:|ksu\.)|magisk|apatch/i.test(String(r.name || "")) ||
    /zygisk|shamiko/i.test(String(r.desc || ""));

  const pickOne = (pred: (r: SceneTreeRow) => boolean) => {
    if (chosen.length >= limit) return false;
    for (let i = 0; i < children.length; i += 1) {
      if (picked.has(i)) continue;
      if (pred(children[i].row)) {
        picked.add(i);
        chosen.push(i);
        return true;
      }
    }
    return false;
  };

  const pickMany = (pred: (r: SceneTreeRow) => boolean) => {
    for (let i = 0; i < children.length && chosen.length < limit; i += 1) {
      if (picked.has(i)) continue;
      if (pred(children[i].row)) {
        picked.add(i);
        chosen.push(i);
      }
    }
  };

  pickOne((r) => r.role === "running_unit");
  if (showRootModules !== false) {
    pickOne(isRootMod);
  }
  pickOne((r) => r.role === "done_unit");
  pickOne((r) => r.role === "waiting_unit");

  pickMany((r) => r.role === "running_unit");
  if (showRootModules !== false) {
    pickMany(isRootMod);
  }
  pickMany((r) => r.role === "done_unit");
  pickMany(() => true);

  chosen.sort((a, b) => a - b);
  return chosen.map((idx) => children[idx]);
}

export function selectMiniTreeRows(
  treeRows: readonly SceneTreeRow[],
  maxItems: number,
  showRootModules?: boolean,
  lastBranch?: string
): SceneTreeRow[] {
  const src = Array.isArray(treeRows) ? treeRows : [];
  if (maxItems <= 0 || src.length === 0) return [];
  if (src.length <= maxItems) {
    return src.slice();
  }

  const isDepth2 = (row: SceneTreeRow) => /^   (?:│  |   )/.test(String((row && row.prefix) || ""));
  const blocks: Array<{
    blockIdx: number;
    parent: SceneTreeRow;
    origIdx: number;
    children: MiniChildEntry[];
  }> = [];
  for (let i = 0; i < src.length; i += 1) {
    const row = src[i];
    if (isDepth2(row) && blocks.length > 0) {
      blocks[blocks.length - 1].children.push({ row, origIdx: i });
    } else {
      blocks.push({
        blockIdx: blocks.length,
        parent: row,
        origIdx: i,
        children: [],
      });
    }
  }

  const blockIsActive = (b: (typeof blocks)[number]) =>
    b.parent.role === "current_stage" ||
    b.parent.role === "running_unit" ||
    b.children.some((c) => c.row.role === "running_unit");

  let primaryIdx = -1;
  let bestActiveChildren = -1;
  for (let i = 0; i < blocks.length; i += 1) {
    const b = blocks[i];
    if (b.children.length > 0 && blockIsActive(b) && b.children.length > bestActiveChildren) {
      bestActiveChildren = b.children.length;
      primaryIdx = i;
    }
  }
  if (primaryIdx < 0) {
    primaryIdx = blocks.findIndex((b) => b.children.length > 0);
  }
  if (primaryIdx < 0) {
    primaryIdx = blocks.findIndex((b) => blockIsActive(b));
  }
  if (primaryIdx < 0) {
    primaryIdx = 0;
  }

  const selectedByBlock = new Map<number, MiniChildEntry[]>();
  let usedRows = 0;

  const reserveBlock = (bIdx: number) => {
    if (bIdx < 0 || bIdx >= blocks.length || selectedByBlock.has(bIdx)) return false;
    if (usedRows >= maxItems) return false;
    selectedByBlock.set(bIdx, []);
    usedRows += 1;
    return true;
  };

  reserveBlock(primaryIdx);
  if (maxItems >= 4 && primaryIdx < blocks.length - 1) {
    reserveBlock(blocks.length - 1);
  }
  if (maxItems >= 6 && primaryIdx > 0) {
    const leadTargetIdx = blocks.findIndex(
      (b, idx) => idx < primaryIdx && b.parent.kind === "target"
    );
    reserveBlock(leadTargetIdx >= 0 ? leadTargetIdx : 0);
  }

  const addChildrenForBlock = (bIdx: number) => {
    if (!selectedByBlock.has(bIdx) || usedRows >= maxItems) return;
    const existing = selectedByBlock.get(bIdx) || [];
    const block = blocks[bIdx];
    if (existing.length >= block.children.length) return;
    const pickedOrig = new Set(existing.map((c) => c.origIdx));
    const remainingPool = block.children.filter((c) => !pickedOrig.has(c.origIdx));
    const addCount = Math.min(maxItems - usedRows, remainingPool.length);
    if (addCount <= 0) return;
    const curated = curateMiniBlockChildren(remainingPool, addCount, showRootModules);
    const merged = [...existing, ...curated].sort((a, b) => a.origIdx - b.origIdx);
    selectedByBlock.set(bIdx, merged);
    usedRows += curated.length;
  };

  addChildrenForBlock(primaryIdx);

  if (usedRows < maxItems) {
    const candidateOrder: number[] = [];
    blocks.forEach((b, idx) => {
      if (!selectedByBlock.has(idx) && blockIsActive(b)) candidateOrder.push(idx);
    });
    blocks.forEach((b, idx) => {
      if (!selectedByBlock.has(idx) && !blockIsActive(b) && b.children.length > 0) {
        candidateOrder.push(idx);
      }
    });
    blocks.forEach((b, idx) => {
      if (!selectedByBlock.has(idx) && !blockIsActive(b) && b.children.length === 0) {
        candidateOrder.push(idx);
      }
    });

    for (const cIdx of candidateOrder) {
      if (usedRows >= maxItems) break;
      if (reserveBlock(cIdx)) {
        addChildrenForBlock(cIdx);
      }
    }
  }

  if (usedRows < maxItems) {
    for (const bIdx of selectedByBlock.keys()) {
      if (usedRows >= maxItems) break;
      addChildrenForBlock(bIdx);
    }
  }

  const branchEnd = lastBranch || "╰─ ";
  const orderedBlockIndices = Array.from(selectedByBlock.keys()).sort((a, b) => a - b);
  const out: SceneTreeRow[] = [];

  orderedBlockIndices.forEach((bIdx, groupPos) => {
    const isLastGroup = groupPos === orderedBlockIndices.length - 1;
    const block = blocks[bIdx];
    const children = selectedByBlock.get(bIdx) || [];

    out.push({
      ...block.parent,
      prefix: isLastGroup ? `   ${branchEnd}` : "   ├─ ",
    });

    const childStem = isLastGroup ? "      " : "   │  ";
    children.forEach((child, childPos) => {
      const isLastChild = childPos === children.length - 1;
      out.push({
        ...child.row,
        prefix: isLastChild ? `${childStem}${branchEnd}` : `${childStem}├─ `,
      });
    });
  });

  return out;
}
