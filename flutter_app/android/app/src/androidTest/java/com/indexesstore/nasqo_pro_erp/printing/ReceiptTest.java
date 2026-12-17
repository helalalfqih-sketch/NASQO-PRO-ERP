package com.indexesstore.nasqo_pro_erp.printing;

import android.app.Activity;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.pdf.PdfRenderer;
import android.os.ParcelFileDescriptor;

import com.google.zxing.BarcodeFormat;
import com.google.zxing.BinaryBitmap;
import com.google.zxing.DecodeHintType;
import com.google.zxing.MultiFormatReader;
import com.google.zxing.RGBLuminanceSource;
import com.google.zxing.Result;
import com.google.zxing.common.HybridBinarizer;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.IOException;
import java.util.Collections;
import java.util.EnumMap;

/** Instrumentation worker. Only isolated synthetic documents are retained for RTL visual review. */
public final class ReceiptTest {
    private ReceiptTest() {}

    public static void run(Activity activity) throws Exception {
        File evidence = new File(activity.getFilesDir(), "print-evidence");
        require(evidence.isDirectory() || evidence.mkdirs(), "evidence directory");
        ReceiptRenderer renderer = new ReceiptRenderer(activity);
        JSONObject sale = invoice(2);
        sample(renderer, evidence, "sale-58", profile("58", 384, "none"), sale, 164, 0, false);
        sample(renderer, evidence, "sale-80", profile("80", 576, "qr"), sale, 227, 0, false);
        sample(renderer, evidence, "return-112", profile("112", 832, "code128"),
                invoice(2).put("kind", "return").put("title", "مرتجع مبيعات"), 317, 0, false);
        sample(renderer, evidence, "purchase-A4", profile("A4", 1672, "none"),
                invoice(90).put("kind", "purchase").put("title", "فاتورة مشتريات"), 595, 842, true);
        JSONObject voucher = new JSONObject().put("kind", "voucher").put("title", "سند قبض")
                .put("company", "شركة المثال").put("party", "المستودع التجريبي")
                .put("date", "2026-12-01").put("number", "V-000023").put("total", "1,234.50")
                .put("currency", "ريال").put("details", "سداد دفعة بحسب المرجع\nREF-2026-10");
        sample(renderer, evidence, "voucher-A5", profile("A5", 1176, "none"), voucher, 420, 595, false);
        JSONObject label = new JSONObject().put("kind", "label").put("title", "قهوة عربية 250 غ")
                .put("total", "12.50").put("currency", "ريال").put("code", "عينة-000357");
        JSONObject stock = profile("label", 472, "qr").put("header", "").put("footer", "");
        sample(renderer, evidence, "label-qr", stock, label, 170, 113, false);
        sample(renderer, evidence, "label-128", stock.put("code", "code128"),
                label.put("code", "00001234567890"), 170, 113, false);
        sample(renderer, evidence, "arabic-80", profile("80", 576, "none"),
                invoice(1).put("details", repeat("سطر ملاحظات باللغة العربية مع مرجع E-08\n", 100)),
                227, 0, true);
        // This fixture has no graphic, rule, symbol or page number. Ink can only come from text.
        sample(renderer, evidence, "arabic-label", profile("label", 704, "none").put("dpi", 300)
                        .put("logo", false).put("header", "").put("footer", ""),
                new JSONObject().put("kind", "test").put("title", "اختبار الطباعة")
                        .put("details", "نَسْقُو برو"), 170, 113, false);

        File output = new File(evidence, "rejected.pdf");
        reject(renderer, output, stock, sale, "PAPER");
        reject(renderer, output, stock, label.put("code", "غير متوافق"), "BARCODE");
        reject(renderer, output, stock, label.put("code", repeat("q", 81)), "BARCODE");
        reject(renderer, output, stock.put("widthMm", 19), label, "PAPER");
        reject(renderer, output, profile("58", 384, "none"), invoice(0).put("title", repeat("x", 2049)), "SIZE");
        reject(renderer, output, profile("58", 384, "none"),
                invoice(0).put("lines", new JSONArray().put(1500, new JSONObject())), "SIZE");
        reject(renderer, output, profile("58", 384, "none"), invoice(0).put("lines", "invalid"), "RENDER");
        reject(renderer, output, profile("58", 384, "none"), invoice(0).put("total", 0.125), "RENDER");
        reject(renderer, output, profile("80", 576, "none"), sale, "CANCELLED");
        require(!output.exists(), "rejection retained a partial PDF");
    }

    private static String repeat(String text, int count) {
        StringBuilder result = new StringBuilder();
        for (int i = 0; i < count; i++) result.append(text);
        return result.toString();
    }

