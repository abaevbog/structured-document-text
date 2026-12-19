import { compareRefs, splitContentPoint } from '../range.js';
import { getChains, getDocument, indexSpans, mergeSpans, readingOrder } from './document.js';
import { outlinePathAt, pageLabel, sameOutlinePath } from './chunks.js';

const refEntries = new WeakMap();

/**
 * Read content ranges as text in reading order, with its sections, first
 * page's label and segments: which text node and blocks each stretch of the
 * text comes from. Text in excluded blocks is left out, as chunking leaves
 * it out.
 * @param {import('../../schema').StructuredDocumentText} structure
 * @param {import('../../schema').PageContentRange[]} ranges
 * @returns {import('./content').SegmentedContent | null} - Null when the
 *   ranges don't resolve or have no text
 */
export function getBlocksContent(structure, ranges) {
	let document = getDocument(structure);
	let spans = rangeSpans(document, ranges);
	if (!spans?.length) return null;
	spans = readingOrder(document, mergeSpans(spans));
	let content = { ...contentOf(structure, spans), segments: describeSpans(document, spans) };
	return content.text ? content : null;
}

// Whether a block is excluded, itself or by a block over it
function isExcluded(document, index) {
	for (; index !== null; index = document.blocks[index].parent) {
		if (document.blocks[index].block.flowClass === 'excluded') return true;
	}
	return false;
}

// The indexed text's entries as segments: offsets into the text, the point
// in the structure the segment starts at, and the blocks over it, the
// outermost first
function describeSpans(document, spans) {
	// A block's type and ref, and a list's numbering
	let describe = ({ block, ref }) => ({ type: block.type, ref,
		...(block.ordered != null ? { ordered: block.ordered } : {}),
		...(block.startIndex != null ? { startIndex: block.startIndex } : {}) });
	return indexSpans(spans).entries.map(({ span, start, end }) => {
		let { entry } = span;
		let blocks = [];
		for (let index = entry.blockIndex; index !== null; index = document.blocks[index].parent) {
			blocks.unshift(describe(document.blocks[index]));
		}
		let segment = { start, end, ref: entry.ref, offset: span.start, blocks };
		if (entry.node.style) segment.style = entry.node.style;
		return segment;
	});
}

// The document's spans between each range's boundaries, in the ranges'
// order; null for a malformed range, a place on no text node, or places in
// text that are out of order or have nothing between them. A boundary at a
// block is before the block, so a range ending there leaves the block out;
// one past the last block is the document's end.
// Text in excluded blocks is left out, except in a text node a place is in.
export function rangeSpans(document, ranges) {
	if (!Array.isArray(ranges) || !ranges.length) return null;
	if (!refEntries.has(document)) {
		refEntries.set(document, new Map(document.entries.map(entry => [entry.ref.join('.'), entry])));
	}
	let entries = refEntries.get(document);
	// A boundary as an entry's index and an offset into its text: a place in
	// a text node, or the start of the first text at or after a block
	let point = (value) => {
		if (!Array.isArray(value) || !value.length || !value.every(Number.isInteger)) return null;
		let { ref, offset } = splitContentPoint(value, document.structure.content);
		if (offset === undefined) return { index: firstEntryFrom(document, ref), offset: 0, edge: true };
		let entry = entries.get(ref.join('.'));
		return entry && offset >= 0 && offset <= entry.node.text.length ? { index: entry.index, offset } : null;
	};
	let spans = [];
	for (let range of ranges) {
		let [start, end] = Array.isArray(range) && range.length === 2 ? range.map(point) : [null, null];
		if (!start || !end) return null;
		if (start.index > end.index || (start.index === end.index && start.offset >= end.offset)) {
			if (start.edge || end.edge) continue;
			return null;
		}
		let last = end.edge ? end.index - 1 : end.index;
		for (let index = start.index; index <= last; index++) {
			let entry = document.entries[index];
			let pointed = (index === start.index && !start.edge) || (index === end.index && !end.edge);
			if (!pointed && isExcluded(document, entry.blockIndex)) continue;
			spans.push({ entry, start: index === start.index ? start.offset : 0,
				end: index === end.index ? end.offset : entry.node.text.length });
		}
	}
	return spans;
}

// The index of the first text node at or after a ref in document order, the
// number of text nodes when there's none
function firstEntryFrom(document, ref) {
	let low = 0, high = document.entries.length;
	while (low < high) {
		let middle = (low + high) >> 1;
		if (compareRefs(document.entries[middle].ref, ref) < 0) low = middle + 1;
		else high = middle;
	}
	return low;
}

// The spans' text with the page at its start, and where each section in it
// starts, the first at the text's start
export function contentOf(structure, spans) {
	let document = getDocument(structure);
	let chains = getChains(document);
	let paths = new Map();
	// A later part of a continued paragraph reads in the section its paragraph starts in
	let sectionOf = (entry) => {
		let first = chains[entry.index];
		if (!paths.has(first)) paths.set(first, outlinePathAt(structure, document.entries[first].ref));
		return paths.get(first);
	};
	let { text, entries } = indexSpans(spans);
	let { entry, start } = spans[0];
	let sections = [{ outlinePath: sectionOf(entry), start: 0 }];
	for (let { span, start: at } of entries) {
		let outlinePath = sectionOf(span.entry);
		if (!sameOutlinePath(outlinePath, sections.at(-1).outlinePath)) sections.push({ outlinePath, start: at });
	}
	return { text, sections, pageLabel: pageLabel(structure, entry, start) };
}
