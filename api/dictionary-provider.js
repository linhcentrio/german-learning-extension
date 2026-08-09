/**
 * DeutschMeister — Dictionary Provider
 * ======================================
 * Fast word lookup for hover tooltips.
 * Priority chain (fastest → slowest):
 *   1. In-memory cache       → 0ms
 *   2. chrome.storage cache  → ~5ms
 *   3. FreeDictionaryAPI (de)→ ~150ms  (word type, examples)
 *      + MyMemory (de→vi)   → ~200ms  (Vietnamese meaning, parallel)
 *   4. Codex/Gemini fallback → ~1500ms (handled by caller)
 *
 * Response format is compatible with parseWordInfo() in overlay.js:
 *   MEANING: ...
 *   TYPE: ...
 *   ARTICLE: ...
 *   EX1: ...
 *   EX1_VI: ...
 */

const DM_DICT_LOG = '[DM-Dict]';
const DM_DICT_CACHE_KEY_PREFIX = 'dm_dict_';
const DM_DICT_CACHE_TTL = 7 * 24 * 60 * 60 * 1000; // 7 days
const DM_DICT_FETCH_TIMEOUT = 3000; // 3s max per API call

// Part-of-speech mapping EN→DE label
const POS_MAP = {
    noun: 'Nomen',
    verb: 'Verb',
    adjective: 'Adjektiv',
    adverb: 'Adverb',
    preposition: 'Präposition',
    conjunction: 'Konjunktion',
    article: 'Artikel',
    pronoun: 'Pronomen',
    numeral: 'Numerale',
    interjection: 'Interjektion',
    particle: 'Partikel',
    prefix: 'Präfix',
};

// German articles often appear in definition text
const ARTICLE_PATTERNS = [
    /\b(der|die|das)\b/i,
    /^(m|f|n|masc|fem|neut)[\s.,]/i,
];

