#!/system/bin/sh
MODDIR=${0%/*}
[ -f "$MODDIR/disable" ] && exit 0
[ -f "$MODDIR/remove" ] && exit 0
[ "$(getprop sys.boot_completed)" = "1" ] && exit 0

[ -n "${KSU:-}" ] && export KSU
[ -n "${KSU_KERNEL_VER_CODE:-}" ] && export KSU_KERNEL_VER_CODE
[ -n "${APATCH:-}" ] && export APATCH

chmod 0755 "$MODDIR/bin/bootvine-android" 2>/dev/null
if command -v nohup >/dev/null 2>&1; then
  nohup "$MODDIR/bin/bootvine-android" --mode live --module-dir "$MODDIR" </dev/null >>/dev/bootvine.log 2>&1 &
else
  (
    trap '' HUP
    "$MODDIR/bin/bootvine-android" --mode live --module-dir "$MODDIR" </dev/null >>/dev/bootvine.log 2>&1 &
  )
fi
exit 0
