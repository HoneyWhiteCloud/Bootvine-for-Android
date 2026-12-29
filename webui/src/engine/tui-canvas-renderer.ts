import { resolveTuiPalette, type CanvasSeedContext } from "../core/theme";
import type { BootReport, BootvineConfig, CompatCheck, CompatMeta, SimScaleMode, TuiPalette } from "../core/types";
import {
  ANNOTATION_COLUMN_WIDTH,
  buildFailureLines,
  clampNum,
  COLUMN_GAP_WIDTH,
  computeFailureColumnWidths,
  computeFailurePanelHeight,
  computeHeightsShare,
  computeSurfaceGridLayout,
  computeTimeAxis,
  computeTreeColumnLayout,
  formatUnitKindTag,
  hexToRgba,
  parseDisplayResolution,
  PINNED_TIMELINE_MIN_HEIGHT,
  resolveOrientedSize,
  resolveSelectedResolution,
  RULED_ROW_HEIGHT,
  selectFailureTelling,
  TEXT_ROW_HEIGHT,
  TIMELINE_LABEL_WIDTH,
  truncateChars,
  type OrientedSize,
  type SurfaceGridLayout,
} from "./tui-layout";
import {
  buildSimulatedScene,
  buildSnapshotScene,
  selectMiniTreeRows,
  type TreeRowRole,
  type TuiScene,
} from "./tui-scene";

export interface SimLayoutSummary {
  width: number;
  height: number;
  cols: number;
  rows: number;
  orient: "portrait" | "landscape";
  compactCols: boolean;
  treeStartRow: number;
  treeH: number;
  spacerRows: number;
  failureStartRow: number;
  failuresH: number;
  timelineStartRow: number;
  timelineH: number;
  footerStartRow: number;
  resolvedThemeName: string;
  resolvedThemeKey: string;
  monetPalette: TuiPalette;
}

export interface MainFrameInput {
  cfg: BootvineConfig;
  meta: CompatMeta;
  hardwareTier?: string;
  checks?: readonly CompatCheck[];
  bootReport: BootReport | null;
  sceneMode: "demo" | "snapshot";
  scrubMs: number;
  scaleMode: SimScaleMode;
  isNativeBridge: boolean;
  sessionRes: string;
  demoRes: string;
  seedCtx: CanvasSeedContext;
  marginHighlightActive: boolean;
  fontStack: string;
  nerdFontLoaded: boolean;
}

export interface MiniFrameInput {
  cfg: BootvineConfig;
  pal: TuiPalette;
  scene: TuiScene;
  oriented: OrientedSize;
  marginHighlightActive: boolean;
  fontStack: string;
}

export interface MainFrameResult {
  summary: SimLayoutSummary;
  oriented: OrientedSize;
  pal: TuiPalette;
  scene: TuiScene;
}

const supportsAspectRatio =
  typeof CSS !== "undefined" &&
  typeof CSS.supports === "function" &&
  CSS.supports("aspect-ratio", "1 / 1");

function rowCenterY(layout: SurfaceGridLayout, rowIdx: number): number {
  return layout.originY + (rowIdx + 0.5) * layout.cellH;
}

