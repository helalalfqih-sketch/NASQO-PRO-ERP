package com.indexesstore.nasqo_pro_erp.printing;

import android.app.Activity;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothGattCharacteristic;
import android.bluetooth.BluetoothGattService;
import android.os.ParcelUuid;

import org.json.JSONObject;

import java.io.IOException;
import java.util.Arrays;
import java.util.Collections;
import java.util.UUID;

/** Android framework contract tests. No pairing, hardware prompts or real printer writes. */
public final class LocalDevicesTest {
    interface Action { void run() throws Exception; }

    static void require(boolean value) {
        if (!value) throw new AssertionError();
    }

    static void expect(String reason, Action action) throws Exception {
        try {
            action.run();
            throw new AssertionError("Expected " + reason);
        } catch (IOException failure) {
            if (!reason.equals(failure.getMessage())) throw new AssertionError(failure);
        }
    }

    static void usb() throws Exception {
        // XP-C260M reference, 1FC9:2016, class 7, bulk OUT 1 + IN 2, max packet 64.
        String selected = "1FC9:2016:d00010002";
        String reattached = "1FC9:2016:d00010004";
        UsbPrinter.validate(selected);
        require(selected.equals(UsbPrinter.identity(selected, null)));
        require(reattached.equals(UsbPrinter.identity(reattached, "  ")));
        String serial = UsbPrinter.identity(selected, "synthetic-1");
        UsbPrinter.validate(serial);
        require(!serial.contains("synthetic"));
        require(serial.equals(UsbPrinter.identity(reattached, "synthetic-1")));
        require(!serial.equals(UsbPrinter.identity(selected, "synthetic-2")));
        expect("INVALID_ADDRESS", () -> UsbPrinter.validate("1FC9:2016"));
        expect("INVALID_ADDRESS", () -> UsbPrinter.validate("/dev/bus/usb/001/002"));
        UsbPrinter.Port reference = new UsbPrinter.Port();
        reference.inspect(0, 7, 1, 2, 0, 0x00, 2, 64);
        reference.inspect(0, 7, 1, 2, 1, 0x80, 2, 64);
        require(reference.iface == 0 && reference.endpoint == 0 && reference.packet == 64 && !reference.ambiguous);

        // A composite printer with reversed descriptor order and a second interface.
        UsbPrinter.Port port = new UsbPrinter.Port();
        port.inspect(0, 3, 1, 1, 0, 0, 2, 64);
        port.inspect(1, 7, 1, 4, 0, 0, 2, 512); // IPP over USB cannot consume raw raster.
        port.inspect(2, 7, 1, 1, 0, 0x80, 2, 512);
        port.inspect(2, 7, 1, 1, 1, 0, 3, 512);
        port.inspect(2, 7, 1, 1, 2, 0, 2, 0);
        require(port.iface == -1);
        port.inspect(2, 7, 1, 1, 3, 0, 2, 512);
        require(port.iface == 2 && port.endpoint == 3 && port.packet == 512 && !port.ambiguous);
        port.inspect(2, 7, 1, 1, 4, 0, 2, 512);
        require(port.ambiguous);
    }

    static void bluetoothTypesAndPermissions() throws Exception {
        BluetoothPrinter.validate("02:00:00:01:02:03");
        expect("INVALID_ADDRESS", () -> BluetoothPrinter.validate("FF:FF:FF:FF:FF:FF"));
        require(!BluetoothPrinter.eligible(false, BluetoothDevice.DEVICE_TYPE_LE, null));
        require(BluetoothPrinter.eligible(true, BluetoothDevice.DEVICE_TYPE_DUAL, null));
        require(!BluetoothPrinter.eligible(true, BluetoothDevice.DEVICE_TYPE_CLASSIC, null));
        for (int[] denied : new int[][] {null, {}, {-1}, {0, 0}}) {
            BluetoothPrinter.Permission request = new BluetoothPrinter.Permission();
            request.complete(denied);
            expect("BLUETOOTH_PERMISSION", () -> request.await(new PrintControl()));
        }
        BluetoothPrinter.Permission granted = new BluetoothPrinter.Permission();
        granted.complete(new int[]{0});
        granted.await(new PrintControl());
        PrintControl stopped = new PrintControl();
        stopped.cancel();
        expect("CANCELLED", () -> granted.await(stopped));
    }

