/**
 * DeutschMeister — Text Embedder
 * ================================
 * Ported from VibeClaw/knowledge/embedder.js.
 * Generates embeddings via Gemini API or local FNV-1a fallback.
 */

const EMBED_DIM = 768;

async function embed(text) {
    try {
        return await embedViaGemini(text);
    } catch (e) {
        console.warn('[DM-Embedder] Gemini embed failed, using local fallback:', e.message);
        return localEmbed(text);
    }
}

async function embedBatch(texts) {
    const results = [];
    for (const text of texts) {
        results.push(await embed(text));
    }
    return results;
}

async function embedViaGemini(text) {
    // Try to get API key from storage
    const data = await chrome.storage.local.get(['geminiApiKey']);
    const apiKey = data.geminiApiKey;
    if (!apiKey) throw new Error('No Gemini API key');

    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/text-embedding-004:embedContent?key=${apiKey}`;
    const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            model: 'models/text-embedding-004',
            content: { parts: [{ text: text.substring(0, 2048) }] },
            taskType: 'RETRIEVAL_DOCUMENT'
        })
    });

    if (!response.ok) throw new Error(`Embed API error: ${response.status}`);
    const result = await response.json();
    const values = result?.embedding?.values;
    if (!values) throw new Error('No embedding in response');
    return new Float32Array(values);
}

/**
 * Local fallback: FNV-1a character trigram hashing
 */
function localEmbed(text) {
    const vec = new Float32Array(EMBED_DIM);
    const normalized = text.toLowerCase().replace(/[^\w\sàáảãạăắằẳẵặâấầẩẫậèéẻẽẹêếềểễệìíỉĩịòóỏõọôốồổỗộơớờởỡợùúủũụưứừửữựỳýỷỹỵđäöüß]/g, '');
    const words = normalized.split(/\s+/).filter(w => w.length > 1);

    for (const word of words) {
        for (let i = 0; i < word.length - 2; i++) {
            const trigram = word.substring(i, i + 3);
            const hash = hashString(trigram);
            const idx = Math.abs(hash) % EMBED_DIM;
            vec[idx] += hash > 0 ? 1 : -1;
        }
        const wordHash = hashString(word);
        const wordIdx = Math.abs(wordHash) % EMBED_DIM;
        vec[wordIdx] += 2;
    }

    let norm = 0;
    for (let i = 0; i < EMBED_DIM; i++) norm += vec[i] * vec[i];
    norm = Math.sqrt(norm) || 1;
    for (let i = 0; i < EMBED_DIM; i++) vec[i] /= norm;
    return vec;
}

function hashString(str) {
    let hash = 0x811c9dc5;
    for (let i = 0; i < str.length; i++) {
        hash ^= str.charCodeAt(i);
        hash = (hash * 0x01000193) | 0;
    }
    return hash;
}

function cosineSimilarity(a, b) {
    if (a.length !== b.length) return 0;
    let dot = 0, normA = 0, normB = 0;
    for (let i = 0; i < a.length; i++) {
        dot += a[i] * b[i];
        normA += a[i] * a[i];
        normB += b[i] * b[i];
    }
    const denom = Math.sqrt(normA) * Math.sqrt(normB);
    return denom > 0 ? dot / denom : 0;
}

// Export
if (typeof window !== 'undefined') {
    window.DMEmbedder = { embed, embedBatch, cosineSimilarity, EMBED_DIM };
}
if (typeof globalThis !== 'undefined') {
    globalThis.DMEmbedder = globalThis.DMEmbedder || { embed, embedBatch, cosineSimilarity, EMBED_DIM };
}
