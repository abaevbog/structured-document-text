import type { StructuredDocumentText } from '../../schema.js';
import type { StructuredDocumentTextPackReader } from '../pack/reader.js';
import type { ChunkAnchor } from './anchors.js';
import type { ContentRange } from './content.js';

/** What a partial read has to resolve */
export interface PartialStructureRequest {
	anchors?: (ChunkAnchor | null)[];
	ranges?: ContentRange[];
}
/** The structure with only the blocks the request needs; the anchor and range functions
 * give the same results on it as on the whole structure */
export function readPartialStructure(reader: StructuredDocumentTextPackReader, request?: PartialStructureRequest): Promise<StructuredDocumentText>;
