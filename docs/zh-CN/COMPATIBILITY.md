# 兼容性矩阵、三档运行规格与内核配置

**语言 / Language**: **简体中文** | [繁體中文 (臺灣)](../zh-TW/COMPATIBILITY.md) | [English](../en/COMPATIBILITY.md) · [返回首页](../../README.md)

---

已在 **Android 10、12、13、16、17（SDK 29–37，涵盖 OnePlus 13 ColorOS 16、HyperOS 4.0、`16KB` 页大小镜像及 AndVM 虚拟化容器环境）** 完成实机与虚拟环境验证。

## 1. 环境支持矩阵（Support Matrix）

| 维度 | 支持范围 | 兼容细节与说明 |
| :--- | :--- | :--- |
| **Android 版本** | **Android 10 – Android 18**（API `29` – `38`） | Android 12–18（API 31–38）采用 `BLASTBufferQueue`（含 Android 17 两步初始化兼容）；Android 10–11（API 29–30）自动回退至传统 `Surface` 图层；内置多源 SDK 与分区 `build.prop` 直读防伪装 |
| **处理器架构** | `arm64-v8a` · `armeabi-v7a` · `x86_64` · `x86` | 支持四大主流 ABI，通用包刷入时仅按本机架构自动提取对应单二进制并匹配 64/32 位 `app_process` |
| **内存页大小** | `4KB` 与 `16KB`（`ps16k`） | `arm64-v8a` 与 `x86_64` 二进制默认启用 `16KB`（`0x4000`）ELF 段对齐链接，原生兼容 Android 15–18 大页内核 |
| **Root 方案** | **KernelSU**（含 Next / BakaSU / SukiSU）· **APatch** · **Magisk**（Official / Alpha / Kitsune） | 全程采用 `skip_mount` 免挂载设计，无需任何元模块（Metamodule）或 Zygisk，保持 SELinux `Enforcing` 零策略污染 |
| **WebUI 容器** | KernelSU 系 / APatch 内置 WebUI · **MMRL** · **KsuWebUIStandalone** | Magisk 用户安装开源 WebUI 独立宿主或 MMRL 即可同样使用完整 MD3 莫奈配置界面 |
| **核心运行依赖** | `SurfaceFlinger` + `app_process` + `getprop` | 硬性依赖仅需基础 Android 图形框架；若内核禁用 `/dev/kmsg` 或裁剪 `logd`，自动降级至基础版运行 |

---

## 2. 自动评估的三档运行规格（Adaptive Edition Tiers）

`customize.sh` 刷入预检与内置 WebUI 会根据当前设备的内核与系统日志能力自动评估运行档位（亦可在 WebUI 或 `config.toml` 中手动指定 `edition-mode`）；三种运行规格均支持切换 `[display] style = "kmscon" | "console"` 双套显示风格，并在每次冷启动或预览结束时于内存 `/dev/bootvine-report.json` 记录本次启动耗时与节点溯源快照：

| 运行版本 | 判定条件 | 画面与功能表现 |
| :--- | :--- | :--- |
| **完整版（Full Edition）** | `/dev/kmsg`（含 `PRINTK_TIME` 时间戳）可读 **+** `logcat -v monotonic` 正常 **+** 至少命中一项阶段探针（OPlus `/proc/phoenix`、MTK/小米/vivo `/proc/bootprof`、高通 `boot_kpi` 或 AOSP `boot_progress_*`） | 双阶段全精度等待树：包含分区挂载、检盘、Root 模块树、Zygote 预加载、嵌套在 `PackageManagerService` 下的包扫描、异常退出诊断面板及最慢任务耗时时间轴 |
| **进阶版（Advanced Edition）** | 具备 `/dev/kmsg` 或 `logcat -v monotonic` 至少一路实时日志流，但部分内核/阶段探针未开启（或在 WebUI 中手动关闭了厂商探针） | 缺失探针自动无感隐藏，依靠通用内核/框架日志与 `ro.boottime.*` 渲染可用的服务等待树、异常面板与慢任务时间轴 |
| **基础版（Basic Edition）** | 内核关闭了 `CONFIG_PRINTK`（或 `printk.devkmsg=off`）**且** ROM 禁用了 `logd` 日志流（或在 WebUI 手动指定基础版） | 最精简结构化展示：呈现顶部设备/ROM/内核信息栏、`ro.boottime.*` 核心守护进程启动时间轴、基础阶段切换与进桌面平滑淡出 |

---

## 3. 自编译内核推荐配置清单（`defconfig` Checklist）

如果你为设备自行编译 GKI / 第三方内核并希望解锁 **完整版（Full Edition）** 全部监控细节，请确保开启以下配置：

```kconfig
# --- 1. 核心日志、单调时钟与虚拟文件系统（完整版推荐开启） ---
CONFIG_PRINTK=y
CONFIG_PRINTK_TIME=y
CONFIG_POSIX_TIMERS=y
CONFIG_PROC_FS=y
CONFIG_TMPFS=y
CONFIG_TMPFS_XATTR=y
# 注意：内核 cmdline 切勿传入 printk.devkmsg=off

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
