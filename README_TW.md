# Bootvine for Android

[![CI](https://github.com/HoneyWhiteCloud/Bootvine-for-Android/actions/workflows/ci.yml/badge.svg)](https://github.com/HoneyWhiteCloud/Bootvine-for-Android/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/HoneyWhiteCloud/Bootvine-for-Android?include_prereleases&label=Release)](https://github.com/HoneyWhiteCloud/Bootvine-for-Android/releases)
[![License: GPL-3.0-or-later](https://img.shields.io/badge/License-GPL--3.0--or--later-blue.svg)](./LICENSE)

**語言 / Language**: [简体中文](./README.md) | **繁體中文 (臺灣)** | [English](./README_EN.md)

> 本專案改寫並移植自 Linux（`systemd` / `OpenRC`）結構化開機相依樹視覺化工具 **[bootvine](https://codeberg.org/wvhulle/bootvine#bootvine)**（`https://codeberg.org/wvhulle/bootvine#bootvine`）（視圖核心已同步上游 **`v0.2.0`**），針對 **Android 10–17（GKI 2.0 / KernelSU / BakaSU / SukiSU / APatch / Magisk）** 環境重新打造多廠牌事件擷取、三段式自適應相依樹合成、`SurfaceFlinger` 原生畫布宿主，以及 **5 分頁 Material Design 3 莫內（Monet）動態取色 WebUI**。

不同於傳統將 `logcat` / `dmesg` 文字逐行洗版輸出的開機紀錄工具（例如 `LiveBoot`），**Bootvine for Android** 延續了上游 `bootvine-screen` 終端機狀態機架構，原生支援 **`kmscon`（彩色絲帶 · 圓角樹 · 實線時間軸）** 與 **`console`（純文字頂欄 · `[√]` 方括號 · `■` 串珠條）** 雙套顯示風格，在 Android `SurfaceFlinger` 最頂層建立純黑（`#000000` OLED 真黑，亦可調整半透明遮罩）畫布取代原廠開機動畫，即時呈現**雙階段啟動里程碑、動態摺疊的有向等待服務樹（Waiting Tree）、異常結束診斷面板（Failure Panel）以及底部最慢任務耗時時間軸（Timeline）**，並內建**開機耗時報告與節點溯源、實機等比硬體畫布模擬器與 MD3 日誌匯出選擇器**。

**文件導覽**：[文件總覽](./docs/README.md) · [核心特色與架構](./docs/ARCHITECTURE.md) · [相容性與核心設定](./docs/COMPATIBILITY.md) · [安裝、WebUI 與救磚指南](./docs/USAGE.md) · [原始碼編譯](./docs/BUILD.md) · [除錯手冊](./docs/DEBUGGING.md) · [治理與發版](./docs/GOVERNANCE.md) · [更新紀錄](./CHANGELOG.md)

---

## 參考畫面展示

| 冷啟動雙階段相依樹畫布 | MD3 莫內 WebUI · 相容性看板 | MD3 莫內 WebUI · 畫布與主題 |
| :---: | :---: | :---: |
| <img src="./docs/assets/boot-canvas.png" width="268" alt="Bootvine 冷啟動雙階段相依樹畫布" /><br/><sub>OLED 真黑頂層畫布 · 動態摺疊等待樹 · 慢速任務時間軸</sub> | <img src="./docs/assets/webui-compat.png" width="268" alt="MD3 莫內 WebUI 相容性檢測看板" /><br/><sub>深色莫內 · 三段執行規格評估 · 13 項系統與核心探針</sub> | <img src="./docs/assets/webui-themes.png" width="268" alt="MD3 莫內 WebUI 主題與畫布參數微調" /><br/><sub>實機等比畫布模擬器 · `kmscon`/`console` 雙風格 · 莫內動態與 7 組預設集</sub> |

<p align="center">
  <img src="./docs/assets/webui-report.png" width="844" alt="Bootvine 啟動耗時報告與節點時間溯源看板" />
  <br />
  <sub>啟動耗時報告與節點溯源看板 · 雙階段耗時佔比與關鍵里程碑 · 可信慢速任務排行與時間來源檢索</sub>
</p>

<p align="center">
  <img src="./docs/assets/webui-workbench.png" width="844" alt="Bootvine 平板與摺疊機寬螢幕雙欄工作台" />
  <br />
  <sub>平板 / 摺疊機寬螢幕雙欄工作台 · 橫向多欄實機等比模擬器 · `kmscon` / `console` 雙排版風格 MD3 選單</sub>
</p>

---

## 鳴謝與開源授權

- **上游原作**：本專案改寫並移植自 **[wvhulle/bootvine](https://codeberg.org/wvhulle/bootvine#bootvine)**（`https://codeberg.org/wvhulle/bootvine#bootvine`），延續其 `bootvine-screen` 終端機視圖繪製狀態機設計，衷心感謝原作者 **wvhulle**。
- **Android 端移植與維護**：**[HoneyWhiteCloud](https://github.com/HoneyWhiteCloud)**（多廠牌開機探針、`SurfaceHost` 原生畫布宿主、開機報告溯源與 MD3 WebUI）。
- **社群程式碼貢獻**：感謝 **[GlassFoxowo (`@foxderin`)](https://github.com/foxderin)**（[#1](https://github.com/HoneyWhiteCloud/Bootvine-for-Android/pull/1) CJK 雙寬字元跨格置中繪製、[#2](https://github.com/HoneyWhiteCloud/Bootvine-for-Android/pull/2) WebUI `ksu.exec` 非同步多行輸出修正）、**[xrh0905](https://github.com/xrh0905)**（[#4](https://github.com/HoneyWhiteCloud/Bootvine-for-Android/pull/4) Android 17 `BLASTBufferQueue` 兩階段初始化相容），以及所有回報 Issue 與提供實機測試回饋的社群使用者。
- **工程協作致謝**：特別感謝 **Gemini 4 Carbon**（Google DeepMind Antigravity）於架構移植、跨版本底層除錯與工程實作上的深度協作支援。
- **開源字型與生態系**：內建終端機圖示等寬字型取自 **[JetBrainsMono Nerd Font](https://github.com/ryanoasis/nerd-fonts)**（`OFL-1.1`）；同時感謝 **KernelSU**、**APatch** 與 **Magisk** 開源生態系。
- **開源授權**：本專案依據與上游一致的 **[GPL-3.0-or-later](./LICENSE)** 開源授權條款發布。
