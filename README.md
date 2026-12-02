# Bootvine for Android

[![CI](https://github.com/HoneyWhiteCloud/Bootvine-for-Android/actions/workflows/ci.yml/badge.svg)](https://github.com/HoneyWhiteCloud/Bootvine-for-Android/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/HoneyWhiteCloud/Bootvine-for-Android?include_prereleases&label=Release)](https://github.com/HoneyWhiteCloud/Bootvine-for-Android/releases)
[![License: GPL-3.0-or-later](https://img.shields.io/badge/License-GPL--3.0--or--later-blue.svg)](./LICENSE)

**语言 / Language**: **简体中文** | [繁體中文 (臺灣)](./README_TW.md) | [English](./README_EN.md)

> 本项目由 Linux（systemd / OpenRC）端结构化开机依赖树可视化工具 **[bootvine](https://codeberg.org/wvhulle/bootvine#bootvine)**（`https://codeberg.org/wvhulle/bootvine#bootvine`）改写与移植而来，面向 **Android 10–17（GKI 2.0 / KernelSU / BakaSU / SukiSU / APatch / Magisk）** 环境重写了多厂商事件采集、三档自适应依赖树合成、`SurfaceFlinger` 原生画布宿主以及 **Material Design 3 动态取色 WebUI**。

不同于传统将 `logcat` / `dmesg` 文本逐行滚屏输出的开机日志工具（如 `LiveBoot`），**Bootvine for Android** 复用了上游 `bootvine-screen` 终端渲染状态机，在 Android `SurfaceFlinger` 顶层创建纯黑（`#000000` OLED 真黑，或可调半透明）画布取代原厂开机动画，实时呈现**双阶段启动里程碑、动态折叠的有向等待服务树（Waiting Tree）、异常退出诊断面板（Failure Panel）以及底部最慢任务耗时时间轴（Timeline）**。

---

## 运行效果展示

<!-- 将实机截图或 GIF 动图放入 docs/assets/ 后，取消下方 <img> 标签注释即可直接渲染展示 -->

| 冷启动双阶段依赖树画布 | MD3 莫奈取色 WebUI 兼容性看板 | 7 套真彩预设与实时终端预览 |
| :---: | :---: | :---: |
| <!-- <img src="./docs/assets/boot-canvas.png" width="260" alt="Bootvine 冷启动依赖树画布" /> --><br/>*`docs/assets/boot-canvas.png`*<br/>OLED 纯黑顶层画布 · 动态折叠等待树 · 底部慢任务耗时轴 | <!-- <img src="./docs/assets/webui-compat.png" width="260" alt="MD3 WebUI 兼容性检测看板" /> --><br/>*`docs/assets/webui-compat.png`*<br/>13 项系统/内核/机型探针评估 · 一键复制诊断报告 | <!-- <img src="./docs/assets/webui-themes.png" width="260" alt="MD3 WebUI 主题与画布参数调优" /> --><br/>*`docs/assets/webui-themes.png`*<br/>莫奈动态壁纸取色 · 挖孔安全边距 · 免重启全屏回放 |

---

## 核心特性

- **原汁原味的结构化视图 + 直屏/宽屏自适应排版**：
  - 保留顶部设备/系统/内核 Powerline 信息栏、Stage 1（Native Init）与 Stage 2（Android Framework BootPhases）阶段汇总、有向依赖树、失败原因追踪与底部耗时条形图；
  - **直屏手机专项优化**：在常规竖屏直板手机（默认 `68` 列）上自动启用**精简双列树布局**（仅保留服务树与耗时计时，防止桌面端四列挤压截断服务名）与顶栏胶囊防截断裁剪；在折叠大屏展开态与平板宽屏（`≥ 92` 列）上自动解锁完整多列表格。
- **Material Design 3（MD3）莫奈动态取色 WebUI + 多语言支持（i18n）**：
  - 在 KernelSU / BakaSU / SukiSU / APatch / MMRL 管理器中直接打开模块 **WebUI**，自动接入管理器动态色板或提取当前 Android 系统壁纸主色生成全套 **MD3 莫奈（Monet）深浅色调**，并支持手动拾色器与深色/浅色模式切换；
  - **内置完整 i18n（简体中文 / 繁體中文 / English）**：自动跟随系统语言并支持手动实时切换；
  - **兼容性检测看板**：直观展示当前设备的 **实际生效运行版本 vs 硬件最高支持规格（完整版 / 进阶版 / 基础版）**、13 项系统/内核/机型探针就绪状态，支持**一键复制测试反馈报告**；
  - **全参数可视化调节**：内置 7 套开机画布主题预设（含实时迷你终端预览）、字号列数缩放、单双列布局策略、挖孔/曲面安全边距、纯黑/半透明背景遮罩、退场淡出时长、FPS 帧率、预览倍速、数据源独立开关、子面板裁剪以及 `/dev/bootvine.log` 内存诊断日志查看器与顶栏一键全屏预览。
- **安装前期特性预检、语言自适应与音量键确认**：
  - 刷入模块释放文件前自动识别手机系统语言（简中 / 繁中 / 英文），以适配直屏窄终端的单列格式扫描并输出 CPU 架构、Android API、屏幕分辨率、内核特性与机型探针支持情况，给出 **【完整版】/【进阶版】/【基础版】** 评估结论；
  - 交互确认：**【音量+】同意安装**（覆盖升级时自动保留用户已有 `config.toml` 配置），**【音量-】取消退出**，**30 秒超时未按键自动中止退出**。
- **跨品牌多厂商探针与三档无感降级**：
  - 原生内置 **一加/OPPO/Realme `/proc/phoenix`**、**联发科/小米/Redmi/vivo/荣耀 `/proc/bootprof`**、**高通 `/sys/kernel/boot_kpi/kpi_values`** 以及 **跨品牌 AOSP `events` 缓冲区 `boot_progress_*` 毫秒埋点**；
  - 自动按设备环境在 **完整版（全量探针 + 包扫描嵌套） -> 进阶版（标准双阶段流） -> 基础版（极端无日志内核下基于 `ro.boottime.*` 与属性展示基础进度）** 之间无感降级，绝不报错或黑屏卡死。
- **动态多分辨率自适应（告别画面突变放大）**：
  - 多级硬件分辨率探测链路（`SurfaceControl.getDynamicDisplayInfo` -> `DisplayToken` -> `dumpsys SurfaceFlinger` -> 内核 `/sys/class/drm/*/modes` -> `cmd window size`），每 2 帧实时感知开机中途分辨率切换（如 2K 面板切 FHD+ 省电模式），动态重设 `BLASTBufferQueue` 并等比矢量缩放，全程字号与边距严丝合缝；同时兼容 Android 10–12 传统 `Surface` 图层回退。
- **双模式零常驻 & 纯净免挂载隐蔽设计**：
  - 冷启动到达 `sys.boot_completed=1` 后执行余弦 Alpha 硬件平滑淡出并彻底退出进程（**开机完成后零后台常驻**）；桌面随时可点 **运行（Action）** 或在 WebUI 点击 **预览** 免重启回放；
  - 保留 `skip_mount`（**零系统分区挂载**）、**零 SELinux 策略污染**（保持 `Enforcing`）、**零 `/data` 落盘日志残留**（仅写内存 `/dev/bootvine.log`），工作区强制纯安全 Rust（`#![forbid(unsafe_code)]` + `clippy::pedantic`）。

---

## 系统架构与目录结构

```mermaid
flowchart LR
    subgraph Sources["多源启动事件流 (自动降级)"]
        KMSG["/dev/kmsg & dmesg<br/>(init 服务 / KernelSU)"]
        VENDOR["/proc/phoenix · /proc/bootprof<br/>boot_kpi · boot_progress_*"]
        PROP["getprop & ro.boottime.*<br/>(守护进程时间戳 / 基础版兜底)"]
        LOG["logcat -v monotonic<br/>(BootPhase / SystemServerTiming)"]
    end

    subgraph Daemon["bootvine-android (纯安全 Rust, ARM64 API 29+)"]
        PROBE["CompatProbe 多语言预检<br/>(完整版 / 进阶版 / 基础版)"]
        SYN["AndroidBootSynthesizer<br/>双阶段有向等待树合成"]
        VIEW["bootvine-screen::BootView<br/>直屏双列 / 宽屏多列渲染"]
        DIFF["BVF1 二进制脏格差分编码"]
    end

    subgraph Host["bootvine-surface.jar & MD3 WebUI"]
        BLAST["SurfaceHost (BLAST / Legacy)<br/>原生动态分辨率 + 余弦淡出"]
        WEBUI["MD3 + Monet WebUI (webroot/)<br/>简/繁/英 i18n · 兼容性报告 · 参数调优"]
    end

    KMSG --> SYN
    VENDOR --> SYN
    PROP --> SYN
    LOG --> SYN
    SYN --> VIEW --> DIFF -- "stdin 管道" --> BLAST
    WEBUI <-- "probe-json / config.toml" --> PROBE
```

| 目录 / 文件 | 说明 |
| :--- | :--- |
| `bootvine-android/` | Android 核心守护进程与兼容性探针引擎（纯安全 Rust）：负责多源启动日志解析、多厂商探针合成、三档版本评估（`probe` / `probe-json`）、扩展配置解析及 `SurfaceHost` 调度 |
| `android-surface-host/` | 独立 `app_process` 画布宿主（`bootvine.SurfaceHost`）：支持 Android 10–17 顶层图层创建、多源原生分辨率实时追踪、背景透明度控制与退场平滑淡出 |
| `bootvine-screen/` | 源自上游 `bootvine` 的无副作用状态机与 TUI 视图渲染核心（扩展了面板裁剪与直屏精简双列模式） |
| `packaging/ksu-module/` | 免挂载通用刷入包模板：含多语言窄屏预检 `customize.sh`、MD3 动态取色 `webroot/`（`index.html` / `styles.css` / `i18n.js` / `app.js`）、`module.prop`（含 `updateJson`）、`config.toml`、`post-fs-data.sh`、`action.sh` |
| `scripts/` | 自动化 `javac`/`d8` 编译、`clippy` 零警告门禁、全量单元测试、多架构（`arm64-v8a` / `armeabi-v7a` / `x86_64` / `x86`）交叉编译、模块 ZIP 打包及 `update.json` 自动同步脚本 |
| `update.json` / `CHANGELOG.md` | KernelSU / BakaSU / SukiSU / APatch / Magisk 管理器在线检测更新清单与更新日志（配合 `.github/workflows/sync-update-json.yml` 在每次 GitHub Release 发布时自动同步） |

---

## 兼容性矩阵与三档运行规格

已在 **Android 10、12、13、16、17（SDK 29–37，含 OnePlus 13 ColorOS 16、HyperOS 4.0、16KB 页大小镜像及 AndVM 虚拟化容器环境）** 完成实机与虚拟环境验证。

### 1. 环境支持矩阵（Support Matrix）

| 维度 | 支持范围 | 兼容细节与说明 |
| :--- | :--- | :--- |
| **Android 版本** | **Android 10 – Android 17**（API `29` – `37`） | Android 13–17 采用 `BLASTBufferQueue`（含 Android 17 两步初始化兼容）；Android 10–12 自动回退至传统 `Surface` 图层 |
| **处理器架构** | `arm64-v8a` · `armeabi-v7a` · `x86_64` · `x86` | Release 同时提供各 ABI 独立精简包与 `universal` 四合一通用包，自动匹配 64/32 位 `app_process` |
| **内存页大小** | `4KB` 与 `16KB`（`ps16k`） | `arm64-v8a` 与 `x86_64` 二进制默认启用 `16KB`（`0x4000`）ELF 段对齐链接，原生兼容 Android 15–17 大页内核 |
| **Root 方案** | **KernelSU**（含 Next / BakaSU / SukiSU）· **APatch** · **Magisk**（Official / Alpha / Kitsune） | 全程采用 `skip_mount` 免挂载与 SELinux `Enforcing` 零策略污染设计 |
| **WebUI 容器** | KernelSU 系 / APatch 内置 WebUI · **MMRL** · **KsuWebUIStandalone** | Magisk 用户安装开源 WebUI 独立宿主或 MMRL 即可同样使用完整 MD3 莫奈配置界面 |
| **核心运行依赖** | `SurfaceFlinger` + `app_process` + `getprop` | 硬性依赖仅需基础 Android 图形框架；若内核禁用 `/dev/kmsg` 或裁剪 `logd`，自动降级至基础版运行 |

### 2. 自动评估的三档运行规格

| 运行版本 | 判定条件 | 画面与功能表现 |
| :--- | :--- | :--- |
| **完整版（Full Edition）** | `/dev/kmsg`（含 `PRINTK_TIME` 时间戳）可读 **+** `logcat -v monotonic` 正常 **+** 至少命中一项阶段探针（OPlus `/proc/phoenix`、MTK/小米/vivo `/proc/bootprof`、高通 `boot_kpi` 或 AOSP `boot_progress_*`） | 双阶段全精度等待树：包含分区挂载、检盘、KSU/Root 模块树、Zygote 预加载、嵌套在 `PackageManagerService` 下的包扫描、异常退出诊断面板及最慢任务耗时时间轴 |
| **进阶版（Advanced Edition）** | 具备 `/dev/kmsg` 或 `logcat -v monotonic` 至少一路实时日志流，但部分内核/阶段探针未开启（或在 WebUI 中手动关闭了厂商探针） | 缺失探针自动无感隐藏，依靠通用内核/框架日志与 `ro.boottime.*` 渲染可用的服务等待树、异常面板与慢任务时间轴 |
| **基础版（Basic Edition）** | 内核关闭了 `CONFIG_PRINTK`（或 `printk.devkmsg=off`）**且** ROM 禁用了 `logd` 日志流（或在 WebUI 手动指定基础版） | 最基础结构化展示：呈现顶部设备/ROM/内核信息栏、`ro.boottime.*` 核心守护进程启动时间轴、基础阶段切换与进桌面平滑淡出 |

### 3. 自编译内核推荐配置清单（`defconfig` Checklist）

如果你为设备自行编译内核并希望解锁 **完整版** 全部监控细节，请确保开启以下配置：

```kconfig
# --- 1. 核心日志、单调时钟与虚拟文件系统（完整版推荐开启） ---
CONFIG_PRINTK=y
CONFIG_PRINTK_TIME=y
CONFIG_POSIX_TIMERS=y
CONFIG_PROC_FS=y
CONFIG_TMPFS=y
CONFIG_TMPFS_XATTR=y
# 注意：cmdline 切勿传入 printk.devkmsg=off

# --- 2. KernelSU / BakaSU 早期钩子（使用 KSU 系方案时） ---
CONFIG_KSU=y
# Kprobe 钩子方案：
CONFIG_KPROBES=y
CONFIG_KALLSYMS=y
# 或手动系统调用钩子方案：
# CONFIG_KSU_MANUAL_HOOK=y

# --- 3. GKI 2.0 外部模块兼容（保持 KMI 符号 ABI 稳定以正常加载显示与厂商探针 ko） ---
CONFIG_MODULES=y
CONFIG_MODVERSIONS=y
```

---

## 编译构建指南

### 1. 环境准备

- **Rust 工具链**：按仓库根目录 `rust-toolchain.toml` 安装对应 `nightly` 工具链，并添加 `clippy` 与 Android ARM64 目标：
  ```bash
  rustup target add aarch64-linux-android
  rustup component add clippy rustfmt
  ```
- **JDK**：JDK 11 或更高版本（`javac --release 11`）。
- **Android SDK & NDK**：
  - `platforms/android-36/android.jar`
  - `build-tools/36.0.0/d8`（`--min-api 29`）
  - `ndk/28.2.13676358`（链接目标 `aarch64-linux-android29`，最低 API 级别为 29）
- **等宽图标字体（Nerd Font）**：
  将开源 [JetBrainsMono Nerd Font](https://github.com/ryanoasis/nerd-fonts/releases)（OFL-1.1 协议）中的 `JetBrainsMonoNerdFontMono-Regular.ttf` 放置于：
  ```text
  packaging/ksu-module/fonts/bootvine-mono.ttf
  ```

### 2. 一键检查、测试与打包

- **Windows（PowerShell + WSL2 协同构建）**：
  ```powershell
  powershell -ExecutionPolicy Bypass -File .\scripts\build-android-module.ps1
  ```
- **Linux / CI 环境**：
  运行辅助脚本自动拉取开源字体并编译 `SurfaceHost` DEX，随后执行全架构构建与打包：
  ```bash
  bash ./scripts/prepare-ci-assets.sh
  bash ./scripts/build-android-module.sh
  ```

构建流水线会依次执行 `SurfaceHost` DEX 编译、`cargo clippy -- -D warnings` 零警告静态门禁、全量单元测试、四大主流 ABI（`arm64-v8a`、`armeabi-v7a`、`x86_64`、`x86`）Release LTO 编译，并在 `dist/` 输出各架构独立包与 `universal.zip` 四合一通用刷入包及 SHA-256 校验文件。

---

## 刷入、WebUI 配置与诊断

1. **刷入、音量键确认与在线检测更新**：
   - 在 KernelSU / BakaSU / SukiSU / APatch / Magisk 管理器中选择模块 ZIP；
   - 查看屏幕输出的本机特性检测清单与运行版本评级，在 **30 秒内按【音量+】确认安装**（或按【音量-】退出）；
   - 模块内置 `updateJson` 在线更新源，后续在管理器模块页下拉刷新即可自动检测 GitHub 最新版本、预览更新日志并一键覆盖升级（自动保留已有 `config.toml` 配置）。
2. **使用内置 MD3 WebUI 调整参数**：
   - 安装后在管理器模块卡片点击 **WebUI**，即可切换语言（简中 / 繁中 / 英文）、切换莫奈动态主题色、查看兼容性报告并可视化调整所有画布与探针参数；点击顶栏 **预览** 或模块卡片 **运行（Action）** 可随时免重启全屏回放。
3. **配置文件参考（`/data/adb/modules/bootvine/config.toml`）**：
   ```toml
   [timing]
   keep-finished-units-for = "1600ms"
   hide-runs-shorter-than = "250ms"
   keep-final-frame-for = "2s"
   wait-for-display-manager = "5s"

   [android]
   enabled-on-boot = true
   edition-mode = "auto"          # "auto" | "full" | "advanced" | "basic"
   fps = 60
   preview-speed = 2.5
   max-live-seconds = 90
   sf-wait-seconds = 35
   enable-kmsg = true
   enable-logcat = true
   enable-vendor-probe = true
   show-root-modules = true
   hide-kernel-suffix = true
   custom-host = ""
   custom-system = ""
   extra-daemons = []
   ignored-failures = ["wifisar", "catSuspendMode", "dump_mem_info"]

   [display]
   theme = "tokyo-night"          # 7 套内置真彩预设
   columns = 68                   # 48..=116，直屏推荐 62~72
   column-layout = "auto"         # "auto" (直屏精简双列/宽屏多列) | "compact" | "multi"
   pad-top = 0
   pad-bottom = 0
   pad-x = 0
   line-height-percent = 104
   nerd-icons = "auto"            # "auto" | "always" | "never"
   bg-opacity = 100
   fade-out-ms = 420

   [panels]
   show-timeline = true
   max-timeline-runs = 5
   show-failures = true
   ```
4. **运行期内存诊断日志**：
   - 可直接在 **WebUI -> 日志配置** 标签页查看，或通过终端读取（断电自动清空）：
     ```bash
     adb shell su -c "cat /dev/bootvine.log"
     ```

---

## 卡开机救砖与卸载恢复指南

本模块采用 **`skip_mount` 纯免挂载设计**（不挂载或修改 `/system`、`/vendor`、`/product` 任何分区文件，也不注入持久 SELinux 策略），且守护进程内置 `sf-wait-seconds`（默认 35 秒）与 `max-live-seconds`（默认 90 秒）硬超时自动退出保护。万一在极端魔改 ROM 或测试分支上遇到开机黑屏、图层未正常销毁或卡第一屏，可任选以下方式无损恢复：

1. **方式一：按键进入 Android 安全模式自动停用（无需电脑，首选）**
   - 长按电源键强制重启，在亮屏进入第一屏/开机阶段时**长按或连续点按【音量-】键**直至进入系统 **安全模式（Safe Mode）**；
   - KernelSU / APatch / Magisk 检测到安全模式会自动为所有模块写入 `disable` 停用标记并跳过 `post-fs-data.sh`；
   - 进入桌面后打开 Root 管理器，保持模块关闭或直接卸载，再次正常重启即可。
2. **方式二：早期 ADB 命令行一键停用（支持提取日志与保留配置）**
   - 若设备已开启 USB 调试且电脑已授权，可在手机刚重启亮屏时连接电脑执行：
     ```bash
     # （可选）停用前先导出内存诊断日志以便提交 Issue
     adb wait-for-device shell su -c "cat /dev/bootvine.log" > bootvine.log

     # 方案 A：创建 disable 标记立即停用模块并结束画布进程（保留已安装的模块与配置）
     adb wait-for-device shell su -c "touch /data/adb/modules/bootvine/disable && pkill -f bootvine"

     # 方案 B：仅关闭冷启动自启（后续进桌面仍可通过 WebUI / Action 手动预览调试）
     adb wait-for-device shell su -c "sed -i 's/enabled-on-boot = true/enabled-on-boot = false/' /data/adb/modules/bootvine/config.toml && pkill -f bootvine"
     ```
3. **方式三：通过自定义 Recovery（TWRP / OrangeFox）或管理器救砖保护移除**
   - 重启进入 TWRP / OrangeFox 并解密 `/data` 分区后，在「高级 -> 文件管理」或终端中删除 `/data/adb/modules/bootvine` 目录（或在该目录下新建空文件 `disable`）；
   - 使用 KernelSU 系方案的用户若开启了内置 `bootloop` 防护，连续强制重启达到阈值后也会自动停用模块。
4. **常规卸载与零残留说明**
   - 日常卸载只需在 Root 管理器模块卡片点击 **卸载（Uninstall）** 并重启设备；
   - 模块所有配置文件均收敛于 `/data/adb/modules/bootvine/` 目录内，运行期日志仅写入内存文件系统 `/dev/bootvine.log`，卸载重启后 `/data` 分区**零残留文件**。

---

## 致谢与开源协议

- Android 端移植、多厂商探针与 MD3 WebUI 作者：**HoneyWhiteCloud**。
- 特别致谢 **Gemini 4 Carbon**（Google DeepMind Antigravity）在架构移植、跨版本底层调试与工程实现中的深度协作支持。
- 本项目改写自 [wvhulle/bootvine](https://codeberg.org/wvhulle/bootvine#bootvine)（`https://codeberg.org/wvhulle/bootvine#bootvine`），复用了其 `bootvine-screen` 终端视图渲染状态机设计，特此致谢原作者。
- 本项目遵循与上游一致的 **[GPL-3.0-or-later](./LICENSE)** 开源许可证发布。
