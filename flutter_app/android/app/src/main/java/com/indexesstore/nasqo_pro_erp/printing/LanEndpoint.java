package com.indexesstore.nasqo_pro_erp.printing;

import java.io.IOException;
import java.net.Inet4Address;
import java.net.InetAddress;

/** A numeric, printer-specific destination. Validation never invokes DNS. */
final class LanEndpoint {
    final String transport;
    final InetAddress address;
    final int port;
    final String path;
    final boolean ipp;

    LanEndpoint(String transport, String host, int port, String path) throws IOException {
        this.transport = transport;
        address = localAddress(host);
        this.port = port;
        ipp = "ipp".equals(transport) || "ipps".equals(transport);
        if (ipp) {
            if (port != 631 && !(port == 443 && "ipps".equals(transport))) {
                throw new IOException("NETWORK_PORT");
            }
            if (path == null || path.length() > 160 || !path.startsWith("/")
                    || path.contains("//") || !path.matches("/[A-Za-z0-9_./~-]*")) {
                throw new IOException("IPP_PATH");
            }
            for (String part : path.split("/")) {
                if (".".equals(part) || "..".equals(part)) throw new IOException("IPP_PATH");
            }
        } else {
            if (!"tcp".equals(transport) && !"direct".equals(transport)) {
                throw new IOException("NETWORK_UNAVAILABLE");
            }
            if (port < 9100 || port > 9102) throw new IOException("NETWORK_PORT");
            if (!"".equals(path)) throw new IOException("IPP_PATH");
        }
        this.path = path;
    }

    private static InetAddress localAddress(String host) throws IOException {
        if (host == null || host.length() > 15) throw new IOException("NETWORK_ADDRESS");
        String[] parts = host.split("\\.", -1);
        if (parts.length != 4) throw new IOException("NETWORK_ADDRESS");
        byte[] bytes = new byte[4];
        for (int i = 0; i < 4; i++) {
            if (!parts[i].matches("0|[1-9][0-9]{0,2}") || Integer.parseInt(parts[i]) > 255) {
                throw new IOException("NETWORK_ADDRESS");
            }
            bytes[i] = (byte) Integer.parseInt(parts[i]);
        }
        InetAddress ip = InetAddress.getByAddress(bytes);
        if ((!ip.isSiteLocalAddress() && !ip.isLinkLocalAddress()) || bytes[3] == 0 || bytes[3] == -1
                || (ip.isLinkLocalAddress() && (bytes[2] == 0 || bytes[2] == -1))) {
            throw new IOException("NETWORK_ADDRESS");
        }
        return ip;
    }

    // Verify the actual link prefix too, including directed broadcasts on subnets smaller than /24.
    boolean onLink(InetAddress local, int prefix) {
        if (!(local instanceof Inet4Address) || prefix < 1 || prefix > 30 || local.equals(address)) {
            return false;
        }
        int mask = -1 << (32 - prefix);
        int remote = ipv4(address);
        return ((remote ^ ipv4(local)) & mask) == 0
                && (remote & ~mask) != 0 && (remote & ~mask) != ~mask;
    }

    private static int ipv4(InetAddress ip) {
        int result = 0;
        for (byte octet : ip.getAddress()) result = (result << 8) | (octet & 255);
        return result;
    }
}
