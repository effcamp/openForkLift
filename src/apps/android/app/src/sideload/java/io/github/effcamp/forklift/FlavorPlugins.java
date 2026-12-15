package io.github.effcamp.forklift;

/** The sideloaded APK has no extra plugins: it does not update itself, whoever installed it does. */
final class FlavorPlugins {
    private FlavorPlugins() {}

    static void register(MainActivity activity) {}
}
