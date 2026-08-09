/**
 * DeutschMeister — TTS Engine
 * =============================
 * Text-to-Speech for German with speed control, word highlighting,
 * shadowing mode, and repeat functionality.
 */

(function (global) {
    'use strict';

    const TTS_LOG = '[DeutschMeister-TTS]';

    // State
    let currentUtterance = null;
    let isSpeaking = false;
    let queue = [];

    // Config
    const DEFAULT_CONFIG = {
        lang: 'de-DE',
        rate: 1.0,
        pitch: 1.0,
        volume: 1.0
    };

    /**
     * Speak text with German voice
     */
    function speak(text, options = {}) {
        return new Promise((resolve, reject) => {
            if (!('speechSynthesis' in window || 'speechSynthesis' in self)) {
                reject(new Error('SpeechSynthesis not available'));
                return;
            }

            stop(); // Stop any current speech

            const utterance = new SpeechSynthesisUtterance(text);
            utterance.lang = options.lang || DEFAULT_CONFIG.lang;
            utterance.rate = options.rate || DEFAULT_CONFIG.rate;
            utterance.pitch = options.pitch || DEFAULT_CONFIG.pitch;
            utterance.volume = options.volume || DEFAULT_CONFIG.volume;

            // Try to use a German voice
            const voices = speechSynthesis.getVoices();
            const germanVoice = voices.find(v => v.lang.startsWith('de')) ||
                voices.find(v => v.lang.startsWith('de-DE'));
            if (germanVoice) utterance.voice = germanVoice;

            utterance.onstart = () => {
                isSpeaking = true;
                if (options.onStart) options.onStart();
            };

            utterance.onend = () => {
                isSpeaking = false;
                currentUtterance = null;
                if (options.onEnd) options.onEnd();
                resolve();
            };

            utterance.onerror = (e) => {
                isSpeaking = false;
                currentUtterance = null;
                reject(e);
            };

            // Word boundary for highlighting
            utterance.onboundary = (e) => {
                if (e.name === 'word' && options.onWord) {
                    const word = text.substring(e.charIndex, e.charIndex + e.charLength);
                    options.onWord(word, e.charIndex);
                }
            };

            currentUtterance = utterance;
            speechSynthesis.speak(utterance);
        });
    }

    /**
     * Speak words one by one with pause between
     */
    async function speakWords(words, options = {}) {
        const delay = options.pauseMs || 500;
        const rate = options.rate || 0.8;

        for (let i = 0; i < words.length; i++) {
            if (options.onWordStart) options.onWordStart(words[i], i);

            await speak(words[i], { ...options, rate });

            if (i < words.length - 1) {
                await new Promise(r => setTimeout(r, delay));
            }
        }
    }

    /**
     * Shadowing mode: speak at gradually increasing speed
     * 0.7x → 0.8x → 0.9x → 1.0x → 1.1x → 1.2x
     */
    async function shadowingMode(text, options = {}) {
        const speeds = options.speeds || [0.7, 0.8, 0.9, 1.0, 1.1, 1.2];
        const pauseBetween = options.pauseMs || 3000; // Pause for user to repeat

        for (let i = 0; i < speeds.length; i++) {
            if (options.onRoundStart) options.onRoundStart(i + 1, speeds[i]);

            await speak(text, { ...options, rate: speeds[i] });

            // Pause for user to repeat
            if (i < speeds.length - 1) {
                if (options.onPause) options.onPause(pauseBetween);
                await new Promise(r => setTimeout(r, pauseBetween));
            }
        }

        if (options.onComplete) options.onComplete();
    }

    /**
     * Stop current speech
     */
    function stop() {
        speechSynthesis.cancel();
        isSpeaking = false;
        currentUtterance = null;
    }

    /**
     * Pause/resume
     */
    function pause() { speechSynthesis.pause(); }
    function resume() { speechSynthesis.resume(); }

    /**
     * Get available German voices
     */
    function getGermanVoices() {
        return speechSynthesis.getVoices().filter(v => v.lang.startsWith('de'));
    }

    const TTSEngine = {
        speak,
        speakWords,
        shadowingMode,
        stop,
        pause,
        resume,
        getGermanVoices,
        isSpeaking: () => isSpeaking
    };

    if (typeof window !== 'undefined') window.TTSEngine = TTSEngine;
    if (typeof globalThis !== 'undefined') globalThis.TTSEngine = TTSEngine;

})(typeof window !== 'undefined' ? window : globalThis);
