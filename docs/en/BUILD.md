# Source Build & Packaging Guide

**Language / 语言**: [简体中文](../zh-CN/BUILD.md) | [繁體中文 (臺灣)](../zh-TW/BUILD.md) | **English** · [Back to Home](../../README_EN.md)

---

## 1. Prerequisites

- **Rust Toolchain**: Automatically pinned via [`rust-toolchain.toml`](../../rust-toolchain.toml) (`nightly`), with `clippy`, `rustfmt`, and the four Android cross-compilation targets installed:
  ```bash
  rustup target add \
    aarch64-linux-android \
    armv7-linux-androideabi \
    x86_64-linux-android \
    i686-linux-android
  rustup component add clippy rustfmt
  ```
- **JDK**: JDK 11 or newer (the build script compiles with `javac --release 11` for on-device ART bytecode compatibility).
- **Node.js**: Node.js 22 or newer (with `npm`, required for installing `webui/` dependencies, TypeScript typechecking, contract tests, and Vite production builds).
- **Android SDK & NDK**:
  - `platforms/android-36/android.jar` (or any Android SDK platform `>= 29`)
  - `build-tools/36.0.0/d8` (`--min-api 29`)
  - `ndk/28.2.13676358` (minimum linked target API `29`, with `16KB` ELF segment alignment enabled by default on 64-bit targets)
- **Monospace Icon Font (Nerd Font)**:
  - On Linux / CI, running `./scripts/prepare-ci-assets.sh` automatically fetches and caches [JetBrainsMono Nerd Font](https://github.com/ryanoasis/nerd-fonts/releases) (`OFL-1.1`) to `packaging/ksu-module/fonts/bootvine-mono.ttf`.
  - For offline builds, manually copy `JetBrainsMonoNerdFontMono-Regular.ttf` to `packaging/ksu-module/fonts/bootvine-mono.ttf`.

---

## 2. One-Command Lint, Test & Package

- **Windows (PowerShell + WSL2 Hybrid Build)**:
  ```powershell
  powershell -ExecutionPolicy Bypass -File .\scripts\build-android-module.ps1
  ```
- **Linux / CI Environment**:
  ```bash
  bash ./scripts/prepare-ci-assets.sh
  bash ./scripts/build-android-module.sh
  ```

The build pipeline runs the following stages in order:
1. Compiles `SurfaceHost.java` and packages DEX via `d8` into `bootvine-surface.jar`;
2. Enforces zero-warning workspace lints (`cargo clippy --workspace --all-targets -- -D warnings`);
3. Runs the full unit test suite (`cargo test --workspace`);
4. Cross-compiles stripped Release LTO binaries across all four ABIs (`arm64-v8a`, `armeabi-v7a`, `x86_64`, `x86`);
5. Bundles the WebUI, generates the build manifest (`webroot/js/build-info.js`, optionally RSA-2048 signed) via `generate-build-info.py`, and writes per-ABI packages, the 4-in-1 `universal.zip` archive, and per-archive `*.zip.sha256` checksum files under `dist/` (CI also aggregates `dist/SHA256SUMS`; in GitHub Actions or when `STRIP_WEBUI_DEMO=1` is set, `webui/` compiles with `__ENABLE_BROWSER_DEMO__ = false` so Rollup tree-shakes all browser demo payloads out of the staged `webroot/` without touching your working tree).

> [!TIP]
> **100% Feature Parity for Local Self-Compiled Builds**: Locally built ZIPs omit the official CI private-key signature and therefore display `"Local self-compiled build (unofficial build signature)"` in the WebUI header, while providing **100% identical features, probes, themes, and configuration capabilities as official releases**. For the security rationale behind anti-tamper verification and SLSA provenance instructions, see **[Security & Provenance Verification](./SECURITY.md)**.

---

## 3. Routine Host Static Checks

When iterating on Rust state-machine, event-parsing, or frontend logic, run fast host checks directly:

```bash
# Rust formatting & strict zero-warning Clippy gate
cargo fmt --all -- --check
cargo clippy --workspace --all-targets -- -D warnings

# Run all unit tests across bootvine-screen and bootvine-android
cargo test --workspace

# WebUI dependency install, TypeScript check & contract tests
npm --prefix webui ci
npm --prefix webui run typecheck
npm --prefix webui test
```
