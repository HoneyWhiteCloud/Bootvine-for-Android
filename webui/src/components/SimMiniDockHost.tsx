import { Component } from "preact";

export class SimMiniDockHost extends Component {
  shouldComponentUpdate(): boolean {
    return false;
  }

  render() {
    return (
      <div
        class="sim-mini-dock"
        id="simMiniDock"
        aria-hidden="true"
        aria-label="Live Canvas Mini Preview"
      >
        <span class="sim-mini-title" data-i18n="sim_mini_title">
          实时画布预览
        </span>
        <div class="sim-mini-stage" id="simMiniStage">
          <div class="sim-mini-bezel" id="tuiMiniBezel">
            <div class="tui-sim-backdrop" id="tuiMiniBackdrop" aria-hidden="true" />
            <canvas id="tuiMiniCanvas" aria-label="Bootvine Live Mini Preview" />
          </div>
        </div>
        <div class="sim-mini-footer">
          <div class="sim-mini-info">
            <strong class="sim-mini-theme" id="simMiniThemeName">
              Tokyo Night
            </strong>
            <span class="sim-mini-spec tabular" id="simMiniSpec">
              1080×2376 · 68×42
            </span>
          </div>
          <button
            type="button"
            class="tui-sim-btn sim-mini-toggle"
            id="btnSimMiniToggle"
            aria-expanded="true"
          >
            <span id="btnSimMiniToggleLabel" data-i18n="sim_mini_collapse">
              收起
            </span>
          </button>
        </div>
      </div>
    );
  }
}
