# 系統架構與繪製機制

**語言 / Language**: [简体中文](../zh-CN/ARCHITECTURE.md) | **繁體中文 (臺灣)** | [English](../en/ARCHITECTURE.md) · [返回首頁](../../README_TW.md)

---

## 一、架構設計概覽

**Bootvine for Android** 採用**「跨平台終端機狀態機 + Android 多來源事件合成器 + 獨立 `app_process` 原生圖層宿主 + 免掛載 MD3 WebUI」**的四層解耦架構：

- **雙風格零副作用視圖狀態機（`bootvine-screen v0.5.0`）**：提供 `kmscon`（Powerline 彩色絲帶 / 圓角樹 / 實線時間軸）與 `console`（Linux VT 純文字 / `[√]` 方括號 / `■` 串珠條）雙套顯示風格，針對直立手機（預設 `68` 欄）自動啟用精簡雙欄佈局，於摺疊機與平板寬螢幕（`>= 92` 欄）自動展開多欄表格。
- **動態解析度追蹤與雙階段樹合成**：將無明確相依宣告的 Android 核心 `kmsg`、AOSP `monotonic logcat` 與多廠牌階段探針即時合成為 Stage 1（`Native Init`）與 Stage 2（`Android Framework BootPhases`）有向相依樹；畫布宿主以 `100ms` 主迴圈週期（搭配獨立 `40ms` 顯示監聽執行緒）追蹤面板解析度切換並無損重建 `BLASTBufferQueue`，抵達 `sys.boot_completed=1` 後執行餘弦 Alpha 淡出並徹底結束行程（**零背景常駐**）。
- **純免掛載與純安全 Rust**：工作區強制啟用 `#![forbid(unsafe_code)]` 與 `clippy::pedantic`；模組全程採用 `skip_mount`（零系統磁碟區掛載、零 SELinux 規則注入），執行期日誌與開機報告僅寫入記憶體 `/dev/bootvine*`。

---

## 二、系統架構資料流

```mermaid
flowchart LR
    subgraph Sources["多來源啟動事件串流 (自動降級)"]
        KMSG["/dev/kmsg & dmesg<br/>(init 服務 / KernelSU)"]
        VENDOR["/proc/phoenix · /proc/bootprof<br/>boot_kpi · boot_progress_*"]
        PROP["getprop & build.prop & ro.boottime.*<br/>(守護行程時間戳記 / 基礎版保底)"]
        LOG["logcat -v monotonic<br/>(BootPhase / SystemServerTiming)"]
    end

    subgraph Daemon["bootvine-android (純安全 Rust, API 29+)"]
        PROBE["CompatProbe 多語言預檢<br/>(三段評估 · display_modes · 簽章驗證)"]
        SYN["AndroidBootSynthesizer<br/>雙階段有向等待樹合成"]
        REPORT["BootReport 快照與溯源<br/>(/dev/bootvine-report.json)"]
        VIEW["bootvine-screen v0.5.0::BootView<br/>(kmscon/console · 雙欄/多欄)"]
        DIFF["BVF1 二進位髒格差分編碼"]
    end

    subgraph Host["bootvine-surface.jar & MD3 WebUI"]
        BLAST["SurfaceHost (BLAST / Legacy)<br/>原生動態解析度 + 餘弦淡出"]
        WEBUI["5-Tab MD3 + Monet WebUI (webroot/)<br/>啟動報告 · 等比模擬器 · 相容性 · 日誌匯出"]
    end

    KMSG --> SYN
    VENDOR --> SYN
    PROP --> SYN
    LOG --> SYN
    SYN --> VIEW --> DIFF -- "stdin 管線" --> BLAST
    SYN -. "記憶體快照" .-> REPORT
    WEBUI <-- "probe-json / config.toml" --> PROBE
    WEBUI <-- "report-json" --> REPORT
```

---

## 三、儲存庫模組結構

| 目錄 / 檔案 | 職責邊界 |
| :--- | :--- |
| `bootvine-android/` | Android 核心守護行程與探針引擎（純安全 Rust）：多來源開機日誌剖析、多廠牌探針合成、開機報告與節點耗時溯源（`boot_report.rs`）、三段版本評估與解析度偵測（`compat_probe.rs`）、RSA-2048 建置簽章與完整性驗證（`build_provenance.rs`）、莫內種子色擷取、開機中途時鐘跳變重校準（`MonotonicLogcatRebaser`）及 `SurfaceHost` 排程；執行期依職責拆分為 `runtime/{surface_host,watchers,renderer,live_boot,replay}`，合成器拆分為 `synthesizer/{native,vendor,framework,report}` |
| `android-surface-host/` | 獨立 `app_process` 畫布宿主（`bootvine.SurfaceHost`）：支援 Android 10–18（API 29–38）最頂層圖層建立（`BLASTBufferQueue` / Legacy `Surface`）、多來源原生解析度即時追蹤、CJK 雙寬字元跨格置中繪製、背景不透明度控制、開機方向（跟隨實機 / 鎖定橫直向，`[display] orientation`）與橫向髒列旋轉快取及餘弦平滑淡出 |
| `bootvine-screen/` | 源自上游 `wvhulle/bootvine`（已同步至 **`v0.5.0`**）的純函式狀態機與 TUI 視圖繪製核心：維持跨平台無關性，支援 `kmscon` / `console` 雙套字形與色盤、`PanelOptions` 子面板顯隱控制及 `TreeColumnMode` 直立螢幕精簡雙欄適配，以及 `pin_timeline` 底部耗時條圖高度預留（核心預設 `false` 與上游一致，Android 端預設開啟） |
| `webui/` | 現代前端原始碼工程（`Vite` + `TypeScript` + `Preact` + `@preact/signals` + 純 TS Canvas 模擬器引擎）：採用零外部 CDN 離線打包（`es2020`），建置產物依需求寫入暫存 `webroot/` 並支援 `STRIP_WEBUI_DEMO=1` 編譯期搖樹剔除展示程式碼 |
| `packaging/ksu-module/` | 免掛載（`skip_mount`）通用模組包範本：含多語言窄螢幕預檢與免重開機熱更新 `customize.sh`、`module.prop`、`config.toml`、`post-fs-data.sh`、`action.sh` 及接收 Vite 建置產物的 `webroot/` 佔位目錄 |
| `scripts/` | 自動化 `javac`/`d8` 編譯、多架構（`arm64-v8a` / `armeabi-v7a` / `x86_64` / `x86`）交叉編譯、Vite WebUI 生產打包（`STRIP_WEBUI_DEMO=1` 編譯期展示程式碼搖樹剔除）、RSA-2048 建置清單簽署（`generate-build-info.py`）與模組 ZIP 打包腳本 |