export function drawPowerlineHeader(
  ctx: CanvasRenderingContext2D,
  layout: SurfaceGridLayout,
  pal: TuiPalette,
  scene: TuiScene,
  fontStack: string
): void {
  const { originX, cols, cellW, cellH, textSize } = layout;
  const yTop = layout.originY;
  const midY = rowCenterY(layout, 0);
  const clockText = `${scene.nowSec.toFixed(1)}s`;
  const rightBound = originX + cols * cellW;
  const arrowW = cellW;

  ctx.font = `700 ${Math.round(textSize * 0.94)}px ${fontStack}`;
  ctx.textBaseline = "middle";

  const maxSegArea = (cols - (scene.stage1.running ? 0 : ANNOTATION_COLUMN_WIDTH)) * cellW;
  // The native renderer shortens the origin on phones before fitting its powerline.
  let { hostLabel, sysLabel, kernelLabel } = scene;
  if (cols < 84) {
    const tooLong = () => Array.from(hostLabel + sysLabel + kernelLabel).length + 12 > cols - 14;
    if (tooLong()) {
      hostLabel = hostLabel.split("(", 1)[0].trimEnd();
      sysLabel = sysLabel.split("(", 1)[0].trimEnd();
    }
    if (tooLong()) kernelLabel = kernelLabel.split("-", 1)[0].trimEnd();
  }
  const icons = scene.nerd && scene.nerdFontLoaded;
  const systemIcon = sysLabel.startsWith("NixOS") ? "\uf313 " : "\uf17c ";
  const segments = [
    { text: hostLabel, icon: icons ? "\uf108 " : "", bg: pal.primary },
    { text: sysLabel, icon: icons ? systemIcon : "", bg: pal.secondary },
    { text: kernelLabel, icon: icons ? "\uf31a " : "", bg: pal.teal },
  ];

  let curX = originX;
  if (scene.powerline) {
    for (const [idx, seg] of segments.entries()) {
      const remaining = maxSegArea - (curX - originX);
      if (remaining < cellW * 2) break;
      ctx.font = `${idx === 0 ? 700 : 500} ${Math.round(textSize * 0.94)}px ${fontStack}`;
      const room = Math.floor((remaining - arrowW) / cellW);
      const raw = ` ${seg.icon}${seg.text} `;
      const hasNext = idx + 1 < segments.length;
      const showNext = hasNext && Array.from(raw).length + 4 <= room;
      const label = hasNext && !showNext
        ? Array.from(raw).slice(0, room - 1).join("").trimEnd() + scene.ellipsis
        : truncateChars(raw, room);
      const segW = Array.from(label).length * cellW;

      ctx.fillStyle = seg.bg;
      ctx.fillRect(curX, yTop, segW, cellH);

      ctx.fillStyle = pal.segText;
      ctx.fillText(label, curX, midY, segW);

      const tipX = curX + segW + arrowW;
      if (showNext) {
        ctx.fillStyle = segments[idx + 1].bg;
        ctx.fillRect(curX + segW, yTop, arrowW + 1, cellH);
      }
      ctx.fillStyle = seg.bg;
      ctx.beginPath();
      ctx.moveTo(curX + segW, yTop);
      ctx.lineTo(tipX, midY);
      ctx.lineTo(curX + segW, yTop + cellH);
      ctx.closePath();
      ctx.fill();

      if (!showNext) break;
      curX = tipX;
    }
  } else {
    const divider = scene.sep;
    const rawPlain = segments.map((seg) => seg.text).join(divider);
    const maxCols = Math.max(12, Math.floor(maxSegArea / cellW));
    const parts = truncateChars(rawPlain, maxCols).split(divider);
    const plainText = (text: string) => {
      const room = maxSegArea - (curX - originX);
      if (room <= 0) return;
      ctx.fillText(text, curX, midY, room);
      curX += ctx.measureText(text).width;
    };
    parts.forEach((part, idx) => {
      if (idx > 0) {
        ctx.font = `500 ${Math.round(textSize * 0.94)}px ${fontStack}`;
        ctx.fillStyle = pal.muted;
        plainText(divider);
      }
      ctx.font = `${idx === 0 ? 700 : 500} ${Math.round(textSize * 0.94)}px ${fontStack}`;
      ctx.fillStyle = pal.fg;
      plainText(part);
    });
  }

  if (scene.stage1.running) return;
  ctx.fillStyle = pal.fg;
  ctx.font = `700 ${Math.round(textSize * 0.94)}px ${fontStack}`;
  const clockW = ctx.measureText(clockText).width;
  ctx.fillText(clockText, rightBound - clockW, midY);
}

export function drawStagesSummary(
  ctx: CanvasRenderingContext2D,
  layout: SurfaceGridLayout,
  pal: TuiPalette,
  scene: TuiScene,
  rowIdx: number,
  fontStack: string
): void {
  const { originX, cols, cellW, textSize } = layout;
  const cy = rowCenterY(layout, rowIdx);
  const maxX = originX + cols * cellW;
  ctx.font = `500 ${Math.round(textSize * 0.92)}px ${fontStack}`;
  ctx.textBaseline = "middle";

  const spans = [
    { text: "├─ ", color: pal.muted },
    { text: scene.stage1.label.padEnd(ANNOTATION_COLUMN_WIDTH, " "), color: pal.soft },
    { text: `${scene.stageDoneMark} done in ${scene.stage1.tookText}`, color: pal.ok },
    { text: `${scene.sep}${scene.stage1.unitsText}`, color: pal.muted },
  ];
  if (scene.stage1.failedCount > 0) {
    spans.push({
      text: `${scene.sep}${scene.failed} ${scene.stage1.failedCount} failed`,
      color: pal.err,
    });
  }
  const usedCols = spans.reduce((sum, span) => sum + Array.from(span.text).length, 0);
  if (usedCols > cols) {
    spans[2].text = `${scene.stageDoneMark} ${scene.stage1.tookText}`;
  }
  let x = originX;
  for (const sp of spans) {
    if (x >= maxX) break;
    ctx.fillStyle = sp.color;
    ctx.fillText(sp.text, x, cy, maxX - x);
    x += ctx.measureText(sp.text).width;
  }
}

export function formatTreeMarker(
  scene: TuiScene,
  role: TreeRowRole,
  pal: TuiPalette,
  kind = ""
): { text: string; color: string } {
  const wrap = (ch: string) => (scene.bracketed ? `[${ch}] ` : `${ch} `);
  switch (role) {
    case "reached_stage":
      return { text: `${scene.done} `, color: pal.ok };
    case "current_stage":
      return { text: `${scene.stageCur} `, color: pal.secondary };
    case "upcoming_stage":
      return { text: `${scene.stageUp} `, color: pal.accent };
    case "failed_unit":
      return { text: wrap(scene.failed), color: pal.err };
  }
  if (kind === "target") return { text: "", color: pal.accent };
  if (role === "running_unit") return { text: wrap(scene.spinner), color: pal.warn };
  if (role === "waiting_unit") return { text: wrap(scene.waiting), color: pal.primary };
  return { text: wrap(scene.done), color: pal.ok };
}

export function getTreeLabelStyle(
  role: TreeRowRole,
  pal: TuiPalette,
  kind = ""
): { color: string; bold: boolean } {
  switch (role) {
    case "reached_stage":
      return { color: pal.ok, bold: false };
    case "current_stage":
      return { color: pal.secondary, bold: true };
    case "upcoming_stage":
      return { color: pal.accent, bold: false };
    case "failed_unit":
      return { color: pal.err, bold: true };
  }
  if (kind === "target") return { color: pal.accent, bold: false };
  if (role === "running_unit") return { color: pal.fg, bold: false };
  if (role === "waiting_unit") return { color: pal.soft, bold: false };
  return { color: pal.muted, bold: false };
}

