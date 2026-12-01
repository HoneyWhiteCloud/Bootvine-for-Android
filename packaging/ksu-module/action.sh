#!/system/bin/sh
MODDIR=${0%/*}
echo "=========================================="
echo " Bootvine for Android - Live Boot Preview"
echo "=========================================="
echo "- Replaying recorded boot tree & timeline on SurfaceHost..."
echo "- Tip: Open module WebUI to customize theme, font scale & speed."
chmod 0755 "$MODDIR/bin/bootvine-android" 2>/dev/null
"$MODDIR/bin/bootvine-android" --mode preview --module-dir "$MODDIR"
status=$?
if [ "$status" -eq 0 ]; then
  echo "- Preview finished cleanly."
else
  echo "! Preview exited with status $status"
fi
exit "$status"
