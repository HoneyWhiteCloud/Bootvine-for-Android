# 系统架构与渲染机制

**语言 / Language**: **简体中文** | [繁體中文 (臺灣)](../zh-TW/ARCHITECTURE.md) | [English](../en/ARCHITECTURE.md) · [返回首页](../../README.md)

---

## 一、架构设计概览

**Bootvine for Android** 采用**「平台无关终端状态机 + Android 多源事件合成器 + 独立 `app_process` 原生图层宿主 + 免挂载 MD3 WebUI」**的四层解耦架构：

- **双风格零副作用视图状态机（`bootvine-screen v0.5.0`）**：提供 `kmscon`（Powerline 彩色丝带 / 圆角树 / 实线时间轴）与 `console`（Linux VT 纯文本 / `[√]` 方括号 / `■` 串珠条）双套显示风格，针对竖屏直板手机（默认 `68` 列）自适应启用精简双列布局，在折叠屏与平板宽屏（`>= 92` 列）自动展开多列表格。
- **动态分辨率追踪与双阶段树合成**：将无显式依赖声明的 Android 内核 `kmsg`、AOSP `monotonic logcat` 与多厂商阶段探针实时合成为 Stage 1（`Native Init`）与 Stage 2（`Android Framework BootPhases`）有向依赖树；画布宿主以 `100ms` 主循环周期（配合独立 `40ms` 显示监听线程）追踪面板分辨率切换并无损重建 `BLASTBufferQueue`，到达 `sys.boot_completed=1` 后执行余弦 Alpha 淡出并彻底退出进程（**零后台常驻**）。
- **纯免挂载与纯安全 Rust**：工作区强制启用 `#![forbid(unsafe_code)]` 与 `clippy::pedantic`；模块全程采用 `skip_mount`（零系统分区挂载、零 SELinux 策略注入），运行期日志与启动报告仅写内存 `/dev/bootvine*`。

---

## 二、系统架构数据流

```mermaid
flowchart LR
    subgraph Sources["多源启动事件流 (自动降级)"]
        KMSG["/dev/kmsg & dmesg<br/>(init 服务 / KernelSU)"]
        VENDOR["/proc/phoenix · /proc/bootprof<br/>boot_kpi · boot_progress_*"]
        PROP["getprop & build.prop & ro.boottime.*<br/>(守护进程时间戳 / 基础版兜底)"]
        LOG["logcat -v monotonic<br/>(BootPhase / SystemServerTiming)"]
    end

    subgraph Daemon["bootvine-android (纯安全 Rust, API 29+)"]
        PROBE["CompatProbe 多语言预检<br/>(三档评估 · display_modes · 签名核验)"]
        SYN["AndroidBootSynthesizer<br/>双阶段有向等待树合成"]
        REPORT["BootReport 快照与溯源<br/>(/dev/bootvine-report.json)"]
        VIEW["bootvine-screen v0.5.0::BootView<br/>(kmscon/console · 双列/多列)"]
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
    SYN -. "内存快照" .-> REPORT
    WEBUI <-- "probe-json / config.toml" --> PROBE
    WEBUI <-- "report-json" --> REPORT
```

---

## 三、仓库模块结构

| 目录 / 文件 | 职责边界 |
| :--- | :--- |
| `bootvine-android/` | Android 核心守护进程与探针引擎（纯安全 Rust）：多源启动日志解析、多厂商探针合成、开机报告与节点耗时溯源（`boot_report.rs`）、三档版本评估与分辨率探测（`compat_probe.rs`）、RSA-2048 构建签名与完整性核验（`build_provenance.rs`）、莫奈种子色提取、开机中途时钟跳变重校准（`MonotonicLogcatRebaser`）及 `SurfaceHost` 调度；运行时按职责拆分为 `runtime/{surface_host,watchers,renderer,live_boot,replay}`，合成器拆分为 `synthesizer/{native,vendor,framework,report}` |
| `android-surface-host/` | 独立 `app_process` 画布宿主（`bootvine.SurfaceHost`）：支持 Android 10–18（API 29–38）顶层图层创建（`BLASTBufferQueue` / Legacy `Surface`）、多源原生分辨率实时追踪、CJK 双宽字符跨格居中渲染、背景不透明度控制、开机方向（跟随设备 / 锁定横竖屏，`[display] orientation`）与横屏脏行旋转缓存及余弦平滑淡出 |
| `bootvine-screen/` | 源自上游 `wvhulle/bootvine`（已同步至 **`v0.5.0`**）的纯函数状态机与 TUI 视图渲染核心：保持平台无关性，支持 `kmscon` / `console` 双套字形与色板、`PanelOptions` 子面板显隐控制及 `TreeColumnMode` 直屏精简双列适配，以及 `pin_timeline` 底部耗时条形图高度预留（核心默认 `false` 保持上游一致，Android 端默认开启） |
| `webui/` | 现代前端源码工程（`Vite` + `TypeScript` + `Preact` + `@preact/signals` + 纯 TS Canvas 模拟器引擎）：采用零外部 CDN 离线打包（`es2020`），构建产物按需写入暂存 `webroot/` 并支持 `STRIP_WEBUI_DEMO=1` 编译期摇树剔除演示代码 |
| `packaging/ksu-module/` | 免挂载（`skip_mount`）通用模块包模板：含多语言窄屏预检与免重启热更新 `customize.sh`、`module.prop`、`config.toml`、`post-fs-data.sh`、`action.sh` 及接收 Vite 构建产物的 `webroot/` 占位目录 |
| `scripts/` | 自动化 `javac`/`d8` 编译、多架构（`arm64-v8a` / `armeabi-v7a` / `x86_64` / `x86`）交叉编译、Vite WebUI 生产打包（`STRIP_WEBUI_DEMO=1` 编译期演示代码摇树剔除）、RSA-2048 构建清单签名（`generate-build-info.py`）与模块 ZIP 打包脚本 |

