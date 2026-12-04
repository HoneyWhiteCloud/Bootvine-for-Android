(() => {
  "use strict";

  const UI = (window.BootvineUI = window.BootvineUI || {});
  const { state, bridge, theme } = UI;

  const TEXT_ROW_HEIGHT = 1;
  const RULED_ROW_HEIGHT = 2;
  const PANEL_MINIMUM_HEIGHT = 4;
  const MIN_TIMELINE_HEIGHT = RULED_ROW_HEIGHT + PANEL_MINIMUM_HEIGHT;
  const ANNOTATION_COLUMN_WIDTH = 9;
  const COLUMN_GAP_WIDTH = 1;
  const TIMELINE_LABEL_WIDTH = 28;
  const AXIS_STEPS_SEC = [1, 2, 5, 10, 15, 30, 60];

  let canvasEl = null;
  let stageEl = null;
  let bezelEl = null;
  let resizeObserver = null;
  let fadeAnimId = 0;
  let fadeHoldTimer = 0;
  let marginHighlightUntil = 0;
  let marginClearTimer = 0;
  let lastLayoutSummary = null;

  const FONT_STACK =
    '"JetBrains Mono", "Fira Code", "Cascadia Mono", "SFMono-Regular", ui-monospace, Consolas, monospace';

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

  function resolveOrientedSize(rawW, rawH) {
    const pref = state.uiPrefs.simOrientation || "auto";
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

  function computeSurfaceGridLayout(ctx, width, height, cfg) {
    const padXRaw = Number(cfg.pad_x) || 0;
    const padTopRaw = Number(cfg.pad_top) || 0;
    const padBottomRaw = Number(cfg.pad_bottom) || 0;

    const padX = padXRaw > 0 ? padXRaw : Math.max(24, Math.floor(width / 36));
    const padTop = padTopRaw > 0 ? padTopRaw : Math.max(80, Math.floor(height / 25));
    const padBottom = padBottomRaw > 0 ? padBottomRaw : Math.max(48, Math.floor(height / 36));

    const usableW = Math.max(320, width - padX * 2);
    const usableH = Math.max(480, height - padTop - padBottom);

    const targetCols = Math.max(44, Math.min(140, Number(cfg.columns) || 68));
    let effectiveCols = targetCols;
    if (width >= Math.round(height * 0.78) && targetCols <= 76) {
      const aspectBoost = width / Math.max(1, height * 0.56);
      effectiveCols = Math.min(124, Math.max(targetCols, Math.round(targetCols * aspectBoost)));
    }

    const targetCellWidth = usableW / effectiveCols;
    const probeSize = 48;
    ctx.font = `500 ${probeSize}px ${FONT_STACK}`;
    const measured = ctx.measureText("M").width || probeSize * 0.6;
    let textSize = Math.max(10, Math.min(96, (targetCellWidth / measured) * probeSize));

    ctx.font = `500 ${textSize}px ${FONT_STACK}`;
    let mWidth = ctx.measureText("M").width || textSize * 0.6;
    if (Math.abs(mWidth - targetCellWidth) > 0.25) {
      textSize = Math.max(10, Math.min(96, textSize * (targetCellWidth / Math.max(1, mWidth))));
      ctx.font = `500 ${textSize}px ${FONT_STACK}`;
      mWidth = ctx.measureText("M").width || textSize * 0.6;
    }

    const cellW = Math.max(6, Math.round(mWidth));
    const lineHeightRatio = Math.max(0.85, Math.min(1.8, (Number(cfg.line_height_percent) || 104) / 100));
    const approxTextHeight = textSize * 1.14;
    const cellH = Math.max(14, Math.round(approxTextHeight * lineHeightRatio));

    const cols = Math.max(44, Math.floor(usableW / cellW));
    const rows = Math.max(20, Math.floor(usableH / cellH));
    const originX = Math.floor((width - cols * cellW) / 2);
    const originY = padTop + Math.max(0, Math.floor((usableH - rows * cellH) / 4));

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

  function computeHeightsShare(free, treeNeed, failuresNeed, timelineNeed) {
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

  function computeEffectiveTier(cfg) {
    const mode = cfg.edition_mode || "auto";
    if (mode === "basic") return "basic";
    const kmsg = Boolean(cfg.enable_kmsg);
    const logcat = Boolean(cfg.enable_logcat);
    const probe = Boolean(cfg.enable_vendor_probe);
    if (mode === "advanced") return kmsg || logcat ? "advanced" : "basic";
    if (kmsg && logcat && probe) return "full";
    if (kmsg || logcat) return "advanced";
    return "basic";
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
    const clean = k.split("-")[0];
    return `Linux ${clean}`;
  }

  function buildSimulatedScene(cfg) {
    const meta = (state.currentReport && state.currentReport.meta) || {};
    const tier = computeEffectiveTier(cfg);
    const nerd = (cfg.nerd_icons || "auto") !== "never";

    const hostLabel = (cfg.custom_host || "").trim() || meta.host_label || "OnePlus 13";
    const sysLabel = (cfg.custom_system || "").trim() || meta.rom_label || "ColorOS 16";
    const kernelLabel = formatKernelLabel(meta.kernel_release, cfg.hide_kernel_suffix !== false);

    const done = nerd ? "✓" : "+";
    const failed = nerd ? "×" : "x";
    const runningMark = nerd ? "►" : ">";
    const spinner = nerd ? "◐" : "*";
    const waiting = nerd ? "⏸" : " ";
    const stageCur = nerd ? "◆" : "*";
    const stageUp = nerd ? "◇" : "o";
    const ruleCorner = nerd ? "╭─" : "─";
    const sep = nerd ? " │ " : " | ";
    const ellipsis = nerd ? "…" : "...";
    const bracketed = !nerd;

    const stage1 = {
      label: "Stage 1",
      tookText: "9.4s",
      unitsText: tier === "basic" ? "14 units" : "28 units",
      failedCount: 0,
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
        kind: "service",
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
          kind: "service",
          desc: "zygisk_next, shamiko",
          elapsedMs: 0,
        });
      }
      treeRows.push({
        prefix: "   │  └─ ",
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
          kind: "service",
          desc: "custom extra_daemons",
          elapsedMs: 0,
        });
      }
    });

    treeRows.push({
      prefix: "   └─ ",
      role: "upcoming_stage",
      name: "boot-done.target",
      kind: "target",
      desc: "Android Boot Completed",
      elapsedMs: 0,
    });

    const ignored = new Set(
      (Array.isArray(cfg.ignored_failures) ? cfg.ignored_failures : []).map((s) =>
        String(s || "").trim().toLowerCase()
      )
    );
    const candidateFailures = [
      {
        name: "vendor.qti.dsp-hal",
        reason: "exited with status 1",
        logs: ["init: service 'vendor.dsp-hal' (pid 1048) exited"],
      },
      {
        name: "wifisar",
        reason: "exit code 255",
        logs: ["init: wifisar exited while probing SAR table"],
      },
    ];
    const failures = cfg.show_failures
      ? candidateFailures.filter((f) => !ignored.has(f.name.toLowerCase()))
      : [];

    const hideMs = Number(cfg.hide_shorter_ms) || 0;
    const maxRuns = Math.max(1, Math.min(10, Number(cfg.max_timeline_runs) || 5));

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
      hostLabel,
      sysLabel,
      kernelLabel,
      nowSec: 17.8,
      stage1EndSec: 9.4,
      hideMs,
      maxRuns,
      nerd,
      bracketed,
      done,
      failed,
      runningMark,
      spinner,
      waiting,
      stageCur,
      stageUp,
      ruleCorner,
      sep,
      ellipsis,
      stage1,
      stage2,
      treeRows,
      failures,
      milestones,
      finishedCandidates,
      runningRuns,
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
    const arrowW = scene.nerd ? Math.max(6, Math.round(cellH * 0.44)) : Math.round(cellW * 1.1);

    ctx.font = `700 ${Math.round(textSize * 0.94)}px ${FONT_STACK}`;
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
    if (scene.nerd) {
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
        const nextBg = idx + 1 < segments.length ? segments[idx + 1].bg : null;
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
      ctx.fillStyle = pal.fg;
      const asciiStr = truncateChars(
        `${scene.hostLabel} | ${scene.sysLabel} | ${scene.kernelLabel}`,
        Math.floor(maxSegArea / cellW)
      );
      ctx.fillText(asciiStr, originX, midY);
    }

    ctx.fillStyle = pal.fg;
    ctx.font = `700 ${Math.round(textSize * 0.94)}px ${FONT_STACK}`;
    const clockW = ctx.measureText(clockText).width;
    ctx.fillText(clockText, rightBound - clockW, midY);
  }

  function drawStagesSummary(ctx, layout, pal, scene, rowIdx) {
    const { originX, cols, cellW, textSize } = layout;
    const cy = rowCenterY(layout, rowIdx);
    const maxX = originX + cols * cellW;
    ctx.font = `500 ${Math.round(textSize * 0.92)}px ${FONT_STACK}`;
    ctx.textBaseline = "middle";

    const spans = [
      { text: "├─ ", color: pal.muted },
      { text: scene.stage1.label.padEnd(ANNOTATION_COLUMN_WIDTH, " "), color: pal.soft },
      { text: `${scene.done} done in ${scene.stage1.tookText}`, color: pal.ok },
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

  function renderUnitTree(ctx, layout, pal, scene, startRow, treeHeight) {
    if (treeHeight < TEXT_ROW_HEIGHT) return;
    const { originX, cols, cellW, textSize, compactCols } = layout;

    const flexTotal = Math.max(
      12,
      cols - ANNOTATION_COLUMN_WIDTH * 2 - COLUMN_GAP_WIDTH * 3
    );
    const candLabelCols = Math.floor((flexTotal * 3) / 5);
    const candDescCols = flexTotal - candLabelCols;
    const showsAnnotations = !compactCols && candDescCols >= ANNOTATION_COLUMN_WIDTH;

    const labelCols = showsAnnotations
      ? candLabelCols
      : Math.max(16, cols - ANNOTATION_COLUMN_WIDTH - COLUMN_GAP_WIDTH);
    const kindCol = labelCols + COLUMN_GAP_WIDTH;
    const descCol = kindCol + ANNOTATION_COLUMN_WIDTH + COLUMN_GAP_WIDTH;
    const descCols = candDescCols;

    // Header row of UnitTree (Stage 2 header + column names)
    const hy = rowCenterY(layout, startRow);
    ctx.textBaseline = "middle";
    let hx = originX;
    ctx.font = `500 ${Math.round(textSize * 0.92)}px ${FONT_STACK}`;
    ctx.fillStyle = pal.muted;
    ctx.fillText("└─ ", hx, hy);
    hx += ctx.measureText("└─ ").width;

    ctx.font = `700 ${Math.round(textSize * 0.92)}px ${FONT_STACK}`;
    ctx.fillStyle = pal.secondary;
    const pLabel = scene.stage2.label.padEnd(ANNOTATION_COLUMN_WIDTH, " ");
    ctx.fillText(pLabel, hx, hy);
    hx += ctx.measureText(pLabel).width;

    ctx.font = `500 ${Math.round(textSize * 0.92)}px ${FONT_STACK}`;
    ctx.fillText(scene.stage2.elapsedText, hx, hy);

    if (hx - originX + ctx.measureText(scene.stage2.elapsedText).width <= labelCols * cellW) {
      ctx.font = `500 ${Math.round(textSize * 0.88)}px ${FONT_STACK}`;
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
      ctx.font = `500 ${Math.round(textSize * 0.92)}px ${FONT_STACK}`;
      ctx.fillStyle = pal.muted;
      ctx.fillText(row.prefix, x, ry);
      x += ctx.measureText(row.prefix).width;

      const marker = formatTreeMarker(scene, row.role, pal);
      ctx.fillStyle = marker.color;
      ctx.fillText(marker.text, x, ry);
      x += ctx.measureText(marker.text).width;

      const labelStyle = getTreeLabelStyle(row.role, pal);
      ctx.font = `${labelStyle.bold ? 700 : 500} ${Math.round(textSize * 0.92)}px ${FONT_STACK}`;
      const usedCols = Math.ceil((x - originX) / cellW);
      const room = Math.max(4, labelCols - usedCols);
      ctx.fillStyle = labelStyle.color;
      ctx.fillText(truncateChars(row.name, room), x, ry);

      if (showsAnnotations) {
        ctx.font = `500 ${Math.round(textSize * 0.88)}px ${FONT_STACK}`;
        ctx.fillStyle = pal.muted;
        ctx.fillText(truncateChars(row.kind, ANNOTATION_COLUMN_WIDTH), originX + kindCol * cellW, ry);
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
      ctx.font = `500 ${Math.round(textSize * 0.88)}px ${FONT_STACK}`;
      ctx.textBaseline = "middle";
      ctx.fillStyle = pal.muted;
      ctx.fillText(`   ${scene.ellipsis} ${hiddenCount} more`, originX, oy);
    }
  }

  function drawSectionRule(ctx, layout, pal, rowIdx, title, titleColor, cornerGlyph) {
    const { originX, cols, cellW, cellH, textSize } = layout;
    const cy = rowCenterY(layout, rowIdx);
    ctx.font = `700 ${Math.round(textSize * 0.92)}px ${FONT_STACK}`;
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

  function buildFailureLines(failures, innerRows, widthCols, scene, pal) {
    if (innerRows <= 0 || failures.length === 0) return [];
    const lines = [];
    if (failures.length > innerRows) {
      const headlineRows = Math.max(0, innerRows - 1);
      for (let i = 0; i < headlineRows; i++) {
        lines.push({ kind: "headline", fail: failures[i] });
      }
      lines.push({
        kind: "overflow",
        text: `${scene.ellipsis} ${failures.length - headlineRows} more failed`,
      });
      return lines;
    }

    let spareRows = innerRows - failures.length;
    for (const fail of failures) {
      lines.push({ kind: "headline", fail });
      const keepLogs = Math.min(fail.logs.length, spareRows);
      spareRows -= keepLogs;
      for (let j = 0; j < keepLogs; j++) {
        lines.push({
          kind: "log",
          text: `   ${truncateChars(fail.logs[j], Math.max(8, widthCols - 3))}`,
          color: pal.soft,
        });
      }
    }
    return lines;
  }

  function renderFailurePanel(ctx, layout, pal, scene, startRow, panelHeight) {
    if (panelHeight < RULED_ROW_HEIGHT) return;
    const { originX, cols, textSize } = layout;
    drawSectionRule(ctx, layout, pal, startRow, "Failures", pal.err, scene.ruleCorner);

    const innerRows = Math.max(0, panelHeight - TEXT_ROW_HEIGHT);
    const lines = buildFailureLines(scene.failures, innerRows, cols, scene, pal);
    lines.forEach((line, idx) => {
      const cy = rowCenterY(layout, startRow + TEXT_ROW_HEIGHT + idx);
      ctx.textBaseline = "middle";
      if (line.kind === "headline") {
        let x = originX;
        const mark = `${scene.failed} `;
        ctx.font = `500 ${Math.round(textSize * 0.9)}px ${FONT_STACK}`;
        ctx.fillStyle = pal.err;
        ctx.fillText(mark, x, cy);
        x += ctx.measureText(mark).width;

        ctx.font = `700 ${Math.round(textSize * 0.9)}px ${FONT_STACK}`;
        const label = truncateChars(line.fail.name, Math.max(6, cols - 4));
        ctx.fillText(label, x, cy);
        x += ctx.measureText(label).width;

        const reasonRoom = cols - 2 - label.length - 2;
        if (reasonRoom > 2 && line.fail.reason) {
          ctx.font = `500 ${Math.round(textSize * 0.88)}px ${FONT_STACK}`;
          ctx.fillStyle = pal.fg;
          ctx.fillText("  " + truncateChars(line.fail.reason, reasonRoom), x, cy);
        }
      } else if (line.kind === "log") {
        ctx.font = `500 ${Math.round(textSize * 0.88)}px ${FONT_STACK}`;
        ctx.fillStyle = line.color;
        ctx.fillText(line.text, originX, cy);
      } else {
        ctx.font = `500 ${Math.round(textSize * 0.88)}px ${FONT_STACK}`;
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
    if (panelHeight < MIN_TIMELINE_HEIGHT) return;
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
    ctx.font = `500 ${Math.round(textSize * 0.86)}px ${FONT_STACK}`;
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
        segments: [{ fromSec: m.fromSec, toSec: m.toSec, color: pal.teal }],
      })),
      ...finishedShown.map((r) => ({
        mark: `${scene.done} `,
        markColor: pal.ok,
        label: r.label,
        labelColor: pal.soft,
        segments: [{ fromSec: r.fromSec, toSec: r.toSec, color: pal.ok }],
      })),
      ...scene.runningRuns.map((r) => ({
        mark: `${scene.runningMark} `,
        markColor: pal.warn,
        label: r.label,
        labelColor: pal.fg,
        segments: [
          ...(r.sinceSec > r.queuedSec
            ? [{ fromSec: r.queuedSec, toSec: r.sinceSec, color: pal.muted }]
            : []),
          { fromSec: r.sinceSec, toSec: scene.nowSec, color: pal.warn },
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

    const segH = Math.max(4, Math.round(cellH * 0.42));
    entries.forEach((entry, idx) => {
      const cy = rowCenterY(layout, startRow + RULED_ROW_HEIGHT + idx);
      ctx.font = `500 ${Math.round(textSize * 0.88)}px ${FONT_STACK}`;
      ctx.textBaseline = "middle";

      ctx.fillStyle = entry.markColor;
      ctx.fillText(entry.mark, originX, cy);
      const mw = ctx.measureText(entry.mark).width;

      ctx.fillStyle = entry.labelColor;
      ctx.fillText(truncateChars(entry.label, TIMELINE_LABEL_WIDTH - 2), originX + mw, cy);

      for (const seg of entry.segments) {
        const sx = barStartX + Math.max(0, Math.min(1, seg.fromSec / axis.spanSec)) * barWidthPx;
        const ex = barStartX + Math.max(0, Math.min(1, seg.toSec / axis.spanSec)) * barWidthPx;
        const sw = Math.max(4, ex - sx);
        ctx.fillStyle = seg.color;
        ctx.fillRect(sx, cy - segH / 2, Math.min(rightBoundX - sx, sw), segH);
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
    const failedCount = scene.failures.length;
    const parts = [
      { text: scene.nerd ? "∑ " : "", color: pal.muted, bold: true },
      { text: `${scene.runningMark} 2 running`, color: pal.warn, bold: false },
      { text: scene.sep, color: pal.rule, bold: false },
      { text: `${scene.done} 38 done`, color: pal.ok, bold: false },
      { text: scene.sep, color: pal.rule, bold: false },
      { text: `${scene.waiting} 4 waiting`, color: pal.primary, bold: false },
      { text: scene.sep, color: pal.rule, bold: false },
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
      ctx.font = `${part.bold ? 700 : 500} ${Math.round(textSize * 0.88)}px ${FONT_STACK}`;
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
    const { width: rawW, height: rawH } = parseDisplayResolution(meta.display_resolution);
    const oriented = resolveOrientedSize(rawW, rawH);

    stageEl.setAttribute("data-scale", state.uiPrefs.simScaleMode || "fit");
    stageEl.setAttribute("data-orient", oriented.orient);
    bezelEl.style.aspectRatio = `${oriented.width} / ${oriented.height}`;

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
    const opacity = Math.max(40, Math.min(100, Number(cfg.bg_opacity) || 100)) / 100;

    // 1. Canvas background with bg_opacity
    ctx.fillStyle = hexToRgba(pal.bg, opacity);
    ctx.fillRect(0, 0, oriented.width, oriented.height);

    const layout = computeSurfaceGridLayout(ctx, oriented.width, oriented.height, cfg);
    const scene = buildSimulatedScene(cfg);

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
    const failuresNeed =
      scene.failures.length > 0
        ? TEXT_ROW_HEIGHT + scene.failures.reduce((acc, f) => acc + 1 + f.logs.length, 0)
        : 0;
    const timelineFits =
      layout.cols - TIMELINE_LABEL_WIDTH - COLUMN_GAP_WIDTH >= ANNOTATION_COLUMN_WIDTH;
    const maxFinishedCount = Math.min(scene.maxRuns, scene.finishedCandidates.length);
    const timelineEntryCount =
      scene.milestones.length + maxFinishedCount + scene.runningRuns.length;
    const timelineNeed =
      cfg.show_timeline && timelineFits && timelineEntryCount > 0
        ? RULED_ROW_HEIGHT + timelineEntryCount
        : 0;

    const heights = computeHeightsShare(free, treeNeed, failuresNeed, timelineNeed);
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

    syncSimulatorChrome();
  }

  function syncSimulatorChrome() {
    if (!lastLayoutSummary) return;
    const cfg = state.config || {};

    const badge = document.getElementById("previewThemeName");
    if (badge) {
      badge.textContent =
        lastLayoutSummary.resolvedThemeKey === "monet"
          ? bridge.t("theme_monet_badge", { hex: lastLayoutSummary.monetPalette.primary.toUpperCase() })
          : lastLayoutSummary.resolvedThemeName;
    }

    theme.syncMonetCanvasSwatch();
    document.querySelectorAll("#themeGrid .md-filter-chip").forEach((chip) => {
      chip.classList.toggle("active", chip.getAttribute("data-theme") === (cfg.theme || "tokyo-night"));
    });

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

    const btnRotate = document.getElementById("btnSimRotate");
    if (btnRotate) {
      const pref = state.uiPrefs.simOrientation || "auto";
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
  }

  function setMarginHighlight(durationMs = 1200) {
    marginHighlightUntil = Date.now() + durationMs;
    if (marginClearTimer) clearTimeout(marginClearTimer);
    renderFrame();
    marginClearTimer = setTimeout(() => {
      marginClearTimer = 0;
      renderFrame();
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

    const fadeMs = Number((state.config && state.config.fade_out_ms) || 0);
    if (fadeMs <= 0) {
      bridge.showToast(bridge.t("toast_fade_zero"));
      canvasEl.style.opacity = "1";
      return;
    }

    const startTime = performance.now();
    function step(now) {
      const elapsed = now - startTime;
      const progress = Math.min(1, elapsed / fadeMs);
      const alpha = 0.5 * (1 + Math.cos(Math.PI * progress));
      canvasEl.style.opacity = String(alpha.toFixed(4));
      if (progress < 1) {
        fadeAnimId = requestAnimationFrame(step);
      } else {
        fadeAnimId = 0;
        fadeHoldTimer = setTimeout(() => {
          fadeHoldTimer = 0;
          if (canvasEl) canvasEl.style.opacity = "1";
        }, 380);
      }
    }
    fadeAnimId = requestAnimationFrame(step);
  }

  function bindSimulatorUi() {
    canvasEl = document.getElementById("tuiSimCanvas");
    stageEl = document.getElementById("tuiSimStage");
    bezelEl = document.getElementById("tuiSimBezel");
    if (!canvasEl || !stageEl || !bezelEl) return;

    if (typeof ResizeObserver !== "undefined" && !resizeObserver) {
      resizeObserver = new ResizeObserver(() => {
        renderFrame();
      });
      resizeObserver.observe(stageEl);
    }

    const btnRotate = document.getElementById("btnSimRotate");
    if (btnRotate) {
      btnRotate.addEventListener("click", () => {
        const order = ["auto", "portrait", "landscape"];
        const cur = state.uiPrefs.simOrientation || "auto";
        const next = order[(order.indexOf(cur) + 1) % order.length];
        state.uiPrefs.simOrientation = next;
        bridge.saveUiPrefs();
        renderFrame();
      });
    }

    const btnScale = document.getElementById("btnSimScaleMode");
    if (btnScale) {
      btnScale.addEventListener("click", () => {
        const next = (state.uiPrefs.simScaleMode || "fit") === "fill" ? "fit" : "fill";
        state.uiPrefs.simScaleMode = next;
        bridge.saveUiPrefs();
        renderFrame();
      });
    }

    const btnFade = document.getElementById("btnSimFade");
    if (btnFade) {
      btnFade.addEventListener("click", playFadePreview);
    }

    /* @DEMO_START */
    const selDemoRes = document.getElementById("selSimDemoRes");
    if (selDemoRes) {
      selDemoRes.value = state.uiPrefs.simDemoRes || "1080x2376";
      selDemoRes.addEventListener("change", () => {
        state.uiPrefs.simDemoRes = selDemoRes.value || "1080x2376";
        bridge.saveUiPrefs();
        if (!state.isNativeBridge && UI.demo) {
          state.currentReport = UI.demo.buildDemoMockReport(state.config);
        }
        renderFrame();
      });
    }
    /* @DEMO_END */

    renderFrame();
  }

  UI.sim = {
    sync: renderFrame,
    setMarginHighlight,
    playFadePreview,
    bindSimulatorUi,
    getLastLayout: () => lastLayoutSummary,
  };
})();
