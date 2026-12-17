package com.indexesstore.nasqo_pro_erp.printing;

import android.app.Activity;
import android.content.Context;
import android.net.ConnectivityManager;
import android.net.LinkAddress;
import android.net.LinkProperties;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.wifi.p2p.WifiP2pInfo;
import android.net.wifi.p2p.WifiP2pManager;
import android.os.Build;
import android.os.Looper;
import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.IOException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.InterfaceAddress;
import java.net.NetworkInterface;
import java.util.Enumeration;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

/** Local print adapter. No network state, DNS or permission side effects while saving a profile. */
public final class NetworkPrinters implements PrintTransport {
    private final Context context;
    // API 23–26 channels have no close operation. Keep at most one, bound to the application.
    private static WifiP2pManager.Channel legacyChannel;

    public NetworkPrinters(Activity activity) {
        context = activity.getApplicationContext();
    }

    public void validate(JSONObject profile) throws IOException {
        endpoint(profile);
    }

    private static LanEndpoint endpoint(JSONObject profile) throws IOException {
        Object port = profile.opt("port");
        if (!(port instanceof Number) || ((Number) port).doubleValue() != ((Number) port).intValue()) {
            throw new IOException("NETWORK_PORT");
        }
        LanEndpoint target = new LanEndpoint(profile.optString("transport"), profile.optString("address"),
                ((Number) port).intValue(), profile.optString("path"));
        String protocol = profile.optString("protocol");
        if (target.ipp ? !"pdf".equals(protocol) : !protocol.matches("escpos|escp|tspl|zpl|cpcl")) {
            throw new IOException("INVALID_PROTOCOL");
        }
        return target;
    }

    private static void worker(PrintControl ctrl) throws IOException {
        ctrl.check();
        if (Looper.myLooper() == Looper.getMainLooper()) throw new IOException("NETWORK_WORKER_REQUIRED");
    }

    @Override public void send(JSONObject profile, File payload, PrintControl ctrl) throws IOException {
        worker(ctrl);
        if (ctrl.started()) throw new IOException("ALREADY_SENT");
        LanEndpoint target = endpoint(profile);
        try {
            if ("direct".equals(target.transport) && !target.address.equals(groupOwner(ctrl))) {
                throw new IOException("DIRECT_PEER_MISMATCH");
            }
            LanConnection.send(target, binding(target), payload, ctrl);
        } catch (SecurityException denied) {
            throw new IOException("NETWORK_PERMISSION");
        } catch (IOException | RuntimeException failure) {
            ctrl.check();
            throw safeError(failure);
        }
    }

    private static IOException safeError(Exception failure) {
        String reason = failure.getMessage();
        if (failure instanceof IOException && reason != null &&
                reason.matches("NETWORK_UNAVAILABLE|DIRECT_UNAVAILABLE|DIRECT_CONNECTION_REQUIRED|"
                        + "DIRECT_PEER_MISMATCH|NETWORK_TIMEOUT|IPPS_TLS|IPP_UNSUPPORTED|"
                        + "IPP_REJECTED|IPP_RESPONSE|IPP_NOT_READY|INVALID_PAYLOAD|ALREADY_SENT")) {
            return new IOException(reason);
        }
        return new IOException("NETWORK_FAILED");
    }

    public JSONArray discover(String transport, PrintControl ctrl) throws Exception {
        worker(ctrl);
        try {
            if ("direct".equals(transport)) {
                String host = groupOwner(ctrl).getHostAddress();
                LanEndpoint peer = new LanEndpoint("direct", host, 9100, "");
                binding(peer);
                ctrl.check();
                // This is an existing group owner, not a verified printer service.
                return new JSONArray().put(new JSONObject().put("transport", "direct")
                        .put("address", host).put("port", 9100).put("name", "Wi-Fi Direct " + host));
            }
            return LanDiscovery.search(context, transport, ctrl);
        } catch (SecurityException denied) {
            throw new IOException("NETWORK_PERMISSION");
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            throw new IOException("CANCELLED");
        } catch (Exception failure) {
            ctrl.check();
            throw safeError(failure);
        }
    }

