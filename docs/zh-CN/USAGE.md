# 安装、WebUI 配置与救砖恢复指南

**语言 / Language**: **简体中文** | [繁體中文 (臺灣)](../zh-TW/USAGE.md) | [English](../en/USAGE.md) · [返回首页](../../README.md)

---

## 一、刷入安装、覆盖升级与在线更新

1. **首次刷入与音量键确认**：
   - 在 **KernelSU**（Official / Next / BakaSU / SukiSU）、**APatch** 或 **Magisk** 管理器中选择模块 ZIP（或直接从 `KernelSU Modules` 官方仓库安装）；
   - 安装脚本会自动检测系统语言并输出本机 13 项兼容性检测清单与运行规格评级；
   - 首次安装时请在 **30 秒内按【音量+】确认刷入**（按【音量-】取消退出；无实体音量键设备会自动继续）。
2. **无感覆盖升级、WebUI 免重启热更新与在线更新**：
   - 覆盖升级已有版本时，安装器会**自动跳过音量键等待**并**自动保留已有的 `/data/adb/modules/bootvine/config.toml` 配置**；
   - 安装器会自动双向校验后端主程序、画布宿主与启动脚本的 SHA-256：若仅 `webroot/*` 前端资源及版本元数据变更，则在 KernelSU / Magisk / APatch 下**直接免重启热更新生效**；
   - 模块内置 `updateJson` 在线更新源，后续在管理器模块页下拉刷新即可检测 GitHub 最新稳定版、预览更新日志并一键升级。

---

## 二、内置 MD3 莫奈 WebUI 使用说明

安装完成后（无需重启即可立即配置与预览），在管理器模块卡片点击 **WebUI**（Magisk 用户可配合 **MMRL** 或 **KsuWebUIStandalone** 打开）：

- **顶栏快捷操作与构建签名校验**：
   - 点击右上角 **调色盘图标** 可切换界面语言（简体中文 / 繁體中文 / English）、深浅模式（跟随系统 / 深色 / 浅色）以及 MD3 动态取色种子（系统壁纸莫奈取色或自定义色轮）；
   - 点击顶栏 **预览**（或管理器模块卡片的 **运行 / Action**）可随时免重启全屏回放开机依赖树动画；存在未保存修改时预览**不会写入 `config.toml`**，而是将当前草稿以仅存于内存的临时文件（`/dev/bootvine-preview-*.toml`）透传给预览，结束后自动清理，底部保存栏保持可见；
   - WebUI 启动时会自动通过原生二进制与前端双向离线校验 RSA-2048 官方构建清单签名（`build-info.js`）与本机已安装文件实时 SHA-256（用于防范第三方二次解包投毒，不影响任何功能；详见 **[安全校验原因与无恶意代码验证](./SECURITY.md)**）：官方正式版（`release`）校验通过后不显示额外提示，CI 测试包、预发布版（Pre-release）及非官方签名的本地自编译包会在顶部以悬浮横幅显示对应构建渠道提示（可在本次会话内点击关闭，重新打开 WebUI 后仍会显示）。
- **五大功能分栏（底部/侧边悬浮胶囊导航）**：点按入口，或沿导航栏拖动滑块，松手切换页面。再次点按当前入口可回到顶部。侧栏高度不足时，上下滑动可滚动查看其他入口。
  1. **启动报告（默认首屏）**：查看最近一次开机总耗时、Stage 1 / Stage 2 阶段拆分、最慢任务排行与按阶段/关键字过滤的全量节点列表；点击任意节点即可弹出 **时间来源与置信度溯源抽屉**（`Exact` / `Derived` / `Estimated` 与原始日志依据）。
  2. **兼容性**：查看当前生效规格与硬件最高规格、设备环境摘要（含屏幕分辨率）及 13 项系统/内核/机型探针状态，支持**一键复制测试报告**以便反馈 Issue。
  3. **画布主题**：顶部内置**真机比例硬件画布实时模拟器**（自动筛选并仅显示本机支持的同比例分辨率档位，支持方向切换、等比适配/铺满宽度双向平滑粘性滚动与淡出动画预览；淡出背景自动尝试读取当前 Android 锁屏壁纸，无法获取或动态壁纸场景自动回退透明棋盘格）；可在 **莫奈取色（`monet`）** 与 **7 套内置真彩预设**间实时切换，并调节 **显示排版风格（`kmscon` / `console`）**、**开机/预览方向（`orientation`：跟随设备 / 锁定竖屏 / 锁定横屏）**、**图标与符号风格**、**树状表列数布局**、**终端网格列数（字号缩放）**、**文字行高比例**、背景不透明度、退场淡出时长与挖孔/曲面安全边距（所有滑块均支持防误触圆点拖动手势，底部悬浮保存条支持逐步 **撤销** 与 **保存**）。在 `>=840px` 宽屏/横屏下，左侧画布预览与右侧配置栏为互不牵连的独立滚动区。
  4. **运行探针**：开关开机自启、切换版本模式（自动 / 完整版 / 进阶版 / 基础版）、单独开关 `kmsg` / `logcat` / 厂商探针、调节帧率与预览倍速、裁剪子面板（含 `pin-timeline` 底部耗时条形图防压缩锁定）及自定义顶栏设备名与忽略报错列表。
  5. **日志配置**：实时查看内存诊断日志 `/dev/bootvine.log` 与当前 `config.toml` 全文，通过内置 **MD3 目录保存选择器**（兼容 Android 16+ WebView）一键导出完整诊断日志包、跳转 GitHub 项目主页或恢复默认配置；若启动时后台探针超过 5 秒仍未就绪，加载页会自动弹出日志导出与 **打开 GitHub Issue 反馈** 入口。

