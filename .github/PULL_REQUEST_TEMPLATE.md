## 变更说明 / Summary

<!-- 简要说明本次 PR 解决的问题或引入的特性；若关联 Issue 请填写 Closes #编号 -->

Closes #

## 改动类型 / Change Type

- [ ] 🐛 Bug 修复 (`fix`)：修复冷启动、SurfaceHost 反射、探针解析或 WebUI 问题
- [ ] ✨ 新特性 (`feat`)：新增机型/厂商探针、渲染特性或配置项
- [ ] ⚡ 性能与体积优化 (`perf` / `refactor`)：渲染帧耗、内存或代码结构优化
- [ ] 🔧 构建与流水线 (`build` / `ci`)：NDK 交叉编译、打包脚本或 GitHub Actions 调整
- [ ] 📖 文档与翻译 (`docs` / `i18n`)：README、使用与架构文档或多语言词条更新

## 真机 / 环境验证情况 / Verification Matrix

<!-- 涉及 Rust 守护进程、SurfaceHost 或模块脚本改动时，请注明实测环境 -->

- **测试设备 / 容器**：`例如 OnePlus 13 / Pixel / AndVM`
- **Android 版本与 SDK**：`例如 Android 16 (SDK 36)`
- **Root 方案**：`例如 KernelSU / APatch / Magisk`
- **验证深度**：
  - [ ] 已完成 **真机冷启动重启（Cold Reboot）** 全流程验证（开机上屏 -> 进桌面平滑淡出 -> 进程正常退出无残留）
  - [ ] 已完成 **运行 / WebUI 预览模式（Action / Preview）** 回放验证
  - [ ] 仅涉及纯逻辑单元测试 / CI 构建 / 文档改动（无需真机重启）

## 提交前自查 / Self-Checklist

- [ ] 核心 Rust 代码保持 `#![forbid(unsafe_code)]`，未引入 `unsafe` 块
- [ ] 本地已通过 `cargo clippy --workspace --all-targets -- -D warnings`（零警告）与 `cargo test --workspace`
- [ ] 保持模块免挂载隐蔽设计（保留 `skip_mount`、不修改 `/system` 分区、不篡改 SELinux `Enforcing` 状态、日志仅写内存 `/dev/bootvine.log`）
- [ ] 所有 `.sh` 脚本与 `module.prop` 均保持 `LF` 换行符（无 `CRLF` 混入）
