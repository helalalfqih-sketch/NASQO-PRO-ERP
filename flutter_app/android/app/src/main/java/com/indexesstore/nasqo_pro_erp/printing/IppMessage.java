package com.indexesstore.nasqo_pro_erp.printing;

import java.io.BufferedInputStream;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.DataInputStream;
import java.io.DataOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.Locale;

/** RFC 8010/8011 subset. Only Get-Printer-Attributes and a single PDF Print-Job. */
final class IppMessage {
    private static final int MAX_REPLY = 64 * 1024;
    private static int sequence;
    private static synchronized int nextId() {
        if (sequence == Integer.MAX_VALUE) sequence = 0;
        return ++sequence;
    }
    private final int id = nextId();
    private final boolean query;

    IppMessage(boolean query) {
        this.query = query;
    }

    byte[] request(LanEndpoint target, long payloadBytes) throws IOException {
        String authority = target.address.getHostAddress() + ":" + target.port;
        ByteArrayOutputStream attributes = new ByteArrayOutputStream();
        DataOutputStream out = new DataOutputStream(attributes);
        out.writeShort(0x0101);
        out.writeShort(query ? 0x000b : 0x0002);
        out.writeInt(id);
        out.writeByte(0x01);
        attribute(out, 0x47, "attributes-charset", "utf-8");
        attribute(out, 0x48, "attributes-natural-language", "en");
        attribute(out, 0x45, "printer-uri", target.transport + "://" + authority + target.path);
        if (query) {
            attribute(out, 0x44, "requested-attributes", "document-format-supported");
            attribute(out, 0x44, "", "operations-supported");
            attribute(out, 0x44, "", "printer-is-accepting-jobs");
            attribute(out, 0x44, "", "printer-state");
        } else {
            attribute(out, 0x49, "document-format", "application/pdf");
        }
        out.writeByte(0x03);
        String headers = "POST " + target.path + " HTTP/1.1\r\nHost: " + authority
                + "\r\nContent-Type: application/ipp\r\nAccept: application/ipp"
                + "\r\nConnection: close\r\nContent-Length: " + (attributes.size() + payloadBytes)
                + "\r\n\r\n";
        ByteArrayOutputStream result = new ByteArrayOutputStream();
        result.write(headers.getBytes(StandardCharsets.US_ASCII));
        attributes.writeTo(result);
        return result.toByteArray();
    }

    // All outbound fields are ASCII. The two-byte lengths match IPP's name/value encoding.
    private static void attribute(DataOutputStream out, int tag, String name, String value)
            throws IOException {
        out.writeByte(tag);
        out.writeShort(name.length());
        out.writeBytes(name);
        out.writeShort(value.length());
        out.writeBytes(value);
    }

    void verify(InputStream stream) throws IOException {
        DataInputStream in = new DataInputStream(new ByteArrayInputStream(httpBody(stream)));
        int version = in.readUnsignedShort();
        int status = in.readUnsignedShort();
        if ((version != 0x0100 && version != 0x0101 && (version < 0x0200 || version > 0x0202))
                || in.readInt() != id) throw invalid();
        if (status > 2) throw new IOException("IPP_REJECTED");

        boolean pdf = false, printJob = false, jobId = false;
        int group = 0;
        String name = "";
        while (true) {
            int tag = in.readUnsignedByte();
            if (tag == 0x03) break;
            if (tag <= 0x0f) {
                group = tag;
                name = "";
                continue;
            }
            int length = in.readUnsignedShort();
            if (length > 255 || (length == 0 && name.isEmpty())) throw invalid();
            if (length != 0) {
                byte[] raw = new byte[length];
                in.readFully(raw);
                name = new String(raw, StandardCharsets.US_ASCII);
            }
            int size = in.readUnsignedShort();
            if (size > in.available()) throw invalid();
            if (query && group == 0x04) {
                if ("document-format-supported".equals(name) && tag == 0x49) {
                    byte[] mime = new byte[size];
                    in.readFully(mime);
                    pdf |= "application/pdf".equalsIgnoreCase(new String(mime, StandardCharsets.US_ASCII));
                    continue;
                }
                if ("operations-supported".equals(name) && tag == 0x23 && size == 4) {
                    printJob |= in.readInt() == 2;
                    continue;
                }
                if ("printer-is-accepting-jobs".equals(name) && tag == 0x22 && size == 1) {
                    if (in.readUnsignedByte() != 1) throw new IOException("IPP_NOT_READY");
                    continue;
                }
                if ("printer-state".equals(name) && tag == 0x23 && size == 4) {
                    if (in.readInt() == 5) throw new IOException("IPP_NOT_READY");
                    continue;
                }
            } else if (!query && group == 0x02) {
                if ("job-id".equals(name) && tag == 0x21 && size == 4) {
                    jobId = in.readInt() > 0;
                    continue;
                }
                if ("job-state".equals(name) && tag == 0x23 && size == 4) {
                    int state = in.readInt();
                    if (state == 7 || state == 8) throw new IOException("IPP_REJECTED");
                    continue;
                }
            }
            if (in.skipBytes(size) != size) throw invalid();
        }
        if (in.available() != 0) throw invalid();
        if (query && !(pdf && printJob)) throw new IOException("IPP_UNSUPPORTED");
        if (!query && !jobId) throw invalid();
    }

