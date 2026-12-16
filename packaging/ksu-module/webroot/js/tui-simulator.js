(() => {
  "use strict";

  const UI = (window.BootvineUI = window.BootvineUI || {});
  const { state, bridge, theme } = UI;

  const TEXT_ROW_HEIGHT = 1;
  const RULED_ROW_HEIGHT = 2;
  const PANEL_MINIMUM_HEIGHT = 4;
  const MIN_TIMELINE_HEIGHT = RULED_ROW_HEIGHT + PANEL_MINIMUM_HEIGHT;
  const PINNED_TIMELINE_MIN_HEIGHT = RULED_ROW_HEIGHT + TEXT_ROW_HEIGHT;
  const ANNOTATION_COLUMN_WIDTH = 9;
  const COLUMN_GAP_WIDTH = 1;
  const TIMELINE_LABEL_WIDTH = 28;
  const AXIS_STEPS_SEC = [1, 2, 5, 10, 15, 30, 60];

  let canvasEl = null;
  let stageEl = null;
  let bezelEl = null;
  let backdropEl = null;
  let miniDockEl = null;
  let miniBezelEl = null;
  let miniBackdropEl = null;
  let miniCanvasEl = null;
  let miniBoundPanel = null;
  let miniScrollRafId = 0;
  let miniClassObserver = null;
  let wallpaperBlobUrl = "";
  let wallpaperProbePromise = null;
  let resizeObserver = null;
  let lastResMenuKey = "";
  let simSessionRes = "";
  let fadeAnimId = 0;
  let fadeHoldTimer = 0;
  let marginHighlightUntil = 0;
  let marginClearTimer = 0;
  let syncRafId = 0;
  let lastLayoutSummary = null;
  let lastMiniRenderPayload = null;
  let miniDockVisible = false;
  let simSceneMode = "demo";
  let simScrubMs = 18000;
  let lastSnapshotReportKey = "";
  let nerdFontLoadPromise = null;
  let nerdFontLoaded = false;

  const FONT_STACK =
    '"JetBrains Mono", "Fira Code", "Cascadia Mono", "SFMono-Regular", ui-monospace, Consolas, monospace';
  let activeFontStack = FONT_STACK;

  const supportsAspectRatio =
    typeof CSS !== "undefined" &&
    typeof CSS.supports === "function" &&
    CSS.supports("aspect-ratio", "1 / 1");

  function parseDisplayResolution(raw) {
    const str = String(raw || "");
    const match = str.match(/(\d{3,4})\s*[x×]\s*(\d{3,4})/i);
    if (!match) {
      return { width: 1080, height: 2376 };
    }
    const w = Math.max(320, Math.min(4096, Number(match[1]) || 1080));
    const h = Math.max(320, Math.min(4096, Number(match[2]) || 2376));
    return { width: w, height: h };
  }

  function normalizeResToken(raw) {
    const m = String(raw || "").match(/(\d{3,4})\s*[x×]\s*(\d{3,4})/i);
    return m ? `${Number(m[1])}x${Number(m[2])}` : "";
  }

  function canonicalResToken(raw) {
    const m = String(raw || "").match(/(\d{3,4})\s*[x×]\s*(\d{3,4})/i);
    if (!m) return "";
    const a = Number(m[1]);
    const b = Number(m[2]);
    return `${Math.min(a, b)}x${Math.max(a, b)}`;
  }

  function parseNativePhysicalToken(raw) {
    const str = String(raw || "");
    const matches = str.match(/(\d{3,4})\s*[x×]\s*(\d{3,4})/gi);
    if (!matches || matches.length < 2) return "";
    return normalizeResToken(matches[1]);
  }

  function extractDeviceSupportedModes(meta) {
    const info = meta || {};
    const activeToken = normalizeResToken(info.display_resolution);
    const rawNativeToken = parseNativePhysicalToken(info.display_resolution);
    const nativeToken =
      rawNativeToken && canonicalResToken(rawNativeToken) !== canonicalResToken(activeToken)
        ? rawNativeToken
        : "";
    const seenCanon = new Set();
    const modes = [];
    const pushMode = (val) => {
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

  function resolveSelectedResolution(meta) {
    const { modes, activeToken } = extractDeviceSupportedModes(meta);
    const pref = normalizeResToken(
      state.isNativeBridge ? simSessionRes : state.uiPrefs && state.uiPrefs.simDemoRes
    );
    if (pref && modes.includes(pref)) {
      return pref;
    }
    return activeToken || modes[0] || (meta && meta.display_resolution) || "1080x2376";
  }

  function resolveOrientedSize(rawW, rawH) {
    const pref = bridge.normalizeOrientation(state.config && state.config.orientation);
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

  function hexToRgba(hex, alpha) {
    const clean = String(hex || "#000000").replace(/^#/, "");
    const full =
      clean.length === 3
        ? clean
            .split("")
            .map((c) => c + c)
            .join("")
        : clean.slice(0, 6).padEnd(6, "0");
    const r = parseInt(full.slice(0, 2), 16) || 0;
    const g = parseInt(full.slice(2, 4), 16) || 0;
    const b = parseInt(full.slice(4, 6), 16) || 0;
    return `rgba(${r}, ${g}, ${b}, ${Math.max(0, Math.min(1, alpha))})`;
  }

  function computeEffectiveColumns(width, height, targetCols) {
    const clamped = Math.max(44, Math.min(128, Number(targetCols) || 68));
    if (width <= 0 || height <= 0) return clamped;
    const aspect = width / height;
    if (aspect <= 0.75) return clamped;
    const boost = Math.min(1.62, 1.0 + (aspect - 0.75) * 0.65);
    return Math.min(168, Math.max(clamped, Math.round(clamped * boost)));
  }

  function computeSurfaceGridLayout(ctx, width, height, cfg) {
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
    ctx.font = `400 ${probeSize}px ${activeFontStack}`;
    const measured = ctx.measureText("M").width || probeSize * 0.6;
    let textSize = Math.max(1, Math.min(96, (targetCellWidth / measured) * probeSize));

    ctx.font = `400 ${textSize}px ${activeFontStack}`;
    const mWidth = ctx.measureText("M").width || textSize * 0.6;
    if (mWidth > 0.5) {
      textSize = Math.max(1, Math.min(96, textSize * (targetCellWidth / mWidth)));
    }

    const lineHeightRatio = Math.max(0.92, Math.min(1.5, (Number(cfg.line_height_percent) || 104) / 100));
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

  function computeHeightsShare(free, treeNeed, failuresNeed, timelineNeed, pinTimeline = false) {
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

  const TIER_RANK = { basic: 1, advanced: 2, full: 3 };

  function computeEffectiveTier(cfg) {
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

    const hwTier = state.currentReport?.hardware_tier;
    if (hwTier === "unsupported") return "basic";
    const hwRank = TIER_RANK[hwTier];
    if (hwRank && TIER_RANK[requested] > hwRank) {
      return hwTier;
    }
    return requested;
  }

  function truncateChars(text, maxChars) {
    const s = String(text || "");
    if (maxChars <= 0) return "";
    if (s.length <= maxChars) return s;
    if (maxChars === 1) return "…";
    return s.slice(0, maxChars - 1) + "…";
  }

  function formatKernelLabel(rawKernel, hideSuffix) {
    const k = String(rawKernel || "6.6.144-android15-8").trim();
    if (!k) return "Linux 6.6";
    if (!hideSuffix) {
      return `Linux ${k.length > 18 ? k.slice(0, 17) + "…" : k}`;
    }
    const clean = k.split("-").slice(0, 2).join("-");
    return `Linux ${clean}`;
  }

  function resolveSceneGlyphs(cfg) {
    const isConsole = (cfg.style || "kmscon") === "console";
    const nerd = !isConsole && (cfg.nerd_icons || "auto") !== "never";
    const done = isConsole ? "√" : nerd ? "✓" : "√";
    const failed = "×";
    const runningMark = isConsole ? "▶" : nerd ? "►" : "▶";
    const spinner = isConsole ? "|" : nerd ? "◐" : "|";
    const waiting = isConsole ? " " : "⏸";
    const stageCur = "◆";
    const stageUp = isConsole ? "○" : "◇";
    const lastBranch = isConsole ? "└─ " : "╰─ ";
    const stageDoneMark = isConsole ? "■" : done;
    const ruleCorner = isConsole ? "─" : "╭─";
    const sep = " │ ";
    const sumMark = isConsole ? "" : "∑ ";
    const ellipsis = "…";
    const bracketed = isConsole;
    const powerline = nerd;
    const beadBars = isConsole;
    return {
      isConsole,
      nerd,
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

  function isStageHeadingRole(role) {
    return role === "reached_stage" || role === "current_stage" || role === "upcoming_stage";
  }

  function formatUnitKindTag(kind, nerd, role = "") {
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

  function inferUnitKind(unitName, isRootModule) {
    if (isRootModule) return "slice";
    const u = String(unitName || "").trim().toLowerCase();
    if (!u) return "service";
    if (u.endsWith(".target")) return "target";
    if (u.endsWith(".mount")) return "mount";
    if (u.endsWith(".automount")) return "automount";
    if (u.endsWith(".device")) return "device";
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

  function buildSimulatedScene(cfg) {
    const meta = (state.currentReport && state.currentReport.meta) || {};
    const tier = computeEffectiveTier(cfg);
    const g = resolveSceneGlyphs(cfg);

    const hostLabel = (cfg.custom_host || "").trim() || meta.host_label || "OnePlus 13";
    const sysLabel = (cfg.custom_system || "").trim() || meta.rom_label || "ColorOS 16";
    const kernelLabel = formatKernelLabel(meta.kernel_release, cfg.hide_kernel_suffix !== false);

    const stage1 = {
      label: "Stage 1",
      tookText: "9.4s",
      unitsText: tier === "basic" ? "14 units" : "28 units",
      failedCount: 0,
      running: false,
    };
    const stage2 = {
      label: "Stage 2",
      elapsedText: "8.4s",
    };

    const treeRows = [];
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
        desc: "Bootstrap & Core Services",
        elapsedMs: 0,
      });
      treeRows.push({
        prefix: "   ├─ ",
        role: "current_stage",
        name: "phase-200.target",
        kind: "target",
        desc: "Activity & Package Manager",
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
        kind: "scope",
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
    const candidateFailures = [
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
    const failures = cfg.show_failures
      ? candidateFailures.filter((f) => !ignored.has(f.name))
      : [];

    const hideMs = Number(cfg.hide_shorter_ms) || 0;
    const maxRuns = Math.max(1, Math.min(12, Number(cfg.max_timeline_runs) || 5));

    const milestones = [
      {
        label: `Stage 1 (${stage1.unitsText})`,
        fromSec: 0,
        toSec: 9.4,
      },
    ];

    const finishedPool = [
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

    const runningRuns =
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
      nowSec: 17.8,
      stage1EndSec: 9.4,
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
        done: 38,
        running: 2,
        waiting: 4,
        failed: failures.length,
      },
      tier,
    };
  }

  function normalizeIgnoredFailureToken(raw) {
    return String(raw ?? "")
      .trim()
      .replace(/^(?:s2-)?fail-/, "")
      .replace(/\.service$/, "")
      .trim();
  }

  function buildIgnoredFailureSet(list) {
    const out = new Set();
    for (const item of Array.isArray(list) ? list : []) {
      const raw = String(item ?? "").trim();
      if (raw) out.add(raw);
      const clean = normalizeIgnoredFailureToken(raw);
      if (clean) out.add(clean);
    }
    return out;
  }

  function buildSnapshotScene(cfg, rep, atMs) {
    const meta = (state.currentReport && state.currentReport.meta) || {};
    const tier = computeEffectiveTier(cfg);
    const g = resolveSceneGlyphs(cfg);

    const hostLabel = (cfg.custom_host || "").trim() || rep.host || meta.host_label || "OnePlus 13";
    const sysLabel = (cfg.custom_system || "").trim() || rep.system || meta.rom_label || "ColorOS 16";
    const rawKernel = String(rep.kernel || meta.kernel_release || "").replace(/^Linux\s+/i, "");
    const kernelLabel = formatKernelLabel(rawKernel, cfg.hide_kernel_suffix !== false);

    const totalMs = Math.max(1000, Number(rep.total_ms) || 18000);
    const clampedMs = Math.max(0, Math.min(totalMs, Number(atMs) || 0));
    const nowSec = clampedMs / 1000;
    const rawStage1Ms = Number(rep.stage1_ms);
    const stage1EndMs = Math.max(
      0,
      Math.min(totalMs, Number.isFinite(rawStage1Ms) && rawStage1Ms > 0 ? rawStage1Ms : Math.round(totalMs * 0.5))
    );
    const stage1EndSec = stage1EndMs / 1000;
    const inStage1 = clampedMs < stage1EndMs;
    const isFinalSummary = clampedMs >= totalMs - 55;

    const ignoredSet = buildIgnoredFailureSet(cfg.ignored_failures);
    const isIgnoredFailure = (n) => {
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
    const filtered = [];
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

    const doneNodes = [];
    const failNodes = [];
    const runNodes = [];
    const waitNodes = [];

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

    const s1TotalCount = filtered.filter((n) => n.stage === "stage1").length;
    const s1FailedCount = failNodes.filter((n) => n.stage === "stage1").length;
    const stage1 = {
      label: "Stage 1",
      tookText: `${(inStage1 ? nowSec : stage1EndSec).toFixed(1)}s`,
      unitsText: `${s1TotalCount} units`,
      failedCount: s1FailedCount,
      running: inStage1,
    };
    const stage2 = inStage1
      ? {
          label: "Stage 1",
          elapsedText: `${nowSec.toFixed(1)}s`,
        }
      : {
          label: "Stage 2",
          elapsedText: `${Math.max(0, (clampedMs - stage1EndMs) / 1000).toFixed(1)}s`,
        };

    const keepFinishedMs = Math.max(0, Number(cfg.keep_finished_ms) || 1600);
    const activeStage = inStage1 ? "stage1" : "stage2";
    const hasStage2 = filtered.some((n) => n.stage === "stage2");
    const treeStage = isFinalSummary && hasStage2 ? "stage2" : activeStage;

    const groups = new Map();
    let waitingBudget = 4;
    const sortedForTree = [...filtered].sort((a, b) => a.startMs - b.startMs);

    for (const item of sortedForTree) {
      const isRunning = item.startMs <= clampedMs && item.finishMs > clampedMs;
      const isDone = item.finishMs <= clampedMs && !item.failed;
      const isWait = item.startMs > clampedMs;
      const recentlyDone = isDone && (isFinalSummary || clampedMs - item.finishMs <= keepFinishedMs);

      const relevant =
        item.stage === treeStage || isRunning || (!isFinalSummary && recentlyDone);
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

    const treeRows = [];
    for (const group of groups.values()) {
      const hasRunning = group.all.some((it) => it.startMs <= clampedMs && it.finishMs > clampedMs);
      const allFinished =
        group.all.length > 0 && group.all.every((it) => it.finishMs <= clampedMs);
      const stageRole = hasRunning
        ? "current_stage"
        : allFinished
        ? "reached_stage"
        : "upcoming_stage";

      if (group.visible.length === 0 && !allFinished) continue;

      treeRows.push({
        prefix: "   ├─ ",
        role: stageRole,
        name: group.parent,
        kind: inferUnitKind(group.parent, false),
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

    const failures = cfg.show_failures
      ? failNodes.map((item) => ({
          name: item.label,
          reason: item.reason,
          logs: item.evidence ? [item.evidence] : [],
        }))
      : [];

    const hideMs = Number(cfg.hide_shorter_ms) || 0;
    const maxRuns = Math.max(1, Math.min(12, Number(cfg.max_timeline_runs) || 5));

    const milestones =
      clampedMs > 0
        ? [
            {
              label: `Stage 1 (${stage1.unitsText})`,
              fromSec: 0,
              toSec: Math.min(nowSec, stage1EndSec),
            },
          ]
        : [];

    const finishedCandidates = doneNodes
      .filter((item) => item.durMs >= hideMs)
      .map((item) => ({
        label: item.label,
        fromSec: item.startMs / 1000,
        toSec: item.finishMs / 1000,
        durMs: item.durMs,
      }));

    const runningRuns = runNodes.map((item) => ({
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

  function rowCenterY(layout, rowIdx) {
    return layout.originY + (rowIdx + 0.5) * layout.cellH;
  }

  function drawPowerlineHeader(ctx, layout, pal, scene) {
    const { originX, cols, cellW, cellH, textSize } = layout;
    const yTop = layout.originY;
    const midY = rowCenterY(layout, 0);
    const clockText = `${scene.nowSec.toFixed(1)}s`;
    const rightBound = originX + cols * cellW;
    const arrowW = scene.powerline ? Math.max(6, Math.round(cellH * 0.44)) : Math.round(cellW * 1.1);

    ctx.font = `700 ${Math.round(textSize * 0.94)}px ${activeFontStack}`;
    ctx.textBaseline = "middle";

    const maxSegArea = Math.max(
      cellW * 16,
      rightBound - originX - (ANNOTATION_COLUMN_WIDTH + 1) * cellW
    );
    const segments = [
      { text: scene.hostLabel, bg: pal.primary, fg: pal.segText },
      { text: scene.sysLabel, bg: pal.secondary, fg: pal.segText },
      { text: scene.kernelLabel, bg: pal.teal, fg: pal.segText },
    ];

    let curX = originX;
    if (scene.powerline) {
      segments.forEach((seg, idx) => {
        const remaining = maxSegArea - (curX - originX);
        if (remaining < cellW * 4) return;
        const maxChars = Math.max(3, Math.floor((remaining - arrowW * 2) / cellW) - 1);
        const label = " " + truncateChars(seg.text, maxChars) + " ";
        const segW = Math.min(remaining, Math.max(cellW * 3, Math.ceil(ctx.measureText(label).width)));

        ctx.fillStyle = seg.bg;
        ctx.fillRect(curX, yTop, segW, cellH);

        ctx.fillStyle = seg.fg;
        ctx.fillText(label, curX, midY);

        const tipX = curX + segW + arrowW;
        const nextRemaining = maxSegArea - (curX + segW + arrowW - originX);
        const nextBg =
          idx + 1 < segments.length && nextRemaining >= cellW * 4
            ? segments[idx + 1].bg
            : null;
        if (nextBg) {
          ctx.fillStyle = nextBg;
          ctx.fillRect(curX + segW, yTop, arrowW + 1, cellH);
        }
        ctx.fillStyle = seg.bg;
        ctx.beginPath();
        ctx.moveTo(curX + segW, yTop);
        ctx.lineTo(tipX, midY);
        ctx.lineTo(curX + segW, yTop + cellH);
        ctx.closePath();
        ctx.fill();

        curX += segW + arrowW;
      });
    } else {
      const divider = " │ ";
      const rawPlain = `${scene.hostLabel}${divider}${scene.sysLabel}${divider}${scene.kernelLabel}`;
      const maxCols = Math.max(12, Math.floor(maxSegArea / cellW));
      const parts = truncateChars(rawPlain, maxCols).split(divider);
      parts.forEach((part, idx) => {
        if (idx > 0) {
          ctx.font = `500 ${Math.round(textSize * 0.94)}px ${activeFontStack}`;
          ctx.fillStyle = pal.muted;
          ctx.fillText(divider, curX, midY);
          curX += ctx.measureText(divider).width;
        }
        ctx.font = `${idx === 0 ? 700 : 500} ${Math.round(textSize * 0.94)}px ${activeFontStack}`;
        ctx.fillStyle = pal.fg;
        ctx.fillText(part, curX, midY);
        curX += ctx.measureText(part).width;
      });
    }

    ctx.fillStyle = pal.fg;
    ctx.font = `700 ${Math.round(textSize * 0.94)}px ${activeFontStack}`;
    const clockW = ctx.measureText(clockText).width;
    ctx.fillText(clockText, rightBound - clockW, midY);
  }

  function drawStagesSummary(ctx, layout, pal, scene, rowIdx) {
    const { originX, cols, cellW, textSize } = layout;
    const cy = rowCenterY(layout, rowIdx);
    const maxX = originX + cols * cellW;
    ctx.font = `500 ${Math.round(textSize * 0.92)}px ${activeFontStack}`;
    ctx.textBaseline = "middle";

    const statusSpan = scene.stage1.running
      ? { text: `${scene.runningMark} running ${scene.stage1.tookText}`, color: pal.warn }
      : { text: `${scene.stageDoneMark} done in ${scene.stage1.tookText}`, color: pal.ok };

    const spans = [
      { text: "├─ ", color: pal.muted },
      { text: scene.stage1.label.padEnd(ANNOTATION_COLUMN_WIDTH, " "), color: pal.soft },
      statusSpan,
      { text: `${scene.sep}${scene.stage1.unitsText}`, color: pal.muted },
    ];
    let x = originX;
    for (const sp of spans) {
      if (x >= maxX) break;
      ctx.fillStyle = sp.color;
      ctx.fillText(sp.text, x, cy);
      x += ctx.measureText(sp.text).width;
    }
  }

  function formatTreeMarker(scene, role, pal) {
    const wrap = (ch) => (scene.bracketed ? `[${ch}] ` : `${ch} `);
    switch (role) {
      case "reached_stage":
        return { text: `${scene.done} `, color: pal.ok };
      case "current_stage":
        return { text: `${scene.stageCur} `, color: pal.secondary };
      case "upcoming_stage":
        return { text: `${scene.stageUp} `, color: pal.accent };
      case "running_unit":
        return { text: wrap(scene.spinner), color: pal.warn };
      case "waiting_unit":
        return { text: wrap(scene.waiting), color: pal.primary };
      default:
        return { text: wrap(scene.done), color: pal.ok };
    }
  }

  function getTreeLabelStyle(role, pal) {
    switch (role) {
      case "reached_stage":
        return { color: pal.ok, bold: false };
      case "current_stage":
        return { color: pal.secondary, bold: true };
      case "upcoming_stage":
        return { color: pal.accent, bold: false };
      case "running_unit":
        return { color: pal.fg, bold: false };
      case "waiting_unit":
        return { color: pal.soft, bold: false };
      default:
        return { color: pal.muted, bold: false };
    }
  }

  function drawFallbackNerdKindIcon(ctx, code, x, cy, cellW, textSize, color) {
    const s = Math.max(6, Math.min(cellW * 1.2, textSize * 0.66));
    const cx = x + Math.min(cellW * 0.64, s * 0.54);
    const lw = Math.max(1.1, s * 0.125);
    ctx.save();
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = lw;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    if (code === 0xf013) {
      ctx.beginPath();
      ctx.arc(cx, cy, s * 0.28, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(cx, cy, s * 0.1, 0, Math.PI * 2);
      ctx.fill();
      for (let i = 0; i < 8; i += 1) {
        const ang = (i * Math.PI) / 4;
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(ang) * s * 0.28, cy + Math.sin(ang) * s * 0.28);
        ctx.lineTo(cx + Math.cos(ang) * s * 0.44, cy + Math.sin(ang) * s * 0.44);
        ctx.stroke();
      }
    } else if (code === 0xf140) {
      ctx.beginPath();
      ctx.arc(cx, cy, s * 0.42, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(cx, cy, s * 0.22, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(cx, cy, Math.max(1, s * 0.08), 0, Math.PI * 2);
      ctx.fill();
    } else if (code === 0xf1b2) {
      const rx = s * 0.38;
      const ry = s * 0.22;
      ctx.beginPath();
      ctx.moveTo(cx, cy - s * 0.44);
      ctx.lineTo(cx + rx, cy - ry);
      ctx.lineTo(cx + rx, cy + ry);
      ctx.lineTo(cx, cy + s * 0.44);
      ctx.lineTo(cx - rx, cy + ry);
      ctx.lineTo(cx - rx, cy - ry);
      ctx.closePath();
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(cx - rx, cy - ry);
      ctx.lineTo(cx, cy);
      ctx.lineTo(cx + rx, cy - ry);
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx, cy + s * 0.44);
      ctx.stroke();
    } else if (code === 0xf0e8) {
      const bw = s * 0.28;
      const bh = s * 0.22;
      const topY = cy - s * 0.31;
      const botY = cy + s * 0.31;
      const offX = s * 0.28;
      ctx.strokeRect(cx - bw / 2, topY - bh / 2, bw, bh);
      ctx.strokeRect(cx - offX - bw / 2, botY - bh / 2, bw, bh);
      ctx.strokeRect(cx + offX - bw / 2, botY - bh / 2, bw, bh);
      ctx.beginPath();
      ctx.moveTo(cx, topY + bh / 2);
      ctx.lineTo(cx, cy);
      ctx.moveTo(cx - offX, cy);
      ctx.lineTo(cx + offX, cy);
      ctx.moveTo(cx - offX, cy);
      ctx.lineTo(cx - offX, botY - bh / 2);
      ctx.moveTo(cx + offX, cy);
      ctx.lineTo(cx + offX, botY - bh / 2);
      ctx.stroke();
    } else if (code === 0xf07b || code === 0xf07c) {
      const left = cx - s * 0.44;
      const right = cx + s * 0.44;
      const top = cy - s * 0.34;
      const bodyTop = cy - s * 0.18;
      const bot = cy + s * 0.34;
      ctx.beginPath();
      ctx.moveTo(left, top);
      ctx.lineTo(cx - s * 0.08, top);
      ctx.lineTo(cx + s * 0.06, bodyTop);
      ctx.lineTo(right, bodyTop);
      ctx.lineTo(right, bot);
      ctx.lineTo(left, bot);
      ctx.closePath();
      ctx.stroke();
      if (code === 0xf07c) {
        ctx.beginPath();
        ctx.moveTo(left, bot);
        ctx.lineTo(left + s * 0.14, cy + s * 0.04);
        ctx.lineTo(right + s * 0.08, cy + s * 0.04);
        ctx.stroke();
      }
    } else if (code === 0xf1e6) {
      ctx.beginPath();
      ctx.moveTo(cx - s * 0.18, cy - s * 0.42);
      ctx.lineTo(cx - s * 0.18, cy - s * 0.14);
      ctx.moveTo(cx + s * 0.18, cy - s * 0.42);
      ctx.lineTo(cx + s * 0.18, cy - s * 0.14);
      ctx.moveTo(cx - s * 0.32, cy - s * 0.14);
      ctx.lineTo(cx + s * 0.32, cy - s * 0.14);
      ctx.lineTo(cx + s * 0.24, cy + s * 0.14);
      ctx.lineTo(cx - s * 0.24, cy + s * 0.14);
      ctx.closePath();
      ctx.moveTo(cx, cy + s * 0.14);
      ctx.lineTo(cx, cy + s * 0.44);
      ctx.stroke();
    } else if (code === 0xf017) {
      ctx.beginPath();
      ctx.arc(cx, cy, s * 0.42, 0, Math.PI * 2);
      ctx.moveTo(cx, cy - s * 0.24);
      ctx.lineTo(cx, cy);
      ctx.lineTo(cx + s * 0.18, cy + s * 0.12);
      ctx.stroke();
    } else if (code === 0xf0a0) {
      ctx.strokeRect(cx - s * 0.44, cy - s * 0.28, s * 0.88, s * 0.56);
      ctx.beginPath();
      ctx.moveTo(cx - s * 0.44, cy + s * 0.04);
      ctx.lineTo(cx + s * 0.44, cy + s * 0.04);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(cx + s * 0.26, cy + s * 0.16, Math.max(1, lw * 0.65), 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.beginPath();
      ctx.moveTo(cx - s * 0.32, cy - s * 0.42);
      ctx.lineTo(cx + s * 0.12, cy - s * 0.42);
      ctx.lineTo(cx + s * 0.32, cy - s * 0.22);
      ctx.lineTo(cx + s * 0.32, cy + s * 0.42);
      ctx.lineTo(cx - s * 0.32, cy + s * 0.42);
      ctx.closePath();
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawUnitKindCell(ctx, kindTag, x, cy, cellW, textSize, color) {
    if (!kindTag) return;
    const code = kindTag.codePointAt(0);
    const firstLen = code > 0xffff ? 2 : 1;
    if (
      !nerdFontLoaded &&
      ((code >= 0xe000 && code <= 0xf8ff) || code >= 0xf0000) &&
      kindTag.charAt(firstLen) === " "
    ) {
      drawFallbackNerdKindIcon(ctx, code, x, cy, cellW, textSize, color);
      ctx.fillStyle = color;
      ctx.fillText(kindTag.slice(firstLen + 1), x + cellW * 2, cy);
      return;
    }
    ctx.fillStyle = color;
    ctx.fillText(kindTag, x, cy);
  }

  function computeTreeColumnLayout(cols, compactCols, scene) {
    const kindColWidth = scene.nerd ? ANNOTATION_COLUMN_WIDTH + 2 : ANNOTATION_COLUMN_WIDTH;
    const flexTotal = Math.max(
      0,
      cols - kindColWidth - ANNOTATION_COLUMN_WIDTH - COLUMN_GAP_WIDTH * 3
    );
    const candLabelCols = Math.floor((flexTotal * 3) / 5);
    const candDescCols = flexTotal - candLabelCols;
    const hasAnnotatedRows = (scene.treeRows || []).some((r) =>
      Boolean(
        (r.desc && String(r.desc).trim()) || formatUnitKindTag(r.kind, scene.nerd, r.role)
      )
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

  function renderUnitTree(ctx, layout, pal, scene, startRow, treeHeight) {
    if (treeHeight < TEXT_ROW_HEIGHT) return;
    const { originX, cols, cellW, textSize, compactCols } = layout;

    const { kindColWidth, showsAnnotations, labelCols, kindCol, descCol, descCols } =
      computeTreeColumnLayout(cols, compactCols, scene);

    // Header row of UnitTree (Stage 2 header + column names)
    const hy = rowCenterY(layout, startRow);
    ctx.textBaseline = "middle";
    let hx = originX;
    ctx.font = `500 ${Math.round(textSize * 0.92)}px ${activeFontStack}`;
    ctx.fillStyle = pal.muted;
    ctx.fillText(scene.lastBranch, hx, hy);
    hx += ctx.measureText(scene.lastBranch).width;

    ctx.font = `700 ${Math.round(textSize * 0.92)}px ${activeFontStack}`;
    ctx.fillStyle = pal.secondary;
    const pLabel = scene.stage2.label.padEnd(ANNOTATION_COLUMN_WIDTH, " ");
    ctx.fillText(pLabel, hx, hy);
    hx += ctx.measureText(pLabel).width;

    ctx.font = `500 ${Math.round(textSize * 0.92)}px ${activeFontStack}`;
    ctx.fillText(scene.stage2.elapsedText, hx, hy);

    if (hx - originX + ctx.measureText(scene.stage2.elapsedText).width <= labelCols * cellW) {
      ctx.font = `500 ${Math.round(textSize * 0.88)}px ${activeFontStack}`;
      ctx.fillStyle = pal.muted;
      if (showsAnnotations) {
        ctx.fillText("Kind", originX + kindCol * cellW, hy);
        ctx.fillText("Description", originX + descCol * cellW, hy);
      }
      const rTxt = "Running";
      ctx.fillText(rTxt, originX + cols * cellW - ctx.measureText(rTxt).width, hy);
    }

    const capacity = Math.max(0, treeHeight - TEXT_ROW_HEIGHT);
    const hasOverflow = scene.treeRows.length > capacity;
    const shownCount = hasOverflow ? Math.max(0, capacity - 1) : scene.treeRows.length;
    const hiddenCount = scene.treeRows.length - shownCount;

    for (let i = 0; i < shownCount; i++) {
      const row = scene.treeRows[i];
      const ry = rowCenterY(layout, startRow + TEXT_ROW_HEIGHT + i);
      ctx.textBaseline = "middle";

      let x = originX;
      ctx.font = `500 ${Math.round(textSize * 0.92)}px ${activeFontStack}`;
      ctx.fillStyle = pal.muted;
      ctx.fillText(row.prefix, x, ry);
      x += ctx.measureText(row.prefix).width;

      const marker = formatTreeMarker(scene, row.role, pal);
      ctx.fillStyle = marker.color;
      ctx.fillText(marker.text, x, ry);
      x += ctx.measureText(marker.text).width;

      const labelStyle = getTreeLabelStyle(row.role, pal);
      ctx.font = `${labelStyle.bold ? 700 : 500} ${Math.round(textSize * 0.92)}px ${activeFontStack}`;
      const usedCols = Math.ceil((x - originX) / cellW);
      const room = Math.max(4, labelCols - usedCols);
      ctx.fillStyle = labelStyle.color;
      ctx.fillText(truncateChars(row.name, room), x, ry);

      if (showsAnnotations) {
        ctx.font = `500 ${Math.round(textSize * 0.88)}px ${activeFontStack}`;
        ctx.fillStyle = pal.muted;
        const kindTag = truncateChars(
          formatUnitKindTag(row.kind, scene.nerd, row.role),
          kindColWidth
        );
        drawUnitKindCell(ctx, kindTag, originX + kindCol * cellW, ry, cellW, textSize, pal.muted);
        ctx.fillStyle = pal.muted;
        ctx.fillText(truncateChars(row.desc, descCols), originX + descCol * cellW, ry);
      }

      if (row.role === "running_unit" && row.elapsedMs >= scene.hideMs) {
        const timerStr = `${(row.elapsedMs / 1000).toFixed(2)}s`;
        ctx.fillStyle = labelStyle.color;
        ctx.fillText(timerStr, originX + cols * cellW - ctx.measureText(timerStr).width, ry);
      }
    }

    if (hiddenCount > 0 && capacity >= 1) {
      const oy = rowCenterY(layout, startRow + TEXT_ROW_HEIGHT + shownCount);
      ctx.font = `500 ${Math.round(textSize * 0.88)}px ${activeFontStack}`;
      ctx.textBaseline = "middle";
      ctx.fillStyle = pal.muted;
      ctx.fillText(`   ${scene.ellipsis} ${hiddenCount} more`, originX, oy);
    }
  }

  function drawSectionRule(ctx, layout, pal, rowIdx, title, titleColor, cornerGlyph) {
    const { originX, cols, cellW, cellH, textSize } = layout;
    const cy = rowCenterY(layout, rowIdx);
    ctx.font = `700 ${Math.round(textSize * 0.92)}px ${activeFontStack}`;
    ctx.textBaseline = "middle";

    ctx.fillStyle = pal.rule;
    ctx.fillText(cornerGlyph, originX, cy);
    const pw = ctx.measureText(cornerGlyph).width;

    const paddedTitle = ` ${title} `;
    ctx.fillStyle = titleColor;
    ctx.fillText(paddedTitle, originX + pw, cy);
    const tw = ctx.measureText(paddedTitle).width;

    const lineStart = originX + pw + tw;
    const lineEnd = originX + cols * cellW;
    if (lineEnd > lineStart + 6) {
      ctx.strokeStyle = pal.rule;
      ctx.lineWidth = Math.max(1, cellH * 0.06);
      ctx.beginPath();
      ctx.moveTo(lineStart, cy);
      ctx.lineTo(lineEnd, cy);
      ctx.stroke();
    }
  }

  const JOURNAL_ERROR_MARKERS = [
    "ERROR",
    "ERR",
    "FATAL",
    "CRITICAL",
    "CRIT",
    "ALERT",
    "EMERG",
  ];
  const JOURNAL_WARNING_MARKERS = ["WARNING", "WARN"];
  const SEVERITY_RANK = { other: 0, warning: 1, error: 2 };
  const UNREADABLE_JOURNAL_TEXT = "the journal of this unit could not be read";
  const TELLING_LINE_MIN_WIDTH = 16;
  const MIN_TELLING_RESERVE_WIDTH = 8;

  function normalizeSeverity(sev) {
    const s = String(sev || "").toLowerCase();
    if (s === "error" || s === "warning") return s;
    return "other";
  }

  function moreSevere(a, b) {
    const na = normalizeSeverity(a);
    const nb = normalizeSeverity(b);
    return SEVERITY_RANK[na] >= SEVERITY_RANK[nb] ? na : nb;
  }

  function matchSeverityMarkerRest(text, marker) {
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

  function classifyJournalLine(text, reported = "other") {
    const raw = String(text ?? "");
    const baseSev = normalizeSeverity(reported);
    let matched = null;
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

  function selectFailureTelling(fail) {
    const reason = fail && fail.reason ? String(fail.reason) : "";
    if (fail && fail.journalUnreadable) {
      return {
        kind: "unreadable",
        text: UNREADABLE_JOURNAL_TEXT,
        severity: "other",
        reason,
      };
    }
    const rawLogs = Array.isArray(fail && fail.logs) ? fail.logs : [];
    const classified = rawLogs
      .map((entry) => {
        if (entry && typeof entry === "object") {
          return classifyJournalLine(entry.text ?? "", entry.severity || "other");
        }
        return classifyJournalLine(entry ?? "", "other");
      })
      .filter((line) => line.text.trim().length > 0);
    if (classified.length > 0) {
      let chosen = null;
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

  function computeFailurePanelHeight(failures) {
    const list = Array.isArray(failures) ? failures : [];
    if (list.length === 0) return 0;
    return TEXT_ROW_HEIGHT + list.length;
  }

  function computeFailureColumnWidths(shownItems, widthCols, markerCols = 1) {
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

    let label;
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

  function buildFailureLines(failures, innerRows, widthCols, scene, pal) {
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
    const lines = items.map((item) => {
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
        text: `${scene.ellipsis} ${list.length - shownCount} more failed`,
      });
    }
    return lines;
  }

  function renderFailurePanel(ctx, layout, pal, scene, startRow, panelHeight) {
    if (panelHeight < RULED_ROW_HEIGHT) return;
    const { originX, cols, cellW, textSize } = layout;
    drawSectionRule(ctx, layout, pal, startRow, "Failures", pal.err, scene.ruleCorner);

    const innerRows = Math.max(0, panelHeight - TEXT_ROW_HEIGHT);
    const lines = buildFailureLines(scene.failures, innerRows, cols, scene, pal);
    const mark = String(scene.failed || "×");
    lines.forEach((line, idx) => {
      const cy = rowCenterY(layout, startRow + TEXT_ROW_HEIGHT + idx);
      ctx.textBaseline = "middle";
      if (line.kind === "failure") {
        const { widths } = line;
        ctx.font = `500 ${Math.round(textSize * 0.9)}px ${activeFontStack}`;
        ctx.fillStyle = pal.err;
        ctx.fillText(mark, originX, cy);

        if (widths.label > 0) {
          const labelX = originX + (widths.marker + COLUMN_GAP_WIDTH) * cellW;
          ctx.font = `700 ${Math.round(textSize * 0.9)}px ${activeFontStack}`;
          ctx.fillStyle = pal.err;
          ctx.fillText(line.label, labelX, cy);

          if (widths.telling > 0 && line.tellingText) {
            const tellingX =
              labelX + (widths.label + COLUMN_GAP_WIDTH) * cellW;
            ctx.font = `500 ${Math.round(textSize * 0.88)}px ${activeFontStack}`;
            ctx.fillStyle = line.tellingColor;
            ctx.fillText(line.tellingText, tellingX, cy);
          }
          if (widths.reason > 0 && line.reasonText) {
            const reasonX =
              labelX +
              (widths.label + COLUMN_GAP_WIDTH + widths.telling + COLUMN_GAP_WIDTH) * cellW;
            ctx.font = `500 ${Math.round(textSize * 0.88)}px ${activeFontStack}`;
            ctx.fillStyle = pal.muted;
            ctx.fillText(line.reasonText, reasonX, cy);
          }
        }
      } else {
        ctx.font = `500 ${Math.round(textSize * 0.88)}px ${activeFontStack}`;
        ctx.fillStyle = pal.muted;
        ctx.fillText(line.text, originX, cy);
      }
    });
  }

  function computeTimeAxis(nowSec, barCols) {
    const elapsed = Math.max(AXIS_STEPS_SEC[0], nowSec);
    const maxLabels = Math.max(1, Math.floor(barCols / ANNOTATION_COLUMN_WIDTH));
    const stepSec =
      AXIS_STEPS_SEC.find((step) => Math.ceil(elapsed / step) <= maxLabels) ||
      AXIS_STEPS_SEC[AXIS_STEPS_SEC.length - 1];
    const steps = Math.max(1, Math.ceil(elapsed / stepSec));
    return {
      stepSec,
      spanSec: stepSec * steps,
    };
  }

  function renderTimeline(ctx, layout, pal, scene, startRow, panelHeight) {
    if (panelHeight < PINNED_TIMELINE_MIN_HEIGHT) return;
    const { originX, cols, cellW, cellH, textSize } = layout;

    drawSectionRule(ctx, layout, pal, startRow, "Timeline", pal.primary, scene.ruleCorner);

    const barColOffset = TIMELINE_LABEL_WIDTH + COLUMN_GAP_WIDTH;
    const barCols = cols - barColOffset;
    if (barCols < ANNOTATION_COLUMN_WIDTH) return;

    const barStartX = originX + barColOffset * cellW;
    const barWidthPx = barCols * cellW;
    const rightBoundX = originX + cols * cellW;

    const axis = computeTimeAxis(scene.nowSec, barCols);

    // Axis ticks row at startRow + 1 (per BootView TimeAxis label_row at top of bar_area)
    const axisY = rowCenterY(layout, startRow + 1);
    ctx.font = `500 ${Math.round(textSize * 0.86)}px ${activeFontStack}`;
    ctx.textBaseline = "middle";
    ctx.fillStyle = pal.muted;
    for (let offset = 0; offset <= axis.spanSec; offset += axis.stepSec) {
      const label = offset === 0 ? "Kernel" : `${offset}s`;
      const lw = ctx.measureText(label).width;
      const rawX = barStartX + (offset / axis.spanSec) * barWidthPx;
      const clampedX = Math.min(rawX, rightBoundX - lw);
      ctx.fillText(label, clampedX, axisY);
    }

    // Select finished runs matching timeline::finished_that_fit(panelHeight)
    const barRows = Math.max(0, panelHeight - RULED_ROW_HEIGHT);
    const roomForFinished = Math.max(
      0,
      barRows - scene.milestones.length - scene.runningRuns.length
    );
    const longestFirst = [...scene.finishedCandidates].sort((a, b) => b.durMs - a.durMs);
    const finishedShown = longestFirst
      .slice(0, Math.min(scene.maxRuns, roomForFinished))
      .sort((a, b) => a.fromSec - b.fromSec);

    const entries = [
      ...scene.milestones.map((m) => ({
        mark: `${scene.done} `,
        markColor: pal.teal,
        label: m.label,
        labelColor: pal.teal,
        segments: [{ fromSec: m.fromSec, toSec: m.toSec, color: pal.teal, isWaiting: false, isRunning: false }],
      })),
      ...finishedShown.map((r) => ({
        mark: `${scene.done} `,
        markColor: pal.ok,
        label: r.label,
        labelColor: pal.soft,
        segments: [{ fromSec: r.fromSec, toSec: r.toSec, color: pal.ok, isWaiting: false, isRunning: false }],
      })),
      ...scene.runningRuns.map((r) => ({
        mark: `${scene.runningMark} `,
        markColor: pal.warn,
        label: r.label,
        labelColor: pal.fg,
        segments: [
          ...(r.sinceSec > r.queuedSec
            ? [{ fromSec: r.queuedSec, toSec: r.sinceSec, color: pal.muted, isWaiting: true, isRunning: false }]
            : []),
          { fromSec: r.sinceSec, toSec: scene.nowSec, color: pal.warn, isWaiting: false, isRunning: true },
        ],
      })),
    ].slice(0, barRows);

    if (entries.length === 0) return;

    // Vertical stage-switch divider across entry rows
    const switchX = barStartX + Math.min(1, scene.stage1EndSec / axis.spanSec) * barWidthPx;
    const entriesTopY = layout.originY + (startRow + RULED_ROW_HEIGHT) * cellH;
    const entriesBotY = entriesTopY + entries.length * cellH;
    ctx.save();
    ctx.strokeStyle = hexToRgba(pal.muted, 0.72);
    ctx.lineWidth = Math.max(1, cellW * 0.14);
    ctx.beginPath();
    ctx.moveTo(switchX, entriesTopY + cellH * 0.15);
    ctx.lineTo(switchX, entriesBotY - cellH * 0.15);
    ctx.stroke();
    ctx.restore();

    const lineActiveH = Math.max(3, Math.round(cellH * 0.22));
    const lineWaitH = Math.max(1.5, Math.round(cellH * 0.09));
    const beadW = Math.max(3, Math.round(cellW * 0.76));
    const beadH = Math.max(4, Math.round(cellH * 0.5));
    const dotSize = Math.max(2, Math.round(Math.min(cellW, cellH) * 0.22));

    entries.forEach((entry, idx) => {
      const cy = rowCenterY(layout, startRow + RULED_ROW_HEIGHT + idx);
      ctx.font = `500 ${Math.round(textSize * 0.88)}px ${activeFontStack}`;
      ctx.textBaseline = "middle";

      ctx.fillStyle = entry.markColor;
      ctx.fillText(entry.mark, originX, cy);
      const mw = ctx.measureText(entry.mark).width;

      ctx.fillStyle = entry.labelColor;
      ctx.fillText(truncateChars(entry.label, TIMELINE_LABEL_WIDTH - 2), originX + mw, cy);

      for (const seg of entry.segments) {
        const sx = barStartX + Math.max(0, Math.min(1, seg.fromSec / axis.spanSec)) * barWidthPx;
        const ex = barStartX + Math.max(0, Math.min(1, seg.toSec / axis.spanSec)) * barWidthPx;
        if (scene.beadBars) {
          ctx.fillStyle = seg.color;
          const clampedEnd = Math.min(rightBoundX, ex);
          if (seg.isWaiting) {
            for (let x = sx + cellW * 0.25; x < clampedEnd - cellW * 0.2; x += cellW) {
              ctx.fillRect(x, cy - dotSize / 2, dotSize, dotSize);
            }
          } else {
            let lastX = sx;
            for (let x = sx; x + beadW <= clampedEnd; x += cellW) {
              ctx.fillRect(x, cy - beadH / 2, beadW, beadH);
              lastX = x + cellW;
            }
            if (seg.isRunning && lastX < rightBoundX) {
              ctx.fillRect(lastX, cy - beadH / 2, Math.max(2, Math.round(beadW * 0.55)), beadH);
            } else if (lastX === sx) {
              ctx.fillRect(sx, cy - beadH / 2, Math.min(beadW, Math.max(3, clampedEnd - sx)), beadH);
            }
          }
        } else {
          const sw = Math.max(4, ex - sx);
          const h = seg.isWaiting ? lineWaitH : lineActiveH;
          ctx.fillStyle = seg.color;
          ctx.fillRect(sx, cy - h / 2, Math.min(rightBoundX - sx, sw), h);
        }
      }
    });
  }

  function renderFooter(ctx, layout, pal, scene, startRow) {
    const { originX, cols, cellW, cellH, textSize } = layout;
    const ruleY = rowCenterY(layout, startRow);
    const lineEnd = originX + cols * cellW;
    ctx.strokeStyle = pal.rule;
    ctx.lineWidth = Math.max(1, cellH * 0.06);
    ctx.beginPath();
    ctx.moveTo(originX, ruleY);
    ctx.lineTo(lineEnd, ruleY);
    ctx.stroke();

    const cy = rowCenterY(layout, startRow + 1);
    const counts = scene.footerCounts || {
      done: 38,
      running: 2,
      waiting: 4,
      failed: scene.failures.length,
    };
    const failedCount = counts.failed;
    const parts = scene.sumMark
      ? [
          { text: scene.sumMark, color: pal.muted, bold: true },
          { text: `${scene.runningMark} ${counts.running} running`, color: pal.warn, bold: false },
          { text: scene.sep, color: pal.rule, bold: false },
          { text: `${scene.done} ${counts.done} done`, color: pal.ok, bold: false },
          { text: scene.sep, color: pal.rule, bold: false },
          { text: `${scene.waiting} ${counts.waiting} waiting`, color: pal.primary, bold: false },
          { text: scene.sep, color: pal.rule, bold: false },
          {
            text: `${scene.failed} ${failedCount} failed`,
            color: failedCount > 0 ? pal.err : pal.muted,
            bold: failedCount > 0,
          },
        ]
      : [
          { text: `${scene.done} ${counts.done} done`, color: pal.ok, bold: false },
          { text: "   ", color: pal.rule, bold: false },
          { text: `${counts.running} running`, color: pal.warn, bold: false },
          { text: "   ", color: pal.rule, bold: false },
          { text: `${counts.waiting} waiting`, color: pal.primary, bold: false },
          { text: "   ", color: pal.rule, bold: false },
          {
            text: `${scene.failed} ${failedCount} failed`,
            color: failedCount > 0 ? pal.err : pal.muted,
            bold: failedCount > 0,
          },
        ];

    ctx.textBaseline = "middle";
    let fx = originX;
    for (const part of parts) {
      if (!part.text) continue;
      ctx.font = `${part.bold ? 700 : 500} ${Math.round(textSize * 0.88)}px ${activeFontStack}`;
      const w = ctx.measureText(part.text).width;
      if (fx + w > lineEnd) break;
      ctx.fillStyle = part.color;
      ctx.fillText(part.text, fx, cy);
      fx += w;
    }
  }

  function renderFrame() {
    if (!canvasEl || !stageEl || !bezelEl) return;

    const cfg = state.config || {};
    const meta = (state.currentReport && state.currentReport.meta) || {};
    const resolvedRes = resolveSelectedResolution(meta);
    const { width: rawW, height: rawH } = parseDisplayResolution(resolvedRes);
    const oriented = resolveOrientedSize(rawW, rawH);
    const scaleMode = state.uiPrefs.simScaleMode || "fit";

    stageEl.setAttribute("data-scale", scaleMode);
    stageEl.setAttribute("data-orient", oriented.orient);

    const stageStyle = window.getComputedStyle(stageEl);
    const padX =
      (parseFloat(stageStyle.paddingLeft) || 0) + (parseFloat(stageStyle.paddingRight) || 0);
    const availW = Math.max(180, stageEl.clientWidth - padX);
    let targetCssW = availW;

    if (scaleMode === "fill") {
      bezelEl.style.width = "100%";
    } else {
      const isWide = window.innerWidth >= 840;
      const maxFitH =
        oriented.orient === "landscape"
          ? isWide
            ? Math.min(420, Math.max(220, window.innerHeight - 300))
            : Math.min(320, Math.max(180, Math.round(window.innerHeight * 0.56)))
          : isWide
          ? Math.min(460, Math.max(260, window.innerHeight - 300))
          : Math.min(320, Math.max(200, Math.round(window.innerHeight * 0.52)));
      targetCssW = Math.max(
        120,
        Math.floor(Math.min(availW, maxFitH * (oriented.width / oriented.height)))
      );
      bezelEl.style.width = `${targetCssW}px`;
    }

    if (supportsAspectRatio) {
      bezelEl.style.aspectRatio = `${oriented.width} / ${oriented.height}`;
      bezelEl.style.height = "";
    } else {
      const actualW = bezelEl.clientWidth || targetCssW;
      const fallbackH = Math.max(120, Math.round(actualW * (oriented.height / oriented.width)));
      bezelEl.style.height = `${fallbackH}px`;
    }

    const rect = bezelEl.getBoundingClientRect();
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    const targetBufW = rect.width > 12 ? Math.round(rect.width * dpr) : Math.round(oriented.width * 0.45);
    const targetBufH = rect.height > 12 ? Math.round(rect.height * dpr) : Math.round(oriented.height * 0.45);

    if (canvasEl.width !== targetBufW || canvasEl.height !== targetBufH) {
      canvasEl.width = targetBufW;
      canvasEl.height = targetBufH;
    }

    const ctx = canvasEl.getContext("2d");
    if (!ctx) return;

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvasEl.width, canvasEl.height);
    ctx.scale(canvasEl.width / oriented.width, canvasEl.height / oriented.height);

    const resolved = theme.resolveTuiPalette(cfg.theme || "tokyo-night");
    const rawPal = resolved.palette || {};
    const pal = {
      ...rawPal,
      accent: rawPal.accent || rawPal.teal || rawPal.primary,
      segText: rawPal.segText || "#1a1b26",
    };
    const opacity = Math.max(35, Math.min(100, Number(cfg.bg_opacity) || 100)) / 100;

    // 1. Canvas background with bg_opacity
    ctx.fillStyle = hexToRgba(pal.bg, opacity);
    ctx.fillRect(0, 0, oriented.width, oriented.height);

    const layout = computeSurfaceGridLayout(ctx, oriented.width, oriented.height, cfg);
    const bootRep = state.currentBootReport;
    const canSnapshot =
      simSceneMode === "snapshot" &&
      bootRep &&
      Array.isArray(bootRep.nodes) &&
      bootRep.nodes.length > 0;
    const scene = canSnapshot
      ? buildSnapshotScene(cfg, bootRep, simScrubMs)
      : buildSimulatedScene(cfg);

    // 2. Safe-margin dashed inset guide (brighter when adjusting pad controls)
    const padActive = Date.now() < marginHighlightUntil;
    ctx.save();
    ctx.strokeStyle = padActive ? pal.primary : hexToRgba(pal.rule, 0.35);
    ctx.lineWidth = padActive
      ? Math.max(2, oriented.width * 0.0025)
      : Math.max(1, oriented.width * 0.0012);
    ctx.setLineDash([Math.max(6, oriented.width * 0.01), Math.max(5, oriented.width * 0.008)]);
    ctx.strokeRect(
      layout.padX,
      layout.padTop,
      Math.max(40, oriented.width - layout.padX * 2),
      Math.max(40, oriented.height - layout.padTop - layout.padBottom)
    );
    ctx.restore();

    // 3. BootView vertical flex layout: header(1) + stages(1) + body(Fill(1)) + footer(2)
    const headerRows = TEXT_ROW_HEIGHT;
    const stageRows = TEXT_ROW_HEIGHT;
    const footerRows = layout.rows >= 6 ? RULED_ROW_HEIGHT : 0;
    const bodyStartRow = headerRows + stageRows;
    const footerStartRow = layout.rows - footerRows;
    const free = Math.max(0, footerStartRow - bodyStartRow);

    const treeNeed = TEXT_ROW_HEIGHT + scene.treeRows.length;
    const failuresNeed = computeFailurePanelHeight(scene.failures);
    const timelineFits =
      layout.cols - TIMELINE_LABEL_WIDTH - COLUMN_GAP_WIDTH >= ANNOTATION_COLUMN_WIDTH;
    const maxFinishedCount = Math.min(scene.maxRuns, scene.finishedCandidates.length);
    const timelineEntryCount =
      scene.milestones.length + maxFinishedCount + scene.runningRuns.length;
    const timelineNeed =
      cfg.show_timeline && timelineFits && timelineEntryCount > 0
        ? RULED_ROW_HEIGHT + timelineEntryCount
        : 0;

    const heights = computeHeightsShare(
      free,
      treeNeed,
      failuresNeed,
      timelineNeed,
      Boolean(cfg.pin_timeline)
    );
    const actualTreeH = Math.min(treeNeed, heights.tree);
    const spacerRows = Math.max(0, free - actualTreeH - heights.failures - heights.timeline);

    const treeStartRow = bodyStartRow;
    const failureStartRow = bodyStartRow + free - heights.failures - heights.timeline;
    const timelineStartRow = bodyStartRow + free - heights.timeline;

    // 4. Draw each widget strictly in its allocated vertical slice
    drawPowerlineHeader(ctx, layout, pal, scene);
    drawStagesSummary(ctx, layout, pal, scene, headerRows);
    renderUnitTree(ctx, layout, pal, scene, treeStartRow, actualTreeH);

    if (heights.failures > 0) {
      renderFailurePanel(ctx, layout, pal, scene, failureStartRow, heights.failures);
    }
    if (heights.timeline > 0) {
      renderTimeline(ctx, layout, pal, scene, timelineStartRow, heights.timeline);
    }
    if (footerRows > 0) {
      renderFooter(ctx, layout, pal, scene, footerStartRow);
    }

    lastLayoutSummary = {
      width: oriented.width,
      height: oriented.height,
      cols: layout.cols,
      rows: layout.rows,
      orient: oriented.orient,
      compactCols: layout.compactCols,
      treeStartRow,
      treeH: actualTreeH,
      spacerRows,
      failureStartRow,
      failuresH: heights.failures,
      timelineStartRow,
      timelineH: heights.timeline,
      footerStartRow,
      resolvedThemeName: pal.name,
      resolvedThemeKey: resolved.resolvedKey,
      monetPalette: resolved.monetPalette,
    };

    lastMiniRenderPayload = { cfg, pal, scene, oriented };
    syncSimulatorChrome();
    const dock = miniDockEl || document.getElementById("simMiniDock");
    if (dock) miniDockEl = dock;
    if (dock && dock.classList.contains("is-visible") && !dock.classList.contains("is-collapsed")) {
      renderMiniCanvas(cfg, pal, scene, oriented);
    } else {
      syncMiniBackdrop();
      syncMiniTextChrome();
    }
  }

  function resolveThemeBadgeText(summary) {
    if (!summary) return "";
    return summary.resolvedThemeKey === "monet"
      ? bridge.t("theme_monet_badge", {
          hex: (summary.monetPalette.seedHex || summary.monetPalette.primary).toUpperCase(),
        })
      : summary.resolvedThemeName;
  }

  function syncMiniBackdrop() {
    const src = backdropEl || document.getElementById("tuiSimBackdrop");
    const dst = miniBackdropEl || document.getElementById("tuiMiniBackdrop");
    if (!src || !dst) return;
    miniBackdropEl = dst;
    const hasWp = src.classList.contains("has-wallpaper");
    dst.classList.toggle("has-wallpaper", hasWp);
    dst.style.backgroundImage = hasWp ? src.style.backgroundImage : "";
  }

  function syncMiniTextChrome() {
    if (!lastLayoutSummary) return;
    const miniThemeEl = document.getElementById("simMiniThemeName");
    if (miniThemeEl) {
      miniThemeEl.textContent = resolveThemeBadgeText(lastLayoutSummary);
    }
    const miniSpecEl = document.getElementById("simMiniSpec");
    if (miniSpecEl) {
      miniSpecEl.textContent = bridge.t("sim_mini_spec_tpl", {
        w: lastLayoutSummary.width,
        h: lastLayoutSummary.height,
        cols: lastLayoutSummary.cols,
        rows: lastLayoutSummary.rows,
      });
    }
    const miniCollapsed = Boolean(state.uiPrefs && state.uiPrefs.miniPreviewCollapsed);
    const toggleBtn = document.getElementById("btnSimMiniToggle");
    if (toggleBtn) {
      toggleBtn.setAttribute("aria-expanded", String(!miniCollapsed));
    }
    const toggleLabel = document.getElementById("btnSimMiniToggleLabel");
    if (toggleLabel) {
      toggleLabel.textContent = bridge.t(miniCollapsed ? "sim_mini_expand" : "sim_mini_collapse");
    }
  }

  function clampNum(lo, hi, value) {
    return Math.max(lo, Math.min(hi, value));
  }

  function curateMiniBlockChildren(children, limit, showRootModules) {
    if (limit <= 0 || !Array.isArray(children) || children.length === 0) return [];
    if (children.length <= limit) return children.slice();

    const chosen = [];
    const picked = new Set();
    const isRootMod = (r) =>
      r.kind === "module" ||
      r.kind === "slice" ||
      /^(?:mod:|ksu\.)|magisk|apatch/i.test(String(r.name || "")) ||
      /zygisk|shamiko/i.test(String(r.desc || ""));

    const pickOne = (pred) => {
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

    const pickMany = (pred) => {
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

  function selectMiniTreeRows(treeRows, maxItems, showRootModules, lastBranch) {
    const src = Array.isArray(treeRows) ? treeRows : [];
    if (maxItems <= 0 || src.length === 0) return [];
    if (src.length <= maxItems) {
      return src.slice();
    }

    const isDepth2 = (row) => /^   (?:│  |   )/.test(String((row && row.prefix) || ""));
    const blocks = [];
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

    const blockIsActive = (b) =>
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

    const selectedByBlock = new Map();
    let usedRows = 0;

    const reserveBlock = (bIdx) => {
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

    const addChildrenForBlock = (bIdx) => {
      if (!selectedByBlock.has(bIdx) || usedRows >= maxItems) return;
      const existing = selectedByBlock.get(bIdx);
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
      const candidateOrder = [];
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
    const out = [];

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

  function renderMiniFailurePeek(ctx, layout, pal, scene, rowIdx) {
    const fail = scene.failures && scene.failures[0];
    if (!fail) return;
    const { originX, cols, cellW, textSize } = layout;
    const cy = rowCenterY(layout, rowIdx);
    ctx.textBaseline = "middle";

    const telling = selectFailureTelling(fail);
    const items = [{ label: fail.name || "", telling }];
    const markerCols = Math.max(1, String(scene.failed || "×").length);
    const widths = computeFailureColumnWidths(items, cols, markerCols);
    const mark = String(scene.failed || "×");

    ctx.font = `500 ${Math.round(textSize * 0.9)}px ${activeFontStack}`;
    ctx.fillStyle = pal.err;
    ctx.fillText(mark, originX, cy);

    if (widths.label > 0) {
      const labelX = originX + (widths.marker + COLUMN_GAP_WIDTH) * cellW;
      ctx.font = `700 ${Math.round(textSize * 0.9)}px ${activeFontStack}`;
      ctx.fillStyle = pal.err;
      ctx.fillText(truncateChars(fail.name, widths.label), labelX, cy);

      if (widths.telling > 0 && telling.text) {
        const tellingX = labelX + (widths.label + COLUMN_GAP_WIDTH) * cellW;
        ctx.font = `500 ${Math.round(textSize * 0.88)}px ${activeFontStack}`;
        ctx.fillStyle =
          telling.severity === "error"
            ? pal.err
            : telling.severity === "warning"
            ? pal.warn
            : pal.soft;
        ctx.fillText(truncateChars(telling.text, widths.telling), tellingX, cy);
      }
      if (widths.reason > 0 && telling.reason) {
        const reasonX =
          labelX + (widths.label + COLUMN_GAP_WIDTH + widths.telling + COLUMN_GAP_WIDTH) * cellW;
        ctx.font = `500 ${Math.round(textSize * 0.88)}px ${activeFontStack}`;
        ctx.fillStyle = pal.muted;
        ctx.fillText(truncateChars(telling.reason, widths.reason), reasonX, cy);
      }
    }
  }

  function renderCompactTimeline(ctx, layout, pal, scene, startRow) {
    const { originX, cols, cellW, cellH, textSize } = layout;
    drawSectionRule(ctx, layout, pal, startRow, "Timeline", pal.primary, scene.ruleCorner);

    const barColOffset = TIMELINE_LABEL_WIDTH + COLUMN_GAP_WIDTH;
    const barCols = cols - barColOffset;
    if (barCols < ANNOTATION_COLUMN_WIDTH) return;

    let entry = null;
    if (scene.milestones && scene.milestones.length > 0) {
      const m = scene.milestones[0];
      entry = {
        mark: `${scene.done} `,
        markColor: pal.teal,
        label: m.label,
        labelColor: pal.teal,
        segments: [
          { fromSec: m.fromSec, toSec: m.toSec, color: pal.teal, isWaiting: false, isRunning: false },
        ],
      };
    } else if (scene.finishedCandidates && scene.finishedCandidates.length > 0) {
      const slowest = [...scene.finishedCandidates].sort((a, b) => b.durMs - a.durMs)[0];
      if (slowest) {
        entry = {
          mark: `${scene.done} `,
          markColor: pal.ok,
          label: slowest.label,
          labelColor: pal.soft,
          segments: [
            {
              fromSec: slowest.fromSec,
              toSec: slowest.toSec,
              color: pal.ok,
              isWaiting: false,
              isRunning: false,
            },
          ],
        };
      }
    } else if (scene.runningRuns && scene.runningRuns.length > 0) {
      const r = scene.runningRuns[0];
      entry = {
        mark: `${scene.runningMark} `,
        markColor: pal.warn,
        label: r.label,
        labelColor: pal.fg,
        segments: [
          ...(r.sinceSec > r.queuedSec
            ? [
                {
                  fromSec: r.queuedSec,
                  toSec: r.sinceSec,
                  color: pal.muted,
                  isWaiting: true,
                  isRunning: false,
                },
              ]
            : []),
          {
            fromSec: r.sinceSec,
            toSec: scene.nowSec,
            color: pal.warn,
            isWaiting: false,
            isRunning: true,
          },
        ],
      };
    }
    if (!entry) return;

    const barStartX = originX + barColOffset * cellW;
    const barWidthPx = barCols * cellW;
    const rightBoundX = originX + cols * cellW;
    const axis = computeTimeAxis(scene.nowSec, barCols);

    const switchX = barStartX + Math.min(1, scene.stage1EndSec / axis.spanSec) * barWidthPx;
    const entryTopY = layout.originY + (startRow + TEXT_ROW_HEIGHT) * cellH;
    const entryBotY = entryTopY + cellH;
    ctx.save();
    ctx.strokeStyle = hexToRgba(pal.muted, 0.72);
    ctx.lineWidth = Math.max(1, cellW * 0.14);
    ctx.beginPath();
    ctx.moveTo(switchX, entryTopY + cellH * 0.15);
    ctx.lineTo(switchX, entryBotY - cellH * 0.15);
    ctx.stroke();
    ctx.restore();

    const lineActiveH = Math.max(3, Math.round(cellH * 0.22));
    const lineWaitH = Math.max(1.5, Math.round(cellH * 0.09));
    const beadW = Math.max(3, Math.round(cellW * 0.76));
    const beadH = Math.max(4, Math.round(cellH * 0.5));
    const dotSize = Math.max(2, Math.round(Math.min(cellW, cellH) * 0.22));

    const cy = rowCenterY(layout, startRow + TEXT_ROW_HEIGHT);
    ctx.font = `500 ${Math.round(textSize * 0.88)}px ${activeFontStack}`;
    ctx.textBaseline = "middle";

    ctx.fillStyle = entry.markColor;
    ctx.fillText(entry.mark, originX, cy);
    const mw = ctx.measureText(entry.mark).width;

    ctx.fillStyle = entry.labelColor;
    ctx.fillText(truncateChars(entry.label, TIMELINE_LABEL_WIDTH - 2), originX + mw, cy);

    for (const seg of entry.segments) {
      const sx = barStartX + clampNum(0, 1, seg.fromSec / axis.spanSec) * barWidthPx;
      const ex = barStartX + clampNum(0, 1, seg.toSec / axis.spanSec) * barWidthPx;
      if (scene.beadBars) {
        ctx.fillStyle = seg.color;
        const clampedEnd = Math.min(rightBoundX, ex);
        if (seg.isWaiting) {
          for (let x = sx + cellW * 0.25; x < clampedEnd - cellW * 0.2; x += cellW) {
            ctx.fillRect(x, cy - dotSize / 2, dotSize, dotSize);
          }
        } else {
          let lastX = sx;
          for (let x = sx; x + beadW <= clampedEnd; x += cellW) {
            ctx.fillRect(x, cy - beadH / 2, beadW, beadH);
            lastX = x + cellW;
          }
          if (seg.isRunning && lastX < rightBoundX) {
            ctx.fillRect(lastX, cy - beadH / 2, Math.max(2, Math.round(beadW * 0.55)), beadH);
          } else if (lastX === sx) {
            ctx.fillRect(sx, cy - beadH / 2, Math.min(beadW, Math.max(3, clampedEnd - sx)), beadH);
          }
        }
      } else {
        const sw = Math.max(4, ex - sx);
        const h = seg.isWaiting ? lineWaitH : lineActiveH;
        ctx.fillStyle = seg.color;
        ctx.fillRect(sx, cy - h / 2, Math.min(rightBoundX - sx, sw), h);
      }
    }
  }

  function renderMiniCanvas(cfg, pal, scene, oriented) {
    if (!cfg || !pal || !scene) return;
    if (!miniDockEl) miniDockEl = document.getElementById("simMiniDock");
    if (!miniBezelEl) miniBezelEl = document.getElementById("tuiMiniBezel");
    if (!miniCanvasEl) miniCanvasEl = document.getElementById("tuiMiniCanvas");
    if (!miniBackdropEl) miniBackdropEl = document.getElementById("tuiMiniBackdrop");

    syncMiniBackdrop();
    syncMiniTextChrome();

    if (!miniBezelEl || !miniCanvasEl) return;
    miniBezelEl.style.width = "";
    miniBezelEl.style.height = "";

    const meta = (state.currentReport && state.currentReport.meta) || {};
    const resolvedOriented =
      oriented && oriented.width > 0 && oriented.height > 0
        ? oriented
        : (() => {
            const { width: rawW, height: rawH } = parseDisplayResolution(
              resolveSelectedResolution(meta)
            );
            return resolveOrientedSize(rawW, rawH);
          })();

    const layoutW = miniBezelEl.clientWidth || 0;
    const layoutH = miniBezelEl.clientHeight || 0;
    const rect = miniBezelEl.getBoundingClientRect();
    const dockW = miniDockEl ? miniDockEl.clientWidth : 0;
    const cssW = Math.max(
      180,
      Math.round(
        layoutW > 12
          ? layoutW
          : rect.width > 12
          ? rect.width
          : Math.max(260, (dockW || Math.min(692, (window.innerWidth || 390) - 24)) - 24)
      )
    );
    const cssH = Math.max(
      80,
      Math.round(layoutH > 12 ? layoutH : rect.height > 12 ? rect.height : 154)
    );

    const dpr = Math.min(3, window.devicePixelRatio || 1);
    const bufW = Math.max(1, Math.round(cssW * dpr));
    const bufH = Math.max(1, Math.round(cssH * dpr));
    if (miniCanvasEl.width !== bufW || miniCanvasEl.height !== bufH) {
      miniCanvasEl.width = bufW;
      miniCanvasEl.height = bufH;
    }

    const ctx = miniCanvasEl.getContext("2d");
    if (!ctx) return;

    const uniformScale = miniCanvasEl.width / resolvedOriented.width;
    const virtualH = miniCanvasEl.height / uniformScale;

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, miniCanvasEl.width, miniCanvasEl.height);
    ctx.setTransform(uniformScale, 0, 0, uniformScale, 0, 0);

    // 1. Exact real-device layout metrics & background opacity fill
    const opacity = clampNum(35, 100, Number(cfg.bg_opacity) || 100) / 100;
    ctx.fillStyle = hexToRgba(pal.bg, opacity);
    ctx.fillRect(0, 0, resolvedOriented.width, virtualH);

    const layout = computeSurfaceGridLayout(
      ctx,
      resolvedOriented.width,
      resolvedOriented.height,
      cfg
    );

    // 2. Proportional vertical margin projection (1:1 horizontal metrics, min 6 visible rows)
    const minRows = 6;
    const vRatio = clampNum(0.16, 1, virtualH / Math.max(1, resolvedOriented.height));
    let padTopVis = Math.max(14, Math.round(layout.padTop * vRatio));
    let padBottomVis = Math.max(12, Math.round(layout.padBottom * vRatio));
    const visPadSum = padTopVis + padBottomVis;
    if (visPadSum + minRows * layout.cellH > virtualH) {
      const maxPadBudget = Math.max(0, virtualH - minRows * layout.cellH);
      if (visPadSum > 0 && maxPadBudget > 0) {
        const ratio = maxPadBudget / visPadSum;
        padTopVis = Math.floor(padTopVis * ratio);
        padBottomVis = Math.floor(padBottomVis * ratio);
      } else {
        padTopVis = 0;
        padBottomVis = 0;
      }
    }

    // 3. Proportional safe-margin dashed inset guide matching renderFrame()
    const padActive = Date.now() < marginHighlightUntil;
    ctx.save();
    ctx.strokeStyle = padActive ? pal.primary : hexToRgba(pal.rule, 0.35);
    ctx.lineWidth = padActive
      ? Math.max(2, resolvedOriented.width * 0.0025)
      : Math.max(1, resolvedOriented.width * 0.0012);
    ctx.setLineDash([
      Math.max(6, resolvedOriented.width * 0.01),
      Math.max(5, resolvedOriented.width * 0.008),
    ]);
    ctx.strokeRect(
      layout.padX,
      padTopVis,
      Math.max(40, resolvedOriented.width - layout.padX * 2),
      Math.max(layout.cellH * 2, virtualH - padTopVis - padBottomVis)
    );
    ctx.restore();

    const usableMiniH = Math.max(layout.cellH, virtualH - padTopVis - padBottomVis);
    const miniRows = Math.max(1, Math.floor(usableMiniH / layout.cellH));
    const miniLayout = {
      ...layout,
      height: virtualH,
      padTop: padTopVis,
      padBottom: padBottomVis,
      usableH: usableMiniH,
      rows: miniRows,
      originY: padTopVis + Math.max(0, Math.floor((usableMiniH - miniRows * layout.cellH) / 2)),
    };

    // 4. Tree-first vertical row budget allocation inside miniRows using shared device renderers
    const avail = Math.max(0, miniRows - TEXT_ROW_HEIGHT);
    const stage1Rows = avail >= 12 ? TEXT_ROW_HEIGHT : 0;
    const bodyAvail = Math.max(0, avail - stage1Rows);

    const timelineFits =
      miniLayout.cols - TIMELINE_LABEL_WIDTH - COLUMN_GAP_WIDTH >= ANNOTATION_COLUMN_WIDTH;
    const maxFinishedCount = Math.min(scene.maxRuns, scene.finishedCandidates.length);
    const timelineEntryCount =
      scene.milestones.length + maxFinishedCount + scene.runningRuns.length;
    const hasTimeline = Boolean(cfg.show_timeline) && timelineFits && timelineEntryCount > 0;

    let timelineH = 0;
    if (hasTimeline) {
      if (bodyAvail >= 12) {
        timelineH = Math.min(4, RULED_ROW_HEIGHT + timelineEntryCount);
      } else if (bodyAvail >= 9) {
        timelineH = Math.min(3, RULED_ROW_HEIGHT + timelineEntryCount);
      } else if (bodyAvail >= 6) {
        timelineH = RULED_ROW_HEIGHT;
      }
    }

    const hasFailure =
      Boolean(cfg.show_failures) && Array.isArray(scene.failures) && scene.failures.length > 0;
    let failH = 0;
    const remainAfterTimeline = Math.max(0, bodyAvail - timelineH);
    if (hasFailure) {
      if (!hasTimeline && remainAfterTimeline >= 8) {
        failH = RULED_ROW_HEIGHT;
      } else if (remainAfterTimeline >= 8) {
        failH = TEXT_ROW_HEIGHT;
      }
    }

    const rawTreeH = Math.max(0, bodyAvail - timelineH - failH);
    const actualTreeH = Math.min(TEXT_ROW_HEIGHT + scene.treeRows.length, rawTreeH);
    const treeStartRow = TEXT_ROW_HEIGHT + stage1Rows;
    const timelineStartRow = miniRows - timelineH;
    const failureStartRow = timelineStartRow - failH;

    drawPowerlineHeader(ctx, miniLayout, pal, scene);
    if (stage1Rows > 0) {
      drawStagesSummary(ctx, miniLayout, pal, scene, TEXT_ROW_HEIGHT);
    }

    if (actualTreeH > 0) {
      const treeCapacity = Math.max(0, actualTreeH - TEXT_ROW_HEIGHT);
      const curatedMiniScene = {
        ...scene,
        treeRows: selectMiniTreeRows(
          scene.treeRows,
          treeCapacity,
          cfg.show_root_modules,
          scene.lastBranch
        ),
      };
      renderUnitTree(ctx, miniLayout, pal, curatedMiniScene, treeStartRow, actualTreeH);
    }

    if (failH >= RULED_ROW_HEIGHT) {
      const failScene =
        failH === RULED_ROW_HEIGHT && scene.failures.length > 1
          ? { ...scene, failures: scene.failures.slice(0, 1) }
          : scene;
      renderFailurePanel(ctx, miniLayout, pal, failScene, failureStartRow, failH);
    } else if (failH === TEXT_ROW_HEIGHT) {
      renderMiniFailurePeek(ctx, miniLayout, pal, scene, failureStartRow);
    }

    if (timelineH >= PINNED_TIMELINE_MIN_HEIGHT) {
      renderTimeline(ctx, miniLayout, pal, scene, timelineStartRow, timelineH);
    } else if (timelineH === RULED_ROW_HEIGHT) {
      renderCompactTimeline(ctx, miniLayout, pal, scene, timelineStartRow);
    }
  }

  const SHORT_MINI_VIEWPORT_MAX_H = 500;
  let shortViewportForceExpand = false;
  let lastViewportWasShort = false;

  function isShortMiniViewport() {
    return (window.innerHeight || 0) > 0 && window.innerHeight <= SHORT_MINI_VIEWPORT_MAX_H;
  }

  function syncMiniPreviewVisibility() {
    const dock = miniDockEl || document.getElementById("simMiniDock");
    const panelDisplay = document.getElementById("panel-display");
    if (!dock || !panelDisplay) return;
    miniDockEl = dock;

    const isNarrow = window.innerWidth < 840;
    const isShort = isShortMiniViewport();
    if (!isShort && lastViewportWasShort) {
      shortViewportForceExpand = false;
    }
    lastViewportWasShort = isShort;
    if (!isNarrow && panelDisplay.scrollTop !== 0) {
      panelDisplay.scrollTop = 0;
    }
    const isDisplayActive =
      panelDisplay.classList.contains("active") && !panelDisplay.classList.contains("leaving");

    let scrolledPast = false;
    if (isNarrow && isDisplayActive) {
      if (stageEl) {
        const stageRect = stageEl.getBoundingClientRect();
        const panelRect = panelDisplay.getBoundingClientRect();
        if (stageRect.height > 0) {
          scrolledPast = miniDockVisible
            ? stageRect.bottom <= panelRect.top + 68
            : stageRect.bottom < panelRect.top + 38;
        } else {
          scrolledPast = miniDockVisible
            ? panelDisplay.scrollTop > 220
            : panelDisplay.scrollTop > 260;
        }
      } else {
        scrolledPast = miniDockVisible
          ? panelDisplay.scrollTop > 220
          : panelDisplay.scrollTop > 260;
      }
    }

    const shouldShow = isNarrow && isDisplayActive && scrolledPast;
    const prefCollapsed = Boolean(state.uiPrefs && state.uiPrefs.miniPreviewCollapsed);
    const miniCollapsed = prefCollapsed || (isShort && !shortViewportForceExpand);
    miniDockVisible = shouldShow;

    dock.classList.remove("hidden");
    dock.classList.toggle("is-visible", shouldShow);
    dock.classList.toggle("is-collapsed", miniCollapsed);
    dock.setAttribute("aria-hidden", String(!shouldShow));
    if ("inert" in dock) {
      dock.inert = !shouldShow;
    }
    panelDisplay.classList.toggle("has-mini-dock", shouldShow && !miniCollapsed);

    const toggleBtn = document.getElementById("btnSimMiniToggle");
    if (toggleBtn) {
      toggleBtn.setAttribute("aria-expanded", String(!miniCollapsed));
    }
    const toggleLabel = document.getElementById("btnSimMiniToggleLabel");
    if (toggleLabel) {
      toggleLabel.textContent = bridge.t(miniCollapsed ? "sim_mini_expand" : "sim_mini_collapse");
    }

    if (shouldShow) {
      if (miniCollapsed) {
        syncMiniTextChrome();
      } else if (lastMiniRenderPayload) {
        renderMiniCanvas(
          lastMiniRenderPayload.cfg,
          lastMiniRenderPayload.pal,
          lastMiniRenderPayload.scene,
          lastMiniRenderPayload.oriented
        );
      } else {
        scheduleSync(true);
      }
    }
  }

  function syncSnapshotAvailability() {
    const bar = document.getElementById("simSnapshotBar");
    const btnDemo = document.getElementById("btnSimSceneDemo");
    const btnSnap = document.getElementById("btnSimSceneSnapshot");
    const scrubRow = document.getElementById("simScrubRow");
    const scrubber = document.getElementById("simTimelineScrubber");
    const scrubTime = document.getElementById("simScrubTime");

    const rep = state.currentBootReport;
    const hasNodes = Boolean(rep && Array.isArray(rep.nodes) && rep.nodes.length > 0);
    if (!hasNodes) {
      simSceneMode = "demo";
    }

    if (bar) {
      bar.hidden = !hasNodes;
      bar.classList.toggle("hidden", !hasNodes);
    }

    if (hasNodes) {
      const totalMs = Math.max(1000, Number(rep.total_ms) || 18000);
      const reportKey = `${rep.boot_id || ""}|${totalMs}|${rep.nodes.length}`;
      if (scrubber) {
        scrubber.max = String(totalMs);
      }
      if (reportKey !== lastSnapshotReportKey) {
        lastSnapshotReportKey = reportKey;
        simScrubMs = totalMs;
      }
      simScrubMs = Math.max(0, Math.min(totalMs, Number(simScrubMs) || 0));
      if (scrubber) {
        scrubber.value = String(Math.round(simScrubMs));
      }
      if (scrubTime) {
        scrubTime.textContent = `${(simScrubMs / 1000).toFixed(1)}s / ${(totalMs / 1000).toFixed(1)}s`;
      }
    }

    if (btnDemo) {
      const active = simSceneMode === "demo";
      btnDemo.classList.toggle("active", active);
      btnDemo.setAttribute("aria-pressed", String(active));
    }
    if (btnSnap) {
      const active = hasNodes && simSceneMode === "snapshot";
      btnSnap.classList.toggle("active", active);
      btnSnap.setAttribute("aria-pressed", String(active));
    }
    if (scrubRow) {
      const hideScrub = !hasNodes || simSceneMode !== "snapshot";
      scrubRow.hidden = hideScrub;
      scrubRow.classList.toggle("hidden", hideScrub);
    }
  }

  function syncSimulatorChrome() {
    const cfg = state.config || {};

    if (lastLayoutSummary) {
      const badge = document.getElementById("previewThemeName");
      if (badge) {
        badge.textContent = resolveThemeBadgeText(lastLayoutSummary);
      }

      const specEl = document.getElementById("simSpecSub");
      if (specEl) {
        const orientText =
          lastLayoutSummary.orient === "landscape"
            ? bridge.t("sim_orient_landscape")
            : bridge.t("sim_orient_portrait");
        specEl.textContent = bridge.t("sim_spec_tpl", {
          w: lastLayoutSummary.width,
          h: lastLayoutSummary.height,
          cols: lastLayoutSummary.cols,
          rows: lastLayoutSummary.rows,
          orient: orientText,
        });
      }
    }

    theme.syncMonetCanvasSwatch();
    document.querySelectorAll("#themeGrid .md-filter-chip").forEach((chip) => {
      chip.classList.toggle("active", chip.getAttribute("data-theme") === (cfg.theme || "tokyo-night"));
    });

    const btnRotate = document.getElementById("btnSimRotate");
    if (btnRotate) {
      const pref = bridge.normalizeOrientation(cfg.orientation);
      const label = btnRotate.querySelector("[data-sim-rotate-label]");
      if (label) {
        label.textContent =
          pref === "landscape"
            ? bridge.t("sim_orient_landscape")
            : pref === "portrait"
            ? bridge.t("sim_orient_portrait")
            : bridge.t("sim_orient_auto");
      }
      btnRotate.setAttribute("aria-pressed", String(pref !== "auto"));
    }

    const btnScale = document.getElementById("btnSimScaleMode");
    if (btnScale) {
      const mode = state.uiPrefs.simScaleMode || "fit";
      const label = btnScale.querySelector("[data-sim-scale-label]");
      if (label) {
        label.textContent = mode === "fill" ? bridge.t("sim_scale_fill") : bridge.t("sim_scale_fit");
      }
      btnScale.setAttribute("aria-pressed", String(mode === "fill"));
    }

    syncSimResMenu((state.currentReport && state.currentReport.meta) || {});
    syncSnapshotAvailability();
    syncMiniTextChrome();
  }

  function closeSimResMenu(restoreFocus = false) {
    const btn = document.getElementById("btnSimRes");
    const menu = document.getElementById("simResMenu");
    const wasOpen = Boolean(menu && !menu.hidden);
    if (menu) menu.hidden = true;
    if (btn) {
      btn.setAttribute("aria-expanded", "false");
      if (wasOpen && restoreFocus) btn.focus({ preventScroll: true });
    }
    return wasOpen;
  }

  function positionSimResMenu() {
    const btn = document.getElementById("btnSimRes");
    const menu = document.getElementById("simResMenu");
    if (!btn || !menu || menu.hidden) return;
    const rect = btn.getBoundingClientRect();
    const vw = window.innerWidth || 390;
    const vh = window.innerHeight || 780;
    const gap = 6;
    const edgePad = 12;

    menu.style.maxHeight = "";
    const minW = Math.min(vw - edgePad * 2, Math.max(rect.width, 180));
    menu.style.minWidth = `${Math.round(minW)}px`;

    const menuRect = menu.getBoundingClientRect();
    const width = Math.min(vw - edgePad * 2, Math.max(menuRect.width || minW, minW));
    const left = Math.max(edgePad, Math.min(rect.left, vw - width - edgePad));
    menu.style.left = `${Math.round(left)}px`;

    const spaceBelow = Math.max(0, vh - rect.bottom - gap - edgePad);
    const spaceAbove = Math.max(0, rect.top - gap - edgePad);
    const naturalH = Math.min(340, menu.scrollHeight || 200);

    if (spaceBelow < naturalH && spaceAbove > spaceBelow) {
      const maxH = Math.max(48, Math.min(340, spaceAbove));
      const renderedH = Math.min(naturalH, maxH);
      const top = Math.max(edgePad, rect.top - renderedH - gap);
      menu.setAttribute("data-placement", "top");
      menu.style.maxHeight = `${Math.round(maxH)}px`;
      menu.style.top = `${Math.round(top)}px`;
    } else {
      const maxH = Math.max(48, Math.min(340, spaceBelow));
      const renderedH = Math.min(naturalH, maxH);
      const top = Math.max(edgePad, Math.min(vh - edgePad - renderedH, rect.bottom + gap));
      menu.setAttribute("data-placement", "bottom");
      menu.style.maxHeight = `${Math.round(maxH)}px`;
      menu.style.top = `${Math.round(top)}px`;
    }
  }

  function openSimResMenu() {
    if (UI.nav && typeof UI.nav.closeAllMd3Menus === "function") {
      UI.nav.closeAllMd3Menus(true);
    }
    const btn = document.getElementById("btnSimRes");
    const menu = document.getElementById("simResMenu");
    if (!btn || !menu) return;
    menu.hidden = false;
    btn.setAttribute("aria-expanded", "true");
    positionSimResMenu();
    const currentOpt =
      menu.querySelector('.md-menu-option[aria-selected="true"]') ||
      menu.querySelector(".md-menu-option");
    if (currentOpt) currentOpt.focus();
  }

  function isDisplayPanelVisible() {
    const panel = document.getElementById("panel-display");
    return Boolean(
      panel && (panel.classList.contains("active") || panel.classList.contains("leaving"))
    );
  }

  function scheduleSync(immediate = false) {
    if (!canvasEl || !stageEl || !bezelEl) return;
    if (!isDisplayPanelVisible()) {
      syncSimulatorChrome();
      syncMiniPreviewVisibility();
      return;
    }
    if (immediate) {
      if (syncRafId) {
        cancelAnimationFrame(syncRafId);
        syncRafId = 0;
      }
      renderFrame();
      return;
    }
    if (syncRafId) return;
    syncRafId = requestAnimationFrame(() => {
      syncRafId = 0;
      if (!isDisplayPanelVisible()) return;
      renderFrame();
    });
  }

  function syncSimResMenu(meta) {
    const dropdown = document.getElementById("simResDropdown");
    const btn = document.getElementById("btnSimRes");
    const menu = document.getElementById("simResMenu");
    if (!dropdown || !btn || !menu) return;

    const { modes, activeToken, nativeToken } = extractDeviceSupportedModes(meta);
    if (modes.length <= 1) {
      dropdown.hidden = true;
      closeSimResMenu(false);
      return;
    }

    dropdown.hidden = false;
    const selected = resolveSelectedResolution(meta);
    const btnLabel = btn.querySelector("[data-sim-res-label]");
    if (btnLabel) {
      btnLabel.textContent = selected.replace("x", "×");
    }

    const menuKey = `${modes.join(",")}|${selected}|${activeToken}|${nativeToken}|${bridge.activeLang()}`;
    if (menuKey === lastResMenuKey) return;
    lastResMenuKey = menuKey;

    menu.replaceChildren();
    for (const mode of modes) {
      const opt = document.createElement("button");
      opt.type = "button";
      opt.className = "md-menu-option";
      opt.setAttribute("role", "option");
      opt.setAttribute("data-res", mode);
      opt.setAttribute("aria-selected", String(mode === selected));
      opt.appendChild(bridge.createMenuCheckSvg());

      const mainSpan = document.createElement("span");
      mainSpan.className = "md-menu-item-main";
      mainSpan.textContent = mode.replace("x", "×");
      opt.appendChild(mainSpan);

      let tagText = "";
      if (mode === activeToken && (!nativeToken || nativeToken === activeToken)) {
        tagText = bridge.t("sim_res_active");
      } else if (mode === nativeToken && nativeToken !== activeToken) {
        tagText = bridge.t("sim_res_native");
      } else if (mode === activeToken) {
        tagText = bridge.t("sim_res_active");
      }
      if (tagText) {
        const tagSpan = document.createElement("span");
        tagSpan.className = "md-menu-item-tag";
        tagSpan.textContent = tagText;
        opt.appendChild(tagSpan);
      }
      menu.appendChild(opt);
    }
  }

  function setMarginHighlight(durationMs = 1200) {
    marginHighlightUntil = Date.now() + durationMs;
    if (marginClearTimer) clearTimeout(marginClearTimer);
    scheduleSync();
    marginClearTimer = setTimeout(() => {
      marginClearTimer = 0;
      scheduleSync();
    }, durationMs + 30);
  }

  function playFadePreview() {
    if (!canvasEl) return;
    if (fadeAnimId) {
      cancelAnimationFrame(fadeAnimId);
      fadeAnimId = 0;
    }
    if (fadeHoldTimer) {
      clearTimeout(fadeHoldTimer);
      fadeHoldTimer = 0;
    }

    const setCanvasOpacity = (val) => {
      if (canvasEl) canvasEl.style.opacity = val;
      const mini = miniCanvasEl || document.getElementById("tuiMiniCanvas");
      if (mini) {
        miniCanvasEl = mini;
        mini.style.opacity = val;
      }
    };

    const fadeMs = Number((state.config && state.config.fade_out_ms) || 0);
    if (fadeMs <= 0) {
      bridge.showToast(bridge.t("toast_fade_zero"));
      setCanvasOpacity("1");
      return;
    }

    const startTime = performance.now();
    function step(now) {
      const elapsed = now - startTime;
      const progress = Math.min(1, elapsed / fadeMs);
      const alpha = 0.5 * (1 + Math.cos(Math.PI * progress));
      setCanvasOpacity(String(alpha.toFixed(4)));
      if (progress < 1) {
        fadeAnimId = requestAnimationFrame(step);
      } else {
        fadeAnimId = 0;
        fadeHoldTimer = setTimeout(() => {
          fadeHoldTimer = 0;
          setCanvasOpacity("1");
        }, 380);
      }
    }
    fadeAnimId = requestAnimationFrame(step);
  }

  const MAX_WALLPAPER_BYTES = 4 * 1024 * 1024;

  function resetBackdropToGrid() {
    const el = backdropEl || document.getElementById("tuiSimBackdrop");
    if (el) {
      el.classList.remove("has-wallpaper");
      el.style.backgroundImage = "";
    }
    syncMiniBackdrop();
    if (wallpaperBlobUrl) {
      try {
        URL.revokeObjectURL(wallpaperBlobUrl);
      } catch (_) {}
      wallpaperBlobUrl = "";
    }
  }

  function sniffImageMime(bytes) {
    if (!bytes || bytes.length < 12) return "";
    if (
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4e &&
      bytes[3] === 0x47 &&
      bytes[4] === 0x0d &&
      bytes[5] === 0x0a &&
      bytes[6] === 0x1a &&
      bytes[7] === 0x0a
    ) {
      return "image/png";
    }
    if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
      return "image/jpeg";
    }
    if (
      bytes[0] === 0x52 &&
      bytes[1] === 0x49 &&
      bytes[2] === 0x46 &&
      bytes[3] === 0x46 &&
      bytes[8] === 0x57 &&
      bytes[9] === 0x45 &&
      bytes[10] === 0x42 &&
      bytes[11] === 0x50
    ) {
      return "image/webp";
    }
    if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) {
      return "image/gif";
    }
    if (bytes[0] === 0x42 && bytes[1] === 0x4d) {
      return "image/bmp";
    }
    if (bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70) {
      const brand = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]);
      if (brand === "avif" || brand === "avis") return "image/avif";
      if (brand === "heic" || brand === "heix" || brand === "mif1") return "image/heic";
    }
    return "";
  }

  function extractDumpsysSection(dumpText, sectionHeader) {
    if (!dumpText) return "";
    const idx = dumpText.indexOf(sectionHeader);
    if (idx < 0) return "";
    const after = dumpText.slice(idx + sectionHeader.length);
    const nextMatch = after.match(/\r?\n[A-Z][A-Za-z0-9 _-]+:/);
    return nextMatch ? after.slice(0, nextMatch.index) : after;
  }

  function extractUserBlock(sectionText, uid) {
    if (!sectionText) return { found: false, text: "" };
    const re = new RegExp(`(^|\\r?\\n)\\s*User\\s+${uid}\\s*:`);
    const match = sectionText.match(re);
    if (!match) {
      const hasAnyUser = /(^|\r?\n)\s*User\s+\d+\s*:/.test(sectionText);
      return hasAnyUser ? { found: false, text: "" } : { found: Boolean(sectionText.trim()), text: sectionText };
    }
    const start = (match.index || 0) + match[0].length;
    const rest = sectionText.slice(start);
    const nextUser = rest.match(/\r?\n\s*User\s+\d+\s*:/);
    return {
      found: true,
      text: nextUser ? rest.slice(0, nextUser.index) : rest,
    };
  }

  function extractWallpaperComponent(blockText) {
    if (!blockText) return "";
    const match = blockText.match(/mWallpaperComponent\s*=\s*([^\r\n]+)/);
    if (!match) return "";
    const val = match[1].trim();
    return val === "null" ? "" : val;
  }

  function isLiveWallpaperComponent(comp) {
    return Boolean(comp) && !/ImageWallpaper/i.test(comp);
  }

  function selectLockscreenWallpaperPath(rawStdout) {
    const text = String(rawStdout || "");
    const splitIdx = text.indexOf("===DUMPSYS===");
    const headText = splitIdx >= 0 ? text.slice(0, splitIdx) : text;
    const dumpText = splitIdx >= 0 ? text.slice(splitIdx + "===DUMPSYS===".length) : "";

    let uid = "0";
    const files = new Map();
    const lockImageExtras = [];
    for (const rawLine of headText.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line) continue;
      if (line.startsWith("UID=")) {
        const parsedUid = line.slice(4).replace(/[^0-9]/g, "");
        if (parsedUid) uid = parsedUid;
      } else if (line.startsWith("FILE|")) {
        const parts = line.split("|");
        if (parts.length >= 3) {
          const p = parts[1];
          const sz = Number(parts[2]) || 0;
          if (p && sz > 32 && sz <= MAX_WALLPAPER_BYTES) {
            files.set(p, sz);
            if (p.includes("/wallpaper_lock_images/")) {
              lockImageExtras.push(p);
            }
          }
        }
      }
    }

    const lockSection = extractDumpsysSection(dumpText, "Lock wallpaper state:");
    const sysSection = extractDumpsysSection(dumpText, "System wallpaper state:");
    const lockUser = extractUserBlock(lockSection, uid);
    const sysUser = extractUserBlock(sysSection, uid);
    const lockComp = extractWallpaperComponent(lockUser.text);
    const sysComp = extractWallpaperComponent(sysUser.text);

    if (lockUser.found && isLiveWallpaperComponent(lockComp)) {
      return "";
    }

    const dedicatedCandidates = [
      `/data/system/users/${uid}/wallpaper_lock`,
      ...lockImageExtras,
      "/data/system/theme/lock_wallpaper",
      `/data/system/users/${uid}/wallpaper_lock_orig`,
    ];
    for (const candidate of dedicatedCandidates) {
      if (files.has(candidate)) {
        return candidate;
      }
    }

    if (lockUser.found) {
      return "";
    }
    if (isLiveWallpaperComponent(sysComp)) {
      return "";
    }

    const sharedCandidates = [
      `/data/system/users/${uid}/wallpaper`,
      `/data/system/users/${uid}/wallpaper_orig`,
    ];
    for (const candidate of sharedCandidates) {
      if (files.has(candidate)) {
        return candidate;
      }
    }
    return "";
  }

  function decodeBase64ToBytes(rawB64) {
    const clean = String(rawB64 || "").replace(/\s+/g, "");
    if (!clean) return null;
    try {
      const bin = atob(clean);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i += 1) {
        bytes[i] = bin.charCodeAt(i);
      }
      return bytes;
    } catch (_) {
      return null;
    }
  }

  function validateImageUrl(url) {
    return new Promise((resolve) => {
      const img = new Image();
      let settled = false;
      const done = (ok) => {
        if (settled) return;
        settled = true;
        resolve(ok);
      };
      img.onload = () => {
        if (typeof img.decode === "function") {
          img
            .decode()
            .then(() => done(img.naturalWidth > 0 && img.naturalHeight > 0))
            .catch(() => done(img.naturalWidth > 0 && img.naturalHeight > 0));
        } else {
          done(img.naturalWidth > 0 && img.naturalHeight > 0);
        }
      };
      img.onerror = () => done(false);
      img.src = url;
    });
  }

  function probeLockscreenWallpaper() {
    if (!backdropEl) {
      backdropEl = document.getElementById("tuiSimBackdrop");
    }
    if (!state.isNativeBridge || !backdropEl) {
      resetBackdropToGrid();
      return Promise.resolve(false);
    }
    if (wallpaperProbePromise) {
      return wallpaperProbePromise;
    }

    wallpaperProbePromise = (async () => {
      try {
        const probeCmd =
          `uid=$(/system/bin/am get-current-user 2>/dev/null | tr -cd '0-9'); ` +
          `[ -n "$uid" ] || uid=0; ` +
          `echo "UID=$uid"; ` +
          `for p in ` +
          `"/data/system/users/$uid/wallpaper_lock" ` +
          `"/data/system/users/$uid/wallpaper_lock_orig" ` +
          `"/data/system/theme/lock_wallpaper" ` +
          `"/data/system/users/$uid/wallpaper" ` +
          `"/data/system/users/$uid/wallpaper_orig"; do ` +
          `if [ -f "$p" ]; then sz=$(wc -c < "$p" 2>/dev/null | tr -cd '0-9'); echo "FILE|$p|\${sz:-0}"; fi; ` +
          `done; ` +
          `if [ -d "/data/system/users/$uid/wallpaper_lock_images" ]; then ` +
          `for p in "/data/system/users/$uid/wallpaper_lock_images"/*; do ` +
          `if [ -f "$p" ]; then sz=$(wc -c < "$p" 2>/dev/null | tr -cd '0-9'); echo "FILE|$p|\${sz:-0}"; break; fi; ` +
          `done; ` +
          `fi; ` +
          `echo "===DUMPSYS==="; ` +
          `/system/bin/dumpsys wallpaper 2>/dev/null || true`;

        const metaRes = await bridge.execRootWithTimeout(probeCmd, 2800);
        if (metaRes.errno !== 0) {
          resetBackdropToGrid();
          return false;
        }
        const chosenPath = selectLockscreenWallpaperPath(metaRes.stdout);
        if (!chosenPath) {
          resetBackdropToGrid();
          return false;
        }

        const readCmd = `/system/bin/base64 < ${bridge.shQuote(chosenPath)} | tr -d '\\r\\n '`;
        const imgRes = await bridge.execRootWithTimeout(readCmd, 6000);
        if (imgRes.errno !== 0 || !imgRes.stdout) {
          resetBackdropToGrid();
          return false;
        }

        const bytes = decodeBase64ToBytes(imgRes.stdout);
        const mime = sniffImageMime(bytes);
        if (!bytes || !mime) {
          resetBackdropToGrid();
          return false;
        }

        const blob = new Blob([bytes], { type: mime });
        const nextUrl = URL.createObjectURL(blob);
        const valid = await validateImageUrl(nextUrl);
        if (!valid) {
          try {
            URL.revokeObjectURL(nextUrl);
          } catch (_) {}
          resetBackdropToGrid();
          return false;
        }

        const prevUrl = wallpaperBlobUrl;
        wallpaperBlobUrl = nextUrl;
        if (backdropEl) {
          backdropEl.style.backgroundImage = `url("${nextUrl}")`;
          backdropEl.classList.add("has-wallpaper");
        }
        syncMiniBackdrop();
        if (prevUrl && prevUrl !== nextUrl) {
          try {
            URL.revokeObjectURL(prevUrl);
          } catch (_) {}
        }
        return true;
      } catch (_) {
        resetBackdropToGrid();
        return false;
      } finally {
        wallpaperProbePromise = null;
      }
    })();

    return wallpaperProbePromise;
  }

  function loadBundledNerdFont() {
    if (!state.isNativeBridge || typeof FontFace !== "function" || !document.fonts) {
      return Promise.resolve(false);
    }
    if (nerdFontLoaded) {
      return Promise.resolve(true);
    }
    if (nerdFontLoadPromise) {
      return nerdFontLoadPromise;
    }

    nerdFontLoadPromise = (async () => {
      try {
        const cmd =
          'p="/data/adb/modules/bootvine/fonts/bootvine-mono.ttf"; ' +
          'if [ -f "$p" ]; then sz=$(wc -c < "$p" 2>/dev/null | tr -cd \'0-9\'); ' +
          'if [ -n "$sz" ] && [ "$sz" -ge 1024 ] && [ "$sz" -le 8388608 ]; then ' +
          "/system/bin/base64 < \"$p\" | tr -d '\\r\\n '; fi; fi";
        const res = await bridge.execRootWithTimeout(cmd, 8000);
        if (!res || res.errno !== 0 || !res.stdout) {
          return false;
        }
        const bytes = decodeBase64ToBytes(res.stdout);
        if (!bytes || bytes.byteLength < 1024) {
          return false;
        }
        const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
        const face = new FontFace("BootvineMono", buffer);
        const loaded = await face.load();
        document.fonts.add(loaded);
        activeFontStack = `"BootvineMono", ${FONT_STACK}`;
        nerdFontLoaded = true;
        scheduleSync(true);
        return true;
      } catch (_) {
        return false;
      }
    })();

    return nerdFontLoadPromise;
  }

  function bindSimulatorUi() {
    canvasEl = document.getElementById("tuiSimCanvas");
    stageEl = document.getElementById("tuiSimStage");
    bezelEl = document.getElementById("tuiSimBezel");
    backdropEl = document.getElementById("tuiSimBackdrop");
    miniDockEl = document.getElementById("simMiniDock");
    miniBezelEl = document.getElementById("tuiMiniBezel");
    miniBackdropEl = document.getElementById("tuiMiniBackdrop");
    miniCanvasEl = document.getElementById("tuiMiniCanvas");
    if (!canvasEl || !stageEl || !bezelEl) return;

    if (typeof ResizeObserver !== "undefined" && !resizeObserver) {
      resizeObserver = new ResizeObserver(() => {
        scheduleSync();
      });
      resizeObserver.observe(stageEl);
    }

    const btnRotate = document.getElementById("btnSimRotate");
    if (btnRotate) {
      btnRotate.addEventListener("click", () => {
        const order = ["auto", "portrait", "landscape"];
        const cur = bridge.normalizeOrientation(state.config && state.config.orientation);
        const next = order[(order.indexOf(cur) + 1) % order.length];
        if (typeof UI.setOrientation === "function") {
          UI.setOrientation(next);
        } else {
          state.config.orientation = next;
          scheduleSync(true);
        }
      });
    }

    const btnScale = document.getElementById("btnSimScaleMode");
    if (btnScale) {
      btnScale.addEventListener("click", () => {
        const next = (state.uiPrefs.simScaleMode || "fit") === "fill" ? "fit" : "fill";
        state.uiPrefs.simScaleMode = next;
        bridge.saveUiPrefs();
        scheduleSync(true);
      });
    }

    const btnFade = document.getElementById("btnSimFade");
    if (btnFade) {
      btnFade.addEventListener("click", playFadePreview);
    }

    const btnMiniToggle = document.getElementById("btnSimMiniToggle");
    if (btnMiniToggle) {
      btnMiniToggle.addEventListener("click", () => {
        if (isShortMiniViewport()) {
          const prefCollapsed = Boolean(state.uiPrefs && state.uiPrefs.miniPreviewCollapsed);
          const currentlyCollapsed = prefCollapsed || !shortViewportForceExpand;
          if (currentlyCollapsed) {
            shortViewportForceExpand = true;
            if (prefCollapsed) {
              state.uiPrefs.miniPreviewCollapsed = false;
              bridge.saveUiPrefs();
            }
          } else {
            shortViewportForceExpand = false;
          }
        } else {
          state.uiPrefs.miniPreviewCollapsed = !state.uiPrefs.miniPreviewCollapsed;
          bridge.saveUiPrefs();
        }
        syncMiniPreviewVisibility();
      });
    }

    const btnSceneDemo = document.getElementById("btnSimSceneDemo");
    if (btnSceneDemo) {
      btnSceneDemo.addEventListener("click", () => {
        if (simSceneMode === "demo") return;
        simSceneMode = "demo";
        syncSnapshotAvailability();
        scheduleSync(true);
      });
    }

    const btnSceneSnapshot = document.getElementById("btnSimSceneSnapshot");
    if (btnSceneSnapshot) {
      btnSceneSnapshot.addEventListener("click", () => {
        const rep = state.currentBootReport;
        if (!rep || !Array.isArray(rep.nodes) || rep.nodes.length === 0) return;
        if (simSceneMode === "snapshot") return;
        simSceneMode = "snapshot";
        syncSnapshotAvailability();
        scheduleSync(true);
      });
    }

    const scrubber = document.getElementById("simTimelineScrubber");
    if (scrubber) {
      scrubber.addEventListener("input", () => {
        const rawVal = Number(scrubber.value) || 0;
        const maxVal = Number(scrubber.max) || 0;
        const stepVal = Math.max(1, Number(scrubber.step) || 50);
        simScrubMs = maxVal > 0 && rawVal + stepVal > maxVal ? maxVal : rawVal;
        syncSnapshotAvailability();
        scheduleSync();
      });
    }

    const panelDisplay = document.getElementById("panel-display");
    if (panelDisplay && miniBoundPanel !== panelDisplay) {
      miniBoundPanel = panelDisplay;
      panelDisplay.addEventListener(
        "scroll",
        () => {
          if (miniScrollRafId) return;
          miniScrollRafId = requestAnimationFrame(() => {
            miniScrollRafId = 0;
            syncMiniPreviewVisibility();
          });
        },
        { passive: true }
      );
      window.addEventListener(
        "resize",
        () => {
          closeSimResMenu(false);
          syncMiniPreviewVisibility();
        },
        { passive: true }
      );
      if (typeof MutationObserver !== "undefined" && !miniClassObserver) {
        miniClassObserver = new MutationObserver(() => {
          syncMiniPreviewVisibility();
        });
        miniClassObserver.observe(panelDisplay, {
          attributes: true,
          attributeFilter: ["class"],
        });
      }
    }

    const btnRes = document.getElementById("btnSimRes");
    const resMenu = document.getElementById("simResMenu");
    const resDropdown = document.getElementById("simResDropdown");
    if (btnRes && resMenu && resDropdown) {
      if (resMenu.parentNode !== document.body) {
        document.body.appendChild(resMenu);
      }

      btnRes.addEventListener("click", (e) => {
        e.stopPropagation();
        if (resMenu.hidden) {
          openSimResMenu();
        } else {
          closeSimResMenu(false);
        }
      });

      btnRes.addEventListener("keydown", (e) => {
        if (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "Enter" || e.key === " ") {
          if (resMenu.hidden) {
            e.preventDefault();
            openSimResMenu();
          }
        } else if (e.key === "Escape" && !resMenu.hidden) {
          e.preventDefault();
          e.stopPropagation();
          closeSimResMenu(false);
        }
      });

      resMenu.addEventListener("click", (e) => {
        const opt = e.target instanceof Element ? e.target.closest(".md-menu-option") : null;
        if (!opt) return;
        const chosen = opt.getAttribute("data-res");
        if (!chosen) return;
        if (state.isNativeBridge) {
          const { activeToken } = extractDeviceSupportedModes(
            (state.currentReport && state.currentReport.meta) || {}
          );
          simSessionRes = chosen === activeToken ? "" : chosen;
        } else {
          state.uiPrefs.simDemoRes = chosen;
          bridge.saveUiPrefs();
          /* @DEMO_START */
          if (UI.demo) {
            state.currentReport = UI.demo.buildDemoMockReport(state.config);
          }
          /* @DEMO_END */
        }
        closeSimResMenu(true);
        scheduleSync(true);
      });

      resMenu.addEventListener("keydown", (e) => {
        const opts = Array.from(resMenu.querySelectorAll(".md-menu-option"));
        if (!opts.length) return;
        const idx = opts.indexOf(document.activeElement);
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          closeSimResMenu(true);
        } else if (e.key === "Tab") {
          closeSimResMenu(false);
        } else if (e.key === "ArrowDown") {
          e.preventDefault();
          opts[(idx + 1) % opts.length].focus();
        } else if (e.key === "ArrowUp") {
          e.preventDefault();
          opts[idx <= 0 ? opts.length - 1 : idx - 1].focus();
        } else if (e.key === "Home") {
          e.preventDefault();
          opts[0].focus();
        } else if (e.key === "End") {
          e.preventDefault();
          opts[opts.length - 1].focus();
        }
      });

      document.addEventListener("pointerdown", (e) => {
        if (
          !resMenu.hidden &&
          !(e.target instanceof Node && (resMenu.contains(e.target) || btnRes.contains(e.target)))
        ) {
          closeSimResMenu(false);
        }
      });

      document.addEventListener(
        "scroll",
        (e) => {
          if (resMenu.hidden) return;
          if (e.target instanceof Element && e.target.closest("#simResMenu")) {
            return;
          }
          closeSimResMenu(false);
        },
        { capture: true, passive: true }
      );
    }

    syncSnapshotAvailability();
    syncMiniPreviewVisibility();
    scheduleSync();
  }

  UI.sim = {
    sync: scheduleSync,
    computeEffectiveColumns,
    resolveSelectedResolution,
    computeSurfaceGridLayout,
    computeHeightsShare,
    resolveSceneGlyphs,
    formatUnitKindTag,
    computeTreeColumnLayout,
    classifyJournalLine,
    selectFailureTelling,
    computeFailurePanelHeight,
    computeFailureColumnWidths,
    buildFailureLines,
    syncStickyColumns: () => {},
    setMarginHighlight,
    playFadePreview,
    probeLockscreenWallpaper,
    loadBundledNerdFont,
    syncSnapshotAvailability,
    syncMiniPreviewVisibility,
    bindSimulatorUi,
    closeResMenu: () => closeSimResMenu(false),
    getLastLayout: () => lastLayoutSummary,
  };
})();
