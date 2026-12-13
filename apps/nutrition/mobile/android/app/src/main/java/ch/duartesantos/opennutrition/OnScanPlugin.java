package ch.duartesantos.opennutrition;

import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.ArrayList;
import java.util.List;

/**
 * The barcode scanner on Android, under the name the server's pages already call
 * (src/lib/client/nativeScan.ts: BarcodeScanner.scan({ formats }) answers { barcodes: [{ rawValue, format }] }).
 *
 * It opens the app's own camera screen (ScanActivity), which reads the code with zxing-cpp, an
 * open-source reader inside the app that has no network code of its own: neither the pictures nor
 * anything about the scan leave the phone. Google's ML Kit was used here before and sends usage
 * logs to Google, which an app that keeps everything with its owner does not do. The iPhone's
 * partner (ios/App/App/OnScanPlugin.swift) uses the camera's own barcode reading in iOS.
 */
@CapacitorPlugin(name = "BarcodeScanner")
public class OnScanPlugin extends Plugin {

    /** The words the iPhone plugin uses; the page tells a closed scanner from an error by "cancel". */
    private static final String CANCELED = "scan canceled.";

    /** The four codes on food packages, the only ones the scanner looks for. */
    static final String[] FOOD = { "EAN_13", "EAN_8", "UPC_A", "UPC_E" };

    static boolean known(String name) {
        for (String f : FOOD) if (f.equals(name)) return true;
        return false;
    }

    @PluginMethod
    public void scan(PluginCall call) {
        List<String> formats = new ArrayList<>();
        JSArray wanted = call.getArray("formats", new JSArray());
        for (int i = 0; i < wanted.length(); i++) {
            String f = wanted.optString(i);
            if (known(f) && !formats.contains(f)) formats.add(f);
        }
        // nothing asked for (or nothing this scanner knows): the four codes on food packages
        String[] list = formats.isEmpty() ? FOOD : formats.toArray(new String[0]);
        Intent intent = new Intent(getContext(), ScanActivity.class);
        intent.putExtra(ScanActivity.EXTRA_FORMATS, list);
        startActivityForResult(call, intent, "scanResult");
    }

    @ActivityCallback
    private void scanResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Intent data = result.getData();
        if (result.getResultCode() == Activity.RESULT_OK && data != null && data.getStringExtra(ScanActivity.EXTRA_VALUE) != null) {
            JSObject barcode = new JSObject();
            barcode.put("rawValue", data.getStringExtra(ScanActivity.EXTRA_VALUE));
            barcode.put("displayValue", data.getStringExtra(ScanActivity.EXTRA_VALUE));
            String format = data.getStringExtra(ScanActivity.EXTRA_FORMAT);
            barcode.put("format", format == null ? "UNKNOWN" : format);
            JSArray barcodes = new JSArray();
            barcodes.put(barcode);
            JSObject answer = new JSObject();
            answer.put("barcodes", barcodes);
            call.resolve(answer);
            return;
        }
        String error = data == null ? null : data.getStringExtra(ScanActivity.EXTRA_ERROR);
        call.reject(error == null ? CANCELED : error);
    }

    @PluginMethod
    public void isSupported(PluginCall call) {
        JSObject answer = new JSObject();
        answer.put("supported", getContext().getPackageManager().hasSystemFeature(PackageManager.FEATURE_CAMERA_ANY));
        call.resolve(answer);
    }
}
