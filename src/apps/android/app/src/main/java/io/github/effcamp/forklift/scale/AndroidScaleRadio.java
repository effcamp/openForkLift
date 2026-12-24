package io.github.effcamp.forklift.scale;

import static io.github.effcamp.forklift.scale.ScaleBytes.hex;
import static io.github.effcamp.forklift.scale.ScaleBytes.shortId;
import static io.github.effcamp.forklift.scale.ScaleBytes.uuid16;

import android.annotation.SuppressLint;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothGatt;
import android.bluetooth.BluetoothGattCallback;
import android.bluetooth.BluetoothGattCharacteristic;
import android.bluetooth.BluetoothGattDescriptor;
import android.bluetooth.BluetoothGattService;
import android.bluetooth.BluetoothManager;
import android.bluetooth.BluetoothProfile;
import android.bluetooth.le.BluetoothLeScanner;
import android.bluetooth.le.ScanCallback;
import android.bluetooth.le.ScanFilter;
import android.bluetooth.le.ScanRecord;
import android.bluetooth.le.ScanResult;
import android.bluetooth.le.ScanSettings;
import android.content.Context;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.ParcelUuid;
import android.os.SystemClock;
import android.util.SparseArray;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.Deque;
import java.util.List;
import java.util.UUID;

/**
 * The phone's own Bluetooth Low Energy, for one scale at a time, or one tape (TapeSession): each has a radio of
 * its own. No pairing: these devices do not ask for it.
 *
 * Android answers on threads of its own. Every answer is handed to the main thread, and each scan and
 * each connection is an object that is told when it is over: an answer that was still on its way then
 * goes nowhere.
 *
 * ScaleSession only calls this with the permissions granted and Bluetooth on; both can go away in
 * between, which Android says with an exception. That counts as a scan or a connection that failed.
 */
@SuppressLint("MissingPermission")
final class AndroidScaleRadio implements ScaleRadio {
    private static final UUID NOTIFY_SWITCH = uuid16(0x2902);
    /** What openScale asks for. A scale that cannot do it stays at 23. */
    private static final int MTU = 185;
    private static final long OPERATION_MS = 1_500;
    /** How long one that Android refuses is tried again: it does while the answer to the one before is still out. */
    private static final long REFUSED_MS = 5_000;
    /** A breath between two things asked of the scale: openScale found that some need it. */
    private static final long GAP_MS = 100;

    private final Context context;
    private final BluetoothAdapter adapter;
    private final boolean big;
    private final Handler main = new Handler(Looper.getMainLooper());
    private Listener listener;
    private Scan scan;
    private Connection connection;
    /** The device as the scan saw it: that one knows what kind of address it has. */
    private BluetoothDevice seen;

    /** `big`: asks for longer messages than the 20 bytes every device can do. */
    AndroidScaleRadio(Context context, boolean big) {
        this.context = context.getApplicationContext();
        this.big = big;
        BluetoothManager manager = (BluetoothManager) this.context.getSystemService(Context.BLUETOOTH_SERVICE);
        adapter = manager == null ? null : manager.getAdapter();
    }

    @Override
    public boolean available() {
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && adapter != null
                && context.getPackageManager().hasSystemFeature(PackageManager.FEATURE_BLUETOOTH_LE);
    }

    @Override
    public boolean on() {
        // Up to Android 11 even this question needs a permission the app does not have.
        return available() && adapter.isEnabled();
    }

    @Override
    public void setListener(Listener listener) {
        this.listener = listener;
    }

    /* ---- looking ---- */

