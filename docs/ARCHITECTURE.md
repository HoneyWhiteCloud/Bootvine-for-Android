# 核心特性与系统架构

[返回文档导航](./README.md) · [返回仓库首页](../README.md)

---

## 核心特性

- **原汁原味的双套显示风格（`kmscon` / `console`）+ 直屏/宽屏自适应排版**：
  - 基于上游 `bootvine-screen v0.2.0` 完整保留顶部设备/系统/内核信息栏、Stage 1（`Native Init`）与 Stage 2（`Android Framework BootPhases`）阶段汇总、动态折叠的有向等待树（`Waiting Tree`）、异常退出诊断面板（`Failure Panel`）与底部最慢任务耗时条形图（`Timeline`）；
  - **双排版体系一键切换（`[display] style`）**：默认 `kmscon` 模式呈现彩色 Powerline 顶栏丝带、圆角连接树与实线时间轴；`console` 模式则还原上游经典 Linux 内核控制台风格，使用纯文本分隔线、`[√]` 方括号状态标记与 `■` 方块串珠进度条（自动锁定无需 Nerd Font 即可清晰渲染）；
  - **直屏手机专项优化**：在常规竖屏直板手机（默认 `68` 列）上自动启用**精简双列树布局**（仅保留服务树与耗时计时，防止桌面端四列挤压截断服务名）与顶栏胶囊防截断裁剪；在折叠大屏展开态与平板宽屏（`≥ 92` 列）上自动解锁完整多列表格。
- **五大功能分栏 Material Design 3 Expressive 莫奈 WebUI + 多语言（i18n）**：
  - 在 KernelSU / BakaSU / SukiSU / APatch / MMRL 管理器中直接打开模块 **WebUI**，采用 **悬浮胶囊导航栏（Floating Capsule Dock）** 与零重排 `100dvh` 独立滚动工作台（宽屏/折叠屏自动切换左侧悬浮 `NavigationRail` + 双栏等高工作台与双向平滑粘性滚动）；
  - **启动报告与节点耗时溯源（默认首屏）**：自动读取内存快照 `/dev/bootvine-report.json`（或在缺失时由 `--mode report-json --reconstruct` 实时从日志重构），汇总开机总耗时、双阶段耗时拆分与最慢任务排行；支持按关键词/阶段搜索过滤服务节点，点击任意节点可弹出 **时间来源与置信度溯源抽屉**（Exact / Derived / Estimated 与原始日志行）；
  - **真机比例硬件画布实时模拟器（Canvas TUI Simulator）**：在 WebUI「画布主题」页直接按真实设备宽高比渲染整屏 TUI 效果（随参数、配色、`kmscon`/`console` 风格与安全边距高亮实时重绘）；自动过滤并**仅列出当前设备支持的同比例分辨率档位**（`display_modes`），支持跟随真机 / 竖屏 / 横屏切换、`等比适配 / 铺满宽度` 模式（横屏双栏支持双向平滑粘性跟随滑动）以及余弦淡出动画预览（淡出背景优先自动读取 Android 锁屏壁纸，不可用或动态壁纸时默认回退透明棋盘格）；
  - **全站统一的 MD3 Exposed Dropdown Menu、防误触滑块与动态配色**：自动接入管理器动态色板或提取当前 Android 系统壁纸主色生成全套 **MD3 莫奈（Monet）深浅色调**，所有下拉选择框统一使用带主/副双行说明与视口自动翻转的 MD3 弹出菜单，所有数值滑块采用圆点拖动防误触机制（点击滑块条不跳变、竖向滑屏不冲突）并配合底部悬浮 **撤销 / 保存** 配置条；开机画布 `theme = "monet"` 同步从 `settings_secure.xml`（兼容明文 XML 与 Android 12+ `ABX0`）读取壁纸种子色，内置 **7 套经典真彩预设**（`Tokyo Night`、`Catppuccin`、`Gruvbox`、`Nord`、`OLED Mono`、`Phosphor`、`Amber CRT`）与简/繁/英完整 i18n；
  - **兼容性看板、全参数调优与 MD3 路径选择器导出**：直观展示 **实际生效运行规格 vs 硬件最高支持规格（完整版 / 进阶版 / 基础版）** 与 13 项探针状态，支持一键复制测试报告、查看 `/dev/bootvine.log` 并通过内置 **MD3 目录保存选择器**（规避 Android 16 WebView `AbortError`）一键导出完整诊断日志。
