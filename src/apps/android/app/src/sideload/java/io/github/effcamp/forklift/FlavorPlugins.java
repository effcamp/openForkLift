package io.github.effcamp.forklift;

/** The sideloaded APK updates itself (AppUpdatePlugin): no store does it for this build. */
final class FlavorPlugins {
    private FlavorPlugins() {}

    static void register(MainActivity activity) {
        activity.registerFlavorPlugin(AppUpdatePlugin.class);
    }
}
