/**
 * DeutschMeister — Context Learning Module
 * ===========================================
 * Extracts learning content from the current web page context:
 * - News articles: headline, body text, vocabulary
 * - YouTube: subtitle extraction
 * - General pages: text blocks, navigation text
 */

(function (global) {
    'use strict';

    const CTX_LOG = '[DeutschMeister-Context]';

    /**
     * Extract main content from the current page
     */
    function extractPageContent() {
        const content = {
            title: document.title || '',
            url: window.location.href,
            type: detectPageType(),
            headings: [],
            paragraphs: [],
            vocabulary: []
        };

        // Headings
        document.querySelectorAll('h1, h2, h3').forEach(h => {
            const text = h.textContent?.trim();
            if (text && text.length > 3) {
                content.headings.push({ level: h.tagName, text });
            }
        });

        // Main text paragraphs
        const articleSelectors = ['article', 'main', '[role="main"]', '.article-body', '.post-content', '.entry-content'];
        let mainEl = null;
        for (const sel of articleSelectors) {
            mainEl = document.querySelector(sel);
            if (mainEl) break;
        }
        if (!mainEl) mainEl = document.body;

        mainEl.querySelectorAll('p').forEach(p => {
            const text = p.textContent?.trim();
            if (text && text.length > 20) {
                content.paragraphs.push(text);
            }
        });

        // Extract vocabulary (unique words > 3 chars, skip common stop words)
        const stopWords = new Set(['der', 'die', 'das', 'und', 'oder', 'aber', 'ein', 'eine', 'von', 'mit', 'für', 'auf', 'aus', 'bei']);
        const allText = content.paragraphs.join(' ');
        const wordFreq = {};

        (allText.match(/[a-zäöüß]{4,}/gi) || []).forEach(w => {
            const lower = w.toLowerCase();
            if (!stopWords.has(lower)) {
                wordFreq[lower] = (wordFreq[lower] || 0) + 1;
            }
        });

        content.vocabulary = Object.entries(wordFreq)
            .sort((a, b) => b[1] - a[1])
            .slice(0, 30)
            .map(([word, count]) => ({ word, count }));

        return content;
    }

    /**
     * Detect the type of page we're on
     */
    function detectPageType() {
        const url = window.location.href;
        const hostname = window.location.hostname;

        if (url.includes('youtube.com')) return 'youtube';
        if (url.includes('netflix.com')) return 'netflix';
        if (hostname.includes('tagesschau') || hostname.includes('spiegel') ||
            hostname.includes('zeit.de') || hostname.includes('faz.net') ||
            hostname.includes('sueddeutsche')) return 'news';
        if (document.querySelector('article')) return 'article';
        return 'general';
    }

    /**
     * Extract YouTube subtitles/captions if available
     */
    async function extractYouTubeSubtitles() {
        if (!window.location.href.includes('youtube.com/watch')) return null;

        try {
            // Look for subtitle tracks in the page
            const playerData = document.querySelector('#movie_player');
            if (!playerData) return null;

            // Try to get from ytInitialPlayerResponse
            const scripts = document.querySelectorAll('script');
            for (const script of scripts) {
                const text = script.textContent;
                if (text.includes('captionTracks')) {
                    const match = text.match(/"captionTracks":(\[.*?\])/);
                    if (match) {
                        try {
                            const tracks = JSON.parse(match[1]);
                            const germanTrack = tracks.find(t => t.languageCode === 'de');
                            if (germanTrack?.baseUrl) {
                                const resp = await fetch(germanTrack.baseUrl);
                                const xml = await resp.text();
                                return parseSubtitleXML(xml);
                            }
                        } catch (e) { /* continue */ }
                    }
                }
            }
        } catch (e) {
            console.warn(CTX_LOG, 'YouTube subtitle extraction failed:', e);
        }
        return null;
    }

    /**
     * Parse YouTube subtitle XML
     */
    function parseSubtitleXML(xml) {
        const parser = new DOMParser();
        const doc = parser.parseFromString(xml, 'text/xml');
        const entries = doc.querySelectorAll('text');

        return Array.from(entries).map(entry => ({
            start: parseFloat(entry.getAttribute('start') || '0'),
            duration: parseFloat(entry.getAttribute('dur') || '0'),
            text: entry.textContent?.replace(/&amp;/g, '&').replace(/&#39;/g, "'") || ''
        }));
    }

    /**
     * Create a reading-mode summary of the page content
     */
    function createReadingSummary(content) {
        const totalWords = content.paragraphs.join(' ').split(/\s+/).length;
        const readingTime = Math.ceil(totalWords / 150); // Slower for second language

        return {
            title: content.title,
            type: content.type,
            totalWords,
            readingTimeMin: readingTime,
            topVocab: content.vocabulary.slice(0, 10),
            headingCount: content.headings.length,
            paragraphCount: content.paragraphs.length
        };
    }

    const ContextLearning = {
        extractPageContent,
        detectPageType,
        extractYouTubeSubtitles,
        createReadingSummary
    };

    if (typeof window !== 'undefined') window.ContextLearning = ContextLearning;
    if (typeof globalThis !== 'undefined') globalThis.ContextLearning = ContextLearning;

})(typeof window !== 'undefined' ? window : globalThis);
