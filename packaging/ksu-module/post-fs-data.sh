#!/system/bin/sh
MODDIR="${0%/*}"
[ "$MODDIR" = "$0" ] && MODDIR="."
[ -f "$MODDIR/disable" ] && exit 0
[ -f "$MODDIR/remove" ] && exit 0
[ "$(getprop sys.boot_completed)" = "1" ] && exit 0

[ -n "${KSU:-}" ] && export KSU
[ -n "${KSU_KERNEL_VER_CODE:-}" ] && export KSU_KERNEL_VER_CODE
[ -n "${APATCH:-}" ] && export APATCH

PIDFILE="/dev/bootvine.pid"
LOCKDIR="/dev/.bootvine.lock"
LOCK_HELD=0

is_bootvine_pid() {
  case "$1" in
    ''|*[!0-9]*) return 1 ;;
  esac
  kill -0 "$1" 2>/dev/null || return 1
  if [ -r "/proc/$1/cmdline" ]; then
    tr '\0' ' ' < "/proc/$1/cmdline" 2>/dev/null | grep -Eq 'bootvine-android|action\.sh'
  else
    return 1
  fi
}

release_lock() {
  if [ "$LOCK_HELD" -eq 1 ]; then
    lock_owner=""
    if [ -f "$LOCKDIR/owner" ]; then
      lock_owner="$(tr -d ' \t\r\n' < "$LOCKDIR/owner" 2>/dev/null)"
    fi
    if [ "$lock_owner" = "$$" ]; then
      rm -rf "$LOCKDIR" 2>/dev/null
    fi
    LOCK_HELD=0
  fi
}

trap 'release_lock' EXIT
trap 'release_lock; exit 130' INT
trap 'release_lock; exit 143' TERM
trap 'release_lock; exit 129' HUP

if mkdir "$LOCKDIR" 2>/dev/null; then
  LOCK_HELD=1
  printf '%s\n' "$$" > "$LOCKDIR/owner" 2>/dev/null
else
  owner_pid=""
  if [ -f "$LOCKDIR/owner" ]; then
    owner_pid="$(tr -d ' \t\r\n' < "$LOCKDIR/owner" 2>/dev/null)"
  else
    sleep 1
    if [ -f "$LOCKDIR/owner" ]; then
      owner_pid="$(tr -d ' \t\r\n' < "$LOCKDIR/owner" 2>/dev/null)"
    fi
  fi
  case "$owner_pid" in
    ''|*[!0-9]*) ;;
    *)
      if kill -0 "$owner_pid" 2>/dev/null; then
        exit 0
      fi
      ;;
  esac
  if [ -f "$PIDFILE" ]; then
    old_pid="$(tr -d ' \t\r\n' < "$PIDFILE" 2>/dev/null)"
    if is_bootvine_pid "$old_pid"; then
      exit 0
    fi
  fi
  if [ -d "$LOCKDIR" ]; then
    mv "$LOCKDIR" "${LOCKDIR}.stale.$$" 2>/dev/null && rm -rf "${LOCKDIR}.stale.$$" 2>/dev/null
  fi
  if ! mkdir "$LOCKDIR" 2>/dev/null; then
    exit 0
  fi
  LOCK_HELD=1
  printf '%s\n' "$$" > "$LOCKDIR/owner" 2>/dev/null
fi

if [ -f "$PIDFILE" ]; then
  old_pid="$(tr -d ' \t\r\n' < "$PIDFILE" 2>/dev/null)"
  if is_bootvine_pid "$old_pid"; then
    release_lock
    exit 0
  fi
fi

[ -x "$MODDIR/bin/bootvine-android" ] || chmod 0755 "$MODDIR/bin/bootvine-android" 2>/dev/null
if command -v setsid >/dev/null 2>&1; then
  setsid "$MODDIR/bin/bootvine-android" --mode live --module-dir "$MODDIR" </dev/null >>/dev/bootvine.log 2>&1 &
else
  (
    LOCK_HELD=0
    trap - EXIT INT TERM
    trap '' HUP
    exec "$MODDIR/bin/bootvine-android" --mode live --module-dir "$MODDIR" </dev/null >>/dev/bootvine.log 2>&1
  ) &
fi
printf '%s\n' "$!" > "$PIDFILE"
release_lock
exit 0
