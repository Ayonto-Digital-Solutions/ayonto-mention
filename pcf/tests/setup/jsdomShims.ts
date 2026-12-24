/**
 * Environment shims for jsdom.
 *
 * jsdom implements no ResizeObserver. Real browsers, which is where a PCF
 * control actually runs, provide it, and CodeMirror makes one for every editor
 * where there is one. This fills the gap so that the tests go the same way.
 *
 * It is a polyfill for a missing platform API, not a stand-in for any of this
 * repository's own code, and it is only installed when the environment has none.
 */
class ResizeObserverShim implements ResizeObserver {
    public observe(): void {
        // Nothing is measured in jsdom; the callback simply never fires.
    }

    public unobserve(): void {
        // Nothing to stop observing.
    }

    public disconnect(): void {
        // Nothing to disconnect.
    }
}

globalThis.ResizeObserver ??= ResizeObserverShim;
