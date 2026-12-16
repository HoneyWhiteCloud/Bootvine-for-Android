import { execRootWithTimeout } from "../core/bridge";
import { MODULE_DIR } from "../core/constants";
import { isNativeBridgeSignal } from "../state/appStore";
import {
  DEFAULT_SIM_FONT_STACK,
  simActiveFontStackSignal,
  simNerdFontLoadedSignal,
} from "../state/simulatorStore";
import { decodeBase64ToBytes } from "./wallpaper-probe";

let nerdFontLoadPromise: Promise<boolean> | null = null;

export function loadBundledNerdFont(): Promise<boolean> {
  if (
    !isNativeBridgeSignal.peek() ||
    typeof FontFace !== "function" ||
    typeof document === "undefined" ||
    !document.fonts
  ) {
    return Promise.resolve(false);
  }
  if (simNerdFontLoadedSignal.peek()) {
    return Promise.resolve(true);
  }
  if (nerdFontLoadPromise) {
    return nerdFontLoadPromise;
  }

  nerdFontLoadPromise = (async () => {
    try {
      const cmd =
        `p="${MODULE_DIR}/fonts/bootvine-mono.ttf"; ` +
        `if [ -f "$p" ]; then sz=$(wc -c < "$p" 2>/dev/null | tr -cd '0-9'); ` +
        `if [ -n "$sz" ] && [ "$sz" -ge 1024 ] && [ "$sz" -le 8388608 ]; then ` +
        `/system/bin/base64 < "$p" | tr -d '\\r\\n '; fi; fi`;
      const res = await execRootWithTimeout(cmd, 8000);
      if (!res || res.errno !== 0 || !res.stdout) {
        return false;
      }
      const bytes = decodeBase64ToBytes(res.stdout);
      if (!bytes || bytes.byteLength < 1024) {
        return false;
      }
      const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
      const face = new FontFace("BootvineMono", buffer);
      const loaded = await face.load();
      document.fonts.add(loaded);
      simActiveFontStackSignal.value = `"BootvineMono", ${DEFAULT_SIM_FONT_STACK}`;
      simNerdFontLoadedSignal.value = true;
      return true;
    } catch {
      return false;
    }
  })();

  return nerdFontLoadPromise;
}