    @Override
    public void scan(String address, boolean hard) {
        stopScan();
        Scan next = new Scan();
        scan = next;
        try {
            next.scanner = adapter.getBluetoothLeScanner();
            if (next.scanner == null) throw new IllegalStateException("Bluetooth is off");
            List<ScanFilter> filters = address == null
                    ? null
                    : Collections.singletonList(new ScanFilter.Builder().setDeviceAddress(address).build());
            ScanSettings how = new ScanSettings.Builder()
                    .setScanMode(hard ? ScanSettings.SCAN_MODE_LOW_LATENCY : ScanSettings.SCAN_MODE_BALANCED)
                    .build();
            next.scanner.startScan(filters, how, next);
        } catch (RuntimeException e) {
            listener.note(e.toString());
            next.onScanFailed(-1);
        }
    }

    @Override
    public void stopScan() {
        Scan was = scan;
        scan = null;
        if (was == null || was.scanner == null) return;
        try {
            was.scanner.stopScan(was);
        } catch (RuntimeException e) {
            // Bluetooth is off or the permission is gone: then the scan is too.
        }
    }

    private final class Scan extends ScanCallback {
        BluetoothLeScanner scanner;

        @Override
        public void onScanResult(int callbackType, ScanResult result) {
            main.post(() -> {
                if (scan != this) return;
                seen = result.getDevice();
                listener.seen(foundOf(result));
            });
        }

        @Override
        public void onScanFailed(int code) {
            main.post(() -> {
                if (scan == this) listener.scanFailed(code);
            });
        }
    }

    private static Found foundOf(ScanResult result) {
        ScanRecord record = result.getScanRecord();
        List<UUID> services = new ArrayList<>();
        StringBuilder extra = new StringBuilder();
        String name = null;
        if (record != null) {
            name = record.getDeviceName();
            if (record.getServiceUuids() != null) for (ParcelUuid id : record.getServiceUuids()) services.add(id.getUuid());
            SparseArray<byte[]> makers = record.getManufacturerSpecificData();
            for (int i = 0; makers != null && i < makers.size(); i++) {
                extra.append(extra.length() == 0 ? "maker " : ", maker ")
                        .append(Integer.toHexString(makers.keyAt(i))).append(": ").append(hex(makers.valueAt(i)));
            }
        }
        return new Found(result.getDevice().getAddress(), name, services, result.getRssi(), extra.toString());
    }

    /* ---- one connection ---- */

    // connectGatt without BluetoothGattConnectionSettings is deprecated since Android 17, where that class
    // is new. The old way does the same there and is the only one on Android 12 to 16.
    @Override
    public void connect(String address) {
        disconnect();
        Connection next = new Connection();
        connection = next;
        try {
            BluetoothDevice device = seen != null && seen.getAddress().equals(address) ? seen : adapter.getRemoteDevice(address);
            next.gatt = device.connectGatt(context, false, next, BluetoothDevice.TRANSPORT_LE);
        } catch (RuntimeException e) {
            listener.note(e.toString());
        }
        if (next.gatt == null) next.lost(-1);
    }

    @Override
    public void disconnect() {
        Connection was = connection;
        connection = null;
        if (was != null) was.close();
    }

    private final class Connection extends BluetoothGattCallback implements ScaleDriver.Link {
        BluetoothGatt gatt;
        private final Deque<Operation> waiting = new ArrayDeque<>();
        private Operation now;

        private void close() {
            waiting.clear();
            now = null;
            main.removeCallbacksAndMessages(this);
            if (gatt == null) return;
            try {
                gatt.disconnect();
                gatt.close();
            } catch (RuntimeException e) {
                // Bluetooth is off or the permission is gone: then the connection is too.
            }
        }

        /** Runs it on the main thread, unless this connection is over by then. */
        private void onMain(Runnable work) {
            main.post(() -> {
                if (connection == this) work.run();
            });
        }

        private void later(long ms, Runnable work) {
            main.postAtTime(work, this, SystemClock.uptimeMillis() + ms);
        }

        private void lost(int status) {
            onMain(() -> {
                disconnect();
                listener.unlinked(status);
            });
        }

