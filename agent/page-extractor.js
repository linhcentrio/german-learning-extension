/**
 * DeutschMeister — Page Extractor
 * ==================================
 * Extracts clean readable content from current page for Copilot exercises.
 * Uses Readability.js (bundled) with fallback to ContextLearning.
 * Produces PageSnapshot with contentHash for stability.
 */

(function (global) {
    'use strict';

    const LOG = '[DM-PageExtractor]';

    // Exclusion selectors
    const EXCLUDE_TAGS = ['script', 'style', 'nav', 'header', 'footer', 'aside', 'noscript'];
    const EXCLUDE_ROLES = ['navigation', 'banner', 'complementary', 'contentinfo'];
    const AD_PATTERNS = /\b(ad|ads|advert|banner|sponsor|promo)\b/i;

    /**
     * Extract page snapshot for Copilot
     * @returns {Promise<PageSnapshot|null>}
     */
    async function extractPageSnapshot() {
        const startTime = Date.now();

        try {
            let title = (document.title || '').substring(0, 200);
            let paragraphs = [];
            let vocabulary = [];

            // 1. Try Readability first
            let readabilityResult = null;
            if (typeof Readability !== 'undefined' || (window.Readability)) {
                try {
                    const ReadabilityClass = window.Readability || Readability;
                    const clone = document.cloneNode(true);
                    clone.querySelectorAll('rt').forEach(rt => rt.remove());
                    const reader = new ReadabilityClass(clone);
                    const article = reader.parse();

                    if (article && article.textContent) {
                        const words = article.textContent.trim().split(/\s+/);
                        if (words.length >= 50) {
                            readabilityResult = article;
                            title = (article.title || title).substring(0, 200);
                            paragraphs = splitIntoParagraphs(article.textContent);
                        }
                    }
                } catch (e) {
                    console.warn(LOG, 'Readability failed:', e.message);
                }
            }

            // 2. Fallback to ContextLearning extraction
            if (!readabilityResult || paragraphs.length === 0) {
                paragraphs = extractParagraphsManually();
            }

            // 3. Check minimum content
            const body = paragraphs.join(' ');
            const wordCount = body.split(/\s+/).filter(w => w.length > 0).length;

            if (wordCount < 10) {
                console.log(LOG, `⚠️ Insufficient content: ${wordCount} words`);
                return null;
            }

            // 4. Extract vocabulary
            vocabulary = extractTopVocabulary(body, 30);

            // 5. Compute content hash
            const contentHash = simpleHash(paragraphs.join('\n'));

            // 6. Detect page type
            const pageType = detectPageType();

            // 7. Estimate CEFR level per sentence (for UC-07 filtering)
            const sentences = body.split(/(?<=[.!?])\s+/).filter(s => s.trim().length > 10);

            const elapsed = Date.now() - startTime;
            console.log(LOG, `✅ Extracted: ${paragraphs.length} paragraphs, ${wordCount} words, ${vocabulary.length} vocab (${elapsed}ms)`);

            return {
                title,
                body,
                paragraphs: paragraphs.slice(0, 200),
                sentences,
                vocabulary,
                wordCount,
                contentHash,
                pageType,
                url: window.location.href,
                extractedAt: Date.now()
            };

        } catch (e) {
            console.error(LOG, 'Extraction failed:', e.message);
            return null;
        }
    }

    /**
     * Extract paragraphs manually (fallback)
     */
    function extractParagraphsManually() {
        const paragraphs = [];

        // Find main content area
        const mainSelectors = ['article', 'main', '[role="main"]', '.article-body', '.post-content', '.entry-content', '.story-body'];
        let mainEl = null;
        for (const sel of mainSelectors) {
            mainEl = document.querySelector(sel);
            if (mainEl) break;
        }
        if (!mainEl) mainEl = document.body;

        // Walk paragraphs, skip excluded elements
        const allP = mainEl.querySelectorAll('p, li, blockquote, h1, h2, h3, h4, figcaption');

        for (const el of allP) {
            if (isExcluded(el)) continue;

            const cloneEl = el.cloneNode(true);
            cloneEl.querySelectorAll('rt').forEach(rt => rt.remove());
            const text = cloneEl.textContent?.trim();
            if (text && text.length > 20) {
                paragraphs.push(text);
            }
        }

        return paragraphs;
    }

    /**
     * Check if element should be excluded
     */
    function isExcluded(el) {
        if (!el) return true;

        // Check tag
        const tag = el.tagName?.toLowerCase();
        if (EXCLUDE_TAGS.includes(tag)) return true;

        // Check if inside excluded parent
        const parent = el.closest('nav, header, footer, aside, [role="navigation"], [role="banner"], [role="complementary"], [role="contentinfo"]');
        if (parent) return true;

        // Check role
        const role = el.getAttribute('role');
        if (role && EXCLUDE_ROLES.includes(role)) return true;

        // Check id/class for ad patterns
        const id = el.id || '';
        const cls = el.className || '';
        if (AD_PATTERNS.test(id) || AD_PATTERNS.test(cls)) return true;

        return false;
    }

    /**
     * Split text into paragraphs
     */
    function splitIntoParagraphs(text) {
        return text.split(/\n\n+/)
            .map(p => p.trim())
            .filter(p => p.length > 20);
    }

    /**
     * Extract top vocabulary from text
     */
    function extractTopVocabulary(text, limit = 30) {
        const stopWords = new Set(['der', 'die', 'das', 'und', 'oder', 'aber', 'ein', 'eine',
            'von', 'mit', 'für', 'auf', 'aus', 'bei', 'nach', 'zu', 'in', 'an', 'um',
            'ist', 'sind', 'hat', 'haben', 'wird', 'werden', 'kann', 'nicht', 'auch',
            'sich', 'den', 'dem', 'des', 'als', 'wie', 'noch', 'nur', 'schon']);

        const wordFreq = {};
        const words = (text.match(/[a-zäöüß]{4,}/gi) || []);

        for (const w of words) {
            const lower = w.toLowerCase();
            if (!stopWords.has(lower)) {
                wordFreq[lower] = (wordFreq[lower] || 0) + 1;
            }
        }

        return Object.entries(wordFreq)
            .sort((a, b) => b[1] - a[1])
            .slice(0, limit)
            .map(([word, count]) => {
                // Add phonetic if PhoneticMapper available
                let phonetic = '';
                if (typeof window !== 'undefined' && window.PhoneticMapper) {
                    phonetic = window.PhoneticMapper.germanToPhonetic(word);
                }
                return { word, count, phonetic };
            });
    }

    /**
     * Detect page type
     */
    function detectPageType() {
        const hostname = window.location.hostname;
        const pathname = window.location.pathname;

        if (hostname.includes('youtube.com') && pathname.includes('/watch')) return 'youtube';
        if (document.querySelector('article') || document.querySelector('[role="main"] p')) return 'article';
        return 'general';
    }

    /**
     * Simple hash for content stability (32-bit)
     */
    function simpleHash(str) {
        let hash = 0;
        for (let i = 0; i < str.length; i++) {
            const char = str.charCodeAt(i);
            hash = ((hash << 5) - hash) + char;
            hash = hash & hash; // Convert to 32-bit integer
        }
        return hash.toString(16);
    }

    // ========================================================================
    // EXPORTS
    // ========================================================================

    const PageExtractor = {
        extractPageSnapshot,
        extractParagraphsManually,
        extractTopVocabulary,
        detectPageType,
        isExcluded,
        simpleHash
    };

    if (typeof window !== 'undefined') window.PageExtractor = PageExtractor;
    if (typeof globalThis !== 'undefined') globalThis.PageExtractor = globalThis.PageExtractor || PageExtractor;
    if (typeof module !== 'undefined' && module.exports) module.exports = PageExtractor;

    console.log(LOG, '✅ Page Extractor loaded');

})(typeof window !== 'undefined' ? window : globalThis);