    private static JSONObject profile(String paper, int dots, String code) throws Exception {
        String protocol = paper.startsWith("A") ? "pdf" : paper.equals("label") ? "tspl" : "escpos";
        return new JSONObject().put("paper", paper).put("dots", dots).put("dpi", 203)
                .put("widthMm", 60).put("heightMm", 40).put("protocol", protocol)
                .put("code", code).put("header", "الفرع التجريبي").put("footer", "شكرًا لتعاملكم معنا")
                .put("logo", true);
    }

    private static JSONObject invoice(int count) throws Exception {
        JSONArray lines = new JSONArray();
        for (int i = 1; i <= count; i++) {
            lines.put(new JSONObject().put("name", "صنف رقم " + i + " • Model M-" + i)
                    .put("unit", "قطعة").put("quantity", "1.500").put("price", "8.00")
                    .put("total", "12.00"));
        }
        return new JSONObject().put("kind", "sale").put("title", "فاتورة مبيعات نقدية")
                .put("company", "متجر المثال").put("number", "INV-00123").put("date", "2026-12-01")
                .put("party", "مؤسسة تجريبية").put("currency", "ريال").put("code", "INV-00123")
                .put("details", "مستند اصطناعي لاختبار العرض").put("lines", lines)
                .put("total", (12 * count) + ".00");
    }

    private static void sample(ReceiptRenderer renderer, File directory, String name, JSONObject profile,
                               JSONObject doc, int width, int height, boolean multiple) throws Exception {
        File file = new File(directory, name + ".pdf");
        PrintControl ctrl = new PrintControl();
        String before = doc.toString();
        renderer.render(profile, doc, file, ctrl);
        require(!ctrl.started() && before.equals(doc.toString()), name + " altered input or began delivery");
        require(file.length() > 100 && file.length() <= 16 * 1024 * 1024, name + " size");
        try (ParcelFileDescriptor fd = ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY);
             PdfRenderer pdf = new PdfRenderer(fd)) {
            int pages = pdf.getPageCount();
            require(multiple ? pages > 1 && pages <= 48 : pages == 1, name + " pagination");
            for (int i = 0; i < pages; i++) {
                try (PdfRenderer.Page page = pdf.openPage(i)) {
                    require(page.getWidth() == width, name + " width");
                    int h = page.getHeight();
                    require(height == 0 ? h > 0 && h <= 842 : h == height, name + " height");
                    int dots = Math.min(1024, profile.getInt("dots"));
                    int rows = (int) Math.ceil((double) dots * h / width);
                    Bitmap bitmap = Bitmap.createBitmap(dots, rows, Bitmap.Config.ARGB_8888);
                    try {
                        bitmap.eraseColor(Color.WHITE);
                        page.render(bitmap, null, null, PdfRenderer.Page.RENDER_MODE_FOR_PRINT);
                        checkInk(bitmap, name, profile.getString("code"), doc.optString("code"));
                    } finally {
                        bitmap.recycle();
                    }
                }
            }
        }
    }

    private static void checkInk(Bitmap bitmap, String name, String code, String payload) throws Exception {
        int w = bitmap.getWidth(), h = bitmap.getHeight();
        int[] pixels = new int[w * h];
        bitmap.getPixels(pixels, 0, w, 0, 0, w, h);
        int ink = 0;
        for (int i = 0; i < pixels.length; i++) {
            if (Color.red(pixels[i]) >= 128) continue;
            int x = i % w, y = i / w;
            require(x > 0 && x < w - 1 && y > 0 && y < h - 1, "ink at paper edge");
            ink++;
        }
        require(ink >= 40, name + " blank page");
        if ("none".equals(code)) return;
        BarcodeFormat format = "qr".equals(code) ? BarcodeFormat.QR_CODE : BarcodeFormat.CODE_128;
        EnumMap<DecodeHintType, Object> hints = new EnumMap<>(DecodeHintType.class);
        hints.put(DecodeHintType.POSSIBLE_FORMATS, Collections.singletonList(format));
        hints.put(DecodeHintType.TRY_HARDER, Boolean.TRUE);
        BinaryBitmap binary = new BinaryBitmap(new HybridBinarizer(new RGBLuminanceSource(w, h, pixels)));
        Result decoded = new MultiFormatReader().decode(binary, hints);
        require(decoded.getBarcodeFormat() == format && decoded.getText().equals(payload), name + " code");
    }

    private static void reject(ReceiptRenderer renderer, File file, JSONObject profile, JSONObject doc,
                               String expected) throws Exception {
        PrintControl ctrl = new PrintControl();
        if ("CANCELLED".equals(expected)) ctrl.cancel();
        try {
            renderer.render(profile, doc, file, ctrl);
            throw new AssertionError("accepted " + expected);
        } catch (IOException error) {
            require(expected.equals(error.getMessage()), "expected " + expected + ", got " + error.getMessage());
            require(!file.exists() && !ctrl.started(), "partial output or delivery");
        }
    }

    private static void require(boolean condition, String message) {
        if (!condition) throw new AssertionError(message);
    }
}
