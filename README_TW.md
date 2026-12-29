<p align="center">
  <img src="./docs/assets/bootvine-poster.svg" width="844" alt="Bootvine for Android — Android 結構化開機相依樹視覺化" />
</p>

# Bootvine for Android

[![CI](https://github.com/HoneyWhiteCloud/Bootvine-for-Android/actions/workflows/ci.yml/badge.svg)](https://github.com/HoneyWhiteCloud/Bootvine-for-Android/actions/workflows/ci.yml)
[![v0.3.3 內啡肽正式版](https://img.shields.io/badge/Stable-v0.3.3-2e7d5b)](https://github.com/HoneyWhiteCloud/Bootvine-for-Android/releases/tag/v0.3.3)
[![License: GPL-3.0-or-later](https://img.shields.io/badge/License-GPL--3.0--or--later-blue.svg)](./LICENSE)

**語言 / Language**: [简体中文](./README.md) | **繁體中文 (臺灣)** | [English](./README_EN.md)

> 本專案將 Linux 的結構化開機相依樹工具 **[bootvine](https://codeberg.org/wvhulle/bootvine)** 移植至 **Android 10–18（GKI 2.0 / KernelSU / BakaSU / SukiSU / APatch / Magisk）**。五分頁 WebUI 支援 **Material 3 與 Miuix**，可單獨切換介面風格。
>
> 渲染核心 `bootvine-screen` 已同步至上游 **[v0.5.0](https://codeberg.org/wvhulle/bootvine/src/tag/v0.5.0/bootvine-screen)**，並選擇性移植了 **v0.6.0** 的寬螢幕時間軸色彩圖例。Android 端負責多廠牌事件擷取、三段式自適應相依樹合成與 `SurfaceFlinger` 原生畫布。

不同於傳統將 `logcat` / `dmesg` 文字逐行洗版輸出的開機紀錄工具（例如 `LiveBoot`），**Bootvine for Android** 延續了上游 `bootvine-screen` 終端機狀態機架構，原生支援 **`kmscon`（彩色絲帶 · 圓角樹 · 實線時間軸）** 與 **`console`（純文字頂欄 · `[√]` 方括號 · `■` 串珠條）** 雙套顯示風格，在 Android `SurfaceFlinger` 最頂層建立純黑（`#000000` OLED 真黑，亦可調整半透明遮罩）畫布取代原廠開機動畫，即時呈現**雙階段啟動里程碑、動態摺疊的有向等待服務樹（Waiting Tree）、異常結束診斷面板（Failure Panel）以及底部最慢任務耗時時間軸（Timeline）**，並內建**開機耗時報告與節點溯源、實機等比硬體畫布模擬器與日誌匯出功能**。

**文件導覽**：[安裝、WebUI 與救磚](./docs/zh-TW/USAGE.md) · [相容性與核心設定](./docs/zh-TW/COMPATIBILITY.md) · [安全與溯源驗證](./docs/zh-TW/SECURITY.md) · [系統架構](./docs/zh-TW/ARCHITECTURE.md) · [原始碼編譯](./docs/zh-TW/BUILD.md) · [版本與發布通道](./docs/zh-TW/RELEASES.md) · [更新紀錄](./CHANGELOG.md)

---

## 參考畫面展示

截圖使用 **v0.3.3** 內建範例資料，點選可放大。切換 Material 3 與 Miuix 不會改變開機畫布主題。

沿著底部導覽列左右拖曳滑塊，放開即可切換分頁。在寬螢幕上可沿著側欄上下拖曳。再次點選目前分頁的圖示可回到頁首。

<table>
  <tr>
    <th width="33%">開機相依樹</th>
    <th width="33%">Material 3</th>
    <th width="33%">Miuix</th>
  </tr>
  <tr>
    <td align="center"><a href="./docs/assets/boot-canvas.png"><img src="./docs/assets/boot-canvas.png" width="260" alt="開機 10.9 秒時的相依樹、異常面板與慢任務時間軸" /></a></td>
    <td align="center"><a href="./docs/assets/zh-TW/webui-compat.png"><img src="./docs/assets/zh-TW/webui-compat.png" width="260" alt="深色相容性頁面顯示目前的執行規格與系統檢測結果" /></a></td>
    <td align="center"><a href="./docs/assets/zh-TW/webui-appearance.png"><img src="./docs/assets/zh-TW/webui-appearance.png" width="260" alt="淺色外觀面板已選用 Miuix，可調整語言、深淺模式與配色" /></a></td>
  </tr>
</table>

### 回看慢任務執行時的開機畫面

在啟動報告的「可信慢任務排行」中點選 **APK & APEX Package Scan**。掃描從 10.14 秒持續到 11.59 秒。點選「在畫布時間軸定位」，即可回看 10.9 秒時的相依樹。

<table>
  <tr>
    <th width="33%">可信慢任務排行</th>
    <th width="33%">節點詳情</th>
    <th width="33%">畫布快照</th>
  </tr>
  <tr>
    <td align="center"><a href="./docs/assets/zh-TW/webui-slow-tasks.png"><img src="./docs/assets/zh-TW/webui-slow-tasks.png" width="260" alt="慢任務排行中的 APK 與 APEX 掃描耗時 1.45 秒" /></a></td>
    <td align="center"><a href="./docs/assets/zh-TW/webui-node.png"><img src="./docs/assets/zh-TW/webui-node.png" width="260" alt="掃描節點詳情中的起訖時間、父節點與 OPlus Phoenix 計時依據" /></a></td>
    <td align="center"><a href="./docs/assets/zh-TW/webui-themes.png"><img src="./docs/assets/zh-TW/webui-themes.png" width="260" alt="畫布預覽已切換到上次啟動快照，時間軸停在 10.9 秒" /></a></td>
  </tr>
</table>

### 平板與摺疊機

<p align="center">
  <a href="./docs/assets/zh-TW/webui-report.png"><img src="./docs/assets/zh-TW/webui-report.png" width="844" alt="橫向啟動報告中的階段耗時、首次異常、慢任務排行與節點篩選" /></a>
  <br />
  <sub>啟動報告 · 比較兩個階段的耗時與里程碑，查看首次異常，依階段篩選節點。</sub>
</p>

<p align="center">
  <a href="./docs/assets/zh-TW/webui-workbench.png"><img src="./docs/assets/zh-TW/webui-workbench.png" width="844" alt="Miuix 雙欄工作台左側顯示含時間軸色彩圖例的橫向預覽，右側顯示排版與字級設定" /></a>
  <br />
  <sub>畫布工作台 · 在右側調整排版，在左側預覽效果。寬度足夠時，時間軸右上方會顯示色彩圖例。底部操作列可復原或儲存變更。</sub>
</p>

---

## 鳴謝與開源授權

- **上游原作**：改寫並移植自 **[wvhulle/bootvine](https://codeberg.org/wvhulle/bootvine#bootvine)**，衷心感謝原作者 **wvhulle**。
- **社群貢獻**：感謝 **[GlassFoxowo (`@foxderin`)](https://github.com/foxderin)**、**[xrh0905](https://github.com/xrh0905)** 以及所有回報 Issue 與提供實機測試回饋的社群使用者。
- 感謝 [Kalpa0448](https://github.com/Kalpa0448) 在小米平板 8 上實測橫向、直向與跟隨實機三種冷啟動模式，並提供診斷日誌。
- **字型與生態系**：內建等寬圖示字型 **[JetBrainsMono Nerd Font](https://github.com/ryanoasis/nerd-fonts)**（`OFL-1.1`）；感謝 **KernelSU**、**APatch** 與 **Magisk** 開源生態系。
- **開源授權**：依據與上游一致的 **[GPL-3.0-or-later](./LICENSE)** 開源授權條款發布。
