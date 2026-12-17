package com.indexesstore.nasqo_pro_erp.printing;

import android.app.Activity;
import android.os.Looper;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.Closeable;
import java.io.File;
import java.io.IOException;
import java.util.HashSet;
import java.util.Set;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

/** Paired Bluetooth and attached USB printers. Permission prompts belong to operator actions only. */
public final class LocalDevices implements PrintTransport, Closeable {
    private final UsbPrinter usb;
    private final BluetoothPrinter bluetooth;
    private final Set<PrintControl> active = new HashSet<>();
    private boolean closed;

    public LocalDevices(Activity activity) {
        usb = new UsbPrinter(activity);
        bluetooth = new BluetoothPrinter(activity);
    }

    public JSONArray discover(String transport, PrintControl control) throws Exception {
        begin(control);
        try {
            if ("usb".equals(transport)) return usb.discover(control);
            if ("classic".equals(transport) || "ble".equals(transport)) {
                return bluetooth.discover(transport, control);
            }
            throw new IOException("INVALID_TRANSPORT");
        } catch (Exception failure) {
            throw failure(transport, control, failure);
        } finally {
            end(control);
        }
    }

    /** Syntax only, safe during profile parsing with hardware disabled. */
    public void validate(JSONObject profile) throws IOException {
        String transport = profile.optString("transport");
        String address = profile.optString("address");
        if (!profile.optString("protocol").matches("escpos|escp|tspl|zpl|cpcl")) {
            throw new IOException("INVALID_PROTOCOL");
        }
        if ("usb".equals(transport)) UsbPrinter.validate(address);
        else if ("classic".equals(transport) || "ble".equals(transport)) {
            BluetoothPrinter.validate(address);
            if ("ble".equals(transport)) BlePrinter.profile(profile);
        } else throw new IOException("INVALID_TRANSPORT");
        if (!"ble".equals(transport) && !profile.optString("bleProfile").isEmpty()) {
            throw new IOException("BLE_PROFILE");
        }
    }

    /** Only after explicit selection. USB may promote an attachment ID to its serial fingerprint. */
    public void obtain(JSONObject profile, PrintControl control) throws Exception {
        validate(profile);
        begin(control);
        try {
            if ("usb".equals(profile.getString("transport"))) {
                profile.put("address", usb.obtain(profile.getString("address"), control));
            } else {
                bluetooth.obtain(profile, control);
            }
            control.check();
        } catch (Exception failure) {
            throw failure(profile.optString("transport"), control, failure);
        } finally {
            end(control);
        }
    }

    @Override public void send(JSONObject profile, File payload, PrintControl control) throws Exception {
        validate(profile);
        begin(control);
        try {
            if (payload == null || !payload.isFile() || !payload.canRead()) throw new IOException("INVALID_PAYLOAD");
            if ("usb".equals(profile.getString("transport"))) {
                usb.send(profile.getString("address"), payload, control);
            } else {
                bluetooth.send(profile, payload, control);
            }
            control.check();
        } catch (Exception failure) {
            throw failure(profile.optString("transport"), control, failure);
        } finally {
            end(control);
        }
    }

    public boolean permissions(int requestCode, int[] grantResults) {
        return bluetooth.permissions(requestCode, grantResults);
    }

    private static IOException failure(String transport, PrintControl control, Exception failure) throws IOException {
        control.check();
        boolean usb = "usb".equals(transport);
        if (failure instanceof SecurityException) return new IOException(usb ? "USB_PERMISSION" : "BLUETOOTH_PERMISSION");
        // Preserve internal tokens only. OS exceptions may include device addresses or paths.
        String code = failure.getMessage();
        if (failure instanceof IOException && code != null && code.matches("[A-Z_]{2,48}")) return (IOException) failure;
        return new IOException(usb ? "USB_TRANSFER" : "BLUETOOTH_IO");
    }

    private synchronized void begin(PrintControl control) throws IOException {
        if (Looper.myLooper() == Looper.getMainLooper()) throw new IOException("DEVICE_MAIN_THREAD");
        control.check();
        if (closed) throw new IOException("CANCELLED");
        if (!active.add(control)) throw new IOException("DEVICE_BUSY");
    }

    private synchronized void end(PrintControl control) {
        active.remove(control);
    }

    @Override public void close() {
        PrintControl[] requests;
        synchronized (this) {
            closed = true;
            requests = active.toArray(new PrintControl[0]);
        }
        for (PrintControl request : requests) request.cancel();
        bluetooth.close();
    }

    static void awaitPermission(CountDownLatch result, PrintControl control) throws IOException {
        Closeable wake = result::countDown;
        control.arm(wake);
        try {
            if (!result.await(40, TimeUnit.SECONDS)) throw new IOException("DEVICE_TIMEOUT");
            control.check();
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IOException("CANCELLED");
        } finally {
            control.disarm(wake);
        }
    }

    static JSONObject candidate(String name, String transport, String address) throws Exception {
        String label = name == null ? "" : name.replaceAll("[\\p{Cc}\\p{Cf}]", "").trim();
        if (label.isEmpty()) label = address;
        int end = Math.min(64, label.length());
        if (Character.isHighSurrogate(label.charAt(end - 1))) end--;
        return new JSONObject().put("name", end == 0 ? address : label.substring(0, end))
                .put("transport", transport).put("address", address);
    }
}
