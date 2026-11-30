#!/system/bin/sh
MODDIR=${0%/*}
[ -f "$MODDIR/disable" ] && exit 0
[ -f "$MODDIR/remove" ] && exit 0
[ "$(getprop sys.boot_completed)" = "1" ] && exit 0

chmod 0755 "$MODDIR/bin/bootvine-android" 2>/dev/null
nohup "$MODDIR/bin/bootvine-android" --mode live --module-dir "$MODDIR" </dev/null >>/dev/bootvine.log 2>&1 &
exit 0
