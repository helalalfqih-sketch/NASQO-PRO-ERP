package com.indexesstore.nasqo_pro_erp.printing;

import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.Proxy;
import java.net.Socket;
import java.net.SocketTimeoutException;
import java.util.ArrayList;
import java.util.Timer;
import java.util.TimerTask;
import java.util.concurrent.atomic.AtomicBoolean;
import javax.net.ssl.HttpsURLConnection;
import javax.net.ssl.SSLException;
import javax.net.ssl.SSLSocket;
import javax.net.ssl.SSLSocketFactory;

/** One connection per exchange. The caller pins each socket to the verified LAN. */
final class LanConnection {
    interface Binding {
        void bind(Socket socket) throws IOException;
    }

    static void send(LanEndpoint target, Binding route, File payload, PrintControl ctrl)
            throws IOException {
        ctrl.check();
        if (ctrl.started()) throw new IOException("ALREADY_SENT");
        long length = payload.length();
        if (!payload.isFile() || length <= 0 || length > 16L * 1024 * 1024) {
            throw new IOException("INVALID_PAYLOAD");
        }
        try (FileInputStream file = new FileInputStream(payload)) {
            if (target.ipp) {
                for (byte b : new byte[]{'%', 'P', 'D', 'F', '-'}) {
                    if (file.read() != b) throw new IOException("INVALID_PAYLOAD");
                }
                file.getChannel().position(0);
                connect(target, route, null, 0, ctrl);
            }
            connect(target, route, file, length, ctrl);
        }
    }

    private static Timer deadline(Socket socket, AtomicBoolean expired) {
        Timer timer = new Timer("nasqo-printer-deadline", true);
        timer.schedule(new TimerTask() {
            @Override public void run() {
                expired.set(true);
                try { socket.close(); } catch (IOException ignored) { }
            }
        }, 30_000);
        return timer;
    }

    private static void connect(LanEndpoint target, Binding route, InputStream payload,
                                long length, PrintControl ctrl) throws IOException {
        ctrl.check();
        AtomicBoolean expired = new AtomicBoolean();
        // SO_TIMEOUT only bounds reads. Closing the underlying socket also interrupts blocked writes.
        try (Socket raw = new Socket(Proxy.NO_PROXY)) {
            ctrl.arm(raw);
            Timer deadline = deadline(raw, expired);
            try {
                route.bind(raw);
                ctrl.check();
                raw.connect(new InetSocketAddress(target.address, target.port), 4500);
                raw.setSoTimeout(7000);
                if ("ipps".equals(target.transport)) {
                    String ip = target.address.getHostAddress();
                    SSLSocketFactory factory = (SSLSocketFactory) SSLSocketFactory.getDefault();
                    try (SSLSocket tls = (SSLSocket) factory.createSocket(raw, ip, target.port, true)) {
                        tls.setSoTimeout(7000);
                        // Some older Android versions still enable TLS 1.0/1.1 by default.
                        ArrayList<String> enabled = new ArrayList<>();
                        for (String protocol : tls.getEnabledProtocols()) {
                            if ("TLSv1.3".equals(protocol) || "TLSv1.2".equals(protocol)) {
                                enabled.add(protocol);
                            }
                        }
                        if (enabled.isEmpty()) throw new IOException("IPPS_TLS");
                        tls.setEnabledProtocols(enabled.toArray(new String[0]));
                        tls.startHandshake();
                        if (!HttpsURLConnection.getDefaultHostnameVerifier().verify(ip, tls.getSession())) {
                            throw new IOException("IPPS_TLS");
                        }
                        exchange(target, tls, payload, length, ctrl);
                    }
                } else {
                    exchange(target, raw, payload, length, ctrl);
                }
                if (expired.get()) throw new IOException("NETWORK_TIMEOUT");
                ctrl.check();
            } catch (IOException e) {
                ctrl.check();
                if (expired.get() || e instanceof SocketTimeoutException) {
                    throw new IOException("NETWORK_TIMEOUT");
                }
                if (e instanceof SSLException) throw new IOException("IPPS_TLS");
                throw e;
            } finally {
                deadline.cancel();
                ctrl.disarm(raw);
            }
        }
    }

    static void exchange(LanEndpoint target, Socket connection, InputStream payload,
                         long length, PrintControl ctrl) throws IOException {
        ctrl.check();
        if (ctrl.started()) throw new IOException("ALREADY_SENT");
        OutputStream out = connection.getOutputStream();
        IppMessage request = target.ipp ? new IppMessage(payload == null) : null;
        byte[] prefix = request == null ? null : request.request(target, length);
        // A capability query contains no job or customer fields and cannot create a job.
        if (prefix != null) {
            if (payload != null) ctrl.starting();
            out.write(prefix);
        }
        if (payload != null) {
            byte[] buffer = new byte[16 * 1024];
            while (length > 0) {
                ctrl.check();
                int n = payload.read(buffer, 0, (int) Math.min(length, buffer.length));
                if (n <= 0) throw new IOException("INVALID_PAYLOAD");
                ctrl.check();
                if (!ctrl.started()) ctrl.starting();
                out.write(buffer, 0, n);
                length -= n;
            }
            if (payload.read() != -1) throw new IOException("INVALID_PAYLOAD");
        }
        out.flush();
        ctrl.check();
        if (request != null) request.verify(connection.getInputStream());
        ctrl.check();
    }
}