    static void bluetooth(LocalDevices local) throws Exception {
        String mac = "02:00:00:01:02:03";
        JSONObject classic = new JSONObject().put("transport", "classic").put("address", mac)
                .put("protocol", "escpos");
        local.validate(classic);
        expect("INVALID_ADDRESS", () -> BluetoothPrinter.validate("00:00:00:00:00:00"));
        expect("INVALID_ADDRESS", () -> BluetoothPrinter.validate(mac + "/channel/1"));
        ParcelUuid spp = ParcelUuid.fromString("00001101-0000-1000-8000-00805f9b34fb");
        ParcelUuid unrelated = ParcelUuid.fromString("0000110b-0000-1000-8000-00805f9b34fb");
        require(BluetoothPrinter.eligible(false, BluetoothDevice.DEVICE_TYPE_CLASSIC, new ParcelUuid[]{spp}));
        require(!BluetoothPrinter.eligible(false, BluetoothDevice.DEVICE_TYPE_DUAL, new ParcelUuid[]{unrelated}));
        JSONObject profile = new JSONObject().put("transport", "ble").put("address", mac)
                .put("protocol", "zpl").put("bleProfile", "zebra-linkos-zpl");
        local.validate(profile);
        BlePrinter.Profile registered = BlePrinter.profile(profile);
        expect("BLE_PROFILE", () -> local.validate(profile.put("bleProfile", "custom")));
        expect("BLE_PROFILE", () -> local.validate(profile.put("bleProfile", "zebra-linkos-zpl")
                .put("protocol", "escpos")));

        UUID service = UUID.fromString("38eb4a80-c570-11e3-9507-0002a5d5c51b");
        UUID output = UUID.fromString("38eb4a82-c570-11e3-9507-0002a5d5c51b");
        BluetoothGattService parser = new BluetoothGattService(service, BluetoothGattService.SERVICE_TYPE_PRIMARY);
        expect("BLE_PROFILE", () -> registered.select(Collections.singletonList(parser)));
        parser.addCharacteristic(new BluetoothGattCharacteristic(
                UUID.fromString("38eb4a81-c570-11e3-9507-0002a5d5c51b"),
                BluetoothGattCharacteristic.PROPERTY_WRITE, BluetoothGattCharacteristic.PERMISSION_WRITE));
        expect("BLE_PROFILE", () -> registered.select(Collections.singletonList(parser)));
        BluetoothGattCharacteristic writable = new BluetoothGattCharacteristic(output,
                BluetoothGattCharacteristic.PROPERTY_WRITE, BluetoothGattCharacteristic.PERMISSION_WRITE);
        parser.addCharacteristic(writable);
        require(registered.select(Collections.singletonList(parser)) == writable);
        expect("BLE_PROFILE", () -> registered.select(Arrays.asList(parser, parser)));
        parser.addCharacteristic(new BluetoothGattCharacteristic(output,
                BluetoothGattCharacteristic.PROPERTY_WRITE, BluetoothGattCharacteristic.PERMISSION_WRITE));
        expect("BLE_PROFILE", () -> registered.select(Collections.singletonList(parser)));
        BluetoothGattService unacknowledged = new BluetoothGattService(service, BluetoothGattService.SERVICE_TYPE_PRIMARY);
        unacknowledged.addCharacteristic(new BluetoothGattCharacteristic(output,
                BluetoothGattCharacteristic.PROPERTY_WRITE_NO_RESPONSE, BluetoothGattCharacteristic.PERMISSION_WRITE));
        expect("BLE_PROFILE", () -> registered.select(Collections.singletonList(unacknowledged)));
    }

    /** Host-safe subset. Android SDK classes are resolved from android.jar, never instantiated. */
    public static void main(String[] args) throws Exception {
        usb();
        bluetoothTypesAndPermissions();
        System.out.println("USB descriptor and Bluetooth type checks PASS (host subset)");
    }

    public static void run(Activity activity) throws Exception {
        usb();
        bluetoothTypesAndPermissions();
        LocalDevices local = new LocalDevices(activity);
        try {
            bluetooth(local);
            JSONObject thermal = new JSONObject().put("transport", "usb").put("protocol", "escpos")
                    .put("address", "1FC9:2016:d00010002").put("paper", "80").put("dots", 576);
            local.validate(thermal);
            expect("INVALID_PAYLOAD", () -> local.send(thermal, null, new PrintControl()));
            expect("INVALID_PROTOCOL", () -> local.validate(thermal.put("protocol", "pdf")));
            require(!local.permissions(7321, new int[]{0})); // Existing camera callback is not consumed.
            require(local.permissions(7331, new int[0]));
            expect("INVALID_TRANSPORT", () -> local.discover("tcp", new PrintControl()));
            PrintControl cancelled = new PrintControl();
            cancelled.cancel();
            expect("CANCELLED", () -> local.discover("usb", cancelled));
            expect("CANCELLED", () -> local.discover("classic", cancelled));
            expect("CANCELLED", () -> local.discover("ble", cancelled));
            JSONObject candidate = LocalDevices.candidate("Device\u0000\u202eName", "usb", "synthetic");
            require("DeviceName".equals(candidate.getString("name")));
        } finally {
            local.close();
        }
        expect("CANCELLED", () -> local.discover("usb", new PrintControl()));
    }
}
