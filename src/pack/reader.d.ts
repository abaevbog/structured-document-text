import type { ContentBlockNode, RefPath, StructuredDocumentText } from '../../schema';

type Bytes = ArrayBuffer | ArrayBufferView;

/** Where a pack's bytes are read from, a part at a time */
export interface PackByteSource {
	byteLength: number;
	read(offset: number, length: number): Bytes | Promise<Bytes>;
}

export interface PackReaderOptions {
	/** Raw DEFLATE inflate */
	inflate(bytes: Uint8Array): Bytes;
}

/** A pack opened for reading its parts without inflating the rest */
export interface StructuredDocumentTextPackReader {
	header: {
		packVersion: number;
		schemaVersion: string;
		indexLength: number;
	};
	index: {
		metadataLength: number;
		catalogLength: number;
		/** Where each storage chunk starts in the compressed content, then the content's length */
		chunkByteOffsets: ArrayLike<number>;
		/** The index of the first top-level block of each storage chunk, then the block count */
		chunkBlockStarts: ArrayLike<number>;
	};
	getMetadata(): Promise<StructuredDocumentText['metadata']>;
	getCatalog(): Promise<StructuredDocumentText['catalog']>;
	getTopLevelBlockCount(): number;
	/** The node at a ref, null when there is none */
	getBlock(ref: RefPath): Promise<object | null>;
	/** Top-level blocks from one index to another, inclusive, clamped to the document */
	getBlocks(startBlock: number, endBlock: number): Promise<ContentBlockNode[]>;
	/** The top-level blocks a page's content range spans */
	getPageBlocks(pageIndex: number): Promise<ContentBlockNode[]>;
	/** The whole structure */
	materialize(): Promise<StructuredDocumentText>;
}

export function openStructuredDocumentTextPack(
	input: Bytes | PackByteSource,
	options: PackReaderOptions
): Promise<StructuredDocumentTextPackReader>;
