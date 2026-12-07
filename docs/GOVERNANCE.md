# 项目治理、分支保护与上游同步指南

本文档定义 `Bootvine-for-Android` 的 GitHub 仓库权限与分支保护配置、日常研发与发版规范，以及与上游 Codeberg 仓库（`wvhulle/bootvine`）的持续同步策略。

---

## 一、GitHub 网页端手动配置清单

首次启用本套流水线与治理规则时，请在 GitHub 仓库网页端依次完成以下配置：

### 1. 开启 Actions 读写权限与 Release 不可变性
1. 进入 **Settings -> General -> Releases**：
   - 勾选 **`Enable release immutability`** 并点击 **Save**（`modules.kernelsu.org` 官方模块仓库强制要求所有收录 Release 必须为 `immutable: true`）。
2. 进入 **Settings -> Actions -> General -> Workflow permissions**：
   - 勾选 **`Read and write permissions`** 并点击 **Save**（允许 [release.yml](../.github/workflows/release.yml) 自动发布不可变 GitHub Release，并允许 [sync-update-json.yml](../.github/workflows/sync-update-json.yml) 在正式版发布后回写 `update.json` 与 `CHANGELOG.md`）。
3. 登录 **[KernelSU 开发者门户（developers.kernelsu.org）](https://developers.kernelsu.org)**：
   - 点击 **安装 / 配置 App**，将官方只读校验 GitHub App（`KernelSU Modules`）授权至当前仓库，用于接收自动同步与 `KernelSU Modules` Check Run 报告。

### 2. 配置 `main` 分支保护规则集（Rulesets）
进入 **Settings -> Rules -> Rulesets -> New ruleset -> New branch ruleset**：
- **Ruleset Name**：`Protect main`
- **Enforcement status**：`Active`
- **Target branches**：点击 `Add target` -> 选择 **`Include default branch`**（`main`）
- **Branch rules 推荐勾选项**：
  - [x] **Restrict deletions**：禁止删除主分支
  - [x] **Block force pushes**：禁止 `git push --force` 改写主干历史
  - [x] **Require linear history**（推荐）：强制使用 Squash 或 Rebase merge，保持主干提交图线性清晰
  - [x] **Require signed commits**：强制要求 GPG 或 SSH 签名提交（本地可通过 `git config --global commit.gpgsign true` 开启）
  - [x] **Require a pull request before merging**：
    - 单人维护可将 `Required approvals` 设为 `0`（既能强制走 PR 触发全量 CI 检查，又无需额外账号审批）；多人协作建议设为 `1`；
    - 勾选 `Dismiss stale pull request approvals when new commits are pushed`。
  - [x] **Require status checks to pass**：点击 `Add checks` 添加 [ci.yml](../.github/workflows/ci.yml) 中的两个门禁任务（首次运行过一次 `ci.yml` 后即可在搜索框中选到）：
    - `Static Checks & Unit Tests`
    - `Android Cross-Compile & Package`

> [!IMPORTANT]
> **Rulesets 与 `update.json` 自动回写的联动说明**：
> - **若仅开启「Require signed commits（要求签名提交）」**：[sync-update-json.yml](../.github/workflows/sync-update-json.yml) 已通过 GitHub GraphQL `createCommitOnBranch` 接口提交，由 GitHub 官方自动附上 `Verified` 签名，**使用默认 `GITHUB_TOKEN` 即可直接自动回写，无需额外配置 Token**。
> - **若同时开启「Require a pull request before merging（强制要求 PR 合并）」**：默认 `GITHUB_TOKEN` 直接写 `main` 会被 PR 规则拦截；此时若仍希望正式版发布后自动免审回写 `update.json`，请执行以下两步：
>   1. 在上述 Ruleset 顶部的 **Bypass list** 点击 `Add bypass` -> 添加 **`Repository admin`**（模式设为 `Always allow`）；
>   2. 在个人 **Settings -> Developer settings -> Personal access tokens -> Fine-grained tokens** 生成一枚仅限当前仓库 `Contents: Read and write` 权限的 Token，存入仓库 **Settings -> Secrets and variables -> Actions**，命名为 **`RELEASE_SYNC_TOKEN`**。

### 3. 配置官方构建签名密钥（`BOOTVINE_BUILD_SIGN_KEY`）
为区分官方正式版 Release、CI 非稳定测试构建与用户本地自编译包，打包流水线会通过 [generate-build-info.py](../scripts/generate-build-info.py) 生成包含全量核心文件 SHA-256 清单的 `webroot/js/build-info.js`，并使用 RSA-2048 私钥进行签名；WebUI 启动时由 [build-verify.js](../packaging/ksu-module/webroot/js/build-verify.js) 离线验签并核对设备端已安装文件的实时 SHA-256：
- 进入仓库 **Settings -> Secrets and variables -> Actions -> New repository secret**：
  - **Name**：`BOOTVINE_BUILD_SIGN_KEY`
  - **Secret**：填入与内置公钥配对的 RSA-2048 私钥完整 PKCS#8 PEM 文本（含首尾 `BEGIN` / `END` 标头行，严禁提交至 Git 仓库）。
- **各构建渠道在 WebUI 顶栏的持久化提示策略**：
  - **官方正式版（`release` + 官方签名校验通过 + 真机文件 SHA-256 一致）**：不显示提示横幅；
  - **官方预发布版 / CI 测试构建（`prerelease` / `ci`）**：常驻显示「预发布测试版 / CI 自动构建测试版（非正式稳定版）」横幅；
  - **用户本地自编译、第三方 Fork 构建或篡改替换文件**：常驻显示「本地自编译构建（非官方构建签名）」横幅。

---

## 二、分支命名、提交约定与自动发版 SOP

### 1. 短生命周期分支命名规范
所有改动均从最新 `main` 拉出短分支，合并后及时删除：

| 分支前缀 | 适用场景 | 准入要求 |
| :--- | :--- | :--- |
| `feat/<topic>` | 新增机型/厂商探针、WebUI 功能、新配置项（如 `feat/samsung-probe`） | 通过 CI 全量检查 + 至少预览模式验证 |
| `fix/<topic>` | 修复特定 Android 版本、日志解析或 UI 缺陷（如 `fix/sdk29-apex-path`） | 通过 CI 全量检查 + 对应场景复现验证 |
| `exp/<topic>` | **高风险底层实验隔离分支**：涉及 `SurfaceHost` 隐藏 API 反射、`BLASTBufferQueue`、`init.zygote*.rc` 环境变量、`post-fs-data.sh` 早期钩子或 16KB 页对齐调整 | **必须完成真机或容器冷启动重启（Cold Reboot）验证**，确认无黑屏/残留后再提 PR |
| `ci/<topic>` / `chore/<topic>` | 构建脚本、GitHub Actions、依赖升级与工程整理 | 通过 CI 全量检查 |
| `docs/<topic>` | 中英文 README、CHANGELOG 或治理文档修订 | 通过 CI 静态检查 |

### 2. Conventional Commits 提交规范
提交信息统一采用 `<type>(<scope>): <summary>` 格式，便于 `release.yml` 自动汇总变更日志：
- 常用 `type`：`feat`、`fix`、`perf`、`refactor`、`build`、`ci`、`docs`、`chore`
- 常用 `scope`：`android`、`screen`、`surface-host`、`webui`、`ksu-module`、`probe`、`release`
- 示例：
  - `feat(probe): add Qualcomm boot_kpi milestone parser`
  - `fix(surface-host): guard DisplayToken reflection on Android 11`

### 3. 标签驱动不可变发版流程（Tag -> Immutable Release -> `modules.kernelsu.org` & `update.json`）
[release.yml](../.github/workflows/release.yml) 集成官方发布 Action `KernelSU-Modules/tools/actions/module-release`，在推送 `v*` 标签时自动同步 `module.prop` 与 `webroot/index.html` 版本号（`bootvine-android` 在运行期从 `module.prop` 动态读取版本以保持仅 WebUI 更新时后端二进制 SHA-256 恒定，从而支持免重启热更新），按公式计算全局单调递增的整数 `versionCode`，并通过 **Draft -> 上传单一通用包 `bootvine-<versionCode>-<version>.zip` -> 发布锁定为 Immutable Release** 流程完成发版：
- **手动预检（Dry-Run）**：发版前可在 GitHub Actions 页面手动触发 `Release` 工作流（保持 `dry_run: true`，可选填入拟发版本号如 `v0.2.5`），在不创建 Release、不消耗不可变版本号的前提下完整校验 [module.yaml](../module.yaml)、[STORE.md](./STORE.md)、`module.prop` 与 ZIP 结构。
- **正式版标签（`vX.Y.Z`，其中 `Y < 100`、`Z < 10`）**：`versionCode = X * 10000 + Y * 100 + Z * 10`（例如 `v0.2.5 -> 250`、`v0.3.0 -> 300`；当补丁号达到 `.9` 后下一版本应进位至 `Y + 1`），自动发布正式不可变 Release，几分钟内同步至 `modules.kernelsu.org` 并触发 `update.json` 在线更新源回写。
- **预发布标签（`vX.Y.Z-alpha.N` / `-beta.N` / `-rc.N`，其中 `N` 为 `1..3`）**：自动映射至上一正式版与目标正式版之间的预留区间（如 `v0.2.5-alpha.1 -> 241`、`-beta.1 -> 244`、`-rc.1 -> 247`），**自动勾选 GitHub `Pre-release`**（注意：RC 同样计入官方 `versionCode` 最高水位线，切勿倒退版本号），不会修改稳定版渠道或 `main` 分支上的 `update.json`。

```bash
# 创建附带更新说明的附注/签名标签（多个 -m 单行写法同时兼容 Windows CMD / PowerShell / Bash）：
git checkout main && git pull --ff-only
git tag -a v0.2.5 -m "v0.2.5" -m "- Adapt metadata & immutable release workflow for KernelSU Modules" -m "- Auto-proceed on in-place upgrades and preserve config.toml"
git push origin v0.2.5
```

---

## 三、上游 `bootvine`（Codeberg）同步与解耦策略

本项目上游为 `https://codeberg.org/wvhulle/bootvine.git`。为确保既能持续吸收上游状态机与视图算法改进，又不破坏 Android 端定制能力，遵循以下解耦边界与同步流程：

### 1. 架构解耦边界
- **`bootvine-screen/`（上游共享核心层，已同步至 `v0.2.0`）**：
  - 保持**纯函数与平台无关性**（不引入 Android 路径、`rustix` 系统调用或 `app_process` 逻辑）；
  - 完整保留上游 `kmscon`（Powerline / Nerd Font）与 `console`（Linux VT 纯 ASCII / Unicode 串珠）两套显示字形风格，Android 侧针对窄屏手机的增强（如精简双列 `TreeColumnMode`、`PanelOptions` 子面板显隐控制）统一收敛在 `screen_settings` / `PanelOptions` 可选开关中，默认值尽量贴近上游行为，降低合并冲突面积。
- **`bootvine-android/` · `android-surface-host/` · `packaging/ksu-module/`（Android 专属层）**：
  - 100% 独立于上游目录结构，仅通过公开 Rust API 单向调用 `bootvine-screen`，上游同步永远不会波及这些目录。

### 2. 配置只读 `upstream` 远端（仅首次执行）
```bash
git remote add upstream https://codeberg.org/wvhulle/bootvine.git
# 禁用向 upstream 推送，防止误操作
git remote set-url --push upstream DISABLED
git remote -v
```

### 3. 定期检视与定向同步步骤
```bash
# 1. 拉取上游最新提交
git fetch upstream

# 2. 仅对比上游在 bootvine-screen/ 目录下的演进差异
git log --oneline HEAD..upstream/main -- bootvine-screen/
git diff HEAD..upstream/main -- bootvine-screen/

# 3. 切出同步专用分支，定向挑拣或检出上游 bootvine-screen 改动
git checkout -b chore/sync-upstream-screen main
git cherry-pick -x <upstream-commit-sha>
# （若上游提交同时修改了桌面端 systemd crate，可在冲突时 git rm 桌面专属目录，仅保留 bootvine-screen/）

# 4. 运行严格门禁与全量单元测试，确认直屏双列与面板裁剪回归通过后发起 PR
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
```
