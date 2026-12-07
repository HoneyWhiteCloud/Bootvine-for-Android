# 文档导航与工程速览（Documentation Index）

本目录收录 **Bootvine for Android** 的完整技术文档、使用配置手册、源码构建说明与工程治理规范，方便用户查阅与开发代理（Coding Agents）快速定位项目上下文。

[返回仓库首页（README）](../README.md) · [繁體中文首頁](../README_TW.md) · [English README](../README_EN.md)

---

## 文档目录

> [!NOTE]
> **文档语言分工说明**：本目录中面向用户与研发维护者的 7 份详细文档统一使用简体中文撰写，以保持更新一致；唯独 [`STORE.md`](./STORE.md) 采用纯英文编写，因为根目录 [`module.yaml`](../module.yaml) 将其直接挂载为 **KernelSU 官方模块仓库（`modules.kernelsu.org`）** 的全球英文商店详情页（并由英文首页 [`README_EN.md`](../README_EN.md) 直接引用）；而 [`CHANGELOG.md`](../CHANGELOG.md) 作为 `update.json` 的单一更新日志地址，采用「中文详述 + `(EN)` 英文摘要」双语同文件排布以兼顾管理器内中英文用户阅读。

| 文档 | 内容概览 | 适用读者 |
| :--- | :--- | :--- |
| **[核心特性与系统架构](./ARCHITECTURE.md)** | 核心设计特性、多源事件合成流水线（Mermaid 架构图）、`BVF1` 脏格差分协议与各模块职责边界 | 开发者 / 架构审阅 / Agent |
| **[兼容性矩阵与内核配置](./COMPATIBILITY.md)** | Android 10–17 环境支持矩阵、三档自适应运行规格（完整版 / 进阶版 / 基础版）判定规则、自编译内核 `defconfig` 推荐清单 | 刷机用户 / ROM 与内核维护者 |
| **[安装、WebUI 配置与救砖指南](./USAGE.md)** | 刷入与升级流程、五大功能分栏 WebUI 使用说明（启动报告 / 兼容性 / 画布模拟器 / 探针 / 日志导出）、`config.toml` 全参数参考与卡开机无损恢复方案 | 日常用户 / 问题排查 |
| **[源码编译与打包指南](./BUILD.md)** | Rust Nightly + Android SDK/NDK 环境准备、Windows（WSL2）/ Linux 一键交叉编译与模块打包、静态门禁及致谢与开源协议 | 贡献者 / CI 维护者 / Agent |
| **[全场景调试与故障复现手册](./DEBUGGING.md)** | 免刷包秒级热更新、六种 CLI 调试模式（含 `report-json`）、`--root-prefix` 离线回放、WebUI 远程审查与 5 秒超时故障注入、`SurfaceHost` 独立排查 | 开发者 / 深度排障 / Agent |
| **[项目治理、发版与上游同步](./GOVERNANCE.md)** | 分支保护规则、Conventional Commits 规范、标签驱动不可变 Release 自动发版 SOP、上游 Codeberg `bootvine` 同步策略 | 维护者 / 协作者 / Agent |
| **[KernelSU 模块仓库详情（EN）](./STORE.md)** | 供 `modules.kernelsu.org` 官方索引读取的英文模块说明页（由根目录 `module.yaml` 引用） | 模块商店校验器 / 英文速览 |
| **[版本更新日志（CHANGELOG）](../CHANGELOG.md)** | 历次正式版与候选预览版（RC）的功能演进与问题修复记录 | 全体用户与维护者 |

---

## 仓库目录速查（Repository Map）

| 目录 / 文件 | 说明 |
| :--- | :--- |
| `bootvine-android/` | Android 核心守护进程与兼容性探针引擎（纯安全 Rust）：负责多源启动日志解析、多厂商探针合成、开机报告与节点耗时溯源（`boot_report.rs` / `report-json`）、三档版本评估与本机同比例分辨率探测（`probe` / `probe-json`）、莫奈种子色提取、配置加载、`kmscon`/`console` 双风格字形映射及 `SurfaceHost` 调度 |
| `android-surface-host/` | 独立 `app_process` 画布宿主（`bootvine.SurfaceHost`）：支持 Android 10–17 顶层图层创建（`BLASTBufferQueue` / Legacy `Surface`）、多源原生分辨率实时追踪、双宽字符居中渲染、背景不透明度控制与余弦平滑淡出 |
| `bootvine-screen/` | 源自上游 `wvhulle/bootvine`（已同步至 **`v0.2.0`**）的纯函数状态机与 TUI 视图渲染核心：保持平台无关性，支持 `kmscon` / `console` 双套字形与配色体系、`PanelOptions` 子面板显隐控制及 `TreeColumnMode` 直屏精简双列适配 |
| `packaging/ksu-module/` | 免挂载（`skip_mount`）通用刷入包模板：含多语言窄屏预检与免重启热更新 `customize.sh`、模块化 MD3 Expressive `webroot/`（`index.html`、`styles.css`、`css/{boot-report,tui-simulator}.css`、`i18n.js`、`app.js` 与 `js/{bridge,build-info,build-verify,theme,demo-data,boot-report,logs-export,navigation,tui-simulator}.js`）、`module.prop`、`config.toml`、`post-fs-data.sh`、`action.sh` |
| `scripts/` | 自动化 `javac`/`d8` 编译、`clippy` 零警告门禁、全量单元测试、多架构（`arm64-v8a` / `armeabi-v7a` / `x86_64` / `x86`）交叉编译、RSA-2048 构建清单签名（`generate-build-info.py`）、演示代码剥离（`strip-webui-demo.py`）、模块 ZIP 打包及 `update.json` 同步脚本 |
| `module.yaml` / `update.json` | `modules.kernelsu.org` 商店元数据清单与 Root 管理器在线检测更新清单 |

---

## 工程约束速览（Agent & Contributor Guardrails）

1. **纯安全 Rust 与零警告门禁**：工作区强制启用 `#![forbid(unsafe_code)]` 与 `clippy::pedantic`，提交前需通过 `cargo clippy --workspace --all-targets -- -D warnings` 与 `cargo test --workspace`。
2. **上游共享层解耦**：`bootvine-screen/` 必须保持纯函数与平台无关（不引入 Android 路径、系统调用或 `app_process` 逻辑），Android 专属逻辑一律置于 `bootvine-android/`、`android-surface-host/` 与 `packaging/ksu-module/`。
3. **免挂载与零持久化污染**：严禁移除 `skip_mount`、严禁修改系统分区或注入持久化 SELinux 规则、严禁向 `/data` 写入运行期落盘日志（仅使用内存 `/dev/bootvine.log`）。
4. **脚本换行符与 `16KB` 页对齐**：所有 `.sh` 脚本、`module.prop`、`config.toml`、`module.yaml` 与 `docs/STORE.md` 必须保持 `LF`（`\n`）换行符；64 位二进制（`arm64-v8a` / `x86_64`）必须保持 `0x4000`（`16KB`）ELF 段对齐。
