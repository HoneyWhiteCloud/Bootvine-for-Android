# Compatibility Matrix, Adaptive Edition Tiers & Kernel Config

**Language / 语言**: [简体中文](../zh-CN/COMPATIBILITY.md) | [繁體中文 (臺灣)](../zh-TW/COMPATIBILITY.md) | **English** · [Back to Home](../../README_EN.md)

---

Verified on physical devices and virtualized environments across **Android 10, 12, 13, 16, and 17 (API 29–37, including OnePlus 13 ColorOS 16, HyperOS 4.0, `16KB` page-size images, and AndVM containers)**.

## 1. Environment Support Matrix

| Dimension | Supported Scope | Compatibility Details |
| :--- | :--- | :--- |
| **Android Versions** | **Android 10 – Android 18** (`API 29 – 38`) | Uses `BLASTBufferQueue` on Android 12–18 (API 31–38, including Android 17 two-step initialization compatibility) and falls back to legacy `Surface` on Android 10–11 (API 29–30); includes multi-source SDK & partition `build.prop` readers against property spoofing |
| **CPU Architectures** | `arm64-v8a` · `armeabi-v7a` · `x86_64` · `x86` | Universal ZIP extracts only the matching single ABI binary for your device and pairs it with 64-bit or 32-bit `app_process` |
| **Memory Page Size** | `4KB` & `16KB` (`ps16k`) | `arm64-v8a` and `x86_64` binaries link with `16KB` (`0x4000`) ELF segment alignment out of the box for Android 15–18 large-page kernels |
| **Root Solutions** | **KernelSU** (Official / Next / BakaSU / SukiSU) · **APatch** · **Magisk** (Official / Alpha / Kitsune) | Strictly mountless (`skip_mount`), requiring no metamodule or Zygisk while keeping SELinux `Enforcing` untouched |
| **WebUI Host** | Built-in **KernelSU / APatch WebUI** · **MMRL** · **KsuWebUIStandalone** | Magisk users can install MMRL or KsuWebUIStandalone to access the full MD3 Monet WebUI |
| **Core OS Dependencies** | `SurfaceFlinger` + `app_process` + `getprop` | Requires only standard Android graphics services; degrades gracefully to Basic Edition when `/dev/kmsg` or `logd` is disabled |

---

## 2. Adaptive Runtime Edition Tiers

Both the `customize.sh` pre-install probe and the built-in WebUI evaluate your device's kernel and logging capabilities automatically (or you can pin `edition-mode` manually in the WebUI or `config.toml`). All three tiers support switching between `[display] style = "kmscon" | "console"` and record a RAM-only `/dev/bootvine-report.json` timing snapshot at the end of every cold boot or preview:

| Edition Tier | Activation Condition | Runtime Visualization |
| :--- | :--- | :--- |
| **Full Edition** | Readable `/dev/kmsg` (with `PRINTK_TIME` timestamps) **+** `logcat -v monotonic` **+** at least one stage probe (OPlus `/proc/phoenix`, MTK/Xiaomi/vivo `/proc/bootprof`, Qualcomm `boot_kpi`, or AOSP `boot_progress_*`) | Full two-stage dependency tree: partition mounts, `fsck`, Root module execution tree, Zygote preload, nested `APK & APEX Package Scan` under `PackageManagerService`, Failure Panel, and slowest-runs Timeline |
| **Advanced Edition** | At least `/dev/kmsg` or `logcat -v monotonic` available, with optional vendor/kernel stage probes absent or disabled | Inactive feeds hide cleanly; synthesizes the service waiting tree, failure diagnostics, and slow-task timeline from standard kernel/framework logs and `ro.boottime.*` |
| **Basic Edition** | Kernel `CONFIG_PRINTK` disabled (or `printk.devkmsg=off`) **and** ROM `logd` stripped (or Basic mode pinned manually) | Minimal structured view: top device/ROM/kernel info bar, `ro.boottime.*` core daemon startup timeline, stage progression, and smooth cosine fade-out |

---

## 3. Recommended Custom Kernel `defconfig` Checklist

If you build a custom GKI or third-party kernel and want to unlock every diagnostic detail of **Full Edition**, enable the options below:

```kconfig
# --- 1. Core logging, monotonic clocks & virtual filesystems (recommended for Full Edition) ---
CONFIG_PRINTK=y
CONFIG_PRINTK_TIME=y
CONFIG_POSIX_TIMERS=y
CONFIG_PROC_FS=y
CONFIG_TMPFS=y
CONFIG_TMPFS_XATTR=y
# Note: Do not pass printk.devkmsg=off on the kernel cmdline

# --- 2. KernelSU / BakaSU early hooks (when using KernelSU-family root) ---
CONFIG_KSU=y
# Kprobe hook mode:
CONFIG_KPROBES=y
CONFIG_KALLSYMS=y
# Or manual syscall hook mode:
# CONFIG_KSU_MANUAL_HOOK=y

# --- 3. GKI 2.0 loadable module ABI stability (for display & vendor probe .ko modules) ---
CONFIG_MODULES=y
CONFIG_MODVERSIONS=y
```
