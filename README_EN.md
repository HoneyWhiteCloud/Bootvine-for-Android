# Bootvine for Android

**Language / 语言**: [简体中文](./README.md) | **English**

> Adapted and rewritten for **Android (GKI 2.0 / KernelSU / BakaSU / Magisk)** from **[bootvine](https://codeberg.org/wvhulle/bootvine#bootvine)** (`https://codeberg.org/wvhulle/bootvine#bootvine`), a structured boot dependency-tree visualizer originally built for Linux (`systemd` / `OpenRC`).

Unlike traditional Android boot log overlays (such as `LiveBoot`) that dump raw scrolling `logcat` / `dmesg` lines onto the screen, **Bootvine for Android** reuses 100% of upstream `bootvine-screen`'s pure state machine and TUI layout engine. It creates a top-most, pure-black (`#000000` true OLED black) `BLAST` overlay on `SurfaceFlinger` to replace the stock boot animation with **two-stage boot milestones, a live dynamically folding directed waiting tree (`Waiting Tree`), a startup failure diagnostic panel (`Failure Panel`), and a slowest-service bar chart (`Timeline`)**.

---

## Key Features

- **Authentic Structured Boot View**: Preserves the top Powerline device/OS/kernel header, Stage 1 (`Native Init`) and Stage 2 (`Android Framework BootPhases`) summaries, directed dependency tree, failure explanations, and slowest-task timeline with Tokyo Night 24-bit truecolor and Nerd Font glyphs.
- **Dual Operating Modes**:
  - **Live Cold-Boot Mode (`--mode live`)**: Spawned early during `post-fs-data` (~`4.5s`), streaming real-time kernel and framework events to screen. Once `sys.boot_completed=1` arrives and the final summary frame holds for `2s`, it performs a **420ms hardware-composited cosine alpha fade-out**, destroys the `SurfaceControl` layer, and terminates cleanly (**zero background resident processes after boot**).
  - **Desktop Replay Preview (`--mode preview`)**: Triggered anytime without rebooting via the **Action** button in KernelSU / BakaSU / ReSukiSU Manager, replaying the most recent recorded cold boot at `2.5x` speed (~9 seconds) before smoothly fading back to the desktop.
- **Dynamic Dual-Resolution Adaptation (Zero Sudden Zoom-In)**: Flagship phones with native QHD+ (`1440×3168`) panels running in FHD+ (`1080×2376`) power-saving mode initialize `SurfaceFlinger` at `1440×3168` during early boot and switch to `1080×2376` right before entering the launcher. `SurfaceHost` polls active display modes every 2 frames (~`32ms`), resizes the underlying `BLASTBufferQueue` natively via `BLASTBufferQueue.update`, and vector-scales the Skia canvas so visual font size and margins remain 100% identical throughout boot—eliminating the sudden `1.33×` zoom/crop seen in `LiveBoot`.
- **Mountless & Stealth-First Design**:
  - Includes `skip_mount` for **zero partition mounts** (no OverlayFS / Magic Mount traces on `/system`, `/vendor`, or `/product`);
  - **Zero SELinux policy mutation** (no `sepolicy.rule`, no `magiskpolicy` / `ksud sepolicy` calls; `SELinux = Enforcing` remains untouched);
  - **Zero disk residue**: Runtime diagnostics write exclusively to RAM `tmpfs` (`/dev/bootvine.log`), cleared automatically on reboot without touching `/data`;
  - **100% Safe Rust**: Workspace enforces `#![forbid(unsafe_code)]`, checked arithmetic, and strict `clippy::pedantic` lints.

---

## Architecture & Repository Layout

```mermaid
flowchart LR
    subgraph Sources["Multi-Source Boot Event Streams"]
        KMSG["/dev/kmsg & dmesg<br/>(init services / KernelSU)"]
        PHX["/proc/phoenix<br/>(OPlus ms stage probes, optional)"]
        PROP["ro.boottime.*<br/>(Native daemon start timestamps)"]
        LOG["logcat -v monotonic<br/>(BootPhase / SystemServerTiming)"]
    end

    subgraph Daemon["bootvine-android (Safe Rust, Native ARM64)"]
        SYN["AndroidBootSynthesizer<br/>2-Stage Directed Waiting Tree"]
        VIEW["bootvine-screen::BootView<br/>60fps Offscreen TUI Buffer"]
        DIFF["BVF1 Binary Dirty-Cell Diff"]
    end

    subgraph Host["bootvine-surface.jar (Standalone app_process)"]
        FONT["System Font Map Init<br/>+ Nerd Font Vector Rendering"]
        BLAST["SurfaceControl (FX_SURFACE_BLAST)<br/>+ Dynamic BLASTBufferQueue"]
        FADE["420ms Cosine Alpha Fade-Out"]
    end

    KMSG --> SYN
    PHX --> SYN
    PROP --> SYN
    LOG --> SYN
    SYN --> VIEW --> DIFF -- "stdin pipe" --> FONT --> BLAST --> FADE
```

| Directory / File | Description |
| :--- | :--- |
| `bootvine-android/` | Core Android daemon (100% safe Rust): multi-source boot log parser, two-stage directed dependency synthesizer, `BVF1` differential frame encoder, and `SurfaceHost` lifecycle manager |
| `android-surface-host/` | Standalone `app_process` canvas host (`bootvine.SurfaceHost`): manages the top-most pure-black `SurfaceControl` + `BLASTBufferQueue` layer, dynamic resolution resizing, and smooth alpha fade-out |
| `bootvine-screen/` | Upstream pure state machine and TUI rendering engine from `bootvine` (reused with zero modifications) |
| `packaging/ksu-module/` | Mountless KernelSU / BakaSU / Magisk flashable module template (`module.prop`, `config.toml`, `post-fs-data.sh`, `action.sh`) |
| `scripts/` | Automated lint, unit-test, ARM64 cross-compilation, and module ZIP packaging scripts |

---

## Kernel Features & Device-Specific Mechanisms

The reference verification target for `v0.1.2` is **OnePlus 13 (`CPH2653`, Snapdragon 8 Elite `sm8750`) / ColorOS 16 (Android 16, SDK 36) / Custom Linux `6.6.144-android15` GKI Kernel (BakaSU + SUSFS)**.

To help developers evaluate compatibility or port to other devices and custom kernels, the underlying mechanisms are broken down into **Core Kernel Features**, **Root Framework Kernel Hooks**, and **Device / ROM Specifics**.

### 1. Kernel Features Used

#### 1.1 Kernel Printk Ring Buffer & Monotonic Timestamps (`/dev/kmsg`)
- **Purpose**: Early in `post-fs-data`, `bootvine-android` drains the backlog and tails `/dev/kmsg` (`O_RDONLY | O_NONBLOCK`). Android PID 1 `init` stage transitions (`init second stage started`, `processing action (post-fs-data)`), native daemon lifecycle & exit durations (`init: starting service '...'`, `Service '...' exited with status ... took ... seconds`), and `KernelSU` initialization events are all ingested from `/dev/kmsg`.
- **Kernel Configs**:
  - `CONFIG_PRINTK=y` (**Required**)
  - `CONFIG_PRINTK_TIME=y` (**Required** for monotonic `dmesg` / `kmsg` timestamps)
  - `CONFIG_PRINTK_CALLER=y` (Recommended, enabled by default on GKI)
  - Kernel cmdline / sysctl must not force `printk.devkmsg=off` (Android allows root processes unrestricted `/dev/kmsg` reads by default).

#### 1.2 POSIX Monotonic Clock (`CLOCK_MONOTONIC`)
- **Purpose**: `monotonic_clock.rs` calls `clock_gettime(CLOCK_MONOTONIC)` to drive the 60fps render loop and align `/dev/kmsg` (microseconds), `/proc/phoenix` (milliseconds), `ro.boottime.*` (nanoseconds), and `logcat -v monotonic` (seconds) onto a single monotonic timeline immune to wall-clock NTP jumps.
- **Kernel Configs**:
  - `CONFIG_POSIX_TIMERS=y` (**Required**, standard on Linux/Android)

#### 1.3 Virtual Filesystems (`procfs` & `tmpfs`)
- **Purpose**: Reads `/proc/phoenix` boot stage probes and writes runtime diagnostics exclusively to RAM-backed `/dev/bootvine.log` for zero `/data` writes.
- **Kernel Configs**:
  - `CONFIG_PROC_FS=y` (**Required**)
  - `CONFIG_TMPFS=y`, `CONFIG_TMPFS_XATTR=y` (**Required**)

#### 1.4 KernelSU / BakaSU Early-Boot Kernel Hooks
- **Purpose**:
  1. Intercepts `init` entering `post-fs-data` to invoke `ksud`, launching `post-fs-data.sh` as `uid=0` under `u:r:ksu:s0` so `bootvine-android` can access `/dev/kmsg`, `SurfaceFlinger` Binder, and `logcat` without patching `sepolicy`;
  2. Emits `KernelSU: Initialized with driver version: ...` and `escape to root for init executing ksud` into `/dev/kmsg`, which `bootvine-android` visualizes as `ksud post-fs-data` and nested enabled module nodes (`mod:<name>`).
- **Kernel Configs** (when building KernelSU / BakaSU / SukiSU into the kernel):
  - `CONFIG_KSU=y`
  - **Kprobe hook mode**: `CONFIG_KPROBES=y` + `CONFIG_KALLSYMS=y` (optionally `CONFIG_KALLSYMS_ALL=y`)
  - **Or Manual syscall hook mode (Kprobe-free)**: `CONFIG_KSU_MANUAL_HOOK=y` (or `CONFIG_KSU_TRACEPOINT_HOOK=y`)
  - **SUSFS stealth patch compatibility (Optional)**: `CONFIG_KSU_SUSFS=y` (`CONFIG_KSU_SUSFS_SUS_MOUNT=y`, `CONFIG_KSU_SUSFS_SUS_PATH=y`, etc. — fully compatible out-of-the-box thanks to `skip_mount` mountless packaging).

#### 1.5 GKI 2.0 Loadable Modules & KMI ABI Stability
- **Purpose**: On Android 13–16 (`5.15` / `6.1` / `6.6`) GKI 2.0 devices, vendor display drivers (`msm_drm.ko`, etc.) and OnePlus's **Phoenix boot monitor** reside as external `.ko` modules inside `vendor_boot` / `vendor_dlkm` rather than inside `boot.img`'s core `Image`.
- **Kernel Configs**:
  - `CONFIG_MODULES=y`, `CONFIG_MODVERSIONS=y` (**Required**; preserve GKI KMI symbol CRCs when customizing the kernel so `vendor_dlkm` display and monitoring modules load cleanly).

---

### 2. Device & ROM Specifics

#### 2.1 OnePlus / OPPO / Realme `Phoenix` Boot Monitor (`/proc/phoenix`)
- **How It Works**: OPlus firmware (ColorOS / OxygenOS / RealmeUI) ships the **Phoenix (Theia/DFT)** boot hang/stage monitor, exposing `/proc/phoenix` with `<boot_ms> : <pid>-<comm> : <STAGE_MACRO>` entries from early partition mounting through launcher readiness:
  ```text
   2043.729120 :    1-init          : STAGE_NATIVE_INIT_DO_MOUNTALL_START
   3425.749905 : 1234-Binder:vold   : STAGE_NATIVE_FSMGR_CHECKFS_END
   4488.515586 :    1-init          : STAGE_NATIVE_INIT_COMMAND_RESTORECON_DATA_START
   6407.419081 : 1985-main          : STAGE_ANDROID_ZYGOTE_PRELOAD_START
   9411.740184 : 3657-system_server : STAGE_ANDROID_SYSTEMSERVER_INIT_START
  10078.423155 : 3657-system_server : STAGE_ANDROID_PMS_SCAN_START
  11256.474617 : 3657-system_server : STAGE_ANDROID_PMS_SCAN_END
  14485.797856 : 3657-system_server : STAGE_ANDROID_AMS_READY
  17948.575054 : 4412-android.display: STAGE_ANDROID_BOOT_COMPLETED
  ```
- **How It Is Used**: Provides exact start/finish spans for `Mount Partitions (fstab)`, `Filesystem Check (vold)`, `SELinux restorecon /data`, `Zygote Class Preload`, and `ART Zygote GC Init` in Stage 1, and nests `APK & APEX Package Scan` directly under `PackageManagerService` in Stage 2.
- **Graceful Fallback on Non-OPlus Devices**: **Strictly optional**. When `/proc/phoenix` is absent, `bootvine-android` seamlessly falls back to standard AOSP `/dev/kmsg` (`init` actions & services), `ro.boottime.*` properties, and `logcat -v monotonic` (`SystemServiceManager` / `SystemServerTiming`) without errors.

#### 2.2 Implicit Thread-Local Step Closure for Production `user` Builds
- **How It Works**: AOSP `userdebug` builds emit both `D SystemServerTiming: StartFoo` and `V SystemServerTiming: StartFoo took to complete: Xms`, whereas production `user` builds (such as ColorOS 16) strip most `Verbose` completion lines.
- **Adaptation**: `synthesizer.rs` tracks active steps per thread ID (`open_tid_steps`) and automatically closes the preceding step on the same thread when the next service begins or `BootPhase` advances—compatible with both `user` and `userdebug` ROMs.

#### 2.3 `OplusSurfaceFlinger` Readiness Gate & `1440×3168 -> 1080×2376` Power-Saving Mode Switch
- **How It Works**:
  1. On OnePlus 13, `OplusSurfaceFlinger` takes ~`1.48s` after `init.svc.surfaceflinger=running` to finish HWC initialization and bind `layerStack 0`. `wait_for_surfaceflinger_ready` verifies `service check SurfaceFlinger` (`: found`) alongside `bootanim` state (with a `2.5s` timeout fallback) plus up to 15 auto-reconnect retries.
  2. When FHD+ (`1080×2376`) power-saving resolution is enabled on a QHD+ (`1440×3168`) panel, early boot starts at `1440×3168` and switches to `1080×2376` before entering the desktop. `SurfaceHost` resolves the primary physical display ID via `dumpsys SurfaceFlinger --display-id`, polls `SurfaceControl.getDynamicDisplayInfo(long)` every 2 frames, and resizes the `BLAST` buffer dynamically—applicable to any multi-resolution Android 13–16 device.

#### 2.4 Qualcomm QTI Native Daemon Allowlist & Model Pretty-Naming
- `NOTABLE_NATIVE_DAEMONS` in `bootvine-android/src/synthesizer.rs` includes Qualcomm QTI HAL daemons (`vendor.keymint-qti`, `vendor.qseecomd`, `vendor.qti.hardware.display.composer`) alongside standard AOSP daemons (`apexd`, `vold`, `servicemanager`, `odsign`, `zygote`, `bootanim`).
- `extract_boot_origin` in `bootvine-android/src/boot_events.rs` maps `CPH2653` to `"OnePlus 13 (CPH2653)"` and `"ColorOS ..."`, automatically falling back to `ro.product.model` and `ro.build.display.id` on all other devices.

---

## Porting Guide

### 1. Rebuilding a Custom Kernel (`defconfig` Checklist)

Ensure the following options are enabled in your kernel `defconfig`:

```kconfig
# --- 1. Core Logging, Clocks & Virtual FS (Required) ---
CONFIG_PRINTK=y
CONFIG_PRINTK_TIME=y
CONFIG_POSIX_TIMERS=y
CONFIG_PROC_FS=y
CONFIG_TMPFS=y
CONFIG_TMPFS_XATTR=y

# --- 2. KernelSU / BakaSU Early-Boot Hooks (Required for KSU-family root) ---
CONFIG_KSU=y
# If using Kprobe hooks (standard GKI):
CONFIG_KPROBES=y
CONFIG_KALLSYMS=y
# Or if Kprobes are disabled in favor of manual syscall hooks:
# CONFIG_KSU_MANUAL_HOOK=y

# --- 3. GKI 2.0 Vendor DLKM Compatibility (Required on Android 13+ GKI) ---
CONFIG_MODULES=y
CONFIG_MODVERSIONS=y

# --- 4. Legacy Non-GKI Monolithic OPlus Kernels (Linux 4.19 / 5.4, Optional) ---
# On GKI 2.0 devices, Phoenix lives in vendor_dlkm (.ko) outside the GKI Image.
# Only needed on older monolithic OPlus kernel trees:
# CONFIG_OPLUS_FEATURE_PHOENIX=y
```

> **Common Custom Kernel Pitfalls**:
> 1. **Do NOT disable `CONFIG_PRINTK` or pass `printk.devkmsg=off`**: Stripping kernel printk for benchmark scores silences `/dev/kmsg` and prevents Stage 1 `init` service tracking.
> 2. **Preserve GKI KMI ABI**: Breaking core struct layouts invalidates symbol CRCs, causing `vendor_dlkm` display and monitoring modules (such as `oplus_bsp_dft_phoenix.ko`) to fail `modprobe`.

### 2. Extending to Other OEMs & SoCs

1. **Works Out-of-the-Box (Zero Code Changes)**:
   - Any **ARM64 Android 13 – Android 16 (SDK 33–36)** device with **KernelSU / BakaSU / APatch / Magisk** already supports `/dev/kmsg`, `ro.boottime.*`, `logcat -v monotonic`, `BLASTBufferQueue` overlays, and alpha fade-out via standard AOSP interfaces.
2. **Adding Other OEM Boot Stage Probes (Optional)**:
   - **MediaTek (MTK) / Xiaomi / Redmi / vivo**: Kernels commonly expose `/proc/bootprof` (`CONFIG_MTK_BOOTPROF=y` or `CONFIG_BOOTPROF=y`) with millisecond timestamps very similar to `/proc/phoenix`. Add a `parse_bootprof_line` parser alongside `parse_phoenix_line` in `bootvine-android/src/boot_events.rs`.
   - **Google Pixel / Stock AOSP**: Ingest `boot_progress_start`, `boot_progress_preload_start`, `boot_progress_system_run`, `boot_progress_pms_start`, and `boot_progress_ams_ready` from `logcat -b events -v monotonic`.
3. **Non-Qualcomm HAL Service Names (Optional)**:
   - Append MediaTek / Exynos / Tensor HAL daemon names (e.g., `vendor.mediatek.hardware.composer`, `vendor.samsung.hardware.keymint`) to `NOTABLE_NATIVE_DAEMONS` in `bootvine-android/src/synthesizer.rs`.
4. **Android 11 / 12 (SDK 30–32)**:
   - Pre-BLAST `SurfaceControl` implementations can fall back to `Builder.setBufferSize(w, h)` + `new Surface(sc)` in `SurfaceHost.createOpaqueTopOverlay`.

---

## Building from Source

### 1. Prerequisites

- **Rust Toolchain**: Install the `nightly` toolchain pinned in `rust-toolchain.toml` with `clippy` and the Android ARM64 target:
  ```bash
  rustup target add aarch64-linux-android
  rustup component add clippy rustfmt
  ```
- **JDK**: JDK 11+ (`javac --release 11`).
- **Android SDK & NDK**:
  - `platforms/android-36/android.jar`
  - `build-tools/36.0.0/d8`
  - `ndk/28.2.13676358` (configurable via `ANDROID_SDK_ROOT` and `ANDROID_NDK_ROOT`)
- **Monospace Nerd Font**:
  Download `JetBrainsMonoNerdFontMono-Regular.ttf` from [JetBrainsMono Nerd Font](https://github.com/ryanoasis/nerd-fonts/releases) (SIL OFL-1.1) and place it at:
  ```text
  packaging/ksu-module/fonts/bootvine-mono.ttf
  ```

### 2. Lint, Test & Package

- **Windows (PowerShell + WSL2)**:
  ```powershell
  powershell -ExecutionPolicy Bypass -File .\scripts\build-android-module.ps1
  ```
- **Linux**:
  Compile `SurfaceHost.java` into `target/surface-host/bootvine-surface.jar` with `javac` + `d8`, then run:
  ```bash
  bash ./scripts/build-android-module.sh
  ```

The build pipeline runs:
1. `SurfaceHost.java` -> `bootvine-surface.jar` (DEX compilation);
2. `cargo clippy -p bootvine-screen -p bootvine-android --all-targets -- -D warnings` (zero-warning static gate);
3. `cargo test -p bootvine-screen -p bootvine-android` (full unit-test suite);
4. ARM64 Android Release LTO cross-compilation and mountless ZIP packaging to `dist/bootvine-android-vX.Y.Z-arm64.zip`.

---

## Installation, Configuration & Diagnostics

1. **Flashing & Previewing**:
   - Flash `bootvine-android-vX.Y.Z-arm64.zip` in KernelSU / BakaSU / ReSukiSU / Magisk Manager and reboot;
   - Tap **Action** on the module card anytime after boot to replay the last recorded cold boot without rebooting.
2. **Timing Configuration (`/data/adb/modules/bootvine/config.toml`)**:
   ```toml
   [timing]
   keep-finished-units-for = "1600ms"
   hide-runs-shorter-than = "250ms"
   keep-final-frame-for = "2s"
   wait-for-display-manager = "5s"
   ```
3. **Runtime Diagnostics**:
   - Cold-boot milestones and `SurfaceHost` diagnostics are written to RAM `tmpfs` at `/dev/bootvine.log` (cleared automatically on reboot):
     ```bash
     adb shell su -c "cat /dev/bootvine.log"
     ```

---

## Acknowledgements & License

- Adapted and rewritten from [wvhulle/bootvine](https://codeberg.org/wvhulle/bootvine#bootvine) (`https://codeberg.org/wvhulle/bootvine#bootvine`), reusing its `bootvine-screen` terminal state machine and view architecture. Many thanks to the original author!
- Released under the **[GPL-3.0-or-later](./LICENSE)** license, matching upstream.
