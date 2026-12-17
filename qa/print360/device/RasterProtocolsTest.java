package com.indexesstore.nasqo_pro_erp.printing;

import android.app.Activity;
import android.graphics.Paint;
import android.graphics.pdf.PdfDocument;

import java.io.DataInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import org.json.JSONObject;

/** Instrumentation worker test using Android's real PDF producer and renderer, no printer I/O. */
public final class RasterProtocolsTest {
    private static void check(boolean condition) {
        if (!condition) throw new AssertionError("RasterProtocolsTest");
    }

    private static void fixture(File target, int pages, boolean oversizedLastPage) throws IOException {
        PdfDocument doc = new PdfDocument();
        try (FileOutputStream output = new FileOutputStream(target)) {
            Paint ink = new Paint();
            for (int page = 1; page <= pages; page++) {
                int width = oversizedLastPage && page == pages ? 2 : 128;
                PdfDocument.Page p = doc.startPage(new PdfDocument.PageInfo.Builder(width, 191, page).create());
                if (page == 1) p.getCanvas().drawRect(8, 88, 24, 104, ink);
                else p.getCanvas().drawRect(104, 176, 120, 184, ink);
                doc.finishPage(p);
            }
            doc.writeTo(output);
        } finally {
            doc.close();
        }
    }

    private static void verifyPages(File result) throws IOException {
        try (DataInputStream in = new DataInputStream(new FileInputStream(result))) {
            for (int page = 1; page <= 2; page++) {
                check(in.readUnsignedShort() == 0x1b40);
                for (int y : new int[]{0, 96}) {
                    int count = y == 0 ? 96 : 95;
                    check(in.readInt() == 0x1d763000);
                    check(in.readUnsignedShort() == 0x1000 && in.readUnsignedShort() == count << 8);
                    byte[] image = new byte[16 * count];
                    in.readFully(image);
                    // The first page's rectangle crosses the tile boundary. Its ink must
                    // remain continuous and must not bleed into the second page.
                    int line = y == 0 ? 92 : 99;
                    check((image[16 * (line - y) + 1] & 255) == (page == 1 ? 255 : 0));
                    if (y == 96) check((image[16 * (180 - y) + 13] & 255) == (page == 2 ? 255 : 0));
                }
            }
            check(in.read() == 10 && in.read() == 10 && in.read() == 10 && in.read() == -1);
        }
    }

    private static void reject(JSONObject p, File input, File output, PrintControl control,
                               String code) throws IOException {
        try {
            RasterProtocols.encode(p, input, output, control);
            throw new AssertionError("Expected " + code);
        } catch (IOException failure) {
            if (!code.equals(failure.getMessage())) throw failure;
        }
        check(!control.started());
    }

    public static void run(Activity activity) throws Exception {
        File input = File.createTempFile("raster-", ".pdf", activity.getNoBackupFilesDir());
        File result = File.createTempFile("raster-", ".bin", activity.getNoBackupFilesDir());
        try {
            JSONObject p = new JSONObject().put("protocol", "escpos").put("paper", "58")
                    .put("dpi", 203).put("dots", 128).put("header", "\r\n^XA^XZ");
            PrintControl control = new PrintControl();
            fixture(input, 2, false);
            RasterProtocols.encode(p, input, result, control);
            check(!control.started());
            reject(p, input, result, control, "RASTER_OUTPUT");
            verifyPages(result);
            check(result.delete());

            PrintControl stopped = new PrintControl();
            stopped.cancel();
            reject(p, input, result, stopped, "CANCELLED");
            reject(p.put("dots", "128"), input, result, control, "RASTER_PROFILE");
            reject(p.put("dots", 128.5), input, result, control, "RASTER_PROFILE");
            p.put("dots", 128);
            check(!result.exists());

            fixture(input, 2, true);
            reject(p, input, result, control, "RASTER_LIMIT");
            check(!result.exists());
            fixture(input, 49, false);
            reject(p, input, result, control, "RASTER_LIMIT");
            check(!result.exists());
            try (FileOutputStream broken = new FileOutputStream(input)) {
                broken.write(new byte[]{37, 80, 68, 70, 45});
            }
            reject(p, input, result, control, "RASTER_FAILED");
            check(!result.exists());
        } finally {
            if (input.exists()) check(input.delete());
            if (result.exists()) check(result.delete());
        }
    }
}
