/** Loads the script of the page without a browser. */
import { createRequire } from "node:module";
import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export { expect, test } from "@playwright/test";

/** The script is a classic one, and Node takes a file called `.js` in this folder for a module. */
export function loadPage() {
  const folder = mkdtempSync(join(tmpdir(), "setup-page-"));
  try {
    const copy = join(folder, "setup.cjs");
    copyFileSync(fileURLToPath(new URL("../../powerplatform/src/WebResources/ayonto_/mention/setup.js", import.meta.url)), copy);
    return createRequire(import.meta.url)(copy);
  } finally {
    rmSync(folder, { recursive: true });
  }
}
