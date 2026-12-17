package com.indexesstore.nasqo_pro_erp.printing;

import android.app.Activity;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageManager;
import android.hardware.usb.UsbConstants;
import android.hardware.usb.UsbDevice;
import android.hardware.usb.UsbDeviceConnection;
import android.hardware.usb.UsbEndpoint;
import android.hardware.usb.UsbInterface;
import android.hardware.usb.UsbManager;
import android.os.Build;

import org.json.JSONArray;

import java.io.Closeable;
import java.io.File;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Locale;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;

/** Raw USB printer class protocol 1 or 2. No device filter, kernel driver takeover or polling. */
final class UsbPrinter {
    private final Activity activity;

    UsbPrinter(Activity activity) { this.activity = activity; }

    private UsbManager manager() throws IOException {
        UsbManager manager = activity.getSystemService(UsbManager.class);
        if (manager == null || !activity.getPackageManager().hasSystemFeature(PackageManager.FEATURE_USB_HOST)) {
            throw new IOException("USB_UNAVAILABLE");
        }
        return manager;
    }

    static void validate(String address) throws IOException {
        if (!address.matches("[0-9A-F]{4}:[0-9A-F]{4}:(d[0-9A-F]{8}|s[0-9A-F]{32})")) {
            throw new IOException("INVALID_ADDRESS");
        }
    }

    /** Indexes are from the current descriptors. In particular endpoint 1 is not assumed to be OUT. */
    static final class Port {
        int iface = -1;
        int endpoint;
        int packet;
        int endpointIn = -1;
        int packetIn;
        int ifaceClass;
        int ifaceSubclass;
        int ifaceProtocol;
        boolean ambiguous;

        void inspect(int index, int type, int subclass, int protocol, int ep, int direction,
                     int transfer, int maxPacketSize) {
            if (type != UsbConstants.USB_CLASS_PRINTER || subclass != 1 || (protocol != 1 && protocol != 2)
                    || transfer != UsbConstants.USB_ENDPOINT_XFER_BULK
                    || maxPacketSize < 1 || maxPacketSize > 1024) return;
            if (direction == UsbConstants.USB_DIR_OUT) {
                if (iface >= 0) {
                    ambiguous = true;
                    return;
                }
                iface = index;
                endpoint = ep;
                packet = maxPacketSize;
                ifaceClass = type;
                ifaceSubclass = subclass;
                ifaceProtocol = protocol;
            } else if (direction == UsbConstants.USB_DIR_IN && (iface < 0 || iface == index) && endpointIn < 0) {
                endpointIn = ep;
                packetIn = maxPacketSize;
            }
        }

        static Port find(UsbDevice device) {
            Port result = new Port();
            for (int i = 0; i < device.getInterfaceCount(); i++) {
                UsbInterface port = device.getInterface(i);
                int prevOut = result.iface;
                int tempIn = -1;
                int tempPacketIn = 0;
                for (int j = 0; j < port.getEndpointCount(); j++) {
                    UsbEndpoint ep = port.getEndpoint(j);
                    if (ep.getDirection() == UsbConstants.USB_DIR_IN && ep.getType() == UsbConstants.USB_ENDPOINT_XFER_BULK
                            && ep.getMaxPacketSize() >= 1 && ep.getMaxPacketSize() <= 1024 && tempIn < 0) {
                        tempIn = j;
                        tempPacketIn = ep.getMaxPacketSize();
                    }
                    result.inspect(i, port.getInterfaceClass(), port.getInterfaceSubclass(),
                            port.getInterfaceProtocol(), j, ep.getDirection(), ep.getType(), ep.getMaxPacketSize());
                }
                if (prevOut < 0 && result.iface == i && tempIn >= 0) {
                    result.endpointIn = tempIn;
                    result.packetIn = tempPacketIn;
                } else if (prevOut >= 0 && result.iface != prevOut) {
                    result.endpointIn = -1;
                    result.packetIn = 0;
                }
            }
            return result;
        }
    }

    private static String model(UsbDevice device) {
        return String.format(Locale.ROOT, "%04X:%04X:", device.getVendorId(), device.getProductId());
    }

    private static String attachment(UsbDevice device) {
        return model(device) + String.format(Locale.ROOT, "d%08X", device.getDeviceId());
    }

    static String identity(String attachment, String serial) throws Exception {
        // Without a serial, require re-selection if Android assigns another device ID.
        if (serial == null || serial.trim().isEmpty()) return attachment;
        byte[] digest = MessageDigest.getInstance("SHA-256").digest(serial.getBytes(StandardCharsets.UTF_8));
        StringBuilder id = new StringBuilder(attachment.substring(0, 10)).append('s');
        for (int i = 0; i < 16; i++) id.append(String.format(Locale.ROOT, "%02X", digest[i] & 0xff));
        return id.toString();
    }

