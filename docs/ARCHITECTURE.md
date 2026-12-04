# 核心特性与系统架构

[返回文档导航](./README.md) · [返回仓库首页](../README.md)

---

## 核心特性

- **原汁原味的结构化视图 + 直屏/宽屏自适应排版**：
  - 保留顶部设备/系统/内核 Powerline 信息栏、Stage 1（`Native Init`）与 Stage 2（`Android Framework BootPhases`）阶段汇总、动态折叠的有向等待树（`Waiting Tree`）、异常退出诊断面板（`Failure Panel`）与底部最慢任务耗时条形图（`Timeline`）；
  - **直屏手机专项优化**：在常规竖屏直板手机（默认 `68` 列）上自动启用**精简双列树布局**（仅保留服务树与耗时计时，防止桌面端四列挤压截断服务名）与顶栏胶囊防截断裁剪；在折叠大屏展开态与平板宽屏（`≥ 92` 列）上自动解锁完整多列表格。
- **Material Design 3 Expressive 莫奈动态取色 WebUI + 多语言支持（i18n）**：
  - 在 KernelSU / BakaSU / SukiSU / APatch / MMRL 管理器中直接打开模块 **WebUI**，采用 **悬浮胶囊导航栏（Floating Capsule Dock）** 与零重排 `100dvh` 独立滚动工作台（宽屏/折叠屏自动切换左侧悬浮 `NavigationRail` + 双栏等高工作台与比例甘特图预览）；
  - 自动接入管理器动态色板或提取当前 Android 系统壁纸主色生成全套 **MD3 莫奈（Monet）深浅色调**，并支持手动拾色器与深色/浅色模式切换；
  - **开机画布莫奈动态配色（`theme = "monet"`）**：冷启动与预览阶段直接从系统安全配置（兼容明文 XML 与 Android 12+ `ABX0` 二进制格式 `settings_secure.xml`）提取壁纸种子色，自动生成高对比度 OLED 专属色板，此外还内置 **7 套经典真彩预设**（`Tokyo Night`、`Catppuccin`、`Gruvbox`、`Nord`、`OLED Mono`、`Phosphor`、`Amber CRT`）；
  - **内置完整 i18n（简体中文 / 繁體中文 / English）**：自动跟随系统语言并支持手动实时切换；
  - **兼容性检测看板与全参数调优**：直观展示 **实际生效运行规格 vs 硬件最高支持规格（完整版 / 进阶版 / 基础版）** 与 13 项系统/内核/机型探针就绪状态，支持一键复制诊断报告、字号列数缩放、挖孔/曲面安全边距、背景不透明度、退场淡出时长、数据源独立开关、`/dev/bootvine.log` 内存诊断日志查看与顶栏一键全屏预览。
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

---

## 核心组件职责说明

### 1. `bootvine-android`（守护进程与合成器）
- **多源解析器（`boot_events.rs`）**：统一将内核 `kmsg`/`dmesg`、AOSP `monotonic logcat`、厂商阶段探针（`phoenix` / `bootprof` / `boot_kpi`）、`ro.boottime.*` 属性以及多分区 `build.prop` 归一化为带单调时间戳的 `AndroidEvent` 流。
- **双阶段状态合成（`synthesizer.rs`）**：将无显式依赖声明的 Android 启动事件映射为有向依赖图——Stage 1 追踪 `early-mount`、`post-fs-data`、KernelSU 模块执行树与 `Zygote` 预加载；在 `SystemServer` 启动时触发 `SwitchRoot` 进入 Stage 2，按 `BootPhase 100..1000` 挂载框架服务并将 `APK & APEX Package Scan` 嵌套于 `PackageManagerService` 之下。
- **二进制帧差分协议（`frame_protocol.rs`）**：对比前后两帧 `ratatui_core::buffer::Buffer`，仅将发生变化的单元格编码为紧凑的 `BVF1` 二进制包通过标准输入管道推送给 `SurfaceHost`，显著降低开机期 CPU 与 IPC 开销。

### 2. `android-surface-host`（原生画布宿主）
- 通过与当前 ABI 匹配的 `app_process64` / `app_process32` 独立运行 `bootvine.SurfaceHost`，自动从 `init.zygote*.rc` 与 `init.environ.rc` 补齐早期图形 HAL 与 `APEX` 运行时环境变量。
- 在 Android 13–17 上优先使用 `BLASTBufferQueue`（含 Android 17 两步初始化兼容），在 Android 10–12 上自动回退至传统 `Surface`，并在退出时使用余弦曲线平滑降低图层不透明度后彻底释放 `SurfaceControl`。

### 3. `bootvine-screen`（纯函数视图核心）
- 保持与上游 `wvhulle/bootvine` 对齐的无副作用 `BootState` 状态机与 `BootView` 终端布局计算，支持动态树高度裁剪、已完成节点延时折叠（`keep-finished-units-for`）、短耗时过滤（`hide-runs-shorter-than`）与最慢任务甘特时间轴。
