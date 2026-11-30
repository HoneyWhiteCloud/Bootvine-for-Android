package bootvine;

import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.PixelFormat;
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
    private static final int TARGET_COLUMNS = 76;
    private static final int FALLBACK_WIDTH = 1080;
    private static final int FALLBACK_HEIGHT = 2376;
    private static final int DISPLAY_POLL_STRIDE = 2;
    private static final int FADE_OUT_DURATION_MS = 420;

    private static boolean displayReflectionInitialized = false;
    private static boolean dynInfoErrorLogged = false;
    private static Long cachedPrimaryDisplayId = null;
    private static Method getPhysicalDisplayIdsMethod = null;
    private static Method getPhysicalDisplayTokenMethod = null;
    private static Method getDynamicDisplayInfoMethod = null;

    private SurfaceHost() {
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

        void fadeOut(int durationMs) {
            if (destroyed.get() || surfaceControl == null) {
                return;
            }
            int stepMs = 12;
            int steps = Math.max(8, durationMs / stepMs);
            try {
                for (int i = 1; i <= steps; i++) {
                    float progress = (float) i / (float) steps;
                    float alpha = 0.5f * (1.0f + (float) Math.cos(Math.PI * progress));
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

    private static void initDisplayControlReflection() {
        if (displayReflectionInitialized) {
            return;
        }
        displayReflectionInitialized = true;
        try {
            getDynamicDisplayInfoMethod =
                    findMethod(SurfaceControl.class, "getDynamicDisplayInfo", long.class);
        } catch (Throwable t) {
            System.err.println("[SurfaceHost] getDynamicDisplayInfo unavailable: " + t);
        }
        cachedPrimaryDisplayId = queryPrimaryDisplayIdFromSurfaceFlinger();
        if (cachedPrimaryDisplayId != null && getDynamicDisplayInfoMethod != null) {
            System.err.println("[SurfaceHost] DynamicDisplayInfo ready for displayId="
                    + Long.toUnsignedString(cachedPrimaryDisplayId));
            return;
        }
        try {
            File serverLib = new File("/system/lib64/libandroid_servers.so");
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
                cachedPrimaryDisplayId = ids[0];
            }
            System.err.println("[SurfaceHost] DisplayControl reflection ready");
        } catch (Throwable t) {
            System.err.println("[SurfaceHost] DisplayControl fallback unavailable: " + t);
        }
    }

    private static IBinder queryPrimaryDisplayToken() {
        if (getPhysicalDisplayIdsMethod == null || getPhysicalDisplayTokenMethod == null) {
            return null;
        }
        try {
            long[] ids = (long[]) getPhysicalDisplayIdsMethod.invoke(null);
            if (ids != null && ids.length > 0) {
                return (IBinder) getPhysicalDisplayTokenMethod.invoke(null, ids[0]);
            }
        } catch (Throwable ignored) {
        }
        return null;
    }

    private static DisplayMetricsInfo normalizePortrait(int w, int h) {
        if (w <= 0 || h <= 0) {
            return null;
        }
        if (w > h) {
            return new DisplayMetricsInfo(h, w);
        }
        return new DisplayMetricsInfo(w, h);
    }

    private static DisplayMetricsInfo parseSizePair(String text) {
        int sep = text.indexOf('x');
        if (sep <= 0 || sep + 1 >= text.length()) {
            return null;
        }
        try {
            int w = Integer.parseInt(text.substring(0, sep).trim());
            int h = Integer.parseInt(text.substring(sep + 1).trim());
            return normalizePortrait(w, h);
        } catch (NumberFormatException ignored) {
            return null;
        }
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

    private static DisplayMetricsInfo queryActiveDisplaySize(boolean allowCmdFallback) {
        if (getDynamicDisplayInfoMethod != null) {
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
                    Object dynInfo = getDynamicDisplayInfoMethod.invoke(null, targetId.longValue());
                    if (dynInfo != null) {
                        int activeId = findField(dynInfo.getClass(), "activeDisplayModeId").getInt(dynInfo);
                        Object[] modes = (Object[]) findField(dynInfo.getClass(), "supportedDisplayModes").get(dynInfo);
                        if (modes != null && modes.length > 0) {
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
                            DisplayMetricsInfo normalized = normalizePortrait(w, h);
                            if (normalized != null) {
                                return normalized;
                            }
                        }
                    }
                } catch (Throwable dynErr) {
                    if (!dynInfoErrorLogged) {
                        dynInfoErrorLogged = true;
                        System.err.println("[SurfaceHost] DynamicDisplayInfo query error: " + dynErr);
                    }
                }
            }
        }
        if (allowCmdFallback) {
            return queryWindowSizeViaCmd();
        }
        return null;
    }

    private static OverlayResources createOpaqueTopOverlay(int width, int height) throws Exception {
        SurfaceControl.Builder builder = new SurfaceControl.Builder()
                .setName("BootvineOverlay");
        invokeMethod(builder, "setHidden", new Class<?>[]{boolean.class}, new Object[]{false});
        invokeMethod(builder, "setBLASTLayer", new Class<?>[]{}, new Object[]{});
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

        Class<?> bbqClass = Class.forName("android.graphics.BLASTBufferQueue");
        Constructor<?> bbqCtor = bbqClass.getConstructor(
                String.class, SurfaceControl.class, int.class, int.class, int.class);
        Object bbq = bbqCtor.newInstance("BootvineBBQ", sc, width, height, PixelFormat.RGBA_8888);
        Surface surface = (Surface) invokeMethod(bbq, "createSurface", new Class<?>[]{}, new Object[]{});
        if (surface == null || !surface.isValid()) {
            throw new IllegalStateException("BLASTBufferQueue.createSurface returned invalid Surface");
        }

        SurfaceControl.Transaction tx = new SurfaceControl.Transaction();
        invokeMethod(tx, "setLayerStack", new Class<?>[]{SurfaceControl.class, int.class}, new Object[]{sc, 0});
        invokeMethod(tx, "setLayer", new Class<?>[]{SurfaceControl.class, int.class}, new Object[]{sc, BOOTVINE_LAYER});
        invokeMethod(
                tx,
                "setPosition",
                new Class<?>[]{SurfaceControl.class, float.class, float.class},
                new Object[]{sc, 0f, 0f});
        invokeMethod(tx, "setOpaque", new Class<?>[]{SurfaceControl.class, boolean.class}, new Object[]{sc, true});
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

    public static void main(String[] args) {
        OverlayResources overlay = null;
        Bitmap offscreen = null;
        boolean failed = false;
        try {
            String fontPath = null;
            for (int i = 0; i < args.length; i++) {
                if ("--font".equals(args[i]) && i + 1 < args.length) {
                    fontPath = args[i + 1];
                    i++;
                }
            }
            System.err.println("[SurfaceHost] starting, font=" + fontPath);

            if (Looper.getMainLooper() == null) {
                Looper.prepareMainLooper();
            }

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

            Typeface regularFace = loadMonospaceFont(fontPath);
            Typeface boldFace = null;
            if (regularFace != null) {
                try {
                    boldFace = Typeface.create(regularFace, Typeface.BOLD);
                } catch (Throwable ignored) {
                }
            }

            int padX = Math.max(24, baseWidth / 36);
            int padTop = Math.max(80, baseHeight / 25);
            int padBottom = Math.max(48, baseHeight / 36);
            int usableWidth = Math.max(320, baseWidth - padX * 2);
            int usableHeight = Math.max(480, baseHeight - padTop - padBottom);

            float targetCellWidth = (float) usableWidth / (float) TARGET_COLUMNS;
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

            Paint.FontMetrics fm = regularPaint.getFontMetrics();
            int cellW = Math.max(8, Math.round(regularPaint.measureText("M")));
            int cellH = Math.max(14, Math.round((fm.descent - fm.ascent) * 1.04f));
            float baselineOffset = -fm.ascent + (cellH - (fm.descent - fm.ascent)) * 0.5f;

            int cols = Math.max(48, usableWidth / cellW);
            int rows = Math.max(24, usableHeight / cellH);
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

            System.err.println("[SurfaceHost] base=" + baseWidth + "x" + baseHeight
                    + " grid=" + cols + "x" + rows
                    + " cell=" + cellW + "x" + cellH
                    + " nerd=" + nerdSupported
                    + " typeface=" + (regularFace != null));

            overlay = createOpaqueTopOverlay(baseWidth, baseHeight);
            final OverlayResources hookRef = overlay;
            Runtime.getRuntime().addShutdownHook(new Thread(hookRef::destroy));

            offscreen = Bitmap.createBitmap(baseWidth, baseHeight, Bitmap.Config.ARGB_8888);
            Canvas offscreenCanvas = new Canvas(offscreen);
            offscreenCanvas.drawColor(0xFF000000);

            Canvas initialSurface = overlay.surface.lockCanvas(null);
            initialSurface.drawColor(0xFF000000);
            overlay.surface.unlockCanvasAndPost(initialSurface);
            System.err.println("[SurfaceHost] BLAST overlay active");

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
                    }
                }

                offscreenCanvas.save();
                if (renderWidth != baseWidth || renderHeight != baseHeight) {
                    offscreenCanvas.scale(
                            (float) renderWidth / (float) baseWidth,
                            (float) renderHeight / (float) baseHeight);
                }
                offscreenCanvas.drawColor(0xFF000000);
                for (int row = 0; row < rows; row++) {
                    int py = originY + row * cellH;
                    int rowBase = row * cols;
                    for (int col = 0; col < cols; col++) {
                        int bgColor = gridBg[rowBase + col];
                        if (bgColor != 0xFF000000) {
                            int px = originX + col * cellW;
                            bgPaint.setColor(bgColor);
                            offscreenCanvas.drawRect(px, py, px + cellW, py + cellH, bgPaint);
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
                            offscreenCanvas.drawText(symbol, px, baselineY, textPaint);
                        }
                    }
                }
                offscreenCanvas.restore();

                Canvas surfaceCanvas = overlay.surface.lockCanvas(null);
                int surfW = surfaceCanvas.getWidth();
                int surfH = surfaceCanvas.getHeight();
                if (surfW == offscreen.getWidth() && surfH == offscreen.getHeight()) {
                    surfaceCanvas.drawBitmap(offscreen, 0f, 0f, null);
                } else {
                    surfaceCanvas.drawBitmap(offscreen, null, new Rect(0, 0, surfW, surfH), bitmapPaint);
                }
                overlay.surface.unlockCanvasAndPost(surfaceCanvas);
            }
            if (frameCount > 0) {
                overlay.fadeOut(FADE_OUT_DURATION_MS);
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
