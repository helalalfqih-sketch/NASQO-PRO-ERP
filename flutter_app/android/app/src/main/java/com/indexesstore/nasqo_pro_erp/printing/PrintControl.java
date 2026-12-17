package com.indexesstore.nasqo_pro_erp.printing;

import java.io.Closeable;
import java.io.IOException;
import java.util.concurrent.atomic.AtomicBoolean;

/** A single attempt. Persist uncertainty before the first potentially observable write. */
public final class PrintControl {
    public interface BeforeWrite { void record() throws IOException; }
    private final BeforeWrite before;
    private final AtomicBoolean cancelled = new AtomicBoolean();
    private volatile boolean started;
    private Closeable stop;

    public PrintControl() { this(() -> {}); }
    public PrintControl(BeforeWrite before) { this.before = before; }
    public void check() throws IOException {
        if (cancelled.get() || Thread.currentThread().isInterrupted()) throw new IOException("CANCELLED");
    }
    public boolean started() { return started; }
    public boolean cancelled() { return cancelled.get(); }
    public synchronized void arm(Closeable close) throws IOException {
        if (cancelled()) {
            close.close();
            throw new IOException("CANCELLED");
        }
        stop = close;
    }
    public synchronized void disarm(Closeable close) {
        if (stop == close) stop = null;
    }
    public synchronized void starting() throws IOException {
        check();
        if (!started) {
            before.record();
            started = true;
        }
        check();
    }
    public void cancel() {
        if (!cancelled.compareAndSet(false, true)) return;
        Closeable resource;
        synchronized (this) { resource = stop; stop = null; }
        if (resource != null) {
            try { resource.close(); } catch (Exception ignored) { /* best-effort interrupt */ }
        }
    }
}
