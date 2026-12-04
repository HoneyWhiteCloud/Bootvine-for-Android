# Bootvine for Android

[![CI](https://github.com/HoneyWhiteCloud/Bootvine-for-Android/actions/workflows/ci.yml/badge.svg)](https://github.com/HoneyWhiteCloud/Bootvine-for-Android/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/HoneyWhiteCloud/Bootvine-for-Android?include_prereleases&label=Release)](https://github.com/HoneyWhiteCloud/Bootvine-for-Android/releases)
[![License: GPL-3.0-or-later](https://img.shields.io/badge/License-GPL--3.0--or--later-blue.svg)](./LICENSE)

**Language / 语言**: [简体中文](./README.md) | [繁體中文 (臺灣)](./README_TW.md) | **English**

> Adapted and rewritten for **Android 10–17 (GKI 2.0 / KernelSU / BakaSU / SukiSU / APatch / Magisk)** from **[bootvine](https://codeberg.org/wvhulle/bootvine#bootvine)** (`https://codeberg.org/wvhulle/bootvine#bootvine`), a structured boot dependency-tree visualizer originally built for Linux (`systemd` / `OpenRC`).

Unlike traditional Android boot log overlays (such as `LiveBoot`) that dump raw scrolling `logcat` / `dmesg` lines onto the screen, **Bootvine for Android** pairs upstream `bootvine-screen`'s pure state machine with multi-vendor Android boot probes, a top-most pure-black (`#000000` OLED black or customizable translucent) `SurfaceFlinger` canvas host, and a built-in **Material Design 3 (Monet Dynamic Color) WebUI**, rendering **two-stage boot milestones, a live dynamically folding directed waiting tree (`Waiting Tree`), a startup failure diagnostic panel (`Failure Panel`), and a slowest-service bar chart (`Timeline`)**.

**Documentation**: [English Overview](./docs/STORE.md) · [Docs Index](./docs/README.md) · [Architecture](./docs/ARCHITECTURE.md) · [Compatibility & Kernel Config](./docs/COMPATIBILITY.md) · [Usage, WebUI & Rescue](./docs/USAGE.md) · [Build Guide](./docs/BUILD.md) · [Debugging](./docs/DEBUGGING.md) · [Governance](./docs/GOVERNANCE.md) · [Changelog](./CHANGELOG.md)

---

## Showcase

| Cold-Boot 2-Stage Dependency Tree | MD3 Monet WebUI · Compatibility | MD3 Monet WebUI · Palettes & Layout |
| :---: | :---: | :---: |
| <img src="./docs/assets/boot-canvas.png" width="268" alt="Bootvine cold-boot dependency tree canvas" /><br/><sub>Pure-black OLED overlay · Folding Waiting Tree · Slowest-runs Timeline</sub> | <img src="./docs/assets/webui-compat.png" width="268" alt="MD3 Monet WebUI compatibility dashboard" /><br/><sub>Dark Monet · 3-tier edition evaluation · 13 system &amp; kernel probes</sub> | <img src="./docs/assets/webui-themes.png" width="268" alt="MD3 Monet WebUI theme and layout configurator" /><br/><sub>Light Monet · Dynamic wallpaper seed + 7 presets · Safe-area insets</sub> |

<p align="center">
  <img src="./docs/assets/webui-workbench.png" width="844" alt="Bootvine foldable and tablet wide two-pane workbench" />
  <br />
  <sub>Foldable / Tablet Two-Pane Workbench · Floating Capsule Navigation Rail · Full Multi-Column Tree &amp; Proportional Gantt</sub>
</p>
