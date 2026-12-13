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

EXPECTED_ARCH="$(unzip -p "$ZIPFILE" "bin/target_arch" 2>/dev/null | tr -d ' \t\r\n')"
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
unzip -p "$ZIPFILE" "module.prop" > "$PROBE_DIR/module.prop" 2>/dev/null

if [ ! -s "$PROBE_DIR/bin/bootvine-android" ]; then
  abort "$(msg '! 安装包损坏: 缺少主程序' '! 安裝包損壞: 缺少主程式' '! Corrupted zip: missing binary')"
fi

if unzip -l "$ZIPFILE" "fonts/bootvine-mono.ttf" 2>/dev/null | grep -Fq "fonts/bootvine-mono.ttf"; then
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
HAD_PENDING_UPDATE=0
CAN_HOT_UPDATE_WEBUI=0
if [ -d "$INSTALLED_MOD_DIR" ] && [ ! -f "$INSTALLED_MOD_DIR/remove" ]; then
  IS_UPGRADE=1
  if [ -e "$INSTALLED_MOD_DIR/update" ]; then
    HAD_PENDING_UPDATE=1
  elif [ "${BOOTMODE:-false}" = "true" ] &&
       [ -n "${MODPATH:-}" ] &&
       [ "$MODPATH" != "$INSTALLED_MOD_DIR" ] &&
       [ ! -e "$INSTALLED_MOD_DIR/disable" ]; then
    CAN_HOT_UPDATE_WEBUI=1
  fi
fi

if [ "$IS_UPGRADE" -eq 1 ]; then
  # Stale WebUI live-preview scratch files from older releases must never block a hot upgrade.
  rm -f "$INSTALLED_MOD_DIR/.preview-config.toml" "$INSTALLED_MOD_DIR/.preview-config.toml.tmp" 2>/dev/null
fi

has_hardware_volume_keys() {
  [ -x /system/bin/getevent ] || return 1
  /system/bin/getevent -lp 2>/dev/null | {
    in_key=0
    while IFS= read -r line; do
      case "$line" in
        *"KEY (0001):"*)
          in_key=1
          ;;
        *"("????"):"*|*"input props:"*|*"add device "*|*"name:"*)
          in_key=0
          ;;
      esac
      if [ "$in_key" -eq 1 ]; then
        printf '%s\n' "$line"
      fi
    done
  } | grep -Eq '(^|[[:space:]:])(KEY_VOLUMEUP|0073)([[:space:]*,]|$)'
}

wait_for_volume_decision() {
  local stream="$TMPDIR/bootvine_vol.stream"
  rm -f "$stream"
  : > "$stream"

  /system/bin/getevent -ql </dev/null >"$stream" 2>/dev/null &
  local ge_pid=$!

  trap 'kill -9 "$ge_pid" 2>/dev/null; wait "$ge_pid" 2>/dev/null; rm -f "$stream"' EXIT
  trap 'trap - EXIT; kill -9 "$ge_pid" 2>/dev/null; wait "$ge_pid" 2>/dev/null; rm -f "$stream"; exit 130' INT
  trap 'trap - EXIT; kill -9 "$ge_pid" 2>/dev/null; wait "$ge_pid" 2>/dev/null; rm -f "$stream"; exit 143' TERM
  trap 'trap - EXIT; kill -9 "$ge_pid" 2>/dev/null; wait "$ge_pid" 2>/dev/null; rm -f "$stream"; exit 129' HUP

  local use_quarter_sec=0
  if sleep 0.25 2>/dev/null; then
    use_quarter_sec=1
  fi

  local start_ts=""
  start_ts="$(date +%s 2>/dev/null)"
  local has_wallclock=0
  local deadline=0
  case "$start_ts" in
    ''|*[!0-9]*)
      has_wallclock=0
      ;;
    *)
      has_wallclock=1
      deadline=$((start_ts + 30))
      ;;
  esac

  local max_ticks=30
  if [ "$use_quarter_sec" -eq 1 ]; then
    max_ticks=120
  fi

  local tick=0
  local decision="TIMEOUT"
  while true; do
    if grep -Eq '(EV_KEY|0001)[[:space:]]+(KEY_VOLUMEUP|0073)[[:space:]]+(DOWN|00000001)' "$stream" 2>/dev/null; then
      decision="UP"
      break
    fi
    if grep -Eq '(EV_KEY|0001)[[:space:]]+(KEY_VOLUMEDOWN|0072)[[:space:]]+(DOWN|00000001)' "$stream" 2>/dev/null; then
      decision="DOWN"
      break
    fi
    if [ "$has_wallclock" -eq 1 ]; then
      local now_ts=""
      now_ts="$(date +%s 2>/dev/null)"
      case "$now_ts" in
        ''|*[!0-9]*) ;;
        *) [ "$now_ts" -ge "$deadline" ] && break ;;
      esac
    else
      [ "$tick" -ge "$max_ticks" ] && break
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
  trap - EXIT INT TERM HUP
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
rm -f "$OLD_CFG_BACKUP"
if [ "$IS_UPGRADE" -eq 1 ] && [ -s "$INSTALLED_MOD_DIR/config.toml" ]; then
  if ! cp -f "$INSTALLED_MOD_DIR/config.toml" "$OLD_CFG_BACKUP"; then
    rm -f "$OLD_CFG_BACKUP"
  fi
