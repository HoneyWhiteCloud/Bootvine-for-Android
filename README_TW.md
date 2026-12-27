<p align="center">
  <img src="./docs/assets/bootvine-poster.svg" width="844" alt="Bootvine for Android — Android 結構化開機相依樹視覺化" />
</p>

# Bootvine for Android

[![CI](https://github.com/HoneyWhiteCloud/Bootvine-for-Android/actions/workflows/ci.yml/badge.svg)](https://github.com/HoneyWhiteCloud/Bootvine-for-Android/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/HoneyWhiteCloud/Bootvine-for-Android?include_prereleases&label=Release)](https://github.com/HoneyWhiteCloud/Bootvine-for-Android/releases)
[![License: GPL-3.0-or-later](https://img.shields.io/badge/License-GPL--3.0--or--later-blue.svg)](./LICENSE)

**語言 / Language**: [简体中文](./README.md) | **繁體中文 (臺灣)** | [English](./README_EN.md)

> 本專案改寫並移植自 Linux（`systemd` / `OpenRC`）結構化開機相依樹視覺化工具 **[bootvine](https://codeberg.org/wvhulle/bootvine#bootvine)**（`https://codeberg.org/wvhulle/bootvine#bootvine`）（視圖核心已同步上游 **[`v0.5.0`](https://codeberg.org/wvhulle/bootvine/src/tag/v0.5.0/bootvine-screen)**），針對 **Android 10–18（GKI 2.0 / KernelSU / BakaSU / SukiSU / APatch / Magisk）** 環境重新打造多廠牌事件擷取、三段式自適應相依樹合成、`SurfaceFlinger` 原生畫布宿主，以及 **5 分頁 Material Design 3 莫內（Monet）動態取色 WebUI**。

不同於傳統將 `logcat` / `dmesg` 文字逐行洗版輸出的開機紀錄工具（例如 `LiveBoot`），**Bootvine for Android** 延續了上游 `bootvine-screen` 終端機狀態機架構，原生支援 **`kmscon`（彩色絲帶 · 圓角樹 · 實線時間軸）** 與 **`console`（純文字頂欄 · `[√]` 方括號 · `■` 串珠條）** 雙套顯示風格，在 Android `SurfaceFlinger` 最頂層建立純黑（`#000000` OLED 真黑，亦可調整半透明遮罩）畫布取代原廠開機動畫，即時呈現**雙階段啟動里程碑、動態摺疊的有向等待服務樹（Waiting Tree）、異常結束診斷面板（Failure Panel）以及底部最慢任務耗時時間軸（Timeline）**，並內建**開機耗時報告與節點溯源、實機等比硬體畫布模擬器與 MD3 日誌匯出選擇器**。

**文件導覽**：[安裝、WebUI 與救磚](./docs/zh-TW/USAGE.md) · [相容性與核心設定](./docs/zh-TW/COMPATIBILITY.md) · [安全與溯源驗證](./docs/zh-TW/SECURITY.md) · [系統架構](./docs/zh-TW/ARCHITECTURE.md) · [原始碼編譯](./docs/zh-TW/BUILD.md) · [版本與發布通道](./docs/zh-TW/RELEASES.md) · [更新紀錄](./CHANGELOG.md)

---

## 參考畫面展示

| 冷啟動雙階段相依樹畫布 | MD3 莫內 WebUI · 相容性看板 | MD3 莫內 WebUI · 畫布與主題 |
| :---: | :---: | :---: |
| <img src="./docs/assets/boot-canvas.png" width="268" alt="Bootvine 冷啟動雙階段相依樹畫布" /><br/><sub>OLED 真黑頂層畫布 · 動態摺疊等待樹 · 慢速任務時間軸</sub> | <img src="./docs/assets/webui-compat.png" width="268" alt="MD3 莫內 WebUI 相容性檢測看板" /><br/><sub>深色莫內 · 三段執行規格評估 · 13 項系統與核心探針</sub> | <img src="./docs/assets/webui-themes.png" width="268" alt="MD3 莫內 WebUI 主題與畫布參數微調" /><br/><sub>實機等比畫布模擬器 · 開機快照回放 · 莫內動態與 7 組預設集</sub> |

<p align="center">
  <img src="./docs/assets/webui-report.png" width="844" alt="Bootvine 啟動耗時報告與節點時間溯源看板" />
  <br />
  <sub>啟動耗時報告與節點溯源看板 · 基準對比與里程碑 · 可信慢速任務排行與節點排序篩選</sub>
</p>

<p align="center">
  <img src="./docs/assets/webui-workbench.png" width="844" alt="Bootvine 平板與摺疊機寬螢幕雙欄工作台" />
  <br />
  <sub>平板 / 摺疊機寬螢幕雙欄工作台 · 橫向多欄 Nerd Font 模擬器 · `kmscon` / `console` 選單與即時復原儲存列</sub>
</p>

---

## 鳴謝與開源授權

- **上游原作**：改寫並移植自 **[wvhulle/bootvine](https://codeberg.org/wvhulle/bootvine#bootvine)**，衷心感謝原作者 **wvhulle**。
- **社群貢獻**：感謝 **[GlassFoxowo (`@foxderin`)](https://github.com/foxderin)**、**[xrh0905](https://github.com/xrh0905)** 以及所有回報 Issue 與提供實機測試回饋的社群使用者。
- 感謝 [Kalpa0448](https://github.com/Kalpa0448) 在小米平板 8 上實測橫向、直向與跟隨實機三種冷啟動模式，並提供診斷日誌。
- **字型與生態系**：內建等寬圖示字型 **[JetBrainsMono Nerd Font](https://github.com/ryanoasis/nerd-fonts)**（`OFL-1.1`）；感謝 **KernelSU**、**APatch** 與 **Magisk** 開源生態系。
- **開源授權**：依據與上游一致的 **[GPL-3.0-or-later](./LICENSE)** 開源授權條款發布。