- **安装前期特性预检、语言自适应与无感覆盖升级**：
  - 刷入模块释放文件前自动识别手机系统语言（简中 / 繁中 / 英文），以适配窄屏终端的单列格式扫描 CPU 架构、多源 Android SDK（防御 `getprop` 隐私伪装）、屏幕分辨率、内核特性与机型探针，给出 **【完整版】/【进阶版】/【基础版】** 评估结论；
  - **首次刷入交互确认**：**【音量+】同意安装**，**【音量-】取消退出**，**30 秒超时自动中止**；**覆盖升级时自动免按键放行并保留用户已有 `config.toml` 配置**。
- **跨品牌多厂商探针与三档无感降级**：
  - 原生内置 **一加/OPPO/Realme `/proc/phoenix`**、**联发科/小米/Redmi/vivo/荣耀 `/proc/bootprof`**、**高通 `/sys/kernel/boot_kpi/kpi_values`** 以及 **跨品牌 AOSP `events` 缓冲区 `boot_progress_*` 毫秒埋点**；
  - 自动按设备环境在 **完整版（全量探针 + 包扫描嵌套） -> 进阶版（标准双阶段流） -> 基础版（极端无日志内核下基于 `ro.boottime.*` 与属性展示基础进度）** 之间无感降级，绝不报错或黑屏卡死。
- **动态多分辨率自适应（告别画面突变放大）**：
  - 多级硬件分辨率探测链路（`SurfaceControl.getDynamicDisplayInfo` -> `DisplayToken` -> `dumpsys SurfaceFlinger` -> 内核 `/sys/class/drm/*/modes` -> `cmd window size`），每 2 帧实时感知开机中途分辨率切换（如 2K 面板切 FHD+ 省电模式），动态重设 `BLASTBufferQueue` 并等比矢量缩放，全程字号与边距严丝合缝；同时兼容 Android 10–12 传统 `Surface` 图层回退与双宽字符（CJK）跨格居中绘制。
- **双模式零常驻 & 纯净免挂载隐蔽设计**：
  - 冷启动到达 `sys.boot_completed=1` 后执行余弦 Alpha 硬件平滑淡出并彻底退出进程（**开机完成后零后台常驻**）；进入桌面后随时可点管理器 **运行（Action）** 或 WebUI **预览** 免重启全屏回放；
  - 严格采用 `skip_mount`（**零系统分区挂载**）、**零 SELinux 策略污染**（保持 `Enforcing`）、**零 `/data` 落盘日志残留**（仅写内存 `/dev/bootvine.log`），工作区强制纯安全 Rust（`#![forbid(unsafe_code)]` + `clippy::pedantic`）。

---

## 系统架构数据流

