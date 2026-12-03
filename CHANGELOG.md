# Changelog / 更新日志

## v0.2.5

### Highlights / 更新内容
- feat(ksu-module): adapt metadata and immutable release workflow for KernelSU Modules (da96088)
- ci(update): sign manifest sync commits via GraphQL API and bump update.json to v0.2.4 (81d1771)

---

## v0.2.4

### 修复与改进 / Bug Fixes & Improvements
- **修复 HyperOS 4.0 / KernelSU-Next 等环境下因 `getprop` 隐私拦截返回 `Android 6.0.1 (SDK 21)` 导致刷入预检失败的问题（#5）**：新增多源 SDK 判定链（`BOOTVINE_INSTALLER_API`、直读 `/system/build.prop`、`ro.system.build.version.sdk`、`ro.build.version.sdk`）与 `sdk_diagnostics` 溯源日志，优先采信有效 `SDK >= 29` 读值；同时按 `odm -> vendor -> product -> system` 优先级补齐 Treble 分区 `build.prop` 兜底与逐行 UTF-8 容错解码，过滤 `missi` / `qssi` 等共享镜像占位名并准确还原真实机型代号（如 `haotian`）与完整 HyperOS 版本号。
- **加固安装器探针异常处理与 WebUI 诊断展示**：`customize.sh` 明确区分探针异常退出码与硬性依赖不足，采用临时文件校验后原子写入 `compat-report.json`；`probe-json` 补齐标准输出刷写校验与动态模块版本号同步，移除 WebUI 前端 `sdk_int || 36` 硬编码回退误判，并在 `SurfaceHost` 补齐 SDK 兜底。
- **工程化 CI/CD 流水线、仓库瘦身与三语文档完善**：将 `2.57 MB` Nerd Font 字体改为构建期按需拉取缓存（`prepare-ci-assets.sh`），新增多架构交叉编译与 `16KB` 页对齐门禁（`ci.yml`）、标签驱动自动发版与 `update.json` 回写工作流（`release.yml` / `sync-update-json.yml`）、臺灣繁體中文说明（`README_TW.md`）、Issue/PR 模板、项目治理指南（`docs/GOVERNANCE.md`）及卡开机救砖恢复文档。
- **Installer Probe & CI/CD (EN)**: Resolved false `Android 6.0.1 (SDK 21)` pre-install failures under HyperOS privacy masking / KernelSU-Next (#5) via multi-source SDK & hardware-first (`odm`/`vendor`) partition `build.prop` fallback (filtering shared-image placeholders like `missi`), hardened `customize.sh` / `probe-json` error handling, added Traditional Chinese (`README_TW.md`), and introduced multi-ABI CI (`16KB` alignment verification) + automated release workflows.

---

## v0.2.3

### 修复与改进 / Bug Fixes & Improvements
- **修复 Android 10（SDK 29）冷启动无法显示开机动画树的问题**：`wait_for_surfaceflinger_ready` 现同时识别 `/apex/com.android.art`、`/apex/com.android.runtime` 及 `/system/lib*/libart.so` 就绪状态，解决 Android 10 冷启动超时退出问题。
- **修复虚拟化与跨代 HAL 容器环境（如 AndVM）冷启动 `gralloc-mapper` 崩溃**：按架构自动匹配 `app_process64` / `app_process32`，并从 `init.zygote*.rc`、`init.environ.rc` 自动提取校验 `LD_PRELOAD`、`LD_LIBRARY_PATH`、`BOOTCLASSPATH` 与 `ANDROID_*_ROOT`，补齐 64/32 位 `i18n` / `art` / `runtime` JNI 库路径。
- **补齐 Android 10–13 原生 `SurfaceControl` DisplayToken 与动态分辨率反射**：新增 Android 12–13 `getDynamicDisplayInfo(IBinder)` 与 Android 10 `getDisplayConfigs` / `getActiveConfig` 原生反射分支，加快冷启动首帧上屏速度，并在启用 BLAST 图层前预检 `BLASTBufferQueue` 完整性。
- **Engine & Compatibility (EN)**: Fixed Android 10 cold-boot readiness checks (`com.android.runtime`), resolved `gralloc-mapper` / `libandroidicu.so` early-boot crashes in virtualized/containerized environments, and added native Android 10–13 `SurfaceControl` display token & resolution reflection.

---

## v0.2.2

### 新增特性与修复 / Highlights & Bug Fixes
- **兼容 Android 17（SDK 37）与 16KB 页大小（`ps16k`）**：`SurfaceHost` 自动回退至 `BLASTBufferQueue(String, boolean)` + `update(...)` 两步初始化（感谢 `@xrh0905` 在 #3 / #4 贡献）；64 位守护进程默认启用 `16KB` 页大小对齐链接。
- **新增多架构直装包与四合一通用包**：提供 `arm64-v8a`、`armeabi-v7a`、`x86_64`、`x86` 独立包与 `universal` 四合一通用刷入包，支持 32/64 位 `SurfaceHost` 动态寻址。
- **Multi-ABI & Android 17 (EN)**: Added two-step `BLASTBufferQueue` fallback for Android 17, 16KB page-size alignment, and prebuilt `arm64-v8a` / `armeabi-v7a` / `x86_64` / `x86` / `universal` flashable ZIPs.

---

## v0.2.1

### 修复与改进 / Bug Fixes & Improvements
- **修复中文等双宽字符（CJK）背景断裂与偏移问题**：`SurfaceHost` 支持跨两格连续绘制胶囊底色并水平居中对齐双宽字形（感谢 `@GlassFoxowo` 在 #1 贡献）。
- **修复 WebUI 多行命令输出截断**：优先调用标准三参数异步桥接 `ksu.exec(cmd, "{}", callback)` 并增强多行 JSON 容错提取（感谢 `@GlassFoxowo` 在 #2 贡献）。
- **工程配置完善**：补全 `.clippy.toml`、`.gitignore` 与 `.gitattributes`（强制脚本 `LF` 换行符），同步版本号至 `v0.2.1`（`versionCode=210`）。

---

## v0.2.0

### 更新亮点 / Highlights
- **Material Design 3 莫奈动态取色 WebUI & 三语支持**：内置离线 WebUI，支持提取系统壁纸主色生成 MD3 色板、简/繁/英语言自动跟随与切换、兼容性检测看板与全参数可视化调节。
- **安装前期依赖预检与三档无感降级**：刷入前自动扫描环境并评估【完整版 / 进阶版 / 基础版】，支持 30 秒音量键交互确认（覆盖升级自动保留 `config.toml`）。
- **多品牌探针与直屏优化**：支持一加/OPPO/Realme `/proc/phoenix`、MTK/小米/vivo/荣耀 `/proc/bootprof`、高通 `boot_kpi` 与通用 AOSP `boot_progress_*` 探针，直屏手机默认启用精简双列树布局。
