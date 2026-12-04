# Bootvine for Android

[![CI](https://github.com/HoneyWhiteCloud/Bootvine-for-Android/actions/workflows/ci.yml/badge.svg)](https://github.com/HoneyWhiteCloud/Bootvine-for-Android/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/HoneyWhiteCloud/Bootvine-for-Android?include_prereleases&label=Release)](https://github.com/HoneyWhiteCloud/Bootvine-for-Android/releases)
[![License: GPL-3.0-or-later](https://img.shields.io/badge/License-GPL--3.0--or--later-blue.svg)](./LICENSE)

**语言 / Language**: **简体中文** | [繁體中文 (臺灣)](./README_TW.md) | [English](./README_EN.md)

> 本项目由 Linux（systemd / OpenRC）端结构化开机依赖树可视化工具 **[bootvine](https://codeberg.org/wvhulle/bootvine#bootvine)**（`https://codeberg.org/wvhulle/bootvine#bootvine`）改写与移植而来，面向 **Android 10–17（GKI 2.0 / KernelSU / BakaSU / SukiSU / APatch / Magisk）** 环境重写了多厂商事件采集、三档自适应依赖树合成、`SurfaceFlinger` 原生画布宿主以及 **Material Design 3 动态取色 WebUI**。

不同于传统将 `logcat` / `dmesg` 文本逐行滚屏输出的开机日志工具（如 `LiveBoot`），**Bootvine for Android** 复用了上游 `bootvine-screen` 终端渲染状态机，在 Android `SurfaceFlinger` 顶层创建纯黑（`#000000` OLED 真黑，或可调半透明）画布取代原厂开机动画，实时呈现**双阶段启动里程碑、动态折叠的有向等待服务树（Waiting Tree）、异常退出诊断面板（Failure Panel）以及底部最慢任务耗时时间轴（Timeline）**。

**文档导航**：[文档总览](./docs/README.md) · [核心特性与架构](./docs/ARCHITECTURE.md) · [兼容性与内核配置](./docs/COMPATIBILITY.md) · [安装、WebUI 与救砖指南](./docs/USAGE.md) · [源码编译](./docs/BUILD.md) · [调试手册](./docs/DEBUGGING.md) · [治理与发版](./docs/GOVERNANCE.md) · [更新日志](./CHANGELOG.md)

---

## 参考展示

| 冷启动双阶段依赖树画布 | MD3 莫奈 WebUI · 兼容性看板 | MD3 莫奈 WebUI · 画布与主题 |
| :---: | :---: | :---: |
| <img src="./docs/assets/boot-canvas.png" width="268" alt="Bootvine 冷启动双阶段依赖树画布" /><br/><sub>OLED 真黑顶层画布 · 动态折叠等待树 · 慢任务时间轴</sub> | <img src="./docs/assets/webui-compat.png" width="268" alt="MD3 莫奈 WebUI 兼容性检测看板" /><br/><sub>深色莫奈 · 三档运行规格评估 · 13 项系统与内核探针</sub> | <img src="./docs/assets/webui-themes.png" width="268" alt="MD3 莫奈 WebUI 主题与画布参数调优" /><br/><sub>浅色莫奈 · 壁纸动态取色与 7 套预设 · 安全边距微调</sub> |

<p align="center">
  <img src="./docs/assets/webui-workbench.png" width="844" alt="Bootvine 折叠屏与平板宽屏双栏工作台" />
  <br />
  <sub>折叠屏 / 平板宽屏双栏工作台 · 侧边悬浮胶囊导航 · 多列服务树与比例甘特图实时联动</sub>
</p>
