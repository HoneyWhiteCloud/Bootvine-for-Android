SKIPUNZIP=1

detect_ui_lang() {
  local loc=""
  loc="$(getprop persist.sys.locale 2>/dev/null)"
  [ -z "$loc" ] && loc="$(getprop ro.SetupWizard.locale 2>/dev/null)"
  if [ -z "$loc" ]; then
    local l="$(getprop persist.sys.language 2>/dev/null)"
    local c="$(getprop persist.sys.country 2>/dev/null)"
    if [ -n "$l" ]; then
      loc="${l}-${c}"
    fi
  fi
  [ -z "$loc" ] && loc="$(getprop ro.product.locale 2>/dev/null)"
  local lower="$(printf '%s' "$loc" | tr 'A-Z' 'a-z')"
  case "$lower" in
    *hant*|*zh-tw*|*zh_tw*|*zh-hk*|*zh_hk*|*zh-mo*|*zh_mo*)
      echo "zh-tw"
      ;;
    zh*)
      echo "zh-cn"
      ;;
    *)
      echo "en"
      ;;
  esac
}

UI_LANG="$(detect_ui_lang)"

msg() {
  case "$UI_LANG" in
    zh-tw) printf '%s\n' "$2" ;;
    en)    printf '%s\n' "$3" ;;
    *)     printf '%s\n' "$1" ;;
  esac
}

ui_print "------------------------------"
ui_print "$(msg 'Bootvine 安装前环境检测' 'Bootvine 安裝前環境檢測' 'Bootvine Pre-Install Check')"
ui_print "------------------------------"

case "$ARCH" in
  arm64|arm|x64|x86) ;;
  *)
    abort "$(msg "! 不支持的处理器架构: $ARCH (支持 arm64 / arm / x64 / x86)" "! 不支援的處理器架構: $ARCH (支援 arm64 / arm / x64 / x86)" "! Unsupported CPU arch: $ARCH (arm64 / arm / x64 / x86 supported)")"
    ;;
esac

EXPECTED_ARCH="$(unzip -p "$ZIPFILE" "bin/target_arch" 2>/dev/null | tr -d '\r\n[:space:]')"
if [ -n "$EXPECTED_ARCH" ] && [ "$ARCH" != "$EXPECTED_ARCH" ]; then
  abort "$(msg "! 安装包架构不匹配: 本机为 $ARCH，此包仅适用于 $EXPECTED_ARCH (请下载对应架构或 universal 通用包)" "! 安裝包架構不匹配: 本機為 $ARCH，此包僅適用於 $EXPECTED_ARCH (請下載對應架構或 universal 通用包)" "! Arch mismatch: device is $ARCH, zip is for $EXPECTED_ARCH (use matching ABI or universal zip)")"
fi

PROBE_DIR="$TMPDIR/bootvine_probe"
mkdir -p "$PROBE_DIR/bin" "$PROBE_DIR/fonts"
unzip -p "$ZIPFILE" "bin/$ARCH/bootvine-android" > "$PROBE_DIR/bin/bootvine-android" 2>/dev/null
if [ ! -s "$PROBE_DIR/bin/bootvine-android" ]; then
  unzip -p "$ZIPFILE" "bin/bootvine-android" > "$PROBE_DIR/bin/bootvine-android" 2>/dev/null
fi
unzip -p "$ZIPFILE" "config.toml" > "$PROBE_DIR/config.toml" 2>/dev/null

if [ ! -s "$PROBE_DIR/bin/bootvine-android" ]; then
  abort "$(msg '! 安装包损坏: 缺少主程序' '! 安裝包損壞: 缺少主程式' '! Corrupted zip: missing binary')"
fi

if unzip -l "$ZIPFILE" "fonts/bootvine-mono.ttf" >/dev/null 2>&1; then
  : > "$PROBE_DIR/fonts/bootvine-mono.ttf"
fi

chmod 0755 "$PROBE_DIR/bin/bootvine-android"

