# System Architecture & Rendering Pipeline

**Language / 语言**: [简体中文](../zh-CN/ARCHITECTURE.md) | [繁體中文 (臺灣)](../zh-TW/ARCHITECTURE.md) | **English** · [Back to Home](../../README_EN.md)

---

## 1. Architectural Overview

**Bootvine for Android** is structured into four cleanly decoupled layers—**a platform-agnostic terminal state machine, an Android multi-source event synthesizer, a standalone `app_process` native surface host, and a mountless MD3 WebUI**:

- **Dual-Style Pure View State Machine (`bootvine-screen v0.5.0`)**: Offers both `kmscon` (Powerline ribbons / rounded tree / line bars) and `console` (Linux VT plain rules / `[√]` brackets / `■` bead bars) rendering styles, automatically switching to a compact 2-column layout on portrait phones (`68` columns by default) and unlocking full multi-column tables on foldables and tablets (`>= 92` columns).
- **Dynamic Resolution Tracking & Two-Stage Synthesis**: Synthesizes implicit Android kernel `kmsg`, AOSP `monotonic logcat`, and multi-vendor stage probes into a live Stage 1 (`Native Init`) and Stage 2 (`Android Framework BootPhases`) directed dependency graph; `SurfaceHost` tracks mid-boot panel mode changes via `100ms` main-loop polling (paired with a dedicated `40ms` display watcher) to resize `BLASTBufferQueue` seamlessly, then performs a cosine alpha fade-out and exits completely once `sys.boot_completed=1` (**zero background footprint**).
- **Mountless & 100% Safe Rust**: Enforces `#![forbid(unsafe_code)]` and `clippy::pedantic` workspace-wide, uses `skip_mount` (zero system partition mounts, zero SELinux policy mutations), and keeps all runtime logs and boot reports strictly in RAM (`/dev/bootvine*`).

---

## 2. Architecture Data Flow

```mermaid
flowchart LR
    subgraph Sources["Multi-Source Boot Feeds (Auto-Degrading)"]
        KMSG["/dev/kmsg & dmesg<br/>(init services / KernelSU)"]
        VENDOR["/proc/phoenix · /proc/bootprof<br/>boot_kpi · boot_progress_*"]
        PROP["getprop & build.prop & ro.boottime.*<br/>(daemon timestamps / Basic fallback)"]
        LOG["logcat -v monotonic<br/>(BootPhase / SystemServerTiming)"]
    end

    subgraph Daemon["bootvine-android (100% Safe Rust, API 29+)"]
        PROBE["CompatProbe Localized Precheck<br/>(3-tier eval · display_modes · provenance)"]
        SYN["AndroidBootSynthesizer<br/>2-stage directed waiting tree"]
        REPORT["BootReport Snapshot & Provenance<br/>(/dev/bootvine-report.json)"]
        VIEW["bootvine-screen v0.5.0::BootView<br/>(kmscon/console · 2-col/multi-col)"]
        DIFF["BVF1 Binary Dirty-Cell Diff"]
    end

    subgraph Host["bootvine-surface.jar & MD3 WebUI"]
        BLAST["SurfaceHost (BLAST / Legacy)<br/>Dynamic native resolution + cosine fade"]
        WEBUI["5-Tab MD3 + Monet WebUI (webroot/)<br/>Boot Report · Simulator · Compat · Export"]
    end

    KMSG --> SYN
    VENDOR --> SYN
    PROP --> SYN
    LOG --> SYN
    SYN --> VIEW --> DIFF -- "stdin pipe" --> BLAST
    SYN -. "RAM snapshot" .-> REPORT
    WEBUI <-- "probe-json / config.toml" --> PROBE
    WEBUI <-- "report-json" --> REPORT
```

---

## 3. Repository Structure

