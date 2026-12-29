# Changelog / 更新日志

## v0.3.3 [E] Endorphin (Stable)

### 内啡肽正式版 · 更新亮点

- **WebUI 新增 Miuix 界面风格**。从右上角的调色盘切换 Material 3 和 Miuix，体验新的卡片、强调色和弹簧动效。界面偏好单独保存，不会改变开机画布主题。
- **同步上游 bootvine 至 v0.5.0，选择性吸收 v0.6.0 的部分提交**。`bootvine-screen` 更新了启动阶段、单元节点和屏幕组件，并移植宽屏时间轴颜色图例。开机画布和 WebUI 预览都会在空间不足时自动隐藏图例。
- **拖动导航滑块即可切页**。沿底栏横拖或沿侧栏竖拖，松手切换到目标页面。再次点按当前入口可回到页首。
- **启动报告和预览更易用**。报告分项展示耗时，可从节点直接定位到画布时间轴。通过返回键退出全屏预览时保留未保存的设置，也可以重新选回自定义配色。
- **改善高负载和旋转时的显示**。限制事件队列长度，避免启动完成信号抢在先前事件之前处理。显示端卡顿时不再阻塞写帧，屏幕方向或网格变化后会重新绘制完整画面。
- **加强更新校验**。收紧模块与 WebUI 的构建签名校验。同步稳定版更新源前会核对 ZIP 的 SHA-256，防止版本号回退。

**升级提示**　本版包含原生程序更新，支持保留 `config.toml` 覆盖安装。安装后请重启设备。模块版本码为 `3039000`。

### Endorphin · Release highlights

- **New Miuix style for the WebUI.** Use the palette in the top right to switch between Material 3 and Miuix. The new cards, accents and spring animations are independent of the boot canvas theme.
- **Updated to upstream bootvine v0.5.0 with selected changes from v0.6.0.** The renderer adopts the updated stages, units and screen widgets. Both the boot canvas and the WebUI preview show the backported timeline color legend when space permits.
- **Drag the navigation indicator** along the bottom bar or side rail and release to switch pages. Tap the active tab again to scroll to the top.
- **Explore boot reports and previews.** See a breakdown of boot time and jump from a report node to its place on the timeline. Back closes a full-screen preview without losing draft settings. Custom colors can be reselected.
- **More reliable rendering under load and after rotation.** Bounded queues preserve the order of pending events at boot completion. Frame writes no longer block on a slow display host, and grid changes trigger a full redraw.
- **Stronger update checks.** The module and WebUI validate build signatures more strictly. Stable update metadata is checked for ZIP digest mismatches and version code regressions before publication.

**Upgrade**　Install over your current version to keep `config.toml`. Reboot to load the updated native binaries. The module version code is `3039000`.

---

## v0.3.3-rc.3 [D] Dopamine (Preview)

> [!IMPORTANT]
> **多巴胺版 · Dopamine (Preview) 预览提示 / Preview Build Notice**
> 当前版本为抢先体验预览版，基本可用但仍存在潜在兼容风险，不建议主力生产环境直接刷入；升级前请做好 `config.toml` 配置备份。
> Preview release for early feature testing. Generally usable but may carry compatibility risks; avoid mission-critical daily drivers and back up `config.toml` before upgrading.

### 时间轴宽屏颜色图例、WebUI 交互动效修复与 CI 提速 / Timeline Color Legend, WebUI Press-Feedback Fix & CI Optimization
- **移植上游时间轴宽屏颜色图例并同步 WebUI 预览**：从上游 `v0.6.0`（`wvhulle/bootvine@c80030d`）移植自适应右对齐颜色图例至 `bootvine-screen`，保留本项目 `milestone` 里程碑配色槽位（`milestone / finished / failed / queued / running`），宽屏自动展示、竖屏窄屏自动隐藏；同步更新 WebUI 画布预览（`tui-canvas-renderer.ts`）并补齐宽/窄屏单元测试。
- **修复 WebUI 按压反馈与选中动效重叠**：将位移保留在导航指示器上并在双布局中平滑交叉淡入图标；在 MD3 与 Miuix 风格下统一使用指针绑定的透明按压反馈，避免与切换动画重叠，同时保留操作按钮水波纹，并补全指针释放、取消、失焦及卸载的 WebUI 契约测试。
- **CI 与 Nightly 构建路径优化**：对纯 WebUI/文档提交跳过 Android NDK 交叉编译，并将仅限 CI 的发版与校验脚本归类为非模块改动，避免文档或纯脚本变更触发无意义的 Nightly 构建。
- **Timeline Color Legend, WebUI Press-Feedback Fix & CI Optimization (EN)**: Ported the adaptive right-aligned Timeline color legend from upstream `v0.6.0` (`wvhulle/bootvine@c80030d`) into `bootvine-screen` while preserving the `milestone` color slot (`milestone / finished / failed / queued / running`), automatically hiding on narrow portrait viewports and mirrored in the WebUI canvas preview (`tui-canvas-renderer.ts`) with wide/narrow unit tests. Prevented WebUI press feedback from overlapping selection animations across MD3 and Miuix by keeping motion on the navigation indicator, crossfading icons, and scoping opacity feedback to the initiating pointer while retaining action button ripples. Optimized CI and Nightly workflows to skip Android NDK builds on WebUI/docs-only commits and classify CI-only release/verifier scripts as non-module changes.

---

## v0.3.3-rc.2 [D] Dopamine (Preview)

> [!IMPORTANT]
> **多巴胺版 · Dopamine (Preview) 预览提示 / Preview Build Notice**
> 当前版本为抢先体验预览版，基本可用但仍存在潜在兼容风险，不建议主力生产环境直接刷入；升级前请做好 `config.toml` 配置备份。
> Preview release for early feature testing. Generally usable but may carry compatibility risks; avoid mission-critical daily drivers and back up `config.toml` before upgrading.

### 上游 `bootvine-screen` v0.5.0 同步、Miuix 风格与动效打磨 / Upstream `bootvine-screen` v0.5.0 Sync, Miuix Styling & Motion Polish
- **同步上游 `bootvine-screen` v0.5.0 并适配 Android 渲染**：迁入强类型阶段/单元节点、全新屏幕组件与字形层级（`wvhulle/bootvine@52114838d4bc`），完整保留 Android 主题预设、旧版自定义配色字串/槽位双向兼容、紧凑布局及底部固定时间轴；`SurfaceHost` 改用 ASCII hex 跨 JNI 校验完整 Nerd Font 码位集，对齐 WebUI 模拟器与原生渲染器并补齐迟到事件与窄屏回归测试。
- **WebUI 新增 Miuix 风格、弹簧动效协调与时间轴节点定位**：新增独立于 `config.toml` 的 `uiStyle` 偏好与 Miuix 语义配色映射（动态色仅作用于强调色、保持中性背景与卡片独立）；接入 Folme 弹簧曲线、退场期 `inert` 保留、滑块步进按住连发与启动报告节点「在画布时间轴定位」；并修复宽屏 Miuix 外观弹窗上圆角被截平、停用态数值徽章误触下沉、`Md3Select` 定位与 `usePresence` 顺序、分页进场动画期间 `locate()` 坐标偏移及 Firefox `#simTimelineScrubber` 伪元素样式缺失。
- **原生 macOS NDK 交叉编译与三语展示素材刷新**：`build-android-module.sh` 与 `prepare-ci-assets.sh` 新增 macOS NDK 工具链探测及可移植 `strip_cr_inplace` / `sha256` / `d8` 查找逻辑；刷新三语 README 截图并更新 `bootvine-poster.svg` 以展示 Miuix 与时间轴回看流程。
- **Upstream `bootvine-screen` v0.5.0 Sync, Miuix Styling, Motion Polish & Review Fixes (EN)**: Synced upstream `bootvine-screen` v0.5.0 (`wvhulle/bootvine@52114838d4bc`) with typed stage/unit nodes, screen components, and glyph tiers while keeping Android themes, legacy color string/slot compatibility, compact layouts, and the pinned timeline; updated `SurfaceHost` to probe the full Nerd Font codepoint tier via ASCII hex across JNI, aligned WebUI previews with the native renderer, and expanded late-event/narrow-screen regression tests. Added Miuix UI styling (persisted separately from `config.toml` with neutral surfaces independent of Monet accents), shared Folme spring curves, inert overlay exit transitions, press-and-hold slider stepping, and report-node-to-snapshot timeline navigation, followed by review fixes for wide-screen Miuix sheet rounding, disabled badge press guards, `Md3Select` `positionPopover`/`usePresence` ordering, untransformed `locate()` scroll checks during tab transitions, and Firefox `#simTimelineScrubber` pseudo-elements with improved light-mode 0% thumb contrast. Added native macOS NDK cross-compile & portable shell support in `build-android-module.sh`/`prepare-ci-assets.sh` and refreshed trilingual README showcase screenshots and `bootvine-poster.svg`.

