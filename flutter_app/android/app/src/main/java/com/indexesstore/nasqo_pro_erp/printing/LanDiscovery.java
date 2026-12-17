package com.indexesstore.nasqo_pro_erp.printing;

import android.content.Context;
import android.net.nsd.NsdManager;
import android.net.nsd.NsdServiceInfo;
import android.os.Build;
import android.os.SystemClock;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.IOException;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.nio.charset.StandardCharsets;
import java.util.HashSet;
import java.util.Set;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

/** A bounded DNS-SD session for one selected printing service type. */
final class LanDiscovery implements NsdManager.DiscoveryListener {
    private final ArrayBlockingQueue<NsdServiceInfo> services = new ArrayBlockingQueue<>(32);
    private volatile boolean failed;

    @Override public void onServiceFound(NsdServiceInfo info) { services.offer(info); }
    @Override public void onServiceLost(NsdServiceInfo info) { services.remove(info); }
    @Override public void onStartDiscoveryFailed(String type, int error) { failed = true; }
    @Override public void onStopDiscoveryFailed(String type, int error) { failed = true; }
    @Override public void onDiscoveryStarted(String type) { }
    @Override public void onDiscoveryStopped(String type) { }

    static JSONArray search(Context context, String transport, PrintControl ctrl)
            throws IOException, InterruptedException, JSONException {
        String service;
        switch (transport) {
            case "tcp": service = "_pdl-datastream._tcp."; break;
            case "ipp": service = "_ipp._tcp."; break;
            case "ipps": service = "_ipps._tcp."; break;
            default: throw new IOException("NETWORK_UNAVAILABLE");
        }
        NsdManager manager = (NsdManager) context.getSystemService(Context.NSD_SERVICE);
        if (manager == null) throw new IOException("NETWORK_UNAVAILABLE");
        LanDiscovery discovery = new LanDiscovery();
        long deadline = SystemClock.elapsedRealtime() + 5000;
        JSONArray devices = new JSONArray();
        Set<String> seen = new HashSet<>();
        manager.discoverServices(service, NsdManager.PROTOCOL_DNS_SD, discovery);
        try {
            while (SystemClock.elapsedRealtime() < deadline && devices.length() < 16 && seen.size() < 32) {
                ctrl.check();
                if (discovery.failed) throw new IOException("NETWORK_UNAVAILABLE");
                NsdServiceInfo found = discovery.services.poll(100, TimeUnit.MILLISECONDS);
                if (found == null || !seen.add(found.getServiceName())) continue;
                // Legacy NSD implementations permit just one resolve request in flight.
                NsdServiceInfo result = resolve(manager, found, deadline, ctrl);
                if (result != null) add(devices, transport, result);
            }
            ctrl.check();
            return devices;
        } finally {
            try { manager.stopServiceDiscovery(discovery); }
            catch (IllegalArgumentException alreadyStopped) { /* start failure */ }
        }
    }

    @SuppressWarnings("deprecation")
    private static NsdServiceInfo resolve(NsdManager manager, NsdServiceInfo service, long deadline,
                                          PrintControl ctrl) throws InterruptedException, IOException {
        CountDownLatch done = new CountDownLatch(1);
        NsdServiceInfo[] resolved = new NsdServiceInfo[1];
        NsdManager.ResolveListener listener = new NsdManager.ResolveListener() {
            @Override public void onResolveFailed(NsdServiceInfo info, int error) { done.countDown(); }
            @Override public void onServiceResolved(NsdServiceInfo info) {
                resolved[0] = info;
                done.countDown();
            }
        };
        manager.resolveService(service, listener);
        try {
            while (SystemClock.elapsedRealtime() < deadline) {
                ctrl.check();
                if (done.await(100, TimeUnit.MILLISECONDS)) return resolved[0];
            }
            return null;
        } finally {
            if (Build.VERSION.SDK_INT >= 34 && done.getCount() > 0) {
                try { manager.stopServiceResolution(listener); }
                catch (IllegalArgumentException alreadyStopped) { /* completed concurrently */ }
            }
        }
    }

    @SuppressWarnings("deprecation")
    static void add(JSONArray devices, String transport, NsdServiceInfo info) throws JSONException {
        InetAddress host = info.getHost();
        if (Build.VERSION.SDK_INT >= 34) {
            for (InetAddress address : info.getHostAddresses()) {
                if (address instanceof Inet4Address) { host = address; break; }
            }
        }
        if (!(host instanceof Inet4Address) || info.getServiceName() == null) return;
        String name = info.getServiceName().replaceAll("[\\p{Cc}\\p{Cf}]", "").trim();
        if (name.isEmpty() || name.length() > 64) return;
        String path = "";
        if (!"tcp".equals(transport)) {
            byte[] rp = info.getAttributes().get("rp");
            path = rp == null ? "/ipp/print" : new String(rp, StandardCharsets.US_ASCII);
            if (!path.startsWith("/")) path = "/" + path;
        }
        String address = host.getHostAddress();
        try {
            new LanEndpoint(transport, address, info.getPort(), path);
        } catch (IOException invalidAdvertisement) {
            return;
        }
        for (int i = 0; i < devices.length(); i++) {
            JSONObject other = devices.getJSONObject(i);
            if (address.equals(other.optString("address")) && info.getPort() == other.optInt("port")
                    && path.equals(other.optString("path"))) return;
        }
        devices.put(new JSONObject().put("name", name).put("transport", transport)
                .put("address", address).put("port", info.getPort()).put("path", path));
    }
}
