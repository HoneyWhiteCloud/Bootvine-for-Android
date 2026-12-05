# 全场景调试与故障复现手册（Debugging Playbook）

[返回文档导航](./README.md) · [返回仓库首页](../README.md)

本文档汇总 **Bootvine for Android** 在 **电脑宿主机（Windows + WSL2 / Linux）** 与 **Android 真机 / 容器** 上的各类调试手法、故障注入方案、免刷包热更新技巧与离线回放工作流，方便日常研发排障及开发代理（Coding Agents）按场景直接调用。

---

## 目录

1. [免重打 ZIP 的真机秒级热替换工作流](#一免重打-zip-的真机秒级热替换工作流)
2. [`bootvine-android` 六种内置运行模式与临时配置覆盖](#二bootvine-android-六种内置运行模式与临时配置覆盖)
3. [采集真机启动快照并在电脑端离线回放（`--root-prefix`）](#三采集真机启动快照并在电脑端离线回放--root-prefix)
4. [WebUI 调试、远程真机审查与 5 秒超时故障注入](#四webui-调试远程真机审查与-5-秒超时故障注入)
5. [`SurfaceHost` 原生画布、分辨率与隐藏 API 独立排查](#五surfacehost-原生画布分辨率与隐藏-api-独立排查)
6. [三档规格降级模拟与多厂商探针联调](#六三档规格降级模拟与多厂商探针联调)
7. [冷启动（Stage 1 / Stage 2）早期连接抓取与救砖开关](#七冷启动stage-1--stage-2早期连接抓取与救砖开关)
8. [打包产物、16KB 页对齐与 CI 静态门禁本地自检](#八打包产物16kb-页对齐与-ci-静态门禁本地自检)

---

## 一、免重打 ZIP 的真机秒级热替换工作流

模块采用 `skip_mount` 纯免挂载设计，安装过一次基础模块后，日常修改 **WebUI 前端、`SurfaceHost` DEX 或 Rust 二进制** 均**无需重新打包刷入 ZIP，也无需重启手机**，直接通过 `adb` 热推覆盖即可秒级验证：

```bash
# 1. 热更新 WebUI 前端（包含 css/ 与 js/ 模块化子目录，重进管理器 WebUI 立即生效）
adb push packaging/ksu-module/webroot/. /data/local/tmp/bv-webroot/
adb shell su -c "rm -rf /data/adb/modules/bootvine/webroot/* && cp -rf /data/local/tmp/bv-webroot/* /data/adb/modules/bootvine/webroot/ && rm -rf /data/local/tmp/bv-webroot"

# 2. 热更新 SurfaceHost 画布宿主 JAR
adb push target/surface-host/bootvine-surface.jar /data/local/tmp/bootvine-surface.jar
adb shell su -c "mv -f /data/local/tmp/bootvine-surface.jar /data/adb/modules/bootvine/bin/bootvine-surface.jar && chmod 0644 /data/adb/modules/bootvine/bin/bootvine-surface.jar"

# 3. 热更新 Rust 守护进程（以 arm64-v8a 为例）并立即触发桌面全屏预览验证
adb push target/aarch64-linux-android/release/bootvine-android /data/local/tmp/bootvine-android
adb shell su -c "mv -f /data/local/tmp/bootvine-android /data/adb/modules/bootvine/bin/bootvine-android && chmod 0755 /data/adb/modules/bootvine/bin/bootvine-android"
adb shell su -c "/data/adb/modules/bootvine/bin/bootvine-android --mode preview --module-dir /data/adb/modules/bootvine"
```

---

## 二、`bootvine-android` 六种内置运行模式与临时配置覆盖

守护进程内置 6 种 `--mode` 子模式，并支持通过 `--config` 指定临时配置文件（不污染用户正式 `config.toml`）、通过 `--lang` 强制测试多语言输出：

```bash
MODDIR=/data/adb/modules/bootvine
BIN=$MODDIR/bin/bootvine-android

# 1. 终端人类可读兼容性报告（模拟 customize.sh 刷入前预检排版，支持强制指定 zh-CN / zh-TW / en）
adb shell su -c "$BIN --mode probe --module-dir $MODDIR --lang zh-CN"
adb shell su -c "$BIN --mode probe --module-dir $MODDIR --lang zh-TW"
adb shell su -c "$BIN --mode probe --module-dir $MODDIR --lang en"

# 2. WebUI 消费的结构化 JSON 报告（检查 SDK 溯源 sdk_diagnostics、本机支持分辨率 display_modes、莫奈种子色 monet_seed、13 项探针）
adb shell su -c "$BIN --mode probe-json --module-dir $MODDIR"

# 3. WebUI 启动报告消费的耗时与节点溯源 JSON（优先读取 /dev/bootvine-report.json，加 --reconstruct 可按当前日志现场重建）
adb shell su -c "$BIN --mode report-json --module-dir $MODDIR --reconstruct"

# 4. 纯文本无画布渲染快照（不拉起 SurfaceFlinger，直接在终端打印 68x40 字符树与时间轴，极适合 SSH/ADB 快速看树结构）
adb shell su -c "$BIN --mode dump-text --module-dir $MODDIR"

# 5. 使用临时配置触发全屏预览回放（不改动正式 config.toml）
adb shell su -c "cp $MODDIR/config.toml /dev/test-config.toml && sed -i 's/columns = .*/columns = 58/' /dev/test-config.toml && $BIN --mode preview --module-dir $MODDIR --config /dev/test-config.toml"

# 6. 冷启动实时模式（仅由 post-fs-data.sh 在 sys.boot_completed!=1 时拉起）
# $BIN --mode live --module-dir $MODDIR
```

---

## 三、采集真机启动快照并在电脑端离线回放（`--root-prefix`）

遇到用户反馈某台特殊机型（如特定联发科 `bootprof`、高通 `boot_kpi` 或魔改 HyperOS/ColorOS）依赖树显示异常时，无需借用真机，只需让对方采集一份启动快照放入仓库 `captures/<机型名>/`（`.gitignore` 已自动忽略 `/captures/`），即可在电脑 WSL2 / Linux 下直接用宿主机 `cargo run` 离线回放调试：

### 1. 在目标手机上导出离线快照目录
```bash
adb shell su -c '
  OUT=/data/local/tmp/bv-capture
  rm -rf "$OUT" && mkdir -p "$OUT/data/adb/ksu/log" "$OUT/proc" "$OUT/sys/kernel/boot_kpi" "$OUT/data/adb/modules"
  getprop > "$OUT/props.txt"
  uname -r > "$OUT/uname.txt"
  dmesg > "$OUT/data/adb/ksu/log/dmesg.log" 2>/dev/null || true
  logcat -d -b main,system,events,crash > "$OUT/data/adb/ksu/log/logcat.log" 2>/dev/null || true
  [ -r /proc/phoenix ] && cat /proc/phoenix > "$OUT/proc/phoenix" || true
  [ -r /proc/bootprof ] && cat /proc/bootprof > "$OUT/proc/bootprof" || true
  [ -r /sys/kernel/boot_kpi/kpi_values ] && cat /sys/kernel/boot_kpi/kpi_values > "$OUT/sys/kernel/boot_kpi/kpi_values" || true
  tar -czf /sdcard/Download/bv-capture.tar.gz -C "$OUT" .
  rm -rf "$OUT"
'
mkdir -p captures/sample-device
adb pull /sdcard/Download/bv-capture.tar.gz captures/sample-device/
tar -xzf captures/sample-device/bv-capture.tar.gz -C captures/sample-device/
```

### 2. 在电脑 WSL2 / Linux 下免真机直接运行合成与视图渲染
```bash
# 直接在宿主机编译运行（无需交叉编译，秒级输出完整 BootView 文本快照！）
cargo run -p bootvine-android -- \
  --mode dump-text \
  --root-prefix ./captures/sample-device \
  --config ./packaging/ksu-module/config.toml
```

---

## 四、WebUI 调试、远程真机审查与 5 秒超时故障注入

### 1. 电脑端浏览器快速调试（Live Server / 静态服务）
```powershell
python -m http.server 8080 -d .\packaging\ksu-module\webroot
```
- **常规演示模式**：打开 `http://127.0.0.1:8080/index.html`（自动载入演示探针数据与莫奈色板，可在浏览器 DevTools 切换手机竖屏 `<768px`、平板胶囊侧栏 `>=768px` 与双栏工作台 `>=840px`）。
- **模拟启动 5 秒超时救援面板**：打开 `http://127.0.0.1:8080/index.html?simulate_timeout=1`（保持 MD3 圆环动画旋转，满 5 秒弹出 `遇到BUG？可以导出日志到GitHub反馈~`、文件保存选择器与 GitHub Issues 跳转）。
- **模拟 GitHub Actions 剔除演示代码后的纯生产前端**：
  ```powershell
  Copy-Item -Recurse -Force .\packaging\ksu-module\webroot $env:TEMP\bv-webroot-prod
  python .\scripts\strip-webui-demo.py $env:TEMP\bv-webroot-prod
  python -m http.server 8081 -d $env:TEMP\bv-webroot-prod
  ```

### 2. 真机 WebView 远程 Chrome DevTools 联调（强烈推荐）
1. 在手机 **KernelSU / BakaSU / SukiSU / KsuWebUIStandalone** 管理器设置中开启 **「启用 Web 调试（Enable Web Debugging）」**；
2. 手机通过 USB 连接电脑（确保 `adb devices` 在线），并在手机上打开 Bootvine **WebUI**；
3. 在电脑 Chrome 地址栏访问 **`chrome://inspect/#devices`**，点击对应 `WebView in me.weishu.kernelsu` 下方的 **`inspect`**；
4. 即可在电脑端实时查看真机 Console 报错、审查安全区 CSS 变量（`--window-inset-top` / `--inset-bottom`）、网络请求，并可在 Console 直接手工调用桥接命令测试：
   ```javascript
   ksu.exec("/data/adb/modules/bootvine/bin/bootvine-android --mode probe-json --module-dir /data/adb/modules/bootvine", "{}", "console.log")
   ```

### 3. 真机复现「5 秒超时救援 -> 导出日志 -> 自动恢复」
无需改代码重新打包，在已安装本地构建包的手机上通过 ADB 注入两类典型后端故障：

- **场景 A：模拟后端二进制缺失 / 报错崩溃（测试超时面板 + 真机导出日志 + 在线自愈）**
  ```bash
  # 1. 移走二进制模拟后端异常，随后打开手机 WebUI 观察 5s 超时卡片并测试「导出日志」
  adb shell su -c "mv /data/adb/modules/bootvine/bin/bootvine-android /data/adb/modules/bootvine/bin/bootvine-android.bak"

  # 2. 保持手机停留在超时界面不关，执行下方恢复命令，观察 1.2s 内自动淡出进入主界面
  adb shell su -c "mv /data/adb/modules/bootvine/bin/bootvine-android.bak /data/adb/modules/bootvine/bin/bootvine-android"
  ```

- **场景 B：模拟冷启动刚进桌面时后端高负载慢响应（例如卡顿 7 秒后成功返回）**
  ```bash
  adb shell su -c '
    MOD=/data/adb/modules/bootvine/bin
    mv "$MOD/bootvine-android" "$MOD/bootvine-android.real"
    printf "#!/system/bin/sh\nsleep 7\nexec %s/bootvine-android.real \"\$@\"\n" "$MOD" > "$MOD/bootvine-android"
    chmod 0755 "$MOD/bootvine-android"
  '
  # 打开 WebUI：第 5 秒弹出救援卡片，第 7 秒后端返回成功后自动平滑进入主界面！
  # 测试完毕恢复原二进制：
  adb shell su -c "mv -f /data/adb/modules/bootvine/bin/bootvine-android.real /data/adb/modules/bootvine/bin/bootvine-android"
  ```

---

## 五、`SurfaceHost` 原生画布、分辨率与隐藏 API 独立排查

当遇到新 Android 大版本（如 Android 17 测试版）或特殊容器环境（如 AndVM）出现「有进程但黑屏 / 无画面 / 字号突变」时，可绕过 Rust 守护进程，单独拉起 `bootvine.SurfaceHost` 检查握手与异常堆栈：

```bash
# 单独测试 SurfaceHost 图层创建、字体加载与分辨率探测（观察 stderr 日志与 stdout 的 GRID <cols> <rows> <nerd> 握手行）
adb shell su -c '
  MOD=/data/adb/modules/bootvine
  CLASSPATH="$MOD/bin/bootvine-surface.jar" /system/bin/app_process64 /system/bin bootvine.SurfaceHost \
    --font "$MOD/fonts/bootvine-mono.ttf" \
    --columns 68 \
    --bg-opacity 85 \
    --fade-ms 420 </dev/null
'
```
- **正常输出参考**：
  - `stderr` 打印 `[SurfaceHost] live DynamicDisplayInfo=1080x2376`、`[SurfaceHost] base=1080x2376 grid=68x52 ... nerd=true`、`[SurfaceHost] overlay active`、`[SurfaceHost] exiting cleanly`；
  - `stdout` 第一行必须严格为 `GRID <列数> <行数> <1|0>`（Rust 侧通过该握手行同步画布网格尺寸）。
- **检查系统当前物理显示分辨率与图层树**：
  ```bash
  adb shell su -c "dumpsys SurfaceFlinger | grep -iE 'Display [0-9]|activeMode|Bootvine'"
  adb shell su -c "cmd window size"
  ```

---

## 六、三档规格降级模拟与多厂商探针联调

无需刷入裁剪了 `printk` 或 `logd` 的极端内核，直接在 **WebUI -> 运行探针** 或 `/data/adb/modules/bootvine/config.toml` 中切换开关，然后点击 **预览** 即可验证各档位的降级表现：

| 测试目标 | 配置组合 | 预期画面与行为 |
| :--- | :--- | :--- |
| **强制验证基础版（Basic）** | `edition-mode = "basic"` | 隐藏服务等待树中依赖实时日志的子项，仅依靠 `ro.boottime.*` 展示设备顶栏、原生守护进程时间轴与阶段推进 |
| **强制验证进阶版（Advanced）** | `edition-mode = "advanced"` 或 `enable-vendor-probe = false` | 关闭 `/proc/phoenix`、`/proc/bootprof`、`boot_kpi` 与 `boot_progress_*`，验证仅靠通用 `kmsg` + `logcat` 合成双阶段树 |
| **单路内核日志缺失** | `enable-kmsg = false` | 验证内核禁用 `/dev/kmsg` 时 Stage 1 回退至 `ro.boottime.*` 且 Stage 2 正常渲染 |
| **单路框架日志缺失** | `enable-logcat = false` | 验证无 `logd` ROM 下 Stage 1 正常渲染且 Stage 2 安全收尾退出 |
| **自定义异常面板（Failure Panel）验证** | 从 `ignored-failures` 临时移除某个真机非零退出的 init oneshot 服务名 | 验证 `╭─ Failures` 面板高亮报错原因与计数汇总 |

---

## 七、冷启动（Stage 1 / Stage 2）早期连接抓取与救砖开关

调试涉及 `post-fs-data.sh`、早期环境变量（`init.zygote*.rc` / `APEX`）或冷启动退场淡出的改动时：

1. **在电脑端提前挂起 `adb wait-for-device` 实时追踪冷启动内存日志**：
   ```bash
   # 重启手机前在电脑终端执行，手机一建立早期 ADB 即开始实时输出 /dev/bootvine.log
   adb reboot && adb wait-for-device shell su -c 'while [ ! -f /dev/bootvine.log ]; do sleep 0.1; done; tail -f /dev/bootvine.log'
   ```
2. **仅临时关闭冷启动自启（保留桌面 Action / WebUI 预览能力以便安全排障）**：
   ```bash
   adb wait-for-device shell su -c "sed -i 's/enabled-on-boot = true/enabled-on-boot = false/' /data/adb/modules/bootvine/config.toml && pkill -f bootvine"
   ```
3. **紧急一键停用模块并销毁残留画布进程**：
   ```bash
   adb wait-for-device shell su -c "touch /data/adb/modules/bootvine/disable && pkill -f bootvine"
   ```

---

## 八、打包产物、16KB 页对齐与 CI 静态门禁本地自检

提交 PR 或打标签发版前，可在 WSL2 / Linux 下运行与 GitHub Actions `ci.yml` 完全一致的门禁检查：

```bash
# 1. 检查关键脚本与元数据是否混入 Windows CRLF (\r)
! grep -rn $'\r' module.yaml docs/STORE.md scripts/*.sh packaging/ksu-module/*.sh packaging/ksu-module/module.prop packaging/ksu-module/config.toml

# 2. ShellCheck 静态检查（区分构建侧 Bash 与设备侧 BusyBox ash）
shellcheck --shell=bash --severity=warning scripts/*.sh
shellcheck --shell=sh --severity=warning -e SC1091,SC2018,SC2019,SC2034,SC2148,SC2153,SC2154,SC2155,SC3043 \
  packaging/ksu-module/*.sh packaging/ksu-module/META-INF/com/google/android/update-binary

# 3. WebUI JS 语法与 CI 演示代码剔除演练
find packaging/ksu-module/webroot -name "*.js" -exec node --check {} +
TMP_WEB=$(mktemp -d)
cp -r packaging/ksu-module/webroot/* "$TMP_WEB/"
python3 ./scripts/strip-webui-demo.py "$TMP_WEB"
rm -rf "$TMP_WEB"

# 4. Rust Clippy Pedantic 零警告门禁 + 全量单元测试
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace

# 5. 验证 64 位 Android ELF 二进制具备 16KB (0x4000) 页大小对齐
llvm-readelf -l target/aarch64-linux-android/release/bootvine-android | grep -E 'LOAD.*0x0*4000[[:space:]]*$'
```
