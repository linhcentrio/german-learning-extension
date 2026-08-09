/**
 * DeutschMeister — Text Chunker
 * ================================
 * Ported from VibeClaw/knowledge/chunker.js.
 * Splits text into overlapping chunks for embedding & RAG.
 */

const DEFAULT_CHUNK_SIZE = 500;    // chars
const DEFAULT_OVERLAP = 50;        // overlap chars

function chunkText(text, options = {}) {
    const chunkSize = options.chunkSize || DEFAULT_CHUNK_SIZE;
    const overlap = options.overlap || DEFAULT_OVERLAP;
    const metadata = options.metadata || {};

    if (!text || text.length === 0) return [];

    // Clean text
    const cleaned = text.replace(/\n{3,}/g, '\n\n').trim();
    if (cleaned.length <= chunkSize) {
        return [{ text: cleaned, position: 0, metadata }];
    }

    const chunks = [];
    let start = 0;

    while (start < cleaned.length) {
        let end = Math.min(start + chunkSize, cleaned.length);

        // Try to break at sentence boundary
        if (end < cleaned.length) {
            const lastPeriod = cleaned.lastIndexOf('. ', end);
            const lastNewline = cleaned.lastIndexOf('\n', end);
            const breakPoint = Math.max(lastPeriod, lastNewline);
            if (breakPoint > start + chunkSize * 0.5) {
                end = breakPoint + 1;
            }
        }

        chunks.push({
            text: cleaned.substring(start, end).trim(),
            position: chunks.length,
            metadata: { ...metadata, startChar: start, endChar: end }
        });

        start = end - overlap;
        if (start >= cleaned.length) break;
    }

    return chunks;
}

function estimateTokens(text) {
    return Math.ceil(text.length / 4);
}

// Export
if (typeof window !== 'undefined') {
    window.DMChunker = { chunkText, estimateTokens };
}
if (typeof globalThis !== 'undefined') {
    globalThis.DMChunker = globalThis.DMChunker || { chunkText, estimateTokens };
}
