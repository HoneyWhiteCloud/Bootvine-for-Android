package bootvine;

import java.util.List;

/** Host JVM regression checks for the tablet boot sequence and Canvas mapping. */
public final class BootProjectionTest {
    private static String space(String key, int width, int height, int degrees) {
        String rect = "Rect(0, 0, " + width + ", " + height + ")";
        return key + "=ProjectionSpace{bounds=" + rect + ", content=" + rect
                + ", orientation=ROTATION_" + degrees + "}";
    }

    private static void check(boolean value, String message) {
        if (!value) throw new AssertionError(message);
    }

    private static void checkCorners(int turns, int w, int h, int[][] expected) {
        float[] m = new float[9];
        SurfaceHost.setBlitValues(m, turns, w, h, 3200, 2136);
        int[][] src = {{0, 0}, {3200, 0}, {3200, 2136}, {0, 2136}};
        for (int i = 0; i < 4; i++) {
            float x = m[0] * src[i][0] + m[1] * src[i][1] + m[2];
            float y = m[3] * src[i][0] + m[4] * src[i][1] + m[5];
            check(Math.abs(x - expected[i][0]) < 0.001f && Math.abs(y - expected[i][1]) < 0.001f,
                    "turn " + turns + " misplaced corner " + i);
        }
    }

    private static void checkLockedDisplay(int mode, int viewportW, int viewportH,
            int bufferW, int bufferH, boolean layerScaled, int expectTurns) {
        for (int reportedTurns = 0; reportedTurns < 4; reportedTurns++) {
            var logical = SurfaceHost.canvasSize(viewportW, viewportH, mode, reportedTurns);
            boolean landscape = mode == SurfaceHost.ORIENT_LANDSCAPE;
            check(logical.width == (landscape ? 3200 : 2136) && logical.height == (landscape ? 2136 : 3200),
                    "locked grid changed with reported rotation");
            int cached = SurfaceHost.contentTurns(mode, viewportW, viewportH, reportedTurns);
            int visibleW = layerScaled ? viewportW : bufferW, visibleH = layerScaled ? viewportH : bufferH;
            int wanted = SurfaceHost.contentTurns(mode, visibleW, visibleH, reportedTurns);
            check(wanted == expectTurns, "incorrect locked presentation");
            int remaining = (wanted - cached) & 3;
            float[] m = new float[9];
            boolean bars = SurfaceHost.fitLockedFrame(m, remaining, viewportW, viewportH,
                    bufferW, bufferH, visibleW, visibleH);
            check(!bars, "a width/height swap should still fill the panel");
            float xScale = (float) visibleW / bufferW, yScale = (float) visibleH / bufferH;
            check(Math.abs(Math.hypot(m[0] * xScale, m[3] * yScale) - 1) < 0.001
                    && Math.abs(Math.hypot(m[1] * xScale, m[4] * yScale) - 1) < 0.001,
                    "locked presentation stretched the glyphs");
        }
    }

