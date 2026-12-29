<p align="center">
  <img src="./docs/assets/bootvine-poster.svg" width="844" alt="Bootvine for Android — Android 结构化开机依赖树可视化" />
</p>

# Bootvine for Android

[![CI](https://github.com/HoneyWhiteCloud/Bootvine-for-Android/actions/workflows/ci.yml/badge.svg)](https://github.com/HoneyWhiteCloud/Bootvine-for-Android/actions/workflows/ci.yml)
[![v0.3.3 内啡肽正式版](https://img.shields.io/badge/Stable-v0.3.3-2e7d5b)](https://github.com/HoneyWhiteCloud/Bootvine-for-Android/releases/tag/v0.3.3)
[![License: GPL-3.0-or-later](https://img.shields.io/badge/License-GPL--3.0--or--later-blue.svg)](./LICENSE)

**语言 / Language**: **简体中文** | [繁體中文 (臺灣)](./README_TW.md) | [English](./README_EN.md)

> 本项目将 Linux 的结构化启动依赖树工具 **[bootvine](https://codeberg.org/wvhulle/bootvine)** 移植到 **Android 10–18（GKI 2.0 / KernelSU / BakaSU / SukiSU / APatch / Magisk）**。五栏 WebUI 支持 **Material 3 和 Miuix**，可单独切换界面风格。
>
> 渲染核心 `bootvine-screen` 已同步至上游 **[v0.5.0](https://codeberg.org/wvhulle/bootvine/src/tag/v0.5.0/bootvine-screen)**，并选择性移植了 **v0.6.0** 的宽屏时间轴颜色图例。Android 端负责多厂商事件采集、三档自适应依赖树合成和 `SurfaceFlinger` 原生画布。

不同于传统将 `logcat` / `dmesg` 文本逐行滚屏输出的开机日志工具（如 `LiveBoot`），**Bootvine for Android** 复用了上游 `bootvine-screen` 终端渲染状态机，原生支持 **`kmscon`（彩色丝带 · 圆角树 · 实线时间轴）** 与 **`console`（纯文本顶栏 · `[√]` 方括号 · `■` 串珠条）** 双套显示排版风格，在 Android `SurfaceFlinger` 顶层创建纯黑（`#000000` OLED 真黑，或可调半透明）画布取代原厂开机动画，实时呈现**双阶段启动里程碑、动态折叠的有向等待服务树（Waiting Tree）、异常退出诊断面板（Failure Panel）以及底部最慢任务耗时时间轴（Timeline）**，并内置**开机耗时报告与节点溯源、真机等比硬件画布模拟器及日志导出器**。

**文档导航**：[安装、WebUI 与救砖](./docs/zh-CN/USAGE.md) · [兼容性与内核配置](./docs/zh-CN/COMPATIBILITY.md) · [安全与溯源验证](./docs/zh-CN/SECURITY.md) · [系统架构](./docs/zh-CN/ARCHITECTURE.md) · [源码编译](./docs/zh-CN/BUILD.md) · [版本与发布渠道](./docs/zh-CN/RELEASES.md) · [更新日志](./CHANGELOG.md)

---

## 参考展示

截图使用 **v0.3.3** 内置示例数据，点击可放大。切换 Material 3 与 Miuix 不会改变开机画布主题。

沿底部导航栏横向拖动滑块，松手即可切页。宽屏布局下可沿侧栏上下拖动。再次点按当前页的图标可回到页首。

<table>
  <tr>
    <th width="33%">开机依赖树</th>
    <th width="33%">Material 3</th>
    <th width="33%">Miuix</th>
  </tr>
  <tr>
    <td align="center"><a href="./docs/assets/boot-canvas.png"><img src="./docs/assets/boot-canvas.png" width="260" alt="开机 10.9 秒时的依赖树、异常面板和慢任务时间轴" /></a></td>
    <td align="center"><a href="./docs/assets/webui-compat.png"><img src="./docs/assets/webui-compat.png" width="260" alt="深色兼容性页显示当前运行规格及系统检测结果" /></a></td>
    <td align="center"><a href="./docs/assets/webui-appearance.png"><img src="./docs/assets/webui-appearance.png" width="260" alt="浅色外观面板中选中了 Miuix，可调整语言、亮暗模式和配色" /></a></td>
  </tr>
</table>

### 回看慢任务执行时的开机画面

在启动报告的「可信慢任务排行」中点开 **APK & APEX Package Scan**。扫描从 10.14 秒持续到 11.59 秒。点击「在画布时间轴定位」，即可回看 10.9 秒时的依赖树。

<table>
  <tr>
    <th width="33%">可信慢任务排行</th>
    <th width="33%">节点详情</th>
    <th width="33%">画布快照</th>
  </tr>
  <tr>
    <td align="center"><a href="./docs/assets/webui-slow-tasks.png"><img src="./docs/assets/webui-slow-tasks.png" width="260" alt="慢任务排行中的 APK 与 APEX 扫描耗时 1.45 秒" /></a></td>
    <td align="center"><a href="./docs/assets/webui-node.png"><img src="./docs/assets/webui-node.png" width="260" alt="扫描节点详情中的起止时间、父节点和 OPlus Phoenix 计时依据" /></a></td>
    <td align="center"><a href="./docs/assets/webui-themes.png"><img src="./docs/assets/webui-themes.png" width="260" alt="画布预览已切换到上次启动快照，时间轴停在 10.9 秒" /></a></td>
  </tr>
</table>

### 平板与折叠屏

<p align="center">
  <a href="./docs/assets/webui-report.png"><img src="./docs/assets/webui-report.png" width="844" alt="横屏启动报告中的阶段耗时、首次异常、慢任务排行和节点筛选" /></a>
  <br />
  <sub>启动报告 · 对照两个阶段的耗时和里程碑，查看首次异常，按阶段筛选节点。</sub>
</p>

<p align="center">
  <a href="./docs/assets/webui-workbench.png"><img src="./docs/assets/webui-workbench.png" width="844" alt="Miuix 双栏工作台左侧显示带时间轴颜色图例的横屏预览，右侧显示排版和字号设置" /></a>
  <br />
  <sub>画布工作台 · 在右侧调整排版，在左侧预览效果。宽度足够时，时间轴右上方会显示颜色图例。底部操作栏可撤销或保存更改。</sub>
</p>

---

## 鸣谢与开源协议

- **上游原作**：改写与移植自 **[wvhulle/bootvine](https://codeberg.org/wvhulle/bootvine#bootvine)**，衷心致谢原作者 **wvhulle**。
- **社区贡献**：感谢 **[GlassFoxowo (`@foxderin`)](https://github.com/foxderin)**、**[xrh0905](https://github.com/xrh0905)** 以及所有提交 Issue 与真机测试反馈的社区用户。
- 感谢 [Kalpa0448](https://github.com/Kalpa0448) 在小米平板 8 上测试横屏、竖屏和跟随设备三种冷启动模式，并提供诊断日志。
- **字体与生态**：内置等宽图标字体 **[JetBrainsMono Nerd Font](https://github.com/ryanoasis/nerd-fonts)**（`OFL-1.1`）；感谢 **KernelSU**、**APatch** 与 **Magisk** 开源生态。
- **开源协议**：遵循与上游一致的 **[GPL-3.0-or-later](./LICENSE)** 开源许可证发布。