    @SuppressWarnings("deprecation") // One-shot network snapshot also works on API 23.
    private LanConnection.Binding binding(LanEndpoint target) throws IOException {
        if (NetworkInterface.getByInetAddress(target.address) != null) {
            throw new IOException("NETWORK_UNAVAILABLE");
        }
        boolean direct = "direct".equals(target.transport);
        ConnectivityManager cm = (ConnectivityManager) context.getSystemService(Context.CONNECTIVITY_SERVICE);
        if (cm == null) throw new IOException("NETWORK_UNAVAILABLE");
        Network match = null;
        boolean overlappingLan = false;
        for (Network network : cm.getAllNetworks()) {
            NetworkCapabilities caps = cm.getNetworkCapabilities(network);
            if (caps == null || caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN)
                    || !(caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)
                    || caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET))) continue;
            boolean p2p = caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_WIFI_P2P);
            LinkProperties properties = cm.getLinkProperties(network);
            if (properties == null) continue;
            for (LinkAddress link : properties.getLinkAddresses()) {
                if (target.onLink(link.getAddress(), link.getPrefixLength())) {
                    if (p2p != direct) {
                        overlappingLan = true;
                        continue;
                    }
                    // Never guess between overlapping Ethernet and Wi-Fi subnets.
                    if (match != null && !network.equals(match)) throw new IOException("NETWORK_UNAVAILABLE");
                    match = network;
                }
            }
        }
        if (match != null) return match::bindSocket;
        // Some Android versions expose P2P only as a local interface with no Network handle.
        if (direct && !overlappingLan) {
            Enumeration<NetworkInterface> devices = NetworkInterface.getNetworkInterfaces();
            InetAddress source = null;
            while (devices != null && devices.hasMoreElements()) {
                NetworkInterface device = devices.nextElement();
                if (!device.getName().contains("p2p") || !device.isUp()) continue;
                for (InterfaceAddress link : device.getInterfaceAddresses()) {
                    if (target.onLink(link.getAddress(), link.getNetworkPrefixLength())) {
                        if (source != null) throw new IOException("DIRECT_UNAVAILABLE");
                        source = link.getAddress();
                    }
                }
            }
            if (source != null) {
                InetSocketAddress local = new InetSocketAddress(source, 0);
                return socket -> socket.bind(local);
            }
            throw new IOException("DIRECT_UNAVAILABLE");
        }
        throw new IOException("NETWORK_UNAVAILABLE");
    }

    private static synchronized WifiP2pManager.Channel legacyChannel(WifiP2pManager manager,
                                                                    Context app) {
        if (legacyChannel == null) {
            legacyChannel = manager.initialize(app, Looper.getMainLooper(), () -> {
                synchronized (NetworkPrinters.class) { legacyChannel = null; }
            });
        }
        return legacyChannel;
    }

    // Pairing remains in Android Settings. Never initiate scanning, invitation or group changes.
    private InetAddress groupOwner(PrintControl ctrl) throws IOException {
        WifiP2pManager manager = (WifiP2pManager) context.getSystemService(Context.WIFI_P2P_SERVICE);
        if (manager == null) throw new IOException("DIRECT_UNAVAILABLE");
        CountDownLatch done = new CountDownLatch(1);
        AtomicReference<WifiP2pInfo> snapshot = new AtomicReference<>();
        WifiP2pManager.Channel channel = Build.VERSION.SDK_INT >= 27
                ? manager.initialize(context, Looper.getMainLooper(), done::countDown)
                : legacyChannel(manager, context);
        if (channel == null) throw new IOException("DIRECT_UNAVAILABLE");
        try {
            manager.requestConnectionInfo(channel, info -> { snapshot.set(info); done.countDown(); });
            for (int i = 0; i < 25; i++) {
                ctrl.check();
                if (done.await(100, TimeUnit.MILLISECONDS)) break;
            }
            ctrl.check();
            WifiP2pInfo info = snapshot.get();
            if (info == null || !info.groupFormed || info.isGroupOwner || info.groupOwnerAddress == null) {
                throw new IOException("DIRECT_CONNECTION_REQUIRED");
            }
            return info.groupOwnerAddress;
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IOException("CANCELLED");
        } finally {
            if (Build.VERSION.SDK_INT >= 27) channel.close();
        }
    }
}
