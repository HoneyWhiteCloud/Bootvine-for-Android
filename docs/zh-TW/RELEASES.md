# 版本號與發布通道說明（Neuro-Channel Release Spec）

**語言 / Language**: [简体中文](../zh-CN/RELEASES.md) | **繁體中文 (臺灣)** | [English](../en/RELEASES.md) · [返回首頁](../../README_TW.md)

---

本專案在 GitHub Releases 標題、更新紀錄與緊湊版本徽章中採用**神經遞質 / 激素體系（Neuro-Channel Release Spec）**作為發布通道命名，並與標準軟體發布通道錨點並列展示，方便快速判斷目前版本的穩定性、定位與適用情境。

## 1. 六通道對照表（首字母零衝突）

英文首字母 `A / C / M / D / E / S` 與中文拼音首字母 `S / P / T / D / N / X` 均無衝突：

| 通道定位 | 命名 | 代號 | 角色氣質 | GitHub Release 屬性 |
| :--- | :--- | :---: | :--- | :--- |
| **Hotfix / Alpha** | 腎上腺素 · Adrenaline | `A` | 緊急救火強心針 / 極限實驗原型 | 依目標基線決定（正式熱修為 `Release`；預發布熱修或 Alpha 實驗原型為 `Pre-release`） |
| **Canary** | 皮質醇 · Cortisol | `C` | 最前沿探雷，隨時應激翻車 | `Pre-release` |
| **Nightly** | 褪黑素 · Melatonin | `M` | 深夜 CI 自動出爐，每日生肉 | `Pre-release` |
| **Preview** | 多巴胺 · Dopamine | `D` | 搶先嘗鮮，即時正回饋 | `Pre-release` |
| **Stable** | 內啡肽 · Endorphin | `E` | 歷經打磨，持久省心 | `Latest Release` |
| **LTS** | 血清素 · Serotonin | `S` | 長期支援，情緒極其穩定 | `Release`（獨立維護線，不覆蓋新版 Latest） |

> **拼寫約定**：腎上腺素英文固定寫作 **`Adrenaline`**（不使用 `Epinephrine`，避免與內啡肽 `Endorphin` 的代號 `E` 衝突）。

---

## 2. 如何看懂版本號與後面的標示？

本專案遵循**「底層守規矩，表層玩浪漫」**原則：底層版本號嚴格遵守標準 SemVer，以確保 KernelSU / APatch / Magisk 升級排序與 `versionCode` 推算完全可靠；表層 Release 標題與日誌則附加方括號代號與神經遞質通道名稱。

### 標題與緊湊徽章範例

| 展示形式 | 範例 | 含義 |
| :--- | :--- | :--- |
| GitHub Release 標題（穩定版） | `Bootvine for Android v0.3.2 [E] 内啡肽版 · Endorphin (Stable)` | 經過充分打磨測試的日常推薦穩定版（`Latest Release`） |
| GitHub Release 標題（長期支援版） | `Bootvine for Android v0.3.3 [S] 血清素版 · Serotonin (LTS)` | 獨立維護線長期支援版（`Release`，不覆蓋新版 `Latest`） |
| GitHub Release 標題（預覽版） | `Bootvine for Android v0.3.2-rc.1 [D] 多巴胺版 · Dopamine (Preview)` | 搶先預覽版（`Pre-release`），包含新特性但仍有風險 |
| GitHub Release 標題（熱修 / Alpha） | `Bootvine for Android v0.3.3 [A] 肾上腺素版 · Adrenaline (Hotfix)`<br/>`Bootvine for Android v0.3.2-alpha.3 [A] 肾上腺素版 · Adrenaline (Alpha)` | 針對嚴重缺陷的緊急熱修復補丁或極限實驗原型 |
| GitHub Release 標題（每日 / 金絲雀） | `Bootvine for Android v0.3.3-alpha.20261221 [M] 褪黑素版 · Melatonin (Nightly)`<br/>`Bootvine for Android v0.3.3-alpha.0.20261221 [C] 皮质醇版 · Cortisol (Canary)` | 自動日期型 SemVer 滾動建置（`Pre-release`，相容不可變發布） |
| `CHANGELOG.md` 版本標題 | `## v0.3.3 [A] 肾上腺素版 · Adrenaline (Hotfix)` | 更新紀錄中的統一版本小節標題（同步供發布工作流程自動擷取通道與日誌） |
| WebUI 頂欄 / 日誌緊湊徽章 | `v0.3.2 [E]` · `v0.3.2-rc.1 [D]` · `v0.3.2-alpha.3 [A]` | WebUI 頂欄、日誌與 CLI 輸出使用的單字母方括號通道標示（`[A]`～`[S]`） |

### 底層 Git Tag 與 SemVer 對應規則

為避免破壞 SemVer 大小排序（例如避免將 `melatonin` 與 `dopamine` 直接寫入預發布區段導致升級判斷錯亂），Git Tag 與 `module.prop` 始終使用標準 SemVer 格式：

- **內啡肽版 (`[E]` / Stable)**：`vX.Y.Z`（例：`v1.2.0`）
- **血清素版 (`[S]` / LTS)**：`vX.Y.Z`（位於 `lts/vX.Y` 維護分支，僅遞增 Patch 號）
- **腎上腺素版 (`[A]` / Hotfix 或 Alpha)**：正式緊急熱修遞增補丁號 `vX.Y.(Z+1)`；預發布熱修或極限實驗原型順延預發布序號（如 `v0.3.2-alpha.3`）
- **多巴胺版 (`[D]` / Preview)**：`vX.Y.Z-beta.N` 或 `vX.Y.Z-rc.N`（例：`v1.3.0-rc.1`）
- **褪黑素版 (`[M]` / Nightly)**：`vX.Y.Z-alpha.YYYYMMDD`（日期型不可變 SemVer 標籤；因啟用 GitHub Immutable Releases，不接受可變裸標籤 `nightly`）
- **皮質醇版 (`[C]` / Canary)**：`vX.Y.Z-alpha.0.YYYYMMDD`（日期型不可變 SemVer 標籤；不接受可變裸標籤 `canary`）

---

## 3. 如何選擇適合自己的版本？

- **主力機日常使用**：優先選擇 **`[E]` 內啡肽版（Stable）** 或 **`[S]` 血清素版（LTS）**，穩定性最高。
- **體驗最新功能 / 參與回饋**：可嘗試 **`[D]` 多巴胺版（Preview）**，刷入前建議提前了解 [安裝、WebUI 與救磚](./USAGE.md) 中的安全退出與救磚方式。
- **嘗鮮追蹤前沿提交 / 測試驗證**：**`[M]` 褪黑素版（Nightly）**、**`[C]` 皮質醇版（Canary）** 及實驗性質的 **`[A]` 腎上腺素版（Alpha）** 僅建議測試環境或具備救磚經驗的使用者使用，不建議直接用於主力裝置。
- **遇到緊急致命缺陷**：留意同基線下的 **`[A]` 腎上腺素版（Hotfix）** 補丁發布。

無論選擇哪個通道，官方 GitHub Releases 產物均附帶 RSA-2048 清單簽章與 GitHub SLSA Build Provenance 建置溯源證明，驗證方式請參閱 [安全與溯源驗證](./SECURITY.md)。