---

## 三、配置文件参考（`/data/adb/modules/bootvine/config.toml`）

除通过 WebUI 可视化保存外，也可以直接编辑 `/data/adb/modules/bootvine/config.toml`：

```toml
[timing]
keep-finished-units-for = "1600ms"   # 已完成服务在等待树中保留展示后再折叠的时长
hide-runs-shorter-than = "250ms"     # 底部 Timeline 过滤短于该阈值的瞬时任务
keep-final-frame-for = "2s"          # 预览回放结束时最后一帧的停留时长
wait-for-display-manager = "5s"      # 显示服务握手的宽限时间

[android]
enabled-on-boot = true               # 是否在冷启动时启用开机画布
edition-mode = "auto"                # "auto" | "full" | "advanced" | "basic"
fps = 60                             # 渲染帧率上限 (20..=120)
preview-speed = 2.5                  # 桌面预览回放倍速 (0.5..=6.0)
max-live-seconds = 90                # 冷启动硬超时自动退出秒数（防卡死保护）
sf-wait-seconds = 35                 # 等待 SurfaceFlinger 就绪的最大秒数
enable-kmsg = true                   # 采集内核 /dev/kmsg 服务与早期钩子事件
enable-logcat = true                 # 采集 Framework 单调时钟 logcat 事件
enable-vendor-probe = true           # 启用厂商探针 (phoenix / bootprof / boot_kpi / boot_progress)
show-root-modules = true             # 在 Stage 1 树中展示已启用的 Root 模块
hide-kernel-suffix = true            # 隐藏内核版本号冗长的构建哈希后缀
custom-host = ""                     # 自定义顶栏设备名称（留空则自动读取机型）
custom-system = ""                   # 自定义顶栏系统固件名称（留空则自动读取 ROM）
extra-daemons = []                   # 额外纳入 Stage 1 监控的原生 init 服务名
ignored-failures = []                # 在异常面板中忽略的非零退出服务名列表

[display]
theme = "tokyo-night"                # "monet" | "tokyo-night" | "catppuccin-mocha" | "gruvbox-dark" | "nord" | "oled-mono" | "phosphor-green" | "amber-crt" | "custom"
style = "kmscon"                     # "kmscon" (现代富渲染) | "console" (原版内核 VT 终端风)
orientation = "auto"                 # "auto" (跟随真机：手机竖屏/平板横屏) | "portrait" | "landscape"
# monet-seed = "#4f63ac"             # 可选：当 theme = "monet" 且无法读取系统壁纸配置时的回退种子色
columns = 68                         # 终端网格列数 (48..=116)，列数越小字号越大，直屏推荐 62~72
column-layout = "auto"               # "auto" (直屏双列/宽屏多列) | "compact" | "multi"
pad-top = 0                          # 顶部安全边距 px（0 = 自动避让状态栏/前摄挖孔）
pad-bottom = 0                       # 底部安全边距 px（0 = 自动留白）
pad-x = 0                            # 左右安全边距 px（0 = 自动留白）
line-height-percent = 104            # 行高百分比 (94..=140)
nerd-icons = "auto"                  # "auto" | "always" | "never"
bg-opacity = 100                     # 背景不透明度 (40..=100)，100 为纯黑 OLED 遮挡，调低可半透明叠加原厂动画
fade-out-ms = 420                    # 进桌面余弦平滑淡出时长 ms (0..=1500)

[panels]
show-timeline = true                 # 是否显示底部最慢任务耗时时间轴
pin-timeline = true                  # 树状图项目过多时仍为底部时间轴保留高度，防止被压缩隐藏
max-timeline-runs = 5                # 底部时间轴最多展示的历史慢任务条数 (1..=10)
show-failures = true                 # 是否显示非零退出服务异常诊断面板
```

