/**
 * DeutschMeister — Vector Store
 * ================================
 * Ported from VibeClaw/knowledge/vector-store.js.
 * IndexedDB-backed store for German texts + semantic search.
 */

const VECTOR_DB_NAME = 'dm_vectors';
const VECTOR_DB_VERSION = 1;
const VECTOR_DOCS_STORE = 'documents';
const VECTOR_CHUNKS_STORE = 'chunks';

class VectorStore {
    constructor() {
        this._db = null;
    }

    async _getDb() {
        if (this._db) return this._db;
        return new Promise((resolve, reject) => {
            const request = indexedDB.open(VECTOR_DB_NAME, VECTOR_DB_VERSION);
            request.onupgradeneeded = (event) => {
                const db = event.target.result;
                if (!db.objectStoreNames.contains(VECTOR_DOCS_STORE)) {
                    const docStore = db.createObjectStore(VECTOR_DOCS_STORE, { keyPath: 'id' });
                    docStore.createIndex('source', 'source', { unique: false });
                    docStore.createIndex('type', 'type', { unique: false });
                }
                if (!db.objectStoreNames.contains(VECTOR_CHUNKS_STORE)) {
                    const chunkStore = db.createObjectStore(VECTOR_CHUNKS_STORE, { keyPath: 'id' });
                    chunkStore.createIndex('docId', 'docId', { unique: false });
                }
            };
            request.onsuccess = (event) => {
                this._db = event.target.result;
                resolve(this._db);
            };
            request.onerror = () => reject(request.error);
        });
    }

    /**
     * Add a German text document (article, lesson, etc.)
     */
    async addDocument(text, metadata = {}) {
        const Embedder = globalThis.DMEmbedder || window.DMEmbedder;
        const Chunker = globalThis.DMChunker || window.DMChunker;
        if (!Embedder || !Chunker) throw new Error('Embedder/Chunker not loaded');

        const db = await this._getDb();
        const docId = `doc_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

        const chunks = Chunker.chunkText(text, {
            metadata: { docId, source: metadata.source || 'manual' }
        });
        if (chunks.length === 0) throw new Error('No chunks generated');

        const embeddings = await Embedder.embedBatch(chunks.map(c => c.text));

        const doc = {
            id: docId,
            title: metadata.title || text.substring(0, 80) + '...',
            source: metadata.source || 'manual',
            type: metadata.type || 'article',
            language: metadata.language || 'de',
            chunkCount: chunks.length,
            tokenEstimate: Chunker.estimateTokens(text),
            createdAt: Date.now()
        };
        await this._put(VECTOR_DOCS_STORE, doc);

        for (let i = 0; i < chunks.length; i++) {
            await this._put(VECTOR_CHUNKS_STORE, {
                id: `${docId}_chunk_${i}`,
                docId,
                text: chunks[i].text,
                position: chunks[i].position,
                embedding: Array.from(embeddings[i]),
                metadata: chunks[i].metadata
            });
        }

        return { docId, chunkCount: chunks.length, tokenEstimate: Chunker.estimateTokens(text) };
    }

    /**
     * Semantic search — find most relevant chunks
     */
    async search(query, topK = 5) {
        const Embedder = globalThis.DMEmbedder || window.DMEmbedder;
        if (!Embedder) throw new Error('Embedder not loaded');

        const queryVec = await Embedder.embed(query);
        const allChunks = await this._getAll(VECTOR_CHUNKS_STORE);

        const scored = allChunks.map(chunk => {
            const chunkVec = new Float32Array(chunk.embedding);
            const score = Embedder.cosineSimilarity(queryVec, chunkVec);
            return { text: chunk.text, score, docId: chunk.docId, position: chunk.position };
        });

        scored.sort((a, b) => b.score - a.score);
        return scored.slice(0, topK);
    }

    async listDocuments() {
        return await this._getAll(VECTOR_DOCS_STORE);
    }

    async deleteDocument(docId) {
        const db = await this._getDb();
        const allChunks = await this._getAll(VECTOR_CHUNKS_STORE);
        const toDelete = allChunks.filter(c => c.docId === docId);
        const tx = db.transaction(VECTOR_CHUNKS_STORE, 'readwrite');
        for (const chunk of toDelete) tx.objectStore(VECTOR_CHUNKS_STORE).delete(chunk.id);
        await new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onerror = () => reject(tx.error); });
        await this._delete(VECTOR_DOCS_STORE, docId);
    }

    async getStats() {
        const docs = await this._getAll(VECTOR_DOCS_STORE);
        const chunks = await this._getAll(VECTOR_CHUNKS_STORE);
        return {
            documentCount: docs.length,
            chunkCount: chunks.length,
            totalTokens: docs.reduce((sum, d) => sum + (d.tokenEstimate || 0), 0)
        };
    }

    async clear() {
        const db = await this._getDb();
        await new Promise((resolve, reject) => {
            const tx = db.transaction([VECTOR_DOCS_STORE, VECTOR_CHUNKS_STORE], 'readwrite');
            tx.objectStore(VECTOR_DOCS_STORE).clear();
            tx.objectStore(VECTOR_CHUNKS_STORE).clear();
            tx.oncomplete = resolve;
            tx.onerror = () => reject(tx.error);
        });
    }

    // ── IndexedDB Helpers ────────────────────────────────────

    async _put(storeName, record) {
        const db = await this._getDb();
        return new Promise((resolve, reject) => {
            const tx = db.transaction(storeName, 'readwrite');
            tx.objectStore(storeName).put(record);
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error);
        });
    }

    async _delete(storeName, key) {
        const db = await this._getDb();
        return new Promise((resolve, reject) => {
            const tx = db.transaction(storeName, 'readwrite');
            tx.objectStore(storeName).delete(key);
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error);
        });
    }

    async _getAll(storeName) {
        const db = await this._getDb();
        return new Promise((resolve, reject) => {
            const tx = db.transaction(storeName, 'readonly');
            const request = tx.objectStore(storeName).getAll();
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
        });
    }
}

// Singleton
if (typeof window !== 'undefined') {
    window.DMVectorStore = new VectorStore();
}
if (typeof globalThis !== 'undefined') {
    globalThis.DMVectorStore = globalThis.DMVectorStore || new VectorStore();
}
