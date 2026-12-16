package com.indexesstore.nasqo_pro_erp.printing;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.DataInputStream;
import java.io.DataOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

/** Synthetic IPP and loopback-only peer. No printer, Android SDK or third-party dependencies. */
public final class LanPrintTest {
    private static final String LOCAL = "192.168.10.20";
    private static final byte[] PDF = ascii("%PDF-1.4\nsynthetic\n%%EOF");
    private static final String OK = "HTTP/1.1 200 OK\r\nContent-Type: application/ipp\r\n";

    private interface Call { void run() throws Exception; }
    private static void check(boolean condition) {
        if (!condition) throw new AssertionError();
    }
    private static void rejected(String token, Call call) throws Exception {
        try { call.run(); } catch (IOException expected) {
            if (token == null || token.equals(expected.getMessage())) return;
            throw new AssertionError(expected);
        }
        throw new AssertionError("Unexpected success for " + token);
    }
    private static byte[] ascii(String s) { return s.getBytes(StandardCharsets.US_ASCII); }

    private static void endpoints() throws Exception {
        for (String host : new String[]{LOCAL, "10.0.0.1", "172.16.2.5", "172.31.2.5", "169.254.12.8"}) {
            new LanEndpoint("direct", host, 9100, "");
            new LanEndpoint("tcp", host, 9102, "");
            new LanEndpoint("ipp", host, 631, "/ipp/print");
            new LanEndpoint("ipps", host, 443, "/printers/front-1.2");
        }
        for (String host : new String[]{"", "8.8.8.8", "localhost", "127.0.0.1", "::1", "192.168.1.0",
                "192.168.1.255", "224.0.0.251", "172.32.0.1", "169.254.0.1", "169.254.255.1",
                "10.0.0.999", "010.0.0.1", "10.0.1", LOCAL + "\n", "10.0.0.1@host", "2130706433"}) {
            rejected("NETWORK_ADDRESS", () -> new LanEndpoint("tcp", host, 9100, ""));
        }
        for (String path : new String[]{"", "//host", "/../admin", "/x/./y", "/x/%2e", "/x?z",
                "/\\example", "http://host", "/x#other", "/x\r\nHost: other"}) {
            rejected("IPP_PATH", () -> new LanEndpoint("ipp", LOCAL, 631, path));
        }
        rejected("NETWORK_PORT", () -> new LanEndpoint("tcp", LOCAL, 8080, ""));
        rejected("NETWORK_PORT", () -> new LanEndpoint("ipp", LOCAL, 443, "/ipp"));
        rejected("NETWORK_PORT", () -> new LanEndpoint("ipps", LOCAL, 80, "/ipp"));
        rejected("NETWORK_UNAVAILABLE", () -> new LanEndpoint("http", LOCAL, 631, ""));
        InetAddress source = InetAddress.getByName("192.168.10.10");
        check(new LanEndpoint("tcp", LOCAL, 9100, "").onLink(source, 24));
        for (String host : new String[]{"192.168.10.10", "192.168.10.63", "192.168.10.64", "192.168.11.5"}) {
            check(!new LanEndpoint("tcp", host, 9100, "").onLink(source, 26));
        }
    }

    private static void attribute(DataOutputStream out, int tag, String name, byte[] value)
            throws IOException {
        out.writeByte(tag);
        out.writeShort(name.length());
        out.write(ascii(name));
        out.writeShort(value.length);
        out.write(value);
    }

    private static byte[] reply(int id, boolean query, boolean pdf, boolean ready) throws IOException {
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        DataOutputStream out = new DataOutputStream(bytes);
        out.writeShort(0x0101);
        out.writeShort(0);
        out.writeInt(id);
        out.writeByte(1);
        attribute(out, 0x47, "attributes-charset", ascii("utf-8"));
        if (query) {
            out.writeByte(4);
            attribute(out, 0x49, "document-format-supported", ascii("image/jpeg"));
            if (pdf) attribute(out, 0x49, "", ascii("application/pdf"));
            attribute(out, 0x23, "operations-supported", new byte[]{0, 0, 0, 2});
            attribute(out, 0x22, "printer-is-accepting-jobs", new byte[]{(byte) (ready ? 1 : 0)});
        } else {
            out.writeByte(2);
            attribute(out, 0x21, "job-id", new byte[]{0, 0, 0, 3});
            attribute(out, 0x23, "job-state", new byte[]{0, 0, 0, (byte) (ready ? 3 : 8)});
        }
        out.writeByte(3);
        return bytes.toByteArray();
    }

