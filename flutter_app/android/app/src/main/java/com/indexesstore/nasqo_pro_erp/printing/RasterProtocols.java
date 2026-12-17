package com.indexesstore.nasqo_pro_erp.printing;

import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.Matrix;
import android.graphics.Rect;
import android.graphics.pdf.PdfRenderer;
import android.os.ParcelFileDescriptor;

import java.io.BufferedOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import org.json.JSONObject;

/** Worker-only conversion of a private, staged PDF into a temporary transport payload. */
public final class RasterProtocols {
    private static final int MAX_BYTES = 16 * 1024 * 1024;
    private static final int MAX_PAGES = 48;
    // At most 15 MB of hex graphic data, leaving room for the bounded page and tile headers.
    private static final int MAX_PIXELS = 60_000_000;

    private RasterProtocols() {}

    public static void validate(JSONObject profile) throws IOException {
        media(profile);
    }

    static RasterPage.Media media(JSONObject profile) throws IOException {
        Object protocol = profile.opt("protocol");
        Object paper = profile.opt("paper");
        if (!(protocol instanceof String) || !(paper instanceof String)) {
            throw new IOException("RASTER_PROFILE");
        }
        boolean label = "label".equals(paper);
        String cutMode = profile.optString("cutMode", "auto");
        int density = profile.optInt("density", 200);
        int feedLines = profile.optInt("feedLines", 3);
        boolean compat = profile.optBoolean("compatibilityMode", false);
        // Never open cash drawer during discovery, test-page, or calibration jobs.
        boolean cashDrawer = profile.optBoolean("cashDrawer", false) && !profile.optBoolean("_suppressDrawer", false);
        return new RasterPage.Media((String) protocol, (String) paper,
                integer(profile, "dpi"), integer(profile, "dots"),
                label ? integer(profile, "widthMm") : 0, label ? integer(profile, "heightMm") : 0,
                cutMode, density, feedLines, compat, cashDrawer);
    }

    private static int integer(JSONObject profile, String key) throws IOException {
        Object value = profile.opt(key);
        if (!(value instanceof Number)) throw new IOException("RASTER_PROFILE");
        Number number = (Number) value;
        if (number.doubleValue() != number.intValue()) throw new IOException("RASTER_PROFILE");
        return number.intValue();
    }

    /** The spool owns both paths. A fresh, empty output is required for every attempt. */
    public static void encode(JSONObject profile, File pdf, File output, PrintControl ctrl) throws IOException {
        ctrl.check();
        RasterPage.Media media = media(profile);
        if (!pdf.isFile() || pdf.length() < 1 || pdf.length() > MAX_BYTES) throw new IOException("RASTER_LIMIT");
        if (output.exists() && (!output.isFile() || output.length() != 0)) throw new IOException("RASTER_OUTPUT");
        boolean done = false;
        try {
            try (ParcelFileDescriptor fd = ParcelFileDescriptor.open(pdf, ParcelFileDescriptor.MODE_READ_ONLY);
                 PdfRenderer renderer = new PdfRenderer(fd);
                 OutputStream out = new BufferedOutputStream(new FileOutputStream(output))) {
                write(renderer, media, out, ctrl);
            }
            ctrl.check();
            if (output.length() < 1 || output.length() > MAX_BYTES) throw new IOException("RASTER_LIMIT");
            done = true;
        } catch (IOException | RuntimeException error) {
            ctrl.check();
            if ("RASTER_LIMIT".equals(error.getMessage())) throw new IOException("RASTER_LIMIT");
            throw new IOException("RASTER_FAILED");
        } finally {
            // The spool also sweeps any orphaned .bin files at startup after process death.
            if (!done && output.exists() && !output.delete()) throw new IOException("STORAGE");
        }
    }

    private static void write(PdfRenderer pdf, RasterPage.Media media, OutputStream out,
                              PrintControl ctrl) throws IOException {
        int pages = pdf.getPageCount();
        if (pages < 1 || pages > MAX_PAGES) throw new IOException("RASTER_LIMIT");
        int remaining = MAX_PIXELS;
        Bitmap tile = Bitmap.createBitmap(media.dots, RasterPage.TILE_ROWS, Bitmap.Config.ARGB_8888);
        try {
            Matrix matrix = new Matrix();
            Rect clip = new Rect();
            for (int i = 0; i < pages; i++) {
                ctrl.check();
                try (PdfRenderer.Page page = pdf.openPage(i)) {
                    RasterPage target = new RasterPage(media, page.getWidth(), page.getHeight());
                    remaining -= media.dots * target.rows;
                    if (remaining < 0) throw new IOException("RASTER_LIMIT");
                    target.write(out, (y, rows, pixels) -> {
                        tile.eraseColor(Color.WHITE);
                        matrix.setScale(target.scale, target.scale);
                        matrix.postTranslate(target.left, target.top - y);
                        clip.set(0, 0, media.dots, rows);
                        page.render(tile, clip, matrix, PdfRenderer.Page.RENDER_MODE_FOR_PRINT);
                        tile.getPixels(pixels, 0, media.dots, 0, 0, media.dots, rows);
                    }, ctrl, i == pages - 1);
                }
            }
        } finally {
            tile.recycle();
        }
    }
}
