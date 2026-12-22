package io.github.effcamp.forklift;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.IOException;

/** The app's private files, each always whole (SaveFile). Same folder as the Filesystem plugin's Directory.Data. */
@CapacitorPlugin(name = "SaveFile")
public class SaveFilePlugin extends Plugin {
    private interface Work {
        JSObject run(File dir, String name) throws IOException;
    }

    // Capacitor calls the methods of its plugins one after the other, each to its end.
    private void with(PluginCall call, Work work) {
        String name = call.getString("name");
        if (name == null || !name.matches("[\\w.-]+\\.json")) {
            call.reject("no such file name");
            return;
        }
        try {
            call.resolve(work.run(getContext().getFilesDir(), name));
        } catch (IOException | RuntimeException | OutOfMemoryError e) {
            call.reject(String.valueOf(e.getMessage()));
        }
    }

    /** { data }: the file's text, null when there is none. */
    @PluginMethod
    public void read(PluginCall call) {
        with(call, (dir, name) -> {
            JSObject ret = new JSObject();
            String data = SaveFile.read(dir, name);
            ret.put("data", data == null ? org.json.JSONObject.NULL : data);
            return ret;
        });
    }

    @PluginMethod
    public void write(PluginCall call) {
        with(call, (dir, name) -> {
            String data = call.getString("data");
            if (data == null) throw new IOException("nothing to write");
            SaveFile.write(dir, name, data);
            return new JSObject();
        });
    }

    @PluginMethod
    public void drop(PluginCall call) {
        with(call, (dir, name) -> {
            SaveFile.drop(dir, name);
            return new JSObject();
        });
    }
}
