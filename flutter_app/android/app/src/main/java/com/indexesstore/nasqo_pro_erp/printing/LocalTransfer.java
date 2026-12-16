package com.indexesstore.nasqo_pro_erp.printing;

import java.io.BufferedInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;

/** One pass over a bounded raster spool. A short write advances by acknowledged bytes only. */
final class LocalTransfer {
    interface Writer {
        int write(byte[] bytes, int offset, int length) throws IOException;
    }

    private LocalTransfer() {}

    static void send(File payload, int blockSize, PrintControl control, Writer writer) throws IOException {
        control.check();
        long remaining = payload.length();
        if (remaining <= 0 || remaining > 32L * 1024 * 1024 || blockSize < 1 || blockSize > 16384) {
            throw new IOException("INVALID_PAYLOAD");
        }
        if (control.started()) throw new IOException("ALREADY_SENT");
        byte[] block = new byte[blockSize];
        try (InputStream in = new BufferedInputStream(new FileInputStream(payload))) {
            while (remaining > 0) {
                control.check();
                int count = in.read(block, 0, (int) Math.min(remaining, block.length));
                if (count <= 0) throw new IOException("INVALID_PAYLOAD");
                for (int offset = 0; offset < count; ) {
                    control.check();
                    if (!control.started()) control.starting();
                    int sent = writer.write(block, offset, count - offset);
                    if (sent <= 0 || sent > count - offset) throw new IOException("USB_TRANSFER");
                    offset += sent;
                }
                remaining -= count;
            }
            control.check();
            if (in.read() >= 0) throw new IOException("INVALID_PAYLOAD");
        }
    }
}
