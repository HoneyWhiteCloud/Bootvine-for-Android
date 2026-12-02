package bootvine;

import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.PixelFormat;
import android.graphics.PorterDuff;
import android.graphics.Rect;
import android.graphics.Typeface;
import android.graphics.fonts.Font;
import android.graphics.fonts.FontFamily;
import android.os.IBinder;
import android.os.Looper;
import android.view.Surface;
import android.view.SurfaceControl;

import java.io.BufferedInputStream;
import java.io.BufferedReader;
import java.io.DataInputStream;
import java.io.EOFException;
import java.io.File;
import java.io.FileInputStream;
import java.io.InputStreamReader;
import java.lang.reflect.Constructor;
import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.concurrent.atomic.AtomicBoolean;

public final class SurfaceHost {
    private static final byte[] MAGIC = new byte[]{'B', 'V', 'F', '1'};
    private static final int BOOTVINE_LAYER = 0x400003e8;
    private static final int DEFAULT_TARGET_COLUMNS = 68;
    private static final int FALLBACK_WIDTH = 1080;
    private static final int FALLBACK_HEIGHT = 2376;
    private static final int DISPLAY_POLL_STRIDE = 2;
    private static final int DEFAULT_FADE_OUT_MS = 420;

    private static boolean displayReflectionInitialized = false;
    private static boolean dynInfoErrorLogged = false;
    private static Long cachedPrimaryDisplayId = null;
    private static IBinder cachedPrimaryDisplayToken = null;
    private static Method getPhysicalDisplayIdsMethod = null;
    private static Method getPhysicalDisplayTokenMethod = null;
    private static Method getInternalDisplayTokenMethod = null;
    private static Method getDynamicDisplayInfoByIdMethod = null;
    private static Method getDynamicDisplayInfoByTokenMethod = null;

    private SurfaceHost() {
    }

    private static final class HostOptions {
        String fontPath = null;
        int targetColumns = DEFAULT_TARGET_COLUMNS;
        int padTop = 0;
        int padBottom = 0;
        int padX = 0;
        int lineHeightPercent = 104;
        int bgOpacityPercent = 100;
        int fadeOutMs = DEFAULT_FADE_OUT_MS;

        static HostOptions parse(String[] args) {
            HostOptions opts = new HostOptions();
            for (int i = 0; i < args.length; i++) {
                String key = args[i];
                if (i + 1 >= args.length) {
                    break;
                }
                String val = args[i + 1];
                if ("--font".equals(key)) {
                    opts.fontPath = val;
                    i++;
                } else if ("--columns".equals(key)) {
                    opts.targetColumns = clamp(parseIntOrDefault(val, DEFAULT_TARGET_COLUMNS), 44, 128);
                    i++;
                } else if ("--pad-top".equals(key)) {
                    opts.padTop = clamp(parseIntOrDefault(val, 0), 0, 400);
                    i++;
                } else if ("--pad-bottom".equals(key)) {
                    opts.padBottom = clamp(parseIntOrDefault(val, 0), 0, 400);
                    i++;
                } else if ("--pad-x".equals(key)) {
                    opts.padX = clamp(parseIntOrDefault(val, 0), 0, 240);
                    i++;
                } else if ("--line-height".equals(key)) {
                    opts.lineHeightPercent = clamp(parseIntOrDefault(val, 104), 92, 150);
                    i++;
                } else if ("--bg-opacity".equals(key)) {
                    opts.bgOpacityPercent = clamp(parseIntOrDefault(val, 100), 35, 100);
                    i++;
                } else if ("--fade-ms".equals(key)) {
                    opts.fadeOutMs = clamp(parseIntOrDefault(val, DEFAULT_FADE_OUT_MS), 0, 2500);
                    i++;
                }
            }
            return opts;
        }

        private static int parseIntOrDefault(String text, int fallback) {
            try {
                return Integer.parseInt(text.trim());
            } catch (NumberFormatException ignored) {
                return fallback;
            }
        }

        private static int clamp(int val, int min, int max) {
            return Math.max(min, Math.min(max, val));
        }
    }

    private static final class DisplayMetricsInfo {
        final int width;
        final int height;

        DisplayMetricsInfo(int width, int height) {
            this.width = width;
            this.height = height;
        }
    }

    private static final class OverlayResources {
        final SurfaceControl surfaceControl;
        final Object blastBufferQueue;
        final Surface surface;
        private final AtomicBoolean destroyed = new AtomicBoolean(false);

        OverlayResources(SurfaceControl surfaceControl, Object blastBufferQueue, Surface surface) {
            this.surfaceControl = surfaceControl;
            this.blastBufferQueue = blastBufferQueue;
            this.surface = surface;
        }

        void fadeOut(int durationMs, float startAlpha) {
            if (durationMs <= 0 || destroyed.get() || surfaceControl == null) {
                return;
            }
            int stepMs = 12;
            int steps = Math.max(6, durationMs / stepMs);
            try {
                for (int i = 1; i <= steps; i++) {
                    float progress = (float) i / (float) steps;
                    float alpha = startAlpha * 0.5f * (1.0f + (float) Math.cos(Math.PI * progress));
                    SurfaceControl.Transaction tx = new SurfaceControl.Transaction();
                    if (i == 1) {
                        try {
                            invokeMethod(
                                    tx,
                                    "setOpaque",
                                    new Class<?>[]{SurfaceControl.class, boolean.class},
                                    new Object[]{surfaceControl, false});
                        } catch (Throwable ignored) {
                        }
                    }
                    tx.setAlpha(surfaceControl, alpha);
                    invokeMethod(tx, "apply", new Class<?>[]{boolean.class}, new Object[]{false});
                    tx.close();
                    Thread.sleep(stepMs);
                }
            } catch (Throwable t) {
                System.err.println("[SurfaceHost] fadeOut interrupted: " + t);
            }
        }

