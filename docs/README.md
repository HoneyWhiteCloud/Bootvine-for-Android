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
| `bootvine-android/` | Android 核心守护进程与兼容性探针引擎（纯安全 Rust）：负责多源启动日志解析、多厂商探针合成、开机报告与节点耗时溯源（`boot_report.rs` / `report-json`）、三档版本评估与本机同比例分辨率探测（`probe` / `probe-json`）、RSA-2048 官方构建签名与磁盘文件完整性核验（`build_provenance.rs`）、莫奈种子色提取、配置加载、`kmscon`/`console` 双风格字形映射及 `SurfaceHost` 调度 |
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

---

## 安全校验原因与官方无恶意代码验证指南（Security & Provenance Verification）

### 1. 为什么安装包与运行期要进行构建签名与完整性校验？

Root 模块（尤其是包含 `post-fs-data.sh` 开机早期钩子、`action.sh` 与原生守护进程的模块）在 Android 系统中默认以最高权限（`uid=0` Root）运行。在网盘、社群或第三方论坛二次搬运过程中，开源模块极易面临**「解包重打包投毒（Repackaging Attack）」**风险：
- 恶意搬运者只需解压官方 ZIP，在 `customize.sh`、`post-fs-data.sh`、前端 Root 调用脚本中追加几行隐蔽命令，或替换篡改后的二进制文件，再伪装成“原版搬运 / 优化版”重新分发，即可借用模块的 Root 权限在开机最早阶段静默执行任意恶意代码段（如窃取隐私数据、植入持久化后门或破坏分区）。
- 为防范此类第三方篡改，本模块在 `bootvine-android` 原生 Rust 二进制（[`build_provenance.rs`](../bootvine-android/src/build_provenance.rs)）与 WebUI 前端（[`build-verify.js`](../packaging/ksu-module/webroot/js/build-verify.js)）中实现了**双向互锁的 RSA-2048 清单签名与全文件 SHA-256 完整性校验**：
  - 一旦模块内任何二进制、DEX、启动脚本或 WebUI 文件被修改、替换，或 `webroot/` 被注入额外未追踪文件，刷入控制台、WebUI 顶栏常驻横幅及 `/dev/bootvine.log` 诊断日志都会立即提示 **「非官方构建签名」**，警示用户当前安装包并非官方原版构建产物。
  - **零功能限制承诺**：该机制仅用于构建来源识别与防篡改告警，**绝不限制、锁死或阉割任何模块功能**。

### 2. 如何证明并独立验证官方发布包「无恶意代码」？

“官方签名”只能证明安装包未经第三方篡改；若用户希望进一步确认**官方发布包本身也未夹带任何隐藏恶意代码**，可通过以下三层递进方式独立核验（无需盲目信任维护者个人声明）：

1. **密码学构建溯源证明（GitHub 官方 SLSA Build Provenance + Sigstore 透明账本）**
   - 官方 Release 安装包**并非在维护者个人电脑上黑盒编译上传**，而是 100% 在 GitHub 官方隔离无状态云端 Runner 中，由公开的 [`release.yml`](../.github/workflows/release.yml) 从 GPG 签名的公开 Git Commit 直接编译，并通过 GitHub 官方 **`actions/attest-build-provenance`（Sigstore Fulcio OIDC 证书 + Rekor 不可篡改公开透明日志）** 对产物 SHA-256 生成权威证明，同时启用 **GitHub Immutable Release（不可变发布锁定）**。
   - 这从密码学上保证了**下载到的 ZIP 与仓库当前公开源码和编译脚本严格对应**（连仓库维护者本人也无法私自塞入未公开代码却通过 GitHub 官方构建证明）。任何人均可在仓库 [`/attestations`](https://github.com/HoneyWhiteCloud/Bootvine-for-Android/attestations) 页面公开查验，或在本地使用 GitHub CLI 一行命令完成数学验证：
     ```bash
     gh attestation verify bootvine-*.zip --repo HoneyWhiteCloud/Bootvine-for-Android
     ```
2. **5 分钟公开源码安全边界快速自查**
   - 确认二进制与公开源码严格对应后，可通过以下极简边界快速审阅源码本身无恶意行为：
     - **零网络库与零外联能力**：核查 [`Cargo.toml`](../Cargo.toml) 与 [`bootvine-android/Cargo.toml`](../bootvine-android/Cargo.toml) 依赖列表（仅含 `clap`、`ratatui-core`、`rustix` 文件/时钟特性、`serde`、`toml`），无任何 HTTP、Socket 或网络通信依赖，全程零联网请求、零遥测上报；
     - **全工作区禁止 `unsafe`（`#![forbid(unsafe_code)]`）**：杜绝裸指针与内存破坏隐藏载荷（可执行 `grep -rn "unsafe" bootvine-android/ bootvine-screen/` 验证）；
     - **纯免挂载（`skip_mount`）与脚本全透明**：仅含 3 个简短可读的 Shell 脚本（`customize.sh`、`post-fs-data.sh`、`action.sh`）与单文件 [`SurfaceHost.java`](../android-surface-host/src/bootvine/SurfaceHost.java)，不挂载或修改任何系统分区，运行期日志仅写内存 `/dev/bootvine*`。
3. **零信任终极方案：自行 Clone 源码审阅并本地自编译（功能 100% 完全一致）**
   - 若你坚持彻底的零信任原则、不信任任何预编译分发包，可直接克隆本仓库源码，审阅全部代码后按 **[源码编译与打包指南](./BUILD.md)** 在本地自行编译打包刷入：
     ```bash
     git clone https://github.com/HoneyWhiteCloud/Bootvine-for-Android.git
     ```
   - 本地自编译产出的模块包除在 WebUI 顶栏如实展示「本地自编译构建（非官方构建签名）」渠道横幅外，**三档运行规格、多厂商探针、莫奈动态取色、画布模拟器与免重启热更新等所有功能与官方正式版 100% 完全相同，无任何体验或功能差异**。
