# Bootvine for Android

> Adapted and rewritten for **Android 10–17 (API 29–37)** from **[bootvine](https://codeberg.org/wvhulle/bootvine#bootvine)**, bringing structured boot dependency-tree visualization to Android devices running **KernelSU**, **APatch**, and **Magisk**.

Unlike traditional Android boot log overlays that dump raw scrolling `logcat` or `dmesg` text onto the screen, **Bootvine for Android** pairs a pure terminal state machine with multi-vendor Android boot probes, a top-most pure-black (`#000000` OLED black or customizable translucent) `SurfaceFlinger` canvas host, and a built-in **Material Design 3 (Monet Dynamic Color) WebUI**. During cold boot—or anytime on demand via live preview—it renders **two-stage boot milestones, a dynamically folding directed waiting tree (`Waiting Tree`), a startup failure diagnostic panel (`Failure Panel`), and a slowest-service bar chart (`Timeline`)**.

> [!NOTE]
> **Mountless & Zero External Module Dependencies**: Bootvine is strictly **mountless (`skip_mount`)**, requires **no metamodule** (such as `meta-overlayfs`), requires **no Zygisk** (no ZygiskNext / ReZygisk needed), injects **zero SELinux policy rules** (`Enforcing` preserved), and leaves **zero background processes** once `sys.boot_completed=1` is reached.

---

## Key Features

- **Structured Two-Stage Boot Visualization**:
  - Displays a Powerline device/OS/kernel header, **Stage 1 (`Native Init`)** and **Stage 2 (`Android Framework BootPhases`)** milestones, a live directed dependency tree, startup failure diagnostics, and a slowest-task timeline.
  - **Portrait Phone & Foldable Adaptation**: Automatically selects a compact 2-column tree layout (`Service Tree + Elapsed Timer`, default `68` columns) on candybar phones so service names are never crushed, while unlocking full multi-column tables on unfolded foldables and tablets (`>= 92` columns).
- **Material Design 3 (Monet) WebUI & Localization**:
  - Open **WebUI** directly inside **KernelSU Manager** (or APatch / MMRL / KsuWebUIStandalone) with automatic Material You wallpaper color extraction, light/dark themes, and built-in localization (**English**, **Simplified Chinese**, and **Traditional Chinese**).
  - **Compatibility Dashboard**: Inspects **Active Runtime Edition vs. Max Hardware Capability (`Full` / `Advanced` / `Basic`)**, 13 itemized System / Kernel / Vendor probe checks, native display canvas resolution, and one-tap diagnostic report export.
  - **Visual Configurator & Instant Replay**: Tune 7 built-in truecolor palettes with a live mini preview, grid columns, camera-cutout safe insets, backdrop opacity, exit fade duration, FPS cap, replay speed, per-source toggles, and RAM-only `/dev/bootvine.log` diagnostics—plus one-tap full-screen preview without rebooting.
- **Multi-Vendor Stage Probes & 3-Tier Graceful Degradation**:
  - Native support for **OnePlus / OPPO / Realme `/proc/phoenix`**, **MediaTek / Xiaomi / Redmi / vivo / Honor `/proc/bootprof`**, **Qualcomm `/sys/kernel/boot_kpi/kpi_values`**, and universal **AOSP `events` buffer `boot_progress_*` milestones**.
  - Gracefully adapts from **Full Edition** to **Advanced Edition** or **Basic Edition** even on stripped kernels with `CONFIG_PRINTK` disabled and `logd` removed.
- **Dynamic Multi-Resolution Tracking & 16KB Page Alignment**:
  - Tracks mid-boot panel mode switches (e.g., QHD+ switching to FHD+ power-saving mode) every 2 frames to resize `BLASTBufferQueue` seamlessly without sudden zoom jumps, with legacy `Surface` fallback on Android 10–12.
  - Ships `16KB` (`0x4000`) ELF page-aligned 64-bit binaries out of the box for Android 15–17 `ps16k` kernels, written in 100% safe Rust (`#![forbid(unsafe_code)]`).

---

## Prerequisites & Compatibility Matrix

| Dimension | Supported Scope | Details |
| :--- | :--- | :--- |
| **Android Versions** | **Android 10 – Android 17** (`API 29 – 37`) | Uses `BLASTBufferQueue` on Android 13–17 and legacy `Surface` fallback on Android 10–12 |
| **CPU Architectures** | `arm64-v8a` · `armeabi-v7a` · `x86_64` · `x86` | Universal package automatically extracts only the matching ABI binary for your device |
| **Memory Page Size** | `4KB` & `16KB` (`ps16k`) | Native `16KB` ELF segment alignment on `arm64-v8a` and `x86_64` |
| **Root Solutions** | **KernelSU** (Official / Next / BakaSU / SukiSU) · **APatch** · **Magisk** | `skip_mount` mountless design; no metamodule or Zygisk required |
| **WebUI Host** | Built-in **KernelSU / APatch WebUI** · **MMRL** · **KsuWebUIStandalone** | Magisk users can install MMRL or KsuWebUIStandalone to access the WebUI |
| **Core OS Dependencies** | `SurfaceFlinger` + `app_process` + `getprop` | Degrades cleanly to Basic Edition if `/dev/kmsg` or `logd` is disabled |

### Adaptive Runtime Edition Tiers

| Edition Tier | Activation Condition | Runtime Visualization |
| :--- | :--- | :--- |
| **Full Edition** | Readable `/dev/kmsg` (with `PRINTK_TIME`) **+** `logcat -v monotonic` **+** at least one vendor/AOSP stage probe | Full two-stage dependency tree: partition mounts, `fsck`, Root module execution tree, Zygote preload, nested `APK & APEX Package Scan` under `PackageManagerService`, Failure Panel, and slowest-runs Timeline |
| **Advanced Edition** | At least `/dev/kmsg` or `logcat -v monotonic` available, with optional stage probes absent or disabled | Inactive feeds hide cleanly; renders service waiting tree, failure diagnostics, and slow-task timeline from standard AOSP logs and `ro.boottime.*` |
| **Basic Edition** | Both `/dev/kmsg` (`CONFIG_PRINTK=n` / `printk.devkmsg=off`) **and** `logcat` (`logd` stripped) unavailable | Minimal structured view: top device/ROM/kernel origin bar, `ro.boottime.*` native daemon startup timeline, stage progression, and smooth cosine fade-out |

### Recommended Custom Kernel `defconfig` (For Full Edition)

```ini
# Core logging, monotonic clocks & virtual filesystems
CONFIG_PRINTK=y
CONFIG_PRINTK_TIME=y
CONFIG_POSIX_TIMERS=y
CONFIG_PROC_FS=y
CONFIG_TMPFS=y
CONFIG_TMPFS_XATTR=y
# Avoid passing printk.devkmsg=off on the kernel cmdline

# KernelSU early hooks (for KernelSU-family root)
CONFIG_KSU=y
CONFIG_KPROBES=y
CONFIG_KALLSYMS=y
```

---

## Installation, Upgrades & WebUI Usage

1. **First-Time Installation**:
   - Install from **KernelSU Modules** in KernelSU Manager (or select the release ZIP manually).
   - `customize.sh` runs a localized pre-install hardware/kernel compatibility check and prints your device's evaluated Edition Tier.
   - On a **fresh install**, press **[Volume +] within 30 seconds** to confirm installation (**[Volume -]** cancels; devices without physical volume keys proceed automatically).
2. **Seamless Upgrades**:
   - When upgrading an existing Bootvine installation, the installer **skips the Volume-key prompt** and **automatically preserves your existing `/data/adb/modules/bootvine/config.toml`**.
3. **Configuration & Live Preview**:
   - Tap **WebUI** on the module card in KernelSU Manager to customize palettes, layout columns, safe-area insets, and probe toggles, or tap **Action** / **Preview** to replay the recorded boot timeline without rebooting.

---

## Bootloop Rescue & Clean Uninstallation

Because Bootvine never modifies system partitions or SELinux policy and enforces strict runtime timeouts (`sf-wait-seconds = 35`, `max-live-seconds = 90`), permanent bootloops are avoided by design. If a heavily customized ROM ever stalls on the overlay during boot:

1. **Android Safe Mode (No PC Required — Recommended)**:
   - Force-reboot and hold or repeatedly press **Volume Down** during boot to enter **Safe Mode**.
   - KernelSU / APatch / Magisk automatically disables all modules in Safe Mode. Reboot normally and adjust or uninstall the module in your manager.
2. **Early-Boot ADB Disable**:
   ```sh
   # Save RAM diagnostic log for bug reports (optional)
   adb wait-for-device shell su -c "cat /dev/bootvine.log" > bootvine.log

   # Disable module and stop overlay immediately while preserving config.toml
   adb wait-for-device shell su -c "touch /data/adb/modules/bootvine/disable && pkill -f bootvine"
   ```
3. **Zero-Residue Uninstallation**:
   - Uninstall from your Root Manager and reboot. All runtime logs reside in RAM (`/dev/bootvine.log`) and all settings stay inside `/data/adb/modules/bootvine/`, leaving **zero residual files** on `/data`.

---

## License & Credits

- Android port, multi-vendor boot probes, `SurfaceHost`, and MD3 WebUI by **[HoneyWhiteCloud](https://github.com/HoneyWhiteCloud)**.
- Adapted from upstream **[wvhulle/bootvine](https://codeberg.org/wvhulle/bootvine#bootvine)**, reusing its `bootvine-screen` terminal state machine architecture.
- Licensed under **[GPL-3.0-or-later](../LICENSE)**.
