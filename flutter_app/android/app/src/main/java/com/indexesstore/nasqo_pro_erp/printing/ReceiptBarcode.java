package com.indexesstore.nasqo_pro_erp.printing;

import android.graphics.Canvas;
import android.graphics.Paint;

import com.google.zxing.BarcodeFormat;
import com.google.zxing.EncodeHintType;
import com.google.zxing.MultiFormatWriter;
import com.google.zxing.WriterException;
import com.google.zxing.common.BitMatrix;
import com.google.zxing.qrcode.decoder.ErrorCorrectionLevel;

import org.json.JSONObject;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.EnumMap;

/** Vector bars on the target printer's dot grid. Quiet zones are part of the symbol. */
final class ReceiptBarcode {
    private final BitMatrix matrix;
    private final float dot;
    private final float offsetX, offsetY;
    private final int step;
    private final boolean qr;

    ReceiptBarcode(JSONObject profile, String value, int pageWidth, int pageHeight, float availableWidth,
                   float maxHeight) throws IOException {
        qr = "qr".equals(profile.optString("code"));
        if (value.isEmpty() || value.length() > 512 || !StandardCharsets.UTF_8.newEncoder().canEncode(value)
                || (!qr &&
                (!"code128".equals(profile.optString("code")) || !value.matches("[ -~]{1,80}")))) {
            throw new IOException("BARCODE");
        }
        EnumMap<EncodeHintType, Object> hints = new EnumMap<>(EncodeHintType.class);
        if (qr) {
            hints.put(EncodeHintType.MARGIN, 4);
            hints.put(EncodeHintType.CHARACTER_SET, "UTF-8");
            hints.put(EncodeHintType.ERROR_CORRECTION, ErrorCorrectionLevel.M);
        } else {
            // OneDimensionalCodeWriter interprets the margin as the sum of both sides.
            hints.put(EncodeHintType.MARGIN, 20);
        }
        try {
            matrix = new MultiFormatWriter().encode(value,
                    qr ? BarcodeFormat.QR_CODE : BarcodeFormat.CODE_128, 0, 0, hints);
        } catch (WriterException | IllegalArgumentException problem) {
            throw new IOException("BARCODE");
        }

        if ("pdf".equals(profile.optString("protocol", "pdf"))) {
            int dpi = profile.optInt("dpi", 203);
            if (dpi != 203 && dpi != 300) throw new IOException("PAPER");
            dot = 72f / dpi;
            offsetX = offsetY = 0;
        } else {
            RasterPage target = new RasterPage(RasterProtocols.media(profile), pageWidth, pageHeight);
            dot = 1 / target.scale;
            offsetX = target.left;
            offsetY = target.top;
        }
        float limit = qr ? Math.min(availableWidth, maxHeight) : Math.min(availableWidth, 190f);
        step = (int) Math.floor(limit / (matrix.getWidth() * dot));
        // Reject impossible combinations rather than resampling, cropping, or substituting a code.
        if (step < 2 || (!qr && maxHeight < minimumBarHeight())) throw new IOException("BARCODE");
    }

    private float minimumBarHeight() {
        return Math.max(15f, width() * .15f);
    }

    float width() { return matrix.getWidth() * step * dot; }

    float height() { return qr ? width() : minimumBarHeight(); }

    void draw(Canvas canvas, float x, float y) {
        Paint ink = new Paint();
        float left = (Math.round(x / dot + offsetX) - offsetX) * dot;
        float top = (Math.round(y / dot + offsetY) - offsetY) * dot;
        float pitch = step * dot;
        float rowHeight = qr ? pitch : height();
        for (int row = 0; row < matrix.getHeight(); row++) {
            int col = 0;
            while (col < matrix.getWidth()) {
                if (!matrix.get(col, row)) {
                    col++;
                    continue;
                }
                int start = col++;
                while (col < matrix.getWidth() && matrix.get(col, row)) col++;
                canvas.drawRect(left + pitch * start, top + rowHeight * row,
                        left + pitch * col, top + rowHeight * (row + 1), ink);
            }
        }
    }
}
