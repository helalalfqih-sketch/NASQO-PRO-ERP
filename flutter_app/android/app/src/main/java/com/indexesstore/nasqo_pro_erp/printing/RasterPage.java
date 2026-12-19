package com.indexesstore.nasqo_pro_erp.printing;

import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;

/** One PDF page on a configured print head. All command arguments are validated integers. */
final class RasterPage {
    // Multiple of 24 for ESC/P. Even the widest supported tile fits one ZPL ^GF field.
    static final int TILE_ROWS = 96;
    private static final byte[] HEX = "0123456789ABCDEF".getBytes(StandardCharsets.US_ASCII);

    static final class Media {
        final String protocol, cutMode;
        final int dpi, dots, widthMm, heightMm, density, feedLines;
        final boolean sheet, label, compatibilityMode, cashDrawer;

        Media(String protocol, String paper, int dpi, int dots, int width, int height) throws IOException {
            this(protocol, paper, dpi, dots, width, height, "auto", 200, 3, false, false);
        }

        Media(String protocol, String paper, int dpi, int dots, int width, int height,
              String cutMode, int density, int feedLines, boolean compatibilityMode, boolean cashDrawer) throws IOException {
            this.protocol = protocol;
            this.cutMode = "manual".equals(cutMode) ? "manual" : "auto";
            this.density = Math.max(120, Math.min(240, density));
            this.feedLines = Math.max(0, Math.min(10, feedLines));
            this.compatibilityMode = compatibilityMode;
            this.cashDrawer = cashDrawer;
            this.dpi = dpi;
            label = "label".equals(paper);
            sheet = "A4".equals(paper) || "A5".equals(paper);
            switch (paper) {
                case "58": widthMm = 58; heightMm = 0; break;
                case "80": widthMm = 80; heightMm = 0; break;
                case "112": widthMm = 112; heightMm = 0; break;
                case "A4": widthMm = 210; heightMm = 297; break;
                case "A5": widthMm = 148; heightMm = 210; break;
                case "label":
                    if (width < 20 || width > 112 || height < 15 || height > 250) {
                        throw new IOException("RASTER_MEDIA");
                    }
                    widthMm = width;
                    heightMm = height;
                    break;
                default: throw new IOException("RASTER_MEDIA");
            }
            if ((dpi != 203 && dpi != 300) || dots < 128 || dots > 2496 || dots % 8 != 0
                    || dots * 254 > widthMm * dpi * 10) throw new IOException("RASTER_WIDTH");
            switch (protocol) {
                case "escpos":
                    if (sheet || label) throw new IOException("RASTER_MEDIA");
                    break;
                case "escp":
                    if (label) throw new IOException("RASTER_MEDIA");
                    // Epson ESC * 39 is 180 x 180 dpi. Retain the physical width cap.
                    dots = dots * 180 / dpi;
                    if (sheet) dots = Math.min(dots, (int) ((widthMm - 16) * 180 / 25.4));
                    dots -= dots % 8;
                    break;
                case "cpcl":
                    // Zebra mobile CPCL uses a 200/200 session at 203 dpi.
                    if (dpi != 203 || dots > 832) throw new IOException("RASTER_WIDTH");
                    if (sheet) throw new IOException("RASTER_MEDIA");
                    break;
                case "zpl":
                case "tspl":
                    if (sheet) throw new IOException("RASTER_MEDIA");
                    break;
                default: throw new IOException("RASTER_PROTOCOL");
            }
            this.dots = dots;
        }
    }

    interface TileSource {
        void read(int y, int rows, int[] pixels) throws IOException;
    }

    final Media media;
    final int rows;
    final float scale, left, top;

    RasterPage(Media media, int pointsWide, int pointsHigh) throws IOException {
        if (pointsWide < 1 || pointsHigh < 1 || pointsWide > 14400 || pointsHigh > 14400) {
            throw new IOException("RASTER_LIMIT");
        }
        this.media = media;
        boolean cpcl = "cpcl".equals(media.protocol);
        int skip = cpcl ? 1 : 0; // CPCL reserves the top scan line.
        double factor = (double) media.dots / pointsWide;
        if (media.label) {
            // CPCL requires 1/16 inch of clearance from the next registration mark.
            rows = (int) Math.round(media.heightMm * media.dpi / 25.4) - (cpcl ? 12 : 0);
            factor = Math.min(factor, (double) (rows - skip) / pointsHigh);
        } else {
            // Integer ceiling prevents an exact-fit page gaining an extra pin band from rounding.
            int height = (pointsHigh * media.dots + pointsWide - 1) / pointsWide;
            if (media.sheet) {
                // Keep a complete last pin band within the printable sheet area.
                int available = (int) ((media.heightMm - 24) * 180 / 25.4);
                height = Math.min(height, available - available % 24);
                factor = Math.min(factor, (double) height / pointsHigh);
            }
            rows = height + skip;
        }
        if (rows > 8192) throw new IOException("RASTER_LIMIT");
        scale = (float) factor;
        left = (float) ((media.dots - pointsWide * factor) / 2);
        top = skip + (media.label ? (float) ((rows - skip - pointsHigh * factor) / 2) : 0);
    }

