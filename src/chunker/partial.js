import { getContentRangeBlockSpan } from '../range.js';
import { buildDomMapIndex, matchDomMapSelector } from '../dom/snapshot/dommap.js';
import { originalOffset } from './dom.js';

const CFI_ASSERTIONS = /\[(?:\^.|[^\]^])*\]/gs;

/**
 * Read and materialize only the blocks that contain the requested anchors
 * or ranges.
 *
 * A PDF's blocks are found exactly, through its catalog's pages.
 *
 * An EPUB's or snapshot's blocks are found by binary search over the pack's
 * storage chunks; the whole structure is read when an anchor can't be placed.
 * @param {import('../pack/reader').StructuredDocumentTextPackReader} reader
 * @param {import('./partial').PartialStructureRequest} [request]
 * @returns {Promise<import('../../schema').StructuredDocumentText>}
 */
export async function readPartialStructure(reader, { anchors = [], ranges = [] } = {}) {
	let metadata = await reader.getMetadata();
	let catalog = await reader.getCatalog();
	let type = metadata?.processor?.type;
	let total = reader.getTopLevelBlockCount();
	let content = new Array(total);
	let wanted = new Set();
	// Ranges come in reading order, which can run back in the document. A
	// range that ends at a top-level block leaves the block out.
	let indexes = list(ranges).flatMap(range => list(range).slice(0, 2).map((point, i) => (
		Array.isArray(point) && Number.isInteger(point[0]) ? point[0] - (i === 1 && point.length === 1 ? 1 : 0) : null
	))).filter(index => index !== null);
	let span = indexes.length ? [Math.min(...indexes), Math.max(...indexes)] : null;
	if (span) addBlocks(wanted, span[0], span[1], total);
	if (type === 'pdf') {
		for (let index of findPageBlocks(catalog, total, list(anchors), span)) wanted.add(index);
	}
	else {
		let selectors = list(anchors).flatMap(anchor => list(anchor?.selectors));
		let found = selectors.length ? await findDOMBlocks(reader, type, catalog, selectors) : [];
		if (!found) return reader.materialize();
		for (let { first, blocks } of found) blocks.forEach((block, i) => content[first + i] = block);
	}
	let load = async (wanted) => {
		for (let [first, last] of runsOf([...wanted].filter(index => !content[index]))) {
			(await reader.getBlocks(first, last)).forEach((block, i) => content[first + i] = block);
		}
	};
	await load(wanted);
	// The earlier parts of continued paragraphs, for sections and reading order
	for (let missing = continuedFrom(content); missing.size; missing = continuedFrom(content)) {
		await load(missing);
	}
	return { schemaVersion: reader.header.schemaVersion, metadata, catalog, content };
}

// Malformed input reads nothing, to resolve as null as it would against the whole
function list(value) {
	return Array.isArray(value) ? value : [];
}

// Add the block indexes from one to another, kept within the document
function addBlocks(wanted, first, last, total) {
	for (let index = Math.max(0, first); index <= Math.min(total - 1, last); index++) wanted.add(index);
}

// The top-level blocks of the pages a PDF's anchors are on, and of the pages
// a span of blocks [first, last] is on: a selection's lines are drawn around
// the rest of its pages' text
function findPageBlocks(catalog, total, anchors, span) {
	let pages = (catalog?.pages ?? []).map(page => getContentRangeBlockSpan(page?.contentRange, total));
	let wanted = new Set();
	let addPage = (pageIndex) => {
		let page = pages[pageIndex];
		if (page) addBlocks(wanted, page.startIndex, page.endIndexExclusive - 1, total);
	};
	for (let anchor of anchors) {
		for (let rect of list(anchor?.pageRects)) addPage(rect?.[0]);
	}
	if (span) {
		let [first, last] = span;
		pages.forEach((page, pageIndex) => {
			if (page && page.startIndex <= last && page.endIndexExclusive > first) addPage(pageIndex);
		});
	}
	return wanted;
}

// The top-level blocks of an EPUB or snapshot pack holding what some
// selectors select, by the pack's storage chunks they are in, each
// { first, blocks } with its first block's index; null when a selector can't
// be placed. Blocks are stored in source order, so a storage chunk's first
// and last say whether a place in the source is before, in or after it, and
// a binary search finds the one it's in.
async function findDOMBlocks(reader, type, catalog, selectors) {
	let order = type === 'epub' ? epubOrder : type === 'snapshot' ? snapshotOrder(catalog) : null;
	let starts = reader.index?.chunkBlockStarts;
	if (!order || !starts) return null;
	let read = new Map();
	let readStorageChunk = async (index) => {
		if (!read.has(index)) {
			let blocks = await reader.getBlocks(starts[index], starts[index + 1] - 1);
			read.set(index, { first: starts[index], blocks, extent: order.extent(blocks) });
		}
		return read.get(index);
	};
	// The storage chunk a point is in, null when it can't be placed
	let locate = async (point) => {
		let low = 0, high = starts.length - 2;
		while (low <= high) {
			let middle = (low + high) >> 1;
			let side = order.side(point, (await readStorageChunk(middle)).extent);
			if (side === null) return null;
			if (side === 0) return middle;
			if (side < 0) high = middle - 1;
			else low = middle + 1;
		}
		return null;
	};
	let wanted = new Set();
	for (let selector of selectors) {
		let points = order.points(selector);
		if (!points) return null;
		let found = [];
		for (let point of points) {
			let index = await locate(point);
			if (index === null) return null;
			found.push(index);
		}
		// With everything between the selector's ends
		for (let index = Math.min(...found); index <= Math.max(...found); index++) wanted.add(index);
	}
	return Promise.all([...wanted].map(readStorageChunk));
}