        @Override
        public void onConnectionStateChange(BluetoothGatt g, int status, int state) {
            if (status != BluetoothGatt.GATT_SUCCESS || state == BluetoothProfile.STATE_DISCONNECTED) {
                lost(status);
                return;
            }
            if (state != BluetoothProfile.STATE_CONNECTED) return;
            onMain(() -> {
                try {
                    if (g.discoverServices()) return;
                } catch (RuntimeException e) {
                    listener.note(e.toString());
                }
                lost(-2);
            });
        }

        @Override
        public void onServicesDiscovered(BluetoothGatt g, int status) {
            if (status != BluetoothGatt.GATT_SUCCESS) {
                lost(status);
                return;
            }
            onMain(() -> {
                for (BluetoothGattService s : g.getServices()) listener.note("service " + shortId(s.getUuid()) + characteristics(s));
                if (big) ask("size " + MTU, null, () -> g.requestMtu(MTU));
                listener.linked(this);
            });
        }

        private String characteristics(BluetoothGattService s) {
            StringBuilder out = new StringBuilder(":");
            for (BluetoothGattCharacteristic c : s.getCharacteristics()) {
                out.append(' ').append(shortId(c.getUuid())).append('/').append(Integer.toHexString(c.getProperties()));
            }
            return out.toString();
        }

        /* What the driver asks for, one thing at a time: Android refuses a second one while the first is on its way. */

        private BluetoothGattCharacteristic find(UUID service, UUID characteristic) {
            BluetoothGattService s = gatt == null ? null : gatt.getService(service);
            return s == null ? null : s.getCharacteristic(characteristic);
        }

        @Override
        public boolean has(UUID service, UUID characteristic) {
            return find(service, characteristic) != null;
        }

        @Override
        public void listen(UUID service, UUID characteristic) {
            BluetoothGattCharacteristic c = find(service, characteristic);
            if (c == null) return;
            ask("listen " + shortId(characteristic), characteristic, () -> {
                if (!gatt.setCharacteristicNotification(c, true)) return false;
                BluetoothGattDescriptor d = c.getDescriptor(NOTIFY_SWITCH);
                if (d == null) throw new IllegalStateException("it has no switch for that");
                boolean notify = (c.getProperties() & BluetoothGattCharacteristic.PROPERTY_NOTIFY) != 0;
                return write(d, notify ? BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE : BluetoothGattDescriptor.ENABLE_INDICATION_VALUE);
            });
        }

        @Override
        public void read(UUID service, UUID characteristic) {
            BluetoothGattCharacteristic c = find(service, characteristic);
            if (c == null || (c.getProperties() & BluetoothGattCharacteristic.PROPERTY_READ) == 0) return;
            ask("read " + shortId(characteristic), characteristic, () -> gatt.readCharacteristic(c));
        }

        @Override
        public void write(UUID service, UUID characteristic, byte[] data) {
            BluetoothGattCharacteristic c = find(service, characteristic);
            if (c == null) return;
            byte[] copy = Arrays.copyOf(data, data.length);
            boolean can = (c.getProperties() & (BluetoothGattCharacteristic.PROPERTY_WRITE | BluetoothGattCharacteristic.PROPERTY_WRITE_NO_RESPONSE)) != 0;
            int type = (c.getProperties() & BluetoothGattCharacteristic.PROPERTY_WRITE) != 0
                    ? BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT
                    : BluetoothGattCharacteristic.WRITE_TYPE_NO_RESPONSE;
            ask("> " + shortId(characteristic) + "  " + hex(copy), characteristic, () -> {
                if (!can) throw new IllegalStateException("not to be written");
                return write(c, copy, type);
            });
        }

        @SuppressWarnings("deprecation") // the only way before Android 13
        private boolean write(BluetoothGattCharacteristic c, byte[] data, int type) {
            if (Build.VERSION.SDK_INT >= 33) return gatt.writeCharacteristic(c, data, type) == 0;
            c.setWriteType(type);
            c.setValue(data);
            return gatt.writeCharacteristic(c);
        }