```mermaid
flowchart LR
    subgraph Sources["多源启动事件流 (自动降级)"]
        KMSG["/dev/kmsg & dmesg<br/>(init 服务 / KernelSU)"]
        VENDOR["/proc/phoenix · /proc/bootprof<br/>boot_kpi · boot_progress_*"]
        PROP["getprop & build.prop & ro.boottime.*<br/>(守护进程时间戳 / 基础版兜底)"]
        LOG["logcat -v monotonic<br/>(BootPhase / SystemServerTiming)"]
    end

    subgraph Daemon["bootvine-android (纯安全 Rust, API 29+)"]
        PROBE["CompatProbe 多语言预检<br/>(完整版 / 进阶版 / 基础版 · display_modes)"]
        SYN["AndroidBootSynthesizer<br/>双阶段有向等待树合成"]
        REPORT["BootReport 快照与溯源<br/>(/dev/bootvine-report.json)"]
        VIEW["bootvine-screen v0.2.0::BootView<br/>(kmscon/console · 双列/多列)"]
        DIFF["BVF1 二进制脏格差分编码"]
    end

    subgraph Host["bootvine-surface.jar & MD3 WebUI"]
        BLAST["SurfaceHost (BLAST / Legacy)<br/>原生动态分辨率 + 余弦淡出"]
        WEBUI["5-Tab MD3 + Monet WebUI (webroot/)<br/>启动报告 · 比例模拟器 · 兼容性 · 日志导出"]
    end

    KMSG --> SYN
    VENDOR --> SYN
    PROP --> SYN
    LOG --> SYN
    SYN --> VIEW --> DIFF -- "stdin 管道" --> BLAST
    SYN -. "快照落盘" .-> REPORT
    WEBUI <-- "probe-json / report-json / config.toml" --> PROBE
    WEBUI <-- "report-json" --> REPORT
```

---

## 核心组件职责说明

### 1. `bootvine-android`（守护进程与合成器）
- **多源解析器（`boot_events.rs`）**：统一将内核 `kmsg`/`dmesg`、AOSP `monotonic logcat`、厂商阶段探针（`phoenix` / `bootprof` / `boot_kpi`）、`ro.boottime.*` 属性以及多分区 `build.prop` 归一化为带单调时间戳的 `AndroidEvent` 流。
- **双阶段状态合成（`synthesizer.rs`）**：将无显式依赖声明的 Android 启动事件映射为有向依赖图——Stage 1 追踪 `early-mount`、`post-fs-data`、KernelSU 模块执行树与 `Zygote` 预加载；在 `SystemServer` 启动时触发 `SwitchRoot` 进入 Stage 2，按 `BootPhase 100..1000` 挂载框架服务并将 `APK & APEX Package Scan` 嵌套于 `PackageManagerService` 之下。
- **二进制帧差分协议（`frame_protocol.rs`）**：对比前后两帧 `ratatui_core::buffer::Buffer`，仅将发生变化的单元格编码为紧凑的 `BVF1` 二进制包通过标准输入管道推送给 `SurfaceHost`，显著降低开机期 CPU 与 IPC 开销。
- **开机耗时报告与节点溯源（`boot_report.rs`）**：每次运行收尾时在内存写入 `/dev/bootvine-report.json`，记录全量服务节点的精确起止窗口、时间来源依据、置信度等级及最慢任务排行，供 WebUI「启动报告」与 `--mode report-json`（支持 `--reconstruct` 离线重建）直接消费。
- **本机分辨率与硬件预检（`compat_probe.rs`）**：通过 `cmd window size`、`/sys/class/drm/*/modes` 与 `dumpsys display` 采集设备真实显示模式，按主屏宽高比筛选 `display_modes` 供 WebUI 比例模拟器使用，并向安装脚本与 WebUI 输出 13 项探针及三档评估结论。

### 2. `android-surface-host`（原生画布宿主）
- 通过与当前 ABI 匹配的 `app_process64` / `app_process32` 独立运行 `bootvine.SurfaceHost`，自动从 `init.zygote*.rc` 与 `init.environ.rc` 补齐早期图形 HAL 与 `APEX` 运行时环境变量。
- 在 Android 13–17 上优先使用 `BLASTBufferQueue`（含 Android 17 两步初始化兼容），在 Android 10–12 上自动回退至传统 `Surface`，并在退出时使用余弦曲线平滑降低图层不透明度后彻底释放 `SurfaceControl`。

### 3. `bootvine-screen`（纯函数视图核心）
- 与上游 `wvhulle/bootvine` **`v0.2.0`** 保持同步的无副作用 `BootState` 状态机与 `BootView` 终端布局计算，同时支持 `kmscon` 富渲染字形集与 `console` 原生内核终端字形集（`console_palette`），并提供动态树高度裁剪、已完成节点延时折叠（`keep-finished-units-for`）、短耗时过滤（`hide-runs-shorter-than`）与最慢任务甘特时间轴。