    public static void main(String[] args) {
        var options = SurfaceHost.HostOptions.parse(new String[]{"--nerd-glyphs", "f00c,e0b0,ee06,f04e1"});
        var glyphs = List.of("\uf00c", "\ue0b0", "\uee06", new String(Character.toChars(0xf04e1)));
        check(SurfaceHost.coversGlyphs(options.nerdGlyphs, glyphs::contains), "complete glyph tier");
        check(!SurfaceHost.coversGlyphs(options.nerdGlyphs, glyphs.subList(0, 3)::contains),
                "one missing icon must disable the entire Nerd Font tier");
        for (String invalid : new String[]{null, "", "f00c,", "xyz", "d800", "110000"}) {
            check(!SurfaceHost.coversGlyphs(invalid, s -> true), "reject invalid code points");
        }
        String header = "Display 42 (physical, \"Built-in Screen\")";
        String portraitStack = space("layerStackSpace", 2136, 3200, 0);
        String landscapePanel = space("displaySpace", 3200, 2136, 270);
        var sideways = SurfaceHost.BootProjection.parse(List.of(
                "Display 7 (virtual, \"mirror\")", space("layerStackSpace", 100, 100, 0),
                header, portraitStack, landscapePanel), "42");
        check(sideways != null && sideways.width == 2136 && sideways.height == 3200,
                "select primary layer stack");
        check(sideways.canvasTurns(0, 0) == 1, "counteract observed left turn");
        var normal = SurfaceHost.BootProjection.parse(List.of(header,
                space("layerStackSpace", 3200, 2136, 0), space("displaySpace", 3200, 2136, 0)), "42");
        check(normal != null && normal.canvasTurns(0, 0) == 0, "remove correction on handoff");
        check(normal.canvasTurns(2, 0) == 2, "keep inverse mounting angle");
        check(sideways.canvasTurns(3, 1) == 1, "combine installation and logical rotation once");
        check(SurfaceHost.BootProjection.parse(List.of(header, portraitStack, landscapePanel), "7") == null,
                "ignore other displays");
        // A portrait-native panel counteracts nothing at rest and still reaches landscape content.
        var portraitNative = new SurfaceHost.BootProjection(2136, 3200, 2136, 3200, 0);
        check(portraitNative.canvasTurns(0, 0) == 1, "portrait-native panel without rotation");
        check(portraitNative.canvasTurns(0, 1) == 1, "portrait-native panel with a landscape target");
        check(SurfaceHost.BootProjection.parse(List.of(header, space("layerStackSpace", 2136, 3200, 90),
                landscapePanel), "42") == null, "layer stack must be unrotated");
        check(SurfaceHost.BootProjection.parse(List.of(header, space("layerStackSpace", 16385, 3200, 0),
                space("displaySpace", 16385, 3200, 0)), "42") == null, "reject oversized stack");
        check(SurfaceHost.BootProjection.parse(List.of(header, space("layerStackSpace", 16384, 3200, 0),
                space("displaySpace", 16384, 3200, 0)), "42") != null, "accept the 16384 bound");
        check(SurfaceHost.BootProjection.parse(List.of(header, space("layerStackSpace", 0, 3200, 0),
                space("displaySpace", 0, 3200, 0)), "42") == null, "reject empty stack");
        // BVF1 header validation must not be fooled by 32-bit overflow or empty grids.
        check(SurfaceHost.isValidFrameHeader(68, 45, 0), "empty diff");
        check(SurfaceHost.isValidFrameHeader(68, 45, 68 * 45), "full diff");
        check(!SurfaceHost.isValidFrameHeader(68, 45, 68 * 45 + 1), "more cells than the grid");
        check(!SurfaceHost.isValidFrameHeader(68, 45, -1), "negative dirty count");
        check(!SurfaceHost.isValidFrameHeader(0, 45, 0), "zero columns");
        check(!SurfaceHost.isValidFrameHeader(68, 0, 0), "zero rows");
        check(!SurfaceHost.isValidFrameHeader(65535, 65535, 1), "u16 product overflows int");
        check(!SurfaceHost.isValidFrameHeader(65535, 65535, 0), "oversized grid with no cells");
        check(SurfaceHost.isValidFrameHeader(512, 256, 0), "largest accepted grid");
        check(!SurfaceHost.isValidFrameHeader(513, 256, 0), "one past the largest grid");
        check(SurfaceHost.BootProjection.parse(List.of(header, portraitStack.replace("content=Rect(0",
                "content=Rect(5"), landscapePanel), "42") == null, "reject offset projection");
        check(SurfaceHost.BootProjection.parse(List.of(header, portraitStack), "42") == null,
                "reject incomplete dump");
        // Xiaomi Pad 8 R1 trace. Both milestones fired while the display was still portrait.
        var handoff = new SurfaceHost.ProjectionHandoff();
        var portrait = new SurfaceHost.DisplayMetricsInfo(2136, 3200);
        var landscape = new SurfaceHost.DisplayMetricsInfo(3200, 2136);
        check(handoff.resolve(sideways, portrait, 0, 3, false) == sideways, "17.502s calibration");
        var during = handoff.resolve(null, portrait, 0, 3, true);
        check(handoff.usingLogicalDisplay && during.canvasTurns(3, -1) == 1
                && during.height == 3200, "31.536s keep landscape content");
        var after = handoff.resolve(sideways, landscape, 1, 3, true);
        check(handoff.usingLogicalDisplay && after.canvasTurns(3, -1) == 0
                && after.width == 3200, "32.314s handoff with stale compositor sample");
        check(handoff.resolve(sideways, null, -1, 3, true) == after, "hold on missing DM");
        check(handoff.resolve(null, new SurfaceHost.DisplayMetricsInfo(800, 600),
                1, 3, true) == null, "different resolution needs fresh evidence");
        check(handoff.resolve(null, new SurfaceHost.DisplayMetricsInfo(3200, 2136, 1),
                1, 3, true) == null, "different layer stack cannot reuse calibration");
        check(new SurfaceHost.ProjectionHandoff().resolve(null, portrait, 0, 3, true) == null,
                "no prediction without matching SF and DM observations");

        checkCorners(0, 3200, 2136, new int[][] {{0,0}, {3200,0}, {3200,2136}, {0,2136}});
        checkCorners(1, 2136, 3200, new int[][] {{2136,0}, {2136,3200}, {0,3200}, {0,0}});
        checkCorners(2, 3200, 2136, new int[][] {{3200,2136}, {0,2136}, {0,0}, {3200,0}});
        checkCorners(3, 2136, 3200, new int[][] {{0,3200}, {0,0}, {2136,0}, {2136,3200}});
        checkCorners(1, 1068, 1600, new int[][] {{1068,0}, {1068,1600}, {0,1600}, {0,0}});
        int landscapeMode = SurfaceHost.ORIENT_LANDSCAPE, portraitMode = SurfaceHost.ORIENT_PORTRAIT;
        checkLockedDisplay(landscapeMode, 2136, 3200, 2136, 3200, false, 1);
        checkLockedDisplay(landscapeMode, 3200, 2136, 2136, 3200, false, 1);
        checkLockedDisplay(landscapeMode, 2136, 3200, 3200, 2136, false, 0);
        checkLockedDisplay(portraitMode, 3200, 2136, 3200, 2136, false, 1);
        checkLockedDisplay(portraitMode, 3200, 2136, 2136, 3200, false, 0);
        checkLockedDisplay(portraitMode, 2136, 3200, 3200, 2136, false, 1);
        checkLockedDisplay(landscapeMode, 2136, 3200, 3200, 2136, true, 1);
        checkLockedDisplay(portraitMode, 3200, 2136, 2136, 3200, true, 1);
        check(SurfaceHost.contentTurns(portraitMode, 1200, 1200, 3) == 0, "square buffer");
        check(SurfaceHost.contentTurns(SurfaceHost.ORIENT_AUTO, 2136, 3200, 3) == 3, "auto projection");
        float[] fit = new float[9];
        check(SurfaceHost.fitLockedFrame(fit, 0, 1600, 900, 1200, 900, 1200, 900)
                && fit[0] == 0.75f && fit[4] == 0.75f && fit[5] == 112.5f, "center changed aspect ratio");

        // Dirty-rect partial commit bounds and warmup gate checks.
        int[] midBounds = SurfaceHost.computeDirtyPixelBounds(10, 10, 100, 40, 1080, 2376);
        check(midBounds != null && midBounds[0] == 0 && midBounds[1] == 498
                && midBounds[2] == 1080 && midBounds[3] == 542, "single row dirty rect with 2px pad");
        int[] spanBounds = SurfaceHost.computeDirtyPixelBounds(2, 5, 80, 36, 1080, 2376);
        check(spanBounds != null && spanBounds[0] == 0 && spanBounds[1] == 150
                && spanBounds[2] == 1080 && spanBounds[3] == 298, "multi row dirty rect span");
        int[] clampedTop = SurfaceHost.computeDirtyPixelBounds(0, 0, 0, 40, 1080, 2376);
        check(clampedTop != null && clampedTop[1] == 0 && clampedTop[3] == 42, "clamp top dirty bound to 0");
        int[] clampedBottom = SurfaceHost.computeDirtyPixelBounds(9, 9, 0, 40, 1080, 400);
        check(clampedBottom != null && clampedBottom[1] == 358 && clampedBottom[3] == 400,
                "clamp bottom dirty bound to surface height");
        check(SurfaceHost.computeDirtyPixelBounds(-1, 0, 0, 40, 1080, 400) == null, "reject negative row");
        check(SurfaceHost.computeDirtyPixelBounds(3, 2, 0, 40, 1080, 400) == null, "reject inverted row range");
        check(SurfaceHost.computeDirtyPixelBounds(0, 0, 402, 40, 1080, 400) == null, "reject out-of-surface dirty rect");
        check(SurfaceHost.computeDirtyPixelBounds(0, 0, 0, 0, 1080, 400) == null, "reject zero cellH");

        for (int warmup = 0; warmup < SurfaceHost.PARTIAL_COMMIT_WARMUP_FRAMES; warmup++) {
            check(!SurfaceHost.canUsePartialCommit(0, false, false, false, false, warmup, 0, 0),
                    "must hold full commits during warmup frame " + warmup);
        }
        check(SurfaceHost.canUsePartialCommit(0, false, false, false, false, 4, 0, 0),
                "partial commit enabled after 4 full frames");
        check(SurfaceHost.canUsePartialCommit(0, false, false, false, false, 5, 1, 3),
                "partial commit enabled past warmup");
        check(!SurfaceHost.canUsePartialCommit(1, false, false, false, false, 4, 0, 0), "disqualify non-zero turns");
        check(!SurfaceHost.canUsePartialCommit(0, true, false, false, false, 4, 0, 0), "disqualify layerScaled");
        check(!SurfaceHost.canUsePartialCommit(0, false, true, false, false, 4, 0, 0), "disqualify lockedOrientation");
        check(!SurfaceHost.canUsePartialCommit(0, false, false, true, false, 4, 0, 0), "disqualify fullClear");
        check(!SurfaceHost.canUsePartialCommit(0, false, false, false, true, 4, 0, 0), "disqualify resized");
        check(!SurfaceHost.canUsePartialCommit(0, false, false, false, false, 4, -1, 0), "disqualify empty dirty rows");

        check(SurfaceHost.isValidDirtyRectBounds(0, 10, 1080, 50, 1080, 2376), "valid partial rect");
        check(SurfaceHost.isValidDirtyRectBounds(0, 0, 1080, 2376, 1080, 2376), "valid full rect");
        check(!SurfaceHost.isValidDirtyRectBounds(0, 10, 1080, 10, 1080, 2376), "reject empty rect");
        check(!SurfaceHost.isValidDirtyRectBounds(-1, 0, 1080, 100, 1080, 2376), "reject negative left");
        check(!SurfaceHost.isValidDirtyRectBounds(0, 0, 1081, 100, 1080, 2376), "reject overflowing right");
        check(!SurfaceHost.isValidDirtyRectBounds(0, 0, 1080, 2377, 1080, 2376), "reject overflowing bottom");

        // Boot state helpers for SurfaceHost STATE emission.
        check(SurfaceHost.isBootCompletedState("1", "", ""), "sys.boot_completed=1");
        check(SurfaceHost.isBootCompletedState("0", "1", "1"), "dev.bootcomplete && bootanim exit");
        check(!SurfaceHost.isBootCompletedState("0", "1", "0"), "dev.bootcomplete alone insufficient");
        check(SurfaceHost.isBootanimExitedState("stopped", ""), "init.svc.bootanim=stopped");
        check(SurfaceHost.isBootanimExitedState("running", "1"), "service.bootanim.exit=1");
        check(!SurfaceHost.isBootanimExitedState("running", "0"), "bootanim still running");

        // 1. Exact replay of Xiaomi Pad 8 diagnostic log (install=3, ORIENT_PORTRAIT).
        var padPortrait = new SurfaceHost.LockedOrientationState(portraitMode, 3);
        int tStage1Portrait = padPortrait.resolveTurns(2136, 3200, sideways, -1, 3);
        check(tStage1Portrait == 0 && ((tStage1Portrait + sideways.rotation) & 3) == 3,
                "Pad 8 Stage 1 portrait should align to physical rot 3");
        int[] expectedPadPortraitTurns = {0, 3, 2, 1};
        for (int dmRot = 0; dmRot < 4; dmRot++) {
            int w = (dmRot & 1) == 0 ? 2136 : 3200;
            int h = (dmRot & 1) == 0 ? 3200 : 2136;
            int turns = padPortrait.resolveTurns(w, h, null, dmRot, 3);
            int sfRot = (3 + dmRot) & 3;
            check(turns == expectedPadPortraitTurns[dmRot],
                    "Pad 8 portrait dmRot=" + dmRot + " expected turns=" + expectedPadPortraitTurns[dmRot]
                            + " got=" + turns);
            check(((turns + sfRot) & 3) == 3,
                    "Pad 8 portrait physical rot drifted at dmRot=" + dmRot);
        }

        // 2. Xiaomi Pad 8 (install=3, ORIENT_LANDSCAPE) across all 4 dmRot values.
        var padLandscape = new SurfaceHost.LockedOrientationState(landscapeMode, 3);
        int tStage1Landscape = padLandscape.resolveTurns(2136, 3200, sideways, -1, 3);
        check(tStage1Landscape == 1 && ((tStage1Landscape + sideways.rotation) & 3) == 0,
                "Pad 8 Stage 1 landscape should align to physical rot 0");
        int[] expectedPadLandscapeTurns = {1, 0, 3, 2};
        for (int dmRot = 0; dmRot < 4; dmRot++) {
            int w = (dmRot & 1) == 0 ? 2136 : 3200;
            int h = (dmRot & 1) == 0 ? 3200 : 2136;
            int turns = padLandscape.resolveTurns(w, h, null, dmRot, 3);
            int sfRot = (3 + dmRot) & 3;
            check(turns == expectedPadLandscapeTurns[dmRot],
                    "Pad 8 landscape dmRot=" + dmRot + " got=" + turns);
            check(((turns + sfRot) & 3) == 0,
                    "Pad 8 landscape physical rot drifted at dmRot=" + dmRot);
        }

        // 3. Tablet with install=1 (ROTATION_90), portrait & landscape across dmRot=0..3.
        var install1Proj = new SurfaceHost.BootProjection(2136, 3200, 3200, 2136, 1);
        var tab1Portrait = new SurfaceHost.LockedOrientationState(portraitMode, 1);
        int tTab1P0 = tab1Portrait.resolveTurns(2136, 3200, install1Proj, -1, 1);
        int expectedTab1PortraitPhys = (tTab1P0 + 1) & 3;
        for (int dmRot = 0; dmRot < 4; dmRot++) {
            int w = (dmRot & 1) == 0 ? 2136 : 3200;
            int h = (dmRot & 1) == 0 ? 3200 : 2136;
            int turns = tab1Portrait.resolveTurns(w, h, null, dmRot, 1);
            check(((turns + ((1 + dmRot) & 3)) & 3) == expectedTab1PortraitPhys,
                    "install=1 portrait drifted at dmRot=" + dmRot);
        }
        var tab1Landscape = new SurfaceHost.LockedOrientationState(landscapeMode, 1);
        int tTab1L0 = tab1Landscape.resolveTurns(2136, 3200, install1Proj, -1, 1);
        int expectedTab1LandscapePhys = (tTab1L0 + 1) & 3;
        for (int dmRot = 0; dmRot < 4; dmRot++) {
            int w = (dmRot & 1) == 0 ? 2136 : 3200;
            int h = (dmRot & 1) == 0 ? 3200 : 2136;
            int turns = tab1Landscape.resolveTurns(w, h, null, dmRot, 1);
            check(((turns + ((1 + dmRot) & 3)) & 3) == expectedTab1LandscapePhys,
                    "install=1 landscape drifted at dmRot=" + dmRot);
        }

        // 4. Standard portrait phone (install=0, 1080x2376), portrait & landscape across dmRot=0..3.
        var phonePortrait = new SurfaceHost.LockedOrientationState(portraitMode, 0);
        int[] expectedPhonePortrait = {0, 3, 2, 1};
        for (int dmRot = 0; dmRot < 4; dmRot++) {
            int w = (dmRot & 1) == 0 ? 1080 : 2376;
            int h = (dmRot & 1) == 0 ? 2376 : 1080;
            int turns = phonePortrait.resolveTurns(w, h, null, dmRot, 0);
            check(turns == expectedPhonePortrait[dmRot],
                    "phone portrait dmRot=" + dmRot + " expected=" + expectedPhonePortrait[dmRot] + " got=" + turns);
            check(((turns + dmRot) & 3) == 0, "phone portrait physical rot drifted at dmRot=" + dmRot);
        }
        var phonePortraitStartRotated = new SurfaceHost.LockedOrientationState(portraitMode, 0);
        check(phonePortraitStartRotated.resolveTurns(2376, 1080, null, 1, 0) == 3,
                "phone portrait starting in live preview dmRot=1 should anchor to natural portrait");
        check(phonePortraitStartRotated.resolveTurns(1080, 2376, null, 0, 0) == 0,
                "phone portrait returning to dmRot=0 should require 0 turns");
        var phoneLandscape = new SurfaceHost.LockedOrientationState(landscapeMode, 0);
        int phoneLandTarget = -1;
        for (int dmRot = 0; dmRot < 4; dmRot++) {
            int w = (dmRot & 1) == 0 ? 1080 : 2376;
            int h = (dmRot & 1) == 0 ? 2376 : 1080;
            int turns = phoneLandscape.resolveTurns(w, h, null, dmRot, 0);
            int phys = (turns + dmRot) & 3;
            if (phoneLandTarget < 0) phoneLandTarget = phys;
            check(phys == phoneLandTarget, "phone landscape drifted at dmRot=" + dmRot);
        }

        // 5. Unknown install=-1 calibrated from Stage 1 projection + dmRot=0.
        var unknownInstallState = new SurfaceHost.LockedOrientationState(portraitMode, -1);
        check(unknownInstallState.resolveTurns(2136, 3200, sideways, -1, -1) == 0,
                "unknown install Stage 1 should use projection rotation");
        check(unknownInstallState.resolveTurns(2136, 3200, null, 0, -1) == 0
                && unknownInstallState.effectiveInstall == 3,
                "unknown install should calibrate effectiveInstall=3 when DM arrives at dmRot=0");
        check(unknownInstallState.resolveTurns(3200, 2136, null, 1, -1) == 3,
                "calibrated install=3 should give turns=3 at dmRot=1");

        // 6. resolvePresentationTurns parity guard, stale buffer handling, and fitLockedFrame with 180/270 turns.
        check(SurfaceHost.resolvePresentationTurns(portraitMode, 3200, 2136, 0, 3) == 3,
                "preserve 270-degree locked turns when buffer is landscape");
        check(SurfaceHost.resolvePresentationTurns(portraitMode, 2136, 3200, 0, 2) == 2,
                "preserve 180-degree locked turns when buffer is portrait");
        check(SurfaceHost.resolvePresentationTurns(portraitMode, 2136, 3200, 0, 3) == 0,
                "stale portrait buffer parity guard should fall back safely to even parity");
        for (int turns : new int[]{2, 3}) {
            boolean swap = (turns & 1) != 0;
            int srcW = 2136, srcH = 3200;
            int bufW = swap ? 3200 : 2136;
            int bufH = swap ? 2136 : 3200;
            float[] m = new float[9];
            boolean bars = SurfaceHost.fitLockedFrame(m, turns, srcW, srcH, bufW, bufH, bufW, bufH);
            check(!bars, "fitLockedFrame should fill panel without bars for turns=" + turns);
            check(Math.abs(Math.hypot(m[0], m[3]) - 1.0) < 0.001
                    && Math.abs(Math.hypot(m[1], m[4]) - 1.0) < 0.001,
                    "fitLockedFrame should preserve 1:1 glyph aspect for turns=" + turns);
        }

        // 7. Malformed SDK lines in build.prop must not abort parsing subsequent valid SDK properties.
        check(SurfaceHost.parsePositiveSdkInt("36") == 36, "parse valid positive SDK");
        check(SurfaceHost.parsePositiveSdkInt("REL") == 0, "parse non-numeric SDK safely");
        check(SurfaceHost.parsePositiveSdkInt("-5") == 0, "reject negative SDK");
        check(SurfaceHost.resolveSdkFromPropLines(List.of(
                "# comment",
                "ro.build.version.sdk=not_an_int",
                "ro.system.build.version.sdk=bad_value",
                "ro.system.build.version.sdk=36"), 29) == 36,
                "later valid ro.system.build.version.sdk should still be parsed");
        check(SurfaceHost.resolveSdkFromPropLines(List.of(
                "ro.system.build.version.sdk=REL",
                "ro.build.version.sdk=35"), 30) == 35,
                "valid ro.build.version.sdk should survive earlier malformed line");

        System.out.println("BootProjectionTest passed");
    }
}
