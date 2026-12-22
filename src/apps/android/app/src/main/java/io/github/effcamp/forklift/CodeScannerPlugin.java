/*
 * Adapted from openNutrition's OnScanPlugin (apps/nutrition/mobile/android/.../OnScanPlugin.java),
 * AGPL-3.0, by its authors; see NOTICE.md.
 */
package io.github.effcamp.forklift;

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
import java.lang.ref.WeakReference;
import java.util.ArrayList;
import java.util.List;

/**
 * The gym check-in code scanner (lib/scan.ts: CodeScanner.scan({ formats }) answers
 * { barcodes: [{ rawValue, format }] }).
 *
 * It opens the app's own camera screen (ScanActivity), which reads the code with zxing-cpp, an
 * open-source reader inside the app with no network code of its own: neither the pictures nor
 * anything about the scan leave the phone. scanMany (lib/put-away.ts) keeps that screen open for one code
 * after the other: each is told to the page as `scanned`, which answers with what the screen says about
 * it (card), and a button on that card comes back as `pressed`. It replaces Google's ML Kit scanner, which is closed
 * source, came through Play services and sends usage logs to Google.
 */
@CapacitorPlugin(name = "CodeScanner")
public class CodeScannerPlugin extends Plugin {

    /** The words the page tells a closed scanner from an error by ("cancel"). */
    private static final String CANCELED = "scan canceled.";

    /** QR and the 1D codes the app can redraw (lib/qr.ts canRenderFmt), the only ones it looks for. */
    static final String[] ALL = { "QR_CODE", "CODE_128", "CODE_39", "EAN_13", "EAN_8", "UPC_A" };

    /** What a caller may ask for: the above, and UPC-E for the small codes on food (lib/food-barcode.ts). */
    static final String[] KNOWN = { "QR_CODE", "CODE_128", "CODE_39", "EAN_13", "EAN_8", "UPC_A", "UPC_E" };

    static boolean known(String name) {
        for (String f : KNOWN) if (f.equals(name)) return true;
        return false;
    }

    /** The page that hears of scans while the screen stays open. */
    private static WeakReference<CodeScannerPlugin> page = new WeakReference<>(null);

    /** Whether a page is there to hear of them: after Android ended the app behind the scanner, none is. */
    static boolean listening() {
        CodeScannerPlugin plugin = page.get();
        return plugin != null && plugin.getActivity() != null && !plugin.getActivity().isDestroyed();
    }

    static void scanned(String value, String format) {
        JSObject code = new JSObject();
        code.put("rawValue", value);
        code.put("format", format);
        tell("scanned", code);
    }

    static void pressed(String id) {
        tell("pressed", new JSObject().put("id", id));
    }

    private static void tell(String event, JSObject what) {
        CodeScannerPlugin plugin = page.get();
        if (plugin != null) plugin.notifyListeners(event, what);
    }

    @PluginMethod
    public void scan(PluginCall call) {
        startActivityForResult(call, scanner(call), "scanResult");
    }

    @PluginMethod
    public void scanMany(PluginCall call) {
        page = new WeakReference<>(this);
        Intent intent = scanner(call);
        intent.putExtra(ScanActivity.EXTRA_DONE, call.getString("done", ""));
        intent.putExtra(ScanActivity.EXTRA_HINT, call.getString("hint", ""));
        startActivityForResult(call, intent, "scanManyResult");
    }

    @ActivityCallback
    private void scanManyResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Intent data = result.getData();
        String error = data == null ? null : data.getStringExtra(ScanActivity.EXTRA_ERROR);
        if (error == null) call.resolve();
        else call.reject(error);
    }

    /** What the open screen says about the last code. */
    @PluginMethod
    public void card(PluginCall call) {
        ScanActivity.show(call.getData().toString());
        call.resolve();
    }

    @PluginMethod
    public void close(PluginCall call) {
        ScanActivity.close();
        call.resolve();
    }

    /** The camera screen, for the formats asked for. */
    private Intent scanner(PluginCall call) {
        List<String> formats = new ArrayList<>();
        JSArray wanted = call.getArray("formats", new JSArray());
        for (int i = 0; i < wanted.length(); i++) {
            String f = wanted.optString(i);
            if (known(f) && !formats.contains(f)) formats.add(f);
        }
        // nothing asked for (or nothing this scanner knows): every code the app can keep
        String[] list = formats.isEmpty() ? ALL : formats.toArray(new String[0]);
        Intent intent = new Intent(getContext(), ScanActivity.class);
        intent.putExtra(ScanActivity.EXTRA_FORMATS, list);
        return intent;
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
