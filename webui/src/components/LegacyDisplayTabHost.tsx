import { Component, Fragment } from "preact";

export class LegacyDisplayTabHost extends Component {
  shouldComponentUpdate(): boolean {
    return false;
  }

  render() {
    return (
      <Fragment>
        <article class="md-card md-sticky-pane">
          <div class="card-header">
            <div class="card-title-group">
              <h3 class="card-title" data-i18n="card_tui_preview">
                真机比例画布实时预览
              </h3>
              <p class="card-subtitle tabular" id="simSpecSub">
                1080×2376 · 68×42 · 竖屏
              </p>
            </div>
            <span class="md-chip" id="previewThemeName">
              Tokyo Night
            </span>
          </div>

          <div class="tui-sim-toolbar">
            <button type="button" class="tui-sim-btn" id="btnSimRotate" aria-pressed="false">
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"
              >
                <path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8" />
                <path d="M21 3v5h-5" />
              </svg>
              <span data-sim-rotate-label data-i18n="sim_orient_auto">
                跟随真机
              </span>
            </button>

            <button
              type="button"
              class="tui-sim-btn"
              id="btnSimScaleMode"
              aria-pressed="false"
            >
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"
              >
                <polyline points="15 3 21 3 21 9" />
                <polyline points="9 21 3 21 3 15" />
                <line x1="21" y1="3" x2="14" y2="10" />
                <line x1="3" y1="21" x2="10" y2="14" />
              </svg>
              <span data-sim-scale-label data-i18n="sim_scale_fit">
                等比适配
              </span>
            </button>

            <button type="button" class="tui-sim-btn" id="btnSimFade">
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"
              >
                <polygon points="5 3 19 12 5 21 5 3" />
              </svg>
              <span data-i18n="sim_btn_fade">预览淡出</span>
            </button>

            <div class="tui-sim-select-wrap" id="simResDropdown" hidden>
              <button
                type="button"
                class="tui-sim-btn tui-sim-select-btn"
                id="btnSimRes"
                aria-haspopup="listbox"
                aria-expanded="false"
                aria-label="Device Display Resolution"
              >
                <span data-sim-res-label>1080×2376</span>
                <svg
                  class="tui-sim-chevron"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  aria-hidden="true"
                >
                  <polyline points="6 9 12 15 18 9" />
                </svg>
              </button>
              <div
                class="md-menu-popover"
                id="simResMenu"
                role="listbox"
                tabIndex={-1}
                hidden
              />
            </div>
          </div>

          <div class="tui-sim-snapshot-bar hidden" id="simSnapshotBar">
            <div class="tui-scene-switch" id="simSceneSwitch" role="group">
              <button
                type="button"
                class="tui-sim-btn tui-scene-btn active"
                id="btnSimSceneDemo"
                data-scene="demo"
                aria-pressed="true"
                data-i18n="sim_scene_demo"
              >
                标准演示场景
              </button>
              <button
                type="button"
                class="tui-sim-btn tui-scene-btn"
                id="btnSimSceneSnapshot"
                data-scene="snapshot"
                aria-pressed="false"
                data-i18n="sim_scene_snapshot"
              >
                本机上次启动快照
              </button>
            </div>
            <div class="tui-scrub-row hidden" id="simScrubRow">
              <span class="tui-scrub-label" data-i18n="sim_scrub_label">
                时刻
              </span>
              <input
                type="range"
                class="tui-scrub-range"
                id="simTimelineScrubber"
                min="0"
                max="18000"
                step="50"
                defaultValue="18000"
              />
              <span class="tui-scrub-time tabular" id="simScrubTime">
                18.0s
              </span>
            </div>
          </div>

          <div class="tui-sim-stage" id="tuiSimStage" data-scale="fit" data-orient="portrait">
            <div class="tui-sim-bezel" id="tuiSimBezel">
              <div class="tui-sim-backdrop" id="tuiSimBackdrop" aria-hidden="true" />
              <canvas id="tuiSimCanvas" aria-label="Bootvine Live TUI Simulator" />
            </div>
          </div>

          <div class="theme-chip-list" id="themeGrid">
            <button type="button" class="md-filter-chip" data-theme="monet" id="chipThemeMonet">
              <span
                class="swatch swatch-monet"
                id="monetCanvasSwatch"
                style="--c1:#8ba0ef;--c2:#c595ec;--c3:#7ad99b"
              />
              <span data-i18n="theme_monet_auto">莫奈取色</span>
            </button>
            <button type="button" class="md-filter-chip active" data-theme="tokyo-night">
              <span class="swatch" style="--c1:#7aa2f7;--c2:#bb9af7;--c3:#9ece6a" />
              <span>Tokyo Night</span>
            </button>
            <button type="button" class="md-filter-chip" data-theme="catppuccin-mocha">
              <span class="swatch" style="--c1:#89b4fa;--c2:#cba6f7;--c3:#a6e3a1" />
              <span>Catppuccin</span>
            </button>
            <button type="button" class="md-filter-chip" data-theme="gruvbox-dark">
              <span class="swatch" style="--c1:#83a598;--c2:#fabd2f;--c3:#b8bb26" />
              <span>Gruvbox</span>
            </button>
            <button type="button" class="md-filter-chip" data-theme="nord">
              <span class="swatch" style="--c1:#81a1c1;--c2:#88c0d0;--c3:#a3be8c" />
              <span>Nord</span>
            </button>
            <button type="button" class="md-filter-chip" data-theme="oled-mono">
              <span class="swatch" style="--c1:#f4f4f6;--c2:#b4b4c0;--c3:#70707c" />
              <span>OLED Mono</span>
            </button>
            <button type="button" class="md-filter-chip" data-theme="phosphor-green">
              <span class="swatch" style="--c1:#4ef57a;--c2:#7cff9b;--c3:#287a3e" />
              <span>Phosphor</span>
            </button>
            <button type="button" class="md-filter-chip" data-theme="amber-crt">
              <span class="swatch" style="--c1:#ffb642;--c2:#ffc864;--c3:#8c5e1c" />
              <span>Amber CRT</span>
            </button>
          </div>

          <div
            class="preserved-colors-note hidden"
            id="displayColorsPreservedBadge"
            data-i18n="badge_colors_preserved"
          >
            自定义 [colors] 覆盖已保留
          </div>

          <div class="canvas-monet-panel hidden" id="canvasMonetPanel">
            <div class="canvas-monet-head">
              <span class="canvas-monet-label" data-i18n="label_canvas_monet_seed">
                开机画布莫奈种子色
              </span>
              <span class="md-chip tabular" id="canvasMonetHexBadge">
                AUTO
              </span>
            </div>
            <div class="canvas-monet-controls" id="canvasMonetControls">
              <button
                type="button"
                class="md-filter-chip active"
                id="btnCanvasMonetAuto"
                data-canvas-seed=""
                data-i18n="canvas_monet_auto"
              >
                自动跟随系统壁纸
              </button>
              <button
                type="button"
                class="canvas-seed-dot"
                data-canvas-seed="#4f63ac"
                style="--dot:#4f63ac"
                title="Indigo"
                aria-label="#4f63ac"
              />
              <button
                type="button"
                class="canvas-seed-dot"
                data-canvas-seed="#2b7a5b"
                style="--dot:#2b7a5b"
                title="Emerald"
                aria-label="#2b7a5b"
              />
              <button
                type="button"
                class="canvas-seed-dot"
                data-canvas-seed="#8f4965"
                style="--dot:#8f4965"
                title="Sakura"
                aria-label="#8f4965"
              />
              <button
                type="button"
                class="canvas-seed-dot"
                data-canvas-seed="#006879"
                style="--dot:#006879"
                title="Cyan"
                aria-label="#006879"
              />
              <button
                type="button"
                class="canvas-seed-dot"
                data-canvas-seed="#8b5d1e"
                style="--dot:#8b5d1e"
                title="Amber"
                aria-label="#8b5d1e"
              />
              <label class="canvas-seed-picker-wrap" title="Custom Canvas Seed">
                <input type="color" id="cfgCanvasMonetPicker" defaultValue="#4f63ac" />
                <span>+</span>
              </label>
            </div>
          </div>
        </article>

        <div class="md-col-stack">
          <article class="md-card">
            <div class="card-header card-header-wrap">
              <h3 class="card-title" data-i18n="card_typography">
                排版风格、图标与字号密度
              </h3>
              <button
                type="button"
                class="md-btn md-btn-outlined md-btn-compact"
                id="btnResetDisplayDefaults"
                data-i18n="btn_reset_section"
              >
                恢复本页默认
              </button>
            </div>

            <div class="md-field">
              <label
                class="md-block-label"
                htmlFor="cfgDisplayStyle"
                data-i18n="label_display_style"
              >
                显示排版风格
              </label>
              <select id="cfgDisplayStyle" class="md-select">
                <option value="kmscon" data-i18n="style_kmscon" />
                <option value="console" data-i18n="style_console" />
              </select>
              <p class="md-hint" data-i18n="hint_display_style" />
            </div>

            <div class="md-field">
              <label class="md-block-label" htmlFor="cfgNerdIcons" data-i18n="label_nerd_icons">
                图标与符号风格
              </label>
              <select id="cfgNerdIcons" class="md-select">
                <option value="auto" data-i18n="nerd_auto" />
                <option value="always" data-i18n="nerd_always" />
                <option value="never" data-i18n="nerd_never" />
              </select>
            </div>

            <div class="md-field">
              <label
                class="md-block-label"
                htmlFor="cfgOrientation"
                data-i18n="label_orientation"
              >
                开机与预览画面方向
              </label>
              <select id="cfgOrientation" class="md-select">
                <option value="auto" data-i18n="orient_opt_auto" />
                <option value="portrait" data-i18n="orient_opt_portrait" />
                <option value="landscape" data-i18n="orient_opt_landscape" />
              </select>
            </div>

            <div class="md-field">
              <label
                class="md-block-label"
                htmlFor="cfgColumnLayout"
                data-i18n="label_col_layout"
              >
                树状表列数布局（直屏/宽屏适配）
              </label>
              <select id="cfgColumnLayout" class="md-select">
                <option value="auto" data-i18n="col_layout_auto" />
                <option value="compact" data-i18n="col_layout_compact" />
                <option value="multi" data-i18n="col_layout_multi" />
              </select>
            </div>

            <div class="md-field">
              <div class="md-field-head">
                <label htmlFor="cfgColumns" data-i18n="label_columns">
                  终端网格列数（字号缩放）
                </label>
                <span class="md-val-badge tabular" id="valColumns">
                  68
                </span>
              </div>
              <input
                type="range"
                class="md-slider"
                id="cfgColumns"
                min="44"
                max="128"
                step="2"
                defaultValue="68"
              />
              <p class="md-hint" data-i18n="hint_columns" />
            </div>

            <div class="md-field">
              <div class="md-field-head">
                <label htmlFor="cfgLineHeight" data-i18n="label_line_height">
                  文字行高比例
                </label>
                <span class="md-val-badge tabular" id="valLineHeight">
                  104%
                </span>
              </div>
              <input
                type="range"
                class="md-slider"
                id="cfgLineHeight"
                min="92"
                max="150"
                step="2"
                defaultValue="104"
              />
            </div>
          </article>

          <article class="md-card">
            <div class="card-header">
              <h3 class="card-title" data-i18n="card_backdrop_margins">
                背景遮罩、淡出与安全边距
              </h3>
            </div>

            <div class="md-field">
              <div class="md-field-head">
                <label htmlFor="cfgBgOpacity" data-i18n="label_bg_opacity">
                  画布背景不透明度
                </label>
                <span class="md-val-badge tabular" id="valBgOpacity">
                  100%
                </span>
              </div>
              <input
                type="range"
                class="md-slider"
                id="cfgBgOpacity"
                min="35"
                max="100"
                step="5"
                defaultValue="100"
              />
              <p class="md-hint" data-i18n="hint_bg_opacity" />
            </div>

            <div class="md-field">
              <div class="md-field-head">
                <label htmlFor="cfgFadeMs" data-i18n="label_fade_ms">
                  进桌面平滑淡出时长
                </label>
                <span class="md-val-badge tabular" id="valFadeMs">
                  420 ms
                </span>
              </div>
              <input
                type="range"
                class="md-slider"
                id="cfgFadeMs"
                min="0"
                max="2500"
                step="20"
                defaultValue="420"
              />
            </div>

            <div class="adaptive-inputs">
              <div class="md-input-box">
                <label htmlFor="cfgPadTop" data-i18n="label_pad_top">
                  顶部边距 (px, 0=自动)
                </label>
                <input
                  type="number"
                  class="md-input tabular"
                  id="cfgPadTop"
                  min="0"
                  max="400"
                  defaultValue="0"
                />
              </div>
              <div class="md-input-box">
                <label htmlFor="cfgPadBottom" data-i18n="label_pad_bottom">
                  底部边距 (px, 0=自动)
                </label>
                <input
                  type="number"
                  class="md-input tabular"
                  id="cfgPadBottom"
                  min="0"
                  max="400"
                  defaultValue="0"
                />
              </div>
              <div class="md-input-box">
                <label htmlFor="cfgPadX" data-i18n="label_pad_x">
                  左右边距 (px, 0=自动)
                </label>
                <input
                  type="number"
                  class="md-input tabular"
                  id="cfgPadX"
                  min="0"
                  max="240"
                  defaultValue="0"
                />
              </div>
            </div>
            <p class="md-hint" data-i18n="hint_margins" />
          </article>

          <article class="md-card" id="cardPanelsOrigin">
            <div class="card-header">
              <h3 class="card-title" data-i18n="card_panels_origin">
                子面板裁剪与顶栏信息定制
              </h3>
            </div>

            <label class="md-switch-row" htmlFor="cfgShowTimeline">
              <div class="switch-text">
                <strong data-i18n="toggle_timeline_title" />
                <span data-i18n="toggle_timeline_desc" />
              </div>
              <input type="checkbox" id="cfgShowTimeline" defaultChecked />
              <span class="md-switch" aria-hidden="true">
                <span class="md-thumb" />
              </span>
            </label>

            <label class="md-switch-row" htmlFor="cfgPinTimeline">
              <div class="switch-text">
                <strong data-i18n="toggle_pin_timeline_title" />
                <span data-i18n="toggle_pin_timeline_desc" />
              </div>
              <input type="checkbox" id="cfgPinTimeline" defaultChecked />
              <span class="md-switch" aria-hidden="true">
                <span class="md-thumb" />
              </span>
            </label>

            <div class="md-field">
              <div class="md-field-head">
                <label htmlFor="cfgMaxTimelineRuns" data-i18n="label_max_runs" />
                <span class="md-val-badge tabular" id="valMaxTimelineRuns">
                  5
                </span>
              </div>
              <input
                type="range"
                class="md-slider"
                id="cfgMaxTimelineRuns"
                min="1"
                max="12"
                step="1"
                defaultValue="5"
              />
            </div>

            <label class="md-switch-row" htmlFor="cfgShowFailures">
              <div class="switch-text">
                <strong data-i18n="toggle_failures_title" />
                <span data-i18n="toggle_failures_desc" />
              </div>
              <input type="checkbox" id="cfgShowFailures" defaultChecked />
              <span class="md-switch" aria-hidden="true">
                <span class="md-thumb" />
              </span>
            </label>

            <label class="md-switch-row" htmlFor="cfgShowModules">
              <div class="switch-text">
                <strong data-i18n="toggle_modules_title" />
                <span data-i18n="toggle_modules_desc" />
              </div>
              <input type="checkbox" id="cfgShowModules" defaultChecked />
              <span class="md-switch" aria-hidden="true">
                <span class="md-thumb" />
              </span>
            </label>

            <label class="md-switch-row" htmlFor="cfgHideKernelSuffix">
              <div class="switch-text">
                <strong data-i18n="toggle_short_kernel_title" />
                <span data-i18n="toggle_short_kernel_desc" />
              </div>
              <input type="checkbox" id="cfgHideKernelSuffix" defaultChecked />
              <span class="md-switch" aria-hidden="true">
                <span class="md-thumb" />
              </span>
            </label>

            <div class="adaptive-inputs">
              <div class="md-input-box">
                <label htmlFor="cfgCustomHost" data-i18n="label_custom_host" />
                <input
                  type="text"
                  class="md-input"
                  id="cfgCustomHost"
                  data-i18n-placeholder="ph_custom_host"
                />
              </div>
              <div class="md-input-box">
                <label htmlFor="cfgCustomSystem" data-i18n="label_custom_sys" />
                <input
                  type="text"
                  class="md-input"
                  id="cfgCustomSystem"
                  data-i18n-placeholder="ph_custom_sys"
                />
              </div>
            </div>
          </article>
        </div>
      </Fragment>
    );
  }
}
