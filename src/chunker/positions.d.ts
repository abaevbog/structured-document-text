import type { StructuredDocumentText } from '../../schema.js';
import type { ChunkContent } from './text.js';
import type { ContentRange } from './content.js';

export interface PDFPosition {
	pageIndex: number;
	rects: [number, number, number, number][];
	/** Existing adjacent-page Reader representation. */
	nextPageRects?: [number, number, number, number][];
}
export interface FragmentSelector {
	type: 'FragmentSelector';
	conformsTo: 'http://www.idpf.org/epub/linking/cfi/epub-cfi.html';
	value: string;
}
export interface TextPositionSelector {
	type: 'TextPositionSelector';
	start: number;
	end: number;
}
export interface CssSelector {
	type: 'CssSelector';
	value: string;
	refinedBy?: TextPositionSelector;
}
/** Existing reader source positions; no multi-page extension to their shapes. */
export type Position = PDFPosition | FragmentSelector | TextPositionSelector | CssSelector;

/** Selected text with its source positions */
export interface AnchorSelection extends ChunkContent {
	positions: Position[];
}

/** Content ranges to reader positions: one selection's text, sections and page label, with the
 * positions the reader would store it as. Null when the ranges don't resolve. */
export function getRangeSelection(structure: StructuredDocumentText, ranges: ContentRange[]): AnchorSelection | null;
/** Reader positions to content ranges: for each position, the text it covers as one range per
 * text node in document order, or null when it covers none. */
export function getPositionRanges(structure: StructuredDocumentText, positions: Position[]): Array<ContentRange[] | null>;
