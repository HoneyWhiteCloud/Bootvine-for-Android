SKIPUNZIP=0

if [ "$ARCH" != "arm64" ]; then
  abort "! Unsupported architecture: $ARCH (arm64 required)"
fi

ui_print "- Installing Bootvine for Android (arm64)"
ui_print "- Mode: Mountless (skip_mount, no sepolicy mutation)"
touch "$MODPATH/skip_mount"
set_perm_recursive "$MODPATH" 0 0 0755 0644
set_perm_recursive "$MODPATH/bin" 0 0 0755 0755
set_perm "$MODPATH/post-fs-data.sh" 0 0 0755
set_perm "$MODPATH/action.sh" 0 0 0755
ui_print "- Ready! Tap 'Action' in Manager to preview without rebooting."
