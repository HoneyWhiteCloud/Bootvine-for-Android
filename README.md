# Bootvine for Android

[![CI](https://github.com/HoneyWhiteCloud/Bootvine-for-Android/actions/workflows/ci.yml/badge.svg)](https://github.com/HoneyWhiteCloud/Bootvine-for-Android/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/HoneyWhiteCloud/Bootvine-for-Android?include_prereleases&label=Release)](https://github.com/HoneyWhiteCloud/Bootvine-for-Android/releases)
[![License: GPL-3.0-or-later](https://img.shields.io/badge/License-GPL--3.0--or--later-blue.svg)](./LICENSE)

**语言 / Language**: **简体中文** | [繁體中文 (臺灣)](./README_TW.md) | [English](./README_EN.md)

> 本项目由 Linux（systemd / OpenRC）端结构化开机依赖树可视化工具 **[bootvine](https://codeberg.org/wvhulle/bootvine#bootvine)**（`https://codeberg.org/wvhulle/bootvine#bootvine`）改写与移植而来（视图核心已同步上游 **`v0.2.0`**），面向 **Android 10–17（GKI 2.0 / KernelSU / BakaSU / SukiSU / APatch / Magisk）** 环境重写了多厂商事件采集、三档自适应依赖树合成、`SurfaceFlinger` 原生画布宿主以及 **5 分栏 Material Design 3 动态取色 WebUI**。

不同于传统将 `logcat` / `dmesg` 文本逐行滚屏输出的开机日志工具（如 `LiveBoot`），**Bootvine for Android** 复用了上游 `bootvine-screen` 终端渲染状态机，原生支持 **`kmscon`（彩色丝带 · 圆角树 · 实线时间轴）** 与 **`console`（纯文本顶栏 · `[√]` 方括号 · `■` 串珠条）** 双套显示排版风格，在 Android `SurfaceFlinger` 顶层创建纯黑（`#000000` OLED 真黑，或可调半透明）画布取代原厂开机动画，实时呈现**双阶段启动里程碑、动态折叠的有向等待服务树（Waiting Tree）、异常退出诊断面板（Failure Panel）以及底部最慢任务耗时时间轴（Timeline）**，并内置**开机耗时报告与节点溯源、真机等比硬件画布模拟器及 MD3 日志导出器**。

**文档导航**：[文档总览](./docs/README.md) · [核心特性与架构](./docs/ARCHITECTURE.md) · [兼容性与内核配置](./docs/COMPATIBILITY.md) · [安装、WebUI 与救砖指南](./docs/USAGE.md) · [源码编译](./docs/BUILD.md) · [调试手册](./docs/DEBUGGING.md) · [治理与发版](./docs/GOVERNANCE.md) · [更新日志](./CHANGELOG.md)

---

## 参考展示

| 冷启动双阶段依赖树画布 | MD3 莫奈 WebUI · 兼容性看板 | MD3 莫奈 WebUI · 画布与主题 |
| :---: | :---: | :---: |
| <img src="./docs/assets/boot-canvas.png" width="268" alt="Bootvine 冷启动双阶段依赖树画布" /><br/><sub>OLED 真黑顶层画布 · 动态折叠等待树 · 慢任务时间轴</sub> | <img src="./docs/assets/webui-compat.png" width="268" alt="MD3 莫奈 WebUI 兼容性检测看板" /><br/><sub>深色莫奈 · 三档运行规格评估 · 13 项系统与内核探针</sub> | <img src="./docs/assets/webui-themes.png" width="268" alt="MD3 莫奈 WebUI 主题与画布参数调优" /><br/><sub>真机等比画布模拟器 · `kmscon`/`console` 双风格 · 莫奈动态与 7 套预设</sub> |

<p align="center">
  <img src="./docs/assets/webui-report.png" width="844" alt="Bootvine 启动耗时报告与节点时间溯源看板" />
  <br />
  <sub>启动耗时报告与节点溯源看板 · 双阶段耗时占比与关键里程碑 · 可信慢任务排行与时间来源检索</sub>
</p>

<p align="center">
  <img src="./docs/assets/webui-workbench.png" width="844" alt="Bootvine 平板与折叠屏宽屏双栏工作台" />
  <br />
  <sub>平板 / 折叠屏宽屏双栏工作台 · 横屏多列真机等比模拟器 · `kmscon` / `console` 双排版风格 MD3 菜单</sub>
</p>

---

## 鸣谢与开源协议

- **上游原作**：本项目改写与移植自 **[wvhulle/bootvine](https://codeberg.org/wvhulle/bootvine#bootvine)**（`https://codeberg.org/wvhulle/bootvine#bootvine`），复用了其 `bootvine-screen` 终端视图渲染状态机设计，衷心致谢原作者 **wvhulle**。
- **Android 端移植与维护**：**[HoneyWhiteCloud](https://github.com/HoneyWhiteCloud)**（多厂商启动探针、`SurfaceHost` 原生画布宿主、启动报告溯源与 MD3 WebUI）。
- **社区代码贡献**：感谢 **[GlassFoxowo (`@foxderin`)](https://github.com/foxderin)**（[#1](https://github.com/HoneyWhiteCloud/Bootvine-for-Android/pull/1) CJK 双宽字符跨格居中渲染、[#2](https://github.com/HoneyWhiteCloud/Bootvine-for-Android/pull/2) WebUI `ksu.exec` 异步多行输出修复）、**[xrh0905](https://github.com/xrh0905)**（[#4](https://github.com/HoneyWhiteCloud/Bootvine-for-Android/pull/4) Android 17 `BLASTBufferQueue` 两步初始化兼容），以及所有提交 Issue 与真机测试反馈的社区用户。
- **工程协作致谢**：特别致谢 **Gemini 4 Carbon**（Google DeepMind Antigravity）在架构移植、跨版本底层调试与工程实现中的深度协作支持。
- **开源字体与生态**：内置终端图标等宽字体源自 **[JetBrainsMono Nerd Font](https://github.com/ryanoasis/nerd-fonts)**（`OFL-1.1`）；同时感谢 **KernelSU**、**APatch** 与 **Magisk** 开源生态。
- **开源协议**：本项目遵循与上游一致的 **[GPL-3.0-or-later](./LICENSE)** 开源许可证发布。
