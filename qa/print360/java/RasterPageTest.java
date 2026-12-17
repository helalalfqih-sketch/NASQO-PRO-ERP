package com.indexesstore.nasqo_pro_erp.printing;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.zip.CRC32;

/** Headless byte-level oracles. No printer, network, Android classes or customer records. */
public final class RasterPageTest {
    private static final int INK = 0xff000000;
    private static final int WHITE = 0xffffffff;

    private interface Check { void run() throws IOException; }

    private static void reject(String token, Check test) throws IOException {
        try {
            test.run();
            throw new AssertionError("Expected " + token);
        } catch (IOException ex) {
            if (!token.equals(ex.getMessage())) throw ex;
        }
    }

    private static void check(boolean valid) {
        if (!valid) throw new AssertionError();
    }

    private static void exact(byte[] actual, Object... fields) throws IOException {
        ByteArrayOutputStream expected = new ByteArrayOutputStream();
        for (Object field : fields) {
            expected.write(field instanceof byte[] ? (byte[]) field :
                    ((String) field).getBytes(StandardCharsets.US_ASCII));
        }
        byte[] bytes = expected.toByteArray();
        if (!Arrays.equals(actual, bytes)) {
            int i = 0;
            while (i < Math.min(bytes.length, actual.length) && actual[i] == bytes[i]) i++;
            throw new AssertionError("Unexpected payload at byte " + i);
        }
    }

