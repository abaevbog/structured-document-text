import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { deflateRawSync, inflateRawSync } from 'node:zlib';
import {
	getChunks, getAnchorContent, getAnchorPositions, getPositionRanges, getPositionsAnchor, getRangeSelection,
	readPartialStructure,
} from '../../src/chunker/index.js';
import { openStructuredDocumentTextPack } from '../../src/pack/reader.js';
import { packStructuredDocumentText } from '../../src/pack/writer.js';
import { discoverFixtures } from '../helpers.js';
import { rangesBetween, restore } from './helpers.js';

const fixtures = discoverFixtures();

async function openFixturePack(data) {
	let warn = console.warn;
	console.warn = () => {};
	let bytes;
	try {
		bytes = packStructuredDocumentText(restore(data), { deflate: b => new Uint8Array(deflateRawSync(b)) });
	}
	finally {
		console.warn = warn;
	}
	return openStructuredDocumentTextPack(bytes, { inflate: b => new Uint8Array(inflateRawSync(b)) });
}

let read = (structure, anchor) => [getAnchorContent(structure, anchor), getAnchorPositions(structure, anchor)];
let blockCount = structure => structure.content.filter(Boolean).length;

describe('reading part of a pack', () => {
	for (let { format, name, data } of fixtures) {
		it(`${format}/${name}: resolves anchors, selections and positions as the whole structure does`, async () => {
			let reader = await openFixturePack(data);
			let whole = await reader.materialize();
			let counts = [];
			// At most 40 anchors spread over the document
			let chunks = getChunks(whole);
			let step = Math.ceil(chunks.length / 40);
			for (let { anchor } of chunks.filter((chunk, i) => i % step === 0)) {
				let partial = await readPartialStructure(reader, { anchors: [anchor] });
				assert.deepEqual(read(partial, anchor), read(whole, anchor));
				// A selection over the middle of the anchor's text, and the positions it's stored as
				let { text } = getAnchorContent(whole, anchor);
				let ranges = rangesBetween(whole, anchor, Math.floor(text.length / 3), Math.ceil(text.length * 2 / 3));
				if (!ranges?.length) continue;
				partial = await readPartialStructure(reader, { ranges });
				counts.push(blockCount(partial));
				let selection = getRangeSelection(whole, ranges);
				assert.deepEqual(getRangeSelection(partial, ranges), selection);
				if (!selection) continue;
				let { positions } = selection;
				partial = await readPartialStructure(reader, { anchors: [getPositionsAnchor(whole, positions)] });
				assert.deepEqual(getPositionRanges(partial, positions), getPositionRanges(whole, positions));
			}
			assert.ok(counts.length, 'Fixture must give selections');
			assert.ok(counts.every(count => count < whole.content.length), 'A selection reads part of the pack');
		});
	}

	it('reads only the pages a PDF anchor is on, with the paragraphs continued onto them', async () => {
		let { data } = fixtures.find(({ format, name }) => format === 'pdf' && name === '1');
		let reader = await openFixturePack(data);
		let whole = await reader.materialize();
		let continued = getChunks(whole).find(({ anchor }) => {
			let page = anchor.pageRects[0][0];
			return anchor.pageRects.every(rect => rect[0] === page)
				&& whole.content.some((block, index) => block.previousPart && pageOf(whole, index) === page
					&& pageOf(whole, block.previousPart[0]) !== page);
		});
		assert.ok(continued, 'Fixture must have a page continuing a paragraph from the one before');
		let partial = await readPartialStructure(reader, { anchors: [continued.anchor] });
		let pages = new Set(partial.content.flatMap((block, index) => block ? [pageOf(whole, index)] : []));
		assert.equal(pages.size, 2);
		assert.deepEqual(read(partial, continued.anchor), read(whole, continued.anchor));
	});

	for (let { format, name, data } of fixtures.filter(({ format }) => format !== 'pdf')) {
		it(`${format}/${name}: reads only the storage chunks an anchor is in`, async () => {
			let reader = await openFixturePack(data);
			let starts = reader.index.chunkBlockStarts;
			let whole = await reader.materialize();
			let storageChunkOf = index => starts.findLastIndex(start => start <= index);
			// Every anchor, to cover the ones at the ends of a storage chunk
			for (let { anchor } of getChunks(whole)) {
				let partial = await readPartialStructure(reader, { anchors: [anchor] });
				assert.deepEqual(read(partial, anchor), read(whole, anchor));
				let own = getAnchorContent(whole, anchor).segments.map(segment => storageChunkOf(segment.ref[0]));
				let loaded = new Set(partial.content.flatMap((block, index) => block ? [storageChunkOf(index)] : []));
				assert.deepEqual([...loaded].sort((a, b) => a - b),
					Array.from({ length: Math.max(...own) - Math.min(...own) + 1 }, (unused, i) => Math.min(...own) + i));
			}
		});
	}

	for (let { format, name, data } of fixtures) {
		it(`${format}/${name}: resolves other positions on the blocks read for an anchor`, async () => {
			let reader = await openFixturePack(data);
			let whole = await reader.materialize();
			let chunks = getChunks(whole);
			// Positions from the end of one chunk into the start of the next
			let positions = chunks.slice(0, -1).flatMap(({ anchor }, i) => {
				let { length } = getAnchorContent(whole, anchor).text;
				let ranges = [
					...rangesBetween(whole, anchor, length - 20, length) ?? [],
					...rangesBetween(whole, chunks[i + 1].anchor, 0, 20) ?? [],
				];
				return getRangeSelection(whole, ranges)?.positions ?? [];
			});
			let expected = getPositionRanges(whole, positions);
			let cut = 0;
			for (let { anchor } of chunks) {
				let partial = await readPartialStructure(reader, { anchors: [anchor] });
				let found = getPositionRanges(partial, positions);
				positions.forEach((position, j) => {
					let ranges = expected[j]?.filter(([from]) => partial.content[from[0]]) ?? [];
					let fits = ranges.length === expected[j]?.length;
					if (ranges.length && !fits) cut++;
					// An EPUB position with an end outside the blocks read doesn't resolve
					assert.deepEqual(found[j], ranges.length && (fits || format !== 'epub') ? ranges : null);
				});
			}
			if (format === 'epub') assert.ok(cut, 'Fixture must have a position running out of the blocks read');
		});
	}

	it('reads the whole structure for a selector that can\'t be placed', async () => {
		let unplaced = {
			epub: [
				{ type: 'FragmentSelector', value: 'epubcfi(/6/9998!/4/2/1:0)' },
				{ type: 'FragmentSelector', value: 'epubcfi(/6/2!/4/2~1.5)' },
			],
			snapshot: [
				{ type: 'TextPositionSelector', start: 1e12, end: 1e12 + 5 },
				{ type: 'CssSelector', value: 'body > nothing:nth-child(999)' },
			],
		};
		for (let [format, selectors] of Object.entries(unplaced)) {
			let { data } = fixtures.findLast(fixture => fixture.format === format);
			let reader = await openFixturePack(data);
			let whole = await reader.materialize();
			for (let selector of selectors) {
				let anchor = { selectors: [selector] };
				let partial = await readPartialStructure(reader, { anchors: [anchor] });
				assert.equal(blockCount(partial), whole.content.length);
				assert.deepEqual(read(partial, anchor), read(whole, anchor));
			}
		}
	});
});

function pageOf(structure, blockIndex) {
	return structure.catalog.pages.findIndex(page => page.contentRange
		&& page.contentRange[0][0] <= blockIndex && blockIndex < page.contentRange[1][0]);
}
