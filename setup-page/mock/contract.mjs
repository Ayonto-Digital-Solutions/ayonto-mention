/**
 * The data contract as the installed solution has it.
 *
 * `powerplatform/contract/ayonto_text.contract.json` keeps every list the way the first milestone
 * delivered it, and names under `additions` what a later one adds. Read without them, the file says
 * what 2.0 knew. This puts them where they belong, by the same rules as `.github/scripts/text_contract.py`,
 * which describes the format.
 */
import { readFileSync } from "node:fs";

const file = JSON.parse(readFileSync(new URL("../../powerplatform/contract/ayonto_text.contract.json", import.meta.url), "utf8"));

/** In the order they are delivered. */
const MILESTONES = ["M1", "M2", "M3"];
/** By which of its fields an entry of a list is found, the first it has. */
const IDENTITIES = ["name", "path", "request"];

const isObject = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
const identityOf = (entry) => (isObject(entry) ? entry[IDENTITIES.find((key) => Object.hasOwn(entry, key))] : undefined);

/** The list or the object an addition goes into. */
function placeOf(contract, path) {
  return path.split("/").reduce((node, part) => {
    if (isObject(node) && Object.hasOwn(node, part)) {
      return node[part];
    }
    const named = Array.isArray(node) ? node.filter((entry) => identityOf(entry) === part) : [];
    if (named.length === 1) {
      return named[0];
    }
    if (Array.isArray(node) && named.length === 0 && /^\d+$/.test(part) && Number(part) < node.length) {
      return node[Number(part)];
    }
    throw new Error(`The contract has no place ${path}.`);
  }, contract);
}

/** The contract with everything that is added up to a milestone. An addition that fits nowhere is an error. */
export function asOf(milestone, contract = file) {
  const whole = structuredClone(contract);
  const until = MILESTONES.indexOf(milestone);
  for (const { from, path, at, name, entry } of structuredClone(contract.additions)) {
    if (!MILESTONES.includes(from)) {
      throw new Error(`Nobody knows the milestone ${from}.`);
    }
    if (MILESTONES.indexOf(from) > until) {
      continue;
    }
    const place = placeOf(whole, path);
    if (Array.isArray(place) && Number.isInteger(at) && at >= 0 && at <= place.length) {
      place.splice(at, 0, entry);
    } else if (isObject(place) && typeof name === "string" && !Object.hasOwn(place, name)) {
      place[name] = entry;
    } else {
      throw new Error(`What ${from} adds does not fit into ${path}.`);
    }
  }
  return whole;
}

/** What Dataverse calls the two modes of a plug-in step. */
export const MODE = { synchronous: 0, asynchronous: 1 };

/** Everything the contract has today: what the solution delivers that ships this page. */
export const contract = asOf(MILESTONES.at(-1));

/** What 2.0 knew. A row it has stored lacks everything that came later. */
export const contractOf20 = asOf("M1");
