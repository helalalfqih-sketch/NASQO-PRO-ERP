package com.indexesstore.nasqo_pro_erp.printing;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Paint;
import android.graphics.RectF;
import android.graphics.drawable.Drawable;
import android.graphics.pdf.PdfDocument;

import com.indexesstore.nasqo_pro_erp.printing.ReceiptLayout.Block;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileNotFoundException;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;

import static com.indexesstore.nasqo_pro_erp.printing.ReceiptLayout.space;
import static com.indexesstore.nasqo_pro_erp.printing.ReceiptLayout.stack;
import static com.indexesstore.nasqo_pro_erp.printing.ReceiptLayout.text;

/** Offline PDF presentation only. The caller owns the snapshot, spool path and delivery decision. */
public final class ReceiptRenderer {
    private final Context context;

    public ReceiptRenderer(Context ctx) {
        context = ctx.getApplicationContext();
    }

    public void render(JSONObject profile, JSONObject doc, File target, PrintControl ctrl) throws Exception {
        ctrl.check();
        PdfDocument pdf = new PdfDocument();
        boolean opened = false, complete = false;
        try {
            new Document(profile, doc, pdf, ctrl).compose();
            ctrl.check();
            try (FileOutputStream file = new FileOutputStream(target)) {
                opened = true;
                PdfStream bounded = new PdfStream(file, ctrl);
                pdf.writeTo(bounded);
                if (bounded.failure != null) throw bounded.failure;
                if (bounded.bytes == 0) throw new IOException("RENDER");
            }
            ctrl.check();
            complete = true;
        } finally {
            if (opened && !complete) target.delete();
            pdf.close();
        }
    }

    /** Also record failures explicitly in case the native PDF writer consumes an I/O exception. */
    private static final class PdfStream extends OutputStream {
        private final FileOutputStream file;
        private final PrintControl ctrl;
        private IOException failure;
        private int bytes;

        PdfStream(FileOutputStream file, PrintControl ctrl) {
            this.file = file;
            this.ctrl = ctrl;
        }

        @Override public void write(int b) { write(new byte[] { (byte) b }, 0, 1); }

        @Override public void write(byte[] data, int offset, int count) {
            if (failure != null) return;
            try {
                ctrl.check();
                if (count > PrintFiles.MAX_PDF - bytes) throw new IOException("SIZE");
                file.write(data, offset, count);
                bytes += count;
            } catch (IOException e) {
                failure = e;
            }
        }
    }

    private static int points(int mm) { return Math.round(mm * 72f / 25.4f); }

    private static String value(JSONObject source, String key) throws IOException {
        if (source.isNull(key)) return "";
        Object raw = source.opt(key);
        if (!(raw instanceof String)) throw new IOException("RENDER");
        String result = (String) raw;
        if (result.length() > ("details".equals(key) ? 32768 : 2048)) throw new IOException("SIZE");
        return result;
    }

    private Block logo(float width, float size) throws IOException {
        float inset = (width - size) / 2f;
        try (InputStream input = context.getAssets().open("flutter_assets/assets/branding/nasqo_logo.png")) {
            BitmapFactory.Options options = new BitmapFactory.Options();
            options.inSampleSize = 2;
            Bitmap bitmap = BitmapFactory.decodeStream(input, null, options);
            if (bitmap == null) throw new IOException("RENDER");
            return new Block(size, (canvas, x, y) -> canvas.drawBitmap(bitmap, null,
                    new RectF(x + inset, y, x + inset + size, y + size), new Paint(Paint.FILTER_BITMAP_FLAG)));
        } catch (FileNotFoundException missingAsset) {
            Drawable icon = context.getApplicationInfo().loadIcon(context.getPackageManager()).mutate();
            return new Block(size, (canvas, x, y) -> {
                int left = Math.round(x + inset);
                int top = Math.round(y);
                icon.setBounds(left, top, left + (int) size, top + (int) size);
                icon.draw(canvas);
            });
        }
    }

    private enum Field { TEXT, NUMBER, TOTAL }

    private final class Document {
        private final JSONObject profile, doc;
        private final ReceiptLayout page;
        private final int pageWidth, pageHeight;
        private final boolean label;
        private final String kind, number, currency, code;
        private final float body, width;

