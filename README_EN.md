# Bootvine for Android

[![CI](https://github.com/HoneyWhiteCloud/Bootvine-for-Android/actions/workflows/ci.yml/badge.svg)](https://github.com/HoneyWhiteCloud/Bootvine-for-Android/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/HoneyWhiteCloud/Bootvine-for-Android?include_prereleases&label=Release)](https://github.com/HoneyWhiteCloud/Bootvine-for-Android/releases)
[![License: GPL-3.0-or-later](https://img.shields.io/badge/License-GPL--3.0--or--later-blue.svg)](./LICENSE)

**Language / 语言**: [简体中文](./README.md) | [繁體中文 (臺灣)](./README_TW.md) | **English**

> Adapted and rewritten for **Android 10–17 (GKI 2.0 / KernelSU / BakaSU / SukiSU / APatch / Magisk)** from **[bootvine](https://codeberg.org/wvhulle/bootvine#bootvine)** (`https://codeberg.org/wvhulle/bootvine#bootvine`), a structured boot dependency-tree visualizer originally built for Linux (`systemd` / `OpenRC`).

Unlike traditional Android boot log overlays (such as `LiveBoot`) that dump raw scrolling `logcat` / `dmesg` lines onto the screen, **Bootvine for Android** pairs upstream `bootvine-screen`'s pure state machine with multi-vendor Android boot probes, a top-most pure-black (`#000000` OLED black or customizable translucent) `SurfaceFlinger` canvas host, and a built-in **Material Design 3 (Monet Dynamic Color) WebUI**, rendering **two-stage boot milestones, a live dynamically folding directed waiting tree (`Waiting Tree`), a startup failure diagnostic panel (`Failure Panel`), and a slowest-service bar chart (`Timeline`)**.

---

## Screenshots & Live Preview

<!-- Drop real-device screenshots or GIFs into docs/assets/ and uncomment the <img> tags below -->

| Cold-Boot 2-Stage Dependency Tree | MD3 Monet WebUI Compatibility Board | 7 Palettes & Live Terminal Preview |
| :---: | :---: | :---: |
| <!-- <img src="./docs/assets/boot-canvas.png" width="260" alt="Bootvine cold-boot dependency tree canvas" /> --><br/>*`docs/assets/boot-canvas.png`*<br/>Pure-black OLED overlay · Folding Waiting Tree · Slowest-runs Timeline | <!-- <img src="./docs/assets/webui-compat.png" width="260" alt="MD3 WebUI compatibility probe dashboard" /> --><br/>*`docs/assets/webui-compat.png`*<br/>13 system/kernel/vendor probe checks · One-tap diagnostic report | <!-- <img src="./docs/assets/webui-themes.png" width="260" alt="MD3 WebUI theme and layout configurator" /> --><br/>*`docs/assets/webui-themes.png`*<br/>Monet wallpaper color · Safe-area insets · Instant full-screen replay |

---

## Key Features

- **Structured Boot Visualization + Portrait Candybar & Foldable Adaptation**:
  - Preserves the top Powerline device/OS/kernel header, Stage 1 (`Native Init`) and Stage 2 (`Android Framework BootPhases`) summaries, directed dependency tree, failure diagnostics, and slowest-task timeline;
  - **Candybar / Portrait Screen Fit**: Automatically switches to a **compact 2-column tree layout** (`Service Tree + Elapsed Timer`, default `68` cols) and trims header pills on portrait phones so service labels are never crushed or clipped by 4-column desktop tables, while automatically unlocking full multi-column tables on unfolded foldables and tablets (`≥ 92` cols).
- **Material Design 3 (MD3) + Monet Dynamic Color WebUI & Full i18n**:
  - Open the module **WebUI** directly inside KernelSU / BakaSU / SukiSU / APatch / MMRL Manager to enjoy **live Material You (Monet) wallpaper color extraction** (via native manager CSS tokens or Android `theme_customization_overlay_packages` wallpaper seed), plus custom seed color picking and System / Light / Dark modes;
  - **Built-in i18n (`简体中文` / `繁體中文` / `English`)**: Automatically follows device locale with instant manual switching;
  - **Compatibility Check Dashboard**: Displays **Active Runtime Edition vs. Max Hardware Capability (`Full` / `Advanced` / `Basic`)**, 13 itemized System / Kernel / Device probe checks, detected native canvas resolution, and one-tap **Copy Feedback Report**;
  - **Visual Parameter Configurator**: Live mini terminal preview across **7 truecolor palettes**, grid column scaling, column layout policy, camera-cutout/curved-edge safe insets, backdrop opacity, smooth exit fade duration, FPS cap, replay speed, per-source toggles, panel limits, in-memory `/dev/bootvine.log` viewer, and one-tap full-screen preview.
- **Pre-Install Dependency Check, Locale Detection & Volume-Key Confirmation**:
  - Before extracting module files, `customize.sh` auto-detects the device's system display language (`zh-CN` / `zh-TW` / `en`), scans architecture, Android SDK, display canvas, kernel features, and vendor probes in a narrow-screen-safe single-column format, and reports whether the device will run **Full / Advanced / Basic Edition**;
  - Interactive confirmation: **[Volume +] Confirm & Install** (automatically preserving existing `config.toml` across upgrades), **[Volume -] Cancel & Exit**, with an automatic **30-second timeout abort**.
- **Multi-Vendor Stage Probes & 3-Tier Graceful Degradation**:
  - Built-in support for **OnePlus / OPPO / Realme `/proc/phoenix`**, **MediaTek / Xiaomi / Redmi / vivo / Honor `/proc/bootprof`**, **Qualcomm `/sys/kernel/boot_kpi/kpi_values`**, and **universal AOSP `events` buffer `boot_progress_*` milestones**;
  - Seamlessly adapts across **Full Edition** -> **Advanced Edition** -> **Basic Edition** (even on extreme benchmark kernels with `CONFIG_PRINTK` disabled and `logd` stripped, falling back to `ro.boottime.*` and system properties without crashing or hanging).
- **Dynamic Multi-Resolution Adaptation (Zero Sudden Zoom-In)**:
  - Multi-layer hardware resolution discovery (`SurfaceControl.getDynamicDisplayInfo` -> `DisplayToken` -> `dumpsys SurfaceFlinger` -> Kernel DRM `/sys/class/drm/*/modes` -> `cmd window size`), polling every 2 frames to resize `BLASTBufferQueue` seamlessly when QHD+ panels switch to FHD+ power-saving mode mid-boot, plus legacy `Surface` fallback for Android 10–12.
- **Zero Post-Boot Footprint & Stealth Mountless Packaging**:
  - Smooth cosine alpha hardware fade-out after `sys.boot_completed=1` followed by full process termination (**zero resident background processes**);
  - `skip_mount` (**zero partition mounts**), **zero SELinux policy mutations** (`Enforcing` preserved), **zero `/data` log writes** (RAM-only `/dev/bootvine.log`), and 100% safe Rust (`#![forbid(unsafe_code)]` + `clippy::pedantic`).

---

## Architecture & Repository Layout

```mermaid
flowchart LR
    subgraph Sources["Multi-Source Boot Feeds (Auto-Degrading)"]
        KMSG["/dev/kmsg & dmesg<br/>(init services / KernelSU)"]
        VENDOR["/proc/phoenix · /proc/bootprof<br/>boot_kpi · boot_progress_*"]
        PROP["getprop & ro.boottime.*<br/>(Daemon timestamps / Basic fallback)"]
        LOG["logcat -v monotonic<br/>(BootPhase / SystemServerTiming)"]
    end

    subgraph Daemon["bootvine-android (Safe Rust, ARM64 API 29+)"]
        PROBE["CompatProbe & i18n Engine<br/>(Full / Advanced / Basic)"]
        SYN["AndroidBootSynthesizer<br/>2-Stage Directed Waiting Tree"]
        VIEW["bootvine-screen::BootView<br/>Portrait 2-Col / Wide Multi-Col"]
        DIFF["BVF1 Binary Dirty-Cell Diff"]
    end

    subgraph Host["bootvine-surface.jar & MD3 WebUI"]
        BLAST["SurfaceHost (BLAST / Legacy)<br/>Dynamic Resolution + Cosine Fade"]
        WEBUI["MD3 + Monet WebUI (webroot/)<br/>zh-CN/zh-TW/en · Compat · Tuning"]
    end

    KMSG --> SYN
    VENDOR --> SYN
    PROP --> SYN
    LOG --> SYN
    SYN --> VIEW --> DIFF -- "stdin pipe" --> BLAST
    WEBUI <-- "probe-json / config.toml" --> PROBE
```

| Directory / File | Description |
| :--- | :--- |
| `bootvine-android/` | Core Android daemon & compatibility probe engine (100% safe Rust): multi-source log parser, multi-vendor synthesizer, 3-tier evaluator (`probe` / `probe-json`), extended TOML config loader, and `SurfaceHost` supervisor |
| `android-surface-host/` | Standalone `app_process` canvas host (`bootvine.SurfaceHost`): Android 10–17 top overlay creation, multi-layer native resolution tracking, backdrop opacity, and smooth alpha fade-out |
| `bootvine-screen/` | Upstream pure state machine and TUI rendering core from `bootvine` (extended with panel visibility and portrait 2-column layout options) |
| `packaging/ksu-module/` | Mountless flashable module template: locale-aware `customize.sh`, MD3 Monet `webroot/` (`index.html`, `styles.css`, `i18n.js`, `app.js`), `module.prop` (with `updateJson`), `config.toml`, `post-fs-data.sh`, `action.sh` |
| `scripts/` | Automated `javac`/`d8` build, zero-warning `clippy` gate, unit tests, multi-ABI (`arm64-v8a` / `armeabi-v7a` / `x86_64` / `x86`) cross-compilation, module ZIP packaging, and `update.json` sync scripts |
| `update.json` / `CHANGELOG.md` | Remote update manifest and Markdown changelog for in-app update checks in KernelSU / BakaSU / SukiSU / APatch / Magisk (auto-synced on GitHub Releases via `.github/workflows/sync-update-json.yml`) |

---

## Support Matrix, Edition Tiers & Kernel Checklist

Verified across **Android 10, 12, 13, 16, and 17 (SDK 29–37, including OnePlus 13 ColorOS 16, HyperOS 4.0, 16KB page-size images, and virtualized/containerized Android environments such as AndVM)**.

### 1. Compatibility & Support Matrix

| Dimension | Supported Scope | Notes |
| :--- | :--- | :--- |
| **Android Versions** | **Android 10 – Android 17** (API `29` – `37`) | Android 13–17 uses `BLASTBufferQueue` (with Android 17 two-step init fallback); Android 10–12 falls back cleanly to legacy `Surface` |
| **CPU Architectures** | `arm64-v8a` · `armeabi-v7a` · `x86_64` · `x86` | Per-ABI slim ZIPs and a 4-in-1 `universal` ZIP are published on every Release, auto-matching 64/32-bit `app_process` |
| **Memory Page Size** | `4KB` & `16KB` (`ps16k`) | `arm64-v8a` and `x86_64` binaries are linked with `16KB` (`0x4000`) ELF segment alignment out of the box |
| **Root Solutions** | **KernelSU** (incl. Next / BakaSU / SukiSU) · **APatch** · **Magisk** (Official / Alpha / Kitsune) | Strictly mountless (`skip_mount`) with zero SELinux policy mutations (`Enforcing` preserved) |
| **WebUI Hosts** | Built-in KernelSU / APatch WebUI · **MMRL** · **KsuWebUIStandalone** | Magisk users can open the full MD3 Monet WebUI via MMRL or KsuWebUIStandalone |
| **Hard Dependencies** | `SurfaceFlinger` + `app_process` + `getprop` | Gracefully degrades to Basic Edition when `/dev/kmsg` or `logd` is stripped by custom kernels |

### 2. Adaptive Edition Tiers

| Edition Tier | Condition | Runtime Visualization |
| :--- | :--- | :--- |
| **Full Edition** | Readable `/dev/kmsg` (with `PRINTK_TIME` timestamps) **+** `logcat -v monotonic` **+** at least one stage probe (`/proc/phoenix`, `/proc/bootprof`, Qualcomm `boot_kpi`, or AOSP `boot_progress_*`) | Complete two-stage dependency tree including fstab mounts, fsck, Root module tree, Zygote preload, nested `APK & APEX Package Scan` under `PackageManagerService`, Failure Panel, and slowest-runs Timeline |
| **Advanced Edition** | At least `/dev/kmsg` or `logcat -v monotonic` available, with vendor/extra stage probes absent or disabled in WebUI | Inactive feeds hide cleanly; renders available service waiting tree, failure diagnostics, and slow-task timeline via standard AOSP logs & `ro.boottime.*` |
| **Basic Edition** | Both `/dev/kmsg` (`CONFIG_PRINTK=n` / `printk.devkmsg=off`) **and** `logcat` (`logd` stripped) unavailable, or manually selected in WebUI | Minimal structured view: top device/ROM/kernel origin bar, `ro.boottime.*` native daemon startup timeline, basic stage progression, and smooth fade-out |

### 3. Custom Kernel `defconfig` Checklist (Recommended for Full Edition)

```kconfig
# --- 1. Core Logging, Monotonic Clocks & Virtual FS ---
CONFIG_PRINTK=y
CONFIG_PRINTK_TIME=y
CONFIG_POSIX_TIMERS=y
CONFIG_PROC_FS=y
CONFIG_TMPFS=y
CONFIG_TMPFS_XATTR=y
# Ensure kernel cmdline does not set printk.devkmsg=off

# --- 2. KernelSU / BakaSU Early Hooks (for KSU-family root) ---
CONFIG_KSU=y
CONFIG_KPROBES=y
CONFIG_KALLSYMS=y
# Or manual syscall hooks: CONFIG_KSU_MANUAL_HOOK=y

# --- 3. GKI 2.0 Vendor DLKM Module Compatibility ---
CONFIG_MODULES=y
CONFIG_MODVERSIONS=y
```

---

## Building from Source

1. **Prerequisites**:
   - Rust `nightly` toolchain pinned in `rust-toolchain.toml` (`rustup target add aarch64-linux-android`, `rustup component add clippy rustfmt`)
   - JDK 11+ (`javac --release 11`)
   - Android SDK (`platforms/android-36/android.jar`, `build-tools/36.0.0/d8`) & NDK (`ndk/28.2.13676358`, linked against Bionic with a minimum API level of 29)
   - `JetBrainsMonoNerdFontMono-Regular.ttf` placed at `packaging/ksu-module/fonts/bootvine-mono.ttf`
2. **Build & Package**:
   ```powershell
   # Windows (PowerShell + WSL2)
   powershell -ExecutionPolicy Bypass -File .\scripts\build-android-module.ps1
   ```
   ```bash
   # Linux / CI (auto-fetches Nerd Font & builds SurfaceHost DEX, then packages all ABIs)
   bash ./scripts/prepare-ci-assets.sh
   bash ./scripts/build-android-module.sh
   ```
   Outputs per-ABI (`arm64-v8a`, `armeabi-v7a`, `x86_64`, `x86`) and `universal.zip` packages alongside SHA-256 checksums in `dist/`.

---

## Installation & WebUI Configuration

1. **Flashing & In-App Updates**: Select the module ZIP in KernelSU / BakaSU / SukiSU / APatch / Magisk Manager, review the localized compatibility report and edition tier, and press **Volume + within 30 seconds** to confirm installation (**Volume -** cancels). Once installed, the manager automatically checks `updateJson` against GitHub for new releases, displays `CHANGELOG.md`, and preserves `config.toml` across upgrades.
2. **MD3 WebUI**: Open **WebUI** from the module card to switch languages (`简体中文` / `繁體中文` / `English`), customize Material You dynamic colors, inspect probe compatibility, tune canvas/timing settings, view `/dev/bootvine.log`, or trigger an instant full-screen replay preview.

---

## Bootloop Rescue & Uninstallation

Because Bootvine is strictly **mountless (`skip_mount`)**—never modifying `/system`, `/vendor`, or `/product` partitions or injecting persistent SELinux rules—and enforces hard runtime timeouts (`sf-wait-seconds = 35`, `max-live-seconds = 90`), permanent bootloops are avoided by design. If an experimental build or heavily modified ROM ever hangs on a black overlay during boot, recover cleanly with any of the following methods:

1. **Android Safe Mode (No PC Required — Recommended)**:
   - Force-reboot the device and repeatedly press or hold **Volume Down** during boot to enter **Safe Mode**.
   - KernelSU / APatch / Magisk automatically writes `disable` flags for all modules in Safe Mode and skips `post-fs-data.sh`. Open your Root Manager once booted to keep the module disabled or uninstall it, then reboot normally.
2. **Early-Boot ADB Commands (Preserves Config & Logs)**:
   - Connect the phone to an authorized PC during early boot and run:
     ```bash
     # (Optional) Save RAM diagnostic log before disabling for bug reports
     adb wait-for-device shell su -c "cat /dev/bootvine.log" > bootvine.log

     # Option A: Disable module immediately and terminate overlay (keeps config)
     adb wait-for-device shell su -c "touch /data/adb/modules/bootvine/disable && pkill -f bootvine"

     # Option B: Disable cold-boot autostart only (still allows WebUI / Action preview)
     adb wait-for-device shell su -c "sed -i 's/enabled-on-boot = true/enabled-on-boot = false/' /data/adb/modules/bootvine/config.toml && pkill -f bootvine"
     ```
3. **Custom Recovery (TWRP / OrangeFox)**:
   - Boot into Recovery, decrypt `/data`, and delete `/data/adb/modules/bootvine` (or create an empty file `/data/adb/modules/bootvine/disable`) via File Manager or Terminal.
4. **Clean Uninstallation**:
   - Tap **Uninstall** on the module card in your Root Manager and reboot. Since runtime logs live exclusively in RAM (`/dev/bootvine.log`) and all settings reside inside `/data/adb/modules/bootvine/`, **zero residual files** remain on `/data`.

---

## Acknowledgements & License

- Android port, multi-vendor probes & MD3 WebUI author: **HoneyWhiteCloud**.
- Special thanks to **Gemini 4 Carbon** (Google DeepMind Antigravity) for deep collaboration across architecture porting, cross-version low-level debugging, and engineering implementation.
- Adapted and rewritten from [wvhulle/bootvine](https://codeberg.org/wvhulle/bootvine#bootvine) (`https://codeberg.org/wvhulle/bootvine#bootvine`), reusing its `bootvine-screen` terminal state machine and view architecture. Many thanks to the original author!
- Released under **[GPL-3.0-or-later](./LICENSE)**, matching upstream.
