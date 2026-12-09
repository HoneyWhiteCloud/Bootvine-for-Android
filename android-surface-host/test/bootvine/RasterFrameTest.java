package bootvine;

import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Matrix;
import android.graphics.Paint;
import android.graphics.PorterDuff;
import android.graphics.PorterDuffXfermode;

/** Run on Android to exercise the software Canvas used during boot. */
public final class RasterFrameTest {
    private static final int WIDTH = 3200;
    private static final int HEIGHT = 2136;

    private static void paintRow(Canvas canvas, int width, int row, int color) {
        canvas.save();
        canvas.clipRect(0, row, width, row + 1);
        canvas.drawColor(color, PorterDuff.Mode.SRC);
        canvas.restore();
    }

    private static void checkRotation(int turns) {
        int w = 9, h = 6;
        var frame = new SurfaceHost.RasterFrame(w, h, turns, Color.TRANSPARENT);
        paintRow(frame.canvas, w, 2, Color.RED);
        paintRow(frame.canvas, w, 4, Color.GREEN);
        paintRow(frame.canvas, w, 2, Color.TRANSPARENT);
        for (int y = 0; y < h; y++) {
            for (int x = 0; x < w; x++) {
                int px = turns == 1 ? h - 1 - y : turns == 2 ? w - 1 - x : turns == 3 ? y : x;
                int py = turns == 1 ? x : turns == 2 ? h - 1 - y : turns == 3 ? w - 1 - x : y;
                if (frame.bitmap.getPixel(px, py) != (y == 4 ? Color.GREEN : Color.TRANSPARENT)) {
                    throw new AssertionError("Dirty row misplaced at turn " + turns);
                }
            }
        }
        frame.bitmap.recycle();
    }

    // Compare the former full-frame rotation with the oriented dirty-row cache.
    private static long timeBlits(boolean orientedCache) {
        var frame = new SurfaceHost.RasterFrame(WIDTH, HEIGHT, orientedCache ? 1 : 0, Color.BLACK);
        Bitmap output = Bitmap.createBitmap(HEIGHT, WIDTH, Bitmap.Config.ARGB_8888);
        Canvas surface = new Canvas(output);
        float[] values = new float[9];
        SurfaceHost.setBlitValues(values, orientedCache ? 0 : 1, HEIGHT, WIDTH,
                frame.bitmap.getWidth(), frame.bitmap.getHeight());
        Matrix matrix = new Matrix();
        matrix.setValues(values);
        Paint paint = new Paint(Paint.FILTER_BITMAP_FLAG);
        paint.setXfermode(new PorterDuffXfermode(PorterDuff.Mode.SRC));
        long start = 0L;
        for (int i = 0; i < 36; i++) {
            if (i == 6) start = System.nanoTime();
            paintRow(frame.canvas, WIDTH, i, Color.RED);
            surface.drawBitmap(frame.bitmap, matrix, paint);
        }
        long elapsed = System.nanoTime() - start;
        if (output.getPixel(HEIGHT - 1 - 35, 0) != Color.RED) throw new AssertionError("Lost row");
        output.recycle();
        frame.bitmap.recycle();
        return elapsed / 30_000L; // microseconds per timed update
    }

    public static void main(String[] args) {
        for (int turns = 0; turns < 4; turns++) checkRotation(turns);
        System.out.println("RasterFrameTest passed");
        if (args.length == 1 && "--bench".equals(args[0])) {
            System.out.println("3200x2136 software Canvas mean us/update, full rotation="
                    + timeBlits(false) + ", oriented cache=" + timeBlits(true));
        }
    }
}