---

## v0.3.3-rc.1 [D] Dopamine (Preview)

> [!IMPORTANT]
> **多巴胺版 · Dopamine (Preview) 预览提示 / Preview Build Notice**
> 当前版本为抢先体验预览版，基本可用但仍存在潜在兼容风险，不建议主力生产环境直接刷入；升级前请做好 `config.toml` 配置备份。
> Preview release for early feature testing. Generally usable but may carry compatibility risks; avoid mission-critical daily drivers and back up `config.toml` before upgrading.

### 安全加固、运行时韧性与 Neuro-Channel 六通道发布流水线 / Security Hardening, Runtime Resilience & Neuro-Channel Pipeline
- **构建溯源信封、非阻塞帧管道与发布同步安全加固**：加固 Rust `build_provenance.rs` 与 WebUI `build-verify.ts` 对 RSA-2048 清单信封的严格解析与防原型污染校验；将 `SurfaceHost` 帧协议与 `runtime/surface_host.rs` 写入链路升级为非阻塞 I/O、帧长校验与背压丢帧保护，消除显示后端卡顿导致的渲染阻塞；在 `scripts/neuro_channel.py` 与 `sync-update-json.yml` 新增 HTTPS 资产链接、100 MiB 体积上限、GitHub API `sha256` 摘要强制校验与 `versionCode` 降级保护。
- **有界运行时队列、Shell/WebUI 韧性提升与文档对齐**：为 `watchers.rs`、`live_boot.rs` 及 `SurfaceHost.java` 增加队列容量与超时边界，防止极端启动日志风暴下内存失控；加固 `post-fs-data.sh`、`action.sh` 与 `prepare-ci-assets.sh` 并发/错误处理；增强 WebUI `bridge.ts`、`nerd-font-loader.ts`、`live-preview.ts` 与 `configStore.ts` 的异常兜底并扩展契约与 `BootProjectionTest` 回归测试，同步校准三语文档与 `STORE.md`。
- **Neuro-Channel 六通道不可变发版流水线升级**：引入单一事实源 `scripts/neuro_channel.py`（含 CI 自检）与 32 位宽槽单调递增 `versionCode`（`v0.3.3-rc.1 -> 3038001`），统一纯英文 Release / `CHANGELOG.md` 通道标题格式（`[D] Dopamine (Preview)`）；新增 `nightly.yml` 每日/金丝雀日期型不可变构建工作流、字节级 `scripts/verify-module-zip.py` 0755/零 CRLF 校验、全量 40 位 Commit SHA 固定与 Dependabot 分组更新。
- **Security Hardening, Runtime Resilience & Neuro-Channel 6-Channel Pipeline (EN)**: Hardened RSA-2048 build-provenance envelope validation across Rust (`build_provenance.rs`) and WebUI (`build-verify.ts`), switched `SurfaceHost` frame transport to non-blocking I/O with bounded write budgets and backpressure dropping, and enforced HTTPS URL, 100 MiB size cap, GitHub API `sha256` digest verification, and `versionCode` downgrade guards in `neuro_channel.py` and `sync-update-json.yml`. Added bounded runtime queues and timeout guards in `watchers.rs`, `live_boot.rs`, and `SurfaceHost.java`, hardened `post-fs-data.sh`/`action.sh`/`prepare-ci-assets.sh` and WebUI bridge/font-loader/config resilience with expanded contract & `BootProjectionTest` coverage, and aligned trilingual docs + `STORE.md`. Upgraded the release infrastructure with `scripts/neuro_channel.py` (32-bit monotonic `versionCode`, pure-English `[CODE] Name (Anchor)` titles, `[M]`/`[C]` immutable date-tag `nightly.yml`, byte-level `verify-module-zip.py`, 40-char SHA-pinned GitHub Actions, and Dependabot grouping).

---

## v0.3.2 [E] Endorphin (Stable)

### 全面重构与稳定性里程碑 / Architecture Modernization, Orientation Stabilization & Neuro-Channel Release
- **WebUI v2 现代架构重构与黄金排版对账**：基于 `Vite` + `TypeScript` + `Preact` + `@preact/signals` 重构完整前端工程并替代原 `webroot/` 下的 15 个原生脚本；采用经典 `IIFE` 单包（`<script defer src="./app.js">`）与三语 `<noscript>` 回退保证离线 WebView 兼容，实现非首屏 Tab 闲时懒挂载（`requestIdleCallback`）、`TopAppBar` 细粒度 Signal 订阅与紧凑 Neuro-Channel 版本徽章、`locales/{zh-CN,zh-TW,en}.ts` 静态拆分及 `CompatTab` 分组卡片默认展开；实现编译期 Demo 剥离（`STRIP_WEBUI_DEMO=1`）、三端 RSA-2048 溯源清单 1:1 对齐以及 CI 中 Rust ↔ TypeScript 五大核心排版算法黄金向量自动对账。
- **平板/手机方向锁定四象限防翻转与低延迟切屏监听**：在 `SurfaceHost` 中新增 `LockedOrientationState` 与 `resolvePresentationTurns()`，在 `portrait` / `landscape` 锁定模式下锚定不变的物理面板目标朝向并按 `(targetPhysicalRotation - sfRot) & 3` 执行完整四象限补偿（修复小米平板 8 等 `install=3` 设备在系统切屏时倒转 180° 及 `0 <-> 2` / `1 <-> 3` 漏检问题）；将主循环轮询降至 `100ms`，新增 `40ms` 独立线程 `bootvine-display-watch` 在 `overlay.lock` 下即时同步 BLAST 缓冲与重绘（覆盖 `auto` 收尾交接阶段），将切屏瞬态延迟压缩至 ≤ 40ms，并补全 `BootProjectionTest` 回归用例。
- **失败诊断面板与服务树体验升级**：重构 `Failure Panel` 为单行紧凑错误原因展示并应用主题强调色，新增日志严重级别前缀分类与剥离；为 `Service` / `Target` / `Scope` 节点引入语义类型图标并保护 Stage 标题行；修复排队单元转入失败状态时的渲染与计数遗漏。
- **Neuro-Channel 发布规范接入与三语文档刷新**：正式引入神经递质六通道规范（`A/C/M/D/E/S`），新增三语 `RELEASES.md` 并接入 `release.yml` 自动化标题与日志匹配；刷新三语 README 的 Tokyo Night SVG 海报与 v0.3.2 WebUI 截图展示。
- **WebUI v2, Locked Orientation Stabilization, Failure Panel Polish & Neuro-Channel Spec (EN)**: Migrated the WebUI to `Vite` + `TypeScript` + `Preact` + `@preact/signals` with classic `IIFE` offline bundling (`<script defer>` + trilingual `<noscript>`), `requestIdleCallback` deferred tab mounting, fine-grained `TopAppBar` Signal subscriptions with a compact Neuro-Channel version badge, statically split `locales/{zh-CN,zh-TW,en}.ts`, default-expanded `CompatTab` cards, compile-time demo stripping (`STRIP_WEBUI_DEMO=1`), 3-layer RSA-2048 provenance alignment, and CI-enforced Rust-to-TS golden layout parity. Added 4-quadrant `LockedOrientationState`, `resolvePresentationTurns()`, `100ms` polling, and a `40ms` `bootvine-display-watch` thread under `overlay.lock` in `SurfaceHost` (fixing 180-degree flips on `install=3` tablets like Xiaomi Pad 8 and missed 180-degree rotations while cutting transient rotation lag to <=40ms, backed by new `BootProjectionTest` cases). Upgraded `bootvine-screen`/`bootvine-android` failure rows (single-line telling reasons, themed colors, severity classification/stripping), `Service`/`Target`/`Scope` kind icons with guarded stage headings, and queued-to-failed unit accounting. Integrated Neuro-Channel Release Spec (`A/C/M/D/E/S`) into `release.yml` and trilingual `RELEASES.md`, and refreshed README Tokyo Night SVG poster and v0.3.2 showcase assets.

