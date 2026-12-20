import { execRootWithTimeout } from "../core/bridge";
import { MODULE_DIR } from "../core/constants";
import { isNativeBridgeSignal } from "../state/appStore";
import {
  DEFAULT_SIM_FONT_STACK,
  simActiveFontStackSignal,
  simNerdFontLoadedSignal,
} from "../state/simulatorStore";
import { decodeBase64ToBytes } from "./wallpaper-probe";

const FONT_MIN_BYTES = 1024;
const FONT_MAX_BYTES = 8 * 1024 * 1024;
const FONT_DD_BLOCK_SIZE = 65536;
const FONT_DD_BLOCKS_PER_CHUNK = 8; // 512 KiB raw (~683 KiB Base64) per ksu.exec call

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
      const sizeCmd =
        `p="${MODULE_DIR}/fonts/bootvine-mono.ttf"; ` +
        `if [ -f "$p" ]; then wc -c < "$p" 2>/dev/null | tr -cd '0-9'; fi`;
      const sizeRes = await execRootWithTimeout(sizeCmd, 3000);
      if (!sizeRes || sizeRes.errno !== 0) {
        return false;
      }
      const totalBytes = Number.parseInt((sizeRes.stdout || "").trim(), 10);
      if (!Number.isFinite(totalBytes) || totalBytes < FONT_MIN_BYTES || totalBytes > FONT_MAX_BYTES) {
        return false;
      }

      const assembled = new Uint8Array(totalBytes);
      let offset = 0;
      let skipBlocks = 0;
      while (offset < totalBytes) {
        const remainingBytes = totalBytes - offset;
        const countBlocks = Math.min(
          FONT_DD_BLOCKS_PER_CHUNK,
          Math.ceil(remainingBytes / FONT_DD_BLOCK_SIZE)
        );
        const chunkCmd =
          `p="${MODULE_DIR}/fonts/bootvine-mono.ttf"; ` +
          `dd if="$p" bs=${FONT_DD_BLOCK_SIZE} skip=${skipBlocks} count=${countBlocks} 2>/dev/null | ` +
          `/system/bin/base64 | tr -d '\\r\\n '`;
        const chunkRes = await execRootWithTimeout(chunkCmd, 5000);
        if (!chunkRes || chunkRes.errno !== 0 || !chunkRes.stdout) {
          return false;
        }
        const chunkBytes = decodeBase64ToBytes(chunkRes.stdout);
        if (
          !chunkBytes ||
          chunkBytes.byteLength === 0 ||
          offset + chunkBytes.byteLength > totalBytes
        ) {
          return false;
        }
        assembled.set(chunkBytes, offset);
        offset += chunkBytes.byteLength;
        skipBlocks += countBlocks;
      }
      if (offset !== totalBytes) {
        return false;
      }

      const face = new FontFace("BootvineMono", assembled.buffer);
      const loaded = await face.load();
      document.fonts.add(loaded);
      simActiveFontStackSignal.value = `"BootvineMono", ${DEFAULT_SIM_FONT_STACK}`;
      simNerdFontLoadedSignal.value = true;
      return true;
    } catch {
      return false;
    } finally {
      if (!simNerdFontLoadedSignal.peek()) {
        nerdFontLoadPromise = null;
      }
    }
  })();

  return nerdFontLoadPromise;
}