fi

unzip -o "$ZIPFILE" -x 'META-INF/*' -d "$MODPATH" >&2 || abort "$(msg '! 解压失败' '! 解壓失敗' '! Failed to extract module files')"

if [ -f "$MODPATH/bin/$ARCH/bootvine-android" ]; then
  mv -f "$MODPATH/bin/$ARCH/bootvine-android" "$MODPATH/bin/bootvine-android" || abort "$(msg '! 移动主程序失败' '! 移動主程式失敗' '! Failed to stage native binary')"
fi
if [ ! -s "$MODPATH/bin/bootvine-android" ]; then
  abort "$(msg '! 安装包缺少当前架构主程序' '! 安裝包缺少目前架構主程式' '! Missing native binary after extraction')"
fi
rm -rf "$MODPATH/bin/arm64" "$MODPATH/bin/arm" "$MODPATH/bin/x64" "$MODPATH/bin/x86" "$MODPATH/bin/target_arch"

if [ -s "$OLD_CFG_BACKUP" ]; then
  if cp -f "$OLD_CFG_BACKUP" "$MODPATH/config.toml"; then
    ui_print "$(msg '- 已自动保留现有 config.toml 配置' '- 已自動保留現有 config.toml 設定' '- Preserved existing config.toml')"
  else
    ui_print "$(msg '! 保留现有 config.toml 失败，已使用默认配置' '! 保留現有 config.toml 失敗，已使用預設設定' '! Failed to restore existing config.toml; using default')"
  fi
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
  BUILD_PROV_STATUS="$(sed -n 's/.*"build_status":[[:space:]]*"\([a-z_]*\)".*/\1/p' "$MODPATH/compat-report.json" 2>/dev/null | awk 'NR==1{print}')"
  case "$BUILD_PROV_STATUS" in
    release)
      ui_print "$(msg '- 构建签名校验: 官方正式版 (RSA-2048 已验证)' '- 建置簽章校驗: 官方正式版 (RSA-2048 已驗證)' '- Build signature: Official Stable Release (RSA-2048 verified)')"
      ;;
    prerelease)
      ui_print "$(msg '- 构建签名校验: 官方预发布测试版 (Pre-release · 非正式稳定版)' '- 建置簽章校驗: 官方預發布測試版 (Pre-release · 非正式穩定版)' '- Build signature: Official Pre-release (non-stable channel)')"
      ;;
    ci)
      ui_print "$(msg '- 构建签名校验: 官方 CI 自动构建测试版 (非正式稳定版)' '- 建置簽章校驗: 官方 CI 自動建置測試版 (非正式穩定版)' '- Build signature: Official CI Snapshot (non-stable build)')"
      ;;
    ci_unsigned)
      ui_print "$(msg '- 构建签名校验: CI 测试构建 (非官方构建签名 · 非正式稳定版)' '- 建置簽章校驗: CI 測試建置 (非官方建置簽章 · 非正式穩定版)' '- Build signature: CI Snapshot (unofficial build signature)')"
      ;;
    *)
      ui_print "$(msg '- 构建签名校验: 本地自编译构建 (非官方构建签名)' '- 建置簽章校驗: 本機自編譯建置 (非官方建置簽章)' '- Build signature: Local self-compiled (unofficial build signature)')"
      ;;
  esac
