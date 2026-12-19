import { PDFPositionMapper } from './pdf.js';
import { EPUBPositionMapper } from './epub.js';
import { SnapshotPositionMapper } from './snapshot.js';
import { getDocument, mergeSpans } from './document.js';
import { contentOf, rangeSpans } from './content.js';

const formats = { pdf: PDFPositionMapper, epub: EPUBPositionMapper, snapshot: SnapshotPositionMapper };
const mappers = new WeakMap();

export function getMapper(structure) {
	let type = structure.metadata?.processor?.type;
	let Mapper = Object.hasOwn(formats, type) && formats[type];
	if (!Mapper) return null;
	let document = getDocument(structure);
	if (!mappers.has(document)) {
		mappers.set(document, new Mapper(document));
	}
	return mappers.get(document);
}

/**
 * Content ranges to reader positions: one selection's text, sections and
 * page label, with the positions the reader would store it as -- one per
 * page of a PDF, or per two pages where it runs onto the next; one per
 * section of an EPUB; one for a snapshot.
 * @param {import('../../schema').StructuredDocumentText} structure
 * @param {import('../../schema').PageContentRange[]} ranges
 * @returns {import('./positions').AnchorSelection | null} - Null when the
 *   ranges don't resolve
 */
export function getRangeSelection(structure, ranges) {
	let selected = selectionSpans(getDocument(structure), ranges);
	if (!selected?.length) return null;
	let positions = getMapper(structure).toSelectionPositions(selected);
	if (!positions?.length) return null;
	return { ...contentOf(structure, selected), positions };
}

// The spans between each range's points, trimmed of the whitespace at
// either end; null where the ranges don't resolve
function selectionSpans(document, ranges) {
	let spans = rangeSpans(document, ranges);
	if (!spans) return null;
	// Whitespace at the ends isn't selected text
	while (spans.length) {
		let first = spans[0], text = first.entry.node.text;
		while (first.start < first.end && /\s/u.test(text[first.start])) first.start++;
		if (first.start < first.end) break;
		spans.shift();
	}
	while (spans.length) {
		let last = spans.at(-1), text = last.entry.node.text;
		while (last.end > last.start && /\s/u.test(text[last.end - 1])) last.end--;
		if (last.end > last.start) break;
		spans.pop();
	}
	return spans;
}

/**
 * Reader positions to content ranges: for each position, the text it covers
 * as one range per text node in document order, or null when it covers
 * none or isn't a position.
 * @param {import('../../schema').StructuredDocumentText} structure
 * @param {import('./positions').Position[]} positions
 * @returns {Array<import('../../schema').PageContentRange[] | null>}
 */
export function getPositionRanges(structure, positions) {
	let mapper = getMapper(structure);
	return positions.map((position) => {
		if (!mapper || !position || typeof position !== 'object') return null;
		// Reader positions come from exact glyph geometry, while stored glyph
		// boxes are quantized and can poke out of a rectangle that covers
		// them, so glyphs count by their centers
		let found = mapper.toSpans([position], { byCenter: true });
		if (!found?.length) return null;
		// Recovery takes in the whitespace beside the glyphs a rectangle
		// covers, which the position doesn't
		let ranges = mergeSpans(found).map(({ entry, start, end }) => {
			let text = entry.node.text;
			while (start < end && /\s/u.test(text[start])) start++;
			while (end > start && /\s/u.test(text[end - 1])) end--;
			return start < end ? [[...entry.ref, start], [...entry.ref, end]] : null;
		}).filter(Boolean);
		return ranges.length ? ranges : null;
	});
}