export function drawFallbackNerdKindIcon(
  ctx: CanvasRenderingContext2D,
  code: number,
  x: number,
  cy: number,
  cellW: number,
  textSize: number,
  color: string
): void {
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

export function drawUnitKindCell(
  ctx: CanvasRenderingContext2D,
  kindTag: string,
  x: number,
  cy: number,
  cellW: number,
  textSize: number,
  color: string,
  nerdFontLoaded: boolean
): void {
  if (!kindTag) return;
  const code = kindTag.codePointAt(0);
  if (code !== undefined) {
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
  }
  ctx.fillStyle = color;
  ctx.fillText(kindTag, x, cy);
}

export function renderUnitTree(
  ctx: CanvasRenderingContext2D,
  layout: SurfaceGridLayout,
  pal: TuiPalette,
  scene: TuiScene,
  startRow: number,
  treeHeight: number,
  fontStack: string
): void {
  if (treeHeight < TEXT_ROW_HEIGHT) return;
  const { originX, cols, cellW, textSize, compactCols } = layout;

  const { kindColWidth, showsAnnotations, labelCols, kindCol, descCol, descCols } =
    computeTreeColumnLayout(cols, compactCols, scene);

  const hy = rowCenterY(layout, startRow);
  ctx.textBaseline = "middle";
  let hx = originX;
  ctx.font = `500 ${Math.round(textSize * 0.92)}px ${fontStack}`;
  ctx.fillStyle = pal.muted;
  ctx.fillText(scene.lastBranch, hx, hy);
  hx += ctx.measureText(scene.lastBranch).width;

  ctx.font = `700 ${Math.round(textSize * 0.92)}px ${fontStack}`;
  ctx.fillStyle = pal.secondary;
  const pLabel = scene.stage2.label.padEnd(ANNOTATION_COLUMN_WIDTH, " ");
  ctx.fillText(pLabel, hx, hy);
  hx += ctx.measureText(pLabel).width;

  ctx.font = `500 ${Math.round(textSize * 0.92)}px ${fontStack}`;
  ctx.fillText(scene.stage2.elapsedText, hx, hy);

  if (hx - originX + ctx.measureText(scene.stage2.elapsedText).width <= labelCols * cellW) {
    ctx.font = `500 ${Math.round(textSize * 0.88)}px ${fontStack}`;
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

  for (let i = 0; i < shownCount; i += 1) {
    const row = scene.treeRows[i];
    const ry = rowCenterY(layout, startRow + TEXT_ROW_HEIGHT + i);
    ctx.textBaseline = "middle";

    let x = originX;
    ctx.font = `500 ${Math.round(textSize * 0.92)}px ${fontStack}`;
    ctx.fillStyle = pal.muted;
    ctx.fillText(row.prefix, x, ry);
    x += ctx.measureText(row.prefix).width;

    const marker = formatTreeMarker(scene, row.role, pal, row.kind);
    ctx.fillStyle = marker.color;
    ctx.fillText(marker.text, x, ry);
    x += ctx.measureText(marker.text).width;

    const labelStyle = getTreeLabelStyle(row.role, pal, row.kind);
    ctx.font = `${labelStyle.bold ? 700 : 500} ${Math.round(textSize * 0.92)}px ${fontStack}`;
    const usedCols = Math.ceil((x - originX) / cellW);
    const room = Math.max(4, labelCols - usedCols);
    ctx.fillStyle = labelStyle.color;
    ctx.fillText(truncateChars(row.name, room), x, ry);

    if (showsAnnotations) {
      ctx.font = `500 ${Math.round(textSize * 0.88)}px ${fontStack}`;
      ctx.fillStyle = pal.muted;
      const kindTag = truncateChars(
        formatUnitKindTag(row.kind, scene.nerd, row.role),
        kindColWidth
      );
      drawUnitKindCell(
        ctx,
        kindTag,
        originX + kindCol * cellW,
        ry,
        cellW,
        textSize,
        pal.muted,
        scene.nerdFontLoaded
      );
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
    ctx.font = `500 ${Math.round(textSize * 0.88)}px ${fontStack}`;
    ctx.textBaseline = "middle";
    ctx.fillStyle = pal.muted;
    ctx.fillText(`   ${scene.ellipsis} ${hiddenCount} more`, originX, oy);
  }
}

export interface SectionRuleLegendItem {
  symbol: string;
  symbolColor: string;
  label: string;
}

export function drawSectionRule(
  ctx: CanvasRenderingContext2D,
  layout: SurfaceGridLayout,
  pal: TuiPalette,
  rowIdx: number,
  title: string,
  titleColor: string,
  cornerGlyph: string,
  fontStack: string,
  legendItems?: readonly SectionRuleLegendItem[]
): void {
  const { originX, cols, cellW, cellH, textSize } = layout;
  const cy = rowCenterY(layout, rowIdx);
  ctx.font = `700 ${Math.round(textSize * 0.92)}px ${fontStack}`;
  ctx.textBaseline = "middle";

  ctx.fillStyle = pal.rule;
  ctx.fillText(cornerGlyph, originX, cy);
  const pw = ctx.measureText(cornerGlyph).width;

  const paddedTitle = ` ${title} `;
  ctx.fillStyle = titleColor;
  ctx.fillText(paddedTitle, originX + pw, cy);
  const tw = ctx.measureText(paddedTitle).width;

  const lineStart = originX + pw + tw;
  const rightEdge = originX + cols * cellW;
  let lineEnd = rightEdge;
  let drawLegendX: number | null = null;
  let legendFont = "";

  if (legendItems && legendItems.length > 0) {
    legendFont = `500 ${Math.round(textSize * 0.84)}px ${fontStack}`;
    ctx.font = legendFont;
    let legendWidth = 0;
    for (const item of legendItems) {
      legendWidth += ctx.measureText(` ${item.symbol} `).width + ctx.measureText(item.label).width;
    }
    const minMarginPx = 4 * cellW;
    if (rightEdge - lineStart >= legendWidth + minMarginPx) {
      drawLegendX = rightEdge - legendWidth;
      lineEnd = drawLegendX;
    }
  }

  if (lineEnd > lineStart + 6) {
    ctx.strokeStyle = pal.rule;
    ctx.lineWidth = Math.max(1, cellH * 0.06);
    ctx.beginPath();
    ctx.moveTo(lineStart, cy);
    ctx.lineTo(lineEnd, cy);
    ctx.stroke();
  }

  if (drawLegendX !== null && legendItems) {
    ctx.font = legendFont;
    ctx.textBaseline = "middle";
    let cursorX = drawLegendX;
    for (const item of legendItems) {
      const symText = ` ${item.symbol} `;
      ctx.fillStyle = item.symbolColor;
      ctx.fillText(symText, cursorX, cy);
      cursorX += ctx.measureText(symText).width;
      ctx.fillStyle = pal.muted;
      ctx.fillText(item.label, cursorX, cy);
      cursorX += ctx.measureText(item.label).width;
    }
  }
}

export function renderFailurePanel(
  ctx: CanvasRenderingContext2D,
  layout: SurfaceGridLayout,
  pal: TuiPalette,
  scene: TuiScene,
  startRow: number,
  panelHeight: number,
  fontStack: string
): void {
  if (panelHeight < RULED_ROW_HEIGHT) return;
  const { originX, cols, cellW, textSize } = layout;
  drawSectionRule(ctx, layout, pal, startRow, "Failures", pal.err, scene.ruleCorner, fontStack);

  const innerRows = Math.max(0, panelHeight - TEXT_ROW_HEIGHT);
  const lines = buildFailureLines(scene.failures, innerRows, cols, scene, pal);
  const mark = String(scene.failed || "×");
  lines.forEach((line, idx) => {
    const cy = rowCenterY(layout, startRow + TEXT_ROW_HEIGHT + idx);
    ctx.textBaseline = "middle";
    if (line.kind === "failure") {
      const { widths } = line;
      ctx.font = `500 ${Math.round(textSize * 0.9)}px ${fontStack}`;
      ctx.fillStyle = pal.err;
      ctx.fillText(mark, originX, cy);

      if (widths.label > 0) {
        const labelX = originX + (widths.marker + COLUMN_GAP_WIDTH) * cellW;
        ctx.font = `700 ${Math.round(textSize * 0.9)}px ${fontStack}`;
        ctx.fillStyle = pal.err;
        ctx.fillText(line.label, labelX, cy);

        if (widths.telling > 0 && line.tellingText) {
          const tellingX = labelX + (widths.label + COLUMN_GAP_WIDTH) * cellW;
          ctx.font = `500 ${Math.round(textSize * 0.88)}px ${fontStack}`;
          ctx.fillStyle = line.tellingColor;
          ctx.fillText(line.tellingText, tellingX, cy);
        }
        if (widths.reason > 0 && line.reasonText) {
          const reasonX =
            labelX + (widths.label + COLUMN_GAP_WIDTH + widths.telling + COLUMN_GAP_WIDTH) * cellW;
          ctx.font = `500 ${Math.round(textSize * 0.88)}px ${fontStack}`;
          ctx.fillStyle = pal.muted;
          ctx.fillText(line.reasonText, reasonX, cy);
        }
      }
    } else {
      ctx.font = `500 ${Math.round(textSize * 0.88)}px ${fontStack}`;
      ctx.fillStyle = pal.muted;
      ctx.fillText(line.text, originX, cy);
    }
  });
}

function drawStageSwitch(
  ctx: CanvasRenderingContext2D,
  layout: SurfaceGridLayout,
  pal: TuiPalette,
  scene: TuiScene,
  axisSpan: number,
  firstRow: number,
  entryCount: number
): void {
  if (scene.stage1.running) return;
  const { originX, originY, cellW, cellH, cols } = layout;
  const offset = TIMELINE_LABEL_WIDTH + COLUMN_GAP_WIDTH;
  const x = originX + (offset + Math.min(1, scene.stage1EndSec / axisSpan) * (cols - offset)) * cellW;
  ctx.save();
  ctx.strokeStyle = hexToRgba(pal.muted, 0.72);
  ctx.lineWidth = Math.max(1, cellW * 0.14);
  ctx.beginPath();
  ctx.moveTo(x, originY + (firstRow + 0.15) * cellH);
  ctx.lineTo(x, originY + (firstRow + entryCount - 0.15) * cellH);
  ctx.stroke();
  ctx.restore();
}

export function renderTimeline(
  ctx: CanvasRenderingContext2D,
  layout: SurfaceGridLayout,
  pal: TuiPalette,
  scene: TuiScene,
  startRow: number,
  panelHeight: number,
  fontStack: string
): void {
  if (panelHeight < PINNED_TIMELINE_MIN_HEIGHT) return;
  const { originX, cols, cellW, cellH, textSize } = layout;

  const beadSym = scene.beadBars ? "■■" : "━━";
  const waitSym = scene.beadBars ? "··" : "──";
  const runSym = scene.beadBars ? "██" : "━━";
  drawSectionRule(
    ctx,
    layout,
    pal,
    startRow,
    "Timeline",
    pal.primary,
    scene.ruleCorner,
    fontStack,
    [
      { symbol: beadSym, symbolColor: pal.teal, label: "milestone" },
      { symbol: beadSym, symbolColor: pal.ok, label: "finished" },
      { symbol: beadSym, symbolColor: pal.err, label: "failed" },
      { symbol: waitSym, symbolColor: pal.muted, label: "queued" },
      { symbol: runSym, symbolColor: pal.warn, label: "running " },
    ]
  );

  const barColOffset = TIMELINE_LABEL_WIDTH + COLUMN_GAP_WIDTH;
  const barCols = cols - barColOffset;
  if (barCols < ANNOTATION_COLUMN_WIDTH) return;

  const barStartX = originX + barColOffset * cellW;
  const barWidthPx = barCols * cellW;
  const rightBoundX = originX + cols * cellW;

  const axis = computeTimeAxis(scene.nowSec, barCols);

  const axisY = rowCenterY(layout, startRow + 1);
  ctx.font = `500 ${Math.round(textSize * 0.86)}px ${fontStack}`;
  ctx.textBaseline = "middle";
  ctx.fillStyle = pal.muted;
  for (let offset = 0; offset <= axis.spanSec; offset += axis.stepSec) {
    const label = offset === 0 ? "Kernel" : `${offset}s`;
    const lw = ctx.measureText(label).width;
    const rawX = barStartX + (offset / axis.spanSec) * barWidthPx;
    const clampedX = Math.min(rawX, rightBoundX - lw);
    ctx.fillText(label, clampedX, axisY);
  }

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
      segments: [
        { fromSec: m.fromSec, toSec: m.toSec, color: pal.teal, isWaiting: false, isRunning: false },
      ],
    })),
    ...finishedShown.map((r) => ({
      mark: `${r.failed ? scene.failed : scene.done} `,
      markColor: r.failed ? pal.err : pal.ok,
      label: r.label,
      labelColor: pal.soft,
      segments: [
        {
          fromSec: r.fromSec,
          toSec: r.toSec,
          color: r.failed ? pal.err : pal.ok,
          isWaiting: false,
          isRunning: false,
        },
      ],
    })),
    ...scene.runningRuns.map((r) => ({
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
        { fromSec: r.sinceSec, toSec: scene.nowSec, color: pal.warn, isWaiting: false, isRunning: true },
      ],
    })),
  ].slice(0, barRows);

  if (entries.length === 0) return;

  drawStageSwitch(ctx, layout, pal, scene, axis.spanSec, startRow + RULED_ROW_HEIGHT, entries.length);

  const lineActiveH = Math.max(3, Math.round(cellH * 0.22));
  const lineWaitH = Math.max(1.5, Math.round(cellH * 0.09));
  const beadW = Math.max(3, Math.round(cellW * 0.76));
  const beadH = Math.max(4, Math.round(cellH * 0.5));
  const dotSize = Math.max(2, Math.round(Math.min(cellW, cellH) * 0.22));

  entries.forEach((entry, idx) => {
    const cy = rowCenterY(layout, startRow + RULED_ROW_HEIGHT + idx);
    ctx.font = `500 ${Math.round(textSize * 0.88)}px ${fontStack}`;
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

export function renderFooter(
  ctx: CanvasRenderingContext2D,
  layout: SurfaceGridLayout,
  pal: TuiPalette,
  scene: TuiScene,
  startRow: number,
  fontStack: string
): void {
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
  const counts = scene.footerCounts;
  const failed = {
    text: `${scene.failed} ${counts.failed} failed`,
    color: counts.failed > 0 ? pal.err : pal.muted,
    bold: counts.failed > 0,
  };
  const done = { text: `${scene.done} ${counts.done} done`, color: pal.ok, bold: false };
  const waitingMark = scene.bracketed ? "" : `${scene.waiting} `;
  const waiting = { text: `${waitingMark}${counts.waiting} waiting`, color: pal.primary, bold: false };
  const divider = { text: scene.sumMark ? scene.sep : "  ", color: pal.rule, bold: false };
  const full = scene.sumMark
    ? [
        { text: scene.sumMark, color: pal.muted, bold: true },
        { text: `${scene.runningMark} ${counts.running} running`, color: pal.warn, bold: false },
        divider, done, divider, waiting, divider, failed,
      ]
    : [
        done, divider,
        { text: `${counts.running} running`, color: pal.warn, bold: false },
        divider, waiting, divider, failed,
      ];

  // Keep the failure count in view even when the full summary exceeds the grid.
  const fits = (parts: typeof full) => parts.reduce((sum, part) => sum + part.text.length, 0) <= cols;
  let parts = full;
  if (!fits(parts)) {
    const wait = scene.bracketed ? "w" : scene.waiting;
    const compactFailed = { ...failed, text: ` ${failed.text}` };
    parts = scene.sumMark
      ? [
          { text: `${scene.runningMark} ${counts.running} run`, color: pal.warn, bold: false },
          { ...done, text: ` ${done.text}` },
          { ...waiting, text: ` ${wait} ${counts.waiting} wait` },
          compactFailed,
        ]
      : [
          done,
          { text: ` ${counts.running} run`, color: pal.warn, bold: false },
          { ...waiting, text: ` ${counts.waiting} wait` },
          compactFailed,
        ];
    if (!fits(parts)) {
      parts = [
        { ...done, text: `${scene.done}${counts.done}` },
        { text: ` ${scene.runningMark}${counts.running}`, color: pal.warn, bold: false },
        { ...waiting, text: ` ${wait}${counts.waiting}` },
        compactFailed,
      ];
      if (!fits(parts)) compactFailed.text = ` ${scene.failed}${counts.failed}`;
    }
  }
  ctx.textBaseline = "middle";
  let fx = originX;
  for (const part of parts) {
    if (!part.text) continue;
    ctx.font = `${part.bold ? 700 : 500} ${Math.round(textSize * 0.88)}px ${fontStack}`;
    const w = Math.min(part.text.length * cellW, lineEnd - fx);
    if (w <= 0) break;
    ctx.fillStyle = part.color;
    ctx.fillText(part.text, fx, cy, w);
    fx += Math.min(w, ctx.measureText(part.text).width);
  }
}

export function renderMiniFailurePeek(
  ctx: CanvasRenderingContext2D,
  layout: SurfaceGridLayout,
  pal: TuiPalette,
  scene: TuiScene,
  rowIdx: number,
  fontStack: string
): void {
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

  ctx.font = `500 ${Math.round(textSize * 0.9)}px ${fontStack}`;
  ctx.fillStyle = pal.err;
  ctx.fillText(mark, originX, cy);

  if (widths.label > 0) {
    const labelX = originX + (widths.marker + COLUMN_GAP_WIDTH) * cellW;
    ctx.font = `700 ${Math.round(textSize * 0.9)}px ${fontStack}`;
    ctx.fillStyle = pal.err;
    ctx.fillText(truncateChars(fail.name, widths.label), labelX, cy);

    if (widths.telling > 0 && telling.text) {
      const tellingX = labelX + (widths.label + COLUMN_GAP_WIDTH) * cellW;
      ctx.font = `500 ${Math.round(textSize * 0.88)}px ${fontStack}`;
      ctx.fillStyle =
        telling.severity === "error" ? pal.err : telling.severity === "warning" ? pal.warn : pal.soft;
      ctx.fillText(truncateChars(telling.text, widths.telling), tellingX, cy);
    }
    if (widths.reason > 0 && telling.reason) {
      const reasonX =
        labelX + (widths.label + COLUMN_GAP_WIDTH + widths.telling + COLUMN_GAP_WIDTH) * cellW;
      ctx.font = `500 ${Math.round(textSize * 0.88)}px ${fontStack}`;
      ctx.fillStyle = pal.muted;
      ctx.fillText(truncateChars(telling.reason, widths.reason), reasonX, cy);
    }
  }
}

export function renderCompactTimeline(
  ctx: CanvasRenderingContext2D,
  layout: SurfaceGridLayout,
  pal: TuiPalette,
  scene: TuiScene,
  startRow: number,
  fontStack: string
): void {
  const { originX, cols, cellW, cellH, textSize } = layout;
  const beadSym = scene.beadBars ? "■■" : "━━";
  const waitSym = scene.beadBars ? "··" : "──";
  const runSym = scene.beadBars ? "██" : "━━";
  drawSectionRule(
    ctx,
    layout,
    pal,
    startRow,
    "Timeline",
    pal.primary,
    scene.ruleCorner,
    fontStack,
    [
      { symbol: beadSym, symbolColor: pal.teal, label: "milestone" },
      { symbol: beadSym, symbolColor: pal.ok, label: "finished" },
      { symbol: beadSym, symbolColor: pal.err, label: "failed" },
      { symbol: waitSym, symbolColor: pal.muted, label: "queued" },
      { symbol: runSym, symbolColor: pal.warn, label: "running " },
    ]
  );

  const barColOffset = TIMELINE_LABEL_WIDTH + COLUMN_GAP_WIDTH;
  const barCols = cols - barColOffset;
  if (barCols < ANNOTATION_COLUMN_WIDTH) return;

  let entry: {
    mark: string;
    markColor: string;
    label: string;
    labelColor: string;
    segments: Array<{
      fromSec: number;
      toSec: number;
      color: string;
      isWaiting: boolean;
      isRunning: boolean;
    }>;
  } | null = null;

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
        mark: `${slowest.failed ? scene.failed : scene.done} `,
        markColor: slowest.failed ? pal.err : pal.ok,
        label: slowest.label,
        labelColor: pal.soft,
        segments: [
          {
            fromSec: slowest.fromSec,
            toSec: slowest.toSec,
            color: slowest.failed ? pal.err : pal.ok,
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

  drawStageSwitch(ctx, layout, pal, scene, axis.spanSec, startRow + TEXT_ROW_HEIGHT, 1);

  const lineActiveH = Math.max(3, Math.round(cellH * 0.22));
  const lineWaitH = Math.max(1.5, Math.round(cellH * 0.09));
  const beadW = Math.max(3, Math.round(cellW * 0.76));
  const beadH = Math.max(4, Math.round(cellH * 0.5));
  const dotSize = Math.max(2, Math.round(Math.min(cellW, cellH) * 0.22));

  const cy = rowCenterY(layout, startRow + TEXT_ROW_HEIGHT);
  ctx.font = `500 ${Math.round(textSize * 0.88)}px ${fontStack}`;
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

export function renderMainSimulatorFrame(
  canvas: HTMLCanvasElement,
  stageEl: HTMLElement,
  bezelEl: HTMLElement,
  input: MainFrameInput
): MainFrameResult | null {
  const winW = typeof window !== "undefined" ? window.innerWidth || 390 : 390;
  const winH = typeof window !== "undefined" ? window.innerHeight || 780 : 780;
  const dpr = typeof window !== "undefined" ? Math.min(3, window.devicePixelRatio || 1) : 1;

  const { cfg, meta, hardwareTier, bootReport, sceneMode, scrubMs, scaleMode, isNativeBridge, sessionRes, demoRes, seedCtx, marginHighlightActive, fontStack, nerdFontLoaded } = input;
  const resolvedRes = resolveSelectedResolution(meta, {
    isNativeBridge,
    simSessionRes: sessionRes,
    simDemoRes: demoRes,
  });
  const { width: rawW, height: rawH } = parseDisplayResolution(resolvedRes);
  const oriented = resolveOrientedSize(rawW, rawH, cfg.orientation);

  stageEl.setAttribute("data-scale", scaleMode);
  stageEl.setAttribute("data-orient", oriented.orient);

  const stageStyle =
    typeof window !== "undefined" ? window.getComputedStyle(stageEl) : null;
  const padX = stageStyle
    ? (Number.parseFloat(stageStyle.paddingLeft) || 0) +
      (Number.parseFloat(stageStyle.paddingRight) || 0)
    : 0;
  const availW = Math.max(180, stageEl.clientWidth - padX);
  let targetCssW = availW;

  if (scaleMode === "fill") {
    bezelEl.style.width = "100%";
  } else {
    const isWide = winW >= 840;
    const maxFitH =
      oriented.orient === "landscape"
        ? isWide
          ? Math.min(420, Math.max(220, winH - 300))
          : Math.min(320, Math.max(180, Math.round(winH * 0.56)))
        : isWide
        ? Math.min(460, Math.max(260, winH - 300))
        : Math.min(320, Math.max(200, Math.round(winH * 0.52)));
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
  const targetBufW =
    rect.width > 12 ? Math.round(rect.width * dpr) : Math.round(oriented.width * 0.45);
  const targetBufH =
    rect.height > 12 ? Math.round(rect.height * dpr) : Math.round(oriented.height * 0.45);

  if (canvas.width !== targetBufW || canvas.height !== targetBufH) {
    canvas.width = targetBufW;
    canvas.height = targetBufH;
  }

  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.scale(canvas.width / oriented.width, canvas.height / oriented.height);

  const resolved = resolveTuiPalette(cfg.theme || "tokyo-night", seedCtx);
  const rawPal = resolved.palette;
  const pal: TuiPalette = {
    ...rawPal,
    accent: rawPal.accent || rawPal.teal || rawPal.primary,
    segText: rawPal.segText || "#1a1b26",
  };
  const opacity = Math.max(35, Math.min(100, Number(cfg.bg_opacity) || 100)) / 100;

  ctx.fillStyle = hexToRgba(pal.bg, opacity);
  ctx.fillRect(0, 0, oriented.width, oriented.height);

  const layout = computeSurfaceGridLayout(ctx, oriented.width, oriented.height, cfg, fontStack);
  const canSnapshot =
    sceneMode === "snapshot" &&
    Boolean(bootReport && Array.isArray(bootReport.nodes) && bootReport.nodes.length > 0);
  const scene =
    canSnapshot && bootReport
      ? buildSnapshotScene(cfg, bootReport, scrubMs, meta, hardwareTier, nerdFontLoaded)
      : buildSimulatedScene(cfg, meta, hardwareTier, nerdFontLoaded, input.checks);

  ctx.save();
  ctx.strokeStyle = marginHighlightActive ? pal.primary : hexToRgba(pal.rule, 0.35);
  ctx.lineWidth = marginHighlightActive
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

  const headerRows = TEXT_ROW_HEIGHT;
  const footerRows = layout.rows >= 6 ? RULED_ROW_HEIGHT : 0;
  const bodyStartRow = headerRows + (scene.stage1.running ? 0 : TEXT_ROW_HEIGHT);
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

  drawPowerlineHeader(ctx, layout, pal, scene, fontStack);
  if (!scene.stage1.running) drawStagesSummary(ctx, layout, pal, scene, headerRows, fontStack);
  renderUnitTree(ctx, layout, pal, scene, treeStartRow, actualTreeH, fontStack);

  if (heights.failures > 0) {
    renderFailurePanel(ctx, layout, pal, scene, failureStartRow, heights.failures, fontStack);
  }
  if (heights.timeline > 0) {
    renderTimeline(ctx, layout, pal, scene, timelineStartRow, heights.timeline, fontStack);
  }
  if (footerRows > 0) {
    renderFooter(ctx, layout, pal, scene, footerStartRow, fontStack);
  }

  return {
    summary: {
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
    },
    oriented,
    pal,
    scene,
  };
}

export function renderMiniSimulatorFrame(
  canvas: HTMLCanvasElement,
  bezelEl: HTMLElement,
  dockEl: HTMLElement | null,
  input: MiniFrameInput
): void {
  const { cfg, pal, scene, oriented, marginHighlightActive, fontStack } = input;
  bezelEl.style.width = "";
  bezelEl.style.height = "";

  const winW = typeof window !== "undefined" ? window.innerWidth || 390 : 390;
  const dpr = typeof window !== "undefined" ? Math.min(3, window.devicePixelRatio || 1) : 1;

  const layoutW = bezelEl.clientWidth || 0;
  const layoutH = bezelEl.clientHeight || 0;
  const rect = bezelEl.getBoundingClientRect();
  const dockW = dockEl ? dockEl.clientWidth : 0;
  const cssW = Math.max(
    180,
    Math.round(
      layoutW > 12
        ? layoutW
        : rect.width > 12
        ? rect.width
        : Math.max(260, (dockW || Math.min(692, winW - 24)) - 24)
    )
  );
  const cssH = Math.max(
    80,
    Math.round(layoutH > 12 ? layoutH : rect.height > 12 ? rect.height : 154)
  );

  const bufW = Math.max(1, Math.round(cssW * dpr));
  const bufH = Math.max(1, Math.round(cssH * dpr));
  if (canvas.width !== bufW || canvas.height !== bufH) {
    canvas.width = bufW;
    canvas.height = bufH;
  }

  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const uniformScale = canvas.width / oriented.width;
  const virtualH = canvas.height / uniformScale;

  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.setTransform(uniformScale, 0, 0, uniformScale, 0, 0);

  const opacity = clampNum(35, 100, Number(cfg.bg_opacity) || 100) / 100;
  ctx.fillStyle = hexToRgba(pal.bg, opacity);
  ctx.fillRect(0, 0, oriented.width, virtualH);

  const layout = computeSurfaceGridLayout(ctx, oriented.width, oriented.height, cfg, fontStack);

  const minRows = 6;
  const vRatio = clampNum(0.16, 1, virtualH / Math.max(1, oriented.height));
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

  ctx.save();
  ctx.strokeStyle = marginHighlightActive ? pal.primary : hexToRgba(pal.rule, 0.35);
  ctx.lineWidth = marginHighlightActive
    ? Math.max(2, oriented.width * 0.0025)
    : Math.max(1, oriented.width * 0.0012);
  ctx.setLineDash([Math.max(6, oriented.width * 0.01), Math.max(5, oriented.width * 0.008)]);
  ctx.strokeRect(
    layout.padX,
    padTopVis,
    Math.max(40, oriented.width - layout.padX * 2),
    Math.max(layout.cellH * 2, virtualH - padTopVis - padBottomVis)
  );
  ctx.restore();

  const usableMiniH = Math.max(layout.cellH, virtualH - padTopVis - padBottomVis);
  const miniRows = Math.max(1, Math.floor(usableMiniH / layout.cellH));
  const miniLayout: SurfaceGridLayout = {
    ...layout,
    height: virtualH,
    padTop: padTopVis,
    padBottom: padBottomVis,
    usableH: usableMiniH,
    rows: miniRows,
    originY: padTopVis + Math.max(0, Math.floor((usableMiniH - miniRows * layout.cellH) / 2)),
  };

  const avail = Math.max(0, miniRows - TEXT_ROW_HEIGHT);
  const stage1Rows = !scene.stage1.running && avail >= 12 ? TEXT_ROW_HEIGHT : 0;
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

  drawPowerlineHeader(ctx, miniLayout, pal, scene, fontStack);
  if (stage1Rows > 0) {
    drawStagesSummary(ctx, miniLayout, pal, scene, TEXT_ROW_HEIGHT, fontStack);
  }

  if (actualTreeH > 0) {
    const treeCapacity = Math.max(0, actualTreeH - TEXT_ROW_HEIGHT);
    const curatedMiniScene: TuiScene = {
      ...scene,
      treeRows: selectMiniTreeRows(
        scene.treeRows,
        treeCapacity,
        cfg.show_root_modules,
        scene.lastBranch
      ),
    };
    renderUnitTree(
      ctx,
      miniLayout,
      pal,
      curatedMiniScene,
      treeStartRow,
      actualTreeH,
      fontStack
    );
  }

  if (failH >= RULED_ROW_HEIGHT) {
    const failScene: TuiScene =
      failH === RULED_ROW_HEIGHT && scene.failures.length > 1
        ? { ...scene, failures: scene.failures.slice(0, 1) }
        : scene;
    renderFailurePanel(ctx, miniLayout, pal, failScene, failureStartRow, failH, fontStack);
  } else if (failH === TEXT_ROW_HEIGHT) {
    renderMiniFailurePeek(ctx, miniLayout, pal, scene, failureStartRow, fontStack);
  }

  if (timelineH >= PINNED_TIMELINE_MIN_HEIGHT) {
    renderTimeline(ctx, miniLayout, pal, scene, timelineStartRow, timelineH, fontStack);
  } else if (timelineH === RULED_ROW_HEIGHT) {
    renderCompactTimeline(ctx, miniLayout, pal, scene, timelineStartRow, fontStack);
  }
}