        @SuppressWarnings("deprecation") // the only way before Android 13
        private boolean write(BluetoothGattDescriptor d, byte[] value) {
            if (Build.VERSION.SDK_INT >= 33) return gatt.writeDescriptor(d, value) == 0;
            d.setValue(value);
            return gatt.writeDescriptor(d);
        }

        private void ask(String what, UUID about, Start start) {
            waiting.addLast(new Operation(what, about, start));
            if (now == null) nextOperation();
        }

        private void nextOperation() {
            Operation op = waiting.pollFirst();
            now = op;
            if (op == null) return;
            listener.note(op.what);
            op.until = SystemClock.uptimeMillis() + REFUSED_MS;
            start(op);
        }

        private void start(Operation op) {
            try {
                op.started = op.start.run();
            } catch (RuntimeException e) {
                // It never will: the scale cannot do it, or the permission is gone.
                listener.note("  " + e);
                finished(op);
                return;
            }
            if (!op.started) {
                if (SystemClock.uptimeMillis() < op.until) {
                    later(GAP_MS, () -> {
                        if (now == op) start(op);
                    });
                    return;
                }
                listener.note("  Android refused");
                finished(op);
                return;
            }
            later(OPERATION_MS, () -> {
                if (now != op || op.over) return;
                listener.note("  no answer to " + op.what);
                finished(op);
            });
        }

        private void finished(Operation op) {
            op.over = true;
            later(GAP_MS, () -> {
                if (now == op) nextOperation();
            });
        }

        /**
         * An answer. One that comes after its time was up does not count for the next: Android starts that
         * one only once it has given this answer.
         */
        private void answered(UUID about, int status) {
            onMain(() -> {
                Operation op = now;
                if (op == null || !op.started || op.over || (about == null ? op.about != null : !about.equals(op.about))) return;
                if (status != BluetoothGatt.GATT_SUCCESS) listener.note("  answered with code " + status);
                finished(op);
            });
        }

        @Override
        public void onMtuChanged(BluetoothGatt g, int mtu, int status) {
            onMain(() -> listener.note("  size is " + mtu));
            answered(null, status);
        }

        @Override
        public void onDescriptorWrite(BluetoothGatt g, BluetoothGattDescriptor d, int status) {
            answered(d.getCharacteristic().getUuid(), status);
        }

        @Override
        public void onCharacteristicWrite(BluetoothGatt g, BluetoothGattCharacteristic c, int status) {
            answered(c.getUuid(), status);
        }

        @Override
        public void onCharacteristicRead(BluetoothGatt g, BluetoothGattCharacteristic c, byte[] value, int status) {
            if (status == BluetoothGatt.GATT_SUCCESS) came(c.getUuid(), value);
            answered(c.getUuid(), status);
        }

        @Override
        @SuppressWarnings("deprecation") // what Android 12 calls
        public void onCharacteristicRead(BluetoothGatt g, BluetoothGattCharacteristic c, int status) {
            onCharacteristicRead(g, c, c.getValue(), status);
        }

        @Override
        public void onCharacteristicChanged(BluetoothGatt g, BluetoothGattCharacteristic c, byte[] value) {
            came(c.getUuid(), value);
        }

        @Override
        @SuppressWarnings("deprecation") // what Android 12 calls
        public void onCharacteristicChanged(BluetoothGatt g, BluetoothGattCharacteristic c) {
            onCharacteristicChanged(g, c, c.getValue());
        }

        private void came(UUID characteristic, byte[] value) {
            if (value == null) return;
            byte[] copy = Arrays.copyOf(value, value.length);
            onMain(() -> listener.received(characteristic, copy));
        }
    }

    private interface Start {
        boolean run();
    }

    private static final class Operation {
        final String what;
        /** The characteristic it is about; null for the message size. */
        final UUID about;
        final Start start;
        long until;
        boolean started;
        boolean over;

        Operation(String what, UUID about, Start start) {
            this.what = what;
            this.about = about;
            this.start = start;
        }
    }
}