| Directory / File | Responsibility Boundary |
| :--- | :--- |
| `bootvine-android/` | Core Android daemon & probe engine (100% safe Rust): multi-source boot log parsing, multi-vendor probe synthesis, boot timing report & node provenance (`boot_report.rs`), 3-tier evaluation & display-mode detection (`compat_probe.rs`), RSA-2048 build signature & integrity verification (`build_provenance.rs`), Monet seed extraction, mid-boot clock-jump rebasing (`MonotonicLogcatRebaser`), and `SurfaceHost` orchestration; the runtime is split into `runtime/{surface_host,watchers,renderer,live_boot,replay}` and the synthesizer into `synthesizer/{native,vendor,framework,report}` |
| `android-surface-host/` | Standalone `app_process` canvas host (`bootvine.SurfaceHost`): Android 10–18 (API 29–38) top-most surface creation (`BLASTBufferQueue` / legacy `Surface`), multi-source native resolution tracking, CJK double-width cell centering, backdrop opacity control, boot orientation (follow device / locked portrait or landscape via `[display] orientation`) with a rotated dirty-row cache, and cosine fade-out |
| `bootvine-screen/` | Pure state machine & TUI view renderer synced with upstream `wvhulle/bootvine` (**`v0.5.0`**): strictly platform-agnostic, supporting `kmscon` / `console` glyph & palette sets, `PanelOptions` visibility controls, and `TreeColumnMode` compact 2-column adaptation, and `pin_timeline` height reservation for the bottom Timeline (core default `false` for upstream parity, enabled by default on Android) |
| `webui/` | Modern frontend source project (`Vite` + `TypeScript` + `Preact` + `@preact/signals` + pure TS Canvas simulator engine): 100% offline bundle targeting `es2020`, emitted directly into staged `webroot/` with compile-time `STRIP_WEBUI_DEMO=1` demo tree-shaking |
| `packaging/ksu-module/` | Mountless (`skip_mount`) universal module template: localized pre-install & zero-reboot hot-upgrade `customize.sh`, `module.prop`, `config.toml`, `post-fs-data.sh`, `action.sh`, and `webroot/` staging placeholder for Vite build outputs |
| `scripts/` | Automated `javac`/`d8` compilation, multi-ABI (`arm64-v8a` / `armeabi-v7a` / `x86_64` / `x86`) cross-compilation, Vite WebUI production bundling (`STRIP_WEBUI_DEMO=1` compile-time demo tree-shaking), RSA-2048 build-manifest signing (`generate-build-info.py`), and universal ZIP packaging |

---

## 4. Core Component Internals

### 1. `bootvine-android` (Daemon & Synthesizer)
- **Multi-Source Parser (`boot_events.rs`)**: Normalizes kernel `kmsg`/`dmesg`, AOSP `monotonic logcat`, vendor stage probes (`phoenix` / `bootprof` / `boot_kpi`), `ro.boottime.*` properties, and multi-partition `build.prop` metadata into a monotonic `AndroidEvent` stream. When a Qualcomm-style `time_daemon` steps the realtime clock mid-boot and shifts every `logcat -v monotonic` timestamp, `MonotonicLogcatRebaser` (live) and `parse_monotonic_logcat_lines` (`--reconstruct`) re-anchor them to the real monotonic clock using `boot_progress_*` markers.
- **Two-Stage State Synthesis (`synthesizer.rs` and `synthesizer/*` submodules)**: Tracks `early-mount`, `post-fs-data`, Root module execution trees, and `Zygote` preloading in Stage 1; triggers `SwitchRoot` into Stage 2 on `SystemServer` startup, mapping `BootPhase 100..1000` framework services and nesting `APK & APEX Package Scan` beneath `PackageManagerService`.
- **Binary Dirty-Cell Frame Protocol (`frame_protocol.rs`)**: Diffs consecutive `ratatui_core::buffer::Buffer` frames and encodes only changed cells into compact `BVF1` binary packets over `stdin` to `SurfaceHost`, minimizing early-boot CPU and IPC overhead.
- **Boot Timing Report & Node Provenance (`boot_report.rs`)**: Writes `/dev/bootvine-report.json` to RAM at completion, recording exact start/end windows, timestamp origins, confidence grades, and slowest-task rankings consumed by the WebUI Boot Report tab and `--mode report-json`. `build_report` also clamps stage durations so `stage1_ms <= total_ms` and `stage1_ms + stage2_ms == total_ms`.

### 2. `android-surface-host` (Native Canvas Host)
- Launches `bootvine.SurfaceHost` via ABI-matched `app_process64` / `app_process32`, reconstructing early graphics HAL and `APEX` runtime environment variables from `init.zygote*.rc` and `init.environ.rc`.
- Uses `BLASTBufferQueue` on Android 12–18 (API 31–38, including Android 17 two-step initialization compatibility), falls back to legacy `Surface` on Android 10–11 (API 29–30), and applies a smooth cosine opacity fade-out before releasing `SurfaceControl`.

### 3. `bootvine-screen` (Pure Functional View Core)

- The view core tracks [upstream v0.5.0](https://codeberg.org/wvhulle/bootvine/src/tag/v0.5.0/bootvine-screen) (`52114838d4bc`). `BootJobs` consumes boot events, `BootTreeNode` distinguishes stages from units, and `BootView` renders with the glyphs and colors in `ScreenLook`. Linux init adapters, NixOS detection and kmscon process management remain upstream.
- Live boot, preview and replay use `BootJobs::screen_clock` to keep elapsed times nonnegative when events arrive late or the clock moves backward. The view keeps completed nodes visible for `keep-finished-units-for` and filters timeline entries with `hide-runs-shorter-than`.
- The core supplies Nerd Font, Unicode, CodePage and ASCII glyph sets. For the Android `kmscon` style in auto mode, SurfaceHost checks every Nerd Font symbol and falls back to the Unicode set if any are missing. The `console` style retains bracketed markers and square bars. Android handles themes and legacy color settings.
