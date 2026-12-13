package ch.duartesantos.opennutrition;

import android.content.Context;
import android.net.Uri;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeWebViewClient;
import java.io.IOException;
import java.io.InputStream;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Two things on top of Capacitor's web view client.
 *
 * Errors: Capacitor shows the offline screen (server.errorPath) for every page that answers with
 * an HTTP error. A server that answers 404 for a page that does not exist, or 401 behind a
 * sign-in, is not away: its own answer is shown. Only "the server is not there" (a connection
 * error, which Capacitor handles in onReceivedError, or a gateway answering 5xx for it) gets the
 * offline screen.
 *
 * The on-phone app ("Use on this phone only"): its screens are files inside the APK, one .html per
 * page (a static export, scripts/local/build.mjs), next to the server picker. Capacitor would
 * answer every address without a file extension with the picker's index.html, so the address is
 * turned into the file that belongs to it before Capacitor serves it:
 *   /                    the app's start page, when the phone runs on its own (else the picker;
 *                        /?change=1 is always the picker)
 *   /settings/general    /settings/general.html
 *   /recipes/<any id>    /recipes/_.html and its data files: one exported page for every recipe
 * scripts/local/serve.mjs follows the same rules for testing in a desktop browser.
 */
class OnWebViewClient extends BridgeWebViewClient {

    /** The exported start page (the export's index.html, renamed so the picker keeps that name). */
    static final String APP_INDEX = "/app-index.html";
    private static final String ASSETS = "public";
    private static final Map<String, Boolean> known = new ConcurrentHashMap<>();

    private final Bridge bridge;

    OnWebViewClient(Bridge bridge) {
        super(bridge);
        this.bridge = bridge;
    }

    static boolean assetExists(Context context, String path) {
        Boolean hit = known.get(path);
        if (hit != null) return hit;
        boolean there;
        try (InputStream in = context.getAssets().open(ASSETS + path)) {
            there = true;
        } catch (IOException e) {
            there = false;
        }
        known.put(path, there);
        return there;
    }

    /** Was this APK built with the on-phone app in it? */
    static boolean hasLocalApp(Context context) {
        return assetExists(context, APP_INDEX) && assetExists(context, "/local/w/worker.js");
    }

    private static boolean hasExtension(String path) {
        int slash = path.lastIndexOf('/');
        return path.indexOf('.', slash + 1) >= 0;
    }

    /** The file to serve for this address, or null to leave the request as it is. */
    static String localPath(Context context, Uri url) {
        String path = url.getPath();
        if (path == null || path.isEmpty() || path.equals("/")) {
            boolean picker = "1".equals(url.getQueryParameter("change"));
            return !picker && OnServerPlugin.isLocal(context) && hasLocalApp(context) ? APP_INDEX : null;
        }
        if (path.contains("..")) return null;
        if (assetExists(context, path)) return null;
        if (!hasExtension(path) && assetExists(context, path + ".html")) return path + ".html";
        if (path.startsWith("/recipes/")) {
            String rest = path.substring("/recipes/".length());
            int cut = rest.length();
            for (int i = 0; i < rest.length(); i++) {
                char c = rest.charAt(i);
                if (c == '/' || c == '.') {
                    cut = i;
                    break;
                }
            }
            if (cut > 0 && !rest.substring(0, cut).equals("_")) {
                String alt = "/recipes/_" + rest.substring(cut);
                if (assetExists(context, alt)) return alt;
                if (!hasExtension(alt) && assetExists(context, alt + ".html")) return alt + ".html";
            }
        }
        return null;
    }

    @Override
    public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
        Uri url = request.getUrl();
        Uri local = Uri.parse(bridge.getLocalUrl());
        if (url != null && local.getHost() != null && local.getHost().equals(url.getHost()) && "GET".equalsIgnoreCase(request.getMethod())) {
            String file = localPath(view.getContext(), url);
            if (file != null) {
                final Uri to = url.buildUpon().path(file).build();
                return super.shouldInterceptRequest(view, new Rewritten(request, to));
            }
        }
        return super.shouldInterceptRequest(view, request);
    }

    @Override
    public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse errorResponse) {
        if (request.isForMainFrame() && errorResponse.getStatusCode() < 500) return;
        super.onReceivedHttpError(view, request, errorResponse);
    }

    /** The same request, for another file. */
    private static final class Rewritten implements WebResourceRequest {

        private final WebResourceRequest request;
        private final Uri url;

        Rewritten(WebResourceRequest request, Uri url) {
            this.request = request;
            this.url = url;
        }

        @Override
        public Uri getUrl() {
            return url;
        }

        @Override
        public boolean isForMainFrame() {
            return request.isForMainFrame();
        }

        @Override
        public boolean isRedirect() {
            return request.isRedirect();
        }

        @Override
        public boolean hasGesture() {
            return request.hasGesture();
        }

        @Override
        public String getMethod() {
            return request.getMethod();
        }

        @Override
        public Map<String, String> getRequestHeaders() {
            return request.getRequestHeaders();
        }
    }
}