---

## 四、核心元件機制說明

### 1. `bootvine-android`（守護行程與合成器）
- **多來源剖析器（`boot_events.rs`）**：統一將核心 `kmsg`/`dmesg`、AOSP `monotonic logcat`、廠牌階段探針（`phoenix` / `bootprof` / `boot_kpi`）、`ro.boottime.*` 屬性以及多磁碟區 `build.prop` 正規化為帶單調時間戳記的 `AndroidEvent` 串流。針對高通等裝置開機中途 `time_daemon` 校正即時時鐘、導致 `logcat -v monotonic` 時間戳記整體跳變的問題，`MonotonicLogcatRebaser`（即時串流）與 `parse_monotonic_logcat_lines`（`--reconstruct`）會藉由 `boot_progress_*` 錨點把時間戳記重校準回真實單調時鐘。
- **雙階段狀態合成（`synthesizer.rs` 與 `synthesizer/*` 子模組）**：Stage 1 追蹤 `early-mount`、`post-fs-data`、Root 模組執行樹與 `Zygote` 預載；於 `SystemServer` 啟動時觸發 `SwitchRoot` 進入 Stage 2，依 `BootPhase 100..1000` 掛載框架服務並將 `APK & APEX Package Scan` 巢狀收斂於 `PackageManagerService` 之下。
- **二進位幀差分協定（`frame_protocol.rs`）**：比對前後兩幀 `ratatui_core::buffer::Buffer`，僅將變動的儲存格編碼為緊湊的 `BVF1` 二進位封包透過標準輸入管線推送給 `SurfaceHost`，大幅降低開機期 CPU 與 IPC 負擔。
- **開機耗時報告與節點溯源（`boot_report.rs`）**：執行收尾時於記憶體寫入 `/dev/bootvine-report.json`，記錄全量服務節點的精確起訖區間、時間來源依據、信賴度等級及最慢任務排行，供 WebUI「啟動報告」與 `--mode report-json` 直接使用；`build_report` 同時對階段耗時做邊界防禦，確保 `stage1_ms <= total_ms` 且 `stage1_ms + stage2_ms == total_ms`。

### 2. `android-surface-host`（原生畫布宿主）
- 透過與目前 ABI 相符的 `app_process64` / `app_process32` 獨立執行 `bootvine.SurfaceHost`，自動從 `init.zygote*.rc` 與 `init.environ.rc` 補齊早期圖形 HAL 與 `APEX` 執行期環境變數。
- 於 Android 12–18（API 31–38）優先使用 `BLASTBufferQueue`（含 Android 17 兩階段初始化相容），於 Android 10–11（API 29–30）自動退回傳統 `Surface`，並在結束時依餘弦曲線平滑降低圖層不透明度後徹底釋放 `SurfaceControl`。

### 3. `bootvine-screen`（純函式視圖核心）

- 視圖核心以 [上游 v0.5.0](https://codeberg.org/wvhulle/bootvine/src/tag/v0.5.0/bootvine-screen)（`52114838d4bc`）為基準。`BootJobs` 接收開機事件，`BootTreeNode` 區分階段與服務節點，`BootView` 使用 `ScreenLook` 中的字形表與配色繪製畫面。Linux 的 init 系統介面、NixOS 偵測與 kmscon 行程管理留在上游。
- 即時開機、預覽與重播都透過 `BootJobs::screen_clock` 校準繪製時間。延遲送達的事件與時鐘回退不會造成負耗時。視圖依 `keep-finished-units-for` 延遲摺疊已完成的節點，依 `hide-runs-shorter-than` 過濾時間軸上的短任務。
- 核心提供 Nerd Font、Unicode、CodePage 與 ASCII 四組字形。Android 的 `kmscon` 風格由 SurfaceHost 逐一檢查整套 Nerd Font 字形，自動模式下缺字就切換到 Unicode。`console` 沿用方括號標記與方塊時間軸。佈景主題與舊版配色解析由 Android 端負責。