---

## v0.3.2-alpha.3 [A] Adrenaline (Alpha)

### 显示方向锁定修复与响应加速 / Display Orientation Stabilization & Fast Rotation Watch
- **修复平板/手机锁定显示方向时系统切屏导致的 180° 翻转与漏检**：在 `SurfaceHost` 中新增 `LockedOrientationState` 与 `resolvePresentationTurns()`，在 `portrait` / `landscape` 锁定模式下锚定不变的物理面板目标朝向，并结合 SurfaceFlinger 实测 `BootProjection`、`installOrientation` 与 `DisplayManager.rotation` 计算完整四象限补偿 `(targetPhysicalRotation - sfRot) & 3`（解决小米平板 8 等 `install=3` 设备在 `orient=portrait` 下 `dmRot 0 -> 1` 倒转 180° 以及 `0 <-> 2` / `1 <-> 3` 漏检问题）。
- **低延迟独立显示旋转监听与全锁同步**：将主循环轮询间隔降至 `100ms`，新增 `40ms` 独立守护线程 `bootvine-display-watch` 监听 `IDisplayManager` 方向变化并在 `overlay.lock` 下即时重建 BLAST 缓冲与重绘当前缓存帧（同步覆盖 `auto` 模式收尾交接阶段），将系统切屏时的瞬态错位窗口由 300–650ms 压缩至 ≤ 40ms；补充 `BootProjectionTest` 全四象限平板/手机与未知 `install` 校准回归用例。
- **文档与海报视觉刷新**：更新三语 README 的 Tokyo Night SVG 海报与 v0.3.2 WebUI 截图展示。
- **Locked Orientation 4-Quadrant Stabilization & <=40ms Rotation Watch (EN)**: Added `LockedOrientationState` and `resolvePresentationTurns()` in `SurfaceHost` to anchor an invariant physical target orientation for `portrait`/`landscape` modes using live `BootProjection`, `installOrientation`, and `DisplayManager.rotation`, fixing 180-degree flips on `install=3` tablets (e.g. Xiaomi Pad 8 `dmRot 0 -> 1` in `portrait`) and missed `0 <-> 2`/`1 <-> 3` rotations. Lowered main-loop display polling to `100ms` and added a `40ms` `bootvine-display-watch` thread under `overlay.lock` to immediately resize BLAST buffers and re-blit cached frames across both locked rotations and `auto` finishing handoffs (reducing transient lag from 300–650ms to <=40ms). Expanded `BootProjectionTest` across all 4 quadrants and unknown-install calibration, and refreshed trilingual README Tokyo Night SVG poster & v0.3.2 WebUI showcase assets.

---

## v0.3.2-alpha.2 [A] Adrenaline (Alpha)

### 架构升级、性能优化与兼容性加固 / Architecture Modernization, Perf & Compatibility Hardening
- **WebUI 工程化全面重构与按需懒挂载（`Vite` + `TypeScript` + `Preact` + `@preact/signals`）**：在根目录新建 `webui/` 前端工程，采用零外部 CDN 依赖的 `es2020` 离线打包替换 `packaging/ksu-module/webroot/` 下原有的 15 个手写原生 JS/CSS 脚本，并拆分为强类型 `locales/{zh-CN,zh-TW,en}.ts` 三语词典；`AppShell` 在启动遮罩退场后通过 `requestIdleCallback` 闲时分片挂载非首屏 Tab 降低首屏耗时，`TopAppBar` 抽离模块级 `effectiveTierComputed` 与 `<UnsavedTopBadge />` 实现滑块拖动零重绘，`panel-compat` 下 `cardCheckSystem` / `cardCheckKernel` / `cardCheckDevice` 三组兼容性卡片改为默认展开。
- **纯 TypeScript Canvas 比例模拟器引擎解耦**：将 `tui-simulator` 拆分为纯 TS 网格布局、模拟与真机快照场景构建、锁屏壁纸探测与 MIME 嗅探、Nerd Font 动态加载及高性能 Canvas 渲染流水线，由 `@preact/signals` `effect()` 驱动按帧节流重绘与边距高亮。
- **离线 WebView 极限兼容性加固**：将生产包 `app.js` 改为经典自执行闭包格式（`format: "iife"`）并通过 `<script defer src="./app.js">` 加载，移除 `<script type="module">` 与 `crossorigin` 属性，避免在 `file://` 或非标 `shouldInterceptRequest` MIME 管理器下拒载白屏；在 `#app` 内补充三语 `<noscript>` 静态回退提示。
- **编译期 Demo 剥离、三端溯源对齐与 Rust 黄金排版对账**：用 Vite `__ENABLE_BROWSER_DEMO__` + Rollup 摇树剔除（`STRIP_WEBUI_DEMO=1`）替代原 `scripts/strip-webui-demo.py`；将前后端 7 项核心必选清单常量 1:1 对齐至 Rust `build_provenance.rs` 与 TS `constants.ts` / `build-verify.ts`；在 CI 中打通 `bootvine-screen` 与 TS `tui-layout.ts` 五大核心算法黄金 JSON 测试向量自动比对，并适配 Windows + WSL2 跨文件系统打包与三语文档。
- **WebUI v2 Architecture, Lazy Tab Mounting, Offline IIFE Hardening & Rust Golden Parity (EN)**: Replaced the 15 legacy Vanilla JS/CSS files under `packaging/ksu-module/webroot/` with a modular `webui/` workspace (`Vite` + `TypeScript` + `Preact` + `@preact/signals`) targeting `es2020` offline WebViews and statically split `locales/{zh-CN,zh-TW,en}.ts` dictionaries. Added `requestIdleCallback` deferred non-initial tab mounting in `AppShell`, fine-grained `effectiveTierComputed` / `<UnsavedTopBadge />` subscriptions in `TopAppBar` (zero top-bar re-renders while dragging Display sliders), and default-expanded check cards (`cardCheckSystem`, `cardCheckKernel`, `cardCheckDevice`) in `CompatTab`. Decoupled the TUI simulator into pure TypeScript modules, bundled `app.js` as a classic IIFE (`format: "iife"`) loaded via `<script defer src="./app.js">` with a trilingual `<noscript>` fallback, replaced `strip-webui-demo.py` with `__ENABLE_BROWSER_DEMO__` compile-time tree-shaking, aligned all 7 `REQUIRED_MANIFEST_FILES` 1:1 across Rust/TS, wired Rust-to-TS golden layout vector checks into CI, and updated trilingual `ARCHITECTURE.md`, `BUILD.md`, and `SECURITY.md`.

---

## v0.3.1 [E] Endorphin (Stable)

