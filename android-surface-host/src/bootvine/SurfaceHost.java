package bootvine;

import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.PixelFormat;
import android.graphics.PorterDuff;
import android.graphics.Matrix;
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
import java.io.IOException;
import java.io.InputStreamReader;
import java.lang.reflect.Constructor;
import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.function.Predicate;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

public final class SurfaceHost {
    static final int ORIENT_AUTO = 0;
    static final int ORIENT_PORTRAIT = 1;
    static final int ORIENT_LANDSCAPE = 2;

    private static final byte[] MAGIC = new byte[]{'B', 'V', 'F', '1'};
    private static final int CELL_FLAG_BOLD = 0x01;
    private static final int CELL_FLAG_WIDE_LEAD = 0x02;
    private static final int CELL_FLAG_SKIP_TRAIL = 0x04;
    private static final int BOOTVINE_LAYER = 0x400003e8;
    private static final int DEFAULT_TARGET_COLUMNS = 68;
    private static final int FALLBACK_WIDTH = 1080;
    private static final int FALLBACK_HEIGHT = 2376;
    private static final long DISPLAY_POLL_INTERVAL_NS = 100_000_000L;
    private static final long DISPLAY_WATCH_INTERVAL_MS = 40L;
    private static final long DISPLAY_REFLECTION_RETRY_NS = 1_000_000_000L;
    private static final Object DM_QUERY_LOCK = new Object();
    private static final Object INSTALL_ROTATION_LOCK = new Object();
    private static final int DEFAULT_FADE_OUT_MS = 420;
    private static final long SUBPROCESS_TIMEOUT_MS = 1500L;
    private static final int SYMBOL_CACHE_SIZE = 256;
    private static final int SYMBOL_CACHE_MASK = SYMBOL_CACHE_SIZE - 1;
    private static final int WIDE_WIDTH_CACHE_LIMIT = 512;
    static final int PARTIAL_COMMIT_WARMUP_FRAMES = 4;
    static final int DIRTY_RECT_PAD_PX = 2;

    private static final String[] ASCII_STRINGS = new String[128];
    static {
        for (int i = 0; i < ASCII_STRINGS.length; i++) {
            ASCII_STRINGS[i] = String.valueOf((char) i);
        }
    }

    private static boolean displayReflectionReady = false;
    private static long lastDisplayReflectionAttemptNs = 0L;
    private static int displayIdSubprocessAttempts = 0;
    private static boolean displayControlLibLoaded = false;
    private static boolean dynInfoErrorLogged = false;
    private static Long cachedPrimaryDisplayId = null;
    private static IBinder cachedPrimaryDisplayToken = null;
    private static Method getPhysicalDisplayIdsMethod = null;
    private static Method getPhysicalDisplayTokenMethod = null;
    private static Method getInternalDisplayTokenMethod = null;
    private static Method getDynamicDisplayInfoByIdMethod = null;
    private static Method getDynamicDisplayInfoByTokenMethod = null;
    private static boolean legacyDisplayMethodsLookedUp = false;
    private static Method getActiveDisplayModeMethod = null;
    private static Method getDisplayConfigsMethod = null;
    private static Method getActiveConfigMethod = null;
    private static Class<?> cachedDynInfoClass = null;
    private static Field cachedActiveModeIdField = null;
    private static Field cachedSupportedModesField = null;
    private static Class<?> cachedModeClass = null;
    private static Field cachedModeIdField = null;
    private static Method cachedModeIdGetter = null;
    private static Field cachedModeWidthField = null;
    private static Method cachedModeWidthGetter = null;
    private static Field cachedModeHeightField = null;
    private static Method cachedModeHeightGetter = null;
    private static boolean txApplyBoolLookedUp = false;
    private static Method txApplyBoolMethod = null;
    private static boolean txMethodsLookedUp = false;
    private static Method txSetOpaqueMethod = null;
    private static Method txSetLayerStackMethod = null;
    private static Method txSetLayerMethod = null;
    private static Method txSetPositionMethod = null;
    private static Method txSetMatrixMethod = null;
    private static Method txSetBufferSizeMethod = null;
    private static Method txShowMethod = null;
    private static Method txHideMethod = null;
    private static Method txRemoveMethod = null;
    private static Method txSetDisplayLayerStackMethod = null;
    private static boolean sysPropsLookedUp = false;
    private static Method sysPropsGetMethod = null;
    private static boolean bbqMethodsLookedUp = false;
    private static Method builderSetBlastLayerMethod = null;
    private static Constructor<?> bbqFiveArgCtor = null;
    private static Constructor<?> bbqTwoArgCtor = null;
    private static Method bbqUpdateMethod = null;
    private static Method bbqCreateSurfaceMethod = null;
    private static Method bbqDestroyMethod = null;
    private static boolean dmMethodsLookedUp = false;
    private static Method smCheckServiceMethod = null;
    private static Method dmStubAsInterfaceMethod = null;
    private static IBinder cachedDmBinder = null;
    private static Object cachedDmInterface = null;
    private static Method cachedDmGetDisplayInfoMethod = null;
    private static Class<?> cachedDisplayInfoClass = null;
    private static Field cachedLogicalWidthField = null;
    private static Field cachedLogicalHeightField = null;
    private static Field cachedLayerStackField = null;
    private static Integer cachedInstallRotation;
    private static Field cachedRotationField;
    private static String displaySource = "fallback";
    private static int logicalRotation = -1;
    private static boolean staticDisplayMethodsLookedUp = false;
    private static Method getStaticDisplayInfoByIdMethod = null;
    private static Method getStaticDisplayInfoByTokenMethod = null;

    private SurfaceHost() {
    }

    static int parseOrientationMode(String raw) {
        if (raw == null) {
            return ORIENT_AUTO;
        }
        String norm = raw.trim().toLowerCase(Locale.ROOT);
        if ("portrait".equals(norm)) {
            return ORIENT_PORTRAIT;
        }
        if ("landscape".equals(norm)) {
            return ORIENT_LANDSCAPE;
        }
        return ORIENT_AUTO;
    }

    static String orientationModeLabel(int mode) {
        if (mode == ORIENT_PORTRAIT) {
            return "portrait";
        }
        if (mode == ORIENT_LANDSCAPE) {
            return "landscape";
        }
        return "auto";
    }

    static DisplayMetricsInfo resolveTargetLogicalSize(int viewportW, int viewportH, int orientationMode) {
        int minDim = Math.min(viewportW, viewportH);
        int maxDim = Math.max(viewportW, viewportH);
        if (orientationMode == ORIENT_PORTRAIT) {
            return new DisplayMetricsInfo(minDim, maxDim);
        }
        if (orientationMode == ORIENT_LANDSCAPE) {
            return new DisplayMetricsInfo(maxDim, minDim);
        }
        return new DisplayMetricsInfo(viewportW, viewportH);
    }

    static int computeEffectiveColumns(int width, int height, int targetColumns) {
        int clamped = Math.max(44, Math.min(128, targetColumns));
        if (width <= 0 || height <= 0) {
            return clamped;
        }
        double aspect = (double) width / (double) height;
        if (aspect <= 0.75) {
            return clamped;
        }
        double boost = Math.min(1.62, 1.0 + (aspect - 0.75) * 0.65);
        int boosted = (int) Math.round((double) clamped * boost);
        return Math.min(168, Math.max(clamped, boosted));
    }

    static boolean isQuarterTurnRotation(int rotation) {
        return rotation == Surface.ROTATION_90 || rotation == Surface.ROTATION_270;
    }

    static int parseRotation(String value) {
        if (value == null) return -1;
        String angle = value.trim().toUpperCase(Locale.ROOT)
                .replaceFirst("^(?:ORIENTATION_|ROTATION_)", "");
        switch (angle) {
            case "0": return 0;
            case "90": return 1;
            case "180": return 2;
            case "270": return 3;
            default: return -1;
        }
    }

    static DisplayMetricsInfo applyInstalledOrientation(DisplayMetricsInfo physicalSize, boolean quarterTurn) {
        if (physicalSize == null || !quarterTurn) {
            return physicalSize;
        }
        return new DisplayMetricsInfo(
                physicalSize.height, physicalSize.width, physicalSize.layerStack, physicalSize.rotation);
    }

    static int contentTurns(int mode, int w, int h, int autoTurns) {
        if (mode == ORIENT_AUTO) return autoTurns;
        if (w == h) return 0;
        return (mode == ORIENT_LANDSCAPE) == (w > h) ? 0 : 1;
    }

    static int resolvePresentationTurns(int mode, int w, int h, int autoTurns, int lockedTurns) {
        if (mode == ORIENT_AUTO) return autoTurns;
        if (w == h) return lockedTurns >= 0 ? (lockedTurns & 3) : 0;
        boolean needSwap = (mode == ORIENT_LANDSCAPE) != (w > h);
        if (lockedTurns >= 0 && (((lockedTurns & 1) != 0) == needSwap)) {
            return lockedTurns & 3;
        }
        return needSwap ? 1 : 0;
    }

    static final class LockedOrientationState {
        final int mode;
        int effectiveInstall;
        int targetPhysicalRotation = -1;
        private int lastProjectionW = 0;
        private int lastProjectionH = 0;
        private int lastProjectionRot = -1;

        LockedOrientationState(int mode, int installRotation) {
            this.mode = mode;
            this.effectiveInstall = (installRotation >= 0 && installRotation <= 3) ? installRotation : -1;
        }

        static boolean matchesMode(int mode, int width, int height) {
            if (width == height) return true;
            return (mode == ORIENT_LANDSCAPE) == (width > height);
        }

        static int fallbackTurns(int mode, int width, int height) {
            if (width == height) return 0;
            return (mode == ORIENT_LANDSCAPE) == (width > height) ? 0 : 1;
        }

        int resolveTurns(int viewportW, int viewportH, BootProjection projection,
                int dmRotation, int installRotation) {
            if (effectiveInstall < 0 && installRotation >= 0 && installRotation <= 3) {
                effectiveInstall = installRotation;
            }
            if (projection != null) {
                lastProjectionW = projection.width;
                lastProjectionH = projection.height;
                lastProjectionRot = projection.rotation & 3;
            }
            boolean hasDmRot = dmRotation >= 0 && dmRotation <= 3;
            if (hasDmRot && lastProjectionRot >= 0
                    && lastProjectionW == viewportW && lastProjectionH == viewportH
                    && (projection != null || effectiveInstall < 0)) {
                effectiveInstall = (lastProjectionRot - dmRotation) & 3;
            }

            int sfRot = -1;
            if (projection != null) {
                sfRot = projection.rotation & 3;
            } else if (hasDmRot) {
                int baseInstall = effectiveInstall >= 0 ? effectiveInstall : 0;
                sfRot = (baseInstall + dmRotation) & 3;
            }

            if (sfRot < 0) {
                return fallbackTurns(mode, viewportW, viewportH);
            }

            if (targetPhysicalRotation < 0) {
                if (matchesMode(mode, viewportW, viewportH)) {
                    targetPhysicalRotation = sfRot;
                } else if (hasDmRot) {
                    int natW = (dmRotation & 1) == 0 ? viewportW : viewportH;
                    int natH = (dmRotation & 1) == 0 ? viewportH : viewportW;
                    if (matchesMode(mode, natW, natH)) {
                        int baseInstall = effectiveInstall >= 0 ? effectiveInstall : 0;
                        targetPhysicalRotation = baseInstall & 3;
                    } else {
                        targetPhysicalRotation = (sfRot + 1) & 3;
                    }
                } else {
                    targetPhysicalRotation = (sfRot + 1) & 3;
                }
            }

            int turns = (targetPhysicalRotation - sfRot) & 3;
            if (viewportW != viewportH) {
                boolean needSwap = (mode == ORIENT_LANDSCAPE) != (viewportW > viewportH);
                if (((turns & 1) != 0) != needSwap) {
                    return needSwap ? 1 : 0;
                }
            }
            return turns;
        }
    }

    // The renderer supplies the entire tier, including any supplementary code points.
    static boolean coversGlyphs(String codepoints, Predicate<String> hasGlyph) {
        if (codepoints == null || codepoints.isEmpty()) return false;
        try {
            for (String hex : codepoints.split(",", -1)) {
                int cp = Integer.parseInt(hex, 16);
                if (!Character.isValidCodePoint(cp) || (cp >= 0xd800 && cp <= 0xdfff)
                        || !hasGlyph.test(new String(Character.toChars(cp)))) {
                    return false;
                }
            }
            return true;
        } catch (IllegalArgumentException ignored) {
            return false;
        }
    }

