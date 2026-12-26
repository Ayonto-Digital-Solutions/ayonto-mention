/**
 * Environment shims for jsdom.
 *
 * They are polyfills for missing platform APIs, not stand-ins for any of this
 * repository's own code, and only installed when the environment has none.
 */

/**
 * jsdom implements no ResizeObserver. Real browsers, which is where a PCF
 * control actually runs, provide it, and CodeMirror makes one for every editor
 * where there is one. This fills the gap so that the tests go the same way.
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

/**
 * jsdom lays nothing out, and its ranges cannot say where their text stands.
 * The editor asks that when it measures a line, and when something is
 * dropped on it or pressed in it. An empty answer is the
 * truthful one here: nothing has a place. Only installed where it is missing.
 */
function noRectangles(): DOMRectList {
    const none: DOMRect[] = [];
    return Object.assign(none, { item: (): DOMRect | null => null });
}
// A test that runs without a page has no ranges either.
if (typeof Range !== "undefined") {
    const rangePrototype = Range.prototype as Partial<Range>;
    rangePrototype.getClientRects ??= noRectangles;
    rangePrototype.getBoundingClientRect ??= (): DOMRect => new DOMRect(0, 0, 0, 0);
}