### 性能优化与问题修复 / Performance Optimizations & Bug Fixes
- **冷启动零高频 `fork`、`/dev/kmsg` 事件唤醒与收尾零多余 I/O**：`SurfaceHost` 缓存高频反射调用并经 stdout `STATE` 同步 `boot_completed` / `bootanim_exited`，Stage 2 彻底消除每 160ms 派生 `getprop` 与冗余 `service check SurfaceFlinger`；`/dev/kmsg` 监听由 25ms 空转休眠改为 `rustix::event::poll()`，厂商探针与帧差分复用预分配缓冲区并对齐 `SingleInstanceGuard` PID 写入；冷启动结束不再重复全包 SHA-256 扫盘。
- **`Surface.lockCanvas(dirtyRect)` 局部提交与静态帧短路**：在方向未锁且无整帧重绘的稳态计时期（连续提交至少 4 帧完整底图后），`SurfaceHost` 改用 `lockCanvas(inOutDirty)` 结合返回联集矩形做局部 blit；Rust 渲染器按状态代次与 `100ms` 时间桶跳过静止帧重绘。
- **构建体积、Android 18 前向兼容与密码/CI 加速**：Release 配置启用 `panic = "abort"`，Ndk/SDK 探针扩展至 API 38（Android 18）并补充 API 37/38 抗伪装单测；RSA-2048 验签升级为 Montgomery CIOS `u128` 模乘并优先启用 WebCrypto fast path（旧版/非安全上下文无感回退 `BigInt`）；CI 纳管 Host JVM `BootProjectionTest` 与 Node.js WebUI 契约测试，PR 构建分流使用 `thin` LTO（正式发布仍保留 `fat` LTO）。
- **WebUI 预览升级与滚动/分辨率对齐修复**：整合全屏预览防穿透遮罩、移动端 1:1 悬浮迷你预览窗、启动快照时间轴回放、`BootvineMono` 动态加载与耗时基线对比；修复关闭构建提示横幅时退场遮挡与已滚动页面（`#panel-report`）内容上跳问题，并修正真机模式下 `tui-simulator.js` 仍受演示默认值 `simDemoRes="1080x2376"` 劫持的问题（对齐 OnePlus 13 QHD+ 等机型 92 列自动多栏阈值）。
- **Cold-Boot Optimizations, Dirty-Rect Commits, Android 18 Readiness & WebUI Parity Fixes (EN)**: Cached `SurfaceHost` reflection and streamed `STATE` updates to eliminate Stage 2 `getprop` / redundant `service check` forks; switched `/dev/kmsg` from 25ms polling to `rustix::event::poll()`, reused probe/diff buffers, aligned `SingleInstanceGuard` PID writes, and removed redundant shutdown provenance hashing. Added guarded `Surface.lockCanvas(inOutDirty)` partial blits after 4-frame warmup and static-frame short-circuiting in the Rust renderer. Enabled release `panic = "abort"`, expanded API probes/tests to Android 18 (API 38), accelerated RSA-2048 verification with Montgomery CIOS `u128` multiplication plus a WebCrypto fast path, and wired Host JVM `BootProjectionTest`, Node.js WebUI contract tests, and PR `thin` LTO into CI. Combined with the `v0.3.1-rc.1`/`rc.2` WebUI upgrades (anti-passthrough preview shield, 1:1 mini-dock, snapshot scrubber, baseline pinning, chip inputs, landscape/history fixes, banner exit deferral), fixed scrolled `.tab-view` upward jumps on banner dismissal and stopped legacy `simDemoRes="1080x2376"` from overriding live device resolution in `tui-simulator.js`.

---

## v0.3.1-rc.2 [D] Dopamine (Preview)

### 问题修复与界面优化 / Bug Fixes & UI Refinements
- **修复构建提示横幅退场期间卡片提前上冲遮挡与首帧跳帧**：在 `build-notice-banner` 处于 `.is-closing` 退场动画期间，保留 `#topBannerStack` 内边距与 `--banner-offset` 占位直至退场完成再统一回收，消除无 `demo-banner` 时下方 `md-card` 提前上冲遮挡与首帧跳帧问题。
- **移动端迷你预览窗同步过渡**：为移动端 `#simMiniDock` 补齐 `220ms` `top` 同步过渡，使其在横幅收起时随 `--banner-offset` 平滑归位。
- **Banner Exit Offset Deferral & Mobile Mini-Dock Transition (EN)**: Kept `#topBannerStack` padding and `--banner-offset` reserved while `build-notice-banner` plays its `.is-closing` exit animation so underlying `md-card` elements never slide under the fading banner or jump on the first frame when `demo-banner` is absent; added a matching `220ms` `top` transition on mobile `#simMiniDock` so it glides smoothly with `--banner-offset` changes.

---

## v0.3.1-rc.1 [D] Dopamine (Preview)

### 新增特性与问题修复 / Highlights & Bug Fixes
- **WebUI 预览与诊断体验全面升级**：新增全屏预览防穿透遮罩（支持双击／`Esc` 发送 `SIGTERM` 中止预览）、窄屏等比悬浮迷你预览窗、本机上次启动快照时间轴拖动回放、动态加载 `BootvineMono` Nerd Font、启动耗时基线钉选对比、节点详情一键忽略报错、启动探针合并加速以及芯片式标签输入框（默认清空 `ignored-failures = []`）。
- **`SurfaceHost` 网格对齐与多列单元语义补全**：`SurfaceHost` 启用 `LINEAR_TEXT_FLAG` 与确定性 `Math.round` 字格宽度取整，使 92 列自动多列阈值与 WebUI 模拟器严格一致；为 Stage 1 / Stage 2 / Basic 合成节点补全 `UnitKind` 与语义化描述注解。
- **WebUI 横屏布局、历史栈与前后端契约加固**：修复宽屏横屏下切换开关导致页面跳底、顶栏遮挡左侧胶囊导航栏、矮横屏迷你预览遮挡表单及软键盘避让失效问题；统一浏览器 `history` 栈深度对账与 `Escape` 逐层关闭逻辑；将前端模拟器 `ignored_failures` 匹配统一为与 Rust 后端一致的精确词元匹配，修复标签输入失焦与撤销的竞态，并补全浅色 `tertiary` 基线变量、触屏 `:hover` 隔离与 ARIA 状态。
- **WebUI UX Overhaul, SurfaceHost Grid Parity & Landscape/History Fixes (EN)**: Added live-preview anti-passthrough shield (double-tap/`Esc` `SIGTERM` abort), docked 1:1 mini-preview, boot snapshot timeline scrubber, dynamic `BootvineMono` loading, baseline delta pinning, one-click failure ignore, coalesced startup probes, and chip inputs (with empty default `ignored-failures = []`). Aligned `SurfaceHost` cell-width rounding with WebUI 92-col auto multi-column layout and enriched Stage 1/2 unit annotations. Fixed landscape switch-toggle scroll jumps, vertical rail clipping below top bar, short-viewport mini-dock & IME overlap, `popstate` overlay/dirty-guard history inversion, `Escape` multi-layer dismissal, `ignored_failures` exact-token parity with Rust, chip-blur Undo race, light-mode `tertiary` baseline tokens, touch `:hover` guards, and ARIA states.

---

## v0.3.0 [E] Endorphin (Stable)

