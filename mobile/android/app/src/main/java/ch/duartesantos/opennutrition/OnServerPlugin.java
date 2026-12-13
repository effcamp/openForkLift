package ch.duartesantos.opennutrition;

import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.net.Uri;
import androidx.core.content.pm.PackageInfoCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.Locale;
import java.util.regex.Pattern;

/**
 * Which openNutrition server this phone talks to (the iPhone app's OnServerPlugin.swift, same
 * methods and answers). The shell (mobile/shell) asks for it on the first start, checks it answers
 * like an openNutrition server (/api/v1/health), and saves it here, in the app's preferences,
 * before it navigates there.
 *
 * It is also the web view's gatekeeper: Capacitor asks every plugin about a navigation before its
 * own rules (shouldOverrideLoad), and this one lets the saved server's origin load inside the app.
 * Any other web address the page opens at the top level goes to the browser, as Capacitor does by
 * default, so no other site ever runs with the native plugins in reach.
 */
@CapacitorPlugin(name = "OnServer")
public class OnServerPlugin extends Plugin {

    static final String PREFS = "openNutrition";
    static final String KEY = "serverURL";
    /** Saved instead of an address: no server at all, the app's own database on this phone. */
    static final String LOCAL = "local";

    /** "Use on this phone only" was chosen (and this build carries the on-phone app). */
    static boolean isLocal(Context context) {
        return LOCAL.equals(prefs(context).getString(KEY, null));
    }

    private static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    /** The saved server as an origin (scheme, host, port; never a path), or null. */
    static String savedOrigin(Context context) {
        String saved = prefs(context).getString(KEY, null);
        return saved == null || LOCAL.equals(saved) ? null : originOf(Uri.parse(saved));
    }

    /** "https://food.example.org", "http://192.168.1.20:3000"; null when it is not a web address. */
    static String originOf(Uri url) {
        String scheme = url.getScheme() == null ? null : url.getScheme().toLowerCase(Locale.ROOT);
        String host = url.getHost() == null ? null : url.getHost().toLowerCase(Locale.ROOT);
        if (host == null || host.isEmpty() || !("https".equals(scheme) || "http".equals(scheme))) return null;
        int port = url.getPort();
        // the default port is no port: https://host:443 and https://host are the same server
        boolean standard = port == -1 || ("https".equals(scheme) && port == 443) || ("http".equals(scheme) && port == 80);
        // Uri.getHost() gives an IPv6 address without its brackets
        String authority = host.indexOf(':') >= 0 && !host.startsWith("[") ? "[" + host + "]" : host;
        return scheme + "://" + authority + (standard ? "" : ":" + port);
    }

    private static final Pattern IPV4 = Pattern.compile("^\\d{1,3}(\\.\\d{1,3}){3}$");
    private static final Pattern PRIVATE_V4 = Pattern.compile(
        "^(127\\.|10\\.|192\\.168\\.|172\\.(1[6-9]|2\\d|3[01])\\.|169\\.254\\.|100\\.(6[4-9]|[7-9]\\d|1[01]\\d|12[0-7])\\.).*"
    );
    private static final Pattern LOCAL_V6 = Pattern.compile("^(::1$|f[cd][0-9a-f]{2}:|fe[89ab][0-9a-f]:).*");

    /**
     * A host on the person's own network, the only kind that may be plain http:// (the same rule as
     * isLocalHost in mobile/shell/server.ts): localhost, a name without a dot, *.local, a private
     * IPv4 address (Tailscale's range included), or an IPv6 loopback, unique-local or link-local one.
     */
    static boolean isLocalHost(String host) {
        String h = host.toLowerCase(Locale.ROOT).replaceAll("^\\[|\\]$", "");
        if (h.equals("localhost") || h.endsWith(".local") || h.endsWith(".localhost")) return true;
        if (IPV4.matcher(h).matches()) return PRIVATE_V4.matcher(h).matches();
        if (h.indexOf(':') >= 0) return LOCAL_V6.matcher(h).matches();
        return h.indexOf('.') < 0;
    }

    @PluginMethod
    public void get(PluginCall call) {
        JSObject result = new JSObject();
        result.put("shell", bridge.getLocalUrl());
        String saved = savedOrigin(getContext());
        if (saved != null) result.put("url", saved);
        result.put("local", isLocal(getContext()));
        result.put("canLocal", OnWebViewClient.hasLocalApp(getContext()));
        String version = "";
        String build = "";
        try {
            PackageInfo info = getContext().getPackageManager().getPackageInfo(getContext().getPackageName(), 0);
            version = info.versionName == null ? "" : info.versionName;
            build = String.valueOf(PackageInfoCompat.getLongVersionCode(info));
        } catch (Exception e) {
            // our own package is always there; the version stays empty if not
        }
        result.put("version", version);
        result.put("build", build);
        result.put("platform", "android");
        call.resolve(result);
    }

    @PluginMethod
    public void set(PluginCall call) {
        String s = call.getString("url");
        if (LOCAL.equals(s)) {
            if (!OnWebViewClient.hasLocalApp(getContext())) {
                call.reject("this build has no on-phone app", "unavailable");
                return;
            }
            prefs(getContext()).edit().putString(KEY, LOCAL).apply();
            // no server, so no other origin gets the bridge
            allow(null, call);
            return;
        }
        Uri url = s == null ? null : Uri.parse(s);
        String origin = url == null ? null : originOf(url);
        if (origin == null) {
            call.reject("not a server address", "invalid");
            return;
        }
        if (origin.startsWith("http://") && !isLocalHost(url.getHost())) {
            call.reject("plain http only on the home network", "insecure");
            return;
        }
        prefs(getContext()).edit().putString(KEY, origin).apply();
        // the bridge for that server must be in place before the shell navigates there
        allow(origin, call);
    }

    @PluginMethod
    public void clear(PluginCall call) {
        prefs(getContext()).edit().remove(KEY).apply();
        allow(null, call);
    }

    private void allow(String origin, PluginCall call) {
        getActivity().runOnUiThread(() -> {
            RemoteBridge remote = getActivity() instanceof MainActivity ? ((MainActivity) getActivity()).remoteBridge() : null;
            if (remote != null) remote.allow(origin);
            call.resolve();
        });
    }

    /** true cancels, false loads it in the app, null leaves it to Capacitor (the browser for other sites). */
    @Override
    public Boolean shouldOverrideLoad(Uri url) {
        String origin = originOf(url);
        if (origin == null) return null;
        return origin.equals(savedOrigin(getContext())) ? Boolean.FALSE : null;
    }
}
