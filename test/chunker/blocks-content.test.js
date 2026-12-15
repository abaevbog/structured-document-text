import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { getAnchorRanges, getBlocksContent } from '../../src/chunker/index.js';
import { dom, paragraph, textDocument } from './helpers.js';

// Each segment's text as a content range
let segmentRanges = segments => segments.map(segment =>
	[[...segment.ref, segment.offset], [...segment.ref, segment.offset + segment.end - segment.start]]);

// Top-level blocks first to last as one range between their edges
let run = (first, last) => [[[first], [last]]];

describe('reading content ranges', () => {
	let birds = () => textDocument([
		{ type: 'heading', content: [{ text: 'Birds' }] },
		paragraph('Owls hunt at night.'),
		paragraph('Hawks hunt by day.'),
		{ type: 'heading', content: [{ text: 'Fish' }] },
		paragraph('Pike wait in the reeds.'),
	], { outline: [{ title: 'Birds', ref: [0] }, { title: 'Fish', ref: [3] }] });

	it('gives a run of blocks\' text with its sections and segments', () => {
		let structure = birds();
		assert.deepEqual(getBlocksContent(structure, run(1, 2)), {
			text: 'Owls hunt at night.\n\nHawks hunt by day.',
			sections: [{ outlinePath: ['Birds'], start: 0 }],
			pageLabel: null,
			segments: [
				{ start: 0, end: 19, ref: [1, 0], offset: 0, blocks: [{ type: 'paragraph', ref: [1] }] },
				{ start: 21, end: 39, ref: [2, 0], offset: 0, blocks: [{ type: 'paragraph', ref: [2] }] },
			],
		});
		// A run over a heading starts a section where the heading is
		let { text, sections } = getBlocksContent(structure, run(2, 4));
		assert.equal(text, 'Hawks hunt by day.\n\nFish\n\nPike wait in the reeds.');
		assert.deepEqual(sections, [{ outlinePath: ['Birds'], start: 0 }, { outlinePath: ['Fish'], start: 20 }]);
	});

	it('reads between places in the text, and from one to a block\'s edge', () => {
		let structure = birds();
		assert.deepEqual(getBlocksContent(structure, [[[1, 0, 5], [1, 0, 9]]]), {
			text: 'hunt',
			sections: [{ outlinePath: ['Birds'], start: 0 }],
			pageLabel: null,
			segments: [{ start: 0, end: 4, ref: [1, 0], offset: 5, blocks: [{ type: 'paragraph', ref: [1] }] }],
		});
		assert.equal(getBlocksContent(structure, [[[1, 0, 10], [2, 0, 5]]]).text, 'at night.\n\nHawks');
		assert.equal(getBlocksContent(structure, [[[1, 0, 10], [2]]]).text, 'at night.\n\nHawks hunt by day.');
		assert.equal(getBlocksContent(structure, [[[1], [2, 0, 5]]]).text, 'Owls hunt at night.\n\nHawks');
		// Several ranges read in the text's order, what they share once
		assert.equal(getBlocksContent(structure, [[[2, 0, 0], [2, 0, 5]], [[1, 0, 0], [1, 0, 9]], [[1, 0, 5], [1, 0, 13]]]).text,
			'Owls hunt at\n\nHawks');
	});

	it('gives null for ranges that don\'t resolve', () => {
		let structure = birds();
		assert.equal(getBlocksContent(structure, [[[9, 0, 0], [9, 0, 2]]]), null);
		assert.equal(getBlocksContent(structure, [[[1, 0, 0], [1, 0, 99]]]), null);
		assert.equal(getBlocksContent(structure, [[[2, 0, 0], [1, 0, 4]]]), null);
		assert.equal(getBlocksContent(structure, [[[1, 0, 3], [1, 0, 3]]]), null);
		assert.equal(getBlocksContent(structure, [[[1, 0, 0], [1, 0, 4]], [[1, 0, 3]]]), null);
		assert.equal(getBlocksContent(structure, [[[0.5], [2]]]), null);
		assert.equal(getBlocksContent(structure, []), null);
		assert.equal(getBlocksContent(structure, 1), null);
	});

	it('leaves out the text of excluded blocks, but for text a range starts or ends in', () => {
		let structure = dom(['Owls hunt at night.', 'Page 4', 'Hawks hunt by day.'], 'snapshot', [1]);
		assert.equal(getBlocksContent(structure, run(0, 2)).text, 'Owls hunt at night.\n\nHawks hunt by day.');
		assert.equal(getBlocksContent(structure, run(1, 1)), null);
		assert.equal(getBlocksContent(structure, [[[0, 0, 5], [2, 0, 5]]]).text, 'hunt at night.\n\nHawks');
		assert.equal(getBlocksContent(structure, [[[1, 0, 0], [1, 0, 4]]]).text, 'Page');
		assert.equal(getBlocksContent(structure, [[[0], [1, 0, 4]]]).text, 'Owls hunt at night.\n\nPage');
		// A selection of the same ranges selects the same text
		for (let ranges of [run(0, 2), [[[0, 0, 5], [2, 0, 5]]], [[[1, 0, 0], [1, 0, 4]]], [[[0], [1, 0, 4]]]]) {
			assert.equal(getRangeSelection(structure, ranges).text, getBlocksContent(structure, ranges).text);
		}
		assert.equal(getRangeSelection(structure, run(1, 1)), null);
	});

	it('takes block edges past the document\'s ends as its ends', () => {
		let structure = dom(['One.', 'Two.', 'Three.'], 'epub');
		assert.deepEqual(getBlocksContent(structure, run(-5, 99)), getBlocksContent(structure, run(0, 2)));
		assert.equal(getBlocksContent(structure, run(1, 99)).text, 'Two.\n\nThree.');
		assert.equal(getBlocksContent(structure, run(2, 1)), null);
		assert.equal(getBlocksContent(structure, run(3, 9)), null);
	});

	it('reads an anchor\'s ranges as all the anchor covers', () => {
		let structure = dom(['Owls hunt at night.', 'Page 4', 'Hawks hunt   ', 'by day.'], 'snapshot', [1]);
		let selector = (start, end) => ({ selectors: [{ type: 'TextPositionSelector', start, end }] });
		// From inside the first block to inside the third, over the excluded one
		let ranges = getAnchorRanges(structure, selector(5, 30));
		assert.deepEqual(ranges, [[[0, 0, 5], [0, 0, 19]], [[1, 0, 0], [1, 0, 6]], [[2, 0, 0], [2, 0, 5]]]);
		let content = getBlocksContent(structure, ranges);
		assert.equal(content.text, 'hunt at night.\n\nPage 4\n\nHawks');
		// One range per segment of the text
		assert.deepEqual(ranges, segmentRanges(content.segments));
		// An anchor that doesn't resolve, or over nothing but whitespace
		assert.equal(getAnchorRanges(structure, null), null);
		assert.equal(getAnchorRanges(structure, selector(400, 410)), null);
		assert.equal(getAnchorRanges(structure, selector(35, 38)), null);
	});
});
