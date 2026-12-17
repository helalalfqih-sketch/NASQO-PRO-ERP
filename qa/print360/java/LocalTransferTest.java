package com.indexesstore.nasqo_pro_erp.printing;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.io.RandomAccessFile;
import java.nio.file.Files;
import java.util.Arrays;
import java.util.concurrent.atomic.AtomicInteger;

/** Runs on a host JVM, with no Android classes or hardware. */
public final class LocalTransferTest {
    interface Action { void run() throws IOException; }

    static void require(boolean ok) {
        if (!ok) throw new AssertionError();
    }

    static void expect(String reason, Action action) {
        try {
            action.run();
            throw new AssertionError("Expected " + reason);
        } catch (IOException e) {
            if (!reason.equals(e.getMessage())) throw new AssertionError(e);
        }
    }

    public static void main(String[] args) throws Exception {
        File payload = File.createTempFile("print360-device-", ".bin");
        try {
            LocalTransfer.Writer forbidden = (bytes, offset, count) -> { throw new AssertionError("unexpected write"); };
            expect("INVALID_PAYLOAD", () -> LocalTransfer.send(payload, 64, new PrintControl(), forbidden));
            try (RandomAccessFile sparse = new RandomAccessFile(payload, "rw")) {
                sparse.setLength(32L * 1024 * 1024 + 1);
            }
            expect("INVALID_PAYLOAD", () -> LocalTransfer.send(payload, 64, new PrintControl(), forbidden));
            byte[] expected = new byte[16384 + 13];
            for (int i = 0; i < expected.length; i++) expected[i] = (byte) (i * 37);
            Files.write(payload.toPath(), expected);

            for (int size : new int[] {20, 64, 244, 512, 4096, 8192}) {
                AtomicInteger markers = new AtomicInteger();
                PrintControl control = new PrintControl(markers::incrementAndGet);
                ByteArrayOutputStream actual = new ByteArrayOutputStream();
                LocalTransfer.send(payload, size, control, (bytes, offset, count) -> {
                    require(control.started() && markers.get() == 1);
                    require(count > 0 && count <= size);
                    int accepted = Math.min(17, count);
                    actual.write(bytes, offset, accepted);
                    return accepted;
                });
                require(markers.get() == 1 && Arrays.equals(expected, actual.toByteArray()));
                expect("ALREADY_SENT", () -> LocalTransfer.send(payload, size, control, forbidden));
            }

            PrintControl failedRecord = new PrintControl(() -> { throw new IOException("STORAGE"); });
            expect("STORAGE", () -> LocalTransfer.send(payload, 64, failedRecord, forbidden));
            require(!failedRecord.started());
            PrintControl cancelled = new PrintControl();
            cancelled.cancel();
            expect("CANCELLED", () -> LocalTransfer.send(payload, 64, cancelled, forbidden));
            require(!cancelled.started());

            for (int invalid : new int[]{-1, 0, 65}) {
                PrintControl failed = new PrintControl();
                AtomicInteger writes = new AtomicInteger();
                expect("USB_TRANSFER", () -> LocalTransfer.send(payload, 64, failed, (b, o, n) -> {
                    writes.incrementAndGet();
                    return invalid;
                }));
                require(failed.started() && writes.get() == 1);
            }

            PrintControl lost = new PrintControl();
            AtomicInteger writes = new AtomicInteger();
            expect("DISCONNECTED", () -> LocalTransfer.send(payload, 64, lost, (bytes, offset, count) -> {
                if (writes.incrementAndGet() == 1) return 7;
                require(offset == 7 && count == 57);
                throw new IOException("DISCONNECTED");
            }));
            require(lost.started() && writes.get() == 2);
            expect("ALREADY_SENT", () -> LocalTransfer.send(payload, 64, lost, forbidden));

            PrintControl interrupted = new PrintControl();
            AtomicInteger closed = new AtomicInteger();
            interrupted.arm(closed::incrementAndGet);
            writes.set(0);
            expect("CANCELLED", () -> LocalTransfer.send(payload, 64, interrupted, (bytes, offset, count) -> {
                writes.incrementAndGet();
                interrupted.cancel();
                return 1;
            }));
            interrupted.cancel();
            require(interrupted.started() && writes.get() == 1 && closed.get() == 1);
        } finally {
            Files.deleteIfExists(payload.toPath());
        }
        System.out.println("LocalTransferTest PASS");
    }
}
