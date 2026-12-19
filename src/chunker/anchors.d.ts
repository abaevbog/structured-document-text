import type { PageContentRange, StructuredDocumentText } from '../../schema.js';
import type { ChunkingOptions, TextChunk } from './text.js';
import type { SegmentedContent } from './content.js';
import type { CssSelector, FragmentSelector, Position, TextPositionSelector } from './positions.js';

export interface PDFChunkAnchor {
	pageRects: [pageIndex: number, left: number, bottom: number, right: number, top: number][];
}
export interface DOMChunkAnchor {
	selectors: (FragmentSelector | TextPositionSelector | CssSelector)[];
}
export type ChunkAnchor = PDFChunkAnchor | DOMChunkAnchor;

export interface Chunk extends TextChunk {
	/** Source coverage, which can exceed the chunk text; null if mapping fails. */
	anchor: ChunkAnchor | null;
}

/** Returns serializable chunks with source locations attached. DOM text may use broader element anchors.
 * Text without source anchors is omitted before chunking. Unresolvable mappings yield anchor: null.
 * Unsupported formats and unexpected programming errors still throw. */
export function getChunks(structure: StructuredDocumentText, options?: ChunkingOptions): Chunk[];
/** Recovers the text an anchor covers as content ranges, one per text node in reading order */
export function getAnchorRanges(structure: StructuredDocumentText, anchor: ChunkAnchor | null): PageContentRange[] | null;
/** Reads the text an anchor covers */
export function getAnchorContent(structure: StructuredDocumentText, anchor: ChunkAnchor | null): SegmentedContent | null;
/** Reader positions as an anchor over what they cover */
export function getPositionsAnchor(structure: StructuredDocumentText, positions: Position[]): ChunkAnchor | null;
/** Restores ordinary PDF line positions, one per page, or copies DOM selectors.
 * DOM conversion does not verify text recovery or Reader resolution. */
export function getAnchorPositions(structure: StructuredDocumentText, anchor: ChunkAnchor | null): Position[] | null;