const DictionaryProvider = {
    /** In-memory cache: lowercased word → CacheEntry */
    _mem: new Map(),
    /** Local offline dictionary (loaded from JSON) */
    _localDict: null,
    _loadingDict: false,

    // ── Public API ─────────────────────────────────────────────────────────

    /**
     * Look up a German word and return structured info.
     * @param {string} word  - German word to look up
     * @param {string} [ctx] - Optional sentence context (unused for now, future use)
     * @returns {Promise<{success: boolean, response?: string, error?: string, source?: string}>}
     */
    async lookup(word, ctx = '') {
        if (!word || word.length < 2) return { success: false, error: 'Word too short' };
        const key = word.toLowerCase().trim();

        // 1. In-memory
        const mem = this._mem.get(key);
        if (mem && Date.now() - mem.ts < DM_DICT_CACHE_TTL) {
            console.log(DM_DICT_LOG, `✅ mem-cache: ${word}`);
            return { success: true, response: this._format(mem), source: 'cache' };
        }

        // 2. Local offline dictionary (0ms)
        await this.initLocalDict();
        if (this._localDict && this._localDict[key]) {
            const entry = this._localDict[key];
            const result = {
                word: word,
                meaning: entry.m || '',
                type: entry.t || '',
                article: entry.a || '',
                ex1: '', ex1vi: '', ts: Date.now()
            };
            this._mem.set(key, result); // Add to cache for uniformity
            console.log(DM_DICT_LOG, `✅ local-dict: ${word}`);
            return { success: true, response: this._format(result), source: 'local' };
        }

        // 3. Storage cache
        try {
            const stored = await chrome.storage.local.get(DM_DICT_CACHE_KEY_PREFIX + key);
            const entry = stored[DM_DICT_CACHE_KEY_PREFIX + key];
            if (entry && Date.now() - entry.ts < DM_DICT_CACHE_TTL) {
                this._mem.set(key, entry);
                console.log(DM_DICT_LOG, `✅ storage-cache: ${word}`);
                return { success: true, response: this._format(entry), source: 'cache' };
            }
        } catch (e) { /* storage unavailable */ }

        // 3. Parallel API calls
        console.log(DM_DICT_LOG, `🔍 Fetching APIs for: ${word}`);
        const [dictRes, transRes] = await Promise.allSettled([
            this._fetchFreeDictionary(key),
            this._fetchMyMemory(word),
        ]);

        const dict = dictRes.status === 'fulfilled' ? dictRes.value : null;
        const trans = transRes.status === 'fulfilled' ? transRes.value : null;

        if (!dict && !trans) {
            console.warn(DM_DICT_LOG, `⚠️ Both APIs failed for: ${word}`);
            return { success: false, error: 'APIs unavailable' };
        }

        const entry = {
            word,
            meaning: trans?.meaning || '',
            type: dict?.type || '',
            article: dict?.article || '',
            ex1: dict?.ex1 || '',
            ex1vi: '',
            ts: Date.now(),
        };

        // Cache the result
        this._mem.set(key, entry);
        try {
            await chrome.storage.local.set({ [DM_DICT_CACHE_KEY_PREFIX + key]: entry });
        } catch (e) { /* ignore */ }

        console.log(DM_DICT_LOG, `✅ fetched: ${word} → "${entry.meaning}" / ${entry.type}`);
        return { success: true, response: this._format(entry), source: 'api' };
    },

    async initLocalDict() {
        if (this._localDict) return;
        if (this._loadingDict) {
            // Wait for existing load
            return new Promise(resolve => {
                const check = () => {
                    if (this._localDict) resolve();
                    else setTimeout(check, 50);
                };
                check();
            });
        }

        this._loadingDict = true;
        try {
            const url = chrome.runtime.getURL('data/core-vocabulary.json');
            const resp = await fetch(url);
            if (resp.ok) {
                this._localDict = await resp.json();
                console.log(DM_DICT_LOG, `✅ Local dictionary loaded: ${Object.keys(this._localDict).length} words`);
            }
        } catch (e) {
            console.warn(DM_DICT_LOG, 'Failed to load local dictionary:', e.message);
        } finally {
            this._loadingDict = false;
        }
    },

    /**
     * Pre-warm cache for a list of words (e.g. when page loads)
     * Fires and forgets — non-blocking.
     */
    warmCache(words) {
        const unique = [...new Set(words.slice(0, 20))]; // max 20 at a time
        for (const w of unique) {
            if (!this._mem.has(w.toLowerCase())) {
                setTimeout(() => this.lookup(w), Math.random() * 2000); // stagger
            }
        }
    },

    // ── Private: FreeDictionaryAPI ─────────────────────────────────────────

    async _fetchFreeDictionary(word) {
        try {
            const url = `https://api.dictionaryapi.dev/api/v2/entries/de/${encodeURIComponent(word)}`;
            const resp = await fetch(url, { signal: AbortSignal.timeout(DM_DICT_FETCH_TIMEOUT) });
            if (!resp.ok) return null;

            const data = await resp.json();
            if (!Array.isArray(data) || !data[0]) return null;

            const entry = data[0];
            const meanings = entry.meanings || [];
            const first = meanings[0];
            if (!first) return null;

            // Part of speech
            const posRaw = (first.partOfSpeech || '').toLowerCase();
            const type = POS_MAP[posRaw] || posRaw;

            // Try to detect article from definition text (for nouns)
            let article = '';
            if (posRaw === 'noun') {
                const defText = first.definitions?.[0]?.definition || '';
                for (const pat of ARTICLE_PATTERNS) {
                    const m = defText.match(pat);
                    if (m) { article = m[1] || ''; break; }
                }
            }

            // Example sentence
            const ex1 = first.definitions?.[0]?.example || '';

            return { type, article, ex1 };
        } catch (e) {
            console.warn(DM_DICT_LOG, 'FreeDictionaryAPI error:', e.message);
            return null;
        }
    },

    // ── Private: MyMemory de→vi ────────────────────────────────────────────

    async _fetchMyMemory(word) {
        try {
            const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(word)}&langpair=de|vi&de=deutschmeister@learn.de`;
            const resp = await fetch(url, { signal: AbortSignal.timeout(DM_DICT_FETCH_TIMEOUT) });
            if (!resp.ok) return null;

            const data = await resp.json();
            const translated = data?.responseData?.translatedText;
            // Reject if translation = same word or empty or error string
            if (!translated || translated.toLowerCase() === word.toLowerCase()) return null;
            if (translated.includes('MYMEMORY WARNING')) return null;

            return { meaning: translated };
        } catch (e) {
            console.warn(DM_DICT_LOG, 'MyMemory error:', e.message);
            return null;
        }
    },

    // ── Private: Format response ──────────────────────────────────────────

    /** Format entry into the MEANING:/TYPE:/... format expected by overlay.js parseWordInfo() */
    _format(entry) {
        const lines = [];
        if (entry.meaning) lines.push(`MEANING: ${entry.meaning}`);
        if (entry.type) lines.push(`TYPE: ${entry.type}`);
        if (entry.article && entry.article.match(/^(der|die|das)$/i)) {
            lines.push(`ARTICLE: ${entry.article}`);
        }
        if (entry.ex1) lines.push(`EX1: ${entry.ex1}`);
        if (entry.ex1vi) lines.push(`EX1_VI: ${entry.ex1vi}`);
        return lines.join('\n');
    },

    // ── Cache utilities ───────────────────────────────────────────────────

    /** Clear expired entries from storage (call periodically) */
    async pruneStorage() {
        try {
            const all = await chrome.storage.local.get(null);
            const toRemove = [];
            for (const [k, v] of Object.entries(all)) {
                if (k.startsWith(DM_DICT_CACHE_KEY_PREFIX) && v?.ts && Date.now() - v.ts > DM_DICT_CACHE_TTL) {
                    toRemove.push(k);
                }
            }
            if (toRemove.length > 0) {
                await chrome.storage.local.remove(toRemove);
                console.log(DM_DICT_LOG, `🗑️ Pruned ${toRemove.length} expired entries`);
            }
        } catch (e) { /* ignore */ }
    },

    getMemCacheSize() {
        return this._mem.size;
    }
};

// Export
if (typeof globalThis !== 'undefined') {
    globalThis.DictionaryProvider = DictionaryProvider;
}
if (typeof module !== 'undefined' && module.exports) {
    module.exports = DictionaryProvider;
}

console.log(DM_DICT_LOG, '✅ DictionaryProvider loaded');
