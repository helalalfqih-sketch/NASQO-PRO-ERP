package com.indexesstore.nasqo_pro_erp.printing;

import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothGatt;
import android.bluetooth.BluetoothGattCallback;
import android.bluetooth.BluetoothGattCharacteristic;
import android.bluetooth.BluetoothGattService;
import android.bluetooth.BluetoothProfile;
import android.bluetooth.BluetoothStatusCodes;
import android.content.Context;
import android.os.Build;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.Closeable;
import java.io.File;
import java.io.IOException;
import java.util.Arrays;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

/** One bonded peripheral, one GATT session, one outstanding acknowledged write. */
final class BlePrinter extends BluetoothGattCallback {
    /** Register only documented raw parser profiles here. UUIDs never come from the bridge. */
    static final class Profile {
        final String key;
        final String hint;
        final String protocol;
        final UUID service;
        final UUID output;

        private Profile(String key, String hint, String protocol, String service, String output) {
            this.key = key;
            this.hint = hint;
            this.protocol = protocol;
            this.service = UUID.fromString(service);
            this.output = UUID.fromString(output);
        }

        BluetoothGattCharacteristic select(List<BluetoothGattService> services) throws IOException {
            BluetoothGattService parser = null;
            for (BluetoothGattService item : services) {
                if (!service.equals(item.getUuid())) continue;
                if (parser != null) throw new IOException("BLE_PROFILE");
                parser = item;
            }
            if (parser == null) throw new IOException("BLE_PROFILE");
            BluetoothGattCharacteristic selected = null;
            for (BluetoothGattCharacteristic item : parser.getCharacteristics()) {
                if (!output.equals(item.getUuid())) continue;
                if (selected != null || (item.getProperties() & BluetoothGattCharacteristic.PROPERTY_WRITE) == 0) {
                    throw new IOException("BLE_PROFILE");
                }
                selected = item;
            }
            if (selected == null) throw new IOException("BLE_PROFILE");
            return selected;
        }
    }

    // Zebra Link-OS Environment Bluetooth Low Energy, AppNote 2456934.977326 pp. 5–6.
    // https://www.zebra.com/content/dam/support-dam/en/documentation/unrestricted/application-notes/AppNote-BlueToothLE-v4.pdf
    private static final Profile[] REGISTERED = {
            new Profile("zebra-linkos-zpl", "Zebra Link-OS · ZPL", "zpl",
                    "38eb4a80-c570-11e3-9507-0002a5d5c51b", "38eb4a82-c570-11e3-9507-0002a5d5c51b")
    };

    static Profile profile(JSONObject profile) throws IOException {
        for (Profile registered : REGISTERED) {
            if (registered.key.equals(profile.optString("bleProfile"))
                    && registered.protocol.equals(profile.optString("protocol"))) return registered;
        }
        throw new IOException("BLE_PROFILE");
    }

    static void candidates(JSONArray result, String name, String address) throws Exception {
        for (Profile registered : REGISTERED) {
            result.put(LocalDevices.candidate(name, "ble", address)
                    .put("bleProfile", registered.key).put("hint", registered.hint));
        }
    }

    private enum Event { CONNECTED, DISCOVERED, MTU, WRITTEN, FAILED }
    private final ArrayBlockingQueue<Event> events = new ArrayBlockingQueue<>(2);
    private final AtomicBoolean closed = new AtomicBoolean();
    private volatile boolean disconnected;
    private volatile BluetoothGattCharacteristic target;
    private volatile boolean negotiating;
    private volatile int blockSize = 20;

    private void signal(Event event) {
        if (event == Event.FAILED) disconnected = true;
        if (!events.offer(event)) disconnected = true;
    }

    @Override public void onConnectionStateChange(BluetoothGatt gatt, int status, int next) {
        if (status != BluetoothGatt.GATT_SUCCESS || next == BluetoothProfile.STATE_DISCONNECTED) {
            signal(Event.FAILED);
        } else if (next == BluetoothProfile.STATE_CONNECTED) {
            signal(Event.CONNECTED);
        }
    }

    @Override public void onServiceChanged(BluetoothGatt gatt) { signal(Event.FAILED); }

    @Override public void onServicesDiscovered(BluetoothGatt gatt, int status) {
        signal(status == BluetoothGatt.GATT_SUCCESS ? Event.DISCOVERED : Event.FAILED);
    }

    @Override public void onMtuChanged(BluetoothGatt gatt, int mtu, int status) {
        if (status == BluetoothGatt.GATT_SUCCESS && mtu >= 23) blockSize = Math.min(512, mtu - 3);
        if (negotiating) {
            negotiating = false;
            signal(Event.MTU);
        }
    }

    @Override public void onCharacteristicWrite(BluetoothGatt gatt, BluetoothGattCharacteristic item, int status) {
        signal(status == BluetoothGatt.GATT_SUCCESS && item == target ? Event.WRITTEN : Event.FAILED);
    }

    private void await(Event expected, PrintControl control) throws IOException {
        control.check();
        try {
            Event event = events.poll(expected == Event.CONNECTED ? 12 : 5, TimeUnit.SECONDS);
            control.check();
            if (event == null) throw new IOException("BLE_TIMEOUT");
            if (event != expected || disconnected) throw new IOException("BLE_DISCONNECTED");
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            throw new IOException("CANCELLED");
        }
    }

    @SuppressWarnings("deprecation") // API 23–32 require the value on the characteristic itself.
    private boolean write(BluetoothGatt gatt, byte[] value) {
        if (disconnected || closed.get()) return false;
        int mode = BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT;
        if (Build.VERSION.SDK_INT >= 33) {
            return gatt.writeCharacteristic(target, value, mode) == BluetoothStatusCodes.SUCCESS;
        }
        target.setWriteType(mode);
        return target.setValue(value) && gatt.writeCharacteristic(target);
    }

    private void stop(BluetoothGatt gatt) {
        if (!closed.compareAndSet(false, true)) return;
        signal(Event.FAILED);
        try { gatt.disconnect(); } finally { gatt.close(); }
    }

    static void connect(Context context, BluetoothDevice device, Profile profile, File payload,
                        PrintControl control) throws IOException {
        control.check();
        BlePrinter session = new BlePrinter();
        BluetoothGatt gatt = device.connectGatt(context.getApplicationContext(), false,
                session, BluetoothDevice.TRANSPORT_LE);
        if (gatt == null) throw new IOException("BLE_DISCONNECTED");
        Closeable stop = () -> session.stop(gatt);
        try {
            control.arm(stop);
            session.await(Event.CONNECTED, control);
            if (!gatt.discoverServices()) throw new IOException("BLE_DISCONNECTED");
            session.await(Event.DISCOVERED, control);
            session.target = profile.select(gatt.getServices());
            if (payload == null) return; // Save only verifies the profile. It never writes test data.
            session.negotiating = true;
            if (gatt.requestMtu(247)) session.await(Event.MTU, control);
            else session.negotiating = false;
            LocalTransfer.send(payload, session.blockSize, control, (bytes, offset, length) -> {
                if (!session.write(gatt, Arrays.copyOfRange(bytes, offset, offset + length))) {
                    throw new IOException("BLE_DISCONNECTED");
                }
                session.await(Event.WRITTEN, control);
                return length;
            });
        } finally {
            control.disarm(stop);
            session.stop(gatt);
        }
    }
}
