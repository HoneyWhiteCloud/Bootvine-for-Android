# 原始碼編譯與打包指南

**語言 / Language**: [简体中文](../zh-CN/BUILD.md) | **繁體中文 (臺灣)** | [English](../en/BUILD.md) · [返回首頁](../../README_TW.md)

---

## 1. 環境準備

- **Rust 工具鏈**：依儲存庫根目錄 [`rust-toolchain.toml`](../../rust-toolchain.toml) 自動對齊對應的 `nightly` 工具鏈，並安裝 `clippy`、`rustfmt` 與四大 Android 交叉編譯目標：
  ```bash
  rustup target add \
    aarch64-linux-android \
    armv7-linux-androideabi \
    x86_64-linux-android \
    i686-linux-android
  rustup component add clippy rustfmt
  ```
- **JDK**：JDK 11 或更新版本（編譯腳本使用 `javac --release 11` 以相容裝置端 ART 位元組碼版本）。
- **Node.js**：Node.js 22 或更新版本（隨附 `npm`，用於安裝 `webui/` 相依套件、執行 TypeScript 型別檢查、執行前端契約測試及生產建置）。
- **Android SDK & NDK**：
  - `platforms/android-36/android.jar`（或 API `>= 29` 平台 SDK）
  - `build-tools/36.0.0/d8`（`--min-api 29`）
  - `ndk/28.2.13676358`（最低連結目標 API 等級為 `29`，64 位元架構預設啟用 `16KB` 區段對齊）
- **等寬圖示字型（Nerd Font）**：
  - Linux / CI 下執行 `./scripts/prepare-ci-assets.sh` 會自動抓取並快取開源 [JetBrainsMono Nerd Font](https://github.com/ryanoasis/nerd-fonts/releases)（`OFL-1.1` 授權）至 `packaging/ksu-module/fonts/bootvine-mono.ttf`；
  - 若為離線建置，亦可手動將 `JetBrainsMonoNerdFontMono-Regular.ttf` 重新命名放置於上述路徑。

---

## 2. 一鍵檢查、測試與打包

- **Windows（PowerShell + WSL2 協同建置）**：
  ```powershell
  powershell -ExecutionPolicy Bypass -File .\scripts\build-android-module.ps1
  ```
- **Linux / CI 環境**：
  ```bash
  bash ./scripts/prepare-ci-assets.sh
  bash ./scripts/build-android-module.sh
  ```

建置流水線會依序執行：
1. `SurfaceHost.java` 編譯與 `d8` DEX 打包（產出 `bootvine-surface.jar`）；
2. `cargo clippy --workspace --all-targets -- -D warnings` 零警告嚴格靜態檢查；
3. `cargo test --workspace` 全量單元測試；
4. 四大主流 ABI（`arm64-v8a`、`armeabi-v7a`、`x86_64`、`x86`）Release LTO 交叉編譯與符號剝離；
5. 打包 WebUI、透過 `generate-build-info.py` 產生建置清單（可選 RSA-2048 簽章），並於 `dist/` 目錄輸出各架構獨立套件、`universal.zip` 四合一通用刷入套件及對應的 `*.zip.sha256` 雜湊檔案（CI 亦會彙整 `dist/SHA256SUMS`；於 GitHub Actions 環境或傳入 `STRIP_WEBUI_DEMO=1` 時，`webui/` 會以 `__ENABLE_BROWSER_DEMO__ = false` 建置，由 Rollup 於編譯期搖樹剔除瀏覽器展示資料並直接寫入暫存目錄，工作樹維持乾淨）。

> [!TIP]
> **本機自編譯與官方正式版功能 100% 一致**：使用者自行複製儲存庫於本機編譯打包的 ZIP 不包含官方流水線私鑰簽章，刷入後 WebUI 會如實顯示「本機自編譯建置（非官方建置簽章）」標示，但**所有核心特色、探針與設定能力均與官方 Release 完全一致，無任何功能刪減**。關於防竄改驗證的設計原因與官方建置 SLSA 溯源驗證方法，詳見 **[安全校驗原因與無惡意程式碼驗證](./SECURITY.md)**。

---

## 3. 日常靜態檢查指令

若僅修改了 Rust 狀態機、事件剖析或前端邏輯，可於主機端直接執行快速檢查：

```bash
# Rust 程式碼格式與 Clippy 嚴格靜態檢查
cargo fmt --all -- --check
cargo clippy --workspace --all-targets -- -D warnings

# 執行 bootvine-screen 與 bootvine-android 全量單元測試
cargo test --workspace

# WebUI 前端相依套件安裝、型別檢查與契約測試
npm --prefix webui ci
npm --prefix webui run typecheck
npm --prefix webui test
```