    private static byte[] render(RasterPage page, RasterPage.TileSource source) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        PrintControl ctrl = new PrintControl();
        page.write(out, source, ctrl, true);
        check(!ctrl.started());
        return out.toByteArray();
    }

    private static RasterPage.Media roll(String protocol, int dots) throws IOException {
        return new RasterPage.Media(protocol, "58", 203, dots, 0, 0);
    }

    private static RasterPage.Media label(String protocol) throws IOException {
        return new RasterPage.Media(protocol, "label", 203, 128, 20, 15);
    }

    private static void receipt() throws IOException {
        RasterPage page = new RasterPage(roll("escpos", 128), 128, 2);
        byte[] actual = render(page, (y, rows, p) -> {
            check(y == 0 && rows == 2);
            Arrays.fill(p, WHITE);
            p[0] = p[7] = p[8] = p[127] = p[129] = INK;
            p[2] = 0x00000000;
            p[3] = 0xffeeeeee;
            p[4] = 0x80000000;
            p[5] = 0xffa0a0a0;
        });
        byte[] image = new byte[32];
        image[0] = (byte) 0x89;
        image[1] = (byte) 0x80;
        image[15] = 0x01;
        image[16] = 0x40;
        exact(actual, new byte[]{27, 64, 29, 118, 48, 0, 16, 0, 2, 0}, image, "\n\n\n");
    }

    private static void pins() throws IOException {
        RasterPage page = new RasterPage(roll("escp", 152), 128, 25);
        check(page.media.dots == 128 && page.rows == 25);
        byte[] actual = render(page, (y, rows, p) -> {
            Arrays.fill(p, WHITE);
            for (int row : new int[]{0, 8, 15, 23}) p[row * 128] = INK;
            p[24 * 128 + 127] = INK;
        });
        byte[] first = new byte[384];
        first[0] = (byte) 0x80;
        first[1] = (byte) 0x81;
        first[2] = 0x01;
        byte[] second = new byte[384];
        second[381] = (byte) 0x80;
        byte[] cmd = {27, 42, 39, (byte) 128, 0};
        exact(actual, new byte[]{27, 64, 27, 51, 24}, cmd, first, "\r\n", cmd, second,
                "\r\n", new byte[]{27, 50});
    }

    private static String zeros(int n) {
        char[] result = new char[n];
        Arrays.fill(result, '0');
        return new String(result);
    }

    private static void labels() throws IOException {
        RasterPage.TileSource firstAndLast = (y, rows, p) -> {
            check((y == 0 && rows == 96) || (y == 96 && rows == 24));
            Arrays.fill(p, WHITE);
            p[y == 0 ? 0 : rows * 128 - 1] = INK;
        };
        RasterPage tspl = new RasterPage(label("tspl"), 128, 120);
        byte[] first = new byte[1536];
        byte[] second = new byte[384];
        Arrays.fill(first, (byte) 255);
        Arrays.fill(second, (byte) 255);
        first[0] = 0x7f;
        second[383] = (byte) 0xfe;
        exact(render(tspl, firstAndLast), "SIZE 20 mm,15 mm\r\nCLS\r\nBITMAP 0,0,16,96,0,",
                first, "\r\nBITMAP 0,96,16,24,0,", second, "\r\nPRINT 1,1\r\n");
        RasterPage zpl = new RasterPage(label("zpl"), 128, 120);
        exact(render(zpl, firstAndLast), "^XA^PW128^LL120^FO0,0^GFA,1536,1536,16,80",
                zeros(3070), "^FS^FO0,96^GFA,384,384,16,", zeros(766), "01^FS^XZ\r\n");
        RasterPage cpcl = new RasterPage(label("cpcl"), 128, 107);
        check(cpcl.top == 1 && cpcl.scale == 1);
        exact(render(cpcl, (y, rows, p) -> {
            Arrays.fill(p, WHITE);
            p[128] = p[135] = INK;
        }), "! 0 200 200 108 1\r\nPAGE-WIDTH 128\r\nEG 16 96 0 0 ", zeros(32), "81",
                zeros(3038), "\r\nEG 16 12 0 96 ", zeros(32), "81", zeros(350),
                "\r\nFORM\r\nPRINT\r\n");
    }

    private static void limits() throws IOException {
        for (int[] media : new int[][]{{58, 384, 164}, {80, 576, 227}, {112, 832, 317}}) {
            RasterPage page = new RasterPage(new RasterPage.Media("escpos", "" + media[0],
                    203, media[1], 0, 0), media[2], 842);
            check(page.rows == (int) Math.ceil(842.0 * media[1] / media[2]));
        }
        RasterPage narrow = new RasterPage(label("zpl"), 40, 120);
        check(narrow.rows == 120 && narrow.left == 44 && narrow.top == 0 && narrow.scale == 1);
        RasterPage wide = new RasterPage(label("tspl"), 256, 40);
        check(wide.rows == 120 && wide.left == 0 && wide.top == 50 && wide.scale == 0.5f);
        RasterPage a4 = new RasterPage(new RasterPage.Media("escp", "A4", 300, 2480, 0, 0), 595, 842);
        check(a4.media.dots <= 1440 && a4.rows <= 1920 && a4.rows > 1800);
        byte[] data = render(a4, (y, rows, p) -> Arrays.fill(p, WHITE));
        check(data[data.length - 1] == 12);
        reject("RASTER_PROTOCOL", () -> roll("zpl\r\nPRINT", 384));
        reject("RASTER_PROTOCOL", () -> roll("pdf", 384));
        reject("RASTER_WIDTH", () -> roll("escpos", 127));
        reject("RASTER_WIDTH", () -> roll("escpos", 385));
        reject("RASTER_WIDTH", () -> roll("escpos", 464));
        reject("RASTER_WIDTH", () -> new RasterPage.Media("cpcl", "80", 300, 576, 0, 0));
        reject("RASTER_WIDTH", () -> new RasterPage.Media("zpl", "label", 0, 128, 60, 40));
        reject("RASTER_MEDIA", () -> new RasterPage.Media("zpl", "label", 203, 128, 19, 40));
        reject("RASTER_MEDIA", () -> new RasterPage.Media("tspl", "label", 203, 128, 60, 251));
        reject("RASTER_MEDIA", () -> new RasterPage.Media("escpos", "A4", 203, 128, 0, 0));
        reject("RASTER_MEDIA", () -> label("escp"));
        reject("RASTER_LIMIT", () -> new RasterPage(roll("escpos", 128), 1, 65));
        reject("RASTER_LIMIT", () -> new RasterPage(roll("escpos", 128), Integer.MAX_VALUE, 1));
        reject("RASTER_LIMIT", () -> new RasterPage(roll("escpos", 128), 0, 1));
    }

    private static void cancellation() throws IOException {
        PrintControl control = new PrintControl();
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        RasterPage page = new RasterPage(roll("escpos", 128), 128, 8192);
        reject("CANCELLED", () -> page.write(out, (y, rows, pixels) -> {
            if (y > 0) control.cancel();
        }, control, true));
        check(out.size() == 10 + 96 * 16 && !control.started());
        out.reset();
        reject("CANCELLED", () -> page.write(out, (y, rows, pixels) -> {
            throw new AssertionError();
        }, control, true));
        check(out.size() == 0);
    }

    private static long tallRoll() throws IOException {
        // The equivalent full ARGB bitmap would exceed 40 MiB. Run this test with -Xmx16m.
        RasterPage.Media media = new RasterPage.Media("zpl", "112", 300, 1320, 0, 0);
        RasterPage page = new RasterPage(media, 1320, 8192);
        CRC32 digest = new CRC32();
        OutputStream out = new OutputStream() {
            @Override public void write(int b) { digest.update(b); }
            @Override public void write(byte[] b, int off, int len) { digest.update(b, off, len); }
        };
        int[] next = {0};
        page.write(out, (y, rows, pixels) -> {
            check(y == next[0] && rows <= 96 && pixels.length == 1320 * 96);
            Arrays.fill(pixels, WHITE);
            for (int row = 0; row < rows; row++) pixels[row * 1320 + (y + row) % 1320] = INK;
            next[0] += rows;
        }, new PrintControl(), true);
        check(next[0] == 8192 && digest.getValue() != 0);
        return digest.getValue();
    }

    public static void main(String[] args) throws Exception {
        receipt();
        pins();
        labels();
        limits();
        cancellation();
        check(tallRoll() == tallRoll());
        System.out.println("RasterPageTest PASS: 5 protocols, geometry, rejection, cancellation, 8192-row repeat");
    }
}