    static final class HostOptions {
        String fontPath = null;
        String nerdGlyphs = null;
        int orientationMode = ORIENT_AUTO;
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
                } else if ("--nerd-glyphs".equals(key)) {
                    opts.nerdGlyphs = val;
                    i++;
                } else if ("--orientation".equals(key)) {
                    opts.orientationMode = parseOrientationMode(val);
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

    static final class DisplayMetricsInfo {
        final int width;
        final int height;
        final int layerStack;
        final int rotation;

        DisplayMetricsInfo(int width, int height) {
            this(width, height, 0, -1);
        }

        DisplayMetricsInfo(int width, int height, int layerStack) {
            this(width, height, layerStack, -1);
        }

        DisplayMetricsInfo(int width, int height, int layerStack, int rotation) {
            this.width = width;
            this.height = height;
            this.layerStack = Math.max(0, layerStack);
            this.rotation = (rotation >= 0 && rotation <= 3) ? rotation : -1;
        }
    }

    private static final class OverlayResources {
        final SurfaceControl surfaceControl;
        final Object blastBufferQueue;
        final Surface surface;
        final Object lock = new Object();
        private final AtomicBoolean destroyed = new AtomicBoolean(false);
        private volatile boolean stopping = false;

        OverlayResources(SurfaceControl surfaceControl, Object blastBufferQueue, Surface surface) {
            this.surfaceControl = surfaceControl;
            this.blastBufferQueue = blastBufferQueue;
            this.surface = surface;
        }

        boolean isStoppedOrDestroyed() {
            return stopping || destroyed.get();
        }

        void fadeOut(int durationMs, float startAlpha) {
            if (durationMs <= 0 || isStoppedOrDestroyed() || surfaceControl == null) {
                return;
            }
            int stepMs = 12;
            int steps = Math.max(6, durationMs / stepMs);
            try (SurfaceControl.Transaction tx = new SurfaceControl.Transaction()) {
                for (int i = 1; i <= steps; i++) {
                    if (isStoppedOrDestroyed()) {
                        return;
                    }
                    float progress = (float) i / (float) steps;
                    float alpha = startAlpha * 0.5f * (1.0f + (float) Math.cos(Math.PI * progress));
                    synchronized (lock) {
                        if (isStoppedOrDestroyed() || surfaceControl == null) {
                            return;
                        }
                        if (i == 1) {
                            ensureTransactionMethods();
                            if (txSetOpaqueMethod != null) {
                                try {
                                    txSetOpaqueMethod.invoke(tx, surfaceControl, false);
                                } catch (Throwable ignored) {
                                }
                            }
                        }
                        tx.setAlpha(surfaceControl, alpha);
                        applyTransaction(tx, false);
                    }
                    if (i < steps) {
                        Thread.sleep(stepMs);
                    }
                }
            } catch (Throwable t) {
                System.err.println("[SurfaceHost] fadeOut interrupted: " + t);
            }
        }

        void destroy() {
            stopping = true;
            synchronized (lock) {
                if (!destroyed.compareAndSet(false, true)) {
                    return;
                }
                try {
                    if (surfaceControl != null) {
                        ensureTransactionMethods();
                        try (SurfaceControl.Transaction tx = new SurfaceControl.Transaction()) {
                            boolean hidden = false;
                            if (txHideMethod != null) {
                                try {
                                    txHideMethod.invoke(tx, surfaceControl);
                                    hidden = true;
                                } catch (Throwable ignored) {
                                }
                            }
                            if (!hidden) {
                                try {
                                    tx.setVisibility(surfaceControl, false);
                                } catch (Throwable ignored) {
                                }
                            }
                            boolean removed = false;
                            if (txRemoveMethod != null) {
                                try {
                                    txRemoveMethod.invoke(tx, surfaceControl);
                                    removed = true;
                                } catch (Throwable ignored) {
                                }
                            }
                            if (!removed) {
                                tx.reparent(surfaceControl, null);
                            }
                            applyTransaction(tx, true);
                        }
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
                        ensureBlastMethods();
                        if (bbqDestroyMethod != null) {
                            bbqDestroyMethod.invoke(blastBufferQueue);
                        }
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
    }

    private static final class SymbolCache {
        private final byte[][] keys = new byte[SYMBOL_CACHE_SIZE][];
        private final int[] lens = new int[SYMBOL_CACHE_SIZE];
        private final String[] vals = new String[SYMBOL_CACHE_SIZE];

        String decode(byte[] buf, int len) {
            if (len <= 0) {
                return null;
            }
            if (len == 1) {
                int b = buf[0] & 0xFF;
                if (b == ' ') {
                    return null;
                }
                if (b < 128) {
                    return ASCII_STRINGS[b];
                }
            }
            int hash = 0x811c9dc5;
            for (int i = 0; i < len; i++) {
                hash ^= (buf[i] & 0xFF);
                hash *= 0x01000193;
            }
            int slot = hash & SYMBOL_CACHE_MASK;
            String cached = vals[slot];
            if (cached != null && lens[slot] == len) {
                byte[] key = keys[slot];
                boolean match = true;
                for (int i = 0; i < len; i++) {
                    if (key[i] != buf[i]) {
                        match = false;
                        break;
                    }
                }
                if (match) {
                    return cached;
                }
            }
            String decoded = new String(buf, 0, len, StandardCharsets.UTF_8);
            keys[slot] = Arrays.copyOf(buf, len);
            lens[slot] = len;
            vals[slot] = decoded;
            return decoded;
        }
    }

    private static void ensureTransactionMethods() {
        if (txMethodsLookedUp) {
            return;
        }
        txMethodsLookedUp = true;
        Class<?> txClass = SurfaceControl.Transaction.class;
        try {
            txSetOpaqueMethod = findMethod(txClass, "setOpaque", SurfaceControl.class, boolean.class);
        } catch (Throwable ignored) {
        }
        try {
            txSetLayerStackMethod = findMethod(txClass, "setLayerStack", SurfaceControl.class, int.class);
        } catch (Throwable ignored) {
        }
        try {
            txSetLayerMethod = findMethod(txClass, "setLayer", SurfaceControl.class, int.class);
        } catch (Throwable ignored) {
        }
        try {
            txSetPositionMethod = findMethod(txClass, "setPosition", SurfaceControl.class, float.class, float.class);
        } catch (Throwable ignored) {
        }
        try {
            txSetMatrixMethod = findMethod(
                    txClass, "setMatrix", SurfaceControl.class, float.class, float.class, float.class, float.class);
        } catch (Throwable ignored) {
        }
        try {
            txSetBufferSizeMethod = findMethod(txClass, "setBufferSize", SurfaceControl.class, int.class, int.class);
        } catch (Throwable ignored) {
        }
        try {
            txShowMethod = findMethod(txClass, "show", SurfaceControl.class);
        } catch (Throwable ignored) {
        }
        try {
            txHideMethod = findMethod(txClass, "hide", SurfaceControl.class);
        } catch (Throwable ignored) {
        }
        try {
            txRemoveMethod = findMethod(txClass, "remove", SurfaceControl.class);
        } catch (Throwable ignored) {
        }
        try {
            txSetDisplayLayerStackMethod = findMethod(txClass, "setDisplayLayerStack", IBinder.class, int.class);
        } catch (Throwable ignored) {
        }
    }

    private static void ensureBlastMethods() {
        if (bbqMethodsLookedUp) {
            return;
        }
        bbqMethodsLookedUp = true;
        try {
            builderSetBlastLayerMethod = findMethod(SurfaceControl.Builder.class, "setBLASTLayer");
        } catch (Throwable ignored) {
        }
        try {
            Class<?> bbqClass = Class.forName("android.graphics.BLASTBufferQueue");
            try {
                bbqCreateSurfaceMethod = findMethod(bbqClass, "createSurface");
            } catch (Throwable ignored) {
            }
            try {
                bbqUpdateMethod = findMethod(
                        bbqClass, "update", SurfaceControl.class, int.class, int.class, int.class);
            } catch (Throwable ignored) {
            }
            try {
                bbqDestroyMethod = findMethod(bbqClass, "destroy");
            } catch (Throwable ignored) {
            }
            try {
                bbqFiveArgCtor = findConstructor(
                        bbqClass, String.class, SurfaceControl.class, int.class, int.class, int.class);
            } catch (Throwable ignored) {
            }
            try {
                bbqTwoArgCtor = findConstructor(bbqClass, String.class, boolean.class);
            } catch (Throwable ignored) {
            }
        } catch (Throwable ignored) {
        }
    }

    private static void applyTransaction(SurfaceControl.Transaction tx, boolean sync) {
        if (!txApplyBoolLookedUp) {
            txApplyBoolLookedUp = true;
            try {
                txApplyBoolMethod = findMethod(SurfaceControl.Transaction.class, "apply", boolean.class);
            } catch (Throwable ignored) {
                txApplyBoolMethod = null;
            }
        }
        if (txApplyBoolMethod != null) {
            try {
                txApplyBoolMethod.invoke(tx, sync);
                return;
            } catch (Throwable ignored) {
            }
        }
        tx.apply();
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

    private static Constructor<?> findConstructor(Class<?> cls, Class<?>... paramTypes)
            throws NoSuchMethodException {
        try {
            Constructor<?> c = cls.getConstructor(paramTypes);
            c.setAccessible(true);
            return c;
        } catch (NoSuchMethodException publicMissing) {
            Constructor<?> c = cls.getDeclaredConstructor(paramTypes);
            c.setAccessible(true);
            return c;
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

    private static List<String> runCommandWithTimeout(long timeoutMs, String... command) {
        Process proc = null;
        Thread readerThread = null;
        try {
            proc = new ProcessBuilder(command)
                    .redirectErrorStream(true)
                    .start();
            try {
                proc.getOutputStream().close();
            } catch (Throwable ignored) {
            }
            final Process started = proc;
            final boolean compositionDump = "--comp-displays".equals(command[command.length - 1]);
            final List<String> lines = new ArrayList<>();
            readerThread = new Thread(() -> {
                try (BufferedReader reader = new BufferedReader(
                        new InputStreamReader(started.getInputStream(), StandardCharsets.UTF_8))) {
                    String line;
                    while ((line = reader.readLine()) != null) {
                        if (compositionDump) {
                            line = line.trim();
                            if (!line.startsWith("Display ") && !line.startsWith("layerStackSpace=")
                                    && !line.startsWith("displaySpace=")) continue;
                        }
                        synchronized (lines) {
                            if (!compositionDump || lines.size() < 128) lines.add(line);
                        }
                    }
                } catch (Throwable ignored) {
                }
            });
            readerThread.setDaemon(true);
            readerThread.start();
            boolean finished = proc.waitFor(timeoutMs, TimeUnit.MILLISECONDS);
            if (!finished) {
                proc.destroyForcibly();
                proc.waitFor(250L, TimeUnit.MILLISECONDS);
                readerThread.join(250L);
                return null;
            }
            readerThread.join(250L);
            synchronized (lines) {
                return new ArrayList<>(lines);
            }
        } catch (Throwable ignored) {
            return null;
        } finally {
            if (proc != null) {
                try {
                    if (proc.isAlive()) {
                        proc.destroyForcibly();
                        proc.waitFor(250L, TimeUnit.MILLISECONDS);
                    }
                } catch (Throwable ignored) {
                }
                if (readerThread == null || readerThread.isAlive()) {
                    try {
                        proc.getInputStream().close();
                    } catch (Throwable ignored) {
                    }
                    try {
                        proc.getErrorStream().close();
                    } catch (Throwable ignored) {
                    }
                }
            }
        }
    }

    private static Long queryPrimaryDisplayIdFromSurfaceFlinger() {
        List<String> lines = runCommandWithTimeout(
                SUBPROCESS_TIMEOUT_MS, "/system/bin/dumpsys", "SurfaceFlinger", "--display-id");
        if (lines == null) {
            return null;
        }
        Long firstId = null;
        Long hwcZeroId = null;
        for (String line : lines) {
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
        return (hwcZeroId != null) ? hwcZeroId : firstId;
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

    private static void ensureModeAccessors(Class<?> modeClass) throws Exception {
        if (cachedModeClass == modeClass) {
            return;
        }
        Field idF = null;
        Method idG = null;
        try {
            idF = findField(modeClass, "id");
        } catch (NoSuchFieldException ignored) {
            try {
                idG = findMethod(modeClass, "getId");
            } catch (NoSuchMethodException ignoredGetter) {
            }
        }
        Field wF = null;
        Method wG = null;
        try {
            wF = findField(modeClass, "width");
        } catch (NoSuchFieldException ignored) {
            wG = findMethod(modeClass, "getWidth");
        }
        Field hF = null;
        Method hG = null;
        try {
            hF = findField(modeClass, "height");
        } catch (NoSuchFieldException ignored) {
            hG = findMethod(modeClass, "getHeight");
        }
        cachedModeIdField = idF;
        cachedModeIdGetter = idG;
        cachedModeWidthField = wF;
        cachedModeWidthGetter = wG;
        cachedModeHeightField = hF;
        cachedModeHeightGetter = hG;
        cachedModeClass = modeClass;
    }

    private static int readModeId(Object mode) throws Exception {
        ensureModeAccessors(mode.getClass());
        if (cachedModeIdField != null) {
            return cachedModeIdField.getInt(mode);
        }
        if (cachedModeIdGetter != null) {
            return ((Number) cachedModeIdGetter.invoke(mode)).intValue();
        }
        return readIntProperty(mode, "id", "getId");
    }

    private static int readModeWidth(Object mode) throws Exception {
        ensureModeAccessors(mode.getClass());
        if (cachedModeWidthField != null) {
            return cachedModeWidthField.getInt(mode);
        }
        return ((Number) cachedModeWidthGetter.invoke(mode)).intValue();
    }

    private static int readModeHeight(Object mode) throws Exception {
        ensureModeAccessors(mode.getClass());
        if (cachedModeHeightField != null) {
            return cachedModeHeightField.getInt(mode);
        }
        return ((Number) cachedModeHeightGetter.invoke(mode)).intValue();
    }

    private static DisplayMetricsInfo extractSizeFromDynamicDisplayInfo(Object dynInfo)
            throws Exception {
        if (dynInfo == null) {
            return null;
        }
        Class<?> dynClass = dynInfo.getClass();
        if (cachedDynInfoClass != dynClass) {
            cachedActiveModeIdField = findField(dynClass, "activeDisplayModeId");
            cachedSupportedModesField = findField(dynClass, "supportedDisplayModes");
            cachedDynInfoClass = dynClass;
        }
        int activeId = cachedActiveModeIdField.getInt(dynInfo);
        Object[] modes = (Object[]) cachedSupportedModesField.get(dynInfo);
        if (modes == null || modes.length == 0) {
            return null;
        }
        Object chosen = modes[0];
        for (Object mode : modes) {
            int id = readModeId(mode);
            if (id == activeId) {
                chosen = mode;
                break;
            }
        }
        int w = readModeWidth(chosen);
        int h = readModeHeight(chosen);
        return validSize(w, h);
    }

    // allowSubprocess == false keeps the periodic render-loop poll from ever forking dumpsys.
    private static void initDisplayControlReflection(boolean allowSubprocess) {
        if (displayReflectionReady) {
            return;
        }
        long nowNs = System.nanoTime();
        if (lastDisplayReflectionAttemptNs != 0L
                && (nowNs - lastDisplayReflectionAttemptNs) < DISPLAY_REFLECTION_RETRY_NS) {
            return;
        }
        lastDisplayReflectionAttemptNs = nowNs;

        if (getDynamicDisplayInfoByIdMethod == null) {
            try {
                getDynamicDisplayInfoByIdMethod =
                        findMethod(SurfaceControl.class, "getDynamicDisplayInfo", long.class);
            } catch (Throwable ignored) {
            }
        }
        if (getDynamicDisplayInfoByTokenMethod == null) {
            try {
                getDynamicDisplayInfoByTokenMethod =
                        findMethod(SurfaceControl.class, "getDynamicDisplayInfo", IBinder.class);
            } catch (Throwable ignored) {
            }
        }
        if (getPhysicalDisplayIdsMethod == null) {
            try {
                getPhysicalDisplayIdsMethod = findMethod(SurfaceControl.class, "getPhysicalDisplayIds");
            } catch (Throwable ignored) {
            }
        }
        if (getPhysicalDisplayTokenMethod == null) {
            try {
                getPhysicalDisplayTokenMethod =
                        findMethod(SurfaceControl.class, "getPhysicalDisplayToken", long.class);
            } catch (Throwable ignored) {
            }
        }
        if (getInternalDisplayTokenMethod == null) {
            try {
                getInternalDisplayTokenMethod =
                        findMethod(SurfaceControl.class, "getInternalDisplayToken");
            } catch (Throwable ignored) {
            }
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
            displayReflectionReady = true;
            System.err.println("[SurfaceHost] DynamicDisplayInfo(IBinder) ready");
            return;
        }
        if (cachedPrimaryDisplayToken != null && getDynamicDisplayInfoByIdMethod == null) {
            displayReflectionReady = true;
            System.err.println("[SurfaceHost] Legacy SurfaceControl display token ready");
            return;
        }

        if (cachedPrimaryDisplayId == null && allowSubprocess && displayIdSubprocessAttempts < 2) {
            displayIdSubprocessAttempts++;
            cachedPrimaryDisplayId = queryPrimaryDisplayIdFromSurfaceFlinger();
        }
        if (getPhysicalDisplayIdsMethod == null || getPhysicalDisplayTokenMethod == null) {
            try {
                if (!displayControlLibLoaded) {
                    String sysLibDir = android.os.Process.is64Bit() ? "/system/lib64" : "/system/lib";
                    File serverLib = new File(sysLibDir, "libandroid_servers.so");
                    if (serverLib.exists()) {
                        System.load(serverLib.getAbsolutePath());
                    }
                    displayControlLibLoaded = true;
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
            displayReflectionReady = true;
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

    private static DisplayMetricsInfo parseModeLine(String raw) {
        if (raw == null) {
            return null;
        }
        String cleaned = raw.trim();
        if (cleaned.isEmpty()) {
            return null;
        }
        if (cleaned.length() > 2 && Character.isLetter(cleaned.charAt(0)) && cleaned.charAt(1) == ':') {
            cleaned = cleaned.substring(2).trim();
        }
        int sepIdx = -1;
        for (int i = 0; i < cleaned.length(); i++) {
            char c = cleaned.charAt(i);
            if (c == '-' || c == '@' || Character.isWhitespace(c)) {
                sepIdx = i;
                break;
            }
        }
        if (sepIdx >= 0) {
            cleaned = cleaned.substring(0, sepIdx).trim();
        }
        while (!cleaned.isEmpty()) {
            char last = cleaned.charAt(cleaned.length() - 1);
            if (last == 'p' || last == 'P' || last == 'i' || last == 'I') {
                cleaned = cleaned.substring(0, cleaned.length() - 1);
            } else {
                break;
            }
        }
        return parseSizePair(cleaned);
    }

    private static DisplayMetricsInfo querySurfaceFlingerDumpActiveMode() {
        List<String> lines = runCommandWithTimeout(
                SUBPROCESS_TIMEOUT_MS, "/system/bin/dumpsys", "SurfaceFlinger");
        if (lines == null) {
            return null;
        }
        for (String line : lines) {
            String trimmed = line.trim();
            int activeIdx = trimmed.indexOf("activeMode=");
            if (activeIdx >= 0) {
                int wIdx = trimmed.indexOf("width=", activeIdx);
                int hIdx = trimmed.indexOf("height=", activeIdx);
                if (wIdx >= 0 && hIdx > wIdx) {
                    try {
                        String wSub = trimmed.substring(wIdx + 6).split("[,}\\s]")[0];
                        String hSub = trimmed.substring(hIdx + 7).split("[,}\\s]")[0];
                        DisplayMetricsInfo parsed = validSize(
                                Integer.parseInt(wSub.trim()),
                                Integer.parseInt(hSub.trim()));
                        if (parsed != null) {
                            return parsed;
                        }
                    } catch (NumberFormatException ignored) {
                    }
                }
            }
        }
        return null;
    }

    private static DisplayMetricsInfo readModeFromSysfsFile(File file) {
        if (file == null || !file.isFile() || !file.canRead()) {
            return null;
        }
        try (BufferedReader br = new BufferedReader(
                new InputStreamReader(new FileInputStream(file), StandardCharsets.UTF_8))) {
            String raw;
            while ((raw = br.readLine()) != null) {
                DisplayMetricsInfo parsed = parseModeLine(raw);
                if (parsed != null) {
                    return parsed;
                }
            }
        } catch (Throwable ignored) {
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
                    DisplayMetricsInfo parsed = readModeFromSysfsFile(new File(entry, "modes"));
                    if (parsed != null) {
                        return parsed;
                    }
                }
            }
            DisplayMetricsInfo fbMode = readModeFromSysfsFile(new File("/sys/class/graphics/fb0/mode"));
            if (fbMode != null) {
                return fbMode;
            }
            DisplayMetricsInfo fbModes = readModeFromSysfsFile(new File("/sys/class/graphics/fb0/modes"));
            if (fbModes != null) {
                return fbModes;
            }
        } catch (Throwable ignored) {
        }
        return null;
    }

    private static void ensureLegacyDisplayMethods() {
        if (legacyDisplayMethodsLookedUp) {
            return;
        }
        legacyDisplayMethodsLookedUp = true;
        try {
            getActiveDisplayModeMethod =
                    findMethod(SurfaceControl.class, "getActiveDisplayMode", IBinder.class);
        } catch (Throwable ignored) {
        }
        try {
            getDisplayConfigsMethod =
                    findMethod(SurfaceControl.class, "getDisplayConfigs", IBinder.class);
        } catch (Throwable ignored) {
        }
        try {
            getActiveConfigMethod =
                    findMethod(SurfaceControl.class, "getActiveConfig", IBinder.class);
        } catch (Throwable ignored) {
        }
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
            ensureLegacyDisplayMethods();
            if (getActiveDisplayModeMethod != null) {
                try {
                    Object mode = getActiveDisplayModeMethod.invoke(null, token);
                    if (mode != null) {
                        int w = readModeWidth(mode);
                        int h = readModeHeight(mode);
                        DisplayMetricsInfo info = validSize(w, h);
                        if (info != null) {
                            return info;
                        }
                    }
                } catch (Throwable ignored) {
                }
            }
            if (getDisplayConfigsMethod != null) {
                try {
                    Object[] configs = (Object[]) getDisplayConfigsMethod.invoke(null, token);
                    if (configs != null && configs.length > 0) {
                        int activeIdx = 0;
                        if (getActiveConfigMethod != null) {
                            try {
                                activeIdx = ((Number) getActiveConfigMethod.invoke(null, token)).intValue();
                            } catch (Throwable ignored) {
                            }
                        }
                        if (activeIdx < 0 || activeIdx >= configs.length) {
                            activeIdx = 0;
                        }
                        Object chosenCfg = configs[activeIdx];
                        int w = readModeWidth(chosenCfg);
                        int h = readModeHeight(chosenCfg);
                        DisplayMetricsInfo info = validSize(w, h);
                        if (info != null) {
                            return info;
                        }
                    }
                } catch (Throwable ignored) {
                }
            }
        } catch (Throwable ignored) {
        }
        return null;
    }

    private static String readSystemProperty(String key) {
        if (!sysPropsLookedUp) {
            sysPropsLookedUp = true;
            try {
                Class<?> spClass = Class.forName("android.os.SystemProperties");
                sysPropsGetMethod = findMethod(spClass, "get", String.class, String.class);
            } catch (Throwable ignored) {
                sysPropsGetMethod = null;
            }
        }
        if (sysPropsGetMethod == null) {
            return "";
        }
        try {
            Object res = sysPropsGetMethod.invoke(null, key, "");
            return (res != null) ? res.toString().trim() : "";
        } catch (Throwable ignored) {
            return "";
        }
    }

    static boolean isBootCompletedState(String sysBootCompleted, String devBootComplete, String bootanimExit) {
        return "1".equals(sysBootCompleted)
                || ("1".equals(devBootComplete) && "1".equals(bootanimExit));
    }

    static boolean isBootanimExitedState(String initSvcBootanim, String bootanimExit) {
        return "stopped".equals(initSvcBootanim) || "1".equals(bootanimExit);
    }

    private static void emitBootStateIfChanged(int[] lastState) {
        String sysBootCompleted = readSystemProperty("sys.boot_completed");
        String bootanimExit = readSystemProperty("service.bootanim.exit");
        String initSvcBootanim = readSystemProperty("init.svc.bootanim");
        String devBootComplete = "";
        if (!"1".equals(sysBootCompleted) && "1".equals(bootanimExit)) {
            devBootComplete = readSystemProperty("dev.bootcomplete");
        }
        int bootDone = isBootCompletedState(sysBootCompleted, devBootComplete, bootanimExit) ? 1 : 0;
        int animExit = isBootanimExitedState(initSvcBootanim, bootanimExit) ? 1 : 0;
        if (bootDone != lastState[0] || animExit != lastState[1]) {
            lastState[0] = bootDone;
            lastState[1] = animExit;
            System.out.println("STATE " + bootDone + " " + animExit);
            System.out.flush();
        }
    }

    private static int queryInstallRotation() {
        synchronized (INSTALL_ROTATION_LOCK) {
            if (cachedInstallRotation != null) {
                return cachedInstallRotation;
            }
            if (!staticDisplayMethodsLookedUp) {
                staticDisplayMethodsLookedUp = true;
                try {
                    getStaticDisplayInfoByIdMethod =
                            findMethod(SurfaceControl.class, "getStaticDisplayInfo", long.class);
                } catch (Throwable ignored) {
                }
                try {
                    getStaticDisplayInfoByTokenMethod =
                            findMethod(SurfaceControl.class, "getStaticDisplayInfo", IBinder.class);
                } catch (Throwable ignored) {
                }
            }
            Object staticInfo = null;
            if (getStaticDisplayInfoByIdMethod != null && cachedPrimaryDisplayId != null) {
                try {
                    staticInfo = getStaticDisplayInfoByIdMethod.invoke(null, cachedPrimaryDisplayId.longValue());
                } catch (Throwable ignored) {
                }
            }
            if (staticInfo == null && getStaticDisplayInfoByTokenMethod != null) {
                IBinder token = queryPrimaryDisplayToken();
                if (token != null) {
                    try {
                        staticInfo = getStaticDisplayInfoByTokenMethod.invoke(null, token);
                    } catch (Throwable ignored) {
                    }
                }
            }
            if (staticInfo != null) {
                try {
                    Field orientField = findField(staticInfo.getClass(), "installOrientation");
                    int installOrient = orientField.getInt(staticInfo);
                    if (installOrient >= 0 && installOrient <= 3) {
                        cachedInstallRotation = installOrient;
                        return installOrient;
                    }
                } catch (Throwable ignored) {
                }
            }
            int angle = parseRotation(readSystemProperty("ro.surface_flinger.primary_display_orientation"));
            if (angle < 0) angle = parseRotation(readSystemProperty("ro.boot.primary_display_orientation"));
            if (angle >= 0) cachedInstallRotation = angle;
            return angle;
        }
    }

    private static DisplayMetricsInfo queryDisplayManagerLogicalSize() {
        synchronized (DM_QUERY_LOCK) {
            if (!dmMethodsLookedUp) {
                dmMethodsLookedUp = true;
                try {
                    Class<?> smClass = Class.forName("android.os.ServiceManager");
                    smCheckServiceMethod = findMethod(smClass, "checkService", String.class);
                    Class<?> dmStubClass = Class.forName("android.hardware.display.IDisplayManager$Stub");
                    dmStubAsInterfaceMethod = findMethod(dmStubClass, "asInterface", IBinder.class);
                } catch (Throwable ignored) {
                    smCheckServiceMethod = null;
                    dmStubAsInterfaceMethod = null;
                }
            }
            if (smCheckServiceMethod == null || dmStubAsInterfaceMethod == null) {
                return null;
            }
            try {
                IBinder dmBinder = (IBinder) smCheckServiceMethod.invoke(null, "display");
                if (dmBinder == null) {
                    return null;
                }
                Object dm = cachedDmInterface;
                if (dm == null || dmBinder != cachedDmBinder) {
                    dm = dmStubAsInterfaceMethod.invoke(null, dmBinder);
                    if (dm == null) {
                        return null;
                    }
                    cachedDmBinder = dmBinder;
                    cachedDmInterface = dm;
                    cachedDmGetDisplayInfoMethod = findMethod(dm.getClass(), "getDisplayInfo", int.class);
                }
                if (cachedDmGetDisplayInfoMethod == null) {
                    return null;
                }
                Object info = cachedDmGetDisplayInfoMethod.invoke(dm, 0);
                if (info == null) {
                    return null;
                }
                Class<?> infoClass = info.getClass();
                if (cachedDisplayInfoClass != infoClass) {
                    cachedLogicalWidthField = findField(infoClass, "logicalWidth");
                    cachedLogicalHeightField = findField(infoClass, "logicalHeight");
                    try {
                        cachedLayerStackField = findField(infoClass, "layerStack");
                    } catch (Throwable ignored) {
                        cachedLayerStackField = null;
                    }
                    try {
                        cachedRotationField = findField(infoClass, "rotation");
                    } catch (NoSuchFieldException ignored) {
                        cachedRotationField = null;
                    }
                    cachedDisplayInfoClass = infoClass;
                }
                int w = cachedLogicalWidthField.getInt(info);
                int h = cachedLogicalHeightField.getInt(info);
                if (w <= 0 || h <= 0) {
                    return null;
                }
                int stack = (cachedLayerStackField != null) ? cachedLayerStackField.getInt(info) : 0;
                int rot = cachedRotationField == null ? -1 : cachedRotationField.getInt(info);
                return new DisplayMetricsInfo(w, h, stack, rot);
            } catch (Throwable ignored) {
                return null;
            }
        }
    }

    private static DisplayMetricsInfo queryWindowSizeViaCmd() {
        List<String> lines = runCommandWithTimeout(
                SUBPROCESS_TIMEOUT_MS, "/system/bin/cmd", "window", "size");
        if (lines == null) {
            return null;
        }
        DisplayMetricsInfo physical = null;
        DisplayMetricsInfo override = null;
        for (String line : lines) {
            String trimmed = line.trim();
            if (trimmed.startsWith("Override size:")) {
                override = parseSizePair(trimmed.substring("Override size:".length()).trim());
            } else if (trimmed.startsWith("Physical size:")) {
                physical = parseSizePair(trimmed.substring("Physical size:".length()).trim());
            }
        }
        if (override != null) {
            return override;
        }
        if (physical != null && physical.width < physical.height && isQuarterTurnRotation(queryInstallRotation())) {
            return new DisplayMetricsInfo(physical.height, physical.width);
        }
        return physical;
    }

    private static DisplayMetricsInfo queryActiveDisplaySize(boolean allowSlowFallbacks) {
        logicalRotation = -1;
        displaySource = "unavailable";
        DisplayMetricsInfo liveLogical = queryDisplayManagerLogicalSize();
        if (liveLogical != null) {
            logicalRotation = liveLogical.rotation;
            displaySource = "display-manager";
            return liveLogical;
        }
        if (!displayReflectionReady) {
            initDisplayControlReflection(allowSlowFallbacks);
        }
        boolean quarterTurn = isQuarterTurnRotation(queryInstallRotation());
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
                        displaySource = "active-mode";
                        return applyInstalledOrientation(resolved, quarterTurn);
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
            displaySource = "legacy-mode";
            return applyInstalledOrientation(legacyBinder, quarterTurn);
        }
        if (allowSlowFallbacks) {
            DisplayMetricsInfo sfMode = querySurfaceFlingerDumpActiveMode();
            if (sfMode != null) {
                displaySource = "sf-dump";
                return applyInstalledOrientation(sfMode, quarterTurn);
            }
            DisplayMetricsInfo drmMode = queryKernelDrmOrFbResolution();
            if (drmMode != null) {
                displaySource = "kernel";
                return applyInstalledOrientation(drmMode, quarterTurn);
            }
            displaySource = "window-size";
            return queryWindowSizeViaCmd();
        }
        return null;
    }

    static int parsePositiveSdkInt(String val) {
        if (val == null || val.isEmpty()) {
            return 0;
        }
        try {
            int parsed = Integer.parseInt(val.trim());
            return parsed > 0 ? parsed : 0;
        } catch (NumberFormatException ignored) {
            return 0;
        }
    }

    static int resolveSdkFromPropLines(Iterable<String> lines, int baseSdk) {
        int fallbackBuildSdk = 0;
        for (String line : lines) {
            if (line == null) {
                continue;
            }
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
                int parsed = parsePositiveSdkInt(val);
                if (parsed > baseSdk) {
                    return parsed;
                }
            } else if ("ro.build.version.sdk".equals(key) && fallbackBuildSdk == 0) {
                int parsed = parsePositiveSdkInt(val);
                if (parsed > 0) {
                    fallbackBuildSdk = parsed;
                }
            }
        }
        return Math.max(baseSdk, fallbackBuildSdk);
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
                        int parsed = parsePositiveSdkInt(val);
                        if (parsed > sdk) {
                            return parsed;
                        }
                    } else if ("ro.build.version.sdk".equals(key) && fallbackBuildSdk == 0) {
                        int parsed = parsePositiveSdkInt(val);
                        if (parsed > 0) {
                            fallbackBuildSdk = parsed;
                        }
                    }
                }
            } catch (Throwable ignored) {
            }
        }
        return Math.max(sdk, fallbackBuildSdk);
    }

    private static OverlayResources createTopOverlay(
            int width, int height, int layerStack, boolean isOpaque, boolean lockedOrientation) throws Exception {
        boolean tryBlast = resolveEffectiveSdkInt() >= 31;
        if (tryBlast) {
            try {
                return createTopOverlayInternal(width, height, layerStack, isOpaque, lockedOrientation, true);
            } catch (Throwable blastErr) {
                System.err.println("[SurfaceHost] BLAST unavailable, using legacy Surface buffer: " + blastErr);
            }
        }
        return createTopOverlayInternal(width, height, layerStack, isOpaque, lockedOrientation, false);
    }

    private static OverlayResources createTopOverlayInternal(
            int width, int height, int layerStack, boolean isOpaque, boolean lockedOrientation, boolean allowBlast)
            throws Exception {
        ensureTransactionMethods();
        SurfaceControl.Builder builder = new SurfaceControl.Builder()
                .setName("BootvineOverlay");
        try {
            invokeMethod(builder, "setHidden", new Class<?>[]{boolean.class}, new Object[]{false});
        } catch (Throwable ignored) {
        }

        boolean useBlast = false;
        if (allowBlast) {
            ensureBlastMethods();
            if (builderSetBlastLayerMethod != null
                    && bbqCreateSurfaceMethod != null
                    && (bbqFiveArgCtor != null || (bbqTwoArgCtor != null && bbqUpdateMethod != null))) {
                try {
                    builderSetBlastLayerMethod.invoke(builder);
                    useBlast = true;
                } catch (Throwable blastUnavailable) {
                    System.err.println("[SurfaceHost] setBLASTLayer unavailable, using legacy Surface buffer: "
                            + blastUnavailable);
                    useBlast = false;
                }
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

        SurfaceControl sc = null;
        Object bbq = null;
        Surface surface = null;
        try {
            sc = builder.build();

            IBinder displayToken = lockedOrientation ? null : queryPrimaryDisplayToken();
            if (displayToken != null && txSetDisplayLayerStackMethod != null) {
                try (SurfaceControl.Transaction dtx = new SurfaceControl.Transaction()) {
                    txSetDisplayLayerStackMethod.invoke(dtx, displayToken, layerStack);
                    applyTransaction(dtx, false);
                } catch (Throwable ignored) {
                }
            }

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

            try (SurfaceControl.Transaction tx = new SurfaceControl.Transaction()) {
                if (txSetLayerStackMethod != null) {
                    txSetLayerStackMethod.invoke(tx, sc, layerStack);
                } else if (layerStack != 0) {
                    // Stack 0 is the default stack a new layer already joins.
                    throw new NoSuchMethodException("SurfaceControl.Transaction.setLayerStack");
                }
                if (txSetLayerMethod == null) {
                    throw new NoSuchMethodException("SurfaceControl.Transaction.setLayer");
                }
                txSetLayerMethod.invoke(tx, sc, BOOTVINE_LAYER);
                if (txSetPositionMethod == null) {
                    throw new NoSuchMethodException("SurfaceControl.Transaction.setPosition");
                }
                txSetPositionMethod.invoke(tx, sc, 0f, 0f);
                if (txSetOpaqueMethod != null) {
                    try {
                        txSetOpaqueMethod.invoke(tx, sc, isOpaque);
                    } catch (Throwable ignored) {
                    }
                }
                boolean shown = false;
                if (txShowMethod != null) {
                    try {
                        txShowMethod.invoke(tx, sc);
                        shown = true;
                    } catch (Throwable ignored) {
                    }
                }
                if (!shown) {
                    tx.setVisibility(sc, true);
                }
                applyTransaction(tx, true);
            }

            return new OverlayResources(sc, bbq, surface);
        } catch (Throwable t) {
            new OverlayResources(sc, bbq, surface).destroy();
            if (t instanceof Exception) {
                throw (Exception) t;
            }
            if (t instanceof Error) {
                throw (Error) t;
            }
            throw new RuntimeException(t);
        }
    }

    private static boolean applyDisplayScaleMatrix(
            SurfaceControl sc, int srcWidth, int srcHeight, int targetWidth, int targetHeight) {
        ensureTransactionMethods();
        if (txSetMatrixMethod == null || txSetPositionMethod == null) {
            return false;
        }
        try (SurfaceControl.Transaction tx = new SurfaceControl.Transaction()) {
            float sx = (float) targetWidth / (float) srcWidth;
            float sy = (float) targetHeight / (float) srcHeight;
            txSetMatrixMethod.invoke(tx, sc, sx, 0f, 0f, sy);
            txSetPositionMethod.invoke(tx, sc, 0f, 0f);
            applyTransaction(tx, false);
            System.err.println("[SurfaceHost] display resized -> " + targetWidth + "x" + targetHeight
                    + " (scale " + sx + "x" + sy + " from " + srcWidth + "x" + srcHeight + ")");
            return true;
        } catch (Throwable t) {
            System.err.println("[SurfaceHost] setMatrix failed: " + t);
            return false;
        }
    }

    private static void resetDisplayScaleMatrix(SurfaceControl sc) {
        ensureTransactionMethods();
        if (txSetMatrixMethod == null || txSetPositionMethod == null) {
            return;
        }
        try (SurfaceControl.Transaction tx = new SurfaceControl.Transaction()) {
            txSetMatrixMethod.invoke(tx, sc, 1f, 0f, 0f, 1f);
            txSetPositionMethod.invoke(tx, sc, 0f, 0f);
            applyTransaction(tx, false);
        } catch (Throwable t) {
            System.err.println("[SurfaceHost] resetDisplayScaleMatrix failed: " + t);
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

    private static boolean isBatchableBmpChar(char ch) {
        return (ch >= 0x21 && ch <= 0x7E)
                || (ch >= 0xA0 && ch <= 0x024F)
                || (ch >= 0x2500 && ch <= 0x259F)
                || (ch >= 0x2800 && ch <= 0x28FF);
    }

    private static float measureWideGlyphWidth(
            String symbol, Paint paint, HashMap<String, Float> cache) {
        Float cached = cache.get(symbol);
        if (cached != null) {
            return cached.floatValue();
        }
        float measured = paint.measureText(symbol);
        if (cache.size() >= WIDE_WIDTH_CACHE_LIMIT) {
            cache.clear();
        }
        cache.put(symbol, measured);
        return measured;
    }

    private static final class GridLayout {
        final int width;
        final int height;
        final int cols;
        final int rows;
        final int cellW;
        final int cellH;
        final int originX;
        final int originY;
        final float baselineOffset;
        final Paint regularPaint;
        final Paint boldPaint;
        final boolean nerdSupported;

        private GridLayout(
                int width,
                int height,
                int cols,
                int rows,
                int cellW,
                int cellH,
                int originX,
                int originY,
                float baselineOffset,
                Paint regularPaint,
                Paint boldPaint,
                boolean nerdSupported) {
            this.width = width;
            this.height = height;
            this.cols = cols;
            this.rows = rows;
            this.cellW = cellW;
            this.cellH = cellH;
            this.originX = originX;
            this.originY = originY;
            this.baselineOffset = baselineOffset;
            this.regularPaint = regularPaint;
            this.boldPaint = boldPaint;
            this.nerdSupported = nerdSupported;
        }

        static GridLayout compute(
                int logicalWidth,
                int logicalHeight,
                HostOptions opts,
                Typeface regularFace,
                Typeface boldFace) {
            int padX = (opts.padX > 0) ? opts.padX : Math.max(24, logicalWidth / 36);
            int padTop = (opts.padTop > 0) ? opts.padTop : Math.max(80, logicalHeight / 25);
            int padBottom = (opts.padBottom > 0) ? opts.padBottom : Math.max(48, logicalHeight / 36);
            int availWidth = Math.max(1, logicalWidth - padX * 2);
            int availHeight = Math.max(1, logicalHeight - padTop - padBottom);

            int effectiveCols = computeEffectiveColumns(logicalWidth, logicalHeight, opts.targetColumns);
            float targetCellWidth = (float) availWidth / (float) effectiveCols;
            Paint regularPaint = new Paint(
                    Paint.ANTI_ALIAS_FLAG | Paint.SUBPIXEL_TEXT_FLAG | Paint.LINEAR_TEXT_FLAG);
            if (regularFace != null) {
                regularPaint.setTypeface(regularFace);
            }
            float textSize = Math.max(1.0f, targetCellWidth * 1.66f);
            regularPaint.setTextSize(textSize);
            float measuredAdvance = regularPaint.measureText("M");
            if (measuredAdvance > 1.0f) {
                textSize = Math.max(1.0f, textSize * (targetCellWidth / measuredAdvance));
                regularPaint.setTextSize(textSize);
            }

            float lineHeightRatio = (float) opts.lineHeightPercent / 100.0f;
            Paint.FontMetrics fm = regularPaint.getFontMetrics();
            float exactAdvance = regularPaint.measureText("M");
            int cellW = Math.max(8, Math.round(targetCellWidth));
            int cellH = Math.max(14, Math.round((fm.descent - fm.ascent) * lineHeightRatio));

            if (20 * cellH > availHeight || 44 * cellW > logicalWidth) {
                float scaleH = (20 * cellH > availHeight)
                        ? ((float) availHeight / (float) (20 * cellH))
                        : 1.0f;
                float scaleW = (44 * cellW > logicalWidth)
                        ? ((float) logicalWidth / (float) (44 * cellW))
                        : 1.0f;
                float minScale = Math.min(scaleH, scaleW);
                textSize = Math.max(1.0f, textSize * minScale);
                regularPaint.setTextScaleX(1.0f);
                regularPaint.setTextSize(textSize);
                fm = regularPaint.getFontMetrics();
                exactAdvance = regularPaint.measureText("M");
                int maxCellW = Math.max(1, logicalWidth / 44);
                int maxCellH = Math.max(1, availHeight / 20);
                cellW = Math.min(maxCellW, Math.max(1, (int) Math.floor(targetCellWidth * minScale)));
                cellH = Math.min(maxCellH, Math.max(1, (int) Math.floor((fm.descent - fm.ascent) * lineHeightRatio)));
            }
            if (exactAdvance > 0.1f && Math.abs(exactAdvance - cellW) > 0.02f) {
                regularPaint.setTextScaleX((float) cellW / exactAdvance);
            }
            float baselineOffset = -fm.ascent + (cellH - (fm.descent - fm.ascent)) * 0.5f;

            int maxCols = Math.max(1, logicalWidth / cellW);
            int maxRows = Math.max(1, availHeight / cellH);
            int cols = Math.min(maxCols, Math.max(44, availWidth / cellW));
            int rows = Math.min(maxRows, Math.max(20, availHeight / cellH));
            int originX = Math.max(0, (logicalWidth - cols * cellW) / 2);
            int maxOriginY = Math.max(0, logicalHeight - padBottom - rows * cellH);
            int originY = Math.max(0, Math.min(padTop + Math.max(0, (availHeight - rows * cellH) / 4), maxOriginY));

            boolean nerdSupported = false;
            try {
                nerdSupported = coversGlyphs(opts.nerdGlyphs, regularPaint::hasGlyph);
            } catch (Throwable ignored) {
            }

            Paint boldPaint = new Paint(regularPaint);
            if (boldFace != null) {
                boldPaint.setTypeface(boldFace);
                boldPaint.setFakeBoldText(!boldFace.isBold());
            } else {
                boldPaint.setFakeBoldText(true);
            }

            return new GridLayout(
                    logicalWidth,
                    logicalHeight,
                    cols,
                    rows,
                    cellW,
                    cellH,
                    originX,
                    originY,
                    baselineOffset,
                    regularPaint,
                    boldPaint,
                    nerdSupported);
        }
    }

    // AOSP --comp-displays reports these spaces for each physical and virtual output.
    // Only accept the selected panel and a full, origin-aligned layer stack.
    static final class BootProjection {
        private static final Pattern SPACE = Pattern.compile(
                "bounds=Rect\\(0,\\s*0,\\s*(\\d+),\\s*(\\d+)\\),\\s*"
                + "content=Rect\\(0,\\s*0,\\s*(\\d+),\\s*(\\d+)\\),\\s*"
                + "orientation=(ROTATION_(?:0|90|180|270))\\b");
        final int width, height, panelWidth, panelHeight, rotation;

        BootProjection(int width, int height, int panelWidth, int panelHeight, int rotation) {
            this.width = width;
            this.height = height;
            this.panelWidth = panelWidth;
            this.panelHeight = panelHeight;
            this.rotation = rotation;
        }

        static BootProjection parse(List<String> lines, String id) {
            if (lines == null) return null;
            boolean selected = false;
            int w = 0, h = 0;
            for (String line : lines) {
                String t = line.trim();
                if (t.startsWith("Display ")) {
                    selected = t.startsWith("Display " + id + " (physical,");
                    w = h = 0;
                } else if (selected && (t.startsWith("layerStackSpace=") || t.startsWith("displaySpace="))) {
                    Matcher m = SPACE.matcher(t);
                    if (!m.find()) return null;
                    int width, height;
                    try {
                        width = Integer.parseInt(m.group(1));
                        height = Integer.parseInt(m.group(2));
                    } catch (NumberFormatException invalid) {
                        return null;
                    }
                    if (!m.group(1).equals(m.group(3)) || !m.group(2).equals(m.group(4))
                            || width <= 0 || height <= 0 || width > 16384 || height > 16384) return null;
                    int rotation = parseRotation(m.group(5));
                    if (t.startsWith("layerStackSpace=")) {
                        if (rotation != 0) return null;
                        w = width;
                        h = height;
                    } else if (w > 0) {
                        return new BootProjection(w, h, width, height, rotation);
                    }
                }
            }
            return null;
        }

        int canvasTurns(int install, int targetLogicalRotation) {
            // SurfaceFlinger will rotate the submitted layer by 'rotation' on composition.
            int target = (Math.max(0, install) + Math.max(0, targetLogicalRotation)) & 3;
            boolean landscape = (target & 1) == 0 ? panelWidth > panelHeight : panelHeight > panelWidth;
            // The first observation requested landscape. Without a handedness hint on a
            // portrait-native panel, use the clockwise landscape reported in issue #6.
            if (!landscape) target = (target + 1) & 3;
            return (target - rotation) & 3;
        }
    }

    private static String projectionLabel(BootProjection p) {
        return p == null ? "unavailable" : p.width + "x" + p.height + " panel=" + p.panelWidth
                + "x" + p.panelHeight + " sfRot=" + p.rotation;
    }

    // A boot milestone can precede the actual display rotation. Establish the relationship
    // between the two coordinate systems while both sources are available.
    static final class ProjectionHandoff {
        private BootProjection reference;
        private int layerStack;
        private BootProjection lastPresented;
        volatile boolean usingLogicalDisplay;

        BootProjection resolve(BootProjection sample, DisplayMetricsInfo dm, int rotation,
                int install, boolean finishing) {
            usingLogicalDisplay = false;
            if (dm != null && reference != null && layerStack != dm.layerStack) {
                reference = null;
                lastPresented = null;
            }
            boolean knownRotation = rotation >= 0 && rotation <= 3 && install >= 0 && install <= 3;
            int physicalRotation = (install + rotation) & 3;
            if (knownRotation && dm != null && sample != null && sample.width == dm.width
                    && sample.height == dm.height && sample.rotation == physicalRotation) {
                reference = sample;
                layerStack = dm.layerStack;
            }
            if (finishing && reference != null && dm != null && knownRotation) {
                // Predict only the same full-screen viewport or its quarter-turn.
                // A different resolution still needs a fresh compositor sample.
                boolean swap = ((reference.rotation - physicalRotation) & 1) != 0;
                int width = swap ? reference.height : reference.width;
                int height = swap ? reference.width : reference.height;
                if (dm.width == width && dm.height == height) {
                    lastPresented = new BootProjection(width, height, reference.panelWidth,
                            reference.panelHeight, physicalRotation);
                    usingLogicalDisplay = true;
                    return lastPresented;
                }
            }
            // The last SF sample may predate the handoff once polling has stopped.
            if (finishing && dm == null && lastPresented != null) return lastPresented;
            if (sample != null) lastPresented = sample;
            return sample;
        }
    }

    private static final class ProjectionProbe {
        final String id;
        final int targetRotation;
        volatile BootProjection latest;
        volatile boolean busy;
        volatile int consecutiveMisses;
        private volatile boolean lastSampleTransient;
        long nextProbeNs;
        final ProjectionHandoff handoff = new ProjectionHandoff();
        volatile boolean finishing;

        ProjectionProbe(long physicalId, int initialLogicalRotation) {
            id = Long.toUnsignedString(physicalId);
            String property = readSystemProperty("ro.bootanim.set_orientation_" + id);
            int bootRotation = parseRotation(property);
            targetRotation = initialLogicalRotation >= 0 ? initialLogicalRotation : bootRotation;
            latest = sample();
            consecutiveMisses = latest == null ? 1 : 0;
            nextProbeNs = System.nanoTime() + 1_000_000_000L;
            System.err.println("[SurfaceHost] boot-projection test=tablet-r2 bootOrientation="
                    + property + " targetRotation=" + targetRotation + " available=" + (latest != null));
        }

        private BootProjection sample() {
            List<String> lines = runCommandWithTimeout(600L,
                    "/system/bin/dumpsys", "SurfaceFlinger", "--comp-displays");
            // A timed-out or failed dumpsys says nothing about the compositor projection.
            lastSampleTransient = lines == null;
            return BootProjection.parse(lines, id);
        }

        BootProjection poll(long now, DisplayMetricsInfo dm, int rotation, int install) {
            if (!finishing) {
                finishing = "1".equals(readSystemProperty("sys.boot_completed"))
                        || "stopped".equals(readSystemProperty("init.svc.bootanim"));
            }
            BootProjection resolved;
            synchronized (handoff) {
                resolved = handoff.resolve(latest, dm, rotation, install, finishing);
                if (handoff.usingLogicalDisplay) return resolved;
            }
            if (now >= nextProbeNs && !busy && (consecutiveMisses < 3 || latest != null)) {
                nextProbeNs = now + (latest == null ? 2_000_000_000L
                        : consecutiveMisses > 0 ? 1_500_000_000L : 750_000_000L);
                busy = true;
                Thread probe = new Thread(() -> {
                    try {
                        BootProjection result = sample();
                        if (result != null) {
                            consecutiveMisses = 0;
                            latest = result;
                        } else {
                            consecutiveMisses++;
                            // Keep the last verified projection across transient timeouts.
                            if (!lastSampleTransient && consecutiveMisses >= 2) latest = null;
                        }
                    } finally {
                        busy = false;
                    }
                }, "bootvine-projection");
                probe.setDaemon(true);
                probe.start();
            }
            return resolved;
        }

        BootProjection resolveFinishing(DisplayMetricsInfo dm, int install) {
            if (!finishing || dm == null || dm.rotation < 0) return null;
            synchronized (handoff) {
                BootProjection resolved = handoff.resolve(latest, dm, dm.rotation, install, true);
                return handoff.usingLogicalDisplay ? resolved : null;
            }
        }
    }

    static final int MAX_PACKET_CELLS = 131072;

    // Wire-header sanity check; the 32-bit cols*rows product of two u16 values can overflow.
    static boolean isValidFrameHeader(int pktCols, int pktRows, int dirtyCount) {
        long cells = (long) pktCols * (long) pktRows;
        return pktCols > 0 && pktRows > 0 && cells <= MAX_PACKET_CELLS
                && dirtyCount >= 0 && dirtyCount <= cells;
    }

    static void setBlitValues(float[] m, int turns, float w, float h, int srcW, int srcH) {
        float x = w / ((turns & 1) == 0 ? srcW : srcH);
        float y = h / ((turns & 1) == 0 ? srcH : srcW);
        Arrays.fill(m, 0f);
        m[8] = 1f;
        // Matrix rows are [scaleX, skewX, translateX] and [skewY, scaleY, translateY].
        switch (turns) {
            case 1:
                m[1] = -x;
                m[2] = w;
                m[3] = y;
                break;
            case 2:
                m[0] = -x;
                m[2] = w;
                m[4] = -y;
                m[5] = h;
                break;
            case 3:
                m[1] = x;
                m[3] = -y;
                m[5] = h;
                break;
            default:
                m[0] = x;
                m[4] = y;
        }
    }

    static DisplayMetricsInfo canvasSize(int w, int h, int mode, int turns) {
        if (mode == ORIENT_AUTO && (turns & 1) != 0) return new DisplayMetricsInfo(h, w);
        return resolveTargetLogicalSize(w, h, mode);
    }

    // Fit in the visible rectangle first. A legacy layer matrix can stretch a
    // smaller buffer to that rectangle, so convert back to buffer coordinates last.
    static boolean fitLockedFrame(float[] matrix, int turns, int srcW, int srcH,
            int bufferW, int bufferH, int visibleW, int visibleH) {
        int rotatedW = (turns & 1) == 0 ? srcW : srcH;
        int rotatedH = (turns & 1) == 0 ? srcH : srcW;
        if ((long) rotatedW * visibleH == (long) rotatedH * visibleW) {
            setBlitValues(matrix, turns, bufferW, bufferH, srcW, srcH);
            return false;
        }
        float scale = Math.min((float) visibleW / rotatedW, (float) visibleH / rotatedH);
        float w = (rotatedW * scale / visibleW) * bufferW;
        float h = (rotatedH * scale / visibleH) * bufferH;
        setBlitValues(matrix, turns, w, h, srcW, srcH);
        matrix[2] += (bufferW - w) * 0.5f;
        matrix[5] += (bufferH - h) * 0.5f;
        return true;
    }

    static boolean canUsePartialCommit(
            int turns,
            boolean layerScaled,
            boolean lockedOrientation,
            boolean needsFullBackdropClear,
            boolean resized,
            int fullCommittedFrames,
            int minDirtyRow,
            int maxDirtyRow) {
        return turns == 0
                && !layerScaled
                && !lockedOrientation
                && !needsFullBackdropClear
                && !resized
                && fullCommittedFrames >= PARTIAL_COMMIT_WARMUP_FRAMES
                && minDirtyRow >= 0
                && maxDirtyRow >= minDirtyRow;
    }

    static int[] computeDirtyPixelBounds(
            int minDirtyRow, int maxDirtyRow, int originY, int cellH, int surfaceW, int surfaceH) {
        if (minDirtyRow < 0
                || maxDirtyRow < minDirtyRow
                || cellH <= 0
                || surfaceW <= 0
                || surfaceH <= 0) {
            return null;
        }
        long rawTop = (long) originY + (long) minDirtyRow * (long) cellH - DIRTY_RECT_PAD_PX;
        long rawBottom = (long) originY + (long) (maxDirtyRow + 1) * (long) cellH + DIRTY_RECT_PAD_PX;
        int top = (int) Math.max(0L, Math.min(surfaceH, rawTop));
        int bottom = (int) Math.max(0L, Math.min(surfaceH, rawBottom));
        if (bottom <= top) {
            return null;
        }
        return new int[]{0, top, surfaceW, bottom};
    }

    static boolean isValidDirtyRectBounds(
            int left, int top, int right, int bottom, int surfaceW, int surfaceH) {
        return surfaceW > 0
                && surfaceH > 0
                && left >= 0
                && top >= 0
                && right > left
                && bottom > top
                && right <= surfaceW
                && bottom <= surfaceH;
    }

    // Store the dirty-row cache in surface orientation. A timer update then rotates
    // only the rows being painted, leaving the final software blit axis-aligned.
    static final class RasterFrame {
        final Bitmap bitmap;
        final Canvas canvas;
        final int turns;

        RasterFrame(int logicalWidth, int logicalHeight, int turns, int backdropArgb) {
            this.turns = turns;
            boolean swap = (turns & 1) != 0;
            int w = swap ? logicalHeight : logicalWidth;
            int h = swap ? logicalWidth : logicalHeight;
            bitmap = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888);
            canvas = new Canvas(bitmap);
            if (turns != 0) {
                float[] values = new float[9];
                setBlitValues(values, turns, w, h, logicalWidth, logicalHeight);
                Matrix matrix = new Matrix();
                matrix.setValues(values);
                canvas.concat(matrix);
            }
            canvas.drawColor(backdropArgb, PorterDuff.Mode.SRC);
        }
    }

    private static final class PresentationState {
        int viewportWidth;
        int viewportHeight;
        int surfaceBufWidth;
        int surfaceBufHeight;
        boolean layerScaled;
        int activeLayerStack;
        int logicalWidth;
        int logicalHeight;
        int bootTurns;
        int targetTurns;
        RasterFrame raster;
        int lastCanvasW = -1;
        int lastCanvasH = -1;
        int lastTurns = -1;
        int fullCommittedFrames = 0;
        boolean hasPresentedFrame = false;
        final LockedOrientationState lockedState;
        final Matrix blitMatrix = new Matrix();
        final float[] blitValues = new float[9];

        PresentationState(
                int viewportWidth,
                int viewportHeight,
                int activeLayerStack,
                int logicalWidth,
                int logicalHeight,
                int bootTurns,
                int targetTurns,
                RasterFrame raster,
                LockedOrientationState lockedState) {
            this.viewportWidth = viewportWidth;
            this.viewportHeight = viewportHeight;
            this.surfaceBufWidth = viewportWidth;
            this.surfaceBufHeight = viewportHeight;
            this.layerScaled = false;
            this.activeLayerStack = activeLayerStack;
            this.logicalWidth = logicalWidth;
            this.logicalHeight = logicalHeight;
            this.bootTurns = bootTurns;
            this.targetTurns = targetTurns;
            this.raster = raster;
            this.lockedState = lockedState;
        }
    }

    private static boolean resizeOverlaySurfaceLocked(
            OverlayResources overlay,
            PresentationState ps,
            int newViewW,
            int newViewH,
            int newStack) {
        if (newStack != ps.activeLayerStack && txSetLayerStackMethod != null) {
            try (SurfaceControl.Transaction stx = new SurfaceControl.Transaction()) {
                txSetLayerStackMethod.invoke(stx, overlay.surfaceControl, newStack);
                applyTransaction(stx, false);
                ps.activeLayerStack = newStack;
            } catch (Throwable ignored) {
            }
        }
        if (newViewW == ps.viewportWidth && newViewH == ps.viewportHeight) {
            return false;
        }
        if (overlay.blastBufferQueue != null) {
            ensureBlastMethods();
            try {
                if (bbqUpdateMethod == null) {
                    throw new NoSuchMethodException("BLASTBufferQueue.update");
                }
                bbqUpdateMethod.invoke(
                        overlay.blastBufferQueue,
                        overlay.surfaceControl,
                        newViewW,
                        newViewH,
                        PixelFormat.RGBA_8888);
                resetDisplayScaleMatrix(overlay.surfaceControl);
                ps.layerScaled = false;
                ps.surfaceBufWidth = newViewW;
                ps.surfaceBufHeight = newViewH;
            } catch (Throwable resizeErr) {
                System.err.println("[SurfaceHost] BLAST update fallback to setMatrix: " + resizeErr);
                ps.layerScaled = applyDisplayScaleMatrix(
                        overlay.surfaceControl,
                        ps.surfaceBufWidth,
                        ps.surfaceBufHeight,
                        newViewW,
                        newViewH);
            }
        } else {
            boolean resizedLegacyBuf = false;
            if (txSetBufferSizeMethod != null) {
                try (SurfaceControl.Transaction btx = new SurfaceControl.Transaction()) {
                    txSetBufferSizeMethod.invoke(
                            btx, overlay.surfaceControl, newViewW, newViewH);
                    applyTransaction(btx, false);
                    resetDisplayScaleMatrix(overlay.surfaceControl);
                    ps.layerScaled = false;
                    ps.surfaceBufWidth = newViewW;
                    ps.surfaceBufHeight = newViewH;
                    resizedLegacyBuf = true;
                } catch (Throwable ignored) {
                }
            }
            if (!resizedLegacyBuf) {
                ps.layerScaled = applyDisplayScaleMatrix(
                        overlay.surfaceControl,
                        ps.surfaceBufWidth,
                        ps.surfaceBufHeight,
                        newViewW,
                        newViewH);
            }
        }
        ps.viewportWidth = newViewW;
        ps.viewportHeight = newViewH;
        return true;
    }

    private static void blitFullFrameLocked(
            OverlayResources overlay,
            PresentationState ps,
            int orientationMode,
            boolean lockedOrientation,
            int backdropArgb,
            Paint bitmapPaint) {
        if (overlay.isStoppedOrDestroyed()
                || overlay.surface == null
                || !overlay.surface.isValid()
                || ps.raster == null) {
            return;
        }
        Canvas surfaceCanvas = overlay.surface.lockCanvas(null);
        if (surfaceCanvas == null) {
            return;
        }
        try {
            int w = surfaceCanvas.getWidth(), h = surfaceCanvas.getHeight();
            int visibleW = ps.layerScaled ? ps.viewportWidth : w;
            int visibleH = ps.layerScaled ? ps.viewportHeight : h;
            int desiredTurns = resolvePresentationTurns(
                    orientationMode,
                    visibleW,
                    visibleH,
                    ps.bootTurns,
                    lockedOrientation ? ps.targetTurns : -1);
            int turns = (desiredTurns - ps.raster.turns) & 3;
            if (w != ps.lastCanvasW || h != ps.lastCanvasH || turns != ps.lastTurns) {
                System.err.println("[SurfaceHost] blit canvas=" + w + "x" + h
                        + " bitmap=" + ps.raster.bitmap.getWidth() + "x" + ps.raster.bitmap.getHeight()
                        + " rasterClockwise=" + (ps.raster.turns * 90)
                        + " clockwise=" + (turns * 90));
                ps.lastCanvasW = w;
                ps.lastCanvasH = h;
                ps.lastTurns = turns;
            }
            if (lockedOrientation) {
                if (fitLockedFrame(
                        ps.blitValues,
                        turns,
                        ps.raster.bitmap.getWidth(),
                        ps.raster.bitmap.getHeight(),
                        w,
                        h,
                        visibleW,
                        visibleH)) {
                    surfaceCanvas.drawColor(backdropArgb, PorterDuff.Mode.SRC);
                }
            } else {
                setBlitValues(
                        ps.blitValues,
                        turns,
                        w,
                        h,
                        ps.raster.bitmap.getWidth(),
                        ps.raster.bitmap.getHeight());
            }
            ps.blitMatrix.setValues(ps.blitValues);
            surfaceCanvas.drawBitmap(ps.raster.bitmap, ps.blitMatrix, bitmapPaint);
            ps.fullCommittedFrames = 0;
            ps.hasPresentedFrame = true;
        } finally {
            overlay.surface.unlockCanvasAndPost(surfaceCanvas);
        }
    }

    public static void main(String[] args) {
        OverlayResources overlay = null;
        PresentationState ps = null;
        Thread displayWatchThread = null;
        final AtomicBoolean displayWatchRunning = new AtomicBoolean(true);
        boolean failed = false;
        try {
            HostOptions opts = HostOptions.parse(args);
            System.err.println("[SurfaceHost] starting, font=" + opts.fontPath
                    + " orient=" + orientationModeLabel(opts.orientationMode)
                    + " cols=" + opts.targetColumns
                    + " bgOpacity=" + opts.bgOpacityPercent
                    + " fadeMs=" + opts.fadeOutMs);

            if (Looper.getMainLooper() == null) {
                Looper.prepareMainLooper();
            }

            exemptHiddenApiPolicy();
            initSystemFontMap();
            initDisplayControlReflection(true);

            DisplayMetricsInfo liveInitial = queryActiveDisplaySize(false);
            if (liveInitial != null) {
                System.err.println("[SurfaceHost] live display="
                        + liveInitial.width + "x" + liveInitial.height
                        + " stack=" + liveInitial.layerStack);
            }
            DisplayMetricsInfo display = (liveInitial != null) ? liveInitial : queryActiveDisplaySize(true);
            if (display == null) {
                display = new DisplayMetricsInfo(FALLBACK_WIDTH, FALLBACK_HEIGHT);
                System.err.println("[SurfaceHost] falling back to display " + FALLBACK_WIDTH + "x" + FALLBACK_HEIGHT);
            }
            ProjectionProbe probe = null;
            boolean lockedOrientation = opts.orientationMode != ORIENT_AUTO;
            boolean needProjection = lockedOrientation ? !"display-manager".equals(displaySource)
                    : display.width > display.height || queryInstallRotation() > 0;
            if (needProjection
                    && cachedPrimaryDisplayId != null && resolveEffectiveSdkInt() >= 31
                    && !"1".equals(readSystemProperty("sys.boot_completed"))
                    && !"stopped".equals(readSystemProperty("init.svc.bootanim"))) {
                probe = new ProjectionProbe(cachedPrimaryDisplayId, logicalRotation);
            }
            BootProjection projection = probe == null ? null : probe.latest;
            int bootTurns = projection == null || lockedOrientation ? 0
                    : projection.canvasTurns(queryInstallRotation(), probe.targetRotation);
            LockedOrientationState lockedState = lockedOrientation
                    ? new LockedOrientationState(opts.orientationMode, queryInstallRotation())
                    : null;
            String inputState = displaySource + " " + display.width + "x" + display.height + " dmRot=" + logicalRotation;
            if (projection != null) {
                display = new DisplayMetricsInfo(
                        projection.width, projection.height, display.layerStack, display.rotation);
            }
            int viewportWidth = display.width;
            int viewportHeight = display.height;
            int activeLayerStack = display.layerStack;
            int initialTargetTurns = lockedOrientation
                    ? lockedState.resolveTurns(
                            viewportWidth, viewportHeight, projection, logicalRotation, queryInstallRotation())
                    : contentTurns(opts.orientationMode, viewportWidth, viewportHeight, bootTurns);
            int loggedInitialTurns = lockedOrientation ? initialTargetTurns : bootTurns;
            System.err.println("[SurfaceHost] input=" + inputState + " projection=" + projectionLabel(projection)
                    + " install=" + queryInstallRotation() + " canvasTurns=" + loggedInitialTurns
                    + " uptimeMs=" + android.os.SystemClock.uptimeMillis());

            DisplayMetricsInfo initialLogical =
                    canvasSize(viewportWidth, viewportHeight, opts.orientationMode, bootTurns);
            int logicalWidth = initialLogical.width;
            int logicalHeight = initialLogical.height;

            Typeface regularFace = loadMonospaceFont(opts.fontPath);
            Typeface boldFace = null;
            if (regularFace != null) {
                try {
                    boldFace = Typeface.create(regularFace, Typeface.BOLD);
                } catch (Throwable ignored) {
                }
            }

            GridLayout layout = GridLayout.compute(logicalWidth, logicalHeight, opts, regularFace, boldFace);

            Paint bgPaint = new Paint();
            bgPaint.setStyle(Paint.Style.FILL);

            final boolean isOpaque = opts.bgOpacityPercent >= 100;
            final int backdropAlpha = Math.round(255.0f * ((float) opts.bgOpacityPercent / 100.0f));
            final int backdropArgb = (backdropAlpha << 24);

            System.err.println("[SurfaceHost] viewport=" + viewportWidth + "x" + viewportHeight
                    + " logical=" + logicalWidth + "x" + logicalHeight
                    + " bootTurns=" + bootTurns
                    + " grid=" + layout.cols + "x" + layout.rows
                    + " cell=" + layout.cellW + "x" + layout.cellH
                    + " nerd=" + layout.nerdSupported
                    + " opaque=" + isOpaque);

            overlay = createTopOverlay(viewportWidth, viewportHeight, activeLayerStack, isOpaque, lockedOrientation);
            final OverlayResources hookRef = overlay;
            Runtime.getRuntime().addShutdownHook(new Thread(hookRef::destroy));

            RasterFrame initialRaster = new RasterFrame(logicalWidth, logicalHeight, initialTargetTurns, backdropArgb);
            ps = new PresentationState(
                    viewportWidth,
                    viewportHeight,
                    activeLayerStack,
                    logicalWidth,
                    logicalHeight,
                    bootTurns,
                    initialTargetTurns,
                    initialRaster,
                    lockedState);

            synchronized (overlay.lock) {
                if (!overlay.isStoppedOrDestroyed()
                        && overlay.surface != null
                        && overlay.surface.isValid()) {
                    Canvas initialSurface = overlay.surface.lockCanvas(null);
                    if (initialSurface != null) {
                        try {
                            initialSurface.drawColor(backdropArgb, PorterDuff.Mode.SRC);
                        } finally {
                            overlay.surface.unlockCanvasAndPost(initialSurface);
                        }
                    }
                }
            }
            System.err.println("[SurfaceHost] overlay active");

            final Paint bitmapPaint = new Paint(Paint.FILTER_BITMAP_FLAG);
            bitmapPaint.setXfermode(new android.graphics.PorterDuffXfermode(PorterDuff.Mode.SRC));
            if (lockedOrientation || probe != null) {
                final OverlayResources watchOverlay = overlay;
                final PresentationState watchPs = ps;
                final ProjectionProbe watchProbe = probe;
                displayWatchThread = new Thread(() -> {
                    while (displayWatchRunning.get() && !watchOverlay.isStoppedOrDestroyed()) {
                        try {
                            Thread.sleep(DISPLAY_WATCH_INTERVAL_MS);
                        } catch (InterruptedException interrupted) {
                            break;
                        }
                        if (!displayWatchRunning.get() || watchOverlay.isStoppedOrDestroyed()) {
                            break;
                        }
                        DisplayMetricsInfo dm = queryDisplayManagerLogicalSize();
                        if (dm == null || dm.rotation < 0) {
                            continue;
                        }
                        int installRot = queryInstallRotation();
                        synchronized (watchOverlay.lock) {
                            if (!displayWatchRunning.get()
                                    || watchOverlay.isStoppedOrDestroyed()
                                    || !watchPs.hasPresentedFrame
                                    || watchPs.raster == null) {
                                continue;
                            }
                            if (lockedOrientation) {
                                int newTargetTurns = watchPs.lockedState.resolveTurns(
                                        dm.width, dm.height, null, dm.rotation, installRot);
                                if (dm.width == watchPs.viewportWidth
                                        && dm.height == watchPs.viewportHeight
                                        && dm.layerStack == watchPs.activeLayerStack
                                        && newTargetTurns == watchPs.targetTurns) {
                                    continue;
                                }
                                DisplayMetricsInfo newLogical =
                                        canvasSize(dm.width, dm.height, opts.orientationMode, 0);
                                if (newLogical.width != watchPs.logicalWidth
                                        || newLogical.height != watchPs.logicalHeight) {
                                    continue;
                                }
                                System.err.println("[SurfaceHost] watch input=display-manager "
                                        + dm.width + "x" + dm.height
                                        + " dmRot=" + dm.rotation
                                        + " targetTurns=" + newTargetTurns
                                        + " lockedTarget=" + watchPs.lockedState.targetPhysicalRotation
                                        + " uptimeMs=" + android.os.SystemClock.uptimeMillis());
                                resizeOverlaySurfaceLocked(watchOverlay, watchPs, dm.width, dm.height, dm.layerStack);
                                watchPs.targetTurns = newTargetTurns;
                                blitFullFrameLocked(watchOverlay, watchPs, opts.orientationMode, true,
                                        backdropArgb, bitmapPaint);
                            } else if (watchProbe != null) {
                                BootProjection handoffProj = watchProbe.resolveFinishing(dm, installRot);
                                if (handoffProj == null) {
                                    continue;
                                }
                                int newBootTurns = handoffProj.canvasTurns(installRot, watchProbe.targetRotation);
                                if (handoffProj.width == watchPs.viewportWidth
                                        && handoffProj.height == watchPs.viewportHeight
                                        && dm.layerStack == watchPs.activeLayerStack
                                        && newBootTurns == watchPs.bootTurns) {
                                    continue;
                                }
                                DisplayMetricsInfo newLogical = canvasSize(
                                        handoffProj.width, handoffProj.height, opts.orientationMode, newBootTurns);
                                if (newLogical.width != watchPs.logicalWidth
                                        || newLogical.height != watchPs.logicalHeight) {
                                    continue;
                                }
                                System.err.println("[SurfaceHost] watch handoff input=display-manager "
                                        + dm.width + "x" + dm.height
                                        + " dmRot=" + dm.rotation
                                        + " canvasTurns=" + newBootTurns
                                        + " uptimeMs=" + android.os.SystemClock.uptimeMillis());
                                watchPs.bootTurns = newBootTurns;
                                watchPs.targetTurns = newBootTurns;
                                resizeOverlaySurfaceLocked(watchOverlay, watchPs, handoffProj.width,
                                        handoffProj.height, dm.layerStack);
                                blitFullFrameLocked(watchOverlay, watchPs, opts.orientationMode, false,
                                        backdropArgb, bitmapPaint);
                            }
                        }
                    }
                }, "bootvine-display-watch");
                displayWatchThread.setDaemon(true);
                displayWatchThread.start();
            }

            System.out.println("GRID " + layout.cols + " " + layout.rows + " " + (layout.nerdSupported ? "1" : "0"));
            System.out.flush();
            int[] lastBootState = new int[]{-1, -1};
            emitBootStateIfChanged(lastBootState);

            DataInputStream in = new DataInputStream(new BufferedInputStream(System.in, 65536));
            byte[] magicBuf = new byte[4];
            byte[] symBuf = new byte[256];
            SymbolCache symbolCache = new SymbolCache();
            HashMap<String, Float> regularWideWidthCache = new HashMap<>(64);
            HashMap<String, Float> boldWideWidthCache = new HashMap<>(64);
            char[] textRunBuf = new char[layout.cols];
            final Rect inOutDirty = new Rect();
            int totalCells = layout.cols * layout.rows;
            int[] gridFg = new int[totalCells];
            int[] gridBg = new int[totalCells];
            boolean[] gridBold = new boolean[totalCells];
            String[] gridSym = new String[totalCells];
            boolean[] cellWideContinuation = new boolean[totalCells];
            boolean[] dirtyRows = new boolean[layout.rows];
            Arrays.fill(gridBg, 0xFF000000);
            int frameCount = 0;
            long lastDisplayPollNs = 0L;
            long windowStartNs = System.nanoTime(), maxRasterNs = 0L, maxPostNs = 0L;
            int postedInWindow = 0;
            boolean awaitingGridSync = false;
            int staleGridSyncFrames = 0;

            while (true) {
                try {
                    in.readFully(magicBuf);
                } catch (EOFException eof) {
                    break;
                }
                if (magicBuf[0] != MAGIC[0] || magicBuf[1] != MAGIC[1]
                        || magicBuf[2] != MAGIC[2] || magicBuf[3] != MAGIC[3]) {
                    throw new IOException("Invalid frame magic: " + Arrays.toString(magicBuf));
                }
                int pktCols = in.readUnsignedShort();
                int pktRows = in.readUnsignedShort();
                int fullClear = in.readUnsignedByte();
                int dirtyCount = in.readInt();
                if (!isValidFrameHeader(pktCols, pktRows, dirtyCount)) {
                    throw new IOException(
                            "Invalid dirtyCount=" + dirtyCount + " for pkt " + pktCols + "x" + pktRows
                                    + " (active grid " + layout.cols + "x" + layout.rows + ")");
                }

                boolean dimsMatch = (pktCols == layout.cols && pktRows == layout.rows);
                if (dimsMatch && awaitingGridSync) {
                    // The host only knows a resize was requested; a full-clear frame proves the
                    // parent rebuilt its buffer. Coalesced A->B->A grid changes never produce one,
                    // so stop waiting after a few matching frames rather than freezing the screen.
                    if (fullClear != 0 || ++staleGridSyncFrames >= 3) {
                        awaitingGridSync = false;
                    }
                }

                boolean needsFullBackdropClear = false;
                boolean anyDirty = false;
                if (dimsMatch && fullClear != 0) {
                    Arrays.fill(gridBg, 0xFF000000);
                    Arrays.fill(gridBold, false);
                    Arrays.fill(gridSym, null);
                    Arrays.fill(cellWideContinuation, false);
                    Arrays.fill(dirtyRows, true);
                    needsFullBackdropClear = true;
                    anyDirty = true;
                }

                int cols = layout.cols;
                int rows = layout.rows;
                for (int i = 0; i < dirtyCount; i++) {
                    int col = in.readUnsignedShort();
                    int row = in.readUnsignedShort();
                    int fgR = in.readUnsignedByte();
                    int fgG = in.readUnsignedByte();
                    int fgB = in.readUnsignedByte();
                    int bgR = in.readUnsignedByte();
                    int bgG = in.readUnsignedByte();
                    int bgB = in.readUnsignedByte();
                    int cellFlags = in.readUnsignedByte();
                    int symLen = in.readUnsignedByte();
                    if (symLen > 0) {
                        in.readFully(symBuf, 0, symLen);
                    }
                    if (!dimsMatch || col >= pktCols || row >= pktRows || col >= cols || row >= rows) {
                        continue;
                    }

                    boolean isBold = (cellFlags & CELL_FLAG_BOLD) != 0;
                    boolean wireWideLead = (cellFlags & CELL_FLAG_WIDE_LEAD) != 0;
                    boolean wireSkipTrail = (cellFlags & CELL_FLAG_SKIP_TRAIL) != 0;
                    int fgRgb = 0xFF000000 | (fgR << 16) | (fgG << 8) | fgB;
                    int bgRgb = 0xFF000000 | (bgR << 16) | (bgG << 8) | bgB;
                    int idx = row * cols + col;
                    if (wireSkipTrail) {
                        cellWideContinuation[idx] = true;
                        gridSym[idx] = null;
                        gridFg[idx] = fgRgb;
                        gridBg[idx] = bgRgb;
                        gridBold[idx] = false;
                    } else {
                        if (cellWideContinuation[idx] && col > 0) {
                            gridSym[idx - 1] = null;
                        }
                        cellWideContinuation[idx] = false;
                        gridFg[idx] = fgRgb;
                        gridBg[idx] = bgRgb;
                        gridBold[idx] = isBold;
                        gridSym[idx] = symbolCache.decode(symBuf, symLen);
                        if (wireWideLead && col + 1 < cols) {
                            if (col + 2 < cols && cellWideContinuation[idx + 2]) {
                                cellWideContinuation[idx + 2] = false;
                            }
                            cellWideContinuation[idx + 1] = true;
                            gridSym[idx + 1] = null;
                        } else if (col + 1 < cols && cellWideContinuation[idx + 1]) {
                            cellWideContinuation[idx + 1] = false;
                            gridSym[idx + 1] = null;
                        }
                    }
                    dirtyRows[row] = true;
                    anyDirty = true;
                }

                if (overlay.isStoppedOrDestroyed()) {
                    break;
                }

                frameCount++;
                boolean resized = false;
                long nowPollNs = System.nanoTime();
                if (frameCount == 1 || (nowPollNs - lastDisplayPollNs) >= DISPLAY_POLL_INTERVAL_NS) {
                    lastDisplayPollNs = nowPollNs;
                    emitBootStateIfChanged(lastBootState);
                    DisplayMetricsInfo curDisplay = queryActiveDisplaySize(false);
                    boolean hasLogicalRect = curDisplay != null && "display-manager".equals(displaySource);
                    int observedDmRot = hasLogicalRect ? logicalRotation : -1;
                    int installRot = queryInstallRotation();
                    BootProjection next = probe == null || (lockedOrientation && hasLogicalRect) ? null
                            : probe.poll(nowPollNs, hasLogicalRect ? curDisplay : null, logicalRotation, installRot);
                    int nextTurns = next == null || lockedOrientation ? 0
                            : next.canvasTurns(installRot, probe.targetRotation);
                    String observed = displaySource + " " + (curDisplay == null ? "?" : curDisplay.width + "x" + curDisplay.height)
                            + " dmRot=" + logicalRotation + " handoff="
                            + (probe != null && probe.handoff.usingLogicalDisplay);
                    boolean inputChanged = !observed.equals(inputState) || !projectionLabel(next).equals(projectionLabel(projection));
                    projection = next;
                    if (next != null) {
                        curDisplay = new DisplayMetricsInfo(
                                next.width,
                                next.height,
                                curDisplay == null ? ps.activeLayerStack : curDisplay.layerStack,
                                curDisplay == null ? -1 : curDisplay.rotation);
                    }
                    int loggedTurns = nextTurns;
                    if (curDisplay != null) {
                        int newViewW = curDisplay.width;
                        int newViewH = curDisplay.height;
                        int newStack = curDisplay.layerStack;
                        synchronized (overlay.lock) {
                            if (overlay.isStoppedOrDestroyed()) {
                                break;
                            }
                            int nextTargetTurns = lockedOrientation
                                    ? ps.lockedState.resolveTurns(newViewW, newViewH, next, observedDmRot, installRot)
                                    : contentTurns(opts.orientationMode, newViewW, newViewH, nextTurns);
                            loggedTurns = lockedOrientation ? nextTargetTurns : nextTurns;
                            boolean rasterTurnsMismatch = ps.raster == null || nextTargetTurns != ps.raster.turns;
                            if (newViewW != ps.viewportWidth
                                    || newViewH != ps.viewportHeight
                                    || newStack != ps.activeLayerStack
                                    || nextTurns != ps.bootTurns
                                    || nextTargetTurns != ps.targetTurns
                                    || rasterTurnsMismatch) {
                                if (nextTurns != ps.bootTurns || nextTargetTurns != ps.targetTurns) {
                                    resized = true;
                                }
                                ps.bootTurns = nextTurns;
                                if (resizeOverlaySurfaceLocked(overlay, ps, newViewW, newViewH, newStack)) {
                                    resized = true;
                                }
                                DisplayMetricsInfo newLogical =
                                        canvasSize(ps.viewportWidth, ps.viewportHeight, opts.orientationMode, ps.bootTurns);
                                if (lockedOrientation) {
                                    ps.targetTurns = nextTargetTurns;
                                } else {
                                    ps.targetTurns = contentTurns(
                                            opts.orientationMode,
                                            ps.layerScaled ? ps.viewportWidth : ps.surfaceBufWidth,
                                            ps.layerScaled ? ps.viewportHeight : ps.surfaceBufHeight,
                                            ps.bootTurns);
                                }
                                if (ps.raster == null
                                        || newLogical.width != ps.logicalWidth
                                        || newLogical.height != ps.logicalHeight
                                        || ps.targetTurns != ps.raster.turns) {
                                    try {
                                        GridLayout newLayout = GridLayout.compute(
                                                newLogical.width, newLogical.height, opts, regularFace, boldFace);
                                        RasterFrame nextRaster = new RasterFrame(newLogical.width, newLogical.height,
                                                ps.targetTurns, backdropArgb);
                                        if (ps.raster != null) {
                                            ps.raster.bitmap.recycle();
                                        }
                                        ps.raster = nextRaster;
                                        ps.logicalWidth = newLogical.width;
                                        ps.logicalHeight = newLogical.height;
                                        regularWideWidthCache.clear();
                                        boldWideWidthCache.clear();
                                        ps.fullCommittedFrames = 0;

                                        if (newLayout.cols != layout.cols || newLayout.rows != layout.rows) {
                                            layout = newLayout;
                                            totalCells = layout.cols * layout.rows;
                                            textRunBuf = new char[layout.cols];
                                            gridFg = new int[totalCells];
                                            gridBg = new int[totalCells];
                                            gridBold = new boolean[totalCells];
                                            gridSym = new String[totalCells];
                                            cellWideContinuation = new boolean[totalCells];
                                            dirtyRows = new boolean[layout.rows];
                                            Arrays.fill(gridBg, 0xFF000000);
                                            anyDirty = false;
                                            awaitingGridSync = true;
                                            staleGridSyncFrames = 0;
                                            System.out.println("GRID " + layout.cols + " " + layout.rows
                                                    + " " + (layout.nerdSupported ? "1" : "0"));
                                            System.out.flush();
                                        } else {
                                            layout = newLayout;
                                            Arrays.fill(dirtyRows, true);
                                            needsFullBackdropClear = true;
                                            anyDirty = true;
                                        }
                                        System.err.println("[SurfaceHost] logical canvas resized -> "
                                                + ps.logicalWidth + "x" + ps.logicalHeight
                                                + " (viewport " + ps.viewportWidth + "x" + ps.viewportHeight
                                                + ", grid " + layout.cols + "x" + layout.rows + ")");
                                    } catch (Throwable layoutErr) {
                                        System.err.println("[SurfaceHost] logical canvas resize failed: " + layoutErr);
                                    }
                                }
                            }
                        }
                    }
                    if (inputChanged) {
                        System.err.println("[SurfaceHost] input=" + observed + " projection=" + projectionLabel(next)
                                + " canvasTurns=" + loggedTurns + " uptimeMs=" + android.os.SystemClock.uptimeMillis());
                        inputState = observed;
                    }
                }

                if (awaitingGridSync || (!anyDirty && !resized)) {
                    continue;
                }

                long rasterStartNs = System.nanoTime();
                long postStartNs;
                synchronized (overlay.lock) {
                    if (overlay.isStoppedOrDestroyed()
                            || overlay.surface == null
                            || !overlay.surface.isValid()
                            || ps.raster == null) {
                        break;
                    }
                    int minDirtyRow = -1;
                    int maxDirtyRow = -1;
                    if (anyDirty) {
                        Canvas offscreenCanvas = ps.raster.canvas;
                        int colsNow = layout.cols;
                        int rowsNow = layout.rows;
                        int cellW = layout.cellW;
                        int cellH = layout.cellH;
                        int originX = layout.originX;
                        int originY = layout.originY;
                        float baselineOffset = layout.baselineOffset;
                        Paint regularPaint = layout.regularPaint;
                        Paint boldPaint = layout.boldPaint;

                        offscreenCanvas.save();
                        if (needsFullBackdropClear) {
                            offscreenCanvas.drawColor(backdropArgb, PorterDuff.Mode.SRC);
                        }

                        int row = 0;
                        while (row < rowsNow) {
                            if (!dirtyRows[row]) {
                                row++;
                                continue;
                            }
                            int spanStart = row;
                            while (row < rowsNow && dirtyRows[row]) {
                                row++;
                            }
                            int spanEnd = row;
                            if (minDirtyRow < 0) {
                                minDirtyRow = spanStart;
                            }
                            maxDirtyRow = spanEnd - 1;

                            if (!needsFullBackdropClear) {
                                offscreenCanvas.save();
                                int bandTop = originY + spanStart * cellH;
                                int bandBottom = originY + spanEnd * cellH;
                                offscreenCanvas.clipRect(0, bandTop, layout.width, bandBottom);
                                offscreenCanvas.drawColor(backdropArgb, PorterDuff.Mode.SRC);
                            }

                            for (int r = spanStart; r < spanEnd; r++) {
                                int py = originY + r * cellH;
                                int rowBase = r * colsNow;
                                int col = 0;
                                while (col < colsNow) {
                                    int idx = rowBase + col;
                                    int bgColor = gridBg[idx];
                                    if (bgColor == 0xFF000000) {
                                        col++;
                                        continue;
                                    }
                                    int runStart = col;
                                    col++;
                                    if (col < colsNow
                                            && cellWideContinuation[rowBase + col]
                                            && gridBg[rowBase + col] == 0xFF000000) {
                                        col++;
                                    }
                                    while (col < colsNow) {
                                        int nextIdx = rowBase + col;
                                        if (gridBg[nextIdx] == bgColor) {
                                            col++;
                                            if (col < colsNow
                                                    && cellWideContinuation[rowBase + col]
                                                    && gridBg[rowBase + col] == 0xFF000000) {
                                                col++;
                                            }
                                        } else {
                                            break;
                                        }
                                    }
                                    bgPaint.setColor(bgColor);
                                    offscreenCanvas.drawRect(
                                            originX + runStart * cellW,
                                            py,
                                            originX + col * cellW,
                                            py + cellH,
                                            bgPaint);
                                }
                            }

                            for (int r = spanStart; r < spanEnd; r++) {
                                float baselineY = originY + r * cellH + baselineOffset;
                                int rowBase = r * colsNow;
                                int col = 0;
                                while (col < colsNow) {
                                    int idx = rowBase + col;
                                    if (cellWideContinuation[idx]) {
                                        col++;
                                        continue;
                                    }
                                    String symbol = gridSym[idx];
                                    if (symbol == null) {
                                        col++;
                                        continue;
                                    }
                                    boolean isBold = gridBold[idx];
                                    int fgColor = gridFg[idx];
                                    Paint textPaint = isBold ? boldPaint : regularPaint;
                                    textPaint.setColor(fgColor);

                                    boolean isWideLead = (col + 1 < colsNow && cellWideContinuation[idx + 1]);
                                    if (!isWideLead
                                            && symbol.length() == 1
                                            && isBatchableBmpChar(symbol.charAt(0))) {
                                        int runStart = col;
                                        int runLen = 0;
                                        while (col < colsNow) {
                                            int cIdx = rowBase + col;
                                            if (cellWideContinuation[cIdx]) {
                                                break;
                                            }
                                            String cSym = gridSym[cIdx];
                                            if (cSym == null
                                                    || cSym.length() != 1
                                                    || gridBold[cIdx] != isBold
                                                    || gridFg[cIdx] != fgColor
                                                    || (col + 1 < colsNow && cellWideContinuation[cIdx + 1])
                                                    || !isBatchableBmpChar(cSym.charAt(0))) {
                                                break;
                                            }
                                            textRunBuf[runLen++] = cSym.charAt(0);
                                            col++;
                                        }
                                        offscreenCanvas.drawText(
                                                textRunBuf,
                                                0,
                                                runLen,
                                                originX + runStart * cellW,
                                                baselineY,
                                                textPaint);
                                    } else {
                                        float drawX = originX + col * cellW;
                                        if (isWideLead) {
                                            HashMap<String, Float> widthCache =
                                                    isBold ? boldWideWidthCache : regularWideWidthCache;
                                            float glyphWidth = measureWideGlyphWidth(symbol, textPaint, widthCache);
                                            float slotWidth = cellW * 2.0f;
                                            if (glyphWidth > 0f && glyphWidth < slotWidth) {
                                                drawX += (slotWidth - glyphWidth) * 0.5f;
                                            }
                                        }
                                        offscreenCanvas.drawText(symbol, drawX, baselineY, textPaint);
                                        col += isWideLead ? 2 : 1;
                                    }
                                }
                            }

                            if (!needsFullBackdropClear) {
                                offscreenCanvas.restore();
                            }
                        }

                        offscreenCanvas.restore();
                        Arrays.fill(dirtyRows, false);
                    }

                    if (resized || needsFullBackdropClear) {
                        ps.fullCommittedFrames = 0;
                    }
                    postStartNs = System.nanoTime();
                    int predictedTurns = (ps.lastCanvasW > 0 && ps.lastCanvasH > 0)
                            ? ((resolvePresentationTurns(
                                            opts.orientationMode,
                                            ps.layerScaled ? ps.viewportWidth : ps.lastCanvasW,
                                            ps.layerScaled ? ps.viewportHeight : ps.lastCanvasH,
                                            ps.bootTurns,
                                            lockedOrientation ? ps.targetTurns : -1)
                                    - ps.raster.turns)
                                    & 3)
                            : -1;
                    int[] dirtyBounds = null;
                    if (ps.lastCanvasW > 0
                            && ps.lastCanvasH > 0
                            && ps.lastCanvasW == ps.raster.bitmap.getWidth()
                            && ps.lastCanvasH == ps.raster.bitmap.getHeight()
                            && canUsePartialCommit(
                                    predictedTurns,
                                    ps.layerScaled,
                                    lockedOrientation,
                                    needsFullBackdropClear,
                                    resized,
                                    ps.fullCommittedFrames,
                                    minDirtyRow,
                                    maxDirtyRow)) {
                        dirtyBounds = computeDirtyPixelBounds(
                                minDirtyRow,
                                maxDirtyRow,
                                layout.originY,
                                layout.cellH,
                                ps.lastCanvasW,
                                ps.lastCanvasH);
                    }

                    Canvas surfaceCanvas = null;
                    boolean usedPartialLock = false;
                    if (dirtyBounds != null) {
                        inOutDirty.set(dirtyBounds[0], dirtyBounds[1], dirtyBounds[2], dirtyBounds[3]);
                        try {
                            surfaceCanvas = overlay.surface.lockCanvas(inOutDirty);
                            usedPartialLock = (surfaceCanvas != null);
                        } catch (Throwable partialLockErr) {
                            ps.fullCommittedFrames = 0;
                            usedPartialLock = false;
                            surfaceCanvas = overlay.surface.lockCanvas(null);
                        }
                    } else {
                        surfaceCanvas = overlay.surface.lockCanvas(null);
                    }

                    if (surfaceCanvas != null) {
                        try {
                            int w = surfaceCanvas.getWidth(), h = surfaceCanvas.getHeight();
                            int visibleW = ps.layerScaled ? ps.viewportWidth : w;
                            int visibleH = ps.layerScaled ? ps.viewportHeight : h;
                            int desiredTurns = resolvePresentationTurns(
                                    opts.orientationMode,
                                    visibleW,
                                    visibleH,
                                    ps.bootTurns,
                                    lockedOrientation ? ps.targetTurns : -1);
                            int turns = (desiredTurns - ps.raster.turns) & 3;
                            if (w != ps.lastCanvasW || h != ps.lastCanvasH || turns != ps.lastTurns) {
                                System.err.println("[SurfaceHost] blit canvas=" + w + "x" + h
                                        + " bitmap=" + ps.raster.bitmap.getWidth() + "x" + ps.raster.bitmap.getHeight()
                                        + " rasterClockwise=" + (ps.raster.turns * 90)
                                        + " clockwise=" + (turns * 90));
                                ps.lastCanvasW = w;
                                ps.lastCanvasH = h;
                                ps.lastTurns = turns;
                                ps.fullCommittedFrames = 0;
                            }

                            boolean partialDrawn = false;
                            if (usedPartialLock
                                    && turns == 0
                                    && w == ps.raster.bitmap.getWidth()
                                    && h == ps.raster.bitmap.getHeight()
                                    && isValidDirtyRectBounds(
                                            inOutDirty.left, inOutDirty.top, inOutDirty.right, inOutDirty.bottom, w, h)) {
                                try {
                                    surfaceCanvas.save();
                                    try {
                                        surfaceCanvas.clipRect(inOutDirty);
                                        surfaceCanvas.drawBitmap(ps.raster.bitmap, inOutDirty, inOutDirty, bitmapPaint);
                                        partialDrawn = true;
                                    } finally {
                                        surfaceCanvas.restore();
                                    }
                                } catch (Throwable partialDrawErr) {
                                    partialDrawn = false;
                                    ps.fullCommittedFrames = 0;
                                }
                            }

                            if (!partialDrawn) {
                                if (lockedOrientation) {
                                    if (fitLockedFrame(
                                            ps.blitValues,
                                            turns,
                                            ps.raster.bitmap.getWidth(),
                                            ps.raster.bitmap.getHeight(),
                                            w,
                                            h,
                                            visibleW,
                                            visibleH)) {
                                        surfaceCanvas.drawColor(backdropArgb, PorterDuff.Mode.SRC);
                                    }
                                } else {
                                    setBlitValues(
                                            ps.blitValues,
                                            turns,
                                            w,
                                            h,
                                            ps.raster.bitmap.getWidth(),
                                            ps.raster.bitmap.getHeight());
                                }
                                ps.blitMatrix.setValues(ps.blitValues);
                                surfaceCanvas.drawBitmap(ps.raster.bitmap, ps.blitMatrix, bitmapPaint);
                                if (usedPartialLock) {
                                    ps.fullCommittedFrames = 0;
                                } else if (ps.fullCommittedFrames < PARTIAL_COMMIT_WARMUP_FRAMES) {
                                    ps.fullCommittedFrames++;
                                }
                            }
                            ps.hasPresentedFrame = true;
                        } finally {
                            overlay.surface.unlockCanvasAndPost(surfaceCanvas);
                        }
                        postedInWindow++;
                    }
                }
                long postedNs = System.nanoTime();
                maxRasterNs = Math.max(maxRasterNs, postStartNs - rasterStartNs);
                maxPostNs = Math.max(maxPostNs, postedNs - postStartNs);
                if (postedNs - windowStartNs >= 3_000_000_000L) {
                    System.err.println("[SurfaceHost] frame timing posted=" + postedInWindow
                            + " windowMs=" + (postedNs - windowStartNs) / 1_000_000L
                            + " maxRasterMs=" + maxRasterNs / 1_000_000L
                            + " maxPostMs=" + maxPostNs / 1_000_000L);
                    windowStartNs = postedNs;
                    postedInWindow = 0;
                    maxRasterNs = maxPostNs = 0L;
                }
            }
            if (ps != null && ps.hasPresentedFrame) {
                overlay.fadeOut(opts.fadeOutMs, 1.0f);
            }
            System.err.println("[SurfaceHost] exiting cleanly, frames=" + frameCount);
        } catch (Throwable err) {
            failed = true;
            System.err.println("[SurfaceHost] fatal exception:");
            err.printStackTrace(System.err);
        } finally {
            displayWatchRunning.set(false);
            if (displayWatchThread != null) {
                displayWatchThread.interrupt();
                try {
                    displayWatchThread.join(200L);
                } catch (InterruptedException ignored) {
                }
            }
            if (overlay != null) {
                overlay.destroy();
            }
            if (ps != null && ps.raster != null) {
                if (overlay != null) {
                    synchronized (overlay.lock) {
                        if (ps.raster != null) {
                            ps.raster.bitmap.recycle();
                            ps.raster = null;
                        }
                    }
                } else {
                    ps.raster.bitmap.recycle();
                    ps.raster = null;
                }
            }
        }
        System.exit(failed ? 1 : 0);
    }
}
