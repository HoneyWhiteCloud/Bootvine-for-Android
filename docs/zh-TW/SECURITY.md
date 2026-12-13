# 安全校驗原因與官方無惡意程式碼驗證指南

**語言 / Language**: [简体中文](../zh-CN/SECURITY.md) | **繁體中文 (臺灣)** | [English](../en/SECURITY.md) · [返回首頁](../../README_TW.md)

---

## 1. 為什麼安裝包與執行期要進行建置簽章與完整性驗證？

Root 模組（特別是包含 `post-fs-data.sh` 開機早期掛鉤、`action.sh` 與原生守護行程的模組）在 Android 系統中預設以最高權限（`uid=0` Root）執行。在網路硬碟、社群群組或第三方論壇二次轉載過程中，開源模組極易面臨**「解包重打包投毒（Repackaging Attack）」**風險：

- 惡意搬運者只需解壓縮官方 ZIP，於 `customize.sh`、`post-fs-data.sh`、前端 Root 呼叫腳本中附加幾行隱蔽指令，或替換遭竄改的二進位執行檔，再偽裝成「原版轉載 / 最佳化版」重新散佈，即可借用模組的 Root 權限在開機最早階段靜默執行任意惡意程式碼片段（例如竊取隱私資料、植入持久化後門或破壞磁碟區）。
- 為防範此類第三方竄改，本模組在 `bootvine-android` 原生 Rust 執行檔（[`build_provenance.rs`](../../bootvine-android/src/build_provenance.rs)）與 WebUI 前端（[`build-verify.js`](../../packaging/ksu-module/webroot/js/build-verify.js)）中實作了**雙向互鎖的 RSA-2048 清單簽章與全檔案 SHA-256 完整性驗證**：
  - 一旦模組內任何執行檔、DEX、啟動腳本或 WebUI 檔案遭修改、替換，或 `webroot/` 被注入額外未追蹤檔案，刷入主控台、WebUI 頂部懸浮橫幅（本次工作階段內可關閉）及 `/dev/bootvine.log` 診斷日誌皆會立即提示 **「非官方建置簽章」**，警示使用者目前安裝包並非官方原版建置產物。
  - **零功能限制承諾**：此機制僅用於建置來源辨識與防竄改告警，**絕不限制、鎖定或刪減任何模組功能**。

---

## 2. 如何證明並獨立驗證官方發布套件「無惡意程式碼」？

「官方簽章」僅能證明安裝包未經第三方竄改；若你希望進一步確認**官方發布套件本身亦未夾帶任何隱藏惡意程式碼**，可透過以下三層遞進方式獨立檢驗（無需盲目信任維護者個人聲明）：

### 第一層：密碼學建置溯源證明（GitHub 官方 SLSA Build Provenance + Sigstore 透明帳本）

- 官方 Release 安裝包**並非在維護者個人電腦上黑箱編譯上傳**，而是 100% 於 GitHub 官方隔離無狀態雲端 Runner 中，由公開的 [`release.yml`](../../.github/workflows/release.yml) 自 GPG 簽署的公開 Git Commit 直接編譯，並透過 GitHub 官方 **`actions/attest-build-provenance`（Sigstore Fulcio OIDC 憑證 + Rekor 不可竄改公開透明日誌）** 對產物 SHA-256 簽發權威證明，同時啟用 **GitHub Immutable Release（不可變發布鎖定）**。
- 這從密碼學上保證了**下載到的 ZIP 與儲存庫目前公開原始碼及編譯腳本嚴格一對一對應**（就連儲存庫維護者本人亦無法私自塞入未公開程式碼卻通過 GitHub 官方建置證明）。任何人皆可在儲存庫 [`/attestations`](https://github.com/HoneyWhiteCloud/Bootvine-for-Android/attestations) 頁面公開查驗，或於本機使用 GitHub CLI 一行指令完成數學驗證：
  ```bash
  gh attestation verify bootvine-*.zip --repo HoneyWhiteCloud/Bootvine-for-Android
  ```

### 第二層：5 分鐘公開原始碼安全邊界快速自查

確認二進位檔案與公開原始碼嚴格對應後，可透過以下極簡邊界快速檢視原始碼本身無惡意行為：

- **零網路程式庫與零外連能力**：檢視 [`Cargo.toml`](../../Cargo.toml) 與 [`bootvine-android/Cargo.toml`](../../bootvine-android/Cargo.toml) 相依清單（僅含 `clap`、`ratatui-core`、`rustix` 檔案/時鐘特性、`serde`、`toml`），無任何 HTTP、Socket 或網路通訊套件，全程零連線請求、零遙測回傳；
- **全工作區禁止 `unsafe`（`#![forbid(unsafe_code)]`）**：杜絕裸指標與記憶體破壞隱藏載荷（可執行 `grep -rn "unsafe" bootvine-android/ bootvine-screen/` 驗證）；
- **純免掛載（`skip_mount`）與腳本全透明**：僅含 3 個簡短易讀的 Shell 腳本（`customize.sh`、`post-fs-data.sh`、`action.sh`）與單一檔案 [`SurfaceHost.java`](../../android-surface-host/src/bootvine/SurfaceHost.java)，不掛載或修改任何系統磁碟區，執行期日誌僅寫入記憶體 `/dev/bootvine*`。

### 第三層：零信任終極方案——自行 Clone 原始碼檢視並本機自編譯（功能 100% 一致）

若你堅持徹底的零信任原則、不信任任何預編譯散佈套件，可直接複製本儲存庫原始碼，檢視全部程式碼後依 **[原始碼編譯與打包指南](./BUILD.md)** 於本機自行編譯打包刷入：

```bash
git clone https://github.com/HoneyWhiteCloud/Bootvine-for-Android.git
```

本機自編譯產出的模組套件除於 WebUI 頂欄如實顯示「本機自編譯建置（非官方建置簽章）」管道橫幅外，**三段執行規格、多廠牌探針、莫內動態取色、畫布模擬器與免重開機熱更新等所有功能與官方正式版 100% 完全相同，無任何體驗或功能差異**。