    JSONArray discover(PrintControl control) throws Exception {
        JSONArray result = new JSONArray();
        boolean ambiguous = false;
        for (UsbDevice device : manager().getDeviceList().values()) {
            control.check();
            Port port = Port.find(device);
            if (port.ambiguous) ambiguous = true;
            if (port.iface < 0 || port.ambiguous) continue;
            String hint = model(device).substring(0, 9) + " · class " + port.ifaceClass
                    + " · OUT " + port.endpoint + " (" + port.packet + "B)"
                    + (port.endpointIn >= 0 ? " / IN " + port.endpointIn + " (" + port.packetIn + "B)" : "");
            result.put(LocalDevices.candidate(device.getProductName(), "usb", attachment(device))
                    .put("hint", hint));
            if (result.length() == 64) break;
        }
        if (result.length() == 0 && ambiguous) throw new IOException("USB_AMBIGUOUS");
        return result;
    }

    private static UsbDevice resolve(UsbManager manager, String address, boolean requesting) throws Exception {
        UsbDevice match = null;
        UsbDevice locked = null;
        int pending = 0;
        for (UsbDevice device : manager.getDeviceList().values()) {
            if (!address.startsWith(model(device))) continue;
            Port port = Port.find(device);
            if (port.iface < 0) continue;
            String id = attachment(device);
            if (address.charAt(10) == 's') {
                if (!manager.hasPermission(device)) {
                    locked = device;
                    pending++;
                    continue;
                }
                id = identity(id, device.getSerialNumber());
            }
            if (!address.equals(id)) continue;
            if (match != null || port.ambiguous) throw new IOException("USB_AMBIGUOUS");
            match = device;
        }
        if (match != null) return match;
        // A manual re-authorization can reveal the serial. Never send on a model-only match.
        if (pending > 1) throw new IOException("USB_AMBIGUOUS");
        if (locked == null) throw new IOException("USB_DISCONNECTED");
        if (!requesting) throw new IOException("USB_PERMISSION");
        if (Port.find(locked).ambiguous) throw new IOException("USB_AMBIGUOUS");
        return locked;
    }

    String obtain(String address, PrintControl control) throws Exception {
        UsbManager manager = manager();
        UsbDevice selected = resolve(manager, address, true);
        if (!manager.hasPermission(selected)) request(manager, selected, control);
        control.check();
        if (!manager.hasPermission(selected)) throw new IOException("USB_PERMISSION");
        String id = identity(attachment(selected), selected.getSerialNumber());
        if (address.charAt(10) == 's' && !address.equals(id)) throw new IOException("USB_DISCONNECTED");
        if (!selected.equals(resolve(manager, id, false))) throw new IOException("USB_DISCONNECTED");
        return id;
    }

    private void request(UsbManager manager, UsbDevice selected, PrintControl control) throws IOException {
        String action = activity.getPackageName() + ".USB_PRINT_" + UUID.randomUUID();
        Context context = activity.getApplicationContext();
        CountDownLatch result = new CountDownLatch(1);
        BroadcastReceiver receiver = new BroadcastReceiver() {
            @Override public void onReceive(Context context, Intent intent) {
                // Ignore supplied extras. Only UsbManager.hasPermission(selected) authorizes access.
                if (action.equals(intent.getAction())) result.countDown();
            }
        };
        IntentFilter filter = new IntentFilter(action);
        if (Build.VERSION.SDK_INT >= 33) context.registerReceiver(receiver, filter, Context.RECEIVER_NOT_EXPORTED);
        else context.registerReceiver(receiver, filter);
        try {
            PendingIntent callback = PendingIntent.getBroadcast(context, 0,
                    new Intent(action).setPackage(context.getPackageName()),
                    PendingIntent.FLAG_ONE_SHOT | PendingIntent.FLAG_IMMUTABLE);
            try {
                control.check();
                if (activity.isFinishing() || activity.isDestroyed()) throw new IOException("CANCELLED");
                manager.requestPermission(selected, callback);
                LocalDevices.awaitPermission(result, control);
            } finally {
                callback.cancel();
            }
        } finally {
            context.unregisterReceiver(receiver);
        }
    }

    void send(String address, File payload, PrintControl control) throws Exception {
        UsbManager manager = manager();
        UsbDevice device = resolve(manager, address, false);
        if (!manager.hasPermission(device)) throw new IOException("USB_PERMISSION");
        if (!address.equals(identity(attachment(device), device.getSerialNumber()))) {
            throw new IOException("USB_DISCONNECTED");
        }
        Port port = Port.find(device);
        UsbInterface iface = device.getInterface(port.iface);
        UsbEndpoint out = iface.getEndpoint(port.endpoint);
        control.check();
        UsbDeviceConnection connection = manager.openDevice(device);
        if (connection == null) throw new IOException("USB_DISCONNECTED");
        Closeable stop = connection::close;
        try {
            control.arm(stop);
            if (!connection.claimInterface(iface, false)) throw new IOException("USB_BUSY");
            try {
                if (iface.getAlternateSetting() != 0 && !connection.setInterface(iface)) {
                    throw new IOException("USB_BUSY");
                }
                LocalTransfer.send(payload, Math.min(8192, port.packet * 64), control,
                        (bytes, offset, count) -> connection.bulkTransfer(out, bytes, offset, count, 5000));
            } finally {
                connection.releaseInterface(iface);
            }
        } finally {
            control.disarm(stop);
            connection.close();
        }
    }
}
