import { execRootWithTimeout, shQuote } from "../core/bridge";
import { isNativeBridgeSignal } from "../state/appStore";
import { setSimWallpaperUrl } from "../state/simulatorStore";

export const MAX_WALLPAPER_BYTES = 4 * 1024 * 1024;

let wallpaperProbePromise: Promise<boolean> | null = null;

export function sniffImageMime(bytes: Uint8Array | null | undefined): string {
  if (!bytes || bytes.length < 12) return "";
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return "image/png";
  }
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return "image/webp";
  }
  if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) {
    return "image/gif";
  }
  if (bytes[0] === 0x42 && bytes[1] === 0x4d) {
    return "image/bmp";
  }
  if (bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70) {
    const brand = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]);
    if (brand === "avif" || brand === "avis") return "image/avif";
    if (brand === "heic" || brand === "heix" || brand === "mif1") return "image/heic";
  }
  return "";
}

export function extractDumpsysSection(dumpText: string, sectionHeader: string): string {
  if (!dumpText) return "";
  const idx = dumpText.indexOf(sectionHeader);
  if (idx < 0) return "";
  const after = dumpText.slice(idx + sectionHeader.length);
  const nextMatch = after.match(/\r?\n[A-Z][A-Za-z0-9 _-]+:/);
  return nextMatch ? after.slice(0, nextMatch.index) : after;
}

export function extractUserBlock(sectionText: string, uid: string): { found: boolean; text: string } {
  if (!sectionText) return { found: false, text: "" };
  const re = new RegExp(`(^|\\r?\\n)\\s*User\\s+${uid}\\s*:`);
  const match = sectionText.match(re);
  if (!match) {
    const hasAnyUser = /(^|\r?\n)\s*User\s+\d+\s*:/.test(sectionText);
    return hasAnyUser
      ? { found: false, text: "" }
      : { found: Boolean(sectionText.trim()), text: sectionText };
  }
  const start = (match.index || 0) + match[0].length;
  const rest = sectionText.slice(start);
  const nextUser = rest.match(/\r?\n\s*User\s+\d+\s*:/);
  return {
    found: true,
    text: nextUser ? rest.slice(0, nextUser.index) : rest,
  };
}

export function extractWallpaperComponent(blockText: string): string {
  if (!blockText) return "";
  const match = blockText.match(/mWallpaperComponent\s*=\s*([^\r\n]+)/);
  if (!match) return "";
  const val = match[1].trim();
  return val === "null" ? "" : val;
}

export function isLiveWallpaperComponent(comp: string): boolean {
  return Boolean(comp) && !/ImageWallpaper/i.test(comp);
}

export function selectLockscreenWallpaperPath(rawStdout: string): string {
  const text = String(rawStdout || "");
  const splitIdx = text.indexOf("===DUMPSYS===");
  const headText = splitIdx >= 0 ? text.slice(0, splitIdx) : text;
  const dumpText = splitIdx >= 0 ? text.slice(splitIdx + "===DUMPSYS===".length) : "";

  let uid = "0";
  const files = new Map<string, number>();
  const lockImageExtras: string[] = [];
  for (const rawLine of headText.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith("UID=")) {
      const parsedUid = line.slice(4).replace(/[^0-9]/g, "");
      if (parsedUid) uid = parsedUid;
    } else if (line.startsWith("FILE|")) {
      const parts = line.split("|");
      if (parts.length >= 3) {
        const p = parts[1];
        const sz = Number(parts[2]) || 0;
        if (p && sz > 32 && sz <= MAX_WALLPAPER_BYTES) {
          files.set(p, sz);
          if (p.includes("/wallpaper_lock_images/")) {
            lockImageExtras.push(p);
          }
        }
      }
    }
  }

  const lockSection = extractDumpsysSection(dumpText, "Lock wallpaper state:");
  const sysSection = extractDumpsysSection(dumpText, "System wallpaper state:");
  const lockUser = extractUserBlock(lockSection, uid);
  const sysUser = extractUserBlock(sysSection, uid);
  const lockComp = extractWallpaperComponent(lockUser.text);
  const sysComp = extractWallpaperComponent(sysUser.text);

  if (lockUser.found && isLiveWallpaperComponent(lockComp)) {
    return "";
  }

  const dedicatedCandidates = [
    `/data/system/users/${uid}/wallpaper_lock`,
    ...lockImageExtras,
    "/data/system/theme/lock_wallpaper",
    `/data/system/users/${uid}/wallpaper_lock_orig`,
  ];
  for (const candidate of dedicatedCandidates) {
    if (files.has(candidate)) {
      return candidate;
    }
  }

  if (lockUser.found) {
    return "";
  }
  if (isLiveWallpaperComponent(sysComp)) {
    return "";
  }

  const sharedCandidates = [
    `/data/system/users/${uid}/wallpaper`,
    `/data/system/users/${uid}/wallpaper_orig`,
  ];
  for (const candidate of sharedCandidates) {
    if (files.has(candidate)) {
      return candidate;
    }
  }
  return "";
}

