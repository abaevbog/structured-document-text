import { PDFPositionMapper } from './pdf.js';
import { getDocument, indexSpans, mergeSpans, readingOrder } from './document.js';
import { iterateChunks } from './chunks.js';
import { getBlocksContent } from './content.js';
import { getMapper } from './positions.js';

/**
 * Split text and attach source anchors before discarding source spans.
 * DOM element anchors provide locations for synthetic text; PDF text requires text maps.
 * @param {import('../../schema').StructuredDocumentText} structure
 * @param {import('./text').ChunkingOptions} [options]
 * @returns {import('./anchors').Chunk[]}
 */
export function getChunks(structure, options) {
	let mapper = getMapper(structure);
	if (!mapper) throw new TypeError('Unsupported SDT processor type');
	let chunks = [];
	for (let { spans, ...chunk } of iterateChunks(structure, options)) {
		let anchor;
		if (mapper instanceof PDFPositionMapper) anchor = mapper.toAnchor(spans);
		else {
			let selectors = mapper.toPositions(spans);
			anchor = selectors?.length && selectors.every(Boolean) ? { selectors } : null;
		}
		chunks.push({ ...chunk, anchor });
	}
	return chunks;
}

/**
 * Recover the text an anchor covers, as the content ranges of that text:
 * one per text node, in reading order. 
 * Read as blocks content, the ranges give the anchor's text.
 * @param {import('../../schema').StructuredDocumentText} structure
 * @param {import('./anchors').ChunkAnchor | null} anchor
 * @returns {import('../../schema').PageContentRange[] | null} - Null when the
 *   anchor doesn't resolve or covers no text
 */
export function getAnchorRanges(structure, anchor) {
	let spans = recoverSpans(structure, anchor);
	let ranges = spans && indexSpans(spans).entries
		.map(({ span }) => [[...span.entry.ref, span.start], [...span.entry.ref, span.end]]);
	return ranges?.length ? ranges : null;
}

/**
 * Read the text an anchor covers, as its ranges read as blocks content.
 * @param {import('../../schema').StructuredDocumentText} structure
 * @param {import('./anchors').ChunkAnchor | null} anchor
 * @returns {import('./content').SegmentedContent | null} - Null when the
 *   anchor doesn't resolve or covers no text
 */
export function getAnchorContent(structure, anchor) {
	let ranges = getAnchorRanges(structure, anchor);
	return ranges && getBlocksContent(structure, ranges);
}

// A recovered anchor's spans in reading order, null when it doesn't resolve
function recoverSpans(structure, anchor) {
	let positions = readAnchor(structure, anchor);
	if (!positions) return null;
	let spans = getMapper(structure)?.toSpans(positions);
	if (!spans?.length) return null;
	return readingOrder(getDocument(structure), mergeSpans(spans));
}

// Convert anchor to positions
export function getAnchorPositions(structure, anchor) {
	let positions = readAnchor(structure, anchor);
	if (!positions) return null;
	return structure.metadata?.processor?.type === 'pdf'
		? getMapper(structure).resolvePositions(positions) : positions;
}

// Convert positions to an anchor
export function getPositionsAnchor(structure, positions) {
	if (!Array.isArray(positions) || !positions.length) return null;
	if (structure.metadata?.processor?.type !== 'pdf') return { selectors: [...positions] };
	return { pageRects: positions.flatMap(({ pageIndex, rects = [], nextPageRects = [] }) => [
		...rects.map(rect => [pageIndex, ...rect]),
		...nextPageRects.map(rect => [pageIndex + 1, ...rect]),
	]) };
}

// Validate the envelope and translate it to the existing mapper inputs.
// Group PDF rectangles by page so a missing page cannot silently disappear.
function readAnchor(structure, anchor) {
	if (!anchor || typeof anchor !== 'object' || Array.isArray(anchor)
			|| 'nextPageRects' in anchor || 'nextPageIndex' in anchor) return null;
	let type = structure.metadata?.processor?.type;
	if (type === 'pdf') {
		if ('selectors' in anchor || !Array.isArray(anchor.pageRects) || !anchor.pageRects.length) return null;
		let pages = new Map();
		for (let rect of anchor.pageRects) {
			if (!Array.isArray(rect) || rect.length !== 5 || !Number.isInteger(rect[0]) || rect[0] < 0
					|| !rect.slice(1).every(Number.isFinite) || rect[1] > rect[3] || rect[2] > rect[4]) return null;
			if (!pages.has(rect[0])) pages.set(rect[0], []);
			pages.get(rect[0]).push(rect.slice(1));
		}
		return [...pages].map(([pageIndex, rects]) => ({ pageIndex, rects }));
	}
	if (type !== 'epub' && type !== 'snapshot' || 'pageRects' in anchor
			|| !Array.isArray(anchor.selectors) || !anchor.selectors.length) return null;
	for (let selector of anchor.selectors) if (!validSelector(selector, type)) return null;
	return anchor.selectors.map(selector => ({ ...selector,
		...(selector.refinedBy ? { refinedBy: { ...selector.refinedBy } } : {}) }));
}

function validSelector(selector, type) {
	if (!selector || typeof selector !== 'object' || Array.isArray(selector)) return false;
	if (type === 'epub') return selector.type === 'FragmentSelector' && typeof selector.value === 'string' && !!selector.value;
	if (selector.type === 'TextPositionSelector') return validTextRange(selector);
	return selector.type === 'CssSelector' && typeof selector.value === 'string' && !!selector.value
		&& (selector.refinedBy == null || validTextRange(selector.refinedBy));
}

function validTextRange(selector) {
	return selector.type === 'TextPositionSelector' && Number.isSafeInteger(selector.start)
		&& Number.isSafeInteger(selector.end) && selector.start >= 0 && selector.end >= selector.start;
}