    // A single response on a dedicated connection. No redirect, proxy, cookie or automatic replay.
    private static byte[] httpBody(InputStream raw) throws IOException {
        DataInputStream in = new DataInputStream(new BufferedInputStream(raw));
        if (!line(in).matches("HTTP/1\\.[01] 200( .*)?")) throw new IOException("IPP_REJECTED");
        int length = -1;
        boolean chunked = false, ipp = false;
        int budget = 8192;
        for (String header; !(header = line(in)).isEmpty();) {
            budget -= header.length() + 2;
            int separator = header.indexOf(':');
            if (budget < 0 || separator <= 0) throw invalid();
            String value = header.substring(separator + 1).trim();
            switch (header.substring(0, separator).toLowerCase(Locale.ROOT)) {
                case "content-type":
                    if (ipp || !value.equalsIgnoreCase("application/ipp")) throw invalid();
                    ipp = true;
                    break;
                case "transfer-encoding":
                    if (chunked || !value.equalsIgnoreCase("chunked")) throw invalid();
                    chunked = true;
                    break;
                case "content-length":
                    if (length != -1 || !value.matches("[0-9]{1,8}")) throw invalid();
                    length = Integer.parseInt(value);
                    if (length > MAX_REPLY) throw invalid();
                    break;
                case "content-encoding":
                    if (!value.equalsIgnoreCase("identity")) throw invalid();
                    break;
                default:
                    break;
            }
        }
        if (!ipp || (chunked && length >= 0)) throw invalid();
        if (length >= 0) {
            byte[] body = new byte[length];
            in.readFully(body);
            return body;
        }
        ByteArrayOutputStream body = new ByteArrayOutputStream();
        if (chunked) {
            for (int count = 0; count < 512; count++) {
                String hex = line(in);
                if (!hex.matches("[0-9a-fA-F]{1,6}")) throw invalid();
                int size = Integer.parseInt(hex, 16);
                if (size > MAX_REPLY - body.size()) throw invalid();
                byte[] chunk = new byte[size];
                in.readFully(chunk);
                if (!line(in).isEmpty()) throw invalid();
                if (size == 0) return body.toByteArray();
                body.write(chunk);
            }
            throw invalid();
        }
        byte[] buffer = new byte[4096];
        for (int n; (n = in.read(buffer)) != -1;) {
            if (body.size() + n > MAX_REPLY) throw invalid();
            body.write(buffer, 0, n);
        }
        return body.toByteArray();
    }

    private static String line(InputStream in) throws IOException {
        StringBuilder result = new StringBuilder();
        while (result.length() < 1024) {
            int c = in.read();
            if (c == '\r' && in.read() == '\n') return result.toString();
            if (c < 32 && c != '\t') throw invalid();
            result.append((char) c);
        }
        throw invalid();
    }

    private static IOException invalid() {
        return new IOException("IPP_RESPONSE");
    }
}