        void destroy() {
            if (!destroyed.compareAndSet(false, true)) {
                return;
            }
            try {
                if (surfaceControl != null) {
                    SurfaceControl.Transaction tx = new SurfaceControl.Transaction();
                    try {
                        invokeMethod(tx, "hide", new Class<?>[]{SurfaceControl.class}, new Object[]{surfaceControl});
                    } catch (Throwable ignored) {
                    }
                    try {
                        invokeMethod(tx, "remove", new Class<?>[]{SurfaceControl.class}, new Object[]{surfaceControl});
                    } catch (Throwable removeErr) {
                        tx.reparent(surfaceControl, null);
                    }
                    invokeMethod(tx, "apply", new Class<?>[]{boolean.class}, new Object[]{true});
                    tx.close();
                }
            } catch (Throwable ignored) {
            }
            try {
                if (surface != null) {
                    surface.release();
                }
            } catch (Throwable ignored) {
            }
            try {
                if (blastBufferQueue != null) {
                    invokeMethod(blastBufferQueue, "destroy", new Class<?>[]{}, new Object[]{});
                }
            } catch (Throwable ignored) {
            }
            try {
                if (surfaceControl != null) {
                    surfaceControl.release();
                }
            } catch (Throwable ignored) {
            }
        }
    }

    private static Method findMethod(Class<?> cls, String name, Class<?>... paramTypes)
            throws NoSuchMethodException {
        try {
            Method m = cls.getMethod(name, paramTypes);
            m.setAccessible(true);
            return m;
        } catch (NoSuchMethodException firstErr) {
            for (Class<?> cur = cls; cur != null; cur = cur.getSuperclass()) {
                try {
                    Method m = cur.getDeclaredMethod(name, paramTypes);
                    m.setAccessible(true);
                    return m;
                } catch (NoSuchMethodException ignored) {
                }
            }
            throw firstErr;
        }
    }

    private static Object invokeMethod(Object target, String name, Class<?>[] paramTypes, Object[] args)
            throws Exception {
        Method m = findMethod(target.getClass(), name, paramTypes);
        return m.invoke(target, args);
    }

    private static Field findField(Class<?> cls, String name) throws NoSuchFieldException {
        try {
            Field f = cls.getField(name);
            f.setAccessible(true);
            return f;
        } catch (NoSuchFieldException firstErr) {
            for (Class<?> cur = cls; cur != null; cur = cur.getSuperclass()) {
                try {
                    Field f = cur.getDeclaredField(name);
                    f.setAccessible(true);
                    return f;
                } catch (NoSuchFieldException ignored) {
                }
            }
            throw firstErr;
        }
    }

    private static int readIntProperty(Object obj, String fieldName, String getterName) throws Exception {
        try {
            return findField(obj.getClass(), fieldName).getInt(obj);
        } catch (NoSuchFieldException fieldErr) {
            Method getter = findMethod(obj.getClass(), getterName);
            return ((Number) getter.invoke(obj)).intValue();
        }
    }

    private static void initSystemFontMap() {
        try {
            Method loadMap = Typeface.class.getDeclaredMethod("loadPreinstalledSystemFontMap");
            loadMap.setAccessible(true);
            loadMap.invoke(null);
            System.err.println("[SurfaceHost] loadPreinstalledSystemFontMap ok");
        } catch (Throwable t) {
            System.err.println("[SurfaceHost] loadPreinstalledSystemFontMap warn: " + t);
        }
    }

    private static Long queryPrimaryDisplayIdFromSurfaceFlinger() {
        Process proc = null;
        try {
            proc = new ProcessBuilder("/system/bin/dumpsys", "SurfaceFlinger", "--display-id")
                    .redirectErrorStream(true)
                    .start();
            Long firstId = null;
            Long hwcZeroId = null;
            try (BufferedReader reader = new BufferedReader(
                    new InputStreamReader(proc.getInputStream(), StandardCharsets.UTF_8))) {
                String line;
                while ((line = reader.readLine()) != null) {
                    String trimmed = line.trim();
                    if (!trimmed.startsWith("Display ")) {
                        continue;
                    }
                    String rest = trimmed.substring("Display ".length()).trim();
                    int space = rest.indexOf(' ');
                    String idToken = (space > 0) ? rest.substring(0, space) : rest;
                    try {
                        long parsed = Long.parseUnsignedLong(idToken);
                        if (firstId == null) {
                            firstId = parsed;
                        }
                        if (trimmed.contains("(HWC display 0)")) {
                            hwcZeroId = parsed;
                            break;
                        }
                    } catch (NumberFormatException ignored) {
                    }
                }
            }
            proc.waitFor();
            return (hwcZeroId != null) ? hwcZeroId : firstId;
        } catch (Throwable ignored) {
            return null;
        } finally {
            if (proc != null) {
                proc.destroy();
            }
        }
    }

    private static void exemptHiddenApiPolicy() {
        try {
            Class<?> vmRuntimeClass = Class.forName("dalvik.system.VMRuntime");
            Method getRuntime = vmRuntimeClass.getDeclaredMethod("getRuntime");
            getRuntime.setAccessible(true);
            Object runtime = getRuntime.invoke(null);
            Method setExemptions =
                    vmRuntimeClass.getDeclaredMethod("setHiddenApiExemptions", String[].class);
            setExemptions.setAccessible(true);
            setExemptions.invoke(runtime, new Object[]{new String[]{"L"}});
        } catch (Throwable ignored) {
        }
    }

    private static DisplayMetricsInfo extractSizeFromDynamicDisplayInfo(Object dynInfo)
            throws Exception {
        if (dynInfo == null) {
            return null;
        }
        int activeId = findField(dynInfo.getClass(), "activeDisplayModeId").getInt(dynInfo);
        Object[] modes = (Object[]) findField(dynInfo.getClass(), "supportedDisplayModes").get(dynInfo);
        if (modes == null || modes.length == 0) {
            return null;
        }
        Object chosen = modes[0];
        for (Object mode : modes) {
            int id = readIntProperty(mode, "id", "getId");
            if (id == activeId) {
                chosen = mode;
                break;
            }
        }
        int w = readIntProperty(chosen, "width", "getWidth");
        int h = readIntProperty(chosen, "height", "getHeight");
        return validSize(w, h);
    }

