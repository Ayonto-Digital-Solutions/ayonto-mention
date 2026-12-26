/**
 * The table the images are kept in, as Microsoft delivers it. `imageReference`
 * in `powerplatform/contract/ayonto_text.contract.json` names the same table
 * and columns, and a test holds the two together. `imageUrl` is not in there:
 * it is only looked at, never written.
 */
import { isDataverseId } from "../../domain/recordContext";

export const IMAGE_TABLE = "msdyn_richtextfile";
/** The name of the table in an address. */
const IMAGE_SET = "msdyn_richtextfiles";

export const IMAGE_COLUMN = {
    id: "msdyn_richtextfileid",
    /** The image itself. */
    image: "msdyn_imageblob",
    /** Set by the platform, and null as long as the row holds no image. */
    imageUrl: "msdyn_imageblob_url",
    name: "msdyn_name",
    parentId: "msdyn_parentid",
    parentEntity: "msdyn_parententityname",
    parentColumn: "msdyn_parententity_fieldname",
} as const;

/** The length of each of the text columns above. A longer value the platform would refuse, and the image with it. */
export const TEXT_COLUMN_LENGTH = 100;

/**
 * Where the browser gets an image from: the Web API of the environment the
 * page came from. It starts at the root of that page and names no host, so it
 * leads nowhere else. `size=full` is the image as it was stored; without it
 * there is only a preview of 144 pixels.
 *
 * Built from a checked identifier and nothing else. Null for anything that is
 * none.
 */
export function imageAddress(imageId: string): string | null {
    return isDataverseId(imageId) ? `/api/data/v9.2/${IMAGE_SET}(${imageId})/${IMAGE_COLUMN.image}/$value?size=full` : null;
}