        Document(JSONObject profile, JSONObject doc, PdfDocument pdf, PrintControl ctrl) throws IOException {
            this.profile = profile;
            this.doc = doc;
            kind = value(doc, "kind");
            number = value(doc, "number");
            currency = value(doc, "currency");
            String payload = value(doc, "code");
            code = payload.isEmpty() ? number : payload;
            String paper = profile.optString("paper");
            boolean labelPaper = "label".equals(paper);
            boolean roll = false;
            switch (paper) {
                case "A4": pageWidth = 595; pageHeight = 842; break;
                case "A5": pageWidth = 420; pageHeight = 595; break;
                case "58": case "80": case "112":
                    roll = true;
                    // Calibrate PDF page width 1:1 to physical printable head dots
                    // (384 / 512 / 576 / 832 dots) so preview matches paper output.
                    int calDots = profile.optInt("dots", 0);
                    int calDpi = profile.optInt("dpi", 203);
                    if (calDots >= 128 && (calDpi == 203 || calDpi == 300)) {
                        pageWidth = Math.max(96, Math.round(calDots * 72f / calDpi));
                    } else {
                        pageWidth = points(Integer.parseInt(paper));
                    }
                    pageHeight = 842;
                    break;
                case "label":
                    int w = profile.optInt("widthMm");
                    int h = profile.optInt("heightMm");
                    if (w < 20 || w > 112 || h < 15 || h > 250) throw new IOException("PAPER");
                    pageWidth = points(w);
                    pageHeight = points(h);
                    break;
                default: throw new IOException("PAPER");
            }
            label = "label".equals(kind) || (labelPaper && "test".equals(kind));
            if (!label && labelPaper) throw new IOException("PAPER");
            page = new ReceiptLayout(pdf, ctrl, pageWidth, pageHeight, roll, labelPaper);
            width = page.width;
            float baseBody = roll ? (pageWidth <= 150 ? 8.5f : pageWidth <= 190 ? 9.0f : 9.5f) : 10.5f;
            float fontScale = (float) Math.max(0.8, Math.min(1.4, profile.optDouble("fontScale", 1.0)));
            body = baseBody * fontScale;
        }

        void compose() throws IOException {
            if (label) {
                label();
            } else {
                receipt();
            }
            page.flush(true);
        }

        private String title() throws IOException {
            String title = value(doc, "title");
            String fallback;
            switch (kind) {
                case "sale": fallback = "فاتورة مبيعات"; break;
                case "purchase": fallback = "فاتورة مشتريات"; break;
                case "return": fallback = "مرتجع"; break;
                case "voucher": fallback = "سند"; break;
                case "statement": fallback = "كشف حساب"; break;
                case "label": fallback = ""; break;
                case "test": fallback = "اختبار الطباعة"; break;
                default: throw new IOException("UNSUPPORTED");
            }
            return title.isEmpty() ? fallback : title;
        }

        private String amount() throws IOException {
            String total = value(doc, "total");
            if (total.isEmpty()) return "";
            return currency.isEmpty() ? total : "\u2066" + total + "\u2069 " + currency;
        }

        private Block centered(String value, float size, boolean bold) {
            return text(value, width, size, bold, true);
        }

        private Block field(String caption, String displayed, Field type) throws IOException {
            if (displayed.isEmpty()) return space(0);
            float labelWidth = width * .28f;
            Block key = text(caption, labelWidth, body, true, false);
            boolean strong = type == Field.TOTAL;
            float size = strong ? body + 2 : body;
            float available = width - labelWidth - 4;
            Block content = type == Field.TEXT ? text(displayed, available, size, false, true)
                    : ReceiptLayout.singleLine(displayed, available, size, strong);
            if (content == null) {
                content = ReceiptLayout.singleLine(displayed, width, size, strong);
                if (content == null) throw new IOException("SIZE");
                return stack(text(caption, width, body, true, false), content);
            }
            return sideBySide(content, key, width - labelWidth);
        }

        private Block sideBySide(Block left, Block right, float rightOffset) {
            float height = Math.max(left.height, right.height);
            return new Block(height, (canvas, x, y) -> {
                left.draw.at(canvas, x, y + (height - left.height) / 2);
                right.draw.at(canvas, x + rightOffset, y + (height - right.height) / 2);
            });
        }

        private boolean hasSymbol() { return !"none".equals(profile.optString("code", "none")); }

        private Block symbol(float availableWidth, float maxHeight) throws IOException {
            if (!hasSymbol()) return space(0);
            ReceiptBarcode symbol = new ReceiptBarcode(profile, code, pageWidth, pageHeight,
                    availableWidth, maxHeight);
            float inset = (availableWidth - symbol.width()) / 2;
            return new Block(symbol.height(), (canvas, x, y) -> symbol.draw(canvas, x + inset, y));
        }

