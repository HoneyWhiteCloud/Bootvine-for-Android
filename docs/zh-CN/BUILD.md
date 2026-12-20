# 源码编译与打包指南

**语言 / Language**: **简体中文** | [繁體中文 (臺灣)](../zh-TW/BUILD.md) | [English](../en/BUILD.md) · [返回首页](../../README.md)

---

## 1. 环境准备

- **Rust 工具链**：按仓库根目录 [`rust-toolchain.toml`](../../rust-toolchain.toml) 自动匹配对应 `nightly` 工具链，并添加 `clippy`、`rustfmt` 与四大 Android 交叉编译目标：
  ```bash
  rustup target add \
    aarch64-linux-android \
    armv7-linux-androideabi \
    x86_64-linux-android \
    i686-linux-android
  rustup component add clippy rustfmt
  ```
- **JDK**：JDK 11 或更高版本（编译脚本使用 `javac --release 11` 以兼容设备端 ART 字节码版本）。
- **Node.js**：Node.js 22 或更高版本（随附 `npm`，用于安装 `webui/` 依赖、执行 TypeScript 类型检查、运行前端契约测试以及生产构建）。
- **Android SDK & NDK**：
  - `platforms/android-36/android.jar`（或 API `>= 29` 平台 SDK）
  - `build-tools/36.0.0/d8`（`--min-api 29`）
  - `ndk/28.2.13676358`（最低链接目标 API 级别为 `29`，64 位架构默认启用 `16KB` 段对齐）
- **等宽图标字体（Nerd Font）**：
  - Linux / CI 下运行 `./scripts/prepare-ci-assets.sh` 会自动拉取并缓存开源 [JetBrainsMono Nerd Font](https://github.com/ryanoasis/nerd-fonts/releases)（`OFL-1.1` 协议）至 `packaging/ksu-module/fonts/bootvine-mono.ttf`；
  - 若离线构建，也可手动将 `JetBrainsMonoNerdFontMono-Regular.ttf` 重命名放置于上述路径。

---

## 2. 一键检查、测试与打包

- **Windows（PowerShell + WSL2 协同构建）**：
  ```powershell
  powershell -ExecutionPolicy Bypass -File .\scripts\build-android-module.ps1
  ```
- **Linux / CI 环境**：
  ```bash
  bash ./scripts/prepare-ci-assets.sh
  bash ./scripts/build-android-module.sh
  ```

构建流水线会依次执行：
1. `SurfaceHost.java` 编译与 `d8` DEX 打包（生成 `bootvine-surface.jar`）；
2. `cargo clippy --workspace --all-targets -- -D warnings` 零警告严格静态门禁；
3. `cargo test --workspace` 全量单元测试；
4. 四大主流 ABI（`arm64-v8a`、`armeabi-v7a`、`x86_64`、`x86`）Release LTO 交叉编译与符号剥离；
5. 打包 WebUI、通过 `generate-build-info.py` 生成构建清单（可选 RSA-2048 签名），并在 `dist/` 目录输出各架构独立包、`universal.zip` 四合一通用刷入包及对应的 `*.zip.sha256` 校验文件（CI 同时汇总 `dist/SHA256SUMS`；在 GitHub Actions 环境或传入 `STRIP_WEBUI_DEMO=1` 时，`webui/` 会以 `__ENABLE_BROWSER_DEMO__ = false` 构建，由 Rollup 在编译期摇树剔除浏览器演示数据并直接写入暂存目录，工作树保持干净）。

> [!TIP]
> **本地自编译与官方正式版功能 100% 一致**：用户自行克隆仓库在本地编译打包的 ZIP 不包含官方流水线私钥签名，刷入后 WebUI 会如实显示「本地自编译构建（非官方构建签名）」标识，但**所有核心特性、探针与配置能力均与官方 Release 完全一致，无任何功能删减**。关于防篡改校验的设计原因与官方构建 SLSA 溯源验证方法，详见 **[安全校验原因与无恶意代码验证](./SECURITY.md)**。

---

## 3. 日常静态检查命令

若仅修改了 Rust 状态机、事件解析或前端逻辑，可在宿主机直接运行快速门禁：

```bash
# Rust 代码格式与 Clippy 严格静态门禁
cargo fmt --all -- --check
cargo clippy --workspace --all-targets -- -D warnings

# 运行 bootvine-screen 与 bootvine-android 全量单元测试
cargo test --workspace

# WebUI 前端依赖安装、类型检查与契约测试
npm --prefix webui ci
npm --prefix webui run typecheck
npm --prefix webui test
```
