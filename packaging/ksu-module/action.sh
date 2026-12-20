#!/system/bin/sh
MODDIR="${0%/*}"
[ "$MODDIR" = "$0" ] && MODDIR="."
PREVIEW_CONFIG=""
while [ "$#" -gt 0 ]; do
  case "$1" in
    --config)
      if [ "$#" -ge 2 ] && [ -n "$2" ]; then
        PREVIEW_CONFIG="$2"
        shift 2
      else
        shift
      fi
      ;;
    --config=*)
      PREVIEW_CONFIG="${1#--config=}"
      shift
      ;;
    *)
      shift
      ;;
  esac
done
echo "=========================================="
echo " Bootvine for Android - Live Boot Preview"
echo "=========================================="

PIDFILE="/dev/bootvine.pid"
LOCKDIR="/dev/.bootvine.lock"
LOCK_HELD=0
PIDFILE_OWNED=0
CHILD_PID=""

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

cleanup() {
  if [ "$PIDFILE_OWNED" -eq 1 ]; then
    rm -f "$PIDFILE"
    PIDFILE_OWNED=0
  fi
  # WebUI dirty-preview scratch config lives in RAM only; delete just that exact shape of path.
  case "$PREVIEW_CONFIG" in
    /dev/bootvine-preview-*.toml)
      case "$PREVIEW_CONFIG" in
        */../*|*/./*|*' '*) ;;
        *) rm -f "$PREVIEW_CONFIG" 2>/dev/null ;;
      esac
      ;;
  esac
  release_lock
}

stop_child() {
  if [ -n "$CHILD_PID" ]; then
    kill -TERM "$CHILD_PID" 2>/dev/null
    wait "$CHILD_PID" 2>/dev/null
    CHILD_PID=""
  fi
}

trap 'cleanup' EXIT
trap 'stop_child; cleanup; exit 130' INT
trap 'stop_child; cleanup; exit 143' TERM
trap 'stop_child; cleanup; exit 129' HUP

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
        echo "! Bootvine is already starting (lock pid $owner_pid); skipping duplicate preview."
        exit 0
      fi
      ;;
  esac
  if [ -f "$PIDFILE" ]; then
    old_pid="$(tr -d ' \t\r\n' < "$PIDFILE" 2>/dev/null)"
    if is_bootvine_pid "$old_pid"; then
      echo "! Bootvine is already running (pid $old_pid); skipping duplicate preview."
      exit 0
    fi
  fi
  if [ -d "$LOCKDIR" ]; then
    mv "$LOCKDIR" "${LOCKDIR}.stale.$$" 2>/dev/null && rm -rf "${LOCKDIR}.stale.$$" 2>/dev/null
  fi
  if ! mkdir "$LOCKDIR" 2>/dev/null; then
    echo "! Bootvine is already starting; skipping duplicate preview."
    exit 0
  fi
  LOCK_HELD=1
  printf '%s\n' "$$" > "$LOCKDIR/owner" 2>/dev/null
fi

if [ -f "$PIDFILE" ]; then
  old_pid="$(tr -d ' \t\r\n' < "$PIDFILE" 2>/dev/null)"
  if is_bootvine_pid "$old_pid"; then
    release_lock
    echo "! Bootvine is already running (pid $old_pid); skipping duplicate preview."
    exit 0
  fi
fi

printf '%s\n' "$$" > "$PIDFILE"
PIDFILE_OWNED=1
release_lock

if [ ! -f "$MODDIR/bin/bootvine-android" ]; then
  echo "! Missing $MODDIR/bin/bootvine-android"
  exit 1
fi
echo "- Replaying recorded boot tree & timeline on SurfaceHost..."
echo "- Tip: Open module WebUI to customize theme, font scale & speed."
[ -x "$MODDIR/bin/bootvine-android" ] || chmod 0755 "$MODDIR/bin/bootvine-android" 2>/dev/null
if [ -n "$PREVIEW_CONFIG" ]; then
  "$MODDIR/bin/bootvine-android" --mode preview --module-dir "$MODDIR" --config "$PREVIEW_CONFIG" &
else
  "$MODDIR/bin/bootvine-android" --mode preview --module-dir "$MODDIR" &
fi
CHILD_PID=$!
wait "$CHILD_PID"
status=$?
CHILD_PID=""
if [ "$status" -eq 0 ]; then
  echo "- Preview finished cleanly."
else
  echo "! Preview exited with status $status"
fi
exit "$status"
