# 安全校验原因与官方无恶意代码验证指南

**语言 / Language**: **简体中文** | [繁體中文 (臺灣)](../zh-TW/SECURITY.md) | [English](../en/SECURITY.md) · [返回首页](../../README.md)

---

## 1. 为什么安装包与运行期要进行构建签名与完整性校验？

Root 模块（尤其是包含 `post-fs-data.sh` 开机早期钩子、`action.sh` 与原生守护进程的模块）在 Android 系统中默认以最高权限（`uid=0` Root）运行。在网盘、社群或第三方论坛二次搬运过程中，开源模块极易面临**「解包重打包投毒（Repackaging Attack）」**风险：

- 恶意搬运者只需解压官方 ZIP，在 `customize.sh`、`post-fs-data.sh`、前端 Root 调用脚本中追加几行隐蔽命令，或替换篡改后的二进制文件，再伪装成“原版搬运 / 优化版”重新分发，即可借用模块的 Root 权限在开机最早阶段静默执行任意恶意代码段（如窃取隐私数据、植入持久化后门或破坏分区）。
- 为防范此类第三方篡改，本模块在 `bootvine-android` 原生 Rust 二进制（[`build_provenance.rs`](../../bootvine-android/src/build_provenance.rs)）与 WebUI 前端（[`build-verify.js`](../../packaging/ksu-module/webroot/js/build-verify.js)）中实现了**双向互锁的 RSA-2048 清单签名与全文件 SHA-256 完整性校验**：
  - 一旦模块内任何二进制、DEX、启动脚本或 WebUI 文件被修改、替换，或 `webroot/` 被注入额外未追踪文件，刷入控制台、WebUI 顶部悬浮横幅（本次会话内可关闭）及 `/dev/bootvine.log` 诊断日志都会立即提示 **「非官方构建签名」**，警示用户当前安装包并非官方原版构建产物。
  - **零功能限制承诺**：该机制仅用于构建来源识别与防篡改告警，**绝不限制、锁死或阉割任何模块功能**。

---

## 2. 如何证明并独立验证官方发布包「无恶意代码」？

“官方签名”只能证明安装包未经第三方篡改；若你希望进一步确认**官方发布包本身也未夹带任何隐藏恶意代码**，可通过以下三层递进方式独立核验（无需盲目信任维护者个人声明）：

### 第一层：密码学构建溯源证明（GitHub 官方 SLSA Build Provenance + Sigstore 透明账本）

- 官方 Release 安装包**并非在维护者个人电脑上黑盒编译上传**，而是 100% 在 GitHub 官方隔离无状态云端 Runner 中，由公开的 [`release.yml`](../../.github/workflows/release.yml) 从 GPG 签名的公开 Git Commit 直接编译，并通过 GitHub 官方 **`actions/attest-build-provenance`（Sigstore Fulcio OIDC 证书 + Rekor 不可篡改公开透明日志）** 对产物 SHA-256 生成权威证明，同时启用 **GitHub Immutable Release（不可变发布锁定）**。
- 这从密码学上保证了**下载到的 ZIP 与仓库当前公开源码和编译脚本严格对应**（连仓库维护者本人也无法私自塞入未公开代码却通过 GitHub 官方构建证明）。任何人均可在仓库 [`/attestations`](https://github.com/HoneyWhiteCloud/Bootvine-for-Android/attestations) 页面公开查验，或在本地使用 GitHub CLI 一行命令完成数学验证：
  ```bash
  gh attestation verify bootvine-*.zip --repo HoneyWhiteCloud/Bootvine-for-Android
  ```

### 第二层：5 分钟公开源码安全边界快速自查

确认二进制与公开源码严格对应后，可通过以下极简边界快速审阅源码本身无恶意行为：

- **零网络库与零外联能力**：核查 [`Cargo.toml`](../../Cargo.toml) 与 [`bootvine-android/Cargo.toml`](../../bootvine-android/Cargo.toml) 依赖列表（仅含 `clap`、`ratatui-core`、`rustix` 文件/时钟特性、`serde`、`toml`），无任何 HTTP、Socket 或网络通信依赖，全程零联网请求、零遥测上报；
- **全工作区禁止 `unsafe`（`#![forbid(unsafe_code)]`）**：杜绝裸指针与内存破坏隐藏载荷（可执行 `grep -rn "unsafe" bootvine-android/ bootvine-screen/` 验证）；
- **纯免挂载（`skip_mount`）与脚本全透明**：仅含 3 个简短可读的 Shell 脚本（`customize.sh`、`post-fs-data.sh`、`action.sh`）与单文件 [`SurfaceHost.java`](../../android-surface-host/src/bootvine/SurfaceHost.java)，不挂载或修改任何系统分区，运行期日志仅写内存 `/dev/bootvine*`。

### 第三层：零信任终极方案——自行 Clone 源码审阅并本地自编译（功能 100% 一致）

若你坚持彻底的零信任原则、不信任任何预编译分发包，可直接克隆本仓库源码，审阅全部代码后按 **[源码编译与打包指南](./BUILD.md)** 在本地自行编译打包刷入：

```bash
git clone https://github.com/HoneyWhiteCloud/Bootvine-for-Android.git
```

本地自编译产出的模块包除在 WebUI 顶栏如实展示「本地自编译构建（非官方构建签名）」渠道横幅外，**三档运行规格、多厂商探针、莫奈动态取色、画布模拟器与免重启热更新等所有功能与官方正式版 100% 完全相同，无任何体验或功能差异**。
