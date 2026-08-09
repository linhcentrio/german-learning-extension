/**
 * DeutschMeister — STT Engine (Enhanced)
 * ========================================
 * Speech-to-Text for German pronunciation practice.
 * Enhanced features ported from ai-pronunciation-trainer:
 *   1. Per-letter color-coded accuracy (green/red per character)
 *   2. IPA-based pronunciation scoring  
 *   3. 3-Category word grading (Good/Okay/Bad)
 *   4. Word-click audio replay with timestamps
 */

(function (global) {
    'use strict';

    const STT_LOG = '[DeutschMeister-STT]';

    let recognition = null;
    let isListening = false;
    let lastRecordingBlob = null;     // Audio blob for replay
    let lastRecordingUrl = null;      // Object URL for playback
    let lastWordTimestamps = [];      // [{word, startMs, endMs}]
    let mediaRecorderInstance = null;
    let audioChunks = [];

    // 3-Category thresholds (from ai-pronunciation-trainer)
    const CATEGORY_THRESHOLDS = { GOOD: 80, OKAY: 60 };
    const CATEGORY_COLORS = { GOOD: '#10b981', OKAY: '#f59e0b', BAD: '#ef4444' };
    const CATEGORY_LABELS = { GOOD: '🟢 Tốt', OKAY: '🟡 Tạm', BAD: '🔴 Cần luyện' };

    // ========================================================================
    // GERMAN IPA MAPPING (simplified rule-based, inspired by Epitran)
    // ========================================================================

    const IPA_RULES = [
        // Multi-character rules (longest match first)
        ['tsch', 'tʃ'], ['sch', 'ʃ'], ['ch', 'ç'],  // ç after e,i,ä,ö,ü; x after a,o,u
        ['ck', 'k'], ['ph', 'f'], ['th', 't'], ['qu', 'kv'],
        ['ei', 'aɪ'], ['ai', 'aɪ'], ['eu', 'ɔʏ'], ['äu', 'ɔʏ'],
        ['au', 'aʊ'], ['ie', 'iː'], ['ee', 'eː'], ['oo', 'oː'],
        ['ää', 'ɛː'], ['öö', 'øː'], ['üü', 'yː'],
        ['ng', 'ŋ'], ['nk', 'ŋk'], ['pf', 'pf'],
        ['sp', 'ʃp'], ['st', 'ʃt'], // Only at word start
        ['tz', 'ts'], ['dt', 't'], ['ig', 'ɪç'],
        // Single character rules
        ['ä', 'ɛ'], ['ö', 'ø'], ['ü', 'y'], ['ß', 's'],
        ['z', 'ts'], ['v', 'f'], ['w', 'v'], ['j', 'j'],
        ['a', 'a'], ['e', 'ə'], ['i', 'ɪ'], ['o', 'ɔ'], ['u', 'ʊ'],
        ['b', 'b'], ['c', 'k'], ['d', 'd'], ['f', 'f'], ['g', 'g'],
        ['h', 'h'], ['k', 'k'], ['l', 'l'], ['m', 'm'], ['n', 'n'],
        ['p', 'p'], ['r', 'ʁ'], ['s', 'z'], ['t', 't'], ['x', 'ks'],
        ['y', 'y']
    ];

    /**
     * Convert German text to simplified IPA (rule-based)
     */
    function textToIPA(text) {
        const words = text.toLowerCase().replace(/[.,!?;:'"()]/g, '').split(/\s+/);
        return words.map(word => wordToIPA(word));
    }

    function wordToIPA(word) {
        let ipa = '';
        let i = 0;

        while (i < word.length) {
            let matched = false;

            // Try longest match first (4 chars → 1 char)
            for (let len = 4; len >= 1; len--) {
                const chunk = word.substring(i, i + len);
                const rule = IPA_RULES.find(r => r[0] === chunk);

                if (rule) {
                    // Special: sp/st only at word start
                    if ((chunk === 'sp' || chunk === 'st') && i !== 0) continue;
                    // Special: ch → x after a,o,u (back vowels)
                    if (chunk === 'ch' && i > 0 && 'aou'.includes(word[i - 1])) {
                        ipa += 'x';
                    } else {
                        ipa += rule[1];
                    }
                    i += len;
                    matched = true;
                    break;
                }
            }

            if (!matched) {
                ipa += word[i];
                i++;
            }
        }

        return ipa;
    }

    // ========================================================================
    // SPEECH RECOGNITION
    // ========================================================================

    function initRecognition() {
        if (recognition) return recognition;

        const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
        if (!SpeechRecognition) {
            console.warn(STT_LOG, 'SpeechRecognition not available');
            return null;
        }

        recognition = new SpeechRecognition();
        recognition.lang = 'de-DE';
        recognition.interimResults = true;
        recognition.continuous = false;
        recognition.maxAlternatives = 5;

        return recognition;
    }

    /**
     * Listen for German speech (with optional MediaRecorder for replay)
     */
    function listen(options = {}) {
        return new Promise((resolve, reject) => {
            const rec = initRecognition();
            if (!rec) {
                reject(new Error('Speech recognition not available'));
                return;
            }

            let finalResult = null;
            let recordingStartTime = null;

            // Start MediaRecorder for replay (Feature #4)
            if (options.recordAudio !== false) {
                startMediaRecording();
            }

            rec.onresult = (event) => {
                const result = event.results[0];

                if (options.onInterim && !result.isFinal) {
                    options.onInterim(result[0].transcript);
                }

                if (result.isFinal) {
                    finalResult = {
                        transcript: result[0].transcript,
                        confidence: result[0].confidence,
                        alternatives: Array.from(result).map(r => ({
                            transcript: r.transcript,
                            confidence: r.confidence
                        }))
                    };
                }
            };

            rec.onend = () => {
                isListening = false;
                stopMediaRecording();
                if (finalResult) {
                    resolve(finalResult);
                } else {
                    reject(new Error('No speech detected'));
                }
            };

            rec.onerror = (event) => {
                isListening = false;
                stopMediaRecording();
                reject(new Error(`STT error: ${event.error}`));
            };

            isListening = true;
            recordingStartTime = Date.now();
            rec.start();
            if (options.onStart) options.onStart();

            if (options.timeout) {
                setTimeout(() => { if (isListening) rec.stop(); }, options.timeout);
            }
        });
    }

    function stopListening() {
        if (recognition && isListening) {
            recognition.stop();
            isListening = false;
        }
        stopMediaRecording();
    }

    // ========================================================================
    // MEDIA RECORDER for Word-Click Replay (Feature #4)
    // ========================================================================

    async function startMediaRecording() {
        try {
            const stream = await navigator.mediaDevices.getUserMedia({
                audio: { channelCount: 1, sampleRate: 48000 }
            });
            audioChunks = [];
            mediaRecorderInstance = new MediaRecorder(stream, { mimeType: 'audio/webm;codecs=opus' });

            mediaRecorderInstance.ondataavailable = (e) => {
                if (e.data.size > 0) audioChunks.push(e.data);
            };

            mediaRecorderInstance.onstop = () => {
                lastRecordingBlob = new Blob(audioChunks, { type: 'audio/webm' });
                if (lastRecordingUrl) URL.revokeObjectURL(lastRecordingUrl);
                lastRecordingUrl = URL.createObjectURL(lastRecordingBlob);
                stream.getTracks().forEach(t => t.stop());
            };

            mediaRecorderInstance.start();
            console.log(STT_LOG, '🎙️ MediaRecorder started');
        } catch (e) {
            console.warn(STT_LOG, 'MediaRecorder not available:', e.message);
        }
    }

    function stopMediaRecording() {
        if (mediaRecorderInstance && mediaRecorderInstance.state === 'recording') {
            mediaRecorderInstance.stop();
            mediaRecorderInstance = null;
        }
    }

    /**
     * Replay the full recorded audio
     */
    function replayRecording() {
        if (!lastRecordingUrl) return;
        const audio = new Audio(lastRecordingUrl);
        audio.play();
        return audio;
    }

    /**
     * Replay a specific word segment (by estimated time offset)
     * @param {number} wordIndex - index of the word
     * @param {number} totalWords - total number of words in the sentence
     */
    function replayWord(wordIndex, totalWords) {
        if (!lastRecordingUrl || !lastRecordingBlob) return;

        const audio = new Audio(lastRecordingUrl);

        // Estimate word timestamps proportionally
        audio.addEventListener('loadedmetadata', () => {
            const duration = audio.duration;
            const wordDuration = duration / Math.max(totalWords, 1);
            const startTime = wordIndex * wordDuration;
            const endTime = Math.min(startTime + wordDuration, duration);

            audio.currentTime = startTime;
            audio.play();

            setTimeout(() => {
                audio.pause();
                audio.currentTime = 0;
            }, (endTime - startTime) * 1000 + 100);
        });

        audio.load();
        return audio;
    }

    // ========================================================================
    // ENHANCED COMPARISON (Features #1, #2, #3)
    // ========================================================================

    /**
     * Full pronunciation analysis with all enhanced features
     */
    function analyzePronounciation(target, spoken) {
        const targetWords = normalizeToWords(target);
        const spokenWords = normalizeToWords(spoken);

        // DTW-inspired word alignment
        const aligned = alignWords(targetWords, spokenWords);

        // Per-word analysis
        const wordResults = aligned.map(pair => {
            const targetIPA = wordToIPA(pair.target);
            const spokenIPA = pair.spoken ? wordToIPA(pair.spoken) : '';

            // IPA-based accuracy (Feature #2)
            const ipaDistance = levenshtein(targetIPA, spokenIPA);
            const ipaAccuracy = Math.max(0, Math.round(
                (1 - ipaDistance / Math.max(targetIPA.length, 1)) * 100
            ));

            // Per-letter correctness (Feature #1)
            const letterCorrectness = getLetterCorrectness(pair.target, pair.spoken || '');

            // 3-Category grading (Feature #3)
            const category = getCategory(ipaAccuracy);

            return {
                targetWord: pair.target,
                spokenWord: pair.spoken || '-',
                targetIPA,
                spokenIPA,
                ipaAccuracy,
                letterCorrectness,  // boolean[] per letter
                category,           // 'GOOD' | 'OKAY' | 'BAD'
                categoryColor: CATEGORY_COLORS[category],
                categoryLabel: CATEGORY_LABELS[category]
            };
        });

        // Overall accuracy
        const totalIPA = wordResults.reduce((sum, w) => sum + w.targetIPA.length, 0);
        const totalErrors = wordResults.reduce((sum, w) => {
            return sum + levenshtein(w.targetIPA, w.spokenIPA);
        }, 0);
        const overallAccuracy = Math.max(0, Math.round(
            (1 - totalErrors / Math.max(totalIPA, 1)) * 100
        ));
        const overallCategory = getCategory(overallAccuracy);

        return {
            overallAccuracy,
            overallCategory,
            overallCategoryColor: CATEGORY_COLORS[overallCategory],
            overallCategoryLabel: CATEGORY_LABELS[overallCategory],
            words: wordResults,
            coloredHTML: generateColoredHTML(wordResults),
            feedbackTips: generateEnhancedFeedback(wordResults, overallAccuracy)
        };
    }

    // ========================================================================
    // Per-Letter Correctness (Feature #1)
    // ========================================================================

    function getLetterCorrectness(targetWord, spokenWord) {
        const t = targetWord.toLowerCase();
        const s = spokenWord.toLowerCase();
        const result = [];

        // Use edit-distance-based alignment
        const aligned = alignLetters(t, s);

        for (let i = 0; i < t.length; i++) {
            if (i < aligned.length) {
                result.push(aligned[i]);
            } else {
                result.push(false); // Missing letters = wrong
            }
        }

        return result;
    }

    /**
     * Align letters using Levenshtein backtracking
     */
    function alignLetters(target, spoken) {
        if (!spoken) return target.split('').map(() => false);

        const m = target.length;
        const n = spoken.length;
        const dp = Array.from({ length: m + 1 }, () => Array(n + 1).fill(0));

        for (let i = 0; i <= m; i++) dp[i][0] = i;
        for (let j = 0; j <= n; j++) dp[0][j] = j;

        for (let i = 1; i <= m; i++) {
            for (let j = 1; j <= n; j++) {
                if (target[i - 1] === spoken[j - 1]) {
                    dp[i][j] = dp[i - 1][j - 1];
                } else {
                    dp[i][j] = 1 + Math.min(dp[i - 1][j - 1], dp[i][j - 1], dp[i - 1][j]);
                }
            }
        }

        // Backtrack to get alignment
        const result = [];
        let i = m, j = n;
        while (i > 0) {
            if (j > 0 && target[i - 1] === spoken[j - 1]) {
                result.unshift(true);
                i--; j--;
            } else if (j > 0 && dp[i][j] === dp[i - 1][j - 1] + 1) {
                result.unshift(false); // substitution
                i--; j--;
            } else if (j > 0 && dp[i][j] === dp[i][j - 1] + 1) {
                j--; // insertion in spoken (skip)
            } else {
                result.unshift(false); // deletion
                i--;
            }
        }

        return result;
    }

    // ========================================================================
    // 3-Category Grading (Feature #3)
    // ========================================================================

    function getCategory(accuracy) {
        if (accuracy >= CATEGORY_THRESHOLDS.GOOD) return 'GOOD';
        if (accuracy >= CATEGORY_THRESHOLDS.OKAY) return 'OKAY';
        return 'BAD';
    }

    // ========================================================================
    // DTW-inspired Word Alignment
    // ========================================================================

    function alignWords(targetWords, spokenWords) {
        if (spokenWords.length === 0) {
            return targetWords.map(w => ({ target: w, spoken: null }));
        }

        // Build distance matrix
        const m = targetWords.length;
        const n = spokenWords.length;
        const dist = Array.from({ length: m }, () => Array(n).fill(0));

        for (let i = 0; i < m; i++) {
            for (let j = 0; j < n; j++) {
                dist[i][j] = levenshtein(targetWords[i], spokenWords[j]);
            }
        }

        // Simple greedy alignment (sufficient for browser-side)
        const result = [];
        const used = new Set();

        for (let i = 0; i < m; i++) {
            let bestIdx = -1;
            let bestDist = Infinity;

            for (let j = 0; j < n; j++) {
                if (!used.has(j) && dist[i][j] < bestDist) {
                    bestDist = dist[i][j];
                    bestIdx = j;
                }
            }

            if (bestIdx >= 0 && bestDist <= targetWords[i].length * 0.7) {
                result.push({ target: targetWords[i], spoken: spokenWords[bestIdx] });
                used.add(bestIdx);
            } else {
                result.push({ target: targetWords[i], spoken: null });
            }
        }

        return result;
    }

    // ========================================================================
    // HTML GENERATION
    // ========================================================================

    /**
     * Generate color-coded HTML where each letter is green or red
     */
    function generateColoredHTML(wordResults) {
        return wordResults.map((wr, wordIdx) => {
            const letters = wr.targetWord.split('').map((letter, letterIdx) => {
                const isCorrect = wr.letterCorrectness[letterIdx];
                const color = isCorrect ? '#10b981' : '#ef4444';
                return `<span style="color:${color};font-weight:${isCorrect ? '400' : '700'}">${letter}</span>`;
            }).join('');

            // Wrap word for click-to-replay
            const borderColor = wr.categoryColor;
            return `<span class="dm-pronunciation-word" data-word-index="${wordIdx}" `
                + `style="cursor:pointer;border-bottom:2px solid ${borderColor};padding:2px 1px;margin:0 2px;display:inline-block" `
                + `title="${wr.categoryLabel} (${wr.ipaAccuracy}%) — /${wr.targetIPA}/ vs /${wr.spokenIPA}/">`
                + `${letters}</span>`;
        }).join(' ');
    }

    // ========================================================================
    // ENHANCED FEEDBACK
    // ========================================================================

    function generateEnhancedFeedback(wordResults, overallAccuracy) {
        const tips = [];
        const category = getCategory(overallAccuracy);

        // Overall message
        switch (category) {
            case 'GOOD':
                tips.push('🎉 Xuất sắc! Phát âm rất chuẩn!');
                break;
            case 'OKAY':
                tips.push('👍 Khá tốt! Cần cải thiện một vài âm bên dưới.');
                break;
            case 'BAD':
                tips.push('💪 Hãy nghe lại mẫu và thử phát âm chậm hơn.');
                break;
        }

        // Per-word tips for BAD/OKAY words
        const problemWords = wordResults.filter(w => w.category !== 'GOOD');
        for (const w of problemWords.slice(0, 4)) {
            const tip = getEnhancedPhoneticTip(w);
            if (tip) tips.push(tip);
        }

        // Missing words
        const missing = wordResults.filter(w => w.spokenWord === '-');
        if (missing.length > 0) {
            tips.push(`⚠️ Bỏ sót: ${missing.map(w => w.targetWord).join(', ')}`);
        }

        // IPA comparison hint
        if (category !== 'GOOD') {
            tips.push('🔊 Bấm vào từ để nghe lại phần phát âm của bạn.');
        }

        return tips;
    }

    function getEnhancedPhoneticTip(wordResult) {
        const t = wordResult.targetWord.toLowerCase();
        const s = wordResult.spokenWord.toLowerCase();
        const ipaT = wordResult.targetIPA;
        const ipaS = wordResult.spokenIPA;

        // Detect specific IPA mismatches
        if (ipaT.includes('y') && !ipaS.includes('y')) {
            return `💡 "${wordResult.targetWord}": Âm 'ü' /${ipaT}/ — chu môi tròn khi nói 'i'. Bạn nói /${ipaS}/.`;
        }
        if (ipaT.includes('ø') && !ipaS.includes('ø')) {
            return `💡 "${wordResult.targetWord}": Âm 'ö' /${ipaT}/ — giống 'ơ' tiếng Việt nhưng môi tròn. Bạn nói /${ipaS}/.`;
        }
        if (ipaT.includes('ç') && !ipaS.includes('ç')) {
            return `💡 "${wordResult.targetWord}": Âm 'ch' /${ipaT}/ — rít nhẹ ở vòm miệng (ich-Laut). Bạn nói /${ipaS}/.`;
        }
        if (ipaT.includes('x') && !ipaS.includes('x')) {
            return `💡 "${wordResult.targetWord}": Âm 'ch' /${ipaT}/ — khàn ở cuống họng (ach-Laut). Bạn nói /${ipaS}/.`;
        }
        if (ipaT.includes('ʃ') && !ipaS.includes('ʃ')) {
            return `💡 "${wordResult.targetWord}": Âm 'sch' /${ipaT}/ — cong lưỡi, nói 'sờ'. Bạn nói /${ipaS}/.`;
        }
        if (ipaT.includes('ts') && !ipaS.includes('ts')) {
            return `💡 "${wordResult.targetWord}": Âm 'z'/'tz' /${ipaT}/ — nói nhanh 'ts'. Bạn nói /${ipaS}/.`;
        }
        if (ipaT.includes('ʁ') && wordResult.ipaAccuracy < 70) {
            return `💡 "${wordResult.targetWord}": R Đức /${ipaT}/ — rung nhẹ ở cuống họng hoặc tắt 'ờ' ở cuối. Bạn nói /${ipaS}/.`;
        }

        return `❌ "${wordResult.targetWord}" /${ipaT}/ → bạn nói "${wordResult.spokenWord}" /${ipaS}/ (${wordResult.ipaAccuracy}%)`;
    }

    // ========================================================================
    // UTILITIES
    // ========================================================================

    function normalizeToWords(text) {
        return text.toLowerCase().replace(/[.,!?;:'"()]/g, '').trim().split(/\s+/).filter(w => w);
    }

    function levenshtein(a, b) {
        if (a === b) return 0;
        if (!a) return b.length;
        if (!b) return a.length;

        const matrix = [];
        for (let i = 0; i <= b.length; i++) matrix[i] = [i];
        for (let j = 0; j <= a.length; j++) matrix[0][j] = j;
        for (let i = 1; i <= b.length; i++) {
            for (let j = 1; j <= a.length; j++) {
                matrix[i][j] = b[i - 1] === a[j - 1]
                    ? matrix[i - 1][j - 1]
                    : Math.min(matrix[i - 1][j - 1] + 1, matrix[i][j - 1] + 1, matrix[i - 1][j] + 1);
            }
        }
        return matrix[b.length][a.length];
    }

    // ========================================================================
    // EXPORTS
    // ========================================================================

    const STTEngine = {
        listen,
        stopListening,
        // Original
        compareTexts: analyzePronounciation,  // Enhanced version
        generateFeedback: (result) => result.feedbackTips || [],
        // New enhanced features
        analyzePronounciation,
        textToIPA,
        wordToIPA,
        getLetterCorrectness,
        getCategory,
        generateColoredHTML,
        // Audio replay (Feature #4)
        replayRecording,
        replayWord,
        hasRecording: () => !!lastRecordingUrl,
        // Status
        isAvailable: () => !!('SpeechRecognition' in window || 'webkitSpeechRecognition' in window),
        isListening: () => isListening
    };

    if (typeof window !== 'undefined') window.STTEngine = STTEngine;
    if (typeof globalThis !== 'undefined') globalThis.STTEngine = STTEngine;

})(typeof window !== 'undefined' ? window : globalThis);
