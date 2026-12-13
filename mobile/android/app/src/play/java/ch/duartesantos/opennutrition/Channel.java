package ch.duartesantos.opennutrition;

import com.getcapacitor.BridgeActivity;

/**
 * The Google Play build: Play installs the updates, so there is no updater here (no OnUpdate
 * plugin, no look at the project site, no REQUEST_INSTALL_PACKAGES). The server's pages hide
 * Settings → Updates when the OnUpdate plugin is missing.
 */
final class Channel {
    static final String NAME = "play";

    private Channel() {}

    static void registerPlugins(BridgeActivity activity) {}

    static void started(BridgeActivity activity) {}

    static void handle(BridgeActivity activity, android.content.Intent intent) {}
}
