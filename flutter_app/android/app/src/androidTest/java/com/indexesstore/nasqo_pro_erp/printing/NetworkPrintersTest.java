package com.indexesstore.nasqo_pro_erp.printing;

import android.app.Activity;
import android.net.nsd.NsdServiceInfo;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.IOException;
import java.net.InetAddress;

/** Runs in the Android harness without contacting or changing a real printer. */
public final class NetworkPrintersTest {
    private interface Call { void run() throws Exception; }

    private static void rejected(String reason, Call call) throws Exception {
        try { call.run(); }
        catch (IOException expected) {
            if (reason.equals(expected.getMessage())) return;
            throw new AssertionError(expected);
        }
        throw new AssertionError("Accepted invalid network request");
    }

    @SuppressWarnings("deprecation")
    public static void run(Activity activity) throws Exception {
        NetworkPrinters printers = new NetworkPrinters(activity);
        JSONObject profile = new JSONObject().put("transport", "ipp").put("address", "192.168.10.9")
                .put("port", 631).put("protocol", "pdf").put("path", "/ipp/print");
        printers.validate(profile);
        printers.validate(profile.put("transport", "ipps").put("port", 443));
        rejected("NETWORK_PORT", () -> printers.validate(profile.put("port", 631.5)));
        rejected("NETWORK_ADDRESS", () -> printers.validate(profile.put("port", 631)
                .put("address", "127.0.0.1")));
        rejected("IPP_PATH", () -> printers.validate(profile.put("address", "192.168.10.9")
                .put("path", "/ipp/../admin")));
        rejected("INVALID_PROTOCOL", () -> printers.validate(profile.put("transport", "tcp")
                .put("port", 9100).put("path", "")));
        printers.validate(profile.put("protocol", "escpos"));
        printers.validate(profile.put("transport", "direct"));

        PrintControl stopped = new PrintControl();
        stopped.cancel();
        for (String mode : new String[]{"ipp", "ipps", "tcp", "direct"}) {
            rejected("CANCELLED", () -> printers.discover(mode, stopped));
        }
        rejected("CANCELLED", () -> printers.send(profile, null, stopped));
        if (stopped.started()) throw new AssertionError("Cancelled job started");

        NsdServiceInfo info = new NsdServiceInfo();
        info.setServiceName("Printer\u202e1");
        info.setHost(InetAddress.getByAddress(new byte[]{10, 0, 0, 15}));
        info.setPort(631);
        info.setAttribute("rp", "printers/front");
        JSONArray devices = new JSONArray();
        LanDiscovery.add(devices, "ipp", info);
        LanDiscovery.add(devices, "ipp", info);
        if (devices.length() != 1 || !"Printer1".equals(devices.getJSONObject(0).getString("name"))
                || !"/printers/front".equals(devices.getJSONObject(0).getString("path"))) {
            throw new AssertionError("Invalid DNS-SD profile");
        }
        info.setAttribute("rp", "../admin");
        LanDiscovery.add(devices, "ipp", info);
        info.setAttribute("rp", "ipp/print");
        info.setHost(InetAddress.getByAddress(new byte[]{8, 8, 8, 8}));
        LanDiscovery.add(devices, "ipps", info);
        if (devices.length() != 1) throw new AssertionError("Accepted unsafe DNS-SD advertisement");
    }
}