---

## 四、核心组件机制说明

### 1. `bootvine-android`（守护进程与合成器）
- **多源解析器（`boot_events.rs`）**：统一将内核 `kmsg`/`dmesg`、AOSP `monotonic logcat`、厂商阶段探针（`phoenix` / `bootprof` / `boot_kpi`）、`ro.boottime.*` 属性以及多分区 `build.prop` 归一化为带单调时间戳的 `AndroidEvent` 流。针对高通等设备开机中途 `time_daemon` 校正实时时钟、导致 `logcat -v monotonic` 时间戳整体跳变的问题，`MonotonicLogcatRebaser`（实时流）与 `parse_monotonic_logcat_lines`（`--reconstruct`）会借助 `boot_progress_*` 锚点把时间戳重校准回真实单调时钟。
- **双阶段状态合成（`synthesizer.rs` 与 `synthesizer/*` 子模块）**：Stage 1 追踪 `early-mount`、`post-fs-data`、Root 模块执行树与 `Zygote` 预加载；在 `SystemServer` 启动时触发 `SwitchRoot` 进入 Stage 2，按 `BootPhase 100..1000` 挂载框架服务并将 `APK & APEX Package Scan` 嵌套于 `PackageManagerService` 之下。
- **二进制帧差分协议（`frame_protocol.rs`）**：对比前后两帧 `ratatui_core::buffer::Buffer`，仅将发生变化的单元格编码为紧凑的 `BVF1` 二进制包通过标准输入管道推送给 `SurfaceHost`，显著降低开机期 CPU 与 IPC 开销。
- **开机耗时报告与节点溯源（`boot_report.rs`）**：运行收尾时在内存写入 `/dev/bootvine-report.json`，记录全量服务节点的精确起止窗口、时间来源依据、置信度等级及最慢任务排行，供 WebUI「启动报告」与 `--mode report-json` 直接消费；`build_report` 同时对阶段耗时做边界防御，保证 `stage1_ms <= total_ms` 且 `stage1_ms + stage2_ms == total_ms`。

### 2. `android-surface-host`（原生画布宿主）
- 通过与当前 ABI 匹配的 `app_process64` / `app_process32` 独立运行 `bootvine.SurfaceHost`，自动从 `init.zygote*.rc` 与 `init.environ.rc` 补齐早期图形 HAL 与 `APEX` 运行时环境变量。
- 在 Android 12–18（API 31–38）上优先使用 `BLASTBufferQueue`（含 Android 17 两步初始化兼容），在 Android 10–11（API 29–30）上自动回退至传统 `Surface`，并在退出时按余弦曲线平滑降低图层不透明度后彻底释放 `SurfaceControl`。

### 3. `bootvine-screen`（纯函数视图核心）

- 视图核心以 [上游 v0.5.0](https://codeberg.org/wvhulle/bootvine/src/tag/v0.5.0/bootvine-screen)（`52114838d4bc`）为基线。`BootJobs` 接收启动事件，`BootTreeNode` 区分阶段和服务节点，`BootView` 使用 `ScreenLook` 中的字形表和配色绘制画面。Linux 的 init 系统接口、NixOS 探测和 kmscon 进程管理留在上游。
- 实时启动、预览和回放都通过 `BootJobs::screen_clock` 校准绘制时间。迟到的事件和时钟回退不会造成负耗时。视图按 `keep-finished-units-for` 延迟折叠已完成的节点，按 `hide-runs-shorter-than` 过滤时间轴上的短任务。
- 核心提供 Nerd Font、Unicode、CodePage 和 ASCII 四档字形。Android 的 `kmscon` 风格由 SurfaceHost 逐个检测整套 Nerd Font 字形，自动模式下缺字就切换到 Unicode。`console` 沿用方括号标记和方块时间轴。主题和旧版配色解析由 Android 端负责。