### 问题修复与稳定性增强 / Bug Fixes & Stability
- **修复高通等设备开机时钟跳变导致 Stage 1 / `hero-summary` 秒数异常（17 亿秒 / Stage 2 0ms）**：开机早期 `vendor.time_daemon` 校正 `CLOCK_REALTIME` 后，`logcat -v monotonic` 行首时间戳会整体跳变至 ~17.9 亿秒（已在 OnePlus 13 / ColorOS 16 与 Xiaomi Pad 8 / Android 17 真机冷启动日志中复现）。`MonotonicLogcatRebaser`（实时流）与 `parse_monotonic_logcat_lines`（`--reconstruct` 批量重建）会借助 `boot_progress_*` 锚点把时间戳重校准回真实 `CLOCK_MONOTONIC`，并进一步加固：精确锚点出现后立即收紧由实时时钟估算的偏移、拒绝跳变后孤立的陈旧负值行、对明显的向后时钟回拨重新校准、仅按同向跳变判定偏移锚点，完整保留 Stage 2 服务树与耗时排行。
- **启动报告边界防御**：`build_report` 保证 `stage1_ms <= total_ms` 且 `stage1_ms + stage2_ms == total_ms`；`fallback_total_ms` 在超时场景下忽略异常的纪元级时间戳，Stage 1 里程碑参与回退区间判定，并将越界的节点与里程碑时间收敛到 `total_ms` 以内。
- **`SurfaceHost` 显示轮询零卡顿与早启动加固**：显示尺寸查询优先读取 `DisplayManager`，仅在允许慢速回退时才会派生 `dumpsys SurfaceFlinger`，不再在渲染线程上周期性阻塞；平板「跟随设备」方向在 `DisplayManager` 已就绪的早启动竖屏状态下也会执行投影探测；`BVF1` 帧头校验改用 64 位运算以杜绝整数溢出，并拒绝零尺寸帧；`ProjectionProbe` 放宽超时并在偶发超时时保留已验证的投影；`BLASTBufferQueue` / `SurfaceControl` 反射补充 `getDeclaredConstructor` 与 `setVisibility` 回退；网格重同步优先等待整帧清屏包并在快速回缩时安全兜底恢复。
- **WebUI 实时预览不再丢失自定义配色**：存在未保存修改时，预览通过仅存于内存的 `/dev/bootvine-preview-*.toml` 透传给 `action.sh --config`（不写入 `config.toml`、不再在 `/data` 留下 `.preview-config.toml`），保留 `[colors]` 覆盖项，启动失败会提示并清理临时文件；覆盖安装的热更新自检会忽略历史遗留的预览临时文件。
- **WebUI 体验修复**：TUI 模拟器在固定底部时间轴仅有 3–5 行时仍正确绘制；移动端浮动保存栏不再遮挡底部内容；`local` / `ci_unsigned` 警示横幅改为足够不透明的毛玻璃背景；启动时 `sha256sum` 偶发超时不再把已验证的官方构建永久降级为本地构建（可通过重新扫描重试）；启动报告对缺失或为 0 的阶段耗时字段更稳健。
- **安装器与发布流水线加固**：热更新在写入 `module.prop` 失败时自动回滚 WebUI，清理临时目录前增加危险路径保护，并在 KernelSU 管理器可能仍提示重启时给出说明；CI 现在对**所有**受跟踪文本文件执行 LF 校验，`release.yml` 在发布前新增 64 位 `16KB`（`0x4000`）ELF 对齐与演示代码剔除校验；修复 Issue 模板中失效的救砖文档链接并同步三语文档。
- **Clock-Jump Rebase Hardening, Report Bounds, SurfaceHost Zero-Stall Polling & RAM-Only Preview (EN)**: Hardened `MonotonicLogcatRebaser` and `parse_monotonic_logcat_lines` (tighten the live-clock estimate on the first exact `boot_progress_*` anchor, reject isolated stale negative lines after a jump, re-anchor on large backward steps, scope shifted-anchor checks by direction) and bounded `build_report` (`stage1_ms <= total_ms`, no epoch-scale `total_ms` on timeouts, node/milestone clamping). `SurfaceHost` now queries `DisplayManager` first and never spawns `dumpsys` from the render loop, probes projection for tablet `auto` orientation even when the display is already up in early-boot portrait, validates `BVF1` headers with 64-bit math, tolerates transient projection-probe timeouts, and adds reflection fallbacks for Android 14–17. The WebUI non-saving Live Preview now hands the draft to `action.sh --config` through a RAM-only `/dev/bootvine-preview-*.toml` (preserving `[colors]`, reporting launch failures, leaving nothing on `/data`); the TUI simulator keeps pinned timelines of 3–5 rows, mobile save-dock clearance and opaque warning banners were fixed, and a transient startup `sha256sum` timeout no longer downgrades a verified official build. The installer rolls back a failed hot-upgrade and guards its temp-dir cleanup; CI checks LF endings on every tracked text file and `release.yml` now verifies 16KB ELF alignment and demo-code stripping before publishing.

---

## v0.3.0-rc.1 [D] Dopamine (Preview)

### 问题修复与稳定性增强 / Bug Fixes & Stability
- **修复高通等设备开机时钟跳变导致 Stage 1 / `hero-summary` 秒数异常（17 亿秒 / Stage 2 0ms）**：针对开机早期 `vendor.time_daemon` 校正 `CLOCK_REALTIME` 后，`logcat -v monotonic` 沿用旧转换偏移导致行首时间戳整体跳变至 ~17.9 亿秒的问题（已在 OnePlus 13 / ColorOS 16 与 Xiaomi Pad 8 / Android 17 真机冷启动日志中复现定位），新增 `MonotonicLogcatRebaser` 与批次重建解析 `parse_monotonic_logcat_lines`，实时将偏移后的 `logcat` 时间戳平滑重校准回真实 `CLOCK_MONOTONIC`（并结合 `boot_progress_*` 毫秒埋点锁定时钟域、兼容负值向后跳变及过滤重启后多日运行期日志），完整保留全部 Stage 2 服务树与耗时排行。
- **启动报告阶段耗时边界防御**：在 `AndroidBootSynthesizer::build_report` 新增 `resolve_stage_durations` 边界保护，确保 `stage1_ms <= total_ms` 且 `stage1_ms + stage2_ms == total_ms`，若遇异常越界 `switch_root` 时间戳自动回退至 Stage 1 有效区间并同步修正里程碑。
- **Monotonic Logcat Clock-Jump Rebase & Report Bounds Defense (EN)**: Fixed an issue on Qualcomm devices (reproduced on OnePlus 13 / Android 16 and Xiaomi Pad 8 / Android 17) where `time_daemon` stepping `CLOCK_REALTIME` mid-boot caused `logcat -v monotonic` to emit ~56-year (~1.79B sec) header timestamps, poisoning `switch_root` / `stage1_ms` and clamping `stage2_ms` to `0ms` in the WebUI `hero-summary`. Added `MonotonicLogcatRebaser` for live streaming and `parse_monotonic_logcat_lines` for `--reconstruct` (supporting forward/backward shifts, AOSP `boot_progress_*` anchoring, and post-boot noise rejection) plus defensive `stage1_ms <= total_ms` clamping in `build_report`.

---

## v0.2.9 [E] Endorphin (Stable)

### 新增特性与体验优化 / Highlights & UX Refinements
- **底部耗时条形图防压缩锁定（`[panels].pin-timeline`）**：在 `bootvine-screen` 新增 `PanelOptions.pin_timeline`（核心默认 `false` 保持上游兼容，Android 端默认开启），当上方服务等待树节点过多或异常面板占高时，自适应为底部 `Timeline` 保留所需行高（上限为可用非异常高度的一半且至少 6 行，同时为树状图保留至少 4 行并自动折叠溢出项），防止底部耗时条形图被压缩隐藏；WebUI「子面板裁剪与顶栏信息定制」同步新增三语开关与真机比例画布模拟器高度算法联动。
- **WebUI 顶部横幅透明悬浮层与可关闭动效**：为 `buildNoticeBanner` 右侧新增单次会话关闭按钮（不写入持久化存储，每次重新打开 WebUI 仍会展示）及 220ms 柔和退场动效（遵循 `prefers-reduced-motion`）；将顶部提示横幅迁入 `<main>` 顶部全透明悬浮层（外围留白透明且滚动穿透，本体为毛玻璃胶囊），消除滚动时的生硬水平截断遮挡。
- **宽屏双栏独立滚动与非侵入式实时预览**：在 `>=840px` 宽屏／横屏下将「显示与主题」页的左侧真机画布预览与右侧配置栏拆分为独立滚动容器，互不牵连；顶部「预览」按钮存在未保存修改时不再自动覆写 `config.toml`，改为通过临时 `.preview-config.toml` 与 `action.sh --config` 透传给后端预览（结束后自动清理），持续保留底部未保存浮动栏。
- **后端模块化代码结构重构**：将 `bootvine-android` 中超长的 `compat_probe`、`synthesizer` 与 `main`/`runtime` 按职责拆分为清晰子模块（`compat_probe/tests`、`synthesizer/{native,vendor,framework,report,tests}`、`runtime/{surface_host,watchers,renderer,live_boot,replay,tests}`），100% 保持既有功能与公开 API 不变。
- **Pinned Timeline Bar Chart, Floating Dismissible Banners, Non-Saving Live Preview & Backend Modularization (EN)**: Added `[panels].pin-timeline` (default `true` on Android, `false` in `bootvine-screen` for upstream parity) with adaptive height reservation and a WebUI toggle synced with the live TUI simulator; moved top notices into a transparent frosted floating overlay with a 220ms session-only dismiss animation on `buildNoticeBanner`; enabled independent dual-pane scrolling on wide viewports (`>=840px`) and switched unsaved Live Preview to a temporary `.preview-config.toml` passed via `action.sh --config` so the save dock stays intact; refactored `bootvine-android` (`compat_probe`, `synthesizer`, `runtime`) into focused submodules with zero behavioral changes.

