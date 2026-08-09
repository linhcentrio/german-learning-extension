/**
 * DeutschMeister — Text Analyzer
 * ================================
 * Advanced German text detection, segmentation, and CEFR level estimation.
 */

(function (global) {
    'use strict';

    // Common German words by CEFR level
    const CEFR_WORDS = {
        A1: new Set(['ich', 'du', 'er', 'sie', 'es', 'wir', 'ihr', 'der', 'die', 'das', 'ein', 'eine',
            'ist', 'bin', 'bist', 'sind', 'seid', 'hat', 'habe', 'und', 'oder', 'aber', 'nicht',
            'ja', 'nein', 'was', 'wie', 'wo', 'wer', 'gut', 'danke', 'bitte', 'hallo',
            'tschüss', 'haus', 'schule', 'wasser', 'brot', 'milch', 'tag', 'nacht',
            'mann', 'frau', 'kind', 'groß', 'klein', 'alt', 'neu', 'heißen', 'kommen',
            'gehen', 'machen', 'haben', 'sein', 'können', 'möchten', 'essen', 'trinken']),
        A2: new Set(['weil', 'wenn', 'dass', 'ob', 'obwohl', 'deshalb', 'trotzdem',
            'müssen', 'sollen', 'dürfen', 'wollen', 'werden', 'lassen',
            'gestern', 'heute', 'morgen', 'immer', 'manchmal', 'nie',
            'vielleicht', 'wahrscheinlich', 'eigentlich', 'leider', 'besonders']),
        B1: new Set(['außerdem', 'jedoch', 'allerdings', 'insbesondere', 'grundsätzlich',
            'beziehungsweise', 'gegebenenfalls', 'voraussichtlich',
            'berücksichtigen', 'ermöglichen', 'herstellen', 'überprüfen'])
    };

    // German stop words (for filtering)
    const STOP_WORDS = new Set(['der', 'die', 'das', 'ein', 'eine', 'und', 'oder', 'aber',
        'in', 'an', 'auf', 'zu', 'von', 'mit', 'für', 'am', 'im', 'um', 'als', 'bei']);

    /**
     * Detect if text is German
     */
    function isGermanText(text) {
        if (!text || text.length < 10) return false;
        const lower = text.toLowerCase();
        if (/[äöüß]/.test(lower)) return true;

        const words = lower.split(/\s+/).map(w => w.replace(/[^\wäöüß]/g, ''));
        const allCefrWords = new Set([...CEFR_WORDS.A1, ...CEFR_WORDS.A2, ...CEFR_WORDS.B1]);
        let hits = 0;
        for (const w of words) {
            if (allCefrWords.has(w)) hits++;
        }
        return words.length > 0 && (hits / words.length) > 0.12;
    }

    /**
     * Segment text into words, sentences, paragraphs
     */
    function segmentText(text) {
        const paragraphs = text.split(/\n\n+/).filter(p => p.trim());
        const sentences = text.split(/(?<=[.!?])\s+/).filter(s => s.trim());
        const words = text.match(/[\wäöüß]+/gi) || [];

        return { paragraphs, sentences, words };
    }

    /**
     * Extract unique vocabulary from text
     */
    function extractVocabulary(text) {
        const words = (text.match(/[\wäöüß]+/gi) || [])
            .map(w => w.toLowerCase())
            .filter(w => w.length > 2 && !STOP_WORDS.has(w));
        return [...new Set(words)];
    }

    /**
     * Estimate CEFR level of text
     */
    function estimateCEFR(text) {
        const words = (text.match(/[\wäöüß]+/gi) || []).map(w => w.toLowerCase());
        if (words.length === 0) return 'A1';

        let a1 = 0, a2 = 0, b1 = 0, unknown = 0;
        for (const w of words) {
            if (CEFR_WORDS.A1.has(w)) a1++;
            else if (CEFR_WORDS.A2.has(w)) a2++;
            else if (CEFR_WORDS.B1.has(w)) b1++;
            else unknown++;
        }

        const avgWordLen = words.reduce((sum, w) => sum + w.length, 0) / words.length;
        const sentenceLen = text.split(/[.!?]/).filter(s => s.trim()).length;
        const avgSentenceWords = words.length / Math.max(sentenceLen, 1);

        if (b1 > 3 || avgWordLen > 7 || avgSentenceWords > 15) return 'B1+';
        if (a2 > 2 || avgWordLen > 5.5) return 'A2';
        return 'A1';
    }

    const TextAnalyzer = {
        isGermanText,
        segmentText,
        extractVocabulary,
        estimateCEFR
    };

    if (typeof window !== 'undefined') window.TextAnalyzer = TextAnalyzer;
    if (typeof globalThis !== 'undefined') globalThis.TextAnalyzer = TextAnalyzer;

})(typeof window !== 'undefined' ? window : globalThis);
