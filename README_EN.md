# Bootvine for Android

[![CI](https://github.com/HoneyWhiteCloud/Bootvine-for-Android/actions/workflows/ci.yml/badge.svg)](https://github.com/HoneyWhiteCloud/Bootvine-for-Android/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/HoneyWhiteCloud/Bootvine-for-Android?include_prereleases&label=Release)](https://github.com/HoneyWhiteCloud/Bootvine-for-Android/releases)
[![License: GPL-3.0-or-later](https://img.shields.io/badge/License-GPL--3.0--or--later-blue.svg)](./LICENSE)

**Language / 语言**: [简体中文](./README.md) | [繁體中文 (臺灣)](./README_TW.md) | **English**

> Adapted and rewritten for **Android 10–17 (GKI 2.0 / KernelSU / BakaSU / SukiSU / APatch / Magisk)** from **[bootvine](https://codeberg.org/wvhulle/bootvine#bootvine)** (`https://codeberg.org/wvhulle/bootvine#bootvine`, with `bootvine-screen` synced to **`v0.2.0`**), featuring multi-vendor event synthesis, 3-tier graceful degradation, a native `SurfaceFlinger` canvas host, and a **5-tab Material Design 3 (Monet Dynamic Color) WebUI**.

Unlike traditional Android boot log overlays (such as `LiveBoot`) that dump raw scrolling `logcat` / `dmesg` lines onto the screen, **Bootvine for Android** pairs upstream `bootvine-screen`'s pure state machine—supporting both **`kmscon` (Powerline ribbon · rounded tree · line bars)** and **`console` (plain VT header · `[√]` brackets · `■` bead bars)** styles—with multi-vendor Android boot probes, a top-most pure-black (`#000000` OLED black or customizable translucent) `SurfaceFlinger` canvas host, and a built-in **Material Design 3 (Monet Dynamic Color) WebUI**, rendering **two-stage boot milestones, a live dynamically folding directed waiting tree (`Waiting Tree`), a startup failure diagnostic panel (`Failure Panel`), and a slowest-service bar chart (`Timeline`)**, alongside a live **Boot Report & Node Provenance Inspector**, **Proportional Hardware Canvas TUI Simulator**, and **MD3 Save-Path Log Exporter**.

**Documentation**: [English Overview](./docs/STORE.md) · [Docs Index](./docs/README.md) · [Architecture](./docs/ARCHITECTURE.md) · [Compatibility & Kernel Config](./docs/COMPATIBILITY.md) · [Usage, WebUI & Rescue](./docs/USAGE.md) · [Build Guide](./docs/BUILD.md) · [Debugging](./docs/DEBUGGING.md) · [Governance](./docs/GOVERNANCE.md) · [Changelog](./CHANGELOG.md)

---

## Showcase

| Cold-Boot 2-Stage Dependency Tree | MD3 Monet WebUI · Compatibility | MD3 Monet WebUI · Palettes & Layout |
| :---: | :---: | :---: |
| <img src="./docs/assets/boot-canvas.png" width="268" alt="Bootvine cold-boot dependency tree canvas" /><br/><sub>Pure-black OLED overlay · Folding Waiting Tree · Slowest-runs Timeline</sub> | <img src="./docs/assets/webui-compat.png" width="268" alt="MD3 Monet WebUI compatibility dashboard" /><br/><sub>Dark Monet · 3-tier edition evaluation · 13 system &amp; kernel probes</sub> | <img src="./docs/assets/webui-themes.png" width="268" alt="MD3 Monet WebUI theme and layout configurator" /><br/><sub>Proportional Canvas TUI Simulator · `kmscon`/`console` styles · Monet + 7 presets</sub> |

<p align="center">
  <img src="./docs/assets/webui-report.png" width="844" alt="Bootvine boot report and node provenance inspector" />
  <br />
  <sub>Live Boot Report &amp; Node Provenance Inspector · Stage 1/2 Ratio &amp; Milestones · Trusted Slow Tasks &amp; Origin Filtering</sub>
</p>

<p align="center">
  <img src="./docs/assets/webui-workbench.png" width="844" alt="Bootvine tablet and foldable wide two-pane workbench" />
  <br />
  <sub>Tablet / Foldable Two-Pane Workbench · Landscape Multi-Column Proportional Simulator · `kmscon` / `console` MD3 Style Menu</sub>
</p>

---

## Acknowledgements & License

- **Upstream Project**: Adapted and rewritten from **[wvhulle/bootvine](https://codeberg.org/wvhulle/bootvine#bootvine)** (`https://codeberg.org/wvhulle/bootvine#bootvine`), reusing its `bootvine-screen` terminal state machine and view architecture. Sincere thanks to the original author **wvhulle**!
- **Android Port & Maintainer**: **[HoneyWhiteCloud](https://github.com/HoneyWhiteCloud)** (multi-vendor boot probes, `SurfaceHost` overlay host, Boot Report & Node Provenance Inspector, and MD3 WebUI).
- **Community Contributors**: Thanks to **[GlassFoxowo (`@foxderin`)](https://github.com/foxderin)** ([#1](https://github.com/HoneyWhiteCloud/Bootvine-for-Android/pull/1) CJK double-width cell spanning & centering, [#2](https://github.com/HoneyWhiteCloud/Bootvine-for-Android/pull/2) async multiline `ksu.exec` WebUI bridge fix), **[xrh0905](https://github.com/xrh0905)** ([#4](https://github.com/HoneyWhiteCloud/Bootvine-for-Android/pull/4) Android 17 two-step `BLASTBufferQueue` compatibility), and everyone reporting issues and testing on real devices.
- **Engineering Collaboration**: Special thanks to **Gemini 4 Carbon** (Google DeepMind Antigravity) for deep collaboration across architecture porting, cross-version low-level debugging, and engineering implementation.
- **Open-Source Font & Ecosystem**: Bundled terminal icon font powered by **[JetBrainsMono Nerd Font](https://github.com/ryanoasis/nerd-fonts)** (`OFL-1.1`); special thanks as well to the **KernelSU**, **APatch**, and **Magisk** open-source communities.
- **License**: Released under **[GPL-3.0-or-later](./LICENSE)**, matching upstream.