---

## v0.2.9-rc.2 [D] Dopamine (Preview)

### 界面与交互优化 / UI & UX Refinements
- **WebUI 构建提示横幅关闭动效**：为 `buildNoticeBanner` 新增关闭过渡动画（上移、微缩并淡出，220ms，遵循 `prefers-reduced-motion`），配合 `transitionend` 与超时兜底回收顶部 `--banner-offset`，让下方内容区同步平滑上移归位。
- **横屏 / 宽屏双栏工作台独立滚动**：在 `>=840px` 宽屏布局下将「显示与主题」页（`#panel-display`）调整为固定高度网格，使左侧真机比例画布预览（`.md-sticky-pane`）与右侧配置卡片栈（`.md-col-stack`）各自独立滚动互不牵连，同时同步顶栏滚动状态、双击回顶以及浮动保存栏底部留白。
- **全屏预览不再自动保存并保留未保存底栏**：调整顶部「预览」按钮逻辑，存在未保存修改时不再自动覆盖 `config.toml`，改为将当前未保存配置写入临时文件 `.preview-config.toml` 并通过 `action.sh --config` 透传给 `bootvine-android --mode preview`（预览结束后自动清理），在展示当前未保存实时效果的同时保持底部保存栏（`.md-save-dock-inner`）持续可见。
- **Banner Dismiss Animation, Independent Dual-Pane Scrolling & Non-Saving Live Preview (EN)**: Added a 220ms exit transition for `buildNoticeBanner` (respecting `prefers-reduced-motion`) with smooth `--banner-offset` collapse; separated `.md-sticky-pane` and `.md-col-stack` into independent scroll containers on wide/landscape viewports (`>=840px`) with synced top-bar elevation and save-dock clearance; updated Live Preview to pass unsaved edits via a temporary `.preview-config.toml` through `action.sh --config` (auto-cleaned on exit) instead of auto-saving `config.toml`, keeping the floating save dock visible until explicitly saved or undone.

---

## v0.2.9-rc.1 [D] Dopamine (Preview)

### 新增特性与体验优化 / Highlights & UX Refinements
- **底部耗时条形图防压缩锁定（`[panels].pin-timeline`）**：在 `bootvine-screen` 新增 `PanelOptions.pin_timeline`（核心默认 `false` 保持上游兼容，Android 端默认开启），当上方服务等待树节点过多或异常面板占高时，自适应为底部 `Timeline` 保留所需行高（上限为可用非异常高度的一半且至少 6 行，同时为树状图保留至少 4 行并自动折叠溢出项），防止底部耗时条形图被压缩隐藏；WebUI「子面板裁剪与顶栏信息定制」同步新增三语开关与真机比例画布模拟器高度算法联动。
- **WebUI 构建提示横幅可关闭与透明悬浮层优化**：为 `buildNoticeBanner` 右侧新增单次会话关闭按钮（不写入本地持久存储，每次重新打开 WebUI 仍会展示）及三语无障碍提示；将 `demoBanner` 与 `buildNoticeBanner` 迁入 `<main>` 顶部全透明悬浮层（外围留白透明且滚动穿透，本体为毛玻璃浮层胶囊），配合动态 `--banner-offset` 与宽屏 sticky 预留高度，消除滚动时的生硬水平截断遮挡。
- **Pinned Timeline Bar Chart & Dismissible Floating Banners (EN)**: Added `[panels].pin-timeline` (default `true` on Android, `false` in `bootvine-screen` for upstream parity) with adaptive height reservation and a WebUI toggle synced to the live TUI simulator so long service trees no longer collapse the bottom duration bar chart; added a session-only dismiss button on `buildNoticeBanner` (reappearing on reopen) and moved top banners into a transparent frosted overlay stack with dynamic offset and sticky-column clearance to eliminate harsh scroll cutoffs.

---

## v0.2.8 [E] Endorphin (Stable)

- WebUI 可为开机动画和预览选择跟随设备、锁定横屏或锁定竖屏。启动中途切换分辨率或方向时，锁定模式按实际输出矩形等比绘制，跟随模式在平板启动动画交接时更新方向。
- 横屏显示按变化行绘制到已转向的缓存，减少计时器更新时整帧旋转的开销。三种模式均在小米平板 8 的 HyperOS 4 / Android 17 上完成冷启动验证。
- Boot and preview now support automatic, locked landscape and locked portrait orientation. Locked layouts preserve their aspect ratio during display changes. Rotated frames reuse a dirty-row cache to reduce the cost of timer updates on tablets.

