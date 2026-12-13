package ch.duartesantos.opennutrition;

import android.content.Intent;
import android.net.Uri;
import android.util.Base64;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;

/**
 * Hands a file the app made (an export, a backup) to Android's share sheet, from where the person
 * saves it to their files, a cloud drive or sends it on. In a browser these are plain downloads;
 * a web view has no downloads folder of its own.
 *
 * save({ name, mime, data }): data is the file's bytes in base64.
 */
@CapacitorPlugin(name = "OnFiles")
public class OnFilesPlugin extends Plugin {

    @PluginMethod
    public void save(PluginCall call) {
        String name = call.getString("name", "opennutrition-export");
        String mime = call.getString("mime", "application/octet-stream");
        String data = call.getString("data");
        if (data == null) {
            call.reject("no data", "invalid");
            return;
        }
        // a file name, never a path
        String safe = name.replaceAll("[^A-Za-z0-9._-]", "_");
        if (safe.isEmpty() || safe.startsWith(".")) safe = "opennutrition-export";
        try {
            File dir = new File(getContext().getCacheDir(), "exports");
            File[] old = dir.listFiles();
            if (old != null) for (File f : old) f.delete();
            if (!dir.exists() && !dir.mkdirs()) throw new java.io.IOException("no folder");
            File out = new File(dir, safe);
            try (FileOutputStream fo = new FileOutputStream(out)) {
                fo.write(Base64.decode(data, Base64.DEFAULT));
            }
            Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", out);
            Intent send = new Intent(Intent.ACTION_SEND).setType(mime).putExtra(Intent.EXTRA_STREAM, uri).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            getActivity().startActivity(Intent.createChooser(send, safe));
            call.resolve(new JSObject().put("shared", true));
        } catch (Exception e) {
            call.reject("The file could not be saved", "failed");
        }
    }
}
