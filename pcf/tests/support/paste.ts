import { renderBlocks } from "../../src/domain/paste/blocks";
import { collectBlocks } from "../../src/domain/paste/collect";
import { readPasted } from "../../src/domain/paste/nodes";
import { readPaste } from "../../src/domain/pasteToMarkdown";
import type { UrlPolicy } from "../../src/domain/urlPolicy";

/**
 * Converts pasted HTML to Markdown and fails the test when the conversion
 * gives up.
 *
 * `pasteToMarkdown` answers a failure with an empty string, and a test that
 * only asks what is not in the result would take that for a pass. So the tests
 * convert through this, and a failure is an error unless a test asks for it.
 *
 * Called without a policy it passes none, as a caller without one would.
 */
export function converted(html: string, policy?: UrlPolicy): string {
    const reading = policy === undefined ? readPaste(html) : readPaste(html, policy);
    if (reading.failure !== null) {
        const cause = reading.failure === "unreadable" ? reading.cause : undefined;
        // Written onto the error, which the declarations the tests are compiled with do not know yet.
        throw Object.assign(new Error(`The pasted HTML was not converted: ${reading.failure}`), { cause });
    }
    return reading.markdown;
}

/**
 * Converts pasted HTML of any size: the steps of the conversion without the
 * limits `readPaste` puts in front of them.
 *
 * For what the steps themselves have to hold up to. No caller gets HTML this
 * long through today, and the steps are not to depend on that.
 */
export function convertedOfAnySize(html: string, policy: UrlPolicy = {}): string {
    const root = readPasted(html, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY);
    if (root === null) {
        throw new Error("The parser gave a document without a root element.");
    }
    return renderBlocks(collectBlocks(root, policy), () => undefined);
}
