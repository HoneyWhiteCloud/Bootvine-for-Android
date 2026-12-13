# Security Rationale & Official No-Malware Provenance Verification

**Language / 语言**: [简体中文](../zh-CN/SECURITY.md) | [繁體中文 (臺灣)](../zh-TW/SECURITY.md) | **English** · [Back to Home](../../README_EN.md)

---

## 1. Why Does Bootvine Verify Build Signatures and File Integrity?

Android Root modules—especially those running `post-fs-data.sh` early-boot hooks, `action.sh`, and native daemons—execute with unrestricted superuser privileges (`uid=0` Root). When open-source Root modules are mirrored across file-sharing drives, chat groups, or third-party forums, they face a high risk of **repackaging attacks**:

- A malicious redistributor can unpack an official ZIP, append a few hidden commands to `customize.sh`, `post-fs-data.sh`, or WebUI root shell calls—or swap in a trojanized binary—and re-upload the archive as an "optimized mirror", silently executing arbitrary malicious payloads as `root` during early boot (stealing private data, planting persistent backdoors, or corrupting partitions).
- To defend users against third-party tampering, both the native Rust daemon ([`build_provenance.rs`](../../bootvine-android/src/build_provenance.rs)) and the WebUI frontend ([`build-verify.js`](../../packaging/ksu-module/webroot/js/build-verify.js)) perform **mutually interlocked offline RSA-2048 manifest signature verification and full-file SHA-256 integrity checks**:
  - If any binary, DEX archive, boot script, or WebUI file is altered or replaced—or if untracked files are injected into `webroot/`—the flash console, the floating WebUI notice banner (dismissible for the current session), and `/dev/bootvine.log` immediately flag **"Unofficial build signature"** to warn you that the package is not an authentic unmodified release.
  - **Zero Feature Restrictions**: Provenance verification is strictly for tamper alerting and channel transparency; it **never disables, locks, or degrades any module feature**.

---

## 2. How to Independently Verify That Official Releases Contain Zero Malicious Code

An official signature proves a ZIP was not tampered with by third parties, while users should *also* be able to verify that **the official release itself contains no hidden backdoors** without blindly trusting the maintainer's word. You can verify this independently across three progressive layers:

### Layer 1: Cryptographic Build Provenance (GitHub SLSA Build Provenance + Sigstore Rekor)

- Official release ZIPs are **never compiled in a black box on a developer's personal workstation**. Every release is built 100% inside isolated, ephemeral GitHub-hosted Runners directly from a GPG-signed public commit via [`release.yml`](../../.github/workflows/release.yml), attested with GitHub's official **`actions/attest-build-provenance` (Sigstore Fulcio OIDC certificate + immutable Rekor transparency log)**, and locked with **GitHub Immutable Releases**.
- This provides cryptographic proof that **the ZIP you downloaded corresponds 1-to-1 to the exact public commit and build workflow in this repository** (even the repository maintainer cannot slip unreviewed local code into an attested artifact). Inspect public attestations anytime under [`/attestations`](https://github.com/HoneyWhiteCloud/Bootvine-for-Android/attestations), or verify mathematically in one command with GitHub CLI:
  ```bash
  gh attestation verify bootvine-*.zip --repo HoneyWhiteCloud/Bootvine-for-Android
  ```

### Layer 2: 5-Minute Public Source Security-Boundary Audit

Once `gh attestation verify` confirms the binary matches the public source tree, auditing the security boundary takes only minutes:

- **Zero Networking Crates & Zero Outbound Capability**: Inspect [`Cargo.toml`](../../Cargo.toml) and [`bootvine-android/Cargo.toml`](../../bootvine-android/Cargo.toml)—dependencies consist solely of `clap`, `ratatui-core`, `rustix` (`fs`/`time`), `serde`, and `toml`, with zero HTTP, socket, or networking libraries, zero network calls, and zero telemetry.
- **Workspace-Wide `#![forbid(unsafe_code)]`**: Eliminates raw pointer tricks and memory-corruption payloads across all Rust crates (verifiable via `grep -rn "unsafe" bootvine-android/ bootvine-screen/`).
- **Mountless (`skip_mount`) & Transparent Scripts**: Contains only 3 short, readable shell scripts (`customize.sh`, `post-fs-data.sh`, `action.sh`) and a single-file [`SurfaceHost.java`](../../android-surface-host/src/bootvine/SurfaceHost.java); modifies zero system partitions and writes runtime logs exclusively to RAM (`/dev/bootvine*`).

### Layer 3: Zero-Trust Ultimate Option — Clone, Audit & Self-Compile Locally (100% Feature Parity)

If you follow a strict zero-trust model and prefer not to run any prebuilt binary, clone this repository, audit the source tree directly, and build your own ZIP following the **[Source Build & Packaging Guide](./BUILD.md)**:

```bash
git clone https://github.com/HoneyWhiteCloud/Bootvine-for-Android.git
```

Aside from honestly displaying the `"Local self-compiled build (unofficial build signature)"` channel banner at the top of the WebUI, a locally compiled package offers **100% identical functionality—all three edition tiers, multi-vendor probes, Monet dynamic palettes, canvas simulator, and zero-reboot WebUI hot upgrades—with zero differences from official releases**.
