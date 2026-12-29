# Installation, WebUI Configuration & Rescue Guide

**Language / 语言**: [简体中文](../zh-CN/USAGE.md) | [繁體中文 (臺灣)](../zh-TW/USAGE.md) | **English** · [Back to Home](../../README_EN.md)

---

## 1. Installation, In-Place Upgrades & Online Updates

1. **First-Time Installation & Volume-Key Confirmation**:
   - Select the module ZIP inside **KernelSU** (Official / Next / BakaSU / SukiSU), **APatch**, or **Magisk** Manager (or install directly from the official `KernelSU Modules` repository).
   - The installer automatically detects your system language and prints a 13-item hardware/kernel compatibility report alongside the evaluated Edition Tier.
   - On a **fresh install**, press **[Volume +] within 30 seconds** to confirm installation (**[Volume -]** cancels; devices without physical volume keys proceed automatically).
2. **Seamless Upgrades, Zero-Reboot WebUI Hot-Swap & Online Updates**:
   - When upgrading an existing installation, the installer **automatically skips the Volume-key prompt** and **preserves your existing `/data/adb/modules/bootvine/config.toml`**.
   - The installer performs symmetric SHA-256 verification across all backend binaries, DEX archives, and boot scripts: if only `webroot/*` assets and version metadata changed, the update is **hot-applied live across KernelSU, Magisk, and APatch without requiring a device reboot**.
   - Built-in `updateJson` metadata lets your Root Manager check for new stable GitHub releases, preview changelogs, and upgrade in one tap.

---

## 2. Built-in MD3 Monet WebUI Guide

Once installed (no reboot needed for configuration or live preview), tap **WebUI** on the module card in your Root Manager (Magisk users can open it via **MMRL** or **KsuWebUIStandalone**):

- **Top App Bar Shortcuts & Build Provenance Verification**:
  - Tap the **Palette icon** in the top-right corner to switch UI languages (`English` / `简体中文` / `繁體中文`), theme mode (`Auto` / `Dark` / `Light`), and Material Design 3 color seed (system wallpaper Monet extraction or custom color wheel).
  - Tap **Preview** (or **Action** on the module card in your manager) to replay the full-screen boot dependency tree animation anytime without rebooting. When there are unsaved edits, Preview is **non-saving**: your `config.toml` is left untouched and the current draft is handed to the preview through a temporary RAM-only file (`/dev/bootvine-preview-*.toml`) that is cleaned up afterwards, so the floating Undo / Save bar stays visible.
  - On startup, both the native Rust binary and the WebUI frontend cross-verify the offline RSA-2048 build-manifest signature (`build-info.js`) and live SHA-256 hashes of installed files to guard against third-party repackaging attacks (zero feature restrictions; see **[Security & Provenance Verification](./SECURITY.md)**). Official stable releases (`release`) show no banner once verified, whereas CI test builds, pre-releases, and local self-compiled builds display a floating notice banner (dismissible for the current session; it reappears the next time you open the WebUI).
