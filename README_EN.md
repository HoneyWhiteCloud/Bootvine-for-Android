<p align="center">
  <img src="./docs/assets/bootvine-poster.svg" width="844" alt="Bootvine for Android — Structured Boot Dependency Tree Visualizer" />
</p>

# Bootvine for Android

[![CI](https://github.com/HoneyWhiteCloud/Bootvine-for-Android/actions/workflows/ci.yml/badge.svg)](https://github.com/HoneyWhiteCloud/Bootvine-for-Android/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/HoneyWhiteCloud/Bootvine-for-Android?include_prereleases&label=Release)](https://github.com/HoneyWhiteCloud/Bootvine-for-Android/releases)
[![License: GPL-3.0-or-later](https://img.shields.io/badge/License-GPL--3.0--or--later-blue.svg)](./LICENSE)

**Language / 语言**: [简体中文](./README.md) | [繁體中文 (臺灣)](./README_TW.md) | **English**

> Adapted and rewritten for **Android 10–18 (GKI 2.0 / KernelSU / BakaSU / SukiSU / APatch / Magisk)** from **[bootvine](https://codeberg.org/wvhulle/bootvine#bootvine)** (`https://codeberg.org/wvhulle/bootvine#bootvine`, with `bootvine-screen` synced to **[`v0.5.0`](https://codeberg.org/wvhulle/bootvine/src/tag/v0.5.0/bootvine-screen)**), featuring multi-vendor event synthesis, 3-tier graceful degradation, a native `SurfaceFlinger` canvas host, and a **5-tab Material Design 3 (Monet Dynamic Color) WebUI**.

Unlike traditional Android boot log overlays (such as `LiveBoot`) that dump raw scrolling `logcat` / `dmesg` lines onto the screen, **Bootvine for Android** pairs upstream `bootvine-screen`'s pure state machine—supporting both **`kmscon` (Powerline ribbon · rounded tree · line bars)** and **`console` (plain VT header · `[√]` brackets · `■` bead bars)** styles—with multi-vendor Android boot probes, a top-most pure-black (`#000000` OLED black or customizable translucent) `SurfaceFlinger` canvas host, and a built-in **Material Design 3 (Monet Dynamic Color) WebUI**, rendering **two-stage boot milestones, a live dynamically folding directed waiting tree (`Waiting Tree`), a startup failure diagnostic panel (`Failure Panel`), and a slowest-service bar chart (`Timeline`)**, alongside a live **Boot Report & Node Provenance Inspector**, **Proportional Hardware Canvas TUI Simulator**, and **MD3 Save-Path Log Exporter**.

**Documentation**: [Usage, WebUI & Rescue](./docs/en/USAGE.md) · [Compatibility & Kernel](./docs/en/COMPATIBILITY.md) · [Security & Provenance](./docs/en/SECURITY.md) · [Architecture](./docs/en/ARCHITECTURE.md) · [Build Guide](./docs/en/BUILD.md) · [Versioning & Channels](./docs/en/RELEASES.md) · [Changelog](./CHANGELOG.md)

---

## Showcase

| Cold-Boot 2-Stage Dependency Tree | MD3 Monet WebUI · Compatibility | MD3 Monet WebUI · Palettes & Layout |
| :---: | :---: | :---: |
| <img src="./docs/assets/boot-canvas.png" width="268" alt="Bootvine cold-boot dependency tree canvas" /><br/><sub>Pure-black OLED overlay · Folding Waiting Tree · Slowest-runs Timeline</sub> | <img src="./docs/assets/webui-compat.png" width="268" alt="MD3 Monet WebUI compatibility dashboard" /><br/><sub>Dark Monet · 3-tier edition evaluation · 13 system &amp; kernel probes</sub> | <img src="./docs/assets/webui-themes.png" width="268" alt="MD3 Monet WebUI theme and layout configurator" /><br/><sub>Proportional Canvas TUI Simulator · Boot Snapshot Playback · Monet + 7 presets</sub> |

<p align="center">
  <img src="./docs/assets/webui-report.png" width="844" alt="Bootvine boot report and node provenance inspector" />
  <br />
  <sub>Live Boot Report &amp; Node Provenance Inspector · Baseline Pinning &amp; Milestones · Trusted Slow Tasks &amp; Sorting</sub>
</p>

<p align="center">
  <img src="./docs/assets/webui-workbench.png" width="844" alt="Bootvine tablet and foldable wide two-pane workbench" />
  <br />
  <sub>Tablet / Foldable Two-Pane Workbench · Landscape Multi-Column Nerd Font Simulator · `kmscon` / `console` Menu &amp; Undo Dock</sub>
</p>

---

## Acknowledgements & License

- **Upstream Project**: Adapted and rewritten from **[wvhulle/bootvine](https://codeberg.org/wvhulle/bootvine#bootvine)** — sincere thanks to **wvhulle**.
- **Community Contributors**: Thanks to **[GlassFoxowo (`@foxderin`)](https://github.com/foxderin)**, **[xrh0905](https://github.com/xrh0905)**, and everyone reporting issues and testing on real devices.
- Thanks to [Kalpa0448](https://github.com/Kalpa0448) for testing landscape, portrait and automatic orientation during cold boots on the Xiaomi Pad 8 and sharing the diagnostic logs.
- **Font & Ecosystem**: Bundled icon font powered by **[JetBrainsMono Nerd Font](https://github.com/ryanoasis/nerd-fonts)** (`OFL-1.1`); thanks to the **KernelSU**, **APatch**, and **Magisk** open-source communities.
- **License**: Released under **[GPL-3.0-or-later](./LICENSE)**, matching upstream.
