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

    public static void main(String[] args) {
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
        System.out.println("BootProjectionTest passed");
    }
}
