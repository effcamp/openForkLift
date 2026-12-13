package ch.duartesantos.opennutrition;

import android.os.Bundle;
import android.webkit.WebView;
import androidx.activity.OnBackPressedCallback;
import com.getcapacitor.BridgeActivity;

/**
 * The app's one screen: Capacitor's web view. It always starts on the bundled shell
 * (https://localhost, mobile/shell): the server picker on the first start, afterwards a short hop
 * to the saved server. Everything the person sees after that is their own openNutrition server,
 * with the native plugins reachable through window.Capacitor (src/lib/client/native.ts on the
 * server side), as in the iPhone app (ios/App/App/MainViewController.swift).
 *
 * Capacitor only loads the plugins that come from npm packages by itself; the ones that live in
 * the app are registered here.
 */
public class MainActivity extends BridgeActivity {

    private RemoteBridge remoteBridge;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(OnServerPlugin.class);
        registerPlugin(OnScanPlugin.class);
        registerPlugin(OnFilesPlugin.class);
        registerPlugin(OnHealthPlugin.class);
        // the sideloaded APK adds its updater, the Play build nothing (src/<channel>/…/Channel.java)
        Channel.registerPlugins(this);
        super.onCreate(savedInstanceState);
        if (bridge == null) return;

        // The saved server's pages get the bridge too (Capacitor alone gives it to the shell only).
        // Set before the first page commits; with no server saved yet Capacitor's own setup stays as it is.
        remoteBridge = RemoteBridge.attach(bridge);
        String saved = OnServerPlugin.savedOrigin(this);
        if (remoteBridge != null && saved != null) remoteBridge.allow(saved);

        bridge.setWebViewClient(new OnWebViewClient(bridge));

        Channel.started(this);

        // Back (the button or the gesture) goes back in the web view's history, and leaves the app
        // where there is nothing to go back to. The offline screen sits on top of the page that
        // failed, so going back from it would only fail again: it leaves the app as well.
        getOnBackPressedDispatcher().addCallback(
            this,
            new OnBackPressedCallback(true) {
                @Override
                public void handleOnBackPressed() {
                    WebView webView = bridge.getWebView();
                    String url = webView.getUrl();
                    boolean offline = url != null && url.startsWith(bridge.getLocalUrl() + "/offline.html");
                    if (!offline && webView.canGoBack()) webView.goBack();
                    else moveTaskToBack(true);
                }
            }
        );
    }

    @Override
    protected void onNewIntent(android.content.Intent intent) {
        super.onNewIntent(intent);
        // the page asks OnUpdate.opened() whether it was the update notification (sideloaded APK)
        setIntent(intent);
        Channel.handle(this, intent);
    }

    RemoteBridge remoteBridge() {
        return remoteBridge;
    }
}
