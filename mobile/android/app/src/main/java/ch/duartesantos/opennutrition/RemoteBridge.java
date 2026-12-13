package ch.duartesantos.opennutrition;

import android.webkit.WebView;
import androidx.webkit.JavaScriptReplyProxy;
import androidx.webkit.ScriptHandler;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import com.getcapacitor.Bridge;
import com.getcapacitor.Logger;
import com.getcapacitor.MessageHandler;
import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.util.Collections;
import java.util.HashSet;
import java.util.Set;

/**
 * Gives the saved server's pages the native bridge.
 *
 * On Android, Capacitor puts its bridge script (window.Capacitor) only into its own local pages,
 * and its message channel (window.androidBridge) only accepts the local origin and the hosts of
 * server.allowNavigation, which are fixed at build time. This app's server is whatever the person
 * typed into the picker, so both are set up here, for exactly one more origin: the saved server.
 * Nothing else gets them: other sites open in the browser (OnServerPlugin.shouldOverrideLoad), and
 * a frame from another origin inside a page matches neither rule.
 *
 * Capacitor keeps the bridge script and its message handler private, so they are reached by
 * reflection: Bridge.getJSInjector, JSInjector.getScriptString, Bridge.msgHandler and
 * MessageHandler.javaScriptReplyProxy. The Capacitor version is pinned in mobile/package.json;
 * check this class when it is raised. If any of it is missing the app still runs: the shell works,
 * the server's pages load as a plain web page without the native scanner and reminders.
 */
final class RemoteBridge {

    private static final String TAG = "RemoteBridge";
    private static final String JS_OBJECT = "androidBridge";

    private final WebView webView;
    private final String localOrigin;
    private final String script;
    private final MessageHandler messageHandler;
    private final Field replyProxy;
    private ScriptHandler scriptHandler;

    private RemoteBridge(WebView webView, String localOrigin, String script, MessageHandler messageHandler, Field replyProxy) {
        this.webView = webView;
        this.localOrigin = localOrigin;
        this.script = script;
        this.messageHandler = messageHandler;
        this.replyProxy = replyProxy;
    }

    /** null when this web view or this Capacitor cannot do it. Call on the main thread, after the bridge is built. */
    static RemoteBridge attach(Bridge bridge) {
        if (
            !WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT) ||
            !WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER) ||
            bridge.getConfig().isUsingLegacyBridge()
        ) {
            Logger.warn(TAG, "This web view is too old for the bridge on server pages");
            return null;
        }
        try {
            Method getJSInjector = Bridge.class.getDeclaredMethod("getJSInjector");
            getJSInjector.setAccessible(true);
            // a JSInjector, a class of Capacitor's own package: read through reflection as well
            Object injector = getJSInjector.invoke(bridge);
            if (injector == null) throw new IllegalStateException("no bridge script");
            Method getScriptString = injector.getClass().getDeclaredMethod("getScriptString");
            getScriptString.setAccessible(true);
            String script = (String) getScriptString.invoke(injector);
            Field msgHandler = Bridge.class.getDeclaredField("msgHandler");
            msgHandler.setAccessible(true);
            MessageHandler handler = (MessageHandler) msgHandler.get(bridge);
            Field proxy = MessageHandler.class.getDeclaredField("javaScriptReplyProxy");
            proxy.setAccessible(true);
            if (script == null || handler == null) throw new IllegalStateException("no bridge script or message handler");
            return new RemoteBridge(bridge.getWebView(), bridge.getLocalUrl(), script, handler, proxy);
        } catch (Exception e) {
            Logger.error(TAG, "Capacitor's bridge is not where it was: server pages run without it", e);
            return null;
        }
    }

    /**
     * Lets this origin ("https://food.example.org", "http://192.168.1.20:3000"), and no other
     * server, use the bridge from its next page load on; null for none. Main thread only.
     */
    void allow(String origin) {
        if (scriptHandler != null) {
            scriptHandler.remove();
            scriptHandler = null;
        }
        Set<String> origins = new HashSet<>();
        origins.add(localOrigin);
        try {
            if (origin != null) {
                scriptHandler = WebViewCompat.addDocumentStartJavaScript(webView, script, Collections.singleton(origin));
                origins.add(origin);
            }
        } catch (IllegalArgumentException e) {
            Logger.error(TAG, "Not an origin the web view takes: " + origin, e);
        }
        // Capacitor's own listener, again, for the shell and the server (a listener's origins cannot be changed).
        WebViewCompat.removeWebMessageListener(webView, JS_OBJECT);
        WebViewCompat.addWebMessageListener(
            webView,
            JS_OBJECT,
            origins,
            (view, message, sourceOrigin, isMainFrame, reply) -> {
                if (!isMainFrame) {
                    Logger.warn(TAG, "Plugin execution is allowed in Main Frame only");
                    return;
                }
                setReplyProxy(reply);
                messageHandler.postMessage(message.getData());
            }
        );
        // The page that is open right now (the shell, asking for this) still talks through the
        // listener that was just removed, and a reply through its proxy may not arrive. Without a
        // proxy Capacitor answers with evaluateJavascript, which reaches whatever page is open;
        // the next page's first message brings a new proxy.
        setReplyProxy(null);
    }

    private void setReplyProxy(JavaScriptReplyProxy reply) {
        try {
            replyProxy.set(messageHandler, reply);
        } catch (IllegalAccessException e) {
            // Capacitor then answers through evaluateJavascript, which reaches the page as well
        }
    }
}