    private static void initDisplayControlReflection() {
        if (displayReflectionInitialized) {
            return;
        }
        displayReflectionInitialized = true;
        try {
            getDynamicDisplayInfoByIdMethod =
                    findMethod(SurfaceControl.class, "getDynamicDisplayInfo", long.class);
        } catch (Throwable ignored) {
        }
        try {
            getDynamicDisplayInfoByTokenMethod =
                    findMethod(SurfaceControl.class, "getDynamicDisplayInfo", IBinder.class);
        } catch (Throwable ignored) {
        }
        try {
            getPhysicalDisplayIdsMethod = findMethod(SurfaceControl.class, "getPhysicalDisplayIds");
        } catch (Throwable ignored) {
        }
        try {
            getPhysicalDisplayTokenMethod =
                    findMethod(SurfaceControl.class, "getPhysicalDisplayToken", long.class);
        } catch (Throwable ignored) {
        }
        try {
            getInternalDisplayTokenMethod =
                    findMethod(SurfaceControl.class, "getInternalDisplayToken");
        } catch (Throwable ignored) {
        }

        if (getPhysicalDisplayIdsMethod != null) {
            try {
                long[] ids = (long[]) getPhysicalDisplayIdsMethod.invoke(null);
                if (ids != null && ids.length > 0) {
                    cachedPrimaryDisplayId = ids[0];
                    if (getPhysicalDisplayTokenMethod != null) {
                        cachedPrimaryDisplayToken =
                                (IBinder) getPhysicalDisplayTokenMethod.invoke(null, ids[0]);
                    }
                }
            } catch (Throwable ignored) {
            }
        }
        if (cachedPrimaryDisplayToken == null && getInternalDisplayTokenMethod != null) {
            try {
                cachedPrimaryDisplayToken = (IBinder) getInternalDisplayTokenMethod.invoke(null);
            } catch (Throwable ignored) {
            }
        }

        if (cachedPrimaryDisplayToken != null && getDynamicDisplayInfoByTokenMethod != null) {
            System.err.println("[SurfaceHost] DynamicDisplayInfo(IBinder) ready");
            return;
        }
        if (cachedPrimaryDisplayToken != null && getDynamicDisplayInfoByIdMethod == null) {
            System.err.println("[SurfaceHost] Legacy SurfaceControl display token ready");
            return;
        }

        if (cachedPrimaryDisplayId == null) {
            cachedPrimaryDisplayId = queryPrimaryDisplayIdFromSurfaceFlinger();
        }
        if (getPhysicalDisplayIdsMethod == null || getPhysicalDisplayTokenMethod == null) {
            try {
                String sysLibDir = android.os.Process.is64Bit() ? "/system/lib64" : "/system/lib";
                File serverLib = new File(sysLibDir, "libandroid_servers.so");
                if (serverLib.exists()) {
                    System.load(serverLib.getAbsolutePath());
                }
                Class<?> displayControlClass = Class.forName("com.android.server.display.DisplayControl");
                getPhysicalDisplayIdsMethod = findMethod(displayControlClass, "getPhysicalDisplayIds");
                try {
                    getPhysicalDisplayTokenMethod =
                            findMethod(displayControlClass, "getPhysicalDisplayToken", long.class);
                } catch (Throwable ignored) {
                }
                long[] ids = (long[]) getPhysicalDisplayIdsMethod.invoke(null);
                if (ids != null && ids.length > 0) {
                    if (cachedPrimaryDisplayId == null) {
                        cachedPrimaryDisplayId = ids[0];
                    }
                    if (getPhysicalDisplayTokenMethod != null && cachedPrimaryDisplayToken == null) {
                        cachedPrimaryDisplayToken =
                                (IBinder) getPhysicalDisplayTokenMethod.invoke(null, ids[0]);
                    }
                }
                System.err.println("[SurfaceHost] DisplayControl reflection ready");
            } catch (Throwable t) {
                if (cachedPrimaryDisplayId == null) {
                    System.err.println("[SurfaceHost] DisplayControl fallback unavailable: " + t);
                }
            }
        }
        if (cachedPrimaryDisplayId != null && getDynamicDisplayInfoByIdMethod != null) {
            System.err.println("[SurfaceHost] DynamicDisplayInfo ready for displayId="
                    + Long.toUnsignedString(cachedPrimaryDisplayId));
        }
    }

    private static IBinder queryPrimaryDisplayToken() {
        if (cachedPrimaryDisplayToken != null) {
            return cachedPrimaryDisplayToken;
        }
        if (getPhysicalDisplayIdsMethod != null && getPhysicalDisplayTokenMethod != null) {
            try {
                long[] ids = (long[]) getPhysicalDisplayIdsMethod.invoke(null);
                if (ids != null && ids.length > 0) {
                    IBinder tok = (IBinder) getPhysicalDisplayTokenMethod.invoke(null, ids[0]);
                    if (tok != null) {
                        cachedPrimaryDisplayToken = tok;
                        return tok;
                    }
                }
            } catch (Throwable ignored) {
            }
        }
        if (getInternalDisplayTokenMethod != null) {
            try {
                IBinder tok = (IBinder) getInternalDisplayTokenMethod.invoke(null);
                if (tok != null) {
                    cachedPrimaryDisplayToken = tok;
                    return tok;
                }
            } catch (Throwable ignored) {
            }
        }
        return null;
    }

    private static DisplayMetricsInfo validSize(int w, int h) {
        if (w <= 0 || h <= 0) {
            return null;
        }
        return new DisplayMetricsInfo(w, h);
    }

    private static DisplayMetricsInfo parseSizePair(String text) {
        int sep = text.indexOf('x');
        if (sep <= 0) {
            sep = text.indexOf(',');
        }
        if (sep <= 0 || sep + 1 >= text.length()) {
            return null;
        }
        try {
            int w = Integer.parseInt(text.substring(0, sep).trim());
            int h = Integer.parseInt(text.substring(sep + 1).trim());
            return validSize(w, h);
        } catch (NumberFormatException ignored) {
            return null;
        }
    }

    private static DisplayMetricsInfo querySurfaceFlingerDumpActiveMode() {
        Process proc = null;
        try {
            proc = new ProcessBuilder("/system/bin/dumpsys", "SurfaceFlinger")
                    .redirectErrorStream(true)
                    .start();
            try (BufferedReader reader = new BufferedReader(
                    new InputStreamReader(proc.getInputStream(), StandardCharsets.UTF_8))) {
                String line;
                while ((line = reader.readLine()) != null) {
                    String trimmed = line.trim();
                    if (trimmed.contains("activeMode=") && trimmed.contains("width=") && trimmed.contains("height=")) {
                        int wIdx = trimmed.indexOf("width=");
                        int hIdx = trimmed.indexOf("height=");
                        if (wIdx >= 0 && hIdx > wIdx) {
                            String wSub = trimmed.substring(wIdx + 6).split("[,}\\s]")[0];
                            String hSub = trimmed.substring(hIdx + 7).split("[,}\\s]")[0];
                            DisplayMetricsInfo parsed = validSize(
                                    Integer.parseInt(wSub.trim()),
                                    Integer.parseInt(hSub.trim()));
                            if (parsed != null) {
                                return parsed;
                            }
                        }
                    }
                }
            }
            proc.waitFor();
        } catch (Throwable ignored) {
        } finally {
            if (proc != null) {
                proc.destroy();
            }
        }
        return null;
    }

