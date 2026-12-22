package io.github.effcamp.forklift;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/**
 * Holds a barcode up to the scanner that stays open (ScanActivity), in the debug build only: an emulator's
 * camera sees a drawn room. Everything after the reading itself is the real thing. Only adb may send it
 * (android.permission.DUMP); e2e/README.md has the command.
 *
 *   adb shell am broadcast -n io.github.effcamp.forklift.test/io.github.effcamp.forklift.FakeScanReceiver \
 *     --es code 4006381333931 --es format EAN_13
 */
public class FakeScanReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        String code = intent.getStringExtra("code");
        String format = intent.getStringExtra("format");
        if (code != null) ScanActivity.pretend(code, format == null ? "EAN_13" : format);
    }
}
