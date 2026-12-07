# 源码编译与打包指南

[返回文档导航](./README.md) · [返回仓库首页](../README.md)

---

## 1. 环境准备

- **Rust 工具链**：按仓库根目录 [`rust-toolchain.toml`](../rust-toolchain.toml) 自动匹配对应 `nightly` 工具链，并添加 `clippy`、`rustfmt` 与四大 Android 交叉编译目标：
  ```bash
  rustup target add \
    aarch64-linux-android \
    armv7-linux-androideabi \
    x86_64-linux-android \
    i686-linux-android
  rustup component add clippy rustfmt
  ```
- **JDK**：JDK 11 或更高版本（编译脚本使用 `javac --release 11` 以兼容设备端 ART 字节码版本）。
- **Android SDK & NDK**：
  - `platforms/android-36/android.jar`（或 API `≥ 29` 平台 SDK）
  - `build-tools/36.0.0/d8`（`--min-api 29`）
  - `ndk/28.2.13676358`（最低链接目标 API 级别为 `29`，64 位架构默认启用 `16KB` 段对齐）
- **等宽图标字体（Nerd Font）**：
  - Linux / CI 下运行 `./scripts/prepare-ci-assets.sh` 会自动拉取并缓存开源 [JetBrainsMono Nerd Font](https://github.com/ryanoasis/nerd-fonts/releases)（OFL-1.1 协议）至 `packaging/ksu-module/fonts/bootvine-mono.ttf`；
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
5. 在 `dist/` 目录输出各架构独立包、`universal.zip` 四合一通用刷入包及 `SHA256SUMS` 校验清单（在 GitHub Actions 环境或传入 `STRIP_WEBUI_DEMO=1` 时，`scripts/strip-webui-demo.py` 会自动剔除暂存副本中的浏览器 Live Server 演示数据并精简空白注释，本地日常开发与构建不受影响）。

> [!TIP]
> **本地自编译与官方正式版功能 100% 一致**：用户自行克隆仓库在本地编译打包的 ZIP 不包含官方流水线私钥签名，刷入后 WebUI 会如实显示「本地自编译构建（非官方构建签名）」标识，但**所有核心特性、探针与配置能力均与官方 Release 完全一致，无任何功能删减**。关于安装包防篡改校验的设计原因与官方构建 SLSA 溯源验证方法，详见 **[文档导航 · 安全校验与无恶意代码验证指南](./README.md#安全校验原因与官方无恶意代码验证指南security--provenance-verification)**。

---

## 3. 日常静态检查命令

若仅修改了 Rust 状态机、事件解析或脚本逻辑，可在宿主机直接运行快速门禁：

```bash
# Rust 代码格式与 Clippy 严格静态门禁
cargo fmt --all -- --check
cargo clippy --workspace --all-targets -- -D warnings

# 运行 bootvine-screen 与 bootvine-android 全量单元测试
cargo test --workspace
```

关于分支命名、不可变 Release 发版以及同步上游 `wvhulle/bootvine` 的完整流程，请参阅 **[项目治理、分支保护与上游同步指南](./GOVERNANCE.md)**。

---

## 4. 鸣谢与开源协议

- **上游原作**：本项目改写与移植自 **[wvhulle/bootvine](https://codeberg.org/wvhulle/bootvine#bootvine)**（`https://codeberg.org/wvhulle/bootvine#bootvine`），复用了其 `bootvine-screen` 终端视图渲染状态机设计，衷心致谢原作者 **wvhulle**。
- **Android 端移植与维护**：**[HoneyWhiteCloud](https://github.com/HoneyWhiteCloud)**（多厂商启动探针、`SurfaceHost` 原生画布宿主、启动报告溯源与 MD3 WebUI）。
- **社区代码贡献**：感谢 **[GlassFoxowo (`@foxderin`)](https://github.com/foxderin)**（[#1](https://github.com/HoneyWhiteCloud/Bootvine-for-Android/pull/1)、[#2](https://github.com/HoneyWhiteCloud/Bootvine-for-Android/pull/2)）、**[xrh0905](https://github.com/xrh0905)**（[#4](https://github.com/HoneyWhiteCloud/Bootvine-for-Android/pull/4)）以及所有提交 Issue 与真机测试反馈的社区用户。
- **工程协作致谢**：特别致谢 **Gemini 4 Carbon**（Google DeepMind Antigravity）在架构移植、跨版本底层调试与工程实现中的深度协作支持。
- **开源字体与生态**：内置终端图标等宽字体源自 **[JetBrainsMono Nerd Font](https://github.com/ryanoasis/nerd-fonts)**（`OFL-1.1`）；同时感谢 **KernelSU**、**APatch** 与 **Magisk** 开源生态。
- **开源协议**：本项目遵循与上游一致的 **[GPL-3.0-or-later](../LICENSE)** 开源许可证发布。