    private static DisplayMetricsInfo queryKernelDrmOrFbResolution() {
        try {
            File drmDir = new File("/sys/class/drm");
            File[] entries = drmDir.listFiles();
            if (entries != null) {
                for (File entry : entries) {
                    String name = entry.getName();
                    if (!name.contains("DSI") && !name.contains("eDP") && !name.contains("DP")) {
                        continue;
                    }
                    File modesFile = new File(entry, "modes");
                    if (modesFile.isFile() && modesFile.canRead()) {
                        try (BufferedReader br = new BufferedReader(
                                new InputStreamReader(new java.io.FileInputStream(modesFile), StandardCharsets.UTF_8))) {
                            String firstMode = br.readLine();
                            if (firstMode != null) {
                                DisplayMetricsInfo parsed = parseSizePair(firstMode.trim());
                                if (parsed != null) {
                                    return parsed;
                                }
                            }
                        }
                    }
                }
            }
            File fbSize = new File("/sys/class/graphics/fb0/modes");
            if (!fbSize.isFile()) {
                fbSize = new File("/sys/class/graphics/fb0/virtual_size");
            }
            if (fbSize.isFile() && fbSize.canRead()) {
                try (BufferedReader br = new BufferedReader(
                        new InputStreamReader(new java.io.FileInputStream(fbSize), StandardCharsets.UTF_8))) {
                    String raw = br.readLine();
                    if (raw != null) {
                        String cleaned = raw.replace("U:", "").split("-")[0].trim();
                        DisplayMetricsInfo parsed = parseSizePair(cleaned);
                        if (parsed != null) {
                            return parsed;
                        }
                    }
                }
            }
        } catch (Throwable ignored) {
        }
        return null;
    }

    private static DisplayMetricsInfo queryLegacyDisplayTokenSize() {
        try {
            IBinder token = queryPrimaryDisplayToken();
            if (token == null) {
                return null;
            }
            if (getDynamicDisplayInfoByTokenMethod != null) {
                try {
                    Object dynInfo = getDynamicDisplayInfoByTokenMethod.invoke(null, token);
                    DisplayMetricsInfo resolved = extractSizeFromDynamicDisplayInfo(dynInfo);
                    if (resolved != null) {
                        return resolved;
                    }
                } catch (Throwable ignored) {
                }
            }
            try {
                Method getActive = findMethod(SurfaceControl.class, "getActiveDisplayMode", IBinder.class);
                Object mode = getActive.invoke(null, token);
                if (mode != null) {
                    int w = readIntProperty(mode, "width", "getWidth");
                    int h = readIntProperty(mode, "height", "getHeight");
                    DisplayMetricsInfo info = validSize(w, h);
                    if (info != null) {
                        return info;
                    }
                }
            } catch (Throwable ignored) {
            }
            try {
                Method getConfigs = findMethod(SurfaceControl.class, "getDisplayConfigs", IBinder.class);
                Object[] configs = (Object[]) getConfigs.invoke(null, token);
                if (configs != null && configs.length > 0) {
                    int activeIdx = 0;
                    try {
                        Method getActiveCfg = findMethod(SurfaceControl.class, "getActiveConfig", IBinder.class);
                        activeIdx = ((Number) getActiveCfg.invoke(null, token)).intValue();
                    } catch (Throwable ignored) {
                    }
                    if (activeIdx < 0 || activeIdx >= configs.length) {
                        activeIdx = 0;
                    }
                    Object chosenCfg = configs[activeIdx];
                    int w = readIntProperty(chosenCfg, "width", "getWidth");
                    int h = readIntProperty(chosenCfg, "height", "getHeight");
                    DisplayMetricsInfo info = validSize(w, h);
                    if (info != null) {
                        return info;
                    }
                }
            } catch (Throwable ignored) {
            }
        } catch (Throwable ignored) {
        }
        return null;
    }

    private static DisplayMetricsInfo queryWindowSizeViaCmd() {
        Process proc = null;
        try {
            proc = new ProcessBuilder("/system/bin/cmd", "window", "size")
                    .redirectErrorStream(true)
                    .start();
            DisplayMetricsInfo physical = null;
            DisplayMetricsInfo override = null;
            try (BufferedReader reader = new BufferedReader(
                    new InputStreamReader(proc.getInputStream(), StandardCharsets.UTF_8))) {
                String line;
                while ((line = reader.readLine()) != null) {
                    String trimmed = line.trim();
                    if (trimmed.startsWith("Override size:")) {
                        override = parseSizePair(trimmed.substring("Override size:".length()).trim());
                    } else if (trimmed.startsWith("Physical size:")) {
                        physical = parseSizePair(trimmed.substring("Physical size:".length()).trim());
                    }
                }
            }
            proc.waitFor();
            return (override != null) ? override : physical;
        } catch (Throwable ignored) {
            return null;
        } finally {
            if (proc != null) {
                proc.destroy();
            }
        }
    }