INSTALLER_API="${API:-$(getprop ro.build.version.sdk 2>/dev/null)}"
export BOOTVINE_INSTALLER_API="$INSTALLER_API"
[ -n "${KSU:-}" ] && export KSU
[ -n "${KSU_VER:-}" ] && export KSU_VER
[ -n "${KSU_VER_CODE:-}" ] && export KSU_VER_CODE
[ -n "${KSU_KERNEL_VER_CODE:-}" ] && export KSU_KERNEL_VER_CODE
[ -n "${APATCH:-}" ] && export APATCH
[ -n "${APATCH_VER:-}" ] && export APATCH_VER
[ -n "${APATCH_VER_CODE:-}" ] && export APATCH_VER_CODE
[ -n "${MAGISK_VER:-}" ] && export MAGISK_VER
[ -n "${MAGISK_VER_CODE:-}" ] && export MAGISK_VER_CODE

ui_print "$(msg '- 正在扫描内核与机型特性...' '- 正在掃描核心與機型特性...' '- Scanning kernel & device probes...')"
PROBE_EXIT=0
PROBE_REPORT="$("$PROBE_DIR/bin/bootvine-android" --mode probe --lang "$UI_LANG" --module-dir "$PROBE_DIR" 2>&1)" || PROBE_EXIT=$?

if [ -n "$PROBE_REPORT" ]; then
  printf '%s\n' "$PROBE_REPORT" | while IFS= read -r line; do
    ui_print "$line"
  done
fi

if [ "$PROBE_EXIT" -ne 0 ]; then
  rm -rf "$PROBE_DIR"
  if [ "$PROBE_EXIT" -ne 2 ]; then
    abort "$(msg "! 探针执行失败 (exit $PROBE_EXIT)" "! 探針執行失敗 (exit $PROBE_EXIT)" "! Probe execution failed (exit $PROBE_EXIT)")"
  fi
  abort "$(msg '! 不满足硬性运行依赖，已中止' '! 不滿足硬性執行依賴，已中止' '! Hard requirements not met; aborted')"
fi

rm -rf "$PROBE_DIR"

INSTALLED_MOD_DIR="${NVBASE:-/data/adb}/modules/${MODID:-bootvine}"
IS_UPGRADE=0
if [ -d "$INSTALLED_MOD_DIR" ] && [ ! -f "$INSTALLED_MOD_DIR/remove" ]; then
  IS_UPGRADE=1
fi

has_hardware_volume_keys() {
  [ -x /system/bin/getevent ] || return 1
  /system/bin/getevent -lp 2>/dev/null | grep -Eq 'KEY_VOLUMEUP|0073'
}

wait_for_volume_decision() {
  local stream="$TMPDIR/bootvine_vol.stream"
  rm -f "$stream"
  : > "$stream"

  /system/bin/getevent -ql </dev/null >"$stream" 2>/dev/null &
  local ge_pid=$!

  local use_quarter_sec=0
  if sleep 0.25 2>/dev/null; then
    use_quarter_sec=1
  fi

  local max_ticks=30
  if [ "$use_quarter_sec" -eq 1 ]; then
    max_ticks=120
  fi

  local tick=0
  local decision="TIMEOUT"
  while [ "$tick" -lt "$max_ticks" ]; do
    if grep -Eq 'KEY_VOLUMEUP[[:space:]]+DOWN|0001 0073 00000001' "$stream" 2>/dev/null; then
      decision="UP"
      break
    fi
    if grep -Eq 'KEY_VOLUMEDOWN[[:space:]]+DOWN|0001 0072 00000001' "$stream" 2>/dev/null; then
      decision="DOWN"
      break
    fi
    if [ "$use_quarter_sec" -eq 1 ]; then
      sleep 0.25
    else
      sleep 1
    fi
    tick=$((tick + 1))
  done

  kill -9 "$ge_pid" 2>/dev/null
  wait "$ge_pid" 2>/dev/null
  rm -f "$stream"
  echo "$decision"
}

ui_print " "
if [ "$IS_UPGRADE" -eq 1 ]; then
  ui_print "$(msg '- 检测到已安装旧版，覆盖升级自动继续...' '- 偵測到已安裝舊版，覆蓋升級自動繼續...' '- Existing installation detected, upgrading automatically...')"
elif ! has_hardware_volume_keys; then
  ui_print "$(msg '- 未检测到实体音量键，已自动确认安装...' '- 未偵測到實體音量鍵，已自動確認安裝...' '- No physical Volume keys detected, proceeding automatically...')"
