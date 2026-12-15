import type { ContentBlockNode, RefPath, StructuredDocumentText, TextStyle } from '../../schema.js';
import type { ChunkContent } from './text.js';

/** A block as it stands over a segment's text: its type and ref, and a list's numbering */
export interface SegmentBlock {
	type: ContentBlockNode['type'];
	ref: RefPath;
	ordered?: boolean;
	startIndex?: number;
}
/** A stretch of text read from one text node */
export interface TextSegment {
	/** Offsets into the text read */
	start: number;
	end: number;
	/** The text node's ref, and the offset into its text the segment starts at */
	ref: RefPath;
	offset: number;
	/** The blocks over the text node, the outermost first and the one holding it last */
	blocks: SegmentBlock[];
	style?: TextStyle;
}
/** Text read from the structure, with the text's structure segment by segment, in the text's order */
export interface SegmentedContent extends ChunkContent {
	segments: TextSegment[];
}
/** A text node's ref with an offset into its text, [...ref, offset], or a  top-level block's edge, [index] */
export type ContentPoint = number[];
/** A document-order range between two content points */
export type ContentRange = [ContentPoint, ContentPoint];

/** Reads content ranges as text in reading order, with its sections and segments. `pageLabel` is the
 * first page's, and null for a snapshot or an EPUB without page numbers.
 * Excluded blocks' text is left out, except in a text node a range starts or ends in.
 * Returns null when the ranges don't resolve or have no text. */
export function getBlocksContent(structure: StructuredDocumentText, ranges: ContentRange[]): SegmentedContent | null;