    private static byte[] http(byte[] body, boolean chunked) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        out.write(ascii(OK + (chunked ? "Transfer-Encoding: chunked\r\n\r\n"
                + Integer.toHexString(body.length) + "\r\n" : "Content-Length: " + body.length + "\r\n\r\n")));
        out.write(body);
        if (chunked) out.write(ascii("\r\n0\r\n\r\n"));
        return out.toByteArray();
    }

    private static void responses() throws Exception {
        LanEndpoint target = new LanEndpoint("ipps", LOCAL, 631, "/ipp/print");
        for (boolean query : new boolean[]{true, false}) {
            IppMessage request = new IppMessage(query);
            byte[] wire = request.request(target, query ? 0 : PDF.length);
            String header = new String(wire, StandardCharsets.US_ASCII);
            check(header.contains("ipps://" + LOCAL + ":631/ipp/print"));
            check(!header.contains("synthetic"));
            int id = ByteBuffer.wrap(wire).getInt(header.indexOf("\r\n\r\n") + 8);
            byte[] valid = reply(id, query, true, true);
            request.verify(new ByteArrayInputStream(http(valid, true)));
            request.verify(new ByteArrayInputStream(http(valid, false)));
            rejected("IPP_RESPONSE", () -> request.verify(new ByteArrayInputStream(
                    http(reply(id + 1, query, true, true), false))));
            rejected(query ? "IPP_NOT_READY" : "IPP_REJECTED", () -> request.verify(
                    new ByteArrayInputStream(http(reply(id, query, true, false), false))));
            if (query) rejected("IPP_UNSUPPORTED", () -> request.verify(new ByteArrayInputStream(
                    http(reply(id, true, false, true), false))));
            rejected(null, () -> request.verify(new ByteArrayInputStream(
                    http(Arrays.copyOf(valid, valid.length - 1), true))));
            valid[2] = 4;
            rejected("IPP_REJECTED", () -> request.verify(new ByteArrayInputStream(http(valid, false))));
            for (String raw : new String[]{"HTTP/1.1 302 Found\r\nLocation: http://example.invalid/\r\n\r\n",
                    "HTTP/1.1 200 OK\r\nContent-Type: text/html\r\n\r\n",
                    OK + "Content-Length: 65537\r\n\r\n",
                    OK + "Content-Length: 3\r\nContent-Length: 2\r\n\r\n",
                    OK + "Transfer-Encoding: chunked\r\nContent-Length: 1\r\n\r\n",
                    OK + "Transfer-Encoding: chunked\r\n\r\n10001\r\n"}) {
                rejected(null, () -> request.verify(new ByteArrayInputStream(ascii(raw))));
            }
        }
    }

    private static void loopback(boolean query) throws Exception {
        LanEndpoint target = new LanEndpoint("ipp", LOCAL, 631, "/ipp/print");
        PrintControl ctrl = new PrintControl();
        ExecutorService executor = Executors.newSingleThreadExecutor();
        try (ServerSocket peer = new ServerSocket(0, 1, InetAddress.getLoopbackAddress());
             Socket client = new Socket(peer.getInetAddress(), peer.getLocalPort());
             Socket server = peer.accept()) {
            server.setSoTimeout(3000);
            client.setSoTimeout(3000);
            Future<Void> fixture = executor.submit(() -> {
                DataInputStream in = new DataInputStream(server.getInputStream());
                StringBuilder header = new StringBuilder();
                while (header.indexOf("\r\n\r\n") < 0 && header.length() < 1024) {
                    header.append((char) in.readUnsignedByte());
                }
                check(ctrl.started() != query);
                check(header.toString().startsWith("POST /ipp/print HTTP/1.1\r\nHost: " + LOCAL + ":631"));
                int n = Integer.parseInt(header.toString().split("Content-Length: ")[1].trim());
                byte[] request = new byte[n];
                in.readFully(request);
                check(request[3] == (query ? 11 : 2));
                check(query ? request[n - 1] == 3
                        : Arrays.equals(PDF, Arrays.copyOfRange(request, n - PDF.length, n)));
                int id = ByteBuffer.wrap(request).getInt(4);
                server.getOutputStream().write(http(reply(id, query, true, true), true));
                return null;
            });
            LanConnection.exchange(target, client, query ? null : new ByteArrayInputStream(PDF),
                    query ? 0 : PDF.length, ctrl);
            fixture.get(4, TimeUnit.SECONDS);
        } finally {
            executor.shutdownNow();
        }
    }

    private static void raw() throws Exception {
        LanEndpoint target = new LanEndpoint("tcp", LOCAL, 9100, "");
        PrintControl ctrl = new PrintControl();
        byte[] bytes = new byte[40_012];
        Arrays.fill(bytes, (byte) 0x55);
        ByteArrayOutputStream sink = new ByteArrayOutputStream();
        try (Socket fake = new Socket() {
            @Override public OutputStream getOutputStream() { return sink; }
        }) {
            LanConnection.exchange(target, fake, new ByteArrayInputStream(bytes), bytes.length, ctrl);
            check(ctrl.started() && Arrays.equals(bytes, sink.toByteArray()));
            sink.reset();
            rejected("ALREADY_SENT", () -> LanConnection.exchange(target, fake,
                    new ByteArrayInputStream(bytes), bytes.length, ctrl));
            check(sink.size() == 0);
            PrintControl cancelled = new PrintControl();
            cancelled.cancel();
            rejected("CANCELLED", () -> LanConnection.exchange(target, fake,
                    new ByteArrayInputStream(bytes), bytes.length, cancelled));
            check(!cancelled.started() && sink.size() == 0);
            PrintControl failure = new PrintControl(() -> { throw new IOException("PERSISTENCE_FAILED"); });
            rejected("PERSISTENCE_FAILED", () -> LanConnection.exchange(target, fake,
                    new ByteArrayInputStream(bytes), bytes.length, failure));
            check(!failure.started() && sink.size() == 0);
            PrintControl empty = new PrintControl();
            rejected("INVALID_PAYLOAD", () -> LanConnection.exchange(target, fake,
                    new ByteArrayInputStream(new byte[0]), 8, empty));
            check(!empty.started() && sink.size() == 0);
        }
        PrintControl midJob = new PrintControl();
        try (Socket fake = new Socket() {
            @Override public OutputStream getOutputStream() {
                return new OutputStream() {
                    @Override public void write(int n) { throw new AssertionError(); }
                    @Override public void write(byte[] part, int start, int n) {
                        sink.write(part, start, n);
                        midJob.cancel();
                    }
                };
            }
        }) {
            rejected("CANCELLED", () -> LanConnection.exchange(target, fake,
                    new ByteArrayInputStream(bytes), bytes.length, midJob));
            check(midJob.started() && sink.size() == 16 * 1024);
        }
        PrintControl disconnect = new PrintControl();
        try (Socket fake = new Socket() {
            @Override public OutputStream getOutputStream() {
                return new OutputStream() {
                    @Override public void write(int n) throws IOException {
                        check(disconnect.started());
                        throw new IOException("DISCONNECTED");
                    }
                };
            }
        }) {
            rejected("DISCONNECTED", () -> LanConnection.exchange(target, fake,
                    new ByteArrayInputStream(bytes), bytes.length, disconnect));
            check(disconnect.started());
        }
    }

    public static void main(String[] args) throws Exception {
        endpoints();
        responses();
        loopback(true);
        loopback(false);
        raw();
        System.out.println("LanPrintTest PASS");
    }
}