        private void label() throws IOException {
            boolean qr = "qr".equals(profile.optString("code"));
            boolean split = width >= 90 && qr;
            float limit = Math.min(65, pageHeight - 6);
            float left = split ? Math.min(width * .4f, limit) : 0;
            float column = split ? width - left - 2 : width;
            Block brand = profile.optBoolean("logo") ? logo(column, 17) : space(0);
            String name = title();
            if (name.isEmpty() && code.isEmpty()) throw new IOException("RENDER");
            Block bars = qr ? null : symbol(width, limit);
            String amount = amount();
            for (float size = 9; size >= 6; size -= .5f) {
                Block price = ReceiptLayout.singleLine(amount, column, size + 1, true);
                if (price == null) throw new IOException("SIZE");
                Block words = stack(brand,
                        text(value(profile, "header"), column, size, false, true),
                        text(value(doc, "company"), column, size, false, true),
                        text(name, column, size + 1, true, true),
                        text(value(doc, "details"), column, size, false, true),
                        price,
                        text(code, column, size, false, true),
                        text(value(profile, "footer"), column, size, false, true));
                if (words.height > pageHeight - 6) continue;
                Block content;
                if (split) {
                    content = sideBySide(symbol(left, limit), words, left + 2);
                } else {
                    float room = pageHeight - 6 - words.height;
                    if (qr && room < 15 && size > 6) continue;
                    if (!qr && room < bars.height) continue;
                    content = stack(words, qr ? symbol(width, Math.min(limit, room)) : bars);
                }
                page.add(content);
                return;
            }
            throw new IOException("SIZE");
        }

        private void receipt() throws IOException {
            page.add(stack(profile.optBoolean("logo") ? logo(width, 38) : space(0),
                    centered(value(doc, "company"), body + 3, true),
                    centered(value(profile, "header"), body, false),
                    page.rule(1, 3), centered(title(), body + 3, true), page.rule(1, 3),
                    field("الرقم", number, Field.NUMBER),
                    field("التاريخ", value(doc, "date"), Field.NUMBER),
                    field("الطرف", value(doc, "party"), Field.TEXT),
                    field("العملة", currency, Field.TEXT)));
            if (!doc.isNull("lines")) {
                JSONArray items = doc.optJSONArray("lines");
                if (items == null) throw new IOException("RENDER");
                table(items);
            }
            page.paragraph(value(doc, "details"), body);
            String total = amount();
            String footer = value(profile, "footer");
            page.add(stack(
                    total.isEmpty() ? space(0)
                            : stack(page.rule(1, 4), field("الإجمالي", total, Field.TOTAL), page.rule(1, 4)),
                    hasSymbol() ? stack(space(3), symbol(width, 70), centered(code, body - 1, false))
                            : space(0),
                    footer.isEmpty() ? space(0) : stack(space(4), centered(footer, body, false))));
        }

        private void table(JSONArray items) throws IOException {
            if (items.length() == 0) return;
            if (items.length() > 1500) throw new IOException("SIZE");
            // On narrow rolls the description and unit get a separate line above the figures.
            boolean narrow = width < 270;
            float[] weights = narrow ? new float[]{.29f, .33f, .38f}
                    : new float[]{.33f, .11f, .16f, .18f, .22f};
            String[] labels = narrow ? new String[]{"الكمية", "السعر", "المبلغ"}
                    : new String[]{"الصنف", "الوحدة", "الكمية", "السعر", "المبلغ"};
            Block heading = stack(page.rule(.9f, 3), cells(labels, weights, true), page.rule(.9f, 2));
            for (int i = 0; i < items.length(); i++) {
                JSONObject line = items.optJSONObject(i);
                if (line == null) throw new IOException("RENDER");
                String name = value(line, "name"), unit = value(line, "unit");
                String quantity = value(line, "quantity"), price = value(line, "price");
                String total = value(line, "total");
                String[] values = narrow ? new String[]{quantity, price, total}
                        : new String[]{name, unit, quantity, price, total};
                String description = name + (unit.isEmpty() ? "" : "  ·  " + unit);
                Block data = cells(values, weights, false);
                boolean separateDescription = narrow || data == null;
                if (data == null) {
                    // Preserve unusually long values as complete fields, never wrap a decimal mid-number.
                    data = stack(field("الكمية", quantity, Field.NUMBER), field("السعر", price, Field.NUMBER),
                            field("المبلغ", total, Field.TOTAL));
                }
                Block row = stack(separateDescription ? text(description, width, body, true, false) : space(0),
                        data, page.rule(.55f, 2));
                if (i == 0) page.add(stack(heading, row));
                else page.add(row, heading);
            }
        }

        private Block cells(String[] values, float[] weights, boolean heading) {
            Block[] cells = new Block[values.length];
            float[] starts = new float[cells.length];
            float edge = width;
            float maxHeight = 0;
            for (int i = 0; i < cells.length; i++) {
                float span = width * weights[i];
                edge -= span;
                starts[i] = edge + 1;
                float size = body - .5f;
                boolean number = !heading && i >= cells.length - 3;
                cells[i] = number ? ReceiptLayout.singleLine(values[i], span - 2, size, false)
                        : text(values[i], span - 2, size, heading, heading || i != 0);
                if (cells[i] == null) return null;
                maxHeight = Math.max(maxHeight, cells[i].height);
            }
            float height = maxHeight;
            return new Block(height, (canvas, x, y) -> {
                for (int i = 0; i < cells.length; i++) {
                    Block cell = cells[i];
                    cell.draw.at(canvas, x + starts[i], y + (height - cell.height) / 2);
                }
            });
        }
    }
}
