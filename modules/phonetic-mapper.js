/**
 * DeutschMeister — Phonetic Mapper Engine v6.1
 * =============================================
 * Maps German text to Vietnamese-style phonetic transcription ("thuần Việt")
 * Based on German Phonetic Framework v6.1
 * 
 * Rules implemented:
 * - 16+ consonant patterns (ch, sch, j, z, s, ß, v, w, ng, sp, st, pf, ts, tsch)
 * - R positioning (initial, medial, final, -er suffix)
 * - 3 umlauts (ü→uy, ö→ơ, ä→ẹ)
 * - 3 diphthongs (ei/ai→ai, au→ao, eu/äu→oi)
 * - Long/short vowel rules (ie, V+h, V+double consonant)
 * - Final consonant devoicing (d→t, b→p, g→k)
 * - Compound word splitting
 */

// Wrap in IIFE for content script context, but also expose globally
(function(global) {
    'use strict';

    const LOG_PREFIX = '[DeutschMeister-Phonetic]';

    // ========================================================================
    // PHONETIC MAPPING RULES (from Framework v6.1)
    // ========================================================================

    // German vowels for detection
    const VOWELS = new Set(['a', 'e', 'i', 'o', 'u', 'ä', 'ö', 'ü', 'A', 'E', 'I', 'O', 'U', 'Ä', 'Ö', 'Ü']);
    const VOWELS_LOWER = new Set(['a', 'e', 'i', 'o', 'u', 'ä', 'ö', 'ü']);
    
    // Back vowels that trigger "kh" ch pronunciation
    const BACK_VOWELS = new Set(['a', 'o', 'u']);
    
    // Front vowels/consonants that trigger "híkh" ch pronunciation
    const FRONT_CH_TRIGGERS = new Set(['i', 'e', 'ä', 'ö', 'ü', 'n', 'l', 'r']);

    // ========================================================================
    // MUTABLE CHARACTER MAP (can be overridden by JSON at runtime)
    // ========================================================================

    const CHAR_MAP = {
        // Umlauts
        'ü': 'uy', 'ö': 'ơ', 'ä': 'ẹ',
        // ß
        'ß': 'x',
        // Consonants with special German pronunciation
        'v': 'f', 'w': 'v', 'j': 'gi', 'z': 'ts',
        // Standard vowels
        'a': 'a', 'i': 'i', 'o': 'ô', 'u': 'u',
        // Standard consonants
        'c': 'k', 'f': 'ph', 'k': 'k', 'l': 'l',
        'm': 'm', 'n': 'n', 'p': 'p', 't': 't',
        'x': 'kx', 'y': 'y'
    };

    // Track whether JSON rules have been loaded
    let _jsonLoaded = false;

    /**
     * Main function: Convert a German word to Vietnamese phonetic transcription
     * @param {string} word - German word
     * @returns {string} Vietnamese phonetic transcription
     */
    function germanToPhonetic(word) {
        if (!word || word.length === 0) return '';
        
        // Preserve original casing for first letter
        const isCapitalized = word[0] === word[0].toUpperCase() && word[0] !== word[0].toLowerCase();
        
        const lower = word.toLowerCase();
        let result = '';
        let i = 0;

        while (i < lower.length) {
            const remaining = lower.substring(i);
            let matched = false;

            // Try multi-character patterns first (longest match)
            for (const rule of ORDERED_RULES) {
                const match = tryRule(rule, lower, i, remaining);
                if (match) {
                    result += match.phonetic;
                    i += match.consumed;
                    matched = true;
                    break;
                }
            }

            if (!matched) {
                // Single character fallback
                result += mapSingleChar(lower[i], lower, i);
                i++;
            }
        }

        // Clean up: merge consecutive hyphens, trim
        result = result.replace(/-{2,}/g, '-').replace(/^-|-$/g, '');
        
        // Capitalize if original was capitalized
        if (isCapitalized && result.length > 0) {
            result = result.charAt(0).toUpperCase() + result.slice(1);
        }

        return result;
    }

    // ========================================================================
    // RULE ENGINE
    // ========================================================================

    /**
     * Ordered rules — longest patterns first for greedy matching
     */
    const ORDERED_RULES = [
        // 4-char
        { pattern: 'tsch', len: 4, fn: () => 'ch' },
        // 3-char  
        { pattern: 'sch', len: 3, fn: () => 'sy' },
        { pattern: 'äu', len: 2, fn: () => 'oi', type: 'diphthong' },
        { pattern: 'eu', len: 2, fn: () => 'oi', type: 'diphthong' },
        { pattern: 'ei', len: 2, fn: () => 'ai', type: 'diphthong' },
        { pattern: 'ai', len: 2, fn: () => 'ai', type: 'diphthong' },
        { pattern: 'ey', len: 2, fn: () => 'ai', type: 'diphthong' },
        { pattern: 'ay', len: 2, fn: () => 'ai', type: 'diphthong' },
        { pattern: 'au', len: 2, fn: () => 'ao', type: 'diphthong' },
        { pattern: 'ie', len: 2, fn: () => 'ỉ', type: 'long_vowel' },
        // 2-char consonant clusters
        { pattern: 'ch', len: 2, fn: (word, pos) => mapCh(word, pos) },
        { pattern: 'ck', len: 2, fn: () => 'k' },
        { pattern: 'ph', len: 2, fn: () => 'ph' },
        { pattern: 'th', len: 2, fn: () => 'th' },
        { pattern: 'qu', len: 2, fn: () => 'kv' },
        { pattern: 'ng', len: 2, fn: () => 'ng' },
        { pattern: 'nk', len: 2, fn: () => 'nk' },
        { pattern: 'pf', len: 2, fn: () => 'p-f' },
        { pattern: 'tz', len: 2, fn: () => 'ts' },
        { pattern: 'ts', len: 2, fn: () => 'ts' },
        { pattern: 'sp', len: 2, fn: (word, pos) => pos === 0 ? 'xp' : 'sp' },
        { pattern: 'st', len: 2, fn: (word, pos) => pos === 0 ? 'xt' : 'st' },
        { pattern: 'ss', len: 2, fn: () => 'x' },
        { pattern: 'er', len: 2, fn: (word, pos) => mapEr(word, pos) },
    ];

    /**
     * Try to match a rule at the current position
     */
    function tryRule(rule, word, pos, remaining) {
        if (remaining.startsWith(rule.pattern)) {
            const phonetic = rule.fn(word, pos);
            return { phonetic, consumed: rule.pattern.length };
        }
        return null;
    }

    // ========================================================================
    // SPECIAL MAPPING FUNCTIONS
    // ========================================================================

    /**
     * Map 'ch' based on preceding vowel
     * - After a, o, u, au → "kh" (ach-Laut)
     * - After i, e, ä, ö, ü, consonants → "híkh" (ich-Laut) → simplified to "kh" in most contexts
     */
    function mapCh(word, pos) {
        if (pos === 0) return 'kh'; // ch at word start
        
        const prevChar = word[pos - 1];
        
        // Check for "au" + "ch" 
        if (pos >= 2 && word[pos-2] === 'a' && word[pos-1] === 'u') {
            return 'kh';
        }
        
        if (BACK_VOWELS.has(prevChar)) {
            return 'kh'; // ach-Laut
        }
        
        // Front vowels and consonants → ich-Laut (softer)
        return 'kh'; // Simplified for Vietnamese speakers
    }

    /**
     * Map 'er' — at word end it becomes "ờ", otherwise standard
     */
    function mapEr(word, pos) {
        // -er at end of word or before consonant
        if (pos + 2 === word.length) {
            return 'ờ'; // Final -er
        }
        if (pos + 2 < word.length && !VOWELS_LOWER.has(word[pos + 2])) {
            return 'ờ'; // -er before consonant (like "Mutter" → "ờ")
        }
        // er before vowel (e.g. "Ferien" → keep both letters)
        return 'êr';
    }

    /**
     * Map single characters — uses CHAR_MAP with positional overrides
     */
    function mapSingleChar(char, word, pos) {
        // Positional rules that can't be in a static map
        switch (char) {
            // 's' at start before vowel = voiced "x"
            case 's': {
                if (pos === 0 && pos + 1 < word.length && VOWELS_LOWER.has(word[pos + 1])) {
                    return 'x';
                }
                return 'x'; // German s is often sharper
            }
            
            // 'r' based on position
            case 'r': return mapR(word, pos);
            
            // Final consonant devoicing
            case 'd': return (pos === word.length - 1) ? 't' : 'đ';
            case 'b': return (pos === word.length - 1) ? 'p' : 'b';
            case 'g': return (pos === word.length - 1) ? 'k' : 'g';
            
            // 'h' after vowel = silent (lengthens vowel), otherwise = h
            case 'h': {
                if (pos > 0 && VOWELS_LOWER.has(word[pos - 1])) {
                    return ''; // Silent h (Dehnungs-h)
                }
                return 'h';
            }
            
            // 'e' has special schwa rules
            case 'e': {
                if (pos === word.length - 1) return 'ờ';
                if (pos < word.length - 1 && word[pos + 1] === 'n' && pos + 2 === word.length) return 'ầ';
                return 'ê';
            }
        }
        
        // Static lookup from CHAR_MAP (can be overridden by JSON)
        if (CHAR_MAP[char] !== undefined) {
            return CHAR_MAP[char];
        }
        
        return char;
    }

    /**
     * Map 'r' based on position in word
     */
    function mapR(word, pos) {
        if (pos === 0) return 'r'; // Initial R — strong
        if (pos === word.length - 1) return 'ờ'; // Final R — vocalized
        
        // Before consonant at end = vocalized
        if (pos < word.length - 1 && !VOWELS_LOWER.has(word[pos + 1]) && pos + 2 >= word.length) {
            return 'ờ';
        }
        
        return 'r'; // Medial R — light trill
    }

    // ========================================================================
    // TEXT PROCESSING
    // ========================================================================

    /**
     * Annotate a full text: split into words, convert each
     * @param {string} text - German text
     * @returns {Array<{original: string, phonetic: string, isWord: boolean}>}
     */
    function annotateText(text) {
        if (!text) return [];
        
        const tokens = [];
        // Split preserving whitespace and punctuation
        const parts = text.split(/(\s+|[.,!?;:"""''()[\]{}—–-])/);
        
        for (const part of parts) {
            if (!part) continue;
            
            if (/^\s+$/.test(part) || /^[.,!?;:"""''()[\]{}—–-]$/.test(part)) {
                tokens.push({ original: part, phonetic: part, isWord: false });
            } else {
                tokens.push({
                    original: part,
                    phonetic: germanToPhonetic(part),
                    isWord: true
                });
            }
        }
        
        return tokens;
    }

    /**
     * Simple German language detection
     * Checks for common German patterns: umlauts, ß, common word endings
     * NOTE: text-analyzer.js has its own isGermanText() for use in contexts
     *       where PhoneticMapper is not loaded (e.g. background/side panel).
     */
    function isLikelyGerman(text) {
        if (!text || text.length < 10) return false;
        
        const lower = text.toLowerCase();
        
        // German-specific characters
        const hasUmlauts = /[äöüß]/.test(lower);
        if (hasUmlauts) return true;
        
        // Common German words
        const germanWords = [
            'der', 'die', 'das', 'und', 'ist', 'ein', 'eine', 'ich', 'sie', 'er',
            'wir', 'ihr', 'nicht', 'mit', 'auf', 'für', 'von', 'aus', 'bei',
            'nach', 'über', 'aber', 'oder', 'wenn', 'dass', 'auch', 'noch',
            'nur', 'schon', 'kein', 'wie', 'was', 'den', 'dem', 'des',
            'werden', 'haben', 'sein', 'können', 'müssen', 'sollen', 'dürfen',
            'möchten', 'machen', 'gehen', 'kommen', 'sagen', 'wollen'
        ];
        
        const words = lower.split(/\s+/);
        let germanCount = 0;
        
        for (const word of words) {
            const cleanWord = word.replace(/[.,!?;:]/g, '');
            if (germanWords.includes(cleanWord)) {
                germanCount++;
            }
        }
        
        // If more than 15% words are common German words, likely German
        return words.length > 0 && (germanCount / words.length) > 0.15;
    }

    /**
     * Split text into sentences
     */
    function splitSentences(text) {
        return text.split(/(?<=[.!?])\s+/).filter(s => s.trim().length > 0);
    }

    /**
     * Split text into paragraphs
     */
    function splitParagraphs(text) {
        return text.split(/\n\n+/).filter(p => p.trim().length > 0);
    }

    // ========================================================================
    // RUNTIME JSON LOADING
    // ========================================================================

    /**
     * Load phonetic rules from phonetic-rules.json at runtime.
     * Overrides CHAR_MAP entries (vowels, consonants) from JSON data.
     * Complex positional rules (mapCh, mapEr, mapR, devoicing) stay in code.
     * 
     * @returns {Promise<boolean>} true if loaded successfully
     */
    async function initFromJSON() {
        if (_jsonLoaded) return true;

        try {
            // Determine URL: chrome extension context or relative path
            let url;
            if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.getURL) {
                url = chrome.runtime.getURL('data/phonetic-rules.json');
            } else {
                // Node.js or test context — skip
                console.log(LOG_PREFIX, 'No chrome.runtime — using hardcoded rules');
                return false;
            }

            const response = await fetch(url);
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            
            const rules = await response.json();
            
            // Override vowel mappings
            if (rules.vowels) {
                for (const [, rule] of Object.entries(rules.vowels)) {
                    // rule has: pattern (single char like 'ü'), phonetic
                    const key = rule.pattern || Object.keys(rules.vowels).find(k => rules.vowels[k] === rule);
                    if (key && rule.phonetic) {
                        CHAR_MAP[key] = rule.phonetic;
                    }
                }
                // Direct key-based override (ü, ö, ä are the keys)
                if (rules.vowels['ü']) CHAR_MAP['ü'] = rules.vowels['ü'].phonetic;
                if (rules.vowels['ö']) CHAR_MAP['ö'] = rules.vowels['ö'].phonetic;
                if (rules.vowels['ä']) CHAR_MAP['ä'] = rules.vowels['ä'].phonetic;
            }

            // Override consonant simple mappings (non-positional)
            if (rules.consonants) {
                const simpleConsonants = {
                    'v': rules.consonants.v,
                    'w': rules.consonants.w,
                    'j': rules.consonants.j,
                };
                for (const [char, rule] of Object.entries(simpleConsonants)) {
                    if (rule && rule.phonetic) {
                        CHAR_MAP[char] = rule.phonetic;
                    }
                }
                // ß / eszett
                if (rules.consonants.eszett) {
                    CHAR_MAP['ß'] = rules.consonants.eszett.phonetic;
                }
                if (rules.consonants.ss) {
                    // Update ORDERED_RULES 'ss' entry
                    const ssRule = ORDERED_RULES.find(r => r.pattern === 'ss');
                    if (ssRule) {
                        const ph = rules.consonants.ss.phonetic;
                        ssRule.fn = () => ph;
                    }
                }
            }

            // Override diphthong mappings in ORDERED_RULES
            if (rules.diphthongs) {
                const diphMap = {
                    'ei_ai': ['ei', 'ai', 'ey', 'ay'],
                    'au': ['au'],
                    'eu_äu': ['eu', 'äu'],
                };
                for (const [key, patterns] of Object.entries(diphMap)) {
                    if (rules.diphthongs[key]) {
                        const ph = rules.diphthongs[key].phonetic;
                        for (const pat of patterns) {
                            const rule = ORDERED_RULES.find(r => r.pattern === pat);
                            if (rule) rule.fn = () => ph;
                        }
                    }
                }
            }

            // Override long vowel ie
            if (rules.long_short_vowels && rules.long_short_vowels.ie) {
                const ieRule = ORDERED_RULES.find(r => r.pattern === 'ie');
                if (ieRule) {
                    const ph = rules.long_short_vowels.ie.phonetic;
                    ieRule.fn = () => ph;
                }
            }

            _jsonLoaded = true;
            console.log(LOG_PREFIX, `✅ Loaded phonetic-rules.json v${rules.version || '?'}`);
            return true;

        } catch (e) {
            console.warn(LOG_PREFIX, '⚠️ Failed to load phonetic-rules.json, using hardcoded rules:', e.message);
            return false;
        }
    }

    // ========================================================================
    // EXPORTS
    // ========================================================================

    const PhoneticMapper = {
        germanToPhonetic,
        annotateText,
        isLikelyGerman,
        splitSentences,
        splitParagraphs,
        initFromJSON,
        isJsonLoaded: () => _jsonLoaded,
        VERSION: '6.2'
    };

    // Make available globally for content scripts
    if (typeof window !== 'undefined') {
        window.PhoneticMapper = PhoneticMapper;
    }
    
    // Also support module exports
    if (typeof module !== 'undefined' && module.exports) {
        module.exports = PhoneticMapper;
    }

    console.log(LOG_PREFIX, `✅ Phonetic Mapper v${PhoneticMapper.VERSION} loaded`);

})(typeof window !== 'undefined' ? window : globalThis);