else
  rm -f "$REPORT_TMP"
  ui_print "$(msg '! 未能保存兼容性报告' '! 未能儲存相容性報告' '! Could not save compatibility report')"
fi

file_sha256() {
  local target="$1"
  if [ ! -f "$target" ] || [ -L "$target" ]; then
    return 1
  fi
  local digest=""
  if command -v sha256sum >/dev/null 2>&1; then
    digest="$(sha256sum "$target" 2>/dev/null | awk 'NR==1{print $1}')"
  elif [ -x /system/bin/sha256sum ]; then
    digest="$(/system/bin/sha256sum "$target" 2>/dev/null | awk 'NR==1{print $1}')"
  elif command -v openssl >/dev/null 2>&1; then
    digest="$(openssl dgst -sha256 "$target" 2>/dev/null | awk 'NR==1{print $NF}')"
  fi
  [ "${#digest}" -eq 64 ] || return 1
  case "$digest" in
    *[!0-9a-fA-F]*) return 1 ;;
  esac
  printf '%s\n' "$digest" | tr 'A-F' 'a-f'
}

read_prop_flag() {
  local prop_file="$1"
  local prop_key="$2"
  [ -f "$prop_file" ] || return 0
  awk -F= -v k="$prop_key" '
    $0 !~ /^[[:space:]]*#/ {
      key = $1
      gsub(/^[[:space:]]+|[[:space:]]+$/, "", key)
      if (key == k) {
        sub(/^[^=]*=/, "", $0)
        sub(/\r$/, "", $0)
        gsub(/^[[:space:]]+|[[:space:]]+$/, "", $0)
        print tolower($0)
        exit
      }
    }
  ' "$prop_file" 2>/dev/null
}

