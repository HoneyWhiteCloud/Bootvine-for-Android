# 版本号与发布渠道说明（Neuro-Channel Release Spec）

**语言 / Language**: **简体中文** | [繁體中文 (臺灣)](../zh-TW/RELEASES.md) | [English](../en/RELEASES.md) · [返回首页](../../README.md)

---

本项目在 GitHub Releases 标题、更新日志与紧凑版本徽章中采用 **神经递质 / 激素体系（Neuro-Channel Release Spec）** 作为发布渠道命名，并与标准软件发布渠道锚点并列展示，方便快速判断当前版本的稳定性、定位与适用场景。

## 1. 六通道对照表（首字母零冲突）

英文首字母 `A / C / M / D / E / S` 与中文拼音首字母 `S / P / T / D / N / X` 均无冲突：

| 通道定位 | 命名 | 代号 | 角色气质 | GitHub Release 属性 |
| :--- | :--- | :---: | :--- | :--- |
| **Hotfix / Alpha** | 肾上腺素 · Adrenaline | `A` | 紧急救火强心针 / 极限实验原型 | 按目标基线决定（正式热修为 `Release`；预发布热修或 Alpha 实验原型为 `Pre-release`） |
| **Canary** | 皮质醇 · Cortisol | `C` | 最前沿探雷，随时应激翻车 | `Pre-release` |
| **Nightly** | 褪黑素 · Melatonin | `M` | 深夜 CI 自动出炉，每日生肉 | `Pre-release` |
| **Preview** | 多巴胺 · Dopamine | `D` | 抢先尝鲜，即时正反馈 | `Pre-release` |
| **Stable** | 内啡肽 · Endorphin | `E` | 历经打磨，持久省心 | `Latest Release` |
| **LTS** | 血清素 · Serotonin | `S` | 长期支持，情绪极其稳定 | `Release`（独立维护线，不覆盖新版 Latest） |

> **拼写约定**：肾上腺素英文固定写作 **`Adrenaline`**（不使用 `Epinephrine`，避免与内啡肽 `Endorphin` 的代号 `E` 冲突）。

---

## 2. 如何看懂版本号与后面的标识？

本项目遵循**「底层守规矩，表层玩浪漫」**原则：底层版本号严格遵守标准 SemVer 以保证 KernelSU / APatch / Magisk 升级排序与 `versionCode` 推算完全可靠，表层 Release 标题与日志则附加方括号代号与神经递质通道名。

### 标题与紧凑徽章示例

| 展示形式 | 示例 | 含义 |
| :--- | :--- | :--- |
| GitHub Release 标题（稳定版） | `Bootvine for Android v0.3.2 [E] 内啡肽版 · Endorphin (Stable)` | 经过充分打磨测试的日常推荐稳定版（`Latest Release`） |
| GitHub Release 标题（长期支持版） | `Bootvine for Android v0.3.3 [S] 血清素版 · Serotonin (LTS)` | 独立维护线长期支持版（`Release`，不覆盖新版 `Latest`） |
| GitHub Release 标题（预览版） | `Bootvine for Android v0.3.2-rc.1 [D] 多巴胺版 · Dopamine (Preview)` | 抢先预览版（`Pre-release`），包含新特性但仍有风险 |
| GitHub Release 标题（热修 / Alpha） | `Bootvine for Android v0.3.3 [A] 肾上腺素版 · Adrenaline (Hotfix)`<br/>`Bootvine for Android v0.3.2-alpha.3 [A] 肾上腺素版 · Adrenaline (Alpha)` | 针对严重缺陷的紧急热修复补丁或极限实验原型 |
| GitHub Release 标题（每日 / 金丝雀） | `Bootvine for Android v0.3.3-alpha.20261221 [M] 褪黑素版 · Melatonin (Nightly)`<br/>`Bootvine for Android v0.3.3-alpha.0.20261221 [C] 皮质醇版 · Cortisol (Canary)` | 自动日期型 SemVer 滚动构建（`Pre-release`，兼容不可变发布） |
| `CHANGELOG.md` 版本标题 | `## v0.3.3 [A] 肾上腺素版 · Adrenaline (Hotfix)` | 更新日志中的统一版本小节标题（同步供发布工作流自动提取通道与日志） |
| WebUI 顶栏 / 日志紧凑徽章 | `v0.3.2 [E]` · `v0.3.2-rc.1 [D]` · `v0.3.2-alpha.3 [A]` | WebUI 顶栏、日志与 CLI 输出使用的单字母方括号通道标识（`[A]`～`[S]`） |

### 底层 Git Tag 与 SemVer 对应规则

为避免破坏 SemVer 大小排序（例如避免将 `melatonin` 与 `dopamine` 直接写入预发布段导致升级判断错乱），Git Tag 与 `module.prop` 始终使用标准 SemVer 格式：

- **内啡肽版 (`[E]` / Stable)**：`vX.Y.Z`（例：`v1.2.0`）
- **血清素版 (`[S]` / LTS)**：`vX.Y.Z`（位于 `lts/vX.Y` 维护分支，仅递增 Patch 号）
- **肾上腺素版 (`[A]` / Hotfix 或 Alpha)**：正式紧急热修递增补丁号 `vX.Y.(Z+1)`；预发布热修或极限实验原型顺延预发布序号（如 `v0.3.2-alpha.3`）
- **多巴胺版 (`[D]` / Preview)**：`vX.Y.Z-beta.N` 或 `vX.Y.Z-rc.N`（例：`v1.3.0-rc.1`）
- **褪黑素版 (`[M]` / Nightly)**：`vX.Y.Z-alpha.YYYYMMDD`（日期型不可变 SemVer 标签；因启用 GitHub Immutable Releases，不接受可变裸标签 `nightly`）
- **皮质醇版 (`[C]` / Canary)**：`vX.Y.Z-alpha.0.YYYYMMDD`（日期型不可变 SemVer 标签；不接受可变裸标签 `canary`）

---

## 3. 如何选择适合自己的版本？

- **主力机日常使用**：优先选择 **`[E]` 内啡肽版（Stable）** 或 **`[S]` 血清素版（LTS）**，稳定性最高。
- **体验最新功能 / 参与反馈**：可尝试 **`[D]` 多巴胺版（Preview）**，刷入前建议提前了解 [安装、WebUI 与救砖](./USAGE.md) 中的安全退出与救砖方式。
- **尝鲜追踪前沿提交 / 测试验证**：**`[M]` 褪黑素版（Nightly）**、**`[C]` 皮质醇版（Canary）** 及实验性质的 **`[A]` 肾上腺素版（Alpha）** 仅建议测试环境或有救砖经验的用户使用，不建议直接用于主力设备。
- **遇到紧急致命缺陷**：留意同基线下的 **`[A]` 肾上腺素版（Hotfix）** 补丁发布。

无论选择哪个通道，官方 GitHub Releases 产物均附带 RSA-2048 清单签名与 GitHub SLSA Build Provenance 构建溯源证明，核验方式请参见 [安全与溯源验证](./SECURITY.md)。
