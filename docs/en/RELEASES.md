# Versioning & Release Channels (Neuro-Channel Release Spec)

**Language / 语言**: [简体中文](../zh-CN/RELEASES.md) | [繁體中文 (臺灣)](../zh-TW/RELEASES.md) | **English** · [Back to Home](../../README_EN.md)

---

This project uses the **Neuro-Channel Release Spec (a neurotransmitter / hormone naming system)** in GitHub Release titles, changelogs, and compact version badges, always paired alongside standard release channel anchors so you can tell a build's stability, role, and intended audience at a glance.

## 1. Six-Channel Reference Table (Zero Initial-Letter Collisions)

The English initials `A / C / M / D / E / S` and Chinese pinyin initials `S / P / T / D / N / X` are completely collision-free:

| Channel Role | Name | Code | Character / Profile | GitHub Release Flag |
| :--- | :--- | :---: | :--- | :--- |
| **Hotfix / Alpha** | Adrenaline (肾上腺素) | `A` | Emergency defibrillator shot / extreme experimental prototype | Depends on baseline (`Release` for stable hotfixes; `Pre-release` for pre-release hotfixes or Alpha prototypes) |
| **Canary** | Cortisol (皮质醇) | `C` | Bleeding-edge minefield probe; prone to stress-induced crashes at any time | `Pre-release` |
| **Nightly** | Melatonin (褪黑素) | `M` | Automated late-night CI raw build served fresh daily | `Pre-release` |
| **Preview** | Dopamine (多巴胺) | `D` | Early access to new features with instant reward; generally usable with some risk | `Pre-release` |
| **Stable** | Endorphin (内啡肽) | `E` | Battle-tested, calm, and reliable everyday recommendation | `Latest Release` |
| **LTS** | Serotonin (血清素) | `S` | Long-term support; ultra-stable mood with critical fixes & security patches only | `Release` (separate maintenance line; does not overwrite newer Latest) |

> **Fixed Spelling Rule**: Adrenaline is always spelled **`Adrenaline`** (never `Epinephrine`, avoiding any collision with `E` / `Endorphin`).

---

## 2. How to Read Version Numbers & Suffix Badges

The project separates strict machine-readable versioning from human-facing channel branding: underlying versions follow standard SemVer so KernelSU / APatch / Magisk upgrade ordering and `versionCode` calculation remain completely deterministic, while Release titles and logs display the bracketed channel code and neurotransmitter channel name.

### Title & Compact Badge Examples

| Format | Example | Meaning |
| :--- | :--- | :--- |
| GitHub Release title (Stable) | `Bootvine for Android v0.3.2 [E] 内啡肽版 · Endorphin (Stable)` | Thoroughly tested everyday recommended release (`Latest Release`) |
| GitHub Release title (LTS) | `Bootvine for Android v0.3.3 [S] 血清素版 · Serotonin (LTS)` | Separate maintenance-line long-term support release (`Release`; does not overwrite newer `Latest`) |
| GitHub Release title (Preview) | `Bootvine for Android v0.3.2-rc.1 [D] 多巴胺版 · Dopamine (Preview)` | Feature preview (`Pre-release`); usable for early feedback with moderate risk |
| GitHub Release title (Hotfix / Alpha) | `Bootvine for Android v0.3.3 [A] 肾上腺素版 · Adrenaline (Hotfix)`<br/>`Bootvine for Android v0.3.2-alpha.3 [A] 肾上腺素版 · Adrenaline (Alpha)` | Emergency hotfix patch for critical defects or experimental prototype |
| GitHub Release title (Nightly / Canary) | `Bootvine for Android v0.3.3-alpha.20261221 [M] 褪黑素版 · Melatonin (Nightly)`<br/>`Bootvine for Android v0.3.3-alpha.0.20261221 [C] 皮质醇版 · Cortisol (Canary)` | Automated date-based SemVer rolling builds (`Pre-release`, compatible with Immutable Releases) |
| `CHANGELOG.md` heading | `## v0.3.3 [A] 肾上腺素版 · Adrenaline (Hotfix)` | Standardized changelog section heading (parsed automatically by release workflows for channel & notes) |
| WebUI top-bar / log badge | `v0.3.2 [E]` · `v0.3.2-rc.1 [D]` · `v0.3.2-alpha.3 [A]` | Single-letter bracketed channel code (`[A]`–`[S]`) shown in the WebUI header, logs, and CLI output |

### Underlying Git Tags & Strict SemVer Mapping

To preserve standard SemVer precedence (preventing lexicographical ordering bugs such as `melatonin` sorting after `dopamine`), Git tags and `module.prop` strictly use standard SemVer identifiers:

- **Endorphin (`[E]` / Stable)**: `vX.Y.Z` (e.g., `v1.2.0`)
- **Serotonin (`[S]` / LTS)**: `vX.Y.Z` (on `lts/vX.Y` maintenance branches, incrementing patch only)
- **Adrenaline (`[A]` / Hotfix or Alpha)**: `vX.Y.(Z+1)` for stable emergency hotfixes; increments pre-release counter for pre-release hotfixes or Alpha prototypes (e.g., `v0.3.2-alpha.3`)
- **Dopamine (`[D]` / Preview)**: `vX.Y.Z-beta.N` or `vX.Y.Z-rc.N` (e.g., `v1.3.0-rc.1`)
- **Melatonin (`[M]` / Nightly)**: `vX.Y.Z-alpha.YYYYMMDD` (date-stamped immutable SemVer tags; mutable bare `nightly` tags are rejected for SemVer and GitHub Immutable Releases compatibility)
- **Cortisol (`[C]` / Canary)**: `vX.Y.Z-alpha.0.YYYYMMDD` (date-stamped immutable SemVer tags; mutable bare `canary` tags are rejected)

---

## 3. Which Channel Should You Choose?

- **Daily driver devices**: Prefer **`[E]` Endorphin (Stable)** or **`[S]` Serotonin (LTS)** for maximum reliability.
- **Testing new features / giving feedback**: Try **`[D]` Dopamine (Preview)**, and review the rescue & safe-exit instructions in [Usage, WebUI & Rescue](./USAGE.md) beforehand.
- **Tracking bleeding-edge commits / QA**: **`[M]` Melatonin (Nightly)**, **`[C]` Cortisol (Canary)**, and experimental **`[A]` Adrenaline (Alpha)** builds are meant for test environments or users comfortable with module rescue workflows—not primary devices.
- **Critical regressions**: Watch for **`[A]` Adrenaline (Hotfix)** patches targeting your current release line.

Regardless of channel, all official GitHub Release ZIPs include an RSA-2048 manifest signature and GitHub SLSA Build Provenance attestations. See [Security & Provenance](./SECURITY.md) for verification instructions.
