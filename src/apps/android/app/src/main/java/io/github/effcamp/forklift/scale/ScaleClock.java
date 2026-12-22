package io.github.effcamp.forklift.scale;

/** The time and "later", so that a test can turn the clock itself. */
interface ScaleClock {
    /** Milliseconds that only go forward. */
    long now();
    /** Unix time in seconds, which is what a scale's own clock is set to. */
    long unixSeconds();
    /** Runs it once after `ms`. The answer takes it back. */
    Runnable later(long ms, Runnable work);
}
