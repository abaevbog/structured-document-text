import { getChains, getDocument, indexSpans, mergeSpans, readingOrder } from './document.js';
import { outlinePathAt, pageLabel, sameOutlinePath } from './chunks.js';

const refEntries = new WeakMap();

/**
 * Read content ranges as text in reading order, with its sections, first
 * page's label and segments: which text node and blocks each stretch of the
 * text comes from. Text in excluded blocks is left out, as chunking leaves
 * it out.
 * @param {import('../../schema').StructuredDocumentText} structure
 * @param {import('./content').ContentRange[]} ranges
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

// The document's spans between each range's points, in the ranges' order;
// null for a malformed range, a point on no text node, or points in text
// that are out of order or have nothing between them. A block's edge is its
// first text as a start and its last as an end, and may have none to give.
// Text in excluded blocks is left out, except in a text node a point is in.
export function rangeSpans(document, ranges) {
	if (!Array.isArray(ranges) || !ranges.length) return null;
	if (!refEntries.has(document)) {
		refEntries.set(document, new Map(document.entries.map(entry => [entry.ref.join('.'), entry])));
	}
	let entries = refEntries.get(document);
	let count = document.blockStarts.length - 1;
	// A point as an entry's index and an offset into its text
	let point = (value, isEnd) => {
		if (!Array.isArray(value) || !value.length || !value.every(Number.isInteger)) return null;
		if (value.length === 1) {
			let block = Math.min(count, Math.max(0, value[0] + (isEnd ? 1 : 0)));
			let index = document.blockStarts[block] - (isEnd ? 1 : 0);
			return { index, offset: isEnd ? document.entries[index]?.node.text.length ?? 0 : 0, edge: true };
		}
		let entry = entries.get(value.slice(0, -1).join('.')), offset = value.at(-1);
		return entry && offset >= 0 && offset <= entry.node.text.length ? { index: entry.index, offset } : null;
	};
	let spans = [];
	for (let range of ranges) {
		let [start, end] = Array.isArray(range) && range.length === 2
			? [point(range[0], false), point(range[1], true)] : [null, null];
		if (!start || !end) return null;
		if (start.index > end.index || (start.index === end.index && start.offset >= end.offset)) {
			if (start.edge || end.edge) continue;
			return null;
		}
		for (let index = start.index; index <= end.index; index++) {
			let entry = document.entries[index];
			let pointed = (index === start.index && !start.edge) || (index === end.index && !end.edge);
			if (!pointed && isExcluded(document, entry.blockIndex)) continue;
			spans.push({ entry, start: index === start.index ? start.offset : 0,
				end: index === end.index ? end.offset : entry.node.text.length });
		}
	}
	return spans;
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