    private static DisplayMetricsInfo queryActiveDisplaySize(boolean allowSlowFallbacks) {
        if (getDynamicDisplayInfoByIdMethod != null) {
            Long targetId = cachedPrimaryDisplayId;
            if (targetId == null && getPhysicalDisplayIdsMethod != null) {
                try {
                    long[] ids = (long[]) getPhysicalDisplayIdsMethod.invoke(null);
                    if (ids != null && ids.length > 0) {
                        targetId = ids[0];
                        cachedPrimaryDisplayId = targetId;
                    }
                } catch (Throwable ignored) {
                }
            }
            if (targetId != null) {
                try {
                    Object dynInfo = getDynamicDisplayInfoByIdMethod.invoke(null, targetId.longValue());
                    DisplayMetricsInfo resolved = extractSizeFromDynamicDisplayInfo(dynInfo);
                    if (resolved != null) {
                        return resolved;
                    }
                } catch (Throwable dynErr) {
                    if (!dynInfoErrorLogged) {
                        dynInfoErrorLogged = true;
                        System.err.println("[SurfaceHost] DynamicDisplayInfo query error: " + dynErr);
                    }
                }
            }
        }
        DisplayMetricsInfo legacyBinder = queryLegacyDisplayTokenSize();
        if (legacyBinder != null) {
            return legacyBinder;
        }
        if (allowSlowFallbacks) {
            DisplayMetricsInfo sfMode = querySurfaceFlingerDumpActiveMode();
            if (sfMode != null) {
                return sfMode;
            }
            DisplayMetricsInfo drmMode = queryKernelDrmOrFbResolution();
            if (drmMode != null) {
                return drmMode;
            }
            return queryWindowSizeViaCmd();
        }
        return null;
    }

    private static int resolveEffectiveSdkInt() {
        int sdk = android.os.Build.VERSION.SDK_INT;
        String[] paths = new String[]{"/system/build.prop", "/system/etc/build.prop"};
        int fallbackBuildSdk = 0;
        for (String path : paths) {
            File f = new File(path);
            if (!f.isFile() || !f.canRead()) {
                continue;
            }
            try (BufferedReader reader = new BufferedReader(
                    new InputStreamReader(new FileInputStream(f), StandardCharsets.UTF_8))) {
                String line;
                while ((line = reader.readLine()) != null) {
                    String trimmed = line.trim();
                    if (trimmed.isEmpty() || trimmed.startsWith("#")) {
                        continue;
                    }
                    int eq = trimmed.indexOf('=');
                    if (eq <= 0) {
                        continue;
                    }
                    String key = trimmed.substring(0, eq).trim();
                    String val = trimmed.substring(eq + 1).trim();
                    if ("ro.system.build.version.sdk".equals(key)) {
                        int parsed = Integer.parseInt(val);
                        if (parsed > sdk) {
                            return parsed;
                        }
                    } else if ("ro.build.version.sdk".equals(key) && fallbackBuildSdk == 0) {
                        fallbackBuildSdk = Integer.parseInt(val);
                    }
                }
            } catch (Throwable ignored) {
            }
        }
        return Math.max(sdk, fallbackBuildSdk);
    }

    private static OverlayResources createTopOverlay(int width, int height, boolean isOpaque) throws Exception {
        SurfaceControl.Builder builder = new SurfaceControl.Builder()
                .setName("BootvineOverlay");
        try {
            invokeMethod(builder, "setHidden", new Class<?>[]{boolean.class}, new Object[]{false});
        } catch (Throwable ignored) {
        }

        boolean useBlast = false;
        Class<?> bbqClass = null;
        Constructor<?> bbqFiveArgCtor = null;
        Constructor<?> bbqTwoArgCtor = null;
        Method bbqUpdateMethod = null;
        Method bbqCreateSurfaceMethod = null;
        if (resolveEffectiveSdkInt() >= 31) {
            try {
                findMethod(builder.getClass(), "setBLASTLayer");
                bbqClass = Class.forName("android.graphics.BLASTBufferQueue");
                bbqCreateSurfaceMethod = findMethod(bbqClass, "createSurface");
                try {
                    bbqFiveArgCtor = bbqClass.getConstructor(
                            String.class, SurfaceControl.class, int.class, int.class, int.class);
                } catch (NoSuchMethodException missingCombinedConstructor) {
                    bbqTwoArgCtor = bbqClass.getConstructor(String.class, boolean.class);
                    bbqUpdateMethod = bbqClass.getMethod(
                            "update", SurfaceControl.class, int.class, int.class, int.class);
                }
                invokeMethod(builder, "setBLASTLayer", new Class<?>[]{}, new Object[]{});
                useBlast = true;
            } catch (Throwable legacyFallback) {
                System.err.println("[SurfaceHost] BLAST unavailable, using legacy Surface buffer: " + legacyFallback);
                useBlast = false;
            }
        }
        if (!useBlast) {
            try {
                invokeMethod(builder, "setBufferSize", new Class<?>[]{int.class, int.class}, new Object[]{width, height});
            } catch (NoSuchMethodException legacySizeMethod) {
                invokeMethod(builder, "setSize", new Class<?>[]{int.class, int.class}, new Object[]{width, height});
            }
            try {
                invokeMethod(builder, "setFormat", new Class<?>[]{int.class}, new Object[]{PixelFormat.RGBA_8888});
            } catch (Throwable ignored) {
            }
        }

        SurfaceControl sc = builder.build();

        IBinder displayToken = queryPrimaryDisplayToken();
        if (displayToken != null) {
            try {
                SurfaceControl.Transaction dtx = new SurfaceControl.Transaction();
                invokeMethod(
                        dtx,
                        "setDisplayLayerStack",
                        new Class<?>[]{IBinder.class, int.class},
                        new Object[]{displayToken, 0});
                invokeMethod(dtx, "apply", new Class<?>[]{boolean.class}, new Object[]{false});
                dtx.close();
            } catch (Throwable ignored) {
            }
        }

        Object bbq = null;
        Surface surface;
        if (useBlast) {
            if (bbqFiveArgCtor != null) {
                bbq = bbqFiveArgCtor.newInstance("BootvineBBQ", sc, width, height, PixelFormat.RGBA_8888);
            } else {
                bbq = bbqTwoArgCtor.newInstance("BootvineBBQ", true);
                bbqUpdateMethod.invoke(bbq, sc, width, height, PixelFormat.RGBA_8888);
                System.err.println("[SurfaceHost] initialized BLAST with constructor and update");
            }
            surface = (Surface) bbqCreateSurfaceMethod.invoke(bbq);
        } else {
            try {
                Constructor<Surface> legacyCtor = Surface.class.getConstructor(SurfaceControl.class);
                legacyCtor.setAccessible(true);
                surface = legacyCtor.newInstance(sc);
            } catch (NoSuchMethodException missingScCtor) {
                Constructor<Surface> emptyCtor = Surface.class.getDeclaredConstructor();
                emptyCtor.setAccessible(true);
                surface = emptyCtor.newInstance();
                invokeMethod(surface, "copyFrom", new Class<?>[]{SurfaceControl.class}, new Object[]{sc});
            }
        }

        if (surface == null || !surface.isValid()) {
            throw new IllegalStateException("Overlay Surface creation returned invalid Surface");
        }

        SurfaceControl.Transaction tx = new SurfaceControl.Transaction();
        invokeMethod(tx, "setLayerStack", new Class<?>[]{SurfaceControl.class, int.class}, new Object[]{sc, 0});
        invokeMethod(tx, "setLayer", new Class<?>[]{SurfaceControl.class, int.class}, new Object[]{sc, BOOTVINE_LAYER});
        invokeMethod(
                tx,
                "setPosition",
                new Class<?>[]{SurfaceControl.class, float.class, float.class},
                new Object[]{sc, 0f, 0f});
        try {
            invokeMethod(tx, "setOpaque", new Class<?>[]{SurfaceControl.class, boolean.class}, new Object[]{sc, isOpaque});
        } catch (Throwable ignored) {
        }
        invokeMethod(tx, "show", new Class<?>[]{SurfaceControl.class}, new Object[]{sc});
        invokeMethod(tx, "apply", new Class<?>[]{boolean.class}, new Object[]{true});
        tx.close();

        return new OverlayResources(sc, bbq, surface);
    }