else
  ui_print "------------------------------"
  ui_print "$(msg '请用音量键确认是否安装模块:' '請用音量鍵確認是否安裝模組:' 'Confirm installation with Volume keys:')"
  ui_print "$(msg ' [音量+] 同意并继续安装' ' [音量+] 同意並繼續安裝' ' [Vol +] Confirm & Install')"
  ui_print "$(msg ' [音量-] 放弃并退出安装' ' [音量-] 放棄並退出安裝' ' [Vol -] Cancel & Exit')"
  ui_print "$(msg ' (30秒超时未按键自动退出)' ' (30秒逾時未按鍵自動退出)' ' (Auto-exits after 30s timeout)')"
  ui_print "------------------------------"

  USER_CHOICE="$(wait_for_volume_decision)"
  case "$USER_CHOICE" in
    UP)
      ui_print "$(msg '- [音量+] 确认安装，正在释放文件...' '- [音量+] 確認安裝，正在釋放檔案...' '- [Vol +] Confirmed, extracting files...')"
      ;;
    DOWN)
      abort "$(msg '! [音量-] 已取消并退出安装' '! [音量-] 已取消並退出安裝' '! [Vol -] Installation cancelled by user')"
      ;;
    *)
      abort "$(msg '! 30秒超时未操作，已自动退出' '! 30秒逾時未操作，已自動退出' '! Timed out after 30s; installation aborted')"
      ;;
  esac
fi

OLD_CFG_BACKUP="$TMPDIR/old_bootvine_config.toml"
if [ -f "$INSTALLED_MOD_DIR/config.toml" ]; then
  cp -f "$INSTALLED_MOD_DIR/config.toml" "$OLD_CFG_BACKUP"
fi

unzip -o "$ZIPFILE" -x 'META-INF/*' -d "$MODPATH" >&2 || abort "$(msg '! 解压失败' '! 解壓失敗' '! Failed to extract module files')"

if [ -f "$MODPATH/bin/$ARCH/bootvine-android" ]; then
  mv -f "$MODPATH/bin/$ARCH/bootvine-android" "$MODPATH/bin/bootvine-android"
fi
rm -rf "$MODPATH/bin/arm64" "$MODPATH/bin/arm" "$MODPATH/bin/x64" "$MODPATH/bin/x86" "$MODPATH/bin/target_arch"

if [ -f "$OLD_CFG_BACKUP" ]; then
  ui_print "$(msg '- 已自动保留现有 config.toml 配置' '- 已自動保留現有 config.toml 設定' '- Preserved existing config.toml')"
  cp -f "$OLD_CFG_BACKUP" "$MODPATH/config.toml"
  rm -f "$OLD_CFG_BACKUP"
fi

touch "$MODPATH/skip_mount"
set_perm_recursive "$MODPATH" 0 0 0755 0644
set_perm_recursive "$MODPATH/bin" 0 0 0755 0755
if [ -d "$MODPATH/webroot" ]; then
  set_perm_recursive "$MODPATH/webroot" 0 0 0755 0644
fi
set_perm "$MODPATH/post-fs-data.sh" 0 0 0755
set_perm "$MODPATH/action.sh" 0 0 0755

REPORT_TMP="$MODPATH/compat-report.json.tmp"
if "$MODPATH/bin/bootvine-android" --mode probe-json --module-dir "$MODPATH" > "$REPORT_TMP" &&
   [ -s "$REPORT_TMP" ] && mv -f "$REPORT_TMP" "$MODPATH/compat-report.json"; then
  set_perm "$MODPATH/compat-report.json" 0 0 0644
else
  rm -f "$REPORT_TMP"
  ui_print "$(msg '! 未能保存兼容性报告' '! 未能儲存相容性報告' '! Could not save compatibility report')"
fi

ui_print "$(msg '- 安装完成！免挂载模式 (skip_mount)' '- 安裝完成！免掛載模式 (skip_mount)' '- Installed! Mode: Mountless (skip_mount)')"
ui_print "$(msg '- 可在管理器打开 WebUI 调整参数或点击运行预览' '- 可在管理器開啟 WebUI 調整參數或點擊執行預覽' '- Open WebUI to configure or tap Action to preview')"