is_non_backend_relpath() {
  case "$1" in
    webroot/*) return 0 ;;
    module.prop|config.toml|compat-report.json|compat-report.json.tmp) return 0 ;;
    .preview-config.toml|.preview-config.toml.tmp) return 0 ;;
    customize.sh|META-INF/*|.ksu_hot_install) return 0 ;;
    *) return 1 ;;
  esac
}

BACKEND_DIFF_REASON=""

compare_backend_relpath() {
  local rel="$1"
  local old_f="$INSTALLED_MOD_DIR/$rel"
  local new_f="$MODPATH/$rel"
  if [ ! -f "$old_f" ] || [ -L "$old_f" ] || [ ! -f "$new_f" ] || [ -L "$new_f" ]; then
    BACKEND_DIFF_REASON="$rel"
    return 1
  fi
  local old_sha=""
  local new_sha=""
  old_sha="$(file_sha256 "$old_f")" || {
    BACKEND_DIFF_REASON="$rel"
    return 1
  }
  new_sha="$(file_sha256 "$new_f")" || {
    BACKEND_DIFF_REASON="$rel"
    return 1
  }
  if [ "$old_sha" != "$new_sha" ]; then
    BACKEND_DIFF_REASON="$rel"
    return 1
  fi
  return 0
}

scan_backend_tree() {
  local scan_root="${1%/}"
  local list_file="$TMPDIR/bootvine_backend_scan.$$"
  rm -f "$list_file"
  if ! find "$scan_root" ! -type d > "$list_file" 2>/dev/null; then
    rm -f "$list_file"
    BACKEND_DIFF_REASON="tree-scan"
    return 1
  fi
  local full_path=""
  local rel=""
  while IFS= read -r full_path; do
    [ -n "$full_path" ] || continue
    rel="${full_path#"$scan_root"/}"
    if [ "$rel" = "$full_path" ]; then
      rm -f "$list_file"
      BACKEND_DIFF_REASON="path-parse"
      return 1
    fi
    if is_non_backend_relpath "$rel"; then
      continue
    fi
    if ! compare_backend_relpath "$rel"; then
      rm -f "$list_file"
      return 1
    fi
  done < "$list_file"
  rm -f "$list_file"
  return 0
}

verify_all_backend_files_unchanged() {
  BACKEND_DIFF_REASON=""
  [ -d "$MODPATH/webroot" ] || {
    BACKEND_DIFF_REASON="webroot"
    return 1
  }
  if [ -n "${REPLACE:-}" ] || [ -n "${REMOVE:-}" ]; then
    BACKEND_DIFF_REASON="partition-overlay"
    return 1
  fi

  local old_meta=""
  local new_meta=""
  old_meta="$(read_prop_flag "$INSTALLED_MOD_DIR/module.prop" "metamodule")"
  new_meta="$(read_prop_flag "$MODPATH/module.prop" "metamodule")"
  if [ "$old_meta" != "$new_meta" ]; then
    BACKEND_DIFF_REASON="module.prop(metamodule)"
    return 1
  fi

  local boot_dir=""
  for boot_dir in system vendor product system_ext odm zygisk riru preinit; do
    if [ -e "$MODPATH/$boot_dir" ] || [ -L "$MODPATH/$boot_dir" ] ||
       [ -e "$INSTALLED_MOD_DIR/$boot_dir" ] || [ -L "$INSTALLED_MOD_DIR/$boot_dir" ]; then
      BACKEND_DIFF_REASON="$boot_dir/"
      return 1
    fi
  done

  if [ ! -s "$MODPATH/bin/bootvine-android" ] || [ ! -s "$INSTALLED_MOD_DIR/bin/bootvine-android" ]; then
    BACKEND_DIFF_REASON="bin/bootvine-android"
    return 1
  fi
  if [ ! -s "$MODPATH/bin/bootvine-surface.jar" ] || [ ! -s "$INSTALLED_MOD_DIR/bin/bootvine-surface.jar" ]; then
    BACKEND_DIFF_REASON="bin/bootvine-surface.jar"
    return 1
  fi

  local req_rel=""
  for req_rel in \
    "bin/bootvine-android" \
    "bin/bootvine-surface.jar" \
    "post-fs-data.sh" \
    "action.sh" \
    "fonts/bootvine-mono.ttf" \
    "skip_mount"; do
    compare_backend_relpath "$req_rel" || return 1
  done

  scan_backend_tree "$MODPATH" || return 1
  scan_backend_tree "$INSTALLED_MOD_DIR" || return 1
  return 0
}

has_webroot_diff() {
  [ -d "$INSTALLED_MOD_DIR/webroot" ] || return 0
  local list_file="$TMPDIR/bootvine_web_scan.$$"
  local full_path=""
  local rel=""
  local old_sha=""
  local new_sha=""

  rm -f "$list_file"
  if ! find "${MODPATH%/}/webroot" ! -type d > "$list_file" 2>/dev/null; then
    rm -f "$list_file"
    return 0
  fi
  while IFS= read -r full_path; do
    [ -n "$full_path" ] || continue
    rel="${full_path#"${MODPATH%/}"/}"
    if [ ! -f "$INSTALLED_MOD_DIR/$rel" ] || [ -L "$INSTALLED_MOD_DIR/$rel" ] || [ -L "$MODPATH/$rel" ]; then
      rm -f "$list_file"
      return 0
    fi
    old_sha="$(file_sha256 "$INSTALLED_MOD_DIR/$rel")" || { rm -f "$list_file"; return 0; }
    new_sha="$(file_sha256 "$MODPATH/$rel")" || { rm -f "$list_file"; return 0; }
    if [ "$old_sha" != "$new_sha" ]; then
      rm -f "$list_file"
      return 0
    fi
  done < "$list_file"
  rm -f "$list_file"

  if ! find "${INSTALLED_MOD_DIR%/}/webroot" ! -type d > "$list_file" 2>/dev/null; then
    rm -f "$list_file"
    return 0
  fi
  while IFS= read -r full_path; do
    [ -n "$full_path" ] || continue
    rel="${full_path#"${INSTALLED_MOD_DIR%/}"/}"
    if [ ! -f "$MODPATH/$rel" ] || [ -L "$MODPATH/$rel" ]; then
      rm -f "$list_file"
      return 0
    fi
  done < "$list_file"
  rm -f "$list_file"
  return 1
}

sync_live_webui_inplace() {
  local new_web="$INSTALLED_MOD_DIR/.webroot.new.$$"
  local old_web="$INSTALLED_MOD_DIR/.webroot.old.$$"
  local prop_tmp="$INSTALLED_MOD_DIR/.module.prop.$$"
  local rep_tmp="$INSTALLED_MOD_DIR/.compat-report.json.$$"
  local cfg_tmp="$INSTALLED_MOD_DIR/.config.toml.$$"

  rm -rf "$new_web" "$old_web" "$prop_tmp" "$rep_tmp" "$cfg_tmp" 2>/dev/null
  if ! cp -af "$MODPATH/webroot" "$new_web" 2>/dev/null; then
    rm -rf "$new_web" 2>/dev/null
    return 1
  fi
  set_perm_recursive "$new_web" 0 0 0755 0644

  if ! cp -af "$MODPATH/module.prop" "$prop_tmp" 2>/dev/null; then
    rm -rf "$new_web" "$prop_tmp" 2>/dev/null
    return 1
  fi
  set_perm "$prop_tmp" 0 0 0644

  if [ -f "$MODPATH/compat-report.json" ]; then
    if cp -af "$MODPATH/compat-report.json" "$rep_tmp" 2>/dev/null; then
      set_perm "$rep_tmp" 0 0 0644
    else
      rm -f "$rep_tmp" 2>/dev/null
    fi
  fi

  if [ -d "$INSTALLED_MOD_DIR/webroot" ]; then
    if ! mv -f "$INSTALLED_MOD_DIR/webroot" "$old_web" 2>/dev/null; then
      rm -rf "$new_web" "$prop_tmp" "$rep_tmp" 2>/dev/null
      return 1
    fi
  fi
  if ! mv -f "$new_web" "$INSTALLED_MOD_DIR/webroot" 2>/dev/null; then
    if [ -d "$old_web" ]; then
      mv -f "$old_web" "$INSTALLED_MOD_DIR/webroot" 2>/dev/null
    fi
    rm -rf "$new_web" "$prop_tmp" "$rep_tmp" 2>/dev/null
    return 1
  fi

  # module.prop must stay in lockstep with webroot/js/build-info.js (RSA manifest); roll back on failure.
  if ! mv -f "$prop_tmp" "$INSTALLED_MOD_DIR/module.prop" 2>/dev/null; then
    rm -rf "$INSTALLED_MOD_DIR/webroot" 2>/dev/null
    if [ -d "$old_web" ]; then
      mv -f "$old_web" "$INSTALLED_MOD_DIR/webroot" 2>/dev/null
    fi
    rm -rf "$new_web" "$prop_tmp" "$rep_tmp" 2>/dev/null
    return 1
  fi
  rm -rf "$old_web" 2>/dev/null

  if [ -f "$rep_tmp" ]; then
    mv -f "$rep_tmp" "$INSTALLED_MOD_DIR/compat-report.json" 2>/dev/null || rm -f "$rep_tmp" 2>/dev/null
  fi
  if [ ! -s "$INSTALLED_MOD_DIR/config.toml" ] && [ -s "$MODPATH/config.toml" ]; then
    if cp -af "$MODPATH/config.toml" "$cfg_tmp" 2>/dev/null; then
      set_perm "$cfg_tmp" 0 0 0644
      mv -f "$cfg_tmp" "$INSTALLED_MOD_DIR/config.toml" 2>/dev/null || rm -f "$cfg_tmp" 2>/dev/null
    fi
  fi
  return 0
}

NO_REBOOT_APPLIED=0
if [ "$CAN_HOT_UPDATE_WEBUI" -eq 1 ]; then
  if verify_all_backend_files_unchanged; then
    WEBUI_DIFF_FOUND=0
    if has_webroot_diff; then
      WEBUI_DIFF_FOUND=1
    fi
    if [ "${KSU_HAS_HOT_INSTALL:-}" = "true" ]; then
      export MODULE_HOT_INSTALL_REQUEST=true
      unset MODULE_HOT_RUN_SCRIPT
      NO_REBOOT_APPLIED=1
    elif sync_live_webui_inplace; then
      NO_REBOOT_APPLIED=1
      if [ "${KSU:-}" != "true" ] && [ ! -f "${NVBASE:-/data/adb}/metamodule/metainstall.sh" ]; then
        if [ "$WEBUI_DIFF_FOUND" -eq 1 ]; then
          ui_print "$(msg '- 后端服务文件 SHA-256 校验一致（仅 WebUI 更新），已热更新生效' '- 後端服務檔案 SHA-256 校驗一致（僅 WebUI 更新），已熱更新生效' '- Backend SHA-256 unchanged (WebUI-only update); hot-applied live')"
        else
          ui_print "$(msg '- 后端服务与 WebUI 文件 SHA-256 均未变更，已直接同步生效' '- 後端服務與 WebUI 檔案 SHA-256 均未變更，已直接同步生效' '- Backend & WebUI SHA-256 unchanged; synced live')"
        fi
        ui_print "$(msg '- 安装完成！本次更新无需重启设备，可直接打开 WebUI 使用' '- 安裝完成！本次更新無需重啟設備，可直接開啟 WebUI 使用' '- Installed! No device reboot required; open WebUI right away')"
        rm -f "$INSTALLED_MOD_DIR/update" 2>/dev/null
        rm -rf "$MODPATH" 2>/dev/null
        rmdir "${MODPATH%/*}" 2>/dev/null || true
        cd / 2>/dev/null || true
        case "${TMPDIR:-}" in
          ''|/|/tmp|/tmp/|/dev|/dev/|/data|/data/|/data/adb|/data/adb/|/data/local|/data/local/|/data/local/tmp|/data/local/tmp/) ;;
          *) rm -rf "$TMPDIR" 2>/dev/null ;;
        esac
        ui_print "- Done"
        exit 0
      fi
    fi

    if [ "$NO_REBOOT_APPLIED" -eq 1 ]; then
      if [ "$WEBUI_DIFF_FOUND" -eq 1 ]; then
        ui_print "$(msg '- 后端服务文件 SHA-256 校验一致（仅 WebUI 更新），已启用免重启热更新' '- 後端服務檔案 SHA-256 校驗一致（僅 WebUI 更新），已啟用免重啟熱更新' '- Backend SHA-256 unchanged (WebUI-only update); hot install enabled')"
      else
        ui_print "$(msg '- 后端服务与 WebUI 文件 SHA-256 均未变更，已启用免重启热更新' '- 後端服務與 WebUI 檔案 SHA-256 均未變更，已啟用免重啟熱更新' '- Backend & WebUI SHA-256 unchanged; hot install enabled')"
      fi
    fi
  elif [ -n "$BACKEND_DIFF_REASON" ]; then
    ui_print "$(msg "- 检测到后端服务文件变更 ($BACKEND_DIFF_REASON)，按常规流程更新（需重启生效）" "- 偵測到後端服務檔案變更 ($BACKEND_DIFF_REASON)，按常規流程更新（需重啟生效）" "- Backend file changed ($BACKEND_DIFF_REASON); standard update (reboot required)")"
  fi
elif [ "$IS_UPGRADE" -eq 1 ] && [ "$HAD_PENDING_UPDATE" -eq 1 ]; then
  ui_print "$(msg '- 检测到存在待重启生效的前序更新，本次更新仍需重启设备' '- 偵測到存在待重啟生效的前序更新，本次更新仍需重啟設備' '- Previous pending update detected; device reboot still required')"
fi

if [ "$NO_REBOOT_APPLIED" -eq 1 ]; then
  ui_print "$(msg '- 安装完成！本次更新无需重启设备，可直接打开 WebUI 使用' '- 安裝完成！本次更新無需重啟設備，可直接開啟 WebUI 使用' '- Installed! No device reboot required; open WebUI right away')"
  if [ "${KSU:-}" = "true" ] && [ "${KSU_HAS_HOT_INSTALL:-}" != "true" ]; then
    ui_print "$(msg '- 提示：管理器可能仍显示“待重启”，仅用于同步模块元数据，不影响当前使用' '- 提示：管理器可能仍顯示「待重啟」，僅用於同步模組中繼資料，不影響目前使用' '- Note: your manager may still show a pending reboot; it only syncs module metadata and does not affect current use')"
  fi
else
  ui_print "$(msg '- 安装完成！免挂载模式 (skip_mount)' '- 安裝完成！免掛載模式 (skip_mount)' '- Installed! Mode: Mountless (skip_mount)')"
  ui_print "$(msg '- 可在管理器打开 WebUI 调整参数或点击运行预览' '- 可在管理器開啟 WebUI 調整參數或點擊執行預覽' '- Open WebUI to configure or tap Action to preview')"
fi