### 自定义配色与字体

在 `config.toml` 已有的 `[display]` 中将 `theme` 设为 `"custom"`，再按需添加或修改下方色值。`0` 到 `15` 对应终端调色板的 16 个色槽，也可沿用旧版颜色名和十六进制字符串。混用两种写法时，未指定的字段采用上游默认色槽。

```toml
[colors.tree]
failed-unit = 9
running-unit = "#7dcfff"
```

`kmscon` 风格下，`nerd-icons = "auto"` 会在字体缺字时整套切换到 Unicode。`"always"` 强制使用 Nerd Font，适合已确认字体完整的设备。`"never"` 固定使用 Unicode。

### 运行期内存诊断文件

运行期日志 `/dev/bootvine.log` 与最近一次启动报告快照 `/dev/bootvine-report.json` 均仅保存在内存文件系统（断电重启后自动清空，零 `/data` 写入残留），可在 **WebUI -> 日志配置 / 启动报告** 查看或通过 ADB 读取：

```bash
adb shell su -c "cat /dev/bootvine.log"
```

---

## 四、卡开机救砖与无损卸载指南

本模块采用 **`skip_mount` 纯免挂载设计**（不挂载或修改 `/system`、`/vendor`、`/product` 任何分区文件，也不注入持久 SELinux 策略），且守护进程内置 `sf-wait-seconds`（默认 35 秒）与 `max-live-seconds`（默认 90 秒）硬超时自动退出保护。万一在极端魔改 ROM 上遇到开机黑屏、图层未正常销毁或卡第一屏，可任选以下方式无损恢复：

1. **方式一：按键进入 Android 安全模式自动停用（无需电脑，首选）**
   - 长按电源键强制重启，在亮屏进入第一屏/开机阶段时**长按或连续点按【音量-】键**直至进入系统 **安全模式（Safe Mode）**；
   - KernelSU / APatch / Magisk 检测到安全模式会自动为所有模块写入 `disable` 停用标记并跳过 `post-fs-data.sh`；
   - 进入桌面后打开 Root 管理器，保持模块关闭或直接卸载，再次正常重启即可。
2. **方式二：早期 ADB 命令行一键停用（支持提取日志与保留配置）**
   - 若设备已开启 USB 调试且电脑已授权，可在手机刚重启亮屏时连接电脑执行：
     ```bash
     # （可选）停用前先导出内存诊断日志以便提交 Issue
     adb wait-for-device shell su -c "cat /dev/bootvine.log" > bootvine.log

     # 方案 A：创建 disable 标记立即停用模块并结束画布进程（保留已安装的模块与配置）
     adb wait-for-device shell su -c "touch /data/adb/modules/bootvine/disable && pkill -f bootvine"

     # 方案 B：仅关闭冷启动自启（后续进桌面仍可通过 WebUI / Action 手动预览调试）
     adb wait-for-device shell su -c "sed -i 's/enabled-on-boot = true/enabled-on-boot = false/' /data/adb/modules/bootvine/config.toml && pkill -f bootvine"
     ```
3. **方式三：通过自定义 Recovery（TWRP / OrangeFox）或管理器救砖保护移除**
   - 重启进入 TWRP / OrangeFox 并解密 `/data` 分区后，删除 `/data/adb/modules/bootvine` 目录（或在该目录下新建空文件 `disable`）；
   - 使用 KernelSU 系方案的用户若开启了内置 `bootloop` 防护，连续强制重启达到阈值后也会自动停用模块。
4. **常规卸载与零残留说明**
   - 日常卸载只需在 Root 管理器模块卡片点击 **卸载（Uninstall）** 并重启设备；
   - 模块所有配置文件均收敛于 `/data/adb/modules/bootvine/` 目录内，运行期日志仅写入内存 `/dev/bootvine.log`，卸载重启后 `/data` 分区**零残留文件**。
