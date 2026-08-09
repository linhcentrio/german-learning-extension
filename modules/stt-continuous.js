/**
 * DeutschMeister — Continuous STT Engine
 * =========================================
 * Extends STT Engine with continuous listening, VAD, auto-restart.
 * For conversation mode — user speaks multiple turns without pressing button.
 * 
 * Events emitted:
 *   - turn-final: { transcript, confidence } — user finished speaking
 *   - interim: { transcript } — partial recognition
 *   - degraded: { error } — fell back to single-utterance mode
 *   - listening: {} — started listening
 *   - stopped: {} — stopped listening
 */

(function (global) {
    'use strict';

    const LOG = '[DM-STT-Continuous]';

    // Config
    const DEFAULT_SILENCE_THRESHOLD_MS = 800;
    const AUTO_RESTART_DELAY_MS = 200;
    const MAX_RESTART_FAILURES = 3;
    const RESTART_FAILURE_WINDOW_MS = 10000;
    const MAX_NO_SPEECH_RETRIES = 3;

    // State
    let recognition = null;
    let isActive = false;
    let isContinuousMode = false;
    let silenceTimer = null;
    let currentTranscript = '';
    let interimTranscript = '';
    let restartFailures = [];
    let listeners = new Map();
    let silenceThreshold = DEFAULT_SILENCE_THRESHOLD_MS;
    let noSpeechCount = 0;

    // ========================================================================
    // EVENT SYSTEM
    // ========================================================================

    function on(event, callback) {
        if (!listeners.has(event)) listeners.set(event, new Set());
        listeners.get(event).add(callback);
    }

    function off(event, callback) {
        listeners.get(event)?.delete(callback);
    }

    function emit(event, data) {
        listeners.get(event)?.forEach(cb => {
            try { cb(data); } catch (e) { console.error(LOG, `${event} handler error:`, e); }
        });
    }

    // ========================================================================
    // CONTINUOUS LISTEN MODE
    // ========================================================================

    /**
     * Start continuous listening with VAD
     * @param {object} options - { lang, silenceThresholdMs, onInterim, onTurnFinal }
     */
    function startContinuous(options = {}) {
        if (isActive) return;

        const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
        if (!SpeechRecognition) {
            console.warn(LOG, 'SpeechRecognition not available');
            emit('degraded', { error: 'SpeechRecognition not supported' });
            return;
        }

        silenceThreshold = options.silenceThresholdMs || DEFAULT_SILENCE_THRESHOLD_MS;
        isContinuousMode = true;
        currentTranscript = '';
        interimTranscript = '';
        noSpeechCount = 0;

        recognition = new SpeechRecognition();
        recognition.lang = options.lang || 'de-DE';
        recognition.continuous = true;
        recognition.interimResults = true;
        recognition.maxAlternatives = 3;

        recognition.onstart = () => {
            isActive = true;
            emit('listening', {});
            console.log(LOG, '🎙️ Continuous listening started');
        };

        recognition.onresult = (event) => {
            let finalText = '';
            let interim = '';

            for (let i = event.resultIndex; i < event.results.length; i++) {
                const result = event.results[i];
                const transcript = result[0].transcript;

                if (result.isFinal) {
                    finalText += transcript;
                } else {
                    interim += transcript;
                }
            }

            // Accumulate final text
            if (finalText) {
                noSpeechCount = 0; // User spoke — reset no-speech counter
                currentTranscript += (currentTranscript ? ' ' : '') + finalText.trim();
                interimTranscript = '';
            } else {
                interimTranscript = interim;
            }

            // Emit interim for UI
            const combined = (currentTranscript + (interimTranscript ? ' ' + interimTranscript : '')).trim();
            emit('interim', { transcript: combined });
            if (options.onInterim) options.onInterim(combined);

            // Reset silence timer (VAD)
            resetSilenceTimer(options);
        };

        recognition.onend = () => {
            console.log(LOG, 'Recognition session ended, continuous:', isContinuousMode);

            if (isContinuousMode) {
                // Auto-restart after short delay
                setTimeout(() => {
                    if (!isContinuousMode) {
                        isActive = false;
                        emit('stopped', {});
                        return;
                    }
                    tryRestart();
                }, AUTO_RESTART_DELAY_MS);
            } else {
                isActive = false;
                emit('stopped', {});
            }
        };

        recognition.onerror = (event) => {
            const error = event.error || 'unknown';

            if (error === 'no-speech') {
                // Normal — user hasn't spoken yet. Don't warn loudly.
                console.log(LOG, 'No speech detected, will auto-retry if continuous');
                noSpeechCount++;
                if (noSpeechCount >= MAX_NO_SPEECH_RETRIES) {
                    console.log(LOG, `No speech after ${MAX_NO_SPEECH_RETRIES} attempts, stopping.`);
                    stopContinuous();
                    emit('stopped', { reason: 'no-speech-timeout' });
                    return;
                }
                // Let onend → tryRestart handle the retry
                return;
            }

            console.warn(LOG, 'STT error:', error);

            if (error === 'not-allowed' || error === 'service-not-allowed') {
                stopContinuous();
                emit('degraded', { error: 'Microphone permission denied' });
                return;
            }

            // For other errors, try to restart if in continuous mode
            if (isContinuousMode && error !== 'aborted') {
                // Will be handled by onend → auto-restart
            }
        };

        try {
            recognition.start();
        } catch (e) {
            console.error(LOG, 'Failed to start:', e.message);
            emit('degraded', { error: e.message });
        }
    }

    /**
     * Stop continuous listening
     */
    function stopContinuous() {
        isContinuousMode = false;
        isActive = false;
        clearSilenceTimer();

        if (recognition) {
            try { recognition.stop(); } catch (e) { /* ignore */ }
            recognition = null;
        }

        // Emit final transcript if any accumulated
        if (currentTranscript.trim()) {
            const final = currentTranscript.trim();
            currentTranscript = '';
            interimTranscript = '';
            emit('turn-final', { transcript: final, confidence: 0.8 });
        }

        emit('stopped', {});
        console.log(LOG, '⏹️ Continuous listening stopped');
    }

    // ========================================================================
    // VAD (Voice Activity Detection via silence timer)
    // ========================================================================

    function resetSilenceTimer(options) {
        clearSilenceTimer();

        silenceTimer = setTimeout(() => {
            // Silence exceeded threshold → emit turn-final
            if (currentTranscript.trim()) {
                const final = currentTranscript.trim();
                const confidence = 0.8; // Approximate

                currentTranscript = '';
                interimTranscript = '';

                emit('turn-final', { transcript: final, confidence });
                if (options.onTurnFinal) options.onTurnFinal({ transcript: final, confidence });

                console.log(LOG, `📝 Turn final (VAD ${silenceThreshold}ms):`, final.substring(0, 50));
            }
        }, silenceThreshold);
    }

    function clearSilenceTimer() {
        if (silenceTimer) {
            clearTimeout(silenceTimer);
            silenceTimer = null;
        }
    }

    // ========================================================================
    // AUTO-RESTART
    // ========================================================================

    function tryRestart() {
        if (!isContinuousMode || !isActive) return;

        // Check failure rate
        const now = Date.now();
        restartFailures = restartFailures.filter(t => now - t < RESTART_FAILURE_WINDOW_MS);

        if (restartFailures.length >= MAX_RESTART_FAILURES) {
            console.warn(LOG, `⚠️ ${MAX_RESTART_FAILURES} restart failures in ${RESTART_FAILURE_WINDOW_MS}ms — degrading to single-utterance`);
            isContinuousMode = false;
            isActive = false;
            emit('degraded', { error: `${MAX_RESTART_FAILURES} restart failures` });
            return;
        }

        try {
            if (recognition) {
                recognition.start();
                console.log(LOG, '🔄 Auto-restarted recognition');
            }
        } catch (e) {
            restartFailures.push(now);
            console.warn(LOG, 'Restart failed:', e.message);

            // Try again after a short delay
            setTimeout(() => tryRestart(), AUTO_RESTART_DELAY_MS * 2);
        }
    }

    // ========================================================================
    // EXPORTS
    // ========================================================================

    const STTContinuous = {
        startContinuous,
        stopContinuous,
        on,
        off,
        isActive: () => isActive,
        isContinuousMode: () => isContinuousMode,
        getCurrentTranscript: () => (currentTranscript + ' ' + interimTranscript).trim(),
        setSilenceThreshold: (ms) => { silenceThreshold = ms || DEFAULT_SILENCE_THRESHOLD_MS; },
        isAvailable: () => !!( window.SpeechRecognition || window.webkitSpeechRecognition)
    };

    if (typeof window !== 'undefined') window.STTContinuous = STTContinuous;
    if (typeof globalThis !== 'undefined') globalThis.STTContinuous = globalThis.STTContinuous || STTContinuous;
    if (typeof module !== 'undefined' && module.exports) module.exports = STTContinuous;

    console.log(LOG, '✅ Continuous STT Engine loaded');

})(typeof window !== 'undefined' ? window : globalThis);
