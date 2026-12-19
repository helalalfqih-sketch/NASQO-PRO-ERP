package com.indexesstore.nasqo_pro_erp.printing;

import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Typeface;
import android.graphics.pdf.PdfDocument;
import android.os.Build;
import android.text.Layout;
import android.text.StaticLayout;
import android.text.TextDirectionHeuristics;
import android.text.TextPaint;

import java.io.IOException;
import java.util.ArrayList;

/** PDF points throughout. Retain measured rows for at most one page, including variable rolls. */
final class ReceiptLayout {
    // Give Android sufficient sub-point precision for small Arabic glyphs and mixed scripts.
    private static final int SCALE = 4;
    private static final int MAX_PAGES = 48;
    private final PdfDocument pdf;
    private final PrintControl ctrl;
    private final boolean roll, label;
    private final float margin, usable;
    private final int pageWidth, pageHeight;
    private final ArrayList<Block> blocks = new ArrayList<>();
    private int pageNumber;
    private float used;
    final float width;

    ReceiptLayout(PdfDocument pdf, PrintControl ctrl, int pageWidth, int pageHeight,
                  boolean roll, boolean label) {
        this.pdf = pdf;
        this.ctrl = ctrl;
        this.roll = roll;
        this.label = label;
        this.pageWidth = pageWidth;
        this.pageHeight = pageHeight;
        margin = label ? 3 : roll ? 4 : 28;
        width = pageWidth - margin * 2;
        usable = pageHeight - margin * 2 - (label ? 0 : 18);
    }

    interface Draw { void at(Canvas canvas, float x, float y); }

    static final class Block {
        final float height;
        final Draw draw;
        Block(float height, Draw draw) {
            this.height = height;
            this.draw = draw;
        }
    }

    static Block stack(Block... group) {
        float height = 0;
        for (Block item : group) height += item.height;
        return new Block(height, (canvas, x, y) -> {
            for (Block item : group) {
                item.draw.at(canvas, x, y);
                y += item.height;
            }
        });
    }

    static Block space(float points) { return new Block(points, (canvas, x, y) -> {}); }

    Block rule(float thickness, float padding) {
        return new Block(2 * padding + thickness, (canvas, x, y) ->
                canvas.drawRect(x, y + padding, x + width, y + padding + thickness, new Paint()));
    }

    private static StaticLayout shape(String text, float width, float size, boolean bold, boolean centered) {
        TextPaint paint = new TextPaint(Paint.ANTI_ALIAS_FLAG | Paint.SUBPIXEL_TEXT_FLAG);
        paint.setTypeface(bold ? Typeface.DEFAULT_BOLD : Typeface.DEFAULT);
        paint.setColor(Color.BLACK);
        paint.setTextSize(size * SCALE);
        StaticLayout.Builder builder = StaticLayout.Builder.obtain(text, 0, text.length(), paint,
                        (int) (width * SCALE))
                .setIncludePad(true)
                .setTextDirection(centered ? TextDirectionHeuristics.FIRSTSTRONG_RTL
                        : TextDirectionHeuristics.RTL)
                .setAlignment(centered ? Layout.Alignment.ALIGN_CENTER : Layout.Alignment.ALIGN_NORMAL)
                .setLineSpacing(0.8f * SCALE, 1.05f)
                .setBreakStrategy(Layout.BREAK_STRATEGY_SIMPLE)
                .setHyphenationFrequency(Layout.HYPHENATION_FREQUENCY_NONE);
        if (Build.VERSION.SDK_INT >= 28) builder.setUseLineSpacingFromFallbacks(true);
        return builder.build();
    }

    private static Block lines(StaticLayout layout, int first, int end) {
        int top = layout.getLineTop(first);
        int bottom = layout.getLineTop(end);
        return new Block((bottom - top) / (float) SCALE, (canvas, x, y) -> {
            int saved = canvas.save();
            canvas.translate(x, y);
            canvas.scale(1f / SCALE, 1f / SCALE);
            canvas.translate(0, -top);
            canvas.clipRect(0, top, layout.getWidth(), bottom);
            layout.draw(canvas);
            canvas.restoreToCount(saved);
        });
    }

    static Block text(String value, float width, float size, boolean bold, boolean centered) {
        if (value.isEmpty()) return space(0);
        StaticLayout layout = shape(value, width, size, bold, centered);
        return lines(layout, 0, layout.getLineCount());
    }

    /** Null requests a wider field instead of breaking a decimal, sign, or identifier. */
    static Block singleLine(String value, float width, float size, boolean bold) {
        if (value.isEmpty()) return space(0);
        for (; size >= 6.5f; size -= .5f) {
            StaticLayout layout = shape(value, width, size, bold, true);
            if (layout.getLineCount() == 1 && layout.getLineMax(0) <= layout.getWidth()) {
                return lines(layout, 0, 1);
            }
        }
        return null;
    }

    /** Long notes can span pages, but an amount or item row cannot split in two. */
    void paragraph(String value, float size) throws IOException {
        if (value.isEmpty()) return;
        StaticLayout layout = shape(value, width, size, false, false);
        for (int first = 0; first < layout.getLineCount();) {
            int end = first;
            while (end < layout.getLineCount() &&
                    layout.getLineTop(end + 1) - layout.getLineTop(first) <= (usable - used) * SCALE) {
                end++;
            }
            if (first == end) {
                if (blocks.isEmpty()) throw new IOException("SIZE");
                flush(false);
            } else {
                add(lines(layout, first, end));
                first = end;
            }
        }
    }

    void add(Block item) throws IOException { add(item, null); }

    /** Supply the table heading with each item so it repeats only when needed. */
    void add(Block item, Block heading) throws IOException {
        ctrl.check();
        if (item.height <= 0) return;
        if (used + item.height > usable && !blocks.isEmpty()) flush(false);
        if (blocks.isEmpty() && heading != null) add(heading);
        if (used + item.height > usable) throw new IOException("SIZE");
        blocks.add(item);
        used += item.height;
    }

    void flush(boolean last) throws IOException {
        ctrl.check();
        if (blocks.isEmpty() || ++pageNumber > MAX_PAGES || (label && !last)) {
            throw new IOException("SIZE");
        }
        boolean paginate = !label && (!roll || !last || pageNumber > 1);
        int height = roll ? (int) Math.ceil(2 * margin + used + (paginate ? 18 : 0)) : pageHeight;
        PdfDocument.PageInfo info = new PdfDocument.PageInfo.Builder(pageWidth, height, pageNumber).create();
        PdfDocument.Page page = pdf.startPage(info);
        try {
            Canvas canvas = page.getCanvas();
            canvas.drawColor(Color.WHITE);
            float y = margin + (label ? (usable - used) / 2 : 0);
            for (Block item : blocks) {
                ctrl.check();
                item.draw.at(canvas, margin, y);
                y += item.height;
            }
            if (paginate) {
                text("صفحة " + pageNumber, width, 8, false, true)
                        .draw.at(canvas, margin, height - margin - 14);
            }
        } finally {
            pdf.finishPage(page);
        }
        blocks.clear();
        used = 0;
    }
}