感谢 [Kalpa0448](https://github.com/Kalpa0448) 在小米平板 8 上验证三种开机方向，并提供诊断日志。 Thank you for testing all three orientation modes on the Xiaomi Pad 8 and sharing the cold-boot logs.

---

## v0.2.7 [E] Endorphin (Stable)

### 新增特性与体验升级 / Highlights & UX Upgrades
- **同步上游 `bootvine v0.2.0` 视图引擎与五分栏「启动报告」看板**：同步共享渲染核心 `bootvine-screen v0.2.0`，支持 `kmscon`（Powerline / Nerd Font）与 `console`（Linux VT 串珠）双显示字形风格；WebUI 升级为五大功能分栏，新增**启动报告与节点溯源（Boot Report & Node Provenance）**看板，基于内存快照 `/dev/bootvine-report.json` 直观呈现两阶段耗时占比、关键里程碑、最慢任务排行以及单节点时间来源与置信度（`Exact` / `Derived` / `Estimated`）溯源抽屉。
- **等比例硬件画布模拟器、锁屏壁纸淡出背景与防误触滑块交互**：模块化重构 `webroot`，新增按真机物理分辨率等比例缩放的 TUI 画布模拟器，淡出预览阶段自动读取 Android 静态锁屏壁纸作为底图（动态壁纸或未获取到时回退至透明棋盘格）；重构滑块触控手势以消除页面上下滚动时的点击误触，并在浮动保存底栏新增多步**撤销（Undo）**按钮。
- **仅 WebUI 更新免重启热安装与 RSA-2048 官方构建签名校验**：`customize.sh` 在覆盖升级时自动双向扫描并比对全量后端服务与启动脚本 SHA-256，若仅 `webroot/*` 及版本元数据变更则在 KernelSU / Magisk / APatch 下直接免重启热更新生效；新增 `webroot/js/build-info.js` RSA-2048 构建清单签名与本机文件实时哈希核验，对 CI 测试包、预发布版（Pre-release）及本地自编译包（非官方构建签名）常驻显示构建渠道提示横幅。
- **内置 MD3 路径选择器日志导出与单实例锁生命周期加固**：修复 Android 16+ WebView 下系统文件选择器 `AbortError`，新增内置 MD3 文件夹选择器导出诊断包；加固 `post-fs-data.sh` / `action.sh` 与 `SingleInstanceGuard`（析构时显式释放 `flock` 文件锁以消除并发子进程句柄继承竞态）、`SurfaceHost` 渲染生命周期与多厂商探针异常处理，并补齐文档与首页完整致谢名录。
- **v0.2.0 Engine Sync, 5-Tab Boot Report, WebUI Hot Upgrades & Signed Build Provenance (EN)**: Synced `bootvine-screen v0.2.0` with `kmscon`/`console` glyph styles and a 5-tab WebUI featuring the new Boot Report & Node Provenance inspector; added a proportional hardware canvas TUI simulator with live lockscreen wallpaper fade-out backdrop (transparency grid fallback), anti-mistouch range sliders, and multi-step config Undo; introduced SHA-256 backend verification for zero-reboot WebUI-only hot upgrades alongside RSA-2048 build provenance verification and persistent non-release channel banners; added a built-in MD3 folder picker for Android 16+ diagnostic exports, explicit `flock` unlock on `SingleInstanceGuard` drop, runtime hardening across early-boot scripts/`SurfaceHost`/device probes, and updated documentation.

---

## v0.2.7-rc.1 [D] Dopamine (Preview)

### 新增特性与体验升级 / Highlights & UX Upgrades
- **同步上游 `bootvine v0.2.0` 视图引擎与五分栏「启动报告」看板**：同步共享渲染核心 `bootvine-screen v0.2.0`，支持 `kmscon`（Powerline / Nerd Font）与 `console`（Linux VT 串珠）双显示字形风格；WebUI 升级为五大功能分栏，新增**启动报告与节点溯源（Boot Report & Node Provenance）**看板，直观呈现两阶段耗时占比、关键里程碑与慢任务明细。
- **等比例硬件画布模拟器、锁屏壁纸淡出背景与防误触滑块交互**：模块化重构 `webroot`，新增按真机物理分辨率等比例缩放的 TUI 画布模拟器，淡出阶段自动读取 Android 静态锁屏壁纸作为预览底图（动态壁纸或未获取到时回退至透明棋盘格）；重构滑块触控手势以消除页面上下滚动时的点击误触，并在浮动保存底栏新增多步**撤销（Undo）**按钮。
- **仅 WebUI 更新免重启热安装与 RSA-2048 官方构建签名校验**：`customize.sh` 在覆盖升级时自动双向扫描并比对全量后端服务与启动脚本 SHA-256，若仅 `webroot/*` 及版本元数据变更则在 KernelSU / Magisk / APatch 下直接热更新生效且不再声明需重启设备；新增 `webroot/js/build-info.js` RSA-2048 构建清单签名与真机文件实时哈希核验，对 CI 测试包、预发布版（Pre-release）及本地自编译包（非官方构建签名）常驻显示构建渠道提示横幅。
- **内置 MD3 路径选择器日志导出与运行期全面加固**：修复 Android 16+ WebView 下系统文件选择器 `AbortError`，新增内置 MD3 文件夹选择器导出诊断包；加固 `post-fs-data.sh` / `action.sh` 单实例互斥锁、`SurfaceHost` 渲染生命周期与多厂商探针异常处理。
- **v0.2.0 Engine Sync, 5-Tab Boot Report, WebUI Hot Upgrades & Signed Build Provenance (EN)**: Synced `bootvine-screen v0.2.0` with `kmscon`/`console` glyph styles and a 5-tab WebUI featuring the new Boot Report & Node Provenance inspector; added a proportional hardware canvas TUI simulator with live lockscreen wallpaper fade-out backdrop (transparency grid fallback), anti-mistouch range sliders, and multi-step config Undo; introduced SHA-256 backend verification for zero-reboot WebUI-only hot upgrades alongside RSA-2048 build provenance verification and persistent non-release channel banners; added a built-in MD3 folder picker for Android 16+ diagnostic exports and hardened early-boot locking, `SurfaceHost`, and device probes.

---

## v0.2.6 [E] Endorphin (Stable)

### 新增特性与体验升级 / Highlights & UX Upgrades
- **「莫奈取色（Monet Auto）」开机画布动态配色（`theme = "monet"`）**：`bootvine-android` 在冷启动与桌面预览阶段直接读取系统安全配置（兼容明文 XML 与 Android 12+ `ABX0` 二进制格式的 `settings_secure.xml` 及 `settings` 回退）提取设备壁纸莫奈种子色，配合 `config.toml` 的 `monet-seed` 兜底，自动推导高对比度 OLED 专属色板。
- **Material 3 Expressive 悬浮胶囊导航与宽屏双栏工作台**：重构为 `100dvh` 零重排 `Scaffold` 架构与临界阻尼空间弹簧共享轴过渡；移动端采用底部居中毛玻璃悬浮跑道胶囊，宽屏/平板/折叠屏（`>=768px` / `>=840px`）自动切换左侧纵向悬浮胶囊 `NavigationRail` 与等高双栏工作台（完整呈现四列服务等待树、异常诊断面板与按比例缩放的慢任务甘特图）。
- **MD3 启动加载动画、5 秒超时救援与一键导出诊断日志**：新增首屏零闪烁 MD3 圆环加载等待机制，后台探针未就绪时自动轮询等待；若超过 5 秒未就绪则继续展示动画并平滑弹出救援卡片，支持**一键导出完整诊断日志包**（拉起系统文件管理器选择保存路径）与直达 GitHub Issue 反馈（日志配置页同步新增导出日志与仓库主页快捷入口）。
- **CI 生产包自动剔除演示代码与模块化文档重构**：新增 `scripts/strip-webui-demo.py` 在 GitHub Actions 打包阶段自动剥离浏览器 Live Server 专属演示数据并精简前端体积（本地开发与编译不受影响）；精简三语首页 README 并新增真机引擎程序化高分屏参考展示图，将架构、兼容性、使用救砖、编译与全场景调试手册归档至 `docs/`。
- **Monet Boot Canvas, M3 Floating Dock & Diagnostic Export (EN)**: Added dynamic Monet boot canvas palette (`theme = "monet"` / `monet-seed`) via Stage 1 `settings_secure.xml` (`ABX0`/XML) extraction; redesigned WebUI with a zero-reflow `100dvh` M3 `Scaffold`, floating frosted capsule navigation dock, and wide two-pane Gantt workbench; added an MD3 startup readiness loader with 5s timeout rescue, system file-picker diagnostic log export, and CI-time demo code stripping (`scripts/strip-webui-demo.py`), alongside streamlined READMEs and modular `docs/` guides (including `docs/DEBUGGING.md`).

---

## v0.2.6-rc.2 [D] Dopamine (Preview)

### 界面与交互升级 / UI & UX Refinements
- **导航栏升级为 Material 3 Expressive 悬浮胶囊栏（Floating Capsule Dock）**：移除贴边通栏样式，移动端（`<768px`）改为底部居中悬浮跑道胶囊，宽屏/平板/桌面端（`>=768px`）改为左侧垂直居中的紧凑纵向悬浮胶囊（移除通高侧栏背景墙与分割线，顶栏与双栏工作台像素级对齐）；叠加毛玻璃背景模糊（`backdrop-filter`）、深浅双模式分层阴影与 `1px` 半透明轮廓线。
- **同心圆角选中胶囊与全胶囊触控水波纹**：子标签项采用严格同心圆角（`R_outer = R_inner + 6px`）均匀贴合外胶囊弧度，保留弹簧展开动效并将有界 MD3 水波纹扩展至整颗子胶囊。
- **Floating Capsule Navigation Dock (EN)**: Transformed `.md-nav-bar` from an edge-to-edge bar into a Material 3 Expressive floating stadium capsule (centered horizontal dock on `<768px` and floating vertical dock on `>=768px` with pixel-aligned top bar and workspace), featuring frosted backdrop blur, concentric active pills (`R_outer = R_inner + 6px`), and full-pill MD3 touch ripples.

---

## v0.2.6-rc.1 [D] Dopamine (Preview)

### 新增特性与体验升级 / Highlights & UX Upgrades
- **新增「莫奈取色（Monet Auto）」开机画布动态配色（`theme = "monet"`）**：`bootvine-android` 在 Stage 1 冷启动与桌面预览阶段直接读取系统安全配置（兼容明文 XML 与 Android 12+ `ABX0` 二进制格式的 `settings_secure.xml` 及 `settings` 回退）提取设备壁纸莫奈种子色，配合 `config.toml` 的 `monet-seed` 兜底，更换壁纸后无需重开 WebUI 即可在下次开机自动生成高对比度 OLED 专属色板（含主副色阶推导与完成/运行/报错语义色相和谐偏移）；WebUI 画布主题栏同步新增实时三色环芯片与 `#RRGGBB` 徽章联动。
- **重构 Android Material 3 原生级页面切换动效与零延迟触控响应**：WebUI 升级为 `100dvh` 独立滚动 `Scaffold` 架构，四大页面常驻预挂载（切换零 DOM 重排），消除点击后数百毫秒的首帧延迟；引入 Jetpack Compose M3 临界阻尼空间弹簧曲线（`linear(...)`）、GPU 合成层共享轴过渡（窄屏水平 X 轴 / 宽屏侧栏垂直 Y 轴）、半途连点平滑接力与有界触控水波纹（MD3 Ripple）。
- **宽屏 / 平板 / 折叠屏自适应布局与全量 TUI 预览面板**：`>=768px` 自动切换左侧固定 MD3 `NavigationRail` 侧边导航栏与右上角悬浮外观气泡面板；`>=840px` 四大标签页全面采用双栏卡片工作台，左侧预览完整还原 `bootvine-screen` 多列服务树、异常诊断面板、按比例缩放的慢任务甘特图（含阶段分界虚线）与汇总底栏，并通过弹性间距与右侧设置栏自动等高对齐。
- **界面细节打磨与简/繁/英三语词条同步**：画布预览卡片新增「仅供配色参考，非实际预览效果」副标题注记；精简顶栏 `.app-subtitle` 运行版本展示，移除冗余括号英文标注，完整同步简中、繁中、英文国际化翻译。
- **Monet Boot Canvas & Responsive MD3 WebUI (EN)**: Added dynamic Monet boot canvas theme (`theme = "monet"` / `monet-seed`) with zero-blocking Stage 1 `settings_secure.xml` (`ABX0`/XML) seed extraction and hue-harmonized OLED palette generation; upgraded WebUI to a zero-reflow `100dvh` Material 3 `Scaffold` with critically-damped spring Shared-Axis X/Y transitions and MD3 ripples; added wide-screen `NavigationRail` + two-pane workbench with full proportional Gantt TUI preview, equal-height card alignment, preview reference subtitle, and cleaner localized `.app-subtitle` tier labels.

---

## v0.2.5 [E] Endorphin (Stable)

### Highlights / 更新内容
- feat(ksu-module): adapt metadata and immutable release workflow for KernelSU Modules (da96088)
- ci(update): sign manifest sync commits via GraphQL API and bump update.json to v0.2.4 (81d1771)

---

## v0.2.4 [E] Endorphin (Stable)

### 修复与改进 / Bug Fixes & Improvements
- **修复 HyperOS 4.0 / KernelSU-Next 等环境下因 `getprop` 隐私拦截返回 `Android 6.0.1 (SDK 21)` 导致刷入预检失败的问题（#5）**：新增多源 SDK 判定链（`BOOTVINE_INSTALLER_API`、直读 `/system/build.prop`、`ro.system.build.version.sdk`、`ro.build.version.sdk`）与 `sdk_diagnostics` 溯源日志，优先采信有效 `SDK >= 29` 读值；同时按 `odm -> vendor -> product -> system` 优先级补齐 Treble 分区 `build.prop` 兜底与逐行 UTF-8 容错解码，过滤 `missi` / `qssi` 等共享镜像占位名并准确还原真实机型代号（如 `haotian`）与完整 HyperOS 版本号。
- **加固安装器探针异常处理与 WebUI 诊断展示**：`customize.sh` 明确区分探针异常退出码与硬性依赖不足，采用临时文件校验后原子写入 `compat-report.json`；`probe-json` 补齐标准输出刷写校验与动态模块版本号同步，移除 WebUI 前端 `sdk_int || 36` 硬编码回退误判，并在 `SurfaceHost` 补齐 SDK 兜底。
- **工程化 CI/CD 流水线、仓库瘦身与三语文档完善**：将 `2.57 MB` Nerd Font 字体改为构建期按需拉取缓存（`prepare-ci-assets.sh`），新增多架构交叉编译与 `16KB` 页对齐门禁（`ci.yml`）、标签驱动自动发版与 `update.json` 回写工作流（`release.yml` / `sync-update-json.yml`）、臺灣繁體中文说明（`README_TW.md`）、Issue/PR 模板、项目治理指南（`docs/GOVERNANCE.md`）及卡开机救砖恢复文档。
- **Installer Probe & CI/CD (EN)**: Resolved false `Android 6.0.1 (SDK 21)` pre-install failures under HyperOS privacy masking / KernelSU-Next (#5) via multi-source SDK & hardware-first (`odm`/`vendor`) partition `build.prop` fallback (filtering shared-image placeholders like `missi`), hardened `customize.sh` / `probe-json` error handling, added Traditional Chinese (`README_TW.md`), and introduced multi-ABI CI (`16KB` alignment verification) + automated release workflows.

---

## v0.2.3 [E] Endorphin (Stable)

### 修复与改进 / Bug Fixes & Improvements
- **修复 Android 10（SDK 29）冷启动无法显示开机动画树的问题**：`wait_for_surfaceflinger_ready` 现同时识别 `/apex/com.android.art`、`/apex/com.android.runtime` 及 `/system/lib*/libart.so` 就绪状态，解决 Android 10 冷启动超时退出问题。
- **修复虚拟化与跨代 HAL 容器环境（如 AndVM）冷启动 `gralloc-mapper` 崩溃**：按架构自动匹配 `app_process64` / `app_process32`，并从 `init.zygote*.rc`、`init.environ.rc` 自动提取校验 `LD_PRELOAD`、`LD_LIBRARY_PATH`、`BOOTCLASSPATH` 与 `ANDROID_*_ROOT`，补齐 64/32 位 `i18n` / `art` / `runtime` JNI 库路径。
- **补齐 Android 10–13 原生 `SurfaceControl` DisplayToken 与动态分辨率反射**：新增 Android 12–13 `getDynamicDisplayInfo(IBinder)` 与 Android 10 `getDisplayConfigs` / `getActiveConfig` 原生反射分支，加快冷启动首帧上屏速度，并在启用 BLAST 图层前预检 `BLASTBufferQueue` 完整性。
- **Engine & Compatibility (EN)**: Fixed Android 10 cold-boot readiness checks (`com.android.runtime`), resolved `gralloc-mapper` / `libandroidicu.so` early-boot crashes in virtualized/containerized environments, and added native Android 10–13 `SurfaceControl` display token & resolution reflection.

---

## v0.2.2 [E] Endorphin (Stable)

### 新增特性与修复 / Highlights & Bug Fixes
- **兼容 Android 17（SDK 37）与 16KB 页大小（`ps16k`）**：`SurfaceHost` 自动回退至 `BLASTBufferQueue(String, boolean)` + `update(...)` 两步初始化（感谢 `@xrh0905` 在 #3 / #4 贡献）；64 位守护进程默认启用 `16KB` 页大小对齐链接。
- **新增多架构直装包与四合一通用包**：提供 `arm64-v8a`、`armeabi-v7a`、`x86_64`、`x86` 独立包与 `universal` 四合一通用刷入包，支持 32/64 位 `SurfaceHost` 动态寻址。
- **Multi-ABI & Android 17 (EN)**: Added two-step `BLASTBufferQueue` fallback for Android 17, 16KB page-size alignment, and prebuilt `arm64-v8a` / `armeabi-v7a` / `x86_64` / `x86` / `universal` flashable ZIPs.

---

## v0.2.1 [E] Endorphin (Stable)

### 修复与改进 / Bug Fixes & Improvements
- **修复中文等双宽字符（CJK）背景断裂与偏移问题**：`SurfaceHost` 支持跨两格连续绘制胶囊底色并水平居中对齐双宽字形（感谢 `@GlassFoxowo` 在 #1 贡献）。
- **修复 WebUI 多行命令输出截断**：优先调用标准三参数异步桥接 `ksu.exec(cmd, "{}", callback)` 并增强多行 JSON 容错提取（感谢 `@GlassFoxowo` 在 #2 贡献）。
- **工程配置完善**：补全 `.clippy.toml`、`.gitignore` 与 `.gitattributes`（强制脚本 `LF` 换行符），同步版本号至 `v0.2.1`（`versionCode=210`）。

---

## v0.2.0 [E] Endorphin (Stable)

### 更新亮点 / Highlights
- **Material Design 3 莫奈动态取色 WebUI & 三语支持**：内置离线 WebUI，支持提取系统壁纸主色生成 MD3 色板、简/繁/英语言自动跟随与切换、兼容性检测看板与全参数可视化调节。
- **安装前期依赖预检与三档无感降级**：刷入前自动扫描环境并评估【完整版 / 进阶版 / 基础版】，支持 30 秒音量键交互确认（覆盖升级自动保留 `config.toml`）。
- **多品牌探针与直屏优化**：支持一加/OPPO/Realme `/proc/phoenix`、MTK/小米/vivo/荣耀 `/proc/bootprof`、高通 `boot_kpi` 与通用 AOSP `boot_progress_*` 探针，直屏手机默认启用精简双列树布局。