    private static void applyDisplayScaleMatrix(
            SurfaceControl sc, int baseWidth, int baseHeight, int targetWidth, int targetHeight) {
        try {
            float sx = (float) targetWidth / (float) baseWidth;
            float sy = (float) targetHeight / (float) baseHeight;
            SurfaceControl.Transaction tx = new SurfaceControl.Transaction();
            invokeMethod(
                tx,
                "setMatrix",
                new Class<?>[]{SurfaceControl.class, float.class, float.class, float.class, float.class},
                new Object[]{sc, sx, 0f, 0f, sy});
            invokeMethod(
                tx,
                "setPosition",
                new Class<?>[]{SurfaceControl.class, float.class, float.class},
                new Object[]{sc, 0f, 0f});
            invokeMethod(tx, "apply", new Class<?>[]{boolean.class}, new Object[]{false});
            tx.close();
            System.err.println("[SurfaceHost] display resized -> " + targetWidth + "x" + targetHeight
                    + " (scale " + sx + "x" + sy + ")");
        } catch (Throwable t) {
            System.err.println("[SurfaceHost] setMatrix failed: " + t);
        }
    }

    private static Typeface buildTypefaceFromFile(File file) {
        if (file == null || !file.isFile() || !file.canRead()) {
            return null;
        }
        try {
            Font font = new Font.Builder(file).build();
            FontFamily family = new FontFamily.Builder(font).build();
            try {
                Typeface withFallback = new Typeface.CustomFallbackBuilder(family)
                        .setSystemFallback("monospace")
                        .build();
                if (withFallback != null) {
                    return withFallback;
                }
            } catch (Throwable ignored) {
            }
            Typeface direct = new Typeface.CustomFallbackBuilder(family).build();
            if (direct != null) {
                return direct;
            }
        } catch (Throwable t) {
            System.err.println("[SurfaceHost] Font.Builder failed for " + file + ": " + t);
        }
        try {
            return Typeface.createFromFile(file);
        } catch (Throwable ignored) {
            return null;
        }
    }

    private static Typeface loadMonospaceFont(String fontPath) {
        if (fontPath != null && !fontPath.isEmpty()) {
            Typeface custom = buildTypefaceFromFile(new File(fontPath));
            if (custom != null) {
                return custom;
            }
        }
        Typeface droidMono = buildTypefaceFromFile(new File("/system/fonts/DroidSansMono.ttf"));
        if (droidMono != null) {
            return droidMono;
        }
        if (Typeface.MONOSPACE != null) {
            return Typeface.MONOSPACE;
        }
        return Typeface.DEFAULT;
    }

    private static boolean isDoubleWidthSymbol(String symbol) {
        if (symbol == null || symbol.isEmpty()) {
            return false;
        }
        int cp = symbol.codePointAt(0);
        if (cp < 0x1100) {
            return false;
        }
        return (cp <= 0x115F)
                || cp == 0x2329
                || cp == 0x232A
                || (cp >= 0x2E80 && cp <= 0x303E)
                || (cp >= 0x3040 && cp <= 0x4DBF)
                || (cp >= 0x4E00 && cp <= 0xA4CF)
                || (cp >= 0xA960 && cp <= 0xA97C)
                || (cp >= 0xAC00 && cp <= 0xD7A3)
                || (cp >= 0xF900 && cp <= 0xFAFF)
                || (cp >= 0xFE10 && cp <= 0xFE19)
                || (cp >= 0xFE30 && cp <= 0xFE6F)
                || (cp >= 0xFF01 && cp <= 0xFF60)
                || (cp >= 0xFFE0 && cp <= 0xFFE6)
                || (cp >= 0x1F300 && cp <= 0x1FAFF)
                || (cp >= 0x20000 && cp <= 0x3FFFD);
    }

