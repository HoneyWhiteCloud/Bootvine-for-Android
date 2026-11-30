# Bootvine for Android

**语言 / Language**: **简体中文** | [English](./README_EN.md)

> 本项目由 Linux（systemd / OpenRC）端结构化开机依赖树可视化工具 **[bootvine](https://codeberg.org/wvhulle/bootvine#bootvine)**（`https://codeberg.org/wvhulle/bootvine#bootvine`）改写与移植而来，面向 **Android（GKI 2.0 / KernelSU / BakaSU / Magisk）** 环境重写了底层事件采集、依赖树合成与 `SurfaceFlinger` 原生画布渲染链路。

不同于传统将 `logcat` / `dmesg` 文本逐行滚屏输出的开机日志工具（如 `LiveBoot`），**Bootvine for Android** 100% 复用了上游 `bootvine-screen` 终端渲染状态机，在 Android `SurfaceFlinger` 顶层创建纯黑（`#000000` OLED 真黑）`BLAST` 画布取代原厂开机动画，实时呈现**双阶段启动里程碑、动态折叠的有向等待服务树（Waiting Tree）、异常退出诊断面板（Failure Panel）以及底部最慢任务耗时时间轴（Timeline）**。

---

## 核心特性

- **原汁原味的结构化视图**：保留顶部设备/系统/内核 Powerline 信息栏、Stage 1（Native Init）与 Stage 2（Android Framework BootPhases）阶段汇总、有向依赖树、失败原因追踪与底部耗时条形图，支持 Tokyo Night 24-bit 真彩与 Nerd Font 图标。
- **双模式运行**：
  - **冷启动实时模式（`--mode live`）**：由 `post-fs-data.sh` 在开机极早期（约 `4.5s`）拉起，实时聚合内核与系统框架事件上屏；到达 `sys.boot_completed=1` 并保持汇总帧 `2s` 后，执行 **`420ms` 硬件级余弦平滑 Alpha 淡出**，自动销毁图层并彻底退出进程（**开机完成后零后台常驻**）。
  - **桌面免重启预览模式（`--mode preview`）**：点击 KernelSU / BakaSU / ReSukiSU 管理器模块卡片上的 **运行（Action）** 按钮，即可按 `2.5x` 倍速回放本机最近一次真实冷启动时间树（约 9 秒），淡出后退回桌面。
- **动态双分辨率自适应（告别画面突变放大）**：针对旗舰机（2K 物理面板日常开启 FHD+ 省电分辨率）冷启动前半程跑在 `1440×3168`、进桌面前切至 `1080×2376` 的特性，每 2 帧（`~32ms`）实时感知显示模式切换，通过 `BLASTBufferQueue.update` 原生重设缓冲区尺寸并配合 Skia 矢量等比栅格化，确保全程视觉字号与边距严丝合缝，不会像 `LiveBoot` 那样中途突然放大裁边。
- **纯净免挂载与高隐蔽性**：
  - 保留 `skip_mount`，**零系统分区挂载**（无 OverlayFS / Magic Mount 痕迹，不触碰 `/system`、`/vendor`、`/product`）；
  - **零 SELinux 策略污染**（不含 `sepolicy.rule`，不调用 `magiskpolicy` / `ksud sepolicy`，保持 `SELinux = Enforcing`）；
  - **零落盘残留**：运行期诊断日志仅输出至内存 `tmpfs`（`/dev/bootvine.log`），断电重启自动清空，不污染 `/data`；
  - **纯安全 Rust 实现**：工作区强制 `#![forbid(unsafe_code)]` 与严格 `clippy::pedantic` 静态门禁。

---

## 系统架构与目录结构

```mermaid
flowchart LR
    subgraph Sources["多源启动事件流"]
        KMSG["/dev/kmsg & dmesg<br/>(init 服务 / KernelSU)"]
        PHX["/proc/phoenix<br/>(OPlus 阶段毫秒埋点, 可选)"]
        PROP["ro.boottime.*<br/>(原生守护进程启动时刻)"]
        LOG["logcat -v monotonic<br/>(BootPhase / SystemServerTiming)"]
    end

    subgraph Daemon["bootvine-android (纯安全 Rust, ARM64 原生)"]
        SYN["AndroidBootSynthesizer<br/>双阶段有向等待树合成"]
        VIEW["bootvine-screen::BootView<br/>60fps 离屏终端矩阵渲染"]
        DIFF["BVF1 二进制脏格差分编码"]
    end

    subgraph Host["bootvine-surface.jar (独立 app_process)"]
        FONT["Typeface 系统字体表初始化<br/>+ Nerd Font 矢量绘制"]
        BLAST["SurfaceControl (FX_SURFACE_BLAST)<br/>+ BLASTBufferQueue 动态分辨率"]
        FADE["420ms 余弦 Alpha 硬件淡出"]
    end

    KMSG --> SYN
    PHX --> SYN
    PROP --> SYN
    LOG --> SYN
    SYN --> VIEW --> DIFF -- "stdin 管道" --> FONT --> BLAST --> FADE
```

| 目录 / 文件 | 说明 |
| :--- | :--- |
| `bootvine-android/` | Android 核心守护进程（纯安全 Rust）：负责多源启动日志解析、两阶段有向等待树合成、`BVF1` 差分帧编码以及 `SurfaceHost` 生命周期管理 |
| `android-surface-host/` | 独立 `app_process` 画布宿主（`bootvine.SurfaceHost`）：通过 `SurfaceControl` + `BLASTBufferQueue` 创建顶层纯黑图层、处理动态分辨率切换与退场平滑淡出 |
| `bootvine-screen/` | 源自上游 `bootvine` 的无副作用状态机与 TUI 视图渲染核心（保持零侵入复用） |
| `packaging/ksu-module/` | 免挂载 KernelSU / BakaSU / Magisk 通用刷入包模板（`module.prop`、`config.toml`、`post-fs-data.sh`、`action.sh`） |
| `scripts/` | 自动化静态检查、单元测试、ARM64 交叉编译与模块 ZIP 打包脚本 |

---

## 当前版本依赖的内核特性与机型特性详解

当前版本（`v0.1.2`）的首发基准实测环境为 **OnePlus 13（`CPH2653`，骁龙 8 Elite `sm8750`）/ ColorOS 16（Android 16，SDK 36）/ 自编译 Linux `6.6.144-android15` GKI 内核（BakaSU + SUSFS）**。

为了方便开发者评估兼容性或移植到其他设备，以下将本项目用到的底层机制严格拆分为 **Linux/Android 通用内核特性**、**Root 框架内核特性** 与 **一加 / ColorOS 机型专属特性** 三部分说明。

### 一、用到的内核特性（Kernel Features）

#### 1. 内核打印环与微秒级时间戳（`/dev/kmsg`）
- **作用**：`bootvine-android` 在 `post-fs-data` 极早期直接以 `O_RDONLY | O_NONBLOCK` 回溯并持续监听 `/dev/kmsg`。Android 一号进程 `init` 的阶段切换（`init second stage started`、`processing action (post-fs-data)`）、原生守护进程启停与退出码（`init: starting service '...'`、`Service '...' exited with status ... took ... seconds`）以及 `KernelSU` 的初始化埋点均来自 `/dev/kmsg`。
- **关联内核配置**：
  - `CONFIG_PRINTK=y`（**必选**）
  - `CONFIG_PRINTK_TIME=y`（**必选**，提供 `dmesg` / `kmsg` 单调时间戳）
  - `CONFIG_PRINTK_CALLER=y`（推荐，GKI 默认开启）
  - 内核启动参数 / sysctl 未设置 `printk.devkmsg=off`（Android 默认允许 root 进程无速率限制读取 `/dev/kmsg`）。

#### 2. POSIX 单调时钟（`CLOCK_MONOTONIC`）
- **作用**：`monotonic_clock.rs` 通过 `clock_gettime(CLOCK_MONOTONIC)` 驱动 60fps 帧循环，并将 `/dev/kmsg`（微秒）、`/proc/phoenix`（毫秒）、`ro.boottime.*`（纳秒）与 `logcat -v monotonic`（秒.毫秒）全部对齐到同一单调时间零点，避免系统挂钟跳变（NTP 校时）破坏耗时计算。
- **关联内核配置**：
  - `CONFIG_POSIX_TIMERS=y`（**必选**，Linux/Android 标准开启）

#### 3. 虚拟文件系统（`procfs` 与 `tmpfs`）
- **作用**：读取 `/proc/phoenix` 阶段状态；将运行期日志写入内存文件系统 `/dev/bootvine.log` 实现 `/data` 零落盘写入。
- **关联内核配置**：
  - `CONFIG_PROC_FS=y`（**必选**）
  - `CONFIG_TMPFS=y`、`CONFIG_TMPFS_XATTR=y`（**必选**）

#### 4. KernelSU / BakaSU 内核态早期注入钩子
- **作用**：
  1. 在 `init` 执行 `post-fs-data` 阶段时拦截并拉起 `ksud`，由 `ksud` 以 `uid=0`、`u:r:ksu:s0` 上下文执行模块 `post-fs-data.sh`，使 `bootvine-android` 无需打任何 SELinux 补丁即可访问 `/dev/kmsg`、`SurfaceFlinger` Binder 与 `logcat`；
  2. 向 `/dev/kmsg` 输出 `KernelSU: Initialized with driver version: ...` 与 `escape to root for init executing ksud`，供本项目构建 `ksud post-fs-data` 及其子模块树（`mod:<模块名>`）。
- **关联内核配置**（以 KernelSU / BakaSU / SukiSU 编译进内核为例）：
  - `CONFIG_KSU=y`
  - **Kprobe 钩子方案**：`CONFIG_KPROBES=y` + `CONFIG_KALLSYMS=y`（可选 `CONFIG_KALLSYMS_ALL=y`）
  - **或手动系统调用钩子方案（无 Kprobe 开销）**：`CONFIG_KSU_MANUAL_HOOK=y`（或 `CONFIG_KSU_TRACEPOINT_HOOK=y`）
  - **SUSFS 隐藏补丁兼容（可选）**：`CONFIG_KSU_SUSFS=y`（含 `CONFIG_KSU_SUSFS_SUS_MOUNT=y`、`CONFIG_KSU_SUSFS_SUS_PATH=y` 等，本项目因采用 `skip_mount` 免挂载设计，与 SUSFS 100% 兼容且无挂载痕迹）。

#### 5. GKI 2.0 模块化与 KMI ABI 兼容
- **作用**：在 Android 13–16（Linux `5.15` / `6.1` / `6.6`）GKI 2.0 设备上，高通/联发科显示驱动（`msm_drm.ko` 等）以及一加的 **Phoenix 开机监控驱动** 均作为外部内核模块（`.ko`）存放在 `vendor_boot` / `vendor_dlkm` 分区中，而非直接编译进 `boot.img` 的 `Image`。
- **关联内核配置**：
  - `CONFIG_MODULES=y`、`CONFIG_MODVERSIONS=y`（**必选**，且自编译 GKI 内核时不可破坏 KMI 导出符号 CRC，否则 `vendor_dlkm` 模块拒绝加载会导致无显示输出或丢失 `/proc/phoenix`）。

---

### 二、用到的机型与 ROM 专属特性（Device & ROM Specifics）

#### 1. 一加 / OPPO / Realme `Phoenix` 开机监控（`/proc/phoenix`）
- **机制说明**：OPlus 系固件（ColorOS / OxygenOS / RealmeUI）内置了名为 **Phoenix（Theia/DFT）** 的开机黑屏监控子系统，在内核注册 `/proc/phoenix` 节点，按 `<启动毫秒耗时> : <PID>-<进程名> : <阶段宏>` 格式记录从 `init` 挂载分区到桌面就绪的精确埋点：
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
- **在本项目中的用途**：提供 Stage 1 中 `Mount Partitions (fstab)`、`Filesystem Check (vold)`、`SELinux restorecon /data`、`Zygote Class Preload`、`ART Zygote GC Init` 的精确起止耗时，并在 Stage 2 中将 `APK & APEX Package Scan` 精确嵌套到 `PackageManagerService` 节点之下。
- **非一加机型表现**：**可选增强项，缺失时自动无感降级**。当 `/proc/phoenix` 不存在时，`bootvine-android` 会自动依靠标准 AOSP 的 `/dev/kmsg`（`init` 动作与服务）、`ro.boottime.*` 属性以及 `logcat -v monotonic`（`SystemServiceManager` / `SystemServerTiming`）完成两阶段切换与依赖树绘制，不会报错或卡死。

#### 2. ColorOS 量产 `user` 固件的日志裁剪补偿
- **机制说明**：标准 AOSP `userdebug` 固件在 `SystemServerTiming` 中会成对输出 `D` 级开始日志与 `V`（Verbose）级 `... took to complete: Xms` 结束日志；但 ColorOS 16 等量产 `user` 固件屏蔽了大部分 `V` 级日志。
- **适配方式**：`synthesizer.rs` 按线程 ID（`tid`）维护活动步骤表（`open_tid_steps`），当同一线程开始下一个服务或推进 `BootPhase` 时自动闭合上一节点的耗时。该设计同时兼容 `user` 与 `userdebug` 固件。

#### 3. `OplusSurfaceFlinger` 启动时序与省电低分辨率切换（`1440×3168 -> 1080×2376`）
- **机制说明**：
  1. 一加 13 冷启动时，`init.svc.surfaceflinger` 变为 `running` 后，`OplusSurfaceFlinger` 仍需约 `1.48s` 完成硬件合成器初始化与 `layerStack 0` 绑定；`wait_for_surfaceflinger_ready` 专门联合校验了 `service check SurfaceFlinger`（`: found`）与 `bootanim` 状态，防止抢跑建层。
  2. 一加 13 物理面板为 `1440×3168`（2K），若用户在系统设置中启用“标准分辨率（`1080×2376` 省电模式）”，手机冷启动前半程依然以 `1440×3168` 初始化，直到进桌面前由 `DisplayManagerService` 动态切至 `1080×2376`。`SurfaceHost` 通过 `dumpsys SurfaceFlinger --display-id` + `SurfaceControl.getDynamicDisplayInfo(long)` 每 2 帧复查活动模式并调用 `BLASTBufferQueue.update` 动态重设缓冲区，此机制同样适用于任何支持多档分辨率切换的 Android 13–16 机型。

#### 4. 高通骁龙（QTI）关键原生服务关注列表与机型名称映射
- `bootvine-android/src/synthesizer.rs` 的 `NOTABLE_NATIVE_DAEMONS` 除通用 AOSP 服务（`apexd`、`vold`、`servicemanager`、`odsign`、`zygote`、`bootanim`）外，默认收录了高通平台的 `vendor.keymint-qti`、`vendor.qseecomd`、`vendor.qti.hardware.display.composer`。
- `bootvine-android/src/boot_events.rs` 的 `extract_boot_origin` 对 `CPH2653` 做了 `"OnePlus 13 (CPH2653)"` 与 `"ColorOS ..."` 的友好命名美化；其他机型会自动回退读取标准的 `ro.product.model` 与 `ro.build.display.id`。

---

## 移植指南（Porting Guide）

### 1. 如果你需要重新编译内核（Kernel Compilation Checklist）

将本项目移植到自编译内核的机型时，请在内核 `defconfig` 中确保以下配置：

```kconfig
# --- 1. 核心日志与时间接口（必选） ---
CONFIG_PRINTK=y
CONFIG_PRINTK_TIME=y
CONFIG_POSIX_TIMERS=y
CONFIG_PROC_FS=y
CONFIG_TMPFS=y
CONFIG_TMPFS_XATTR=y

# --- 2. KernelSU / BakaSU 早期挂载前钩子（使用 KSU 系 Root 时必选） ---
CONFIG_KSU=y
# 若采用 Kprobe 自动钩子（GKI 通用）：
CONFIG_KPROBES=y
CONFIG_KALLSYMS=y
# 若关闭了 Kprobes，则需打入手动钩子补丁并开启：
# CONFIG_KSU_MANUAL_HOOK=y

# --- 3. GKI 2.0 厂商 DLKM 模块兼容（Android 13+ GKI 内核必选） ---
CONFIG_MODULES=y
CONFIG_MODVERSIONS=y

# --- 4. 非 GKI 旧版一加/OPPO 独体内核（Linux 4.19 / 5.4，可选） ---
# GKI 2.0 机型的 Phoenix 位于 vendor_dlkm 外部 ko 中，无需在 GKI Image 开启此项；
# 仅旧版源码树内置 OPlus 驱动时可确认开启：
# CONFIG_OPLUS_FEATURE_PHOENIX=y
```

> **常见自编译内核踩坑提醒**：
> 1. **切勿为了极致跑分关闭 `CONFIG_PRINTK` 或在 cmdline 传入 `printk.devkmsg=off`**：这会导致 `/dev/kmsg` 无输出，Stage 1 原生服务树将无法实时采集。
> 2. **保持 GKI KMI 符号兼容**：修改 GKI 内核时避免改动核心结构体布局导致 CRC 变化，否则 `vendor_dlkm` 中的显示驱动与厂商监控模块（如 `oplus_bsp_dft_phoenix.ko`）会加载失败。

### 2. 移植到其他品牌 / SoC 机型的代码扩展点

1. **直接刷入即可工作的部分（无需改代码）**：
   - 所有 **Android 13 – Android 16（SDK 33–36，ARM64）** 且使用 **KernelSU / BakaSU / APatch / Magisk** 的设备，现有的 `/dev/kmsg`、`ro.boottime.*`、`logcat -v monotonic`、`BLASTBufferQueue` 画布与退场淡出逻辑均为 AOSP 通用接口，可直接运行。
2. **对接其他厂商的专属开机阶段探针（可选）**：
   - **联发科（MTK）/ 小米 / Redmi / vivo 机型**：内核通常提供 `/proc/bootprof`（内核配置为 `CONFIG_MTK_BOOTPROF=y` 或 `CONFIG_BOOTPROF=y`），格式与 `/proc/phoenix` 高度相似（记录毫秒时间戳与 `BOOT_Animation` / `PMS_Scan` 等事件）。可在 `bootvine-android/src/boot_events.rs` 中仿照 `parse_phoenix_line` 增加 `parse_bootprof_line`。
   - **Pixel / 类原生 AOSP 机型**：可解析 `logcat -b events -v monotonic` 中的标准 `boot_progress_start`、`boot_progress_preload_start`、`boot_progress_system_run`、`boot_progress_pms_start`、`boot_progress_ams_ready` 事件标签。
3. **补充非高通平台的硬件 HAL 守护进程名（可选）**：
   - 在 `bootvine-android/src/synthesizer.rs` 的 `NOTABLE_NATIVE_DAEMONS` 数组中按需加入联发科/三星/Google Tensor 的关键 HAL 名称（例如 `vendor.mediatek.hardware.composer`、`vendor.samsung.hardware.keymint` 等）。
4. **Android 11 / 12（SDK 30–32）旧版本系统适配**：
   - Android 12 及更早版本的 `SurfaceControl` 尚未全面强制使用 `FX_SURFACE_BLAST` + `BLASTBufferQueue`，只需在 `SurfaceHost.java` 的 `createOpaqueTopOverlay` 中回退至旧版 `Builder.setBufferSize(w, h)` + `new Surface(sc)` 即可。

---

## 编译构建指南

### 1. 环境准备

- **Rust 工具链**：按仓库根目录 `rust-toolchain.toml` 安装对应 `nightly` 工具链，并添加 `clippy` 与 Android ARM64 目标：
  ```bash
  rustup target add aarch64-linux-android
  rustup component add clippy rustfmt
  ```
- **JDK**：JDK 11 或更高版本（构建脚本通过 `javac --release 11` 编译字节码）。
- **Android SDK & NDK**：
  - `platforms/android-36/android.jar`
  - `build-tools/36.0.0/d8`（或对应版本 `d8`）
  - `ndk/28.2.13676358`（可通过环境变量 `ANDROID_SDK_ROOT`、`ANDROID_NDK_ROOT` 指定路径）
- **等宽图标字体（Nerd Font）**：
  下载开源 [JetBrainsMono Nerd Font](https://github.com/ryanoasis/nerd-fonts/releases)（OFL-1.1 协议）中的 `JetBrainsMonoNerdFontMono-Regular.ttf`，重命名并放置于：
  ```text
  packaging/ksu-module/fonts/bootvine-mono.ttf
  ```

### 2. 一键检查、测试与打包

- **Windows（PowerShell + WSL2 协同构建）**：
  ```powershell
  powershell -ExecutionPolicy Bypass -File .\scripts\build-android-module.ps1
  ```
- **Linux 环境**：
  先使用 `javac` 与 `d8` 生成 `target/surface-host/bootvine-surface.jar`，随后运行：
  ```bash
  bash ./scripts/build-android-module.sh
  ```

构建流程会自动依次执行：
1. `SurfaceHost.java` -> `bootvine-surface.jar`（DEX 编译）；
2. `cargo clippy -p bootvine-screen -p bootvine-android --all-targets -- -D warnings`（零警告静态门禁）；
3. `cargo test -p bootvine-screen -p bootvine-android`（全量单元测试）；
4. ARM64 Android Release LTO 交叉编译与免挂载模块封装，产物输出至 `dist/bootvine-android-vX.Y.Z-arm64.zip`。

---

## 刷入、配置与调试

1. **刷入与预览**：
   - 在 KernelSU / BakaSU / ReSukiSU / Magisk 管理器中刷入生成的 `bootvine-android-vX.Y.Z-arm64.zip` 并重启手机；
   - 重启过程将自动展示纯黑全屏结构化启动树并在进桌面时平滑淡出；
   - 进入系统后，随时可在管理器模块卡片上点击 **运行（Action）** 免重启回放上次冷启动过程。
2. **自定义显示时长（`/data/adb/modules/bootvine/config.toml`）**：
   ```toml
   [timing]
   keep-finished-units-for = "1600ms"
   hide-runs-shorter-than = "250ms"
   keep-final-frame-for = "2s"
   wait-for-display-manager = "5s"
   ```
3. **运行期诊断日志**：
   - 冷启动期间的关键里程碑与 `SurfaceHost` 状态记录在内存文件 `/dev/bootvine.log` 中（仅在当次开机有效，重启自动清空）：
     ```bash
     adb shell su -c "cat /dev/bootvine.log"
     ```

---

## 致谢与开源协议

- 本项目改写自 [wvhulle/bootvine](https://codeberg.org/wvhulle/bootvine#bootvine)（`https://codeberg.org/wvhulle/bootvine#bootvine`），完整复用了其 `bootvine-screen` 终端视图渲染状态机设计，特此致谢原作者。
- 本项目遵循与上游一致的 **[GPL-3.0-or-later](./LICENSE)** 开源许可证发布。