    void write(OutputStream out, TileSource source, PrintControl control, boolean last) throws IOException {
        control.check();
        begin(out);
        int width = media.dots;
        int tileStep = media.compatibilityMode ? 24 : TILE_ROWS;
        int[] pixels = new int[width * tileStep];
        byte[] bits = new byte[pixels.length / 8];
        boolean pins = "escp".equals(media.protocol);
        int threshold = media.density;
        // 4x4 Bayer ordered dither matrix for crisp logos/shading without
        // degrading sharp black Arabic text, rules, QR codes or barcodes.
        final int[] bayer4 = {
            16, 144,  48, 176,
            208,  80, 240, 112,
             64, 192,  32, 160,
            255, 128, 224,  96
        };
        for (int y = 0; y < rows; y += tileStep) {
            control.check();
            int count = Math.min(tileStep, rows - y);
            source.read(y, count, pixels);
            control.check();
            Arrays.fill(bits, (byte) 0);
            for (int row = 0; row < count; row++) {
                int by = ((y + row) & 3) << 2;
                for (int x = 0; x < width; x++) {
                    int pixel = pixels[row * width + x];
                    int alpha = pixel >>> 24;
                    if (alpha < 16) continue;
                    int luma = (299 * ((pixel >>> 16) & 255) + 587 * ((pixel >>> 8) & 255)
                            + 114 * (pixel & 255)) / 1000;
                    // Composite over white paper background.
                    int comp = 255 - ((255 - luma) * alpha) / 255;
                    boolean dark;
                    if (comp <= threshold) {
                        // Solid thermal black for text, rules, QR & barcodes.
                        dark = true;
                    } else if (comp >= 236) {
                        // Clean white background without speckle.
                        dark = false;
                    } else {
                        // Ordered Bayer dithering for logo grayscales.
                        dark = comp < bayer4[by | (x & 3)];
                    }
                    if (!dark) continue;
                    if (pins) {
                        int column = (row / 24) * width + x;
                        bits[column * 3 + (row % 24) / 8] |= (byte) (0x80 >>> (row % 8));
                    } else {
                        bits[(row * width + x) / 8] |= (byte) (0x80 >>> (x % 8));
                    }
                }
            }
            writeTile(out, bits, y, count);
        }
        control.check();
        switch (media.protocol) {
            case "escpos":
                if (last) {
                    if (media.feedLines > 0) {
                        byte[] feeds = new byte[media.feedLines];
                        Arrays.fill(feeds, (byte) '\n');
                        out.write(feeds);
                    }
                    if ("auto".equals(media.cutMode)) {
                        // ESC/POS GS V 66 0 — standard partial cut.
                        out.write(new byte[]{29, 'V', 66, 0});
                    }
                    if (media.cashDrawer) {
                        // ESC/POS ESC p 0 25 250 — drawer kick ONLY when explicitly enabled.
                        out.write(new byte[]{27, 'p', 0, 25, (byte) 250});
                    }
                }
                break;
            case "escp":
                out.write(new byte[]{27, '2'});
                if (media.sheet) out.write('\f');
                break;
            case "tspl": ascii(out, "PRINT 1,1\r\n"); break;
            case "zpl": ascii(out, "^XZ\r\n"); break;
            case "cpcl": ascii(out, media.label ? "FORM\r\nPRINT\r\n" : "PRINT\r\n"); break;
        }
    }

    private void begin(OutputStream out) throws IOException {
        switch (media.protocol) {
            case "escpos": out.write(new byte[]{27, '@'}); break;
            case "escp": out.write(new byte[]{27, '@', 27, '3', 24}); break; // 24/180 inch
            case "tspl":
                int length = media.label ? media.heightMm : (int) Math.ceil(rows * 25.4 / media.dpi);
                ascii(out, "SIZE " + media.widthMm + " mm," + length + " mm\r\nCLS\r\n");
                break;
            case "zpl": ascii(out, "^XA^PW" + media.dots + "^LL" + rows); break;
            case "cpcl": ascii(out, "! 0 200 200 " + rows + " 1\r\nPAGE-WIDTH " + media.dots + "\r\n"); break;
        }
    }

    private void writeTile(OutputStream out, byte[] bits, int y, int count) throws IOException {
        int stride = media.dots / 8;
        int length = count * stride;
        switch (media.protocol) {
            case "escpos": // GS v 0, normal scale. Each command advances by exactly count rows.
                out.write(new byte[]{29, 'v', '0', 0});
                littleEndian(out, stride);
                littleEndian(out, count);
                out.write(bits, 0, length);
                break;
            case "escp":
                for (int row = 0; row < count; row += 24) {
                    out.write(new byte[]{27, '*', 39});
                    littleEndian(out, media.dots);
                    out.write(bits, row * stride, media.dots * 3);
                    out.write('\r');
                    if (!media.sheet || y + row + 24 < rows) out.write('\n');
                }
                break;
            case "tspl":
                ascii(out, "BITMAP 0," + y + "," + stride + "," + count + ",0,");
                // TSPL BITMAP overwrite mode has inverse polarity, 0 prints black.
                for (int i = 0; i < length; i++) bits[i] = (byte) ~bits[i];
                out.write(bits, 0, length);
                ascii(out, "\r\n");
                break;
            case "zpl":
                ascii(out, "^FO0," + y + "^GFA," + length + "," + length + "," + stride + ",");
                hex(out, bits, length);
                ascii(out, "^FS");
                break;
            case "cpcl":
                ascii(out, "EG " + stride + " " + count + " 0 " + y + " ");
                hex(out, bits, length);
                ascii(out, "\r\n");
                break;
        }
    }

    private static void ascii(OutputStream out, String text) throws IOException {
        out.write(text.getBytes(StandardCharsets.US_ASCII));
    }

    private static void littleEndian(OutputStream out, int value) throws IOException {
        out.write(value & 255);
        out.write(value >>> 8);
    }

    private static void hex(OutputStream out, byte[] bits, int length) throws IOException {
        byte[] data = new byte[2 * length];
        for (int i = 0; i < length; i++) {
            data[i * 2] = HEX[(bits[i] & 255) >>> 4];
            data[i * 2 + 1] = HEX[bits[i] & 15];
        }
        out.write(data);
    }
}