    public static void main(String[] args) {
        OverlayResources overlay = null;
        Bitmap offscreen = null;
        boolean failed = false;
        try {
            HostOptions opts = HostOptions.parse(args);
            System.err.println("[SurfaceHost] starting, font=" + opts.fontPath
                    + " cols=" + opts.targetColumns
                    + " bgOpacity=" + opts.bgOpacityPercent
                    + " fadeMs=" + opts.fadeOutMs);

            if (Looper.getMainLooper() == null) {
                Looper.prepareMainLooper();
            }

            exemptHiddenApiPolicy();
            initSystemFontMap();
            initDisplayControlReflection();

            DisplayMetricsInfo liveInitial = queryActiveDisplaySize(false);
            if (liveInitial != null) {
                System.err.println("[SurfaceHost] live DynamicDisplayInfo="
                        + liveInitial.width + "x" + liveInitial.height);
            }
            DisplayMetricsInfo display = (liveInitial != null) ? liveInitial : queryActiveDisplaySize(true);
            if (display == null) {
                display = new DisplayMetricsInfo(FALLBACK_WIDTH, FALLBACK_HEIGHT);
                System.err.println("[SurfaceHost] falling back to display " + FALLBACK_WIDTH + "x" + FALLBACK_HEIGHT);
            }
            final int baseWidth = display.width;
            final int baseHeight = display.height;
            int renderWidth = baseWidth;
            int renderHeight = baseHeight;

            Typeface regularFace = loadMonospaceFont(opts.fontPath);
            Typeface boldFace = null;
            if (regularFace != null) {
                try {
                    boldFace = Typeface.create(regularFace, Typeface.BOLD);
                } catch (Throwable ignored) {
                }
            }

            int padX = (opts.padX > 0) ? opts.padX : Math.max(24, baseWidth / 36);
            int padTop = (opts.padTop > 0) ? opts.padTop : Math.max(80, baseHeight / 25);
            int padBottom = (opts.padBottom > 0) ? opts.padBottom : Math.max(48, baseHeight / 36);
            int usableWidth = Math.max(320, baseWidth - padX * 2);
            int usableHeight = Math.max(480, baseHeight - padTop - padBottom);

            int effectiveCols = opts.targetColumns;
            if (baseWidth >= Math.round(baseHeight * 0.78f) && effectiveCols <= 76) {
                float aspectBoost = (float) baseWidth / Math.max(1.0f, baseHeight * 0.56f);
                effectiveCols = Math.min(124, Math.max(effectiveCols, Math.round(effectiveCols * aspectBoost)));
            }
            float targetCellWidth = (float) usableWidth / (float) effectiveCols;
            Paint regularPaint = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.SUBPIXEL_TEXT_FLAG);
            if (regularFace != null) {
                regularPaint.setTypeface(regularFace);
            }
            float textSize = targetCellWidth * 1.66f;
            regularPaint.setTextSize(textSize);
            float measuredAdvance = regularPaint.measureText("M");
            if (measuredAdvance > 1.0f) {
                textSize = textSize * (targetCellWidth / measuredAdvance);
                regularPaint.setTextSize(textSize);
            }

            float lineHeightRatio = (float) opts.lineHeightPercent / 100.0f;
            Paint.FontMetrics fm = regularPaint.getFontMetrics();
            int cellW = Math.max(8, Math.round(regularPaint.measureText("M")));
            int cellH = Math.max(14, Math.round((fm.descent - fm.ascent) * lineHeightRatio));
            float baselineOffset = -fm.ascent + (cellH - (fm.descent - fm.ascent)) * 0.5f;

            int cols = Math.max(44, usableWidth / cellW);
            int rows = Math.max(20, usableHeight / cellH);
            int originX = (baseWidth - cols * cellW) / 2;
            int originY = padTop + Math.max(0, (usableHeight - rows * cellH) / 4);

            boolean nerdSupported = false;
            try {
                nerdSupported = regularPaint.hasGlyph("\uf00c")
                        && regularPaint.hasGlyph("\ue0b0")
                        && regularPaint.hasGlyph("\uee06");
            } catch (Throwable ignored) {
            }

            Paint boldPaint = new Paint(regularPaint);
            if (boldFace != null) {
                boldPaint.setTypeface(boldFace);
            }
            boldPaint.setFakeBoldText(true);

            Paint bgPaint = new Paint();
            bgPaint.setStyle(Paint.Style.FILL);

            final boolean isOpaque = opts.bgOpacityPercent >= 100;
            final int backdropAlpha = Math.round(255.0f * ((float) opts.bgOpacityPercent / 100.0f));
            final int backdropArgb = (backdropAlpha << 24);

            System.err.println("[SurfaceHost] base=" + baseWidth + "x" + baseHeight
                    + " grid=" + cols + "x" + rows
                    + " cell=" + cellW + "x" + cellH
                    + " nerd=" + nerdSupported
                    + " opaque=" + isOpaque);

            overlay = createTopOverlay(baseWidth, baseHeight, isOpaque);
            final OverlayResources hookRef = overlay;
            Runtime.getRuntime().addShutdownHook(new Thread(hookRef::destroy));

            offscreen = Bitmap.createBitmap(baseWidth, baseHeight, Bitmap.Config.ARGB_8888);
            Canvas offscreenCanvas = new Canvas(offscreen);
            offscreenCanvas.drawColor(backdropArgb, PorterDuff.Mode.SRC);

            Canvas initialSurface = overlay.surface.lockCanvas(null);
            initialSurface.drawColor(backdropArgb, PorterDuff.Mode.SRC);
            overlay.surface.unlockCanvasAndPost(initialSurface);
            System.err.println("[SurfaceHost] overlay active");

            System.out.println("GRID " + cols + " " + rows + " " + (nerdSupported ? "1" : "0"));
            System.out.flush();

            DataInputStream in = new DataInputStream(new BufferedInputStream(System.in, 65536));
            byte[] magicBuf = new byte[4];
            byte[] symBuf = new byte[256];
            int totalCells = cols * rows;
            int[] gridFg = new int[totalCells];
            int[] gridBg = new int[totalCells];
            boolean[] gridBold = new boolean[totalCells];
            String[] gridSym = new String[totalCells];
            Arrays.fill(gridBg, 0xFF000000);
            int frameCount = 0;

            Paint bitmapPaint = new Paint(Paint.FILTER_BITMAP_FLAG);
            bitmapPaint.setXfermode(new android.graphics.PorterDuffXfermode(PorterDuff.Mode.SRC));

            while (true) {
                try {
                    in.readFully(magicBuf);
                } catch (EOFException eof) {
                    break;
                }
                if (magicBuf[0] != MAGIC[0] || magicBuf[1] != MAGIC[1]
                        || magicBuf[2] != MAGIC[2] || magicBuf[3] != MAGIC[3]) {
                    System.err.println("[SurfaceHost] invalid frame magic; stopping");
                    break;
                }
                int pktCols = in.readUnsignedShort();
                int pktRows = in.readUnsignedShort();
                int fullClear = in.readUnsignedByte();
                int dirtyCount = in.readInt();

                if (fullClear != 0) {
                    Arrays.fill(gridBg, 0xFF000000);
                    Arrays.fill(gridBold, false);
                    Arrays.fill(gridSym, null);
                }

                for (int i = 0; i < dirtyCount; i++) {
                    int col = in.readUnsignedShort();
                    int row = in.readUnsignedShort();
                    int fgR = in.readUnsignedByte();
                    int fgG = in.readUnsignedByte();
                    int fgB = in.readUnsignedByte();
                    int bgR = in.readUnsignedByte();
                    int bgG = in.readUnsignedByte();
                    int bgB = in.readUnsignedByte();
                    int bold = in.readUnsignedByte();
                    int symLen = in.readUnsignedByte();
                    if (symLen > 0) {
                        in.readFully(symBuf, 0, symLen);
                    }
                    if (col >= pktCols || row >= pktRows || col >= cols || row >= rows) {
                        continue;
                    }

                    int idx = row * cols + col;
                    gridFg[idx] = 0xFF000000 | (fgR << 16) | (fgG << 8) | fgB;
                    gridBg[idx] = 0xFF000000 | (bgR << 16) | (bgG << 8) | bgB;
                    gridBold[idx] = (bold != 0);
                    if (symLen > 0 && !(symLen == 1 && symBuf[0] == ' ')) {
                        gridSym[idx] = new String(symBuf, 0, symLen, StandardCharsets.UTF_8);
                    } else {
                        gridSym[idx] = null;
                    }
                }

                frameCount++;
                if (frameCount == 1 || frameCount % DISPLAY_POLL_STRIDE == 0) {
                    DisplayMetricsInfo curDisplay = queryActiveDisplaySize(false);
                    if (curDisplay != null
                            && (curDisplay.width != renderWidth || curDisplay.height != renderHeight)) {
                        int newW = curDisplay.width;
                        int newH = curDisplay.height;
                        if (overlay.blastBufferQueue != null) {
                            try {
                                invokeMethod(
                                        overlay.blastBufferQueue,
                                        "update",
                                        new Class<?>[]{SurfaceControl.class, int.class, int.class, int.class},
                                        new Object[]{overlay.surfaceControl, newW, newH, PixelFormat.RGBA_8888});
                                Bitmap resized = Bitmap.createBitmap(newW, newH, Bitmap.Config.ARGB_8888);
                                if (offscreen != null) {
                                    offscreen.recycle();
                                }
                                offscreen = resized;
                                offscreenCanvas = new Canvas(offscreen);
                                renderWidth = newW;
                                renderHeight = newH;
                                System.err.println("[SurfaceHost] resized BLAST buffer -> " + newW + "x" + newH
                                        + " (base " + baseWidth + "x" + baseHeight + ")");
                            } catch (Throwable resizeErr) {
                                System.err.println("[SurfaceHost] BLAST update fallback to setMatrix: " + resizeErr);
                                renderWidth = newW;
                                renderHeight = newH;
                                applyDisplayScaleMatrix(
                                        overlay.surfaceControl, baseWidth, baseHeight, renderWidth, renderHeight);
                            }
                        } else {
                            renderWidth = newW;
                            renderHeight = newH;
                            applyDisplayScaleMatrix(
                                    overlay.surfaceControl, baseWidth, baseHeight, renderWidth, renderHeight);
                        }
                    }
                }

                offscreenCanvas.save();
                if (renderWidth != baseWidth || renderHeight != baseHeight) {
                    offscreenCanvas.scale(
                            (float) renderWidth / (float) baseWidth,
                            (float) renderHeight / (float) baseHeight);
                }
                offscreenCanvas.drawColor(backdropArgb, PorterDuff.Mode.SRC);
                for (int row = 0; row < rows; row++) {
                    int py = originY + row * cellH;
                    int rowBase = row * cols;
                    for (int col = 0; col < cols; col++) {
                        int idx = rowBase + col;
                        int bgColor = gridBg[idx];
                        if (bgColor != 0xFF000000) {
                            int span = 1;
                            if (col + 1 < cols
                                    && isDoubleWidthSymbol(gridSym[idx])
                                    && gridSym[idx + 1] == null
                                    && gridBg[idx + 1] == 0xFF000000) {
                                span = 2;
                            }
                            int px = originX + col * cellW;
                            bgPaint.setColor(bgColor);
                            offscreenCanvas.drawRect(px, py, px + cellW * span, py + cellH, bgPaint);
                            if (span == 2) {
                                col++;
                            }
                        }
                    }
                }
                for (int row = 0; row < rows; row++) {
                    float baselineY = originY + row * cellH + baselineOffset;
                    int rowBase = row * cols;
                    for (int col = 0; col < cols; col++) {
                        int idx = rowBase + col;
                        String symbol = gridSym[idx];
                        if (symbol != null) {
                            int px = originX + col * cellW;
                            Paint textPaint = gridBold[idx] ? boldPaint : regularPaint;
                            textPaint.setColor(gridFg[idx]);
                            float drawX = px;
                            if (col + 1 < cols
                                    && gridSym[idx + 1] == null
                                    && isDoubleWidthSymbol(symbol)) {
                                float glyphWidth = textPaint.measureText(symbol);
                                float slotWidth = cellW * 2.0f;
                                if (glyphWidth > 0f && glyphWidth < slotWidth) {
                                    drawX = px + (slotWidth - glyphWidth) * 0.5f;
                                }
                            }
                            offscreenCanvas.drawText(symbol, drawX, baselineY, textPaint);
                        }
                    }
                }
                offscreenCanvas.restore();

                Canvas surfaceCanvas = overlay.surface.lockCanvas(null);
                int surfW = surfaceCanvas.getWidth();
                int surfH = surfaceCanvas.getHeight();
                if (surfW == offscreen.getWidth() && surfH == offscreen.getHeight()) {
                    surfaceCanvas.drawBitmap(offscreen, 0f, 0f, bitmapPaint);
                } else {
                    surfaceCanvas.drawBitmap(offscreen, null, new Rect(0, 0, surfW, surfH), bitmapPaint);
                }
                overlay.surface.unlockCanvasAndPost(surfaceCanvas);
            }
            if (frameCount > 0) {
                overlay.fadeOut(opts.fadeOutMs, 1.0f);
            }
            System.err.println("[SurfaceHost] exiting cleanly, frames=" + frameCount);
        } catch (Throwable err) {
            failed = true;
            System.err.println("[SurfaceHost] fatal exception:");
            err.printStackTrace(System.err);
        } finally {
            if (overlay != null) {
                overlay.destroy();
            }
            if (offscreen != null) {
                offscreen.recycle();
            }
        }
        System.exit(failed ? 1 : 0);
    }
}
