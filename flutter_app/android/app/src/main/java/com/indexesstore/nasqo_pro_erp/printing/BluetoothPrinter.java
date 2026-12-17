package com.indexesstore.nasqo_pro_erp.printing;

import android.Manifest;
import android.app.Activity;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothManager;
import android.bluetooth.BluetoothSocket;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.ParcelUuid;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.IOException;
import java.io.OutputStream;
import java.util.Locale;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.atomic.AtomicReference;

/** No scan, pairing, radio activation, insecure socket fallback or arbitrary RFCOMM channel. */
final class BluetoothPrinter {
    private static final int REQUEST_CONNECT = 7331;
    private static final UUID SPP = UUID.fromString("00001101-0000-1000-8000-00805f9b34fb");
    private final Activity activity;
    private final AtomicReference<Permission> pending = new AtomicReference<>();

    static final class Permission {
        private final CountDownLatch result = new CountDownLatch(1);
        private boolean granted;

        void complete(int[] results) {
            granted = results != null && results.length == 1 && results[0] == PackageManager.PERMISSION_GRANTED;
            result.countDown();
        }

        void await(PrintControl control) throws IOException {
            LocalDevices.awaitPermission(result, control);
            if (!granted) throw new IOException("BLUETOOTH_PERMISSION");
        }
    }

    BluetoothPrinter(Activity activity) { this.activity = activity; }

    static void validate(String address) throws IOException {
        if (!address.matches("(?i)([0-9a-f]{2}:){5}[0-9a-f]{2}")
                || "00:00:00:00:00:00".equals(address)
                || "FF:FF:FF:FF:FF:FF".equalsIgnoreCase(address)) {
            throw new IOException("INVALID_ADDRESS");
        }
    }

    private boolean allowed() {
        return Build.VERSION.SDK_INT < 31 || activity.checkSelfPermission(
                Manifest.permission.BLUETOOTH_CONNECT) == PackageManager.PERMISSION_GRANTED;
    }

    private void request(PrintControl control) throws IOException {
        if (Build.VERSION.SDK_INT < 31 || allowed()) return;
        Permission permission = new Permission();
        if (!pending.compareAndSet(null, permission)) throw new IOException("DEVICE_BUSY");
        activity.runOnUiThread(() -> {
            if (pending.get() != permission) return;
            if (control.cancelled() || activity.isDestroyed() || activity.isFinishing()) {
                permissions(REQUEST_CONNECT, null);
                return;
            }
            try {
                activity.requestPermissions(new String[]{Manifest.permission.BLUETOOTH_CONNECT}, REQUEST_CONNECT);
            } catch (RuntimeException e) {
                permissions(REQUEST_CONNECT, null);
            }
        });
        // Do not reuse a pending OS request code after cancellation or timeout.
        permission.await(control);
    }

    boolean permissions(int requestCode, int[] results) {
        if (requestCode != REQUEST_CONNECT) return false;
        Permission permission = pending.getAndSet(null);
        if (permission != null) permission.complete(results);
        return true;
    }

    void close() { permissions(REQUEST_CONNECT, null); }

    private Set<BluetoothDevice> bonded(boolean discover, PrintControl control) throws IOException {
        BluetoothManager manager = activity.getSystemService(BluetoothManager.class);
        BluetoothAdapter adapter = manager == null ? null : manager.getAdapter();
        if (adapter == null) throw new IOException("BLUETOOTH_UNAVAILABLE");
        if (discover) request(control);
        control.check();
        if (!allowed()) throw new IOException("BLUETOOTH_PERMISSION");
        if (!adapter.isEnabled()) throw new IOException("BLUETOOTH_OFF");
        return adapter.getBondedDevices();
    }

    static boolean eligible(boolean ble, int type, ParcelUuid[] services) {
        if (ble) return type == BluetoothDevice.DEVICE_TYPE_LE || type == BluetoothDevice.DEVICE_TYPE_DUAL;
        if (type != BluetoothDevice.DEVICE_TYPE_CLASSIC && type != BluetoothDevice.DEVICE_TYPE_DUAL) return false;
        // Android performs SDP for the exact SPP UUID during connect when the cache is cold.
        if (services == null || services.length == 0) return true;
        for (ParcelUuid service : services) if (service != null && SPP.equals(service.getUuid())) return true;
        return false;
    }

    private static boolean eligible(BluetoothDevice device, boolean ble) {
        return device.getBondState() == BluetoothDevice.BOND_BONDED
                && eligible(ble, device.getType(), ble ? null : device.getUuids());
    }

    JSONArray discover(String transport, PrintControl control) throws Exception {
        JSONArray result = new JSONArray();
        boolean ble = "ble".equals(transport);
        for (BluetoothDevice device : bonded(true, control)) {
            control.check();
            if (!eligible(device, ble)) continue;
            String address = device.getAddress();
            if (ble) {
                BlePrinter.candidates(result, device.getName(), address);
            } else {
                result.put(LocalDevices.candidate(device.getName(), transport, address).put("hint", "SPP"));
            }
            if (result.length() >= 64) break;
        }
        return result;
    }

    private BluetoothDevice selected(JSONObject profile, PrintControl control) throws IOException {
        boolean ble = "ble".equals(profile.optString("transport"));
        String address = profile.optString("address").toUpperCase(Locale.ROOT);
        for (BluetoothDevice device : bonded(false, control)) {
            if (address.equals(device.getAddress()) && eligible(device, ble)) return device;
        }
        throw new IOException("BLUETOOTH_UNPAIRED");
    }

    void obtain(JSONObject profile, PrintControl control) throws IOException {
        BluetoothDevice device = selected(profile, control);
        if ("ble".equals(profile.optString("transport"))) {
            BlePrinter.connect(activity, device, BlePrinter.profile(profile), null, control);
        }
    }

    void send(JSONObject profile, File payload, PrintControl control) throws IOException {
        BluetoothDevice device = selected(profile, control);
        if ("ble".equals(profile.optString("transport"))) {
            BlePrinter.connect(activity, device, BlePrinter.profile(profile), payload, control);
            return;
        }
        try (BluetoothSocket socket = device.createRfcommSocketToServiceRecord(SPP)) {
            control.arm(socket);
            try {
                socket.connect();
                control.check();
                OutputStream out = socket.getOutputStream();
                LocalTransfer.send(payload, 4096, control, (bytes, offset, count) -> {
                    out.write(bytes, offset, count);
                    return count;
                });
                out.flush();
            } finally {
                control.disarm(socket);
            }
        }
    }
}