- **Navigating the five tabs**. Tap a tab or drag the indicator along the bottom bar or side rail and release to switch pages. Tap the active tab again to scroll to the top. If the rail is too short to show all five tabs, swipe to scroll it.
  1. **Boot Report (Default Tab)**: Summarizes total cold-boot time, Stage 1 / Stage 2 breakdowns, slowest-task rankings, and a searchable/filterable list of all dependency nodes; tap any node to open the **Timestamp Provenance & Confidence Drawer** (`Exact` / `Derived` / `Estimated` with raw log evidence).
  2. **Compatibility**: Displays Active Runtime Edition vs. Max Hardware Capability, device environment summary (including panel resolution), and all 13 system/kernel/vendor probe checks, with one-tap report copying for GitHub Issues.
  3. **Themes & Layout**: Features a live **Proportional Hardware Canvas TUI Simulator** filtered to your panel's native aspect-ratio `display_modes` (supporting portrait/landscape toggle, fit/fill modes with smooth sticky dual-pane scrolling, and cosine fade-out preview over your static Android lockscreen wallpaper or a clean transparency checkerboard fallback). Switch between **Monet Auto (`monet`)** and **7 truecolor presets**, or tune **display style (`kmscon` / `console`)**, **boot/preview orientation (`orientation`: follow device / locked portrait / locked landscape)**, **icon style**, **column layout**, **grid columns (font scale)**, **line height**, backdrop opacity, fade-out duration, and cutout/curved-edge safe insets (all sliders use thumb-drag anti-mistouch gestures paired with a floating multi-step **Undo / Save** bar). On wide/landscape viewports (`>=840px`) the canvas preview and the settings column scroll independently.
  4. **Probes & Runtime**: Toggle boot autostart, select edition mode (`Auto` / `Full` / `Advanced` / `Basic`), toggle `kmsg` / `logcat` / vendor probes individually, adjust FPS cap and preview replay speed, toggle sub-panels (including `pin-timeline`, which reserves room for the bottom Timeline bar chart), and customize top-bar host/ROM labels or ignored oneshot failures.
  5. **Logs & Config**: Inspect RAM-only `/dev/bootvine.log` and generated `config.toml` in real time, export full diagnostic bundles through a built-in **MD3 Save-Path Folder Picker** (compatible with Android 16+ WebViews), jump to the GitHub repository, or reset defaults. If backend probes take longer than 5 seconds during startup, the loading screen surfaces instant log export and **GitHub Issue** actions.

---

## 3. Configuration File Reference (`/data/adb/modules/bootvine/config.toml`)

In addition to saving visually from the WebUI, you can edit `/data/adb/modules/bootvine/config.toml` directly:

```toml
[timing]
keep-finished-units-for = "1600ms"   # How long completed services stay visible in the tree before folding
hide-runs-shorter-than = "250ms"     # Filter transient tasks shorter than this threshold from the bottom Timeline
keep-final-frame-for = "2s"          # Hold duration for the final frame at the end of preview replay
wait-for-display-manager = "5s"      # Grace period for display service handshake

[android]
enabled-on-boot = true               # Enable boot canvas overlay during cold boot
edition-mode = "auto"                # "auto" | "full" | "advanced" | "basic"
fps = 60                             # Render frame-rate cap (20..=120)
preview-speed = 2.5                  # Desktop preview replay speed multiplier (0.5..=6.0)
max-live-seconds = 90                # Hard cold-boot timeout before automatic exit (anti-hang guard)
sf-wait-seconds = 35                 # Maximum wait seconds for SurfaceFlinger readiness
enable-kmsg = true                   # Collect kernel /dev/kmsg init service & early-hook events
enable-logcat = true                 # Collect Framework monotonic logcat events
enable-vendor-probe = true           # Enable vendor probes (phoenix / bootprof / boot_kpi / boot_progress)
show-root-modules = true             # Show enabled Root modules inside the Stage 1 tree
hide-kernel-suffix = true            # Strip verbose build-hash suffixes from the kernel version string
custom-host = ""                     # Custom top-bar device name (empty = auto-detect device model)
custom-system = ""                   # Custom top-bar OS/ROM label (empty = auto-detect ROM version)
extra-daemons = []                   # Additional native init daemon names to track in Stage 1
ignored-failures = []                # Non-zero exit service names to ignore in the Failure panel

[display]
theme = "tokyo-night"                # "monet" | "tokyo-night" | "catppuccin-mocha" | "gruvbox-dark" | "nord" | "oled-mono" | "phosphor-green" | "amber-crt" | "custom"
style = "kmscon"                     # "kmscon" (rich Powerline/rounded) | "console" (classic Linux VT style)
orientation = "auto"                 # "auto" (follow device: portrait phones / landscape tablets) | "portrait" | "landscape"
# monet-seed = "#4f63ac"             # Optional fallback hex seed when theme = "monet" and system wallpaper seed is unreadable
columns = 68                         # Terminal grid columns (48..=116); fewer columns = larger font (62~72 recommended for phones)
column-layout = "auto"               # "auto" (2-col portrait / multi-col wide) | "compact" | "multi"
pad-top = 0                          # Top safe-area inset in px (0 = auto-avoid status bar / camera cutout)
pad-bottom = 0                       # Bottom safe-area inset in px (0 = auto margin)
pad-x = 0                            # Horizontal safe-area inset in px (0 = auto margin)
line-height-percent = 104            # Line-height percentage (94..=140)
nerd-icons = "auto"                  # "auto" | "always" | "never"
bg-opacity = 100                     # Backdrop opacity (40..=100); 100 = pure-black OLED cover, lower = translucent over stock bootanimation
fade-out-ms = 420                    # Cosine alpha fade-out duration on desktop entry in ms (0..=1500)

[panels]
show-timeline = true                 # Show bottom slowest-runs Timeline bar chart
pin-timeline = true                  # Reserve vertical height for Timeline so a long tree cannot collapse it
max-timeline-runs = 5                # Maximum historical slow tasks shown in Timeline (1..=10)
show-failures = true                 # Show non-zero exit service Failure diagnostic panel
```

