# Bootvine for Android

[![CI](https://github.com/HoneyWhiteCloud/Bootvine-for-Android/actions/workflows/ci.yml/badge.svg)](https://github.com/HoneyWhiteCloud/Bootvine-for-Android/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/HoneyWhiteCloud/Bootvine-for-Android?include_prereleases&label=Release)](https://github.com/HoneyWhiteCloud/Bootvine-for-Android/releases)
[![License: GPL-3.0-or-later](https://img.shields.io/badge/License-GPL--3.0--or--later-blue.svg)](./LICENSE)

**語言 / Language**: [简体中文](./README.md) | **繁體中文 (臺灣)** | [English](./README_EN.md)

> 本專案改寫並移植自 Linux（`systemd` / `OpenRC`）結構化開機相依樹視覺化工具 **[bootvine](https://codeberg.org/wvhulle/bootvine#bootvine)**（`https://codeberg.org/wvhulle/bootvine#bootvine`），針對 **Android 10–17（GKI 2.0 / KernelSU / BakaSU / SukiSU / APatch / Magisk）** 環境重新打造多廠牌事件擷取、三段式自適應相依樹合成、`SurfaceFlinger` 原生畫布宿主，以及 **Material Design 3 莫內（Monet）動態取色 WebUI**。

不同於傳統將 `logcat` / `dmesg` 文字逐行洗版輸出的開機紀錄工具（例如 `LiveBoot`），**Bootvine for Android** 延續了上游 `bootvine-screen` 終端機狀態機架構，在 Android `SurfaceFlinger` 最頂層建立純黑（`#000000` OLED 真黑，亦可調整半透明遮罩）畫布取代原廠開機動畫，即時呈現**雙階段啟動里程碑、動態摺疊的有向等待服務樹（Waiting Tree）、異常結束診斷面板（Failure Panel）以及底部最慢任務耗時時間軸（Timeline）**。

---

## 執行畫面展示

<!-- 將實機截圖或 GIF 動圖放入 docs/assets/ 後，取消下方 <img> 標籤註解即可直接顯示 -->

| 冷啟動雙階段相依樹畫布 | MD3 莫內取色 WebUI 相容性看板 | 7 組真彩主題與即時終端機預覽 |
| :---: | :---: | :---: |
| <!-- <img src="./docs/assets/boot-canvas.png" width="260" alt="Bootvine 冷啟動相依樹畫布" /> --><br/>*`docs/assets/boot-canvas.png`*<br/>OLED 純黑頂層畫布 · 動態摺疊等待樹 · 底部慢速任務時間軸 | <!-- <img src="./docs/assets/webui-compat.png" width="260" alt="MD3 WebUI 相容性檢測看板" /> --><br/>*`docs/assets/webui-compat.png`*<br/>13 項系統/核心/機型探針評估 · 一鍵複製診斷報告 | <!-- <img src="./docs/assets/webui-themes.png" width="260" alt="MD3 WebUI 主題與畫布參數微調" /> --><br/>*`docs/assets/webui-themes.png`*<br/>莫內動態桌布取色 · 挖孔安全邊距 · 免重開機全螢幕回放 |

---

## 核心特色

- **原汁原味的結構化視圖 + 直立手機 / 寬螢幕自適應排版**：
  - 保留頂部裝置/系統/核心 Powerline 資訊列、Stage 1（`Native Init`）與 Stage 2（`Android Framework BootPhases`）階段彙整、有向相依樹、失敗原因追蹤與底部耗時長條圖；
  - **直立式手機專屬最佳化**：在一般直立式手機窄螢幕（預設 `68` 欄）上自動啟用**精簡雙欄樹狀排版**（僅保留服務樹與耗時碼錶，避免桌面端四欄表格擠壓截斷服務名稱）與頂列膠囊防截斷裁切；在摺疊機展開態與平板寬螢幕（`≥ 92` 欄）上則自動解鎖完整多欄表格。
- **Material Design 3（MD3）莫內動態取色 WebUI + 多語系支援（i18n）**：
  - 在 KernelSU / BakaSU / SukiSU / APatch / MMRL 管理器中直接開啟模組 **WebUI**，自動串接管理器動態色票或擷取目前 Android 系統桌布主色，產生全套 **MD3 莫內（Monet）深淺色調**，亦支援手動調色盤與深色/淺色模式切換；
  - **內建完整 i18n（繁體中文 / 简体中文 / English）**：自動跟隨系統語系並支援手動即時切換；
  - **相容性檢測看板**：清楚呈現目前裝置的 **實際生效執行版本 vs 硬體最高支援規格（完整版 / 進階版 / 基礎版）** 與 13 項系統/核心/機型探針就緒狀態，支援**一鍵複製測試回報資訊**；
  - **全參數視覺化微調**：內建 7 組開機畫布主題預設集（含即時迷你終端機預覽）、字級欄數縮放、單雙欄排版策略、挖孔鏡頭/曲面螢幕安全邊距、純黑/半透明背景遮罩、退場淡出時間、FPS 影格率、預覽倍速、資料來源獨立開關、子面板裁切，以及 `/dev/bootvine.log` 記憶體診斷紀錄檢視器與頂列一鍵全螢幕預覽。
- **刷入前環境預檢、語系自適應與音量鍵互動確認**：
  - 刷入模組解壓縮檔案前自動偵測手機系統語系（繁中 / 簡中 / 英文），以適合窄螢幕的單欄格式掃描並輸出 CPU 架構、Android API、螢幕解析度、核心特性與機型探針支援狀況，給出 **【完整版】/【進階版】/【基礎版】** 評估結果；
  - 互動式確認：**【音量+】同意並安裝**（覆蓋升級時自動保留既有的 `config.toml` 設定檔），**【音量-】取消並離開**，**30 秒逾時未按鍵自動中止離開**。
- **跨廠牌探針整合與三段式無感降級**：
  - 原生內建 **OnePlus/OPPO/Realme `/proc/phoenix`**、**聯發科（MediaTek）/小米/Redmi/vivo/榮耀 `/proc/bootprof`**、**高通（Qualcomm） `/sys/kernel/boot_kpi/kpi_values`** 以及 **跨廠牌 AOSP `events` 緩衝區 `boot_progress_*` 毫秒級埋點**；
  - 依裝置環境自動在 **完整版（全量探針 + 套件掃描巢狀展開） -> 進階版（標準雙階段串流） -> 基礎版（極端精簡無紀錄核心下透過 `ro.boottime.*` 與系統屬性呈現基礎進度）** 之間無感降級，絕不報錯或卡黑畫面。
- **動態多解析度自適應（告別畫面瞬間暴衝放大）**：
  - 多層級硬體解析度偵測鏈（`SurfaceControl.getDynamicDisplayInfo` -> `DisplayToken` -> `dumpsys SurfaceFlinger` -> 核心 `/sys/class/drm/*/modes` -> `cmd window size`），每 2 幀即時偵測開機中途的解析度切換（例如 2K 面板切換至 FHD+ 省電模式），動態重設 `BLASTBufferQueue` 並等比例向量縮放，全程字級與邊距精準貼合；同時相容 Android 10–12 傳統 `Surface` 圖層回退。
- **雙模式零背景常駐 & 純淨免掛載隱蔽設計**：
  - 冷啟動抵達 `sys.boot_completed=1` 後執行餘弦 Alpha 硬體平滑淡出並徹底結束行程（**開機完成後零背景常駐**）；進入桌面後隨時可點選管理器的 **執行（Action）** 或在 WebUI 點擊 **預覽** 免重開機回放；
  - 嚴格採用 `skip_mount`（**零系統分割區掛載**）、**零 SELinux 規則污染**（維持 `Enforcing`）、**零 `/data` 寫入磁碟紀錄殘留**（僅寫入記憶體 `/dev/bootvine.log`），工作區強制純安全 Rust（`#![forbid(unsafe_code)]` + `clippy::pedantic`）。

---

## 系統架構與目錄結構

```mermaid
flowchart LR
    subgraph Sources["多來源啟動事件串流 (自動降級)"]
        KMSG["/dev/kmsg & dmesg<br/>(init 服務 / KernelSU)"]
        VENDOR["/proc/phoenix · /proc/bootprof<br/>boot_kpi · boot_progress_*"]
        PROP["getprop & ro.boottime.*<br/>(常駐程式時間戳 / 基礎版保底)"]
        LOG["logcat -v monotonic<br/>(BootPhase / SystemServerTiming)"]
    end

    subgraph Daemon["bootvine-android (純安全 Rust, API 29+)"]
        PROBE["CompatProbe 多語系預檢<br/>(完整版 / 進階版 / 基礎版)"]
        SYN["AndroidBootSynthesizer<br/>雙階段有向等待樹合成"]
        VIEW["bootvine-screen::BootView<br/>直立雙欄 / 寬螢幕多欄繪製"]
        DIFF["BVF1 二進位髒格差分編碼"]
    end

    subgraph Host["bootvine-surface.jar & MD3 WebUI"]
        BLAST["SurfaceHost (BLAST / Legacy)<br/>原生動態解析度 + 餘弦淡出"]
        WEBUI["MD3 + 莫內 WebUI (webroot/)<br/>繁/簡/英 i18n · 相容性報告 · 參數微調"]
    end

    KMSG --> SYN
    VENDOR --> SYN
    PROP --> SYN
    LOG --> SYN
    SYN --> VIEW --> DIFF -- "stdin 管線" --> BLAST
    WEBUI <-- "probe-json / config.toml" --> PROBE
```

| 目錄 / 檔案 | 說明 |
| :--- | :--- |
| `bootvine-android/` | Android 核心背景程式與相容性探針引擎（純安全 Rust）：負責多來源啟動紀錄剖析、多廠牌探針合成、三段式規格評估（`probe` / `probe-json`）、進階設定檔解析及 `SurfaceHost` 排程 |
| `android-surface-host/` | 獨立 `app_process` 畫布宿主（`bootvine.SurfaceHost`）：支援 Android 10–17 最頂層圖層建立、多來源原生解析度即時追蹤、背景不透明度控制與退場平滑淡出 |
| `bootvine-screen/` | 源自上游 `bootvine` 的無副作用狀態機與 TUI 視圖繪製核心（擴充了子面板裁切與直立螢幕精簡雙欄模式） |
| `packaging/ksu-module/` | 免掛載通用刷入包範本：含多語系窄螢幕預檢 `customize.sh`、MD3 莫內取色 `webroot/`（`index.html` / `styles.css` / `i18n.js` / `app.js`）、`module.prop`（含 `updateJson`）、`config.toml`、`post-fs-data.sh`、`action.sh` |
| `scripts/` | 自動化 `javac`/`d8` 編譯、`clippy` 零警告門檻、全量單元測試、多架構（`arm64-v8a` / `armeabi-v7a` / `x86_64` / `x86`）交叉編譯與模組 ZIP 封裝腳本 |
| `update.json` / `CHANGELOG.md` | KernelSU / BakaSU / SukiSU / APatch / Magisk 管理器線上檢查更新清單與更新紀錄（搭配 `.github/workflows/sync-update-json.yml` 於每次正式版 GitHub Release 發布時自動同步） |

---

## 相容性矩陣與三段執行規格

已於 **Android 10、12、13、16、17（SDK 29–37，涵蓋 OnePlus 13 ColorOS 16、HyperOS 4.0、16KB 記憶體頁大小映像檔及 AndVM 虛擬化容器環境）** 完成實機與虛擬環境驗證。

### 1. 環境支援矩陣（Support Matrix）

| 面向 | 支援範圍 | 相容細節與說明 |
| :--- | :--- | :--- |
| **Android 版本** | **Android 10 – Android 17**（API `29` – `37`） | Android 13–17 採用 `BLASTBufferQueue`（含 Android 17 兩階段初始化相容）；Android 10–12 自動回退至傳統 `Surface` 圖層；內建直讀分割區 `build.prop` 防禦 `getprop` 屬性偽裝 |
| **處理器架構** | `arm64-v8a` · `armeabi-v7a` · `x86_64` · `x86` | Release 同步提供各 ABI 獨立精簡包與 `universal` 四合一通用包，自動對應 64/32 位元 `app_process` |
| **記憶體頁大小** | `4KB` 與 `16KB`（`ps16k`） | `arm64-v8a` 與 `x86_64` 執行檔預設啟用 `16KB`（`0x4000`）ELF 區段對齊連結，原生相容 Android 15–17 大分頁核心 |
| **Root 方案** | **KernelSU**（含 Next / BakaSU / SukiSU）· **APatch** · **Magisk**（Official / Alpha / Kitsune） | 全程採用 `skip_mount` 免掛載與 SELinux `Enforcing` 零策略污染設計 |
| **WebUI 宿主** | KernelSU 系 / APatch 內建 WebUI · **MMRL** · **KsuWebUIStandalone** | Magisk 使用者安裝開源 WebUI 獨立宿主或 MMRL 即可同樣使用完整 MD3 莫內設定介面 |
| **核心執行相依** | `SurfaceFlinger` + `app_process` + `getprop` | 硬性相依僅需基礎 Android 圖形框架；若核心停用 `/dev/kmsg` 或裁切 `logd`，將自動降級至基礎版運作 |

### 2. 自動評估的三段執行規格

| 執行規格 | 判定條件 | 畫面與功能表現 |
| :--- | :--- | :--- |
| **完整版（Full Edition）** | `/dev/kmsg`（含 `PRINTK_TIME` 時間戳）可讀 **+** `logcat -v monotonic` 正常 **+** 至少命中一項階段探針（OPlus `/proc/phoenix`、MTK/小米/vivo `/proc/bootprof`、高通 `boot_kpi` 或 AOSP `boot_progress_*`） | 雙階段全精度等待樹：涵蓋分割區掛載、檔案系統檢查、KSU/Root 模組樹、Zygote 預載入、巢狀收合於 `PackageManagerService` 下的套件掃描、異常結束診斷面板及最慢任務時間軸 |
| **進階版（Advanced Edition）** | 具備 `/dev/kmsg` 或 `logcat -v monotonic` 至少一路即時紀錄串流，但部分核心/階段探針未開啟（或於 WebUI 手動關閉廠牌探針） | 未開啟的探針自動無感隱藏，透過通用核心/框架紀錄與 `ro.boottime.*` 繪製流暢的服務等待樹、異常面板與慢速任務時間軸 |
| **基礎版（Basic Edition）** | 核心關閉了 `CONFIG_PRINTK`（或 `printk.devkmsg=off`）**且** ROM 停用了 `logd` 紀錄串流（或於 WebUI 手動指定基礎版） | 最精簡結構化呈現：顯示頂部裝置/ROM/核心資訊列、`ro.boottime.*` 原生常駐程式啟動時間軸、基礎階段推進與進桌面平滑淡出 |

### 3. 自編譯核心建議設定清單（`defconfig` Checklist）

若你為裝置自行編譯核心並希望解鎖 **完整版** 全部監控細節，建議開啟以下設定：

```kconfig
# --- 1. 核心紀錄、單調時鐘與虛擬檔案系統（完整版建議開啟） ---
CONFIG_PRINTK=y
CONFIG_PRINTK_TIME=y
CONFIG_POSIX_TIMERS=y
CONFIG_PROC_FS=y
CONFIG_TMPFS=y
CONFIG_TMPFS_XATTR=y
# 注意：cmdline 切勿帶入 printk.devkmsg=off

# --- 2. KernelSU / BakaSU 早期掛鉤（使用 KSU 系方案時） ---
CONFIG_KSU=y
# Kprobe 掛鉤方案：
CONFIG_KPROBES=y
CONFIG_KALLSYMS=y
# 或手動系統呼叫掛鉤方案：
# CONFIG_KSU_MANUAL_HOOK=y

# --- 3. GKI 2.0 外部模組相容（維持 KMI 符號 ABI 穩定以正常載入顯示與廠牌探針 ko） ---
CONFIG_MODULES=y
CONFIG_MODVERSIONS=y
```

---

## 編譯與建置指南

### 1. 環境準備

- **Rust 工具鏈**：依專案根目錄 `rust-toolchain.toml` 安裝對應 `nightly` 工具鏈，並加入 `clippy` 與 Android 編譯目標：
  ```bash
  rustup target add aarch64-linux-android armv7-linux-androideabi x86_64-linux-android i686-linux-android
  rustup component add clippy rustfmt
  ```
- **JDK**：JDK 11 或更新版本（`javac --release 11`）。
- **Android SDK & NDK**：
  - `platforms/android-36/android.jar`（或 API `≥ 29` 平台 SDK）
  - `build-tools/36.0.0/d8`（`--min-api 29`）
  - `ndk/28.2.13676358`（連結目標最低 API 等級為 `29`）
- **等寬圖示字型（Nerd Font）**：
  建置腳本會自動下載並快取開源 [JetBrainsMono Nerd Font](https://github.com/ryanoasis/nerd-fonts/releases)（OFL-1.1 授權）至 `packaging/ksu-module/fonts/bootvine-mono.ttf`，無須手動放入儲存庫。

### 2. 一鍵檢查、測試與封裝

- **Windows（PowerShell + WSL2 協同建置）**：
  ```powershell
  powershell -ExecutionPolicy Bypass -File .\scripts\build-android-module.ps1
  ```
- **Linux / CI 環境**：
  執行前置腳本自動擷取開源字型並編譯 `SurfaceHost` DEX，接著執行全架構交叉編譯與封裝：
  ```bash
  bash ./scripts/prepare-ci-assets.sh
  bash ./scripts/build-android-module.sh
  ```

建置管線會依序執行 `SurfaceHost` DEX 編譯、`cargo clippy -- -D warnings` 零警告靜態檢查、全量單元測試、四大主流 ABI（`arm64-v8a`、`armeabi-v7a`、`x86_64`、`x86`）Release LTO 編譯，並於 `dist/` 輸出各架構獨立包、`universal.zip` 四合一通用刷入包與 SHA-256 雜湊校驗檔。

---

## 刷入、WebUI 設定與診斷

1. **刷入模組、音量鍵確認與線上更新**：
   - 於 KernelSU / BakaSU / SukiSU / APatch / Magisk 管理器中選取模組 ZIP；
   - 檢視畫面輸出的本機特性檢測清單與執行規格評級，於 **30 秒內按【音量+】確認安裝**（或按【音量-】取消離開）；
   - 模組內建 `updateJson` 線上更新來源，日後於管理器模組分頁下拉重新整理即可自動檢查 GitHub 最新正式版、預覽更新紀錄並一鍵覆蓋升級（自動保留既有 `config.toml` 設定檔）。
2. **透過內建 MD3 WebUI 調整參數**：
   - 安裝後於管理器模組卡片點選 **WebUI**，即可切換介面語系（繁中 / 簡中 / 英文）、切換莫內動態主題色、檢視相容性報告並以視覺化介面微調所有畫布與探針參數；點選頂列 **預覽** 或模組卡片的 **執行（Action）** 即可隨時免重開機全螢幕回放。
3. **設定檔參考（`/data/adb/modules/bootvine/config.toml`）**：
   ```toml
   [timing]
   keep-finished-units-for = "1600ms"
   hide-runs-shorter-than = "250ms"
   keep-final-frame-for = "2s"
   wait-for-display-manager = "5s"

   [android]
   enabled-on-boot = true
   edition-mode = "auto"          # "auto" | "full" | "advanced" | "basic"
   fps = 60
   preview-speed = 2.5
   max-live-seconds = 90
   sf-wait-seconds = 35
   enable-kmsg = true
   enable-logcat = true
   enable-vendor-probe = true
   show-root-modules = true
   hide-kernel-suffix = true
   custom-host = ""
   custom-system = ""
   extra-daemons = []
   ignored-failures = ["wifisar", "catSuspendMode", "dump_mem_info"]

   [display]
   theme = "tokyo-night"          # 7 組內建真彩主題預設集
   columns = 68                   # 48..=116，直立式手機建議 62~72
   column-layout = "auto"         # "auto" (直立雙欄/寬螢幕多欄) | "compact" | "multi"
   pad-top = 0
   pad-bottom = 0
   pad-x = 0
   line-height-percent = 104
   nerd-icons = "auto"            # "auto" | "always" | "never"
   bg-opacity = 100
   fade-out-ms = 420

   [panels]
   show-timeline = true
   max-timeline-runs = 5
   show-failures = true
   ```
4. **執行期記憶體診斷紀錄**：
   - 可直接於 **WebUI -> 紀錄與設定** 分頁檢視，或透過終端機讀取（重新開機或斷電後自動清空）：
     ```bash
     adb shell su -c "cat /dev/bootvine.log"
     ```

---

## 卡開機救磚與解除安裝指南

本模組採用 **`skip_mount` 純免掛載設計**（絕不掛載或修改 `/system`、`/vendor`、`/product` 任何分割區檔案，亦不注入永久性 SELinux 規則），且背景程式內建 `sf-wait-seconds`（預設 35 秒）與 `max-live-seconds`（預設 90 秒）硬性逾時自動離開保護。萬一在極端客製化 ROM 或實驗分支上遇到開機黑畫面、圖層未正常釋放或卡在開機第一畫面，可任選以下方式無損復原：

1. **方式一：按鍵進入 Android 安全模式自動停用（免電腦，首選）**
   - 長按電源鍵強制重新啟動，在螢幕亮起進入開機第一畫面時**長按或連續按壓【音量-】鍵**直到進入系統 **安全模式（Safe Mode）**；
   - KernelSU / APatch / Magisk 偵測到安全模式後會自動為所有模組寫入 `disable` 停用標記並跳過 `post-fs-data.sh`；
   - 進入桌面後開啟 Root 管理器，維持模組停用或直接解除安裝，再次正常重開機即可。
2. **方式二：開機早期 ADB 指令一鍵停用（可匯出紀錄並保留設定）**
   - 若裝置已開啟「USB 偵錯」且電腦已完成授權，可在手機剛重開機亮起時接上電腦執行：
     ```bash
     # （選用）停用前先匯出記憶體診斷紀錄以便回報 Issue
     adb wait-for-device shell su -c "cat /dev/bootvine.log" > bootvine.log

     # 方案 A：建立 disable 標記立即停用模組並結束畫布行程（保留已安裝的模組與設定檔）
     adb wait-for-device shell su -c "touch /data/adb/modules/bootvine/disable && pkill -f bootvine"

     # 方案 B：僅關閉冷啟動自啟（進桌面後仍可透過 WebUI / Action 手動預覽除錯）
     adb wait-for-device shell su -c "sed -i 's/enabled-on-boot = true/enabled-on-boot = false/' /data/adb/modules/bootvine/config.toml && pkill -f bootvine"
     ```
3. **方式三：透過自訂 Recovery（TWRP / OrangeFox）或管理器防卡開機保護移除**
   - 重新啟動進入 TWRP / OrangeFox 並解密 `/data` 分割區後，於「進階 -> 檔案管理員」或終端機中刪除 `/data/adb/modules/bootvine` 目錄（或於該目錄下新增空白檔案 `disable`）；
   - 使用 KernelSU 系方案的使用者若已開啟內建 `bootloop` 救磚保護，連續強制重啟達門檻後亦會自動停用模組。
4. **一般解除安裝與零殘留說明**
   - 日常移除只需在 Root 管理器模組卡片點選 **解除安裝（Uninstall）** 並重新啟動裝置；
   - 模組所有設定檔皆集中於 `/data/adb/modules/bootvine/` 目錄內，執行期紀錄僅寫入記憶體檔案系統 `/dev/bootvine.log`，解除安裝重開機後 `/data` 分割區**零殘留檔案**。

---

## 致謝與開源授權

- Android 端移植、多廠牌探針與 MD3 WebUI 作者：**HoneyWhiteCloud**。
- 特別感謝 **Gemini 4 Carbon**（Google DeepMind Antigravity）於架構移植、跨版本底層除錯與工程實作上的深度協作支援。
- 本專案改寫自 [wvhulle/bootvine](https://codeberg.org/wvhulle/bootvine#bootvine)（`https://codeberg.org/wvhulle/bootvine#bootvine`），延續其 `bootvine-screen` 終端機視圖繪製狀態機設計，特此感謝原作者。
- 本專案依據與上游一致的 **[GPL-3.0-or-later](./LICENSE)** 開源授權條款發布。
