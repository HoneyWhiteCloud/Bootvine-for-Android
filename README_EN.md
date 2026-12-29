<p align="center">
  <img src="./docs/assets/bootvine-poster.svg" width="844" alt="Bootvine for Android — Structured Boot Dependency Tree Visualizer" />
</p>

# Bootvine for Android

[![CI](https://github.com/HoneyWhiteCloud/Bootvine-for-Android/actions/workflows/ci.yml/badge.svg)](https://github.com/HoneyWhiteCloud/Bootvine-for-Android/actions/workflows/ci.yml)
[![v0.3.3 Endorphin (Stable)](https://img.shields.io/badge/Stable-v0.3.3-2e7d5b)](https://github.com/HoneyWhiteCloud/Bootvine-for-Android/releases/tag/v0.3.3)
[![License: GPL-3.0-or-later](https://img.shields.io/badge/License-GPL--3.0--or--later-blue.svg)](./LICENSE)

**Language / 语言**: [简体中文](./README.md) | [繁體中文 (臺灣)](./README_TW.md) | **English**

> Bootvine brings the Linux [bootvine](https://codeberg.org/wvhulle/bootvine) boot dependency tree to **Android 10–18 (GKI 2.0 / KernelSU / BakaSU / SukiSU / APatch / Magisk)**. The five-tab WebUI offers **Material 3 and Miuix** styles independently of the boot canvas theme.
>
> The renderer tracks upstream **[bootvine-screen v0.5.0](https://codeberg.org/wvhulle/bootvine/src/tag/v0.5.0/bootvine-screen)** and selectively backports the wide-screen timeline color legend from **v0.6.0**. The Android layer handles vendor-specific events, three levels of dependency tree detail and the native `SurfaceFlinger` canvas.

Unlike traditional Android boot log overlays (such as `LiveBoot`) that dump raw scrolling `logcat` / `dmesg` lines onto the screen, **Bootvine for Android** pairs upstream `bootvine-screen`'s pure state machine—supporting both **`kmscon` (Powerline ribbon · rounded tree · line bars)** and **`console` (plain VT header · `[√]` brackets · `■` bead bars)** styles—with multi-vendor Android boot probes, a top-most pure-black (`#000000` OLED black or customizable translucent) `SurfaceFlinger` canvas host, and a built-in **WebUI with Monet dynamic color**, rendering **two-stage boot milestones, a live dynamically folding directed waiting tree (`Waiting Tree`), a startup failure diagnostic panel (`Failure Panel`), and a slowest-service bar chart (`Timeline`)**, alongside a live **Boot Report & Node Provenance Inspector**, **Proportional Hardware Canvas TUI Simulator**, and **Log Exporter**.

**Documentation**: [Usage, WebUI & Rescue](./docs/en/USAGE.md) · [Compatibility & Kernel](./docs/en/COMPATIBILITY.md) · [Security & Provenance](./docs/en/SECURITY.md) · [Architecture](./docs/en/ARCHITECTURE.md) · [Build Guide](./docs/en/BUILD.md) · [Versioning & Channels](./docs/en/RELEASES.md) · [Changelog](./CHANGELOG.md)

---

## Showcase

These screenshots use the built-in **v0.3.3** demo data. Select an image to enlarge it. Switching between Material 3 and Miuix leaves the boot canvas theme unchanged.

Drag the indicator along the bottom bar and release to switch tabs. On wide screens, drag up or down along the side rail. Tap the active tab again to scroll to the top.

<table>
  <tr>
    <th width="33%">Boot tree</th>
    <th width="33%">Material 3</th>
    <th width="33%">Miuix</th>
  </tr>
  <tr>
    <td align="center"><a href="./docs/assets/boot-canvas.png"><img src="./docs/assets/boot-canvas.png" width="260" alt="Dependency tree, failure panel and timeline 10.9 seconds into boot" /></a></td>
    <td align="center"><a href="./docs/assets/en/webui-compat.png"><img src="./docs/assets/en/webui-compat.png" width="260" alt="Dark compatibility screen showing the active edition and system checks" /></a></td>
    <td align="center"><a href="./docs/assets/en/webui-appearance.png"><img src="./docs/assets/en/webui-appearance.png" width="260" alt="Light appearance panel with Miuix selected, language settings and color options" /></a></td>
  </tr>
</table>

### Trace a slow task back to the boot canvas

In the boot report, select **APK & APEX Package Scan** under **Reliable Slowest Tasks**. The scan ran from 10.14 to 11.59 seconds. Select **Locate on canvas timeline** to see the dependency tree at 10.9 seconds.

<table>
  <tr>
    <th width="33%">Reliable Slowest Tasks</th>
    <th width="33%">Node details</th>
    <th width="33%">Snapshot</th>
  </tr>
  <tr>
    <td align="center"><a href="./docs/assets/en/webui-slow-tasks.png"><img src="./docs/assets/en/webui-slow-tasks.png" width="260" alt="The slow task list shows 1.45 seconds for the APK and APEX scan" /></a></td>
    <td align="center"><a href="./docs/assets/en/webui-node.png"><img src="./docs/assets/en/webui-node.png" width="260" alt="Scan details showing the parent node, start and end times, and OPlus Phoenix timing evidence" /></a></td>
    <td align="center"><a href="./docs/assets/en/webui-themes.png"><img src="./docs/assets/en/webui-themes.png" width="260" alt="Canvas preview showing the last boot snapshot at 10.9 seconds" /></a></td>
  </tr>
</table>

### Tablets and foldables

<p align="center">
  <a href="./docs/assets/en/webui-report.png"><img src="./docs/assets/en/webui-report.png" width="844" alt="Landscape boot report with stage durations, first failure, slow tasks and node filters" /></a>
  <br />
  <sub>Boot report · Compare stage durations and milestones, inspect the first failure, and filter nodes by stage.</sub>
</p>

<p align="center">
  <a href="./docs/assets/en/webui-workbench.png"><img src="./docs/assets/en/webui-workbench.png" width="844" alt="Miuix workbench with a landscape preview and timeline color legend on the left and layout and font size controls on the right" /></a>
  <br />
  <sub>Canvas workbench · Adjust the layout on the right and preview it on the left. When space permits, a color legend appears at the top right of the timeline. Use the bottom bar to undo or save changes.</sub>
</p>

---

## Acknowledgements & License

- **Upstream Project**: Adapted and rewritten from **[wvhulle/bootvine](https://codeberg.org/wvhulle/bootvine#bootvine)** — sincere thanks to **wvhulle**.
- **Community Contributors**: Thanks to **[GlassFoxowo (`@foxderin`)](https://github.com/foxderin)**, **[xrh0905](https://github.com/xrh0905)**, and everyone reporting issues and testing on real devices.
- Thanks to [Kalpa0448](https://github.com/Kalpa0448) for testing landscape, portrait and automatic orientation during cold boots on the Xiaomi Pad 8 and sharing the diagnostic logs.
- **Font & Ecosystem**: Bundled icon font powered by **[JetBrainsMono Nerd Font](https://github.com/ryanoasis/nerd-fonts)** (`OFL-1.1`); thanks to the **KernelSU**, **APatch**, and **Magisk** open-source communities.
- **License**: Released under **[GPL-3.0-or-later](./LICENSE)**, matching upstream.