export function decodeBase64ToBytes(rawB64: string): Uint8Array<ArrayBuffer> | null {
  const clean = String(rawB64 || "").replace(/\s+/g, "");
  if (!clean) return null;
  try {
    const bin = atob(clean);
    const buf = new ArrayBuffer(bin.length);
    const bytes = new Uint8Array(buf);
    for (let i = 0; i < bin.length; i += 1) {
      bytes[i] = bin.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

function validateImageUrl(url: string): Promise<boolean> {
  return new Promise((resolve) => {
    if (typeof Image !== "function") {
      resolve(false);
      return;
    }
    const img = new Image();
    let settled = false;
    const done = (ok: boolean) => {
      if (settled) return;
      settled = true;
      resolve(ok);
    };
    img.onload = () => {
      if (typeof img.decode === "function") {
        img
          .decode()
          .then(() => done(img.naturalWidth > 0 && img.naturalHeight > 0))
          .catch(() => done(img.naturalWidth > 0 && img.naturalHeight > 0));
      } else {
        done(img.naturalWidth > 0 && img.naturalHeight > 0);
      }
    };
    img.onerror = () => done(false);
    img.src = url;
  });
}

export function clearLockscreenWallpaper(): void {
  setSimWallpaperUrl("");
}

export function probeLockscreenWallpaper(): Promise<boolean> {
  if (!isNativeBridgeSignal.peek()) {
    clearLockscreenWallpaper();
    return Promise.resolve(false);
  }
  if (wallpaperProbePromise) {
    return wallpaperProbePromise;
  }

  wallpaperProbePromise = (async () => {
    try {
      const probeCmd =
        `uid=$(/system/bin/am get-current-user 2>/dev/null | tr -cd '0-9'); ` +
        `[ -n "$uid" ] || uid=0; ` +
        `echo "UID=$uid"; ` +
        `for p in ` +
        `"/data/system/users/$uid/wallpaper_lock" ` +
        `"/data/system/users/$uid/wallpaper_lock_orig" ` +
        `"/data/system/theme/lock_wallpaper" ` +
        `"/data/system/users/$uid/wallpaper" ` +
        `"/data/system/users/$uid/wallpaper_orig"; do ` +
        `if [ -f "$p" ]; then sz=$(wc -c < "$p" 2>/dev/null | tr -cd '0-9'); echo "FILE|$p|\${sz:-0}"; fi; ` +
        `done; ` +
        `if [ -d "/data/system/users/$uid/wallpaper_lock_images" ]; then ` +
        `for p in "/data/system/users/$uid/wallpaper_lock_images"/*; do ` +
        `if [ -f "$p" ]; then sz=$(wc -c < "$p" 2>/dev/null | tr -cd '0-9'); echo "FILE|$p|\${sz:-0}"; break; fi; ` +
        `done; ` +
        `fi; ` +
        `echo "===DUMPSYS==="; ` +
        `/system/bin/dumpsys wallpaper 2>/dev/null || true`;

      const metaRes = await execRootWithTimeout(probeCmd, 2800);
      if (metaRes.errno !== 0) {
        clearLockscreenWallpaper();
        return false;
      }
      const chosenPath = selectLockscreenWallpaperPath(metaRes.stdout);
      if (!chosenPath) {
        clearLockscreenWallpaper();
        return false;
      }

      const readCmd = `/system/bin/base64 < ${shQuote(chosenPath)} | tr -d '\\r\\n '`;
      const imgRes = await execRootWithTimeout(readCmd, 6000);
      if (imgRes.errno !== 0 || !imgRes.stdout) {
        clearLockscreenWallpaper();
        return false;
      }

      const bytes = decodeBase64ToBytes(imgRes.stdout);
      const mime = sniffImageMime(bytes);
      if (!bytes || !mime || typeof Blob !== "function" || typeof URL === "undefined") {
        clearLockscreenWallpaper();
        return false;
      }

      const blob = new Blob([bytes], { type: mime });
      const nextUrl = URL.createObjectURL(blob);
      const valid = await validateImageUrl(nextUrl);
      if (!valid) {
        try {
          URL.revokeObjectURL(nextUrl);
        } catch {
          // Ignore revoke failure
        }
        clearLockscreenWallpaper();
        return false;
      }

      setSimWallpaperUrl(nextUrl);
      return true;
    } catch {
      clearLockscreenWallpaper();
      return false;
    } finally {
      wallpaperProbePromise = null;
    }
  })();

  return wallpaperProbePromise;
}