// An EPUB's places in the source are CFI paths, compared step by step
const epubOrder = {
	// The ends of what a CFI selects, null for one that can't be ordered
	points(selector) {
		let parts = typeof selector?.value === 'string'
			&& selector.value.replace(CFI_ASSERTIONS, '').match(/^epubcfi\((.*)\)$/s)?.[1].split(',');
		if (!parts || (parts.length !== 1 && parts.length !== 3)) return null;
		let points = (parts.length === 1 ? parts : [parts[0] + parts[1], parts[0] + parts[2]]).map(cfiSteps);
		return points.every(Boolean) ? points : null;
	},
	// The paths of the first and last blocks that have one
	extent(blocks) {
		let paths = blocks.map(block => cfiSteps(block?.anchor?.selectorMap)).filter(Boolean);
		return paths.length ? { first: paths[0], last: paths.at(-1) } : null;
	},
	// -1, 0 or 1 for a point before, in or after the blocks; a point inside
	// the last block's element is in them
	side(point, extent) {
		if (!extent) return null;
		if (compareSteps(point, extent.first) < 0) return -1;
		let { last } = extent;
		return compareSteps(point, last) <= 0 || last.every((step, i) => step === point[i]) ? 0 : 1;
	},
};

// A snapshot's places in the source are offsets into the body's text; an
// element's comes from the catalog's DOM map
function snapshotOrder(catalog) {
	let dom;
	let ends = (start, range) => (Number.isSafeInteger(range.start) && Number.isSafeInteger(range.end)
		&& range.start >= 0 && range.end > range.start
		? [{ offset: start + range.start }, { offset: start + range.end - 1 }] : null);
	return {
		// The first and last offsets of what a selector selects, an element's
		// with its selector, to find the block that stands for it
		points(selector) {
			if (selector?.type === 'TextPositionSelector') return ends(0, selector);
			if (selector?.type !== 'CssSelector' || typeof selector.value !== 'string') return null;
			dom ??= buildDomMapIndex(catalog?.domMap);
			let element = dom && matchDomMapSelector(dom, selector.value)?.node;
			if (!element) return null;
			if (selector.refinedBy != null) {
				return selector.refinedBy.type === 'TextPositionSelector' ? ends(element.textStart, selector.refinedBy) : null;
			}
			let { textStart: offset, textLength: length } = element;
			return length > 0
				? [{ offset, selector: selector.value }, { offset: offset + length - 1, selector: selector.value }]
				: [{ offset, selector: selector.value, empty: true }];
		},
		// Where the blocks' source text starts and ends, and their selectors
		extent(blocks) {
			let first = null, end = null, selectors = new Set();
			let visit = (node) => {
				if (typeof node?.text === 'string') {
					let stream = node.anchor?.stream;
					let length = originalOffset(node, 0, node.text.length);
					if (!Number.isSafeInteger(stream) || stream < 0 || length === null) return;
					first ??= stream;
					end = stream + length;
					return;
				}
				if (typeof node?.anchor?.selectorMap === 'string') selectors.add(node.anchor.selectorMap);
				for (let child of node?.content ?? []) visit(child);
			};
			blocks.forEach(visit);
			return { first, end, selectors };
		},
		// -1, 0 or 1 for a point before, in or after the blocks. An element
		// without text shares its offset with the text after it, so one that
		// isn't among the blocks is before them.
		side(point, { first, end, selectors }) {
			if (point.selector !== undefined && selectors.has(point.selector)) return 0;
			if (first === null) return null;
			if (point.empty ? point.offset <= first : point.offset < first) return -1;
			return point.offset < end ? 0 : 1;
		},
	};
}

// A CFI path's steps as numbers, without assertions or a character offset;
// null for anything but a plain path
function cfiSteps(path) {
	if (typeof path !== 'string') return null;
	path = path.replace(CFI_ASSERTIONS, '');
	return /^(?:!?\/\d+)+(?::\d+)?$/.test(path) ? path.replace(/:\d+$/, '').match(/\d+/g).map(Number) : null;
}

// Document order of two CFI paths: an element is before what's inside it
function compareSteps(a, b) {
	for (let i = 0; i < a.length && i < b.length; i++) {
		if (a[i] !== b[i]) return a[i] - b[i];
	}
	return a.length - b.length;
}

// Top-level blocks not yet read that the read blocks continue from
function continuedFrom(content) {
	let missing = new Set();
	let visit = (block) => {
		if (!block || typeof block.text === 'string') return;
		let index = block.previousPart?.[0];
		if (Number.isInteger(index) && index >= 0 && index < content.length && !content[index]) missing.add(index);
		for (let child of block.content ?? []) visit(child);
	};
	for (let block of content) visit(block);
	return missing;
}

// Sorted block indexes as runs of consecutive ones, [first, last]
function runsOf(indexes) {
	let runs = [];
	for (let index of [...indexes].sort((a, b) => a - b)) {
		if (runs.at(-1)?.[1] === index - 1) runs.at(-1)[1] = index;
		else runs.push([index, index]);
	}
	return runs;
}
