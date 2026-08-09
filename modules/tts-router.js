/**
 * DeutschMeister — Bilingual TTS Router
 * ========================================
 * Segments text into DE/VI runs, dispatches each to correct voice.
 * Supports: explicit markers <de>...</de> <vi>...</vi>, heuristic detection.
 * Edge-TTS local server fallback for high-quality German neural voices.
 */

(function (global) {
    'use strict';

    const LOG = '[DM-TTS-Router]';

    // State
    let edgeTtsAvailable = true; // Always available direct from extension WS
    let edgeTtsUrl = '';
    let isSpeaking = false;
    let currentSegmentIndex = -1;
    let segments = [];
    let aborted = false;
    let currentAudioElement = null;

    // Vietnamese diacritics detection
    const VI_DIACRITICS = /[ăâđêôơưàáảãạằắẳẵặầấẩẫậèéẻẽẹềếểễệìíỉĩịòóỏõọồốổỗộờớởỡợùúủũụừứửữựỳýỷỹỵ]/i;
    // German-specific chars
    const DE_CHARS = /[äöüßÄÖÜ]/;
    // German stop words for heuristic
    const DE_STOP_WORDS = /\b(der|die|das|und|ist|ein|eine|nicht|ich|sie|er|wir|haben|werden|kann|mit|auf|für)\b/i;

    // ========================================================================
    // SEGMENTATION
    // ========================================================================

    /**
     * Parse text into ordered segments [{language: 'de'|'vi', text: string}]
     * Priority: explicit markers > heuristic detection
     */
    function parseSegments(text) {
        if (!text || !text.trim()) return [];

        // 1. Try explicit markers first
        const markerPattern = /<(de|vi)>([\s\S]*?)<\/\1>/gi;
        let hasMarkers = false;
        let match;
        const markerSegments = [];
        let lastIndex = 0;

        // Reset regex
        markerPattern.lastIndex = 0;
        while ((match = markerPattern.exec(text)) !== null) {
            hasMarkers = true;
            // Text before marker — detect heuristically
            if (match.index > lastIndex) {
                const between = text.substring(lastIndex, match.index).trim();
                if (between) {
                    markerSegments.push({ language: detectLanguage(between), text: between });
                }
            }
            markerSegments.push({ language: match[1].toLowerCase(), text: match[2] });
            lastIndex = match.index + match[0].length;
        }

        if (hasMarkers) {
            // Remaining text after last marker
            if (lastIndex < text.length) {
                const remaining = text.substring(lastIndex).trim();
                if (remaining) {
                    markerSegments.push({ language: detectLanguage(remaining), text: remaining });
                }
            }
            return markerSegments.filter(s => s.text.trim());
        }

        // 2. No markers — split by sentence and detect per-sentence
        const sentences = text.split(/(?<=[.!?。])\s+|(?:\n\n+)/).filter(s => s.trim());
        if (sentences.length === 0) return [{ language: detectLanguage(text), text: text.trim() }];

        // Merge consecutive same-language sentences
        const result = [];
        for (const sentence of sentences) {
            const lang = detectLanguage(sentence);
            const last = result[result.length - 1];
            if (last && last.language === lang) {
                last.text += ' ' + sentence.trim();
            } else {
                result.push({ language: lang, text: sentence.trim() });
            }
        }

        return result.filter(s => s.text.trim());
    }

    /**
     * Join segments back with explicit markers (for round-trip testing)
     */
    function joinSegments(segs) {
        return segs.map(s => `<${s.language}>${s.text}</${s.language}>`).join('');
    }

    /**
     * Detect language of a text chunk
     */
    function detectLanguage(text) {
        if (!text || !text.trim()) return 'de';
        // Vietnamese diacritics → vi (strongest signal)
        if (VI_DIACRITICS.test(text)) return 'vi';
        // German-specific chars → de (strong signal)
        if (DE_CHARS.test(text)) return 'de';
        // German stop words in ASCII text → de
        if (DE_STOP_WORDS.test(text)) return 'de';
        // Common Vietnamese ASCII words (no diacritics, typed fast)
        if (/\b(ban|toi|minh|khong|co|la|cua|cho|duoc|roi|nhe|va)\b/i.test(text)) return 'vi';
        // Default: de (since this is a German learning extension, prefer German for ambiguous cases)
        return 'de';
    }

    // ========================================================================
    // PLAYBACK
    // ========================================================================

    /**
     * Speak segmented text sequentially
     * @param {string} text - Input text (may contain markers)
     * @param {object} options - { rate, onSegmentStart, onComplete, onError }
     */
    async function speak(text, options = {}) {
        stop(); // Stop any current playback

        segments = parseSegments(text);
        if (segments.length === 0) {
            if (options.onComplete) options.onComplete();
            return;
        }

        aborted = false;
        isSpeaking = true;
        currentSegmentIndex = 0;

        try {
            for (let i = 0; i < segments.length; i++) {
                if (aborted) break;
                currentSegmentIndex = i;
                const seg = segments[i];

                if (options.onSegmentStart) {
                    options.onSegmentStart(seg, i, segments.length);
                }

                await speakSegment(seg, options);
            }
        } catch (e) {
            console.warn(LOG, 'Playback error:', e.message);
            if (options.onError) options.onError(e);
        } finally {
            isSpeaking = false;
            currentSegmentIndex = -1;
            if (!aborted && options.onComplete) options.onComplete();
        }
    }

    function speakSegment(segment, options = {}) {
        return new Promise((resolve, reject) => {
            if (aborted) { resolve(); return; }

            const lang = segment.language === 'de' ? 'de' : 'vi';
            const rate = options.rate || 0.85;

            if (lang === 'de') {
                // German: Try Edge-TTS Neural first, then fallback to Chrome Local TTS (de-DE)
                const chromeLang = 'de-DE';
                if (edgeTtsAvailable) {
                    speakEdgeTts(segment.text, rate, 'de')
                        .then(resolve)
                        .catch((e) => {
                            console.warn(LOG, `Edge-TTS (de) failed, falling back to chrome.tts:`, e?.message || e || 'Unknown');
                            speakChromeTts(segment.text, chromeLang, rate).then(resolve).catch(reject);
                        });
                } else {
                    speakChromeTts(segment.text, chromeLang, rate).then(resolve).catch(reject);
                }
            } else {
                // Vietnamese: Bypass Edge-TTS entirely to avoid errors. Force Chrome Local TTS (vi-VN / Microsoft An)
                const chromeLang = 'vi-VN';
                console.log(LOG, 'Vietnamese segment detected. Bypassing Edge-TTS and routing directly to Local chrome.tts...');
                speakChromeTts(segment.text, chromeLang, rate).then(resolve).catch(reject);
            }
        });
    }

    /**
     * Speak via chrome.tts (background service worker)
     */
    function speakChromeTts(text, lang, rate) {
        return new Promise((resolve, reject) => {
            try {
                // In content script context, use message to background
                if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.sendMessage) {
                    chrome.runtime.sendMessage({
                        type: 'DM_COPILOT_TTS_SEGMENT',
                        data: { text, lang, rate }
                    }, (response) => {
                        if (chrome.runtime.lastError) {
                            reject(new Error(chrome.runtime.lastError.message));
                            return;
                        }
                        if (response?.success) resolve();
                        else reject(new Error(response?.error || 'TTS failed'));
                    });
                } else if (typeof speechSynthesis !== 'undefined') {
                    // Direct Web Speech API fallback
                    const utterance = new SpeechSynthesisUtterance(text);
                    utterance.lang = lang;
                    utterance.rate = rate;
                    utterance.onend = () => resolve();
                    utterance.onerror = (e) => {
                        if (e.error === 'canceled' || e.error === 'interrupted') resolve();
                        else reject(e);
                    };
                    speechSynthesis.speak(utterance);
                } else {
                    reject(new Error('No TTS available'));
                }
            } catch (e) {
                reject(e);
            }
        });
    }

    async function speakEdgeTts(text, rate, lang = 'de') {
        // Convert rate float (e.g. 0.85) to Edge TTS prosody percentage string (e.g. "-15%")
        const ratePercent = Math.round((rate - 1.0) * 100);
        const rateStr = `${ratePercent >= 0 ? '+' : ''}${ratePercent}%`;

        return new Promise((resolve, reject) => {
            if (aborted) { resolve(); return; }

            chrome.runtime.sendMessage({
                type: 'DM_EDGE_TTS_SYNTHESIZE',
                data: {
                    text: text,
                    voice: 'alloy', // Mapped to correct neural voice dynamically by background/api
                    rate: rateStr,
                    lang: lang
                }
            }, (response) => {
                if (chrome.runtime.lastError) {
                    reject(new Error(chrome.runtime.lastError.message));
                    return;
                }
                if (!response || !response.success) {
                    reject(new Error(response?.error || 'Edge TTS failed'));
                    return;
                }

                try {
                    // Decode Base64 to ArrayBuffer
                    const binaryStr = atob(response.audioData);
                    const len = binaryStr.length;
                    const bytes = new Uint8Array(len);
                    for (let i = 0; i < len; i++) {
                        bytes[i] = binaryStr.charCodeAt(i);
                    }

                    const blob = new Blob([bytes], { type: 'audio/mpeg' });
                    const audioUrl = URL.createObjectURL(blob);

                    if (aborted) {
                        URL.revokeObjectURL(audioUrl);
                        resolve();
                        return;
                    }

                    const audio = new Audio(audioUrl);
                    audio.onended = () => { URL.revokeObjectURL(audioUrl); resolve(); };
                    audio.onerror = (e) => { 
                        URL.revokeObjectURL(audioUrl); 
                        const details = audio.error ? `Code: ${audio.error.code}, Msg: ${audio.error.message}` : 'Playback event error';
                        reject(new Error(details)); 
                    };
                    
                    // Keep track of audio element to allow stop() to work
                    currentAudioElement = audio;

                    audio.play().catch((playErr) => {
                        reject(new Error(`Play failed: ${playErr.message}`));
                    });
                } catch (e) {
                    reject(e);
                }
            });
        });
    }

    // ========================================================================
    // EDGE-TTS PROBING
    // ========================================================================

    /**
     * Probe Edge-TTS server availability (Always true direct from extension)
     */
    async function probeEdgeTts(serverUrl) {
        edgeTtsAvailable = true;
        return true;
    }

    // ========================================================================
    // CONTROL
    // ========================================================================

    function stop() {
        aborted = true;
        isSpeaking = false;
        // Stop any active speech
        if (currentAudioElement) {
            try {
                currentAudioElement.pause();
                currentAudioElement.src = '';
            } catch (e) {}
            currentAudioElement = null;
        }
        if (typeof speechSynthesis !== 'undefined') {
            speechSynthesis.cancel();
        }
        if (typeof chrome !== 'undefined' && chrome.runtime) {
            try {
                chrome.runtime.sendMessage({ type: 'DM_COPILOT_TTS_STOP' }, () => {
                    void chrome.runtime?.lastError;
                });
            } catch (e) { /* ignore */ }
        }
    }

    // ========================================================================
    // EXPORTS
    // ========================================================================

    const TTSRouter = {
        parseSegments,
        joinSegments,
        detectLanguage,
        speak,
        stop,
        probeEdgeTts,
        isEdgeTtsAvailable: () => edgeTtsAvailable,
        isSpeaking: () => isSpeaking
    };

    if (typeof window !== 'undefined') window.TTSRouter = TTSRouter;
    if (typeof globalThis !== 'undefined') globalThis.TTSRouter = globalThis.TTSRouter || TTSRouter;
    if (typeof module !== 'undefined' && module.exports) module.exports = TTSRouter;

    console.log(LOG, '✅ Bilingual TTS Router loaded');

})(typeof window !== 'undefined' ? window : globalThis);