### Custom colors and fonts

Set `theme = "custom"` in the existing `[display]` section of `config.toml`, then add or edit the color entries below. Integers from `0` through `15` select terminal palette slots. Legacy color names and hex strings also work. If you mix both formats, unspecified fields use the upstream slot defaults.

```toml
[colors.tree]
failed-unit = 9
running-unit = "#7dcfff"
```

With the `kmscon` style, `nerd-icons = "auto"` switches to the full Unicode set if any Nerd Font symbol is missing. Use `"always"` to force Nerd Font on a device with complete coverage or `"never"` to keep Unicode.

### RAM-Only Runtime Diagnostic Files

Runtime log `/dev/bootvine.log` and the latest boot report snapshot `/dev/bootvine-report.json` reside strictly in `tmpfs` RAM (cleared on power-off/reboot with zero `/data` writes). View them in **WebUI -> Logs & Config / Boot Report** or via ADB:

```bash
adb shell su -c "cat /dev/bootvine.log"
```

---

## 4. Bootloop Rescue & Clean Uninstallation

Bootvine uses a **`skip_mount` mountless architecture** (never mounts or alters `/system`, `/vendor`, or `/product`, and injects zero persistent SELinux policy rules) with hard runtime watchdogs (`sf-wait-seconds = 35`, `max-live-seconds = 90`). If an incompatible custom ROM ever stalls on a black overlay during boot, recover losslessly using any method below:

1. **Method 1: Android Safe Mode Auto-Disable (No PC Required — Recommended)**
   - Hold the Power button to force-reboot, then **hold or repeatedly press [Volume Down]** as the screen lights up until Android boots into **Safe Mode**.
   - KernelSU / APatch / Magisk automatically writes `disable` flags for all modules and skips `post-fs-data.sh` in Safe Mode.
   - Open your Root Manager on the desktop, keep the module disabled or uninstall it, and reboot normally.
2. **Method 2: Early-Boot ADB One-Liner (Supports Log Capture & Config Preservation)**
   - If USB Debugging is authorized on your PC, connect the device during early boot and run:
     ```bash
     # (Optional) Save RAM diagnostic log before disabling for issue reporting
     adb wait-for-device shell su -c "cat /dev/bootvine.log" > bootvine.log

     # Option A: Create disable flag and stop overlay immediately (preserves module & config.toml)
     adb wait-for-device shell su -c "touch /data/adb/modules/bootvine/disable && pkill -f bootvine"

     # Option B: Disable cold-boot autostart only (keeps WebUI / Action desktop preview available)
     adb wait-for-device shell su -c "sed -i 's/enabled-on-boot = true/enabled-on-boot = false/' /data/adb/modules/bootvine/config.toml && pkill -f bootvine"
     ```
3. **Method 3: Custom Recovery (TWRP / OrangeFox) or Manager Bootloop Protection**
   - Boot into TWRP / OrangeFox, decrypt `/data`, and delete `/data/adb/modules/bootvine` (or create an empty file `/data/adb/modules/bootvine/disable`).
   - KernelSU variants with built-in bootloop protection also disable modules automatically after consecutive forced reboots.
4. **Routine Uninstallation & Zero-Residue Guarantee**
   - Tap **Uninstall** on the module card in your Root Manager and reboot.
   - All settings live inside `/data/adb/modules/bootvine/` and all runtime logs stay in RAM (`/dev/bootvine.log`), leaving **zero residual files** on `/data`.
