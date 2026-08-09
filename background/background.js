/**
 * DeutschMeister — Background Service Worker
 * =============================================
 * Handles:
 * - Message routing (content ↔ side panel ↔ API)
 * - Context menu creation
 * - Side panel lifecycle
 * - API proxy for Gemini CDP/OAuth
 * - State management
 */

const LOG_PREFIX = '[DeutschMeister-BG]';

// DeclarativeNetRequest rules are now statically registered via rules.json in manifest.json

// ============================================================================
// STATE
// ============================================================================

let pageStates = new Map(); // tabId → { url, isGerman, overlayActive }
let readerTtsState = {
    requestId: null,
    tabId: null,
    paused: false
};
let dashboardTtsState = {
    requestId: null,
    paused: false
};
let contentTtsState = {
    requestId: null,
    tabId: null,
    paused: false,
    stopped: false,
    mode: 'word',
    word: '',
    text: ''
};

function safeRuntimeSendMessage(message) {
    try {
        chrome.runtime.sendMessage(message, () => {
            void chrome.runtime.lastError;
        });
    } catch (e) {
        void e;
    }
}

function safeTabSendMessage(tabId, message, callback = null) {
    try {
        chrome.tabs.sendMessage(tabId, message, (response) => {
            if (chrome.runtime.lastError) {
                if (callback) callback(null, chrome.runtime.lastError);
                return;
            }
            if (callback) callback(response, null);
        });
    } catch (e) {
        if (callback) callback(null, e);
    }
}

function getTtsVoices() {
    return new Promise((resolve) => {
        try {
            chrome.tts?.getVoices?.((voices) => {
                resolve(Array.isArray(voices) ? voices : []);
            });
        } catch (e) {
            console.warn(LOG_PREFIX, 'Failed to read TTS voices:', e.message);
            resolve([]);
        }
    });
}

function getVoiceLocalePriority(lang = '') {
    const normalized = String(lang || '').toLowerCase();
    if (normalized.startsWith('de-de')) return 0;
    if (normalized.startsWith('de-at')) return 1;
    if (normalized.startsWith('de-ch')) return 2;
    if (normalized.startsWith('de')) return 3;
    return 9;
}

function getVoiceVendorPriority(voiceName = '') {
    const normalized = String(voiceName || '').toLowerCase();
    if (normalized.startsWith('google ')) return 0;
    if (normalized.includes('chrome')) return 1;
    if (normalized.startsWith('microsoft ')) return 5;
    return 2;
}

function buildVoiceCandidateList(voices, requestedVoiceName = '') {
    const unique = [];
    const seen = new Set();

    for (const voice of voices || []) {
        const key = `${voice.voiceName || ''}|${voice.lang || ''}`;
        if (!seen.has(key)) {
            seen.add(key);
            unique.push(voice);
        }
    }

    const germanVoices = unique.filter(voice => String(voice.lang || '').toLowerCase().startsWith('de'));
    const base = germanVoices.length ? germanVoices : unique;

    base.sort((a, b) => {
        const aRequested = requestedVoiceName && a.voiceName === requestedVoiceName ? -100 : 0;
        const bRequested = requestedVoiceName && b.voiceName === requestedVoiceName ? -100 : 0;
        if (aRequested !== bRequested) return aRequested - bRequested;

        const localeDiff = getVoiceLocalePriority(a.lang) - getVoiceLocalePriority(b.lang);
        if (localeDiff !== 0) return localeDiff;

        const vendorDiff = getVoiceVendorPriority(a.voiceName) - getVoiceVendorPriority(b.voiceName);
        if (vendorDiff !== 0) return vendorDiff;

        return (a.voiceName || '').localeCompare(b.voiceName || '');
    });

    return base;
}

async function getStoredTtsConfig(options = {}) {
    try {
        const stored = await chrome.storage.local.get([
            'ttsVoiceName',
            'ttsUseGoogleCloudFallback',
            'googleCloudTtsApiKey',
            'googleCloudTtsVoiceName'
        ]);

        return {
            requestedVoiceName: options.voiceName || stored.ttsVoiceName || '',
            useGoogleCloudFallback: options.useGoogleCloudFallback ?? stored.ttsUseGoogleCloudFallback === true,
            googleCloudTtsApiKey: options.googleCloudTtsApiKey || stored.googleCloudTtsApiKey || '',
            googleCloudTtsVoiceName: options.googleCloudTtsVoiceName || stored.googleCloudTtsVoiceName || 'de-DE-Neural2-B'
        };
    } catch (e) {
        return {
            requestedVoiceName: options.voiceName || '',
            useGoogleCloudFallback: options.useGoogleCloudFallback === true,
            googleCloudTtsApiKey: options.googleCloudTtsApiKey || '',
            googleCloudTtsVoiceName: options.googleCloudTtsVoiceName || 'de-DE-Neural2-B'
        };
    }
}

function makeTtsState(mode, requestId, extra = {}) {
    return {
        requestId,
        paused: false,
        stopped: false,
        attemptIndex: 0,
        candidateVoices: [],
        currentVoiceName: '',
        ...extra,
        mode
    };
}

function isReaderSessionActive(requestId, tabId) {
    return readerTtsState.requestId === requestId && readerTtsState.tabId === tabId && readerTtsState.stopped !== true;
}

function isDashboardSessionActive(requestId) {
    return dashboardTtsState.requestId === requestId && dashboardTtsState.stopped !== true;
}

function isContentSessionActive(requestId, tabId) {
    return contentTtsState.requestId === requestId && contentTtsState.tabId === tabId && contentTtsState.stopped !== true;
}

function markReaderStopped() {
    readerTtsState = { ...readerTtsState, stopped: true };
}

function markDashboardStopped() {
    dashboardTtsState = { ...dashboardTtsState, stopped: true };
}

function markContentStopped() {
    contentTtsState = { ...contentTtsState, stopped: true };
}

function runChromeTtsVoiceSequence({
    label,
    requestId,
    text,
    options,
    candidateVoices,
    isActive,
    setState,
    emitEvent,
    onStopped,
    onAccepted
}) {
    const totalAttempts = candidateVoices.length;

    const tryVoice = (attemptIndex) => {
        if (!isActive()) return;

        const voice = candidateVoices[attemptIndex];
        if (!voice) {
            emitEvent({
                type: 'error',
                errorMessage: 'Khong co voice Duc nao phat duoc tren he thong nay'
            });
            onStopped();
            return;
        }

        setState({ attemptIndex, currentVoiceName: voice.voiceName || '', candidateVoices });
        emitEvent({
            type: 'attempt',
            attempt: attemptIndex + 1,
            totalAttempts,
            voiceName: voice.voiceName || '',
            lang: voice.lang || ''
        });

        console.log(LOG_PREFIX, `${label} trying voice ${attemptIndex + 1}/${totalAttempts} (${requestId})`, {
            voiceName: voice.voiceName || null,
            lang: voice.lang || options.lang || 'de-DE'
        });

        try {
            chrome.tts.speak(text, {
                lang: voice.lang || options.lang || 'de-DE',
                voiceName: voice.voiceName || undefined,
                rate: options.rate || 1.0,
                pitch: options.pitch || 1.0,
                volume: 1.0,
                enqueue: false,
                onEvent: (event) => {
                    if (!isActive()) return;

                    if (event.type === 'error') {
                        const errorMessage = event.errorMessage || `Voice failed: ${voice.voiceName || voice.lang || 'unknown voice'}`;
                        console.warn(LOG_PREFIX, `${label} voice error (${requestId})`, {
                            attempt: attemptIndex + 1,
                            totalAttempts,
                            voiceName: voice.voiceName || null,
                            lang: voice.lang || null,
                            errorMessage
                        });
                        emitEvent({
                            type: 'attempt_error',
                            attempt: attemptIndex + 1,
                            totalAttempts,
                            voiceName: voice.voiceName || '',
                            lang: voice.lang || '',
                            errorMessage
                        });
                        tryVoice(attemptIndex + 1);
                        return;
                    }

                    emitEvent({
                        ...event,
                        attempt: attemptIndex + 1,
                        totalAttempts,
                        voiceName: voice.voiceName || '',
                        lang: voice.lang || ''
                    });

                    if (event.type === 'end' || event.type === 'interrupted' || event.type === 'cancelled') {
                        onStopped();
                    }
                }
            }, () => {
                if (!isActive()) return;

                if (chrome.runtime.lastError) {
                    const error = chrome.runtime.lastError.message || 'chrome.tts callback error';
                    console.warn(LOG_PREFIX, `${label} callback error (${requestId})`, {
                        attempt: attemptIndex + 1,
                        totalAttempts,
                        voiceName: voice.voiceName || null,
                        lang: voice.lang || null,
                        error
                    });
                    emitEvent({
                        type: 'attempt_callback_error',
                        attempt: attemptIndex + 1,
                        totalAttempts,
                        voiceName: voice.voiceName || '',
                        lang: voice.lang || '',
                        errorMessage: error
                    });
                    tryVoice(attemptIndex + 1);
                    return;
                }

                console.log(LOG_PREFIX, `${label} started (${requestId})`, {
                    attempt: attemptIndex + 1,
                    totalAttempts,
                    voiceName: voice.voiceName || null,
                    lang: voice.lang || options.lang || 'de-DE'
                });
                onAccepted?.(voice, attemptIndex, totalAttempts);
            });
        } catch (e) {
            const error = e.message || 'chrome.tts exception';
            console.error(LOG_PREFIX, `${label} exception (${requestId})`, {
                attempt: attemptIndex + 1,
                totalAttempts,
                voiceName: voice.voiceName || null,
                lang: voice.lang || null,
                error
            });
            emitEvent({
                type: 'attempt_exception',
                attempt: attemptIndex + 1,
                totalAttempts,
                voiceName: voice.voiceName || '',
                lang: voice.lang || '',
                errorMessage: error
            });
            tryVoice(attemptIndex + 1);
        }
    };

    tryVoice(0);
}

async function synthesizeGoogleCloudTts(text, options = {}) {
    const config = await getStoredTtsConfig(options);
    const apiKey = config.googleCloudTtsApiKey || '';
    if (!apiKey) {
        return { success: false, error: 'Chua co Google Cloud TTS API key trong Settings' };
    }

    const voiceName = options.voiceName || config.googleCloudTtsVoiceName || 'de-DE-Neural2-B';
    const languageCode = options.languageCode || (voiceName.split('-').slice(0, 2).join('-') || 'de-DE');

    try {
        const response = await fetch(`https://texttospeech.googleapis.com/v1/text:synthesize?key=${encodeURIComponent(apiKey)}`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                input: { text },
                voice: {
                    languageCode,
                    name: voiceName
                },
                audioConfig: {
                    audioEncoding: 'MP3',
                    speakingRate: Math.max(0.25, Math.min(4, Number(options.rate) || 1)),
                    pitch: Number(options.pitch) || 0,
                    effectsProfileId: ['small-bluetooth-speaker-class-device']
                }
            })
        });

        const data = await response.json().catch(() => ({}));
        if (!response.ok) {
            const error = data?.error?.message || `Google Cloud TTS error (${response.status})`;
            console.error(LOG_PREFIX, 'Google Cloud TTS failed:', error);
            return { success: false, error };
        }

        if (!data.audioContent) {
            return { success: false, error: 'Google Cloud TTS khong tra ve audioContent' };
        }

        console.log(LOG_PREFIX, 'Google Cloud TTS synthesized audio', {
            voiceName,
            languageCode,
            chars: String(text || '').length
        });

        return {
            success: true,
            engine: 'google-cloud-tts',
            audioContent: data.audioContent,
            mimeType: 'audio/mpeg',
            voiceName,
            languageCode
        };
    } catch (e) {
        console.error(LOG_PREFIX, 'Google Cloud TTS exception:', e.message);
        return { success: false, error: e.message };
    }
}

async function synthesizeOpenAiTts(text, options = {}) {
    try {
        const stored = await chrome.storage.local.get([
            'openAiApiKey',
            'openAiTtsUrl',
            'openAiTtsVoice',
            'openAiTtsModel'
        ]);

        const apiKey = stored.openAiApiKey || '';
        if (!apiKey) {
            return { success: false, error: 'Chưa cấu hình OpenAI API Key trong Settings' };
        }

        // Custom base URL support (e.g. local proxies like SRT_TTS or third party endpoints)
        let baseUrl = stored.openAiTtsUrl || 'https://api.openai.com/v1';
        if (baseUrl.endsWith('/')) baseUrl = baseUrl.slice(0, -1);

        const voice = options.voice || stored.openAiTtsVoice || 'alloy';
        const model = stored.openAiTtsModel || 'tts-1';
        
        // Speed mapping (OpenAI accepts values between 0.25 and 4.0)
        let speed = 1.0;
        if (options.rate) {
            // Options rate might be prosody rate string (e.g. "-15%") or raw rate float (e.g. 0.85)
            if (typeof options.rate === 'string' && options.rate.includes('%')) {
                const percent = parseInt(options.rate.replace('%', ''));
                if (!isNaN(percent)) speed = 1.0 + (percent / 100);
            } else if (typeof options.rate === 'number' || !isNaN(Number(options.rate))) {
                speed = Number(options.rate);
            }
        }
        speed = Math.max(0.25, Math.min(4.0, speed));

        const response = await fetch(`${baseUrl}/audio/speech`, {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${apiKey}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                model: model,
                input: text,
                voice: voice,
                speed: speed
            })
        });

        if (!response.ok) {
            const errData = await response.json().catch(() => ({}));
            throw new Error(errData?.error?.message || `OpenAI API returned status ${response.status}`);
        }

        const buffer = await response.arrayBuffer();
        const base64Audio = btoa(
            new Uint8Array(buffer).reduce((data, byte) => data + String.fromCharCode(byte), '')
        );

        console.log(LOG_PREFIX, `OpenAI TTS synthesized successfully: chars=${text.length}, voice=${voice}, speed=${speed}`);
        return {
            success: true,
            engine: 'openai-tts',
            audioContent: base64Audio,
            mimeType: 'audio/mpeg'
        };
    } catch (e) {
        console.error(LOG_PREFIX, 'OpenAI TTS synthesis exception:', e.message);
        return { success: false, error: e.message };
    }
}

function synthesizeNativeTts(text, voice, rate, lang) {
    return new Promise((resolve) => {
        try {
            console.log(LOG_PREFIX, 'Sending synthesize request to Native TTS Host...');
            chrome.runtime.sendNativeMessage(
                'com.deutschmeister.tts_host',
                {
                    action: 'synthesize',
                    text: text,
                    voice: voice || 'alloy',
                    rate: rate || '+0%',
                    lang: lang || 'de'
                },
                (response) => {
                    if (chrome.runtime.lastError) {
                        const errMsg = chrome.runtime.lastError.message;
                        console.warn(LOG_PREFIX, 'Native TTS Host communication failed:', errMsg);
                        resolve({ success: false, error: errMsg });
                        return;
                    }
                    if (response && response.success) {
                        console.log(LOG_PREFIX, 'Native TTS Host synthesized audio successfully');
                        resolve({ success: true, audioData: response.audioData });
                    } else {
                        const errMsg = response?.error || 'Unknown native TTS error';
                        console.warn(LOG_PREFIX, 'Native TTS Host returned error:', errMsg);
                        resolve({ success: false, error: errMsg });
                    }
                }
            );
        } catch (e) {
            console.error(LOG_PREFIX, 'Native TTS Exception:', e.message);
            resolve({ success: false, error: e.message });
        }
    });
}

function emitReaderTtsEvent(tabId, requestId, event) {
    if (!tabId || !requestId) return;
    console.log(LOG_PREFIX, `Reader TTS event (${requestId})`, {
        type: event.type,
        charIndex: event.charIndex,
        length: event.length,
        errorMessage: event.errorMessage
    });
    safeTabSendMessage(tabId, {
        type: 'DM_READER_TTS_EVENT',
        data: { requestId, ...event }
    });
}

function emitDashboardTtsEvent(requestId, event) {
    if (!requestId) return;
    console.log(LOG_PREFIX, `Dashboard TTS event (${requestId})`, {
        type: event.type,
        charIndex: event.charIndex,
        length: event.length,
        errorMessage: event.errorMessage
    });
    safeRuntimeSendMessage({
        type: 'DM_DEBUG_TTS_EVENT',
        data: { requestId, ...event }
    });
}

function emitContentTtsEvent(tabId, requestId, event) {
    if (!tabId || !requestId) return;
    console.log(LOG_PREFIX, `Content TTS event (${requestId})`, {
        type: event.type,
        charIndex: event.charIndex,
        length: event.length,
        errorMessage: event.errorMessage,
        mode: event.mode,
        word: event.word
    });
    safeTabSendMessage(tabId, {
        type: 'DM_CONTENT_TTS_EVENT',
        data: { requestId, ...event }
    });
}

function stopReaderTts() {
    if (readerTtsState.requestId) {
        console.log(LOG_PREFIX, `Stopping Reader TTS (${readerTtsState.requestId})`);
    }
    markReaderStopped();
    try {
        chrome.tts?.stop?.();
    } catch (e) {
        console.warn(LOG_PREFIX, 'Failed to stop reader TTS:', e.message);
    }

    readerTtsState = {
        requestId: null,
        tabId: null,
        paused: false
    };
}

function stopDashboardTts() {
    if (dashboardTtsState.requestId) {
        console.log(LOG_PREFIX, `Stopping Dashboard TTS (${dashboardTtsState.requestId})`);
    }
    markDashboardStopped();
    try {
        chrome.tts?.stop?.();
    } catch (e) {
        console.warn(LOG_PREFIX, 'Failed to stop dashboard TTS:', e.message);
    }

    dashboardTtsState = {
        requestId: null,
        paused: false
    };
}

function stopContentTts() {
    if (contentTtsState.requestId) {
        console.log(LOG_PREFIX, `Stopping Content TTS (${contentTtsState.requestId})`);
    }
    markContentStopped();
    try {
        chrome.tts?.stop?.();
    } catch (e) {
        console.warn(LOG_PREFIX, 'Failed to stop content TTS:', e.message);
    }

    contentTtsState = {
        requestId: null,
        tabId: null,
        paused: false,
        stopped: false,
        mode: 'word',
        word: '',
        text: ''
    };
}

async function speakReaderTts(tabId, requestId, text, options = {}) {
    if (!chrome.tts?.speak) {
        return { success: false, error: 'chrome.tts unavailable' };
    }

    const config = await getStoredTtsConfig(options);
    const voices = await getTtsVoices();
    const candidateVoices = buildVoiceCandidateList(voices, config.requestedVoiceName);
    console.log(LOG_PREFIX, `Reader TTS request (${requestId})`, {
        tabId,
        textPreview: String(text || '').slice(0, 120),
        rate: options.rate || 1.0,
        voiceCount: voices.length,
        requestedVoiceName: config.requestedVoiceName,
        candidateCount: candidateVoices.length,
        preferredVoice: candidateVoices[0] ? `${candidateVoices[0].voiceName} (${candidateVoices[0].lang})` : 'none'
    });

    stopReaderTts();

    readerTtsState = makeTtsState('reader', requestId, {
        tabId,
        candidateVoices
    });

    if (!candidateVoices.length) {
        return { success: false, error: 'Khong co voice TTS nao kha dung tren he thong nay' };
    }

    runChromeTtsVoiceSequence({
        label: 'Reader TTS',
        requestId,
        text,
        options,
        candidateVoices,
        isActive: () => isReaderSessionActive(requestId, tabId),
        setState: (partial) => {
            readerTtsState = { ...readerTtsState, ...partial };
        },
        emitEvent: (event) => emitReaderTtsEvent(tabId, requestId, event),
        onStopped: stopReaderTts
    });

    return {
        success: true,
        engine: 'chrome.tts',
        candidateCount: candidateVoices.length,
        fallbackEnabled: config.useGoogleCloudFallback === true
    };
}

async function speakDashboardTts(requestId, text, options = {}) {
    if (!chrome.tts?.speak) {
        return { success: false, error: 'chrome.tts unavailable' };
    }

    const config = await getStoredTtsConfig(options);
    const voices = await getTtsVoices();
    const candidateVoices = buildVoiceCandidateList(voices, config.requestedVoiceName);

    console.log(LOG_PREFIX, `Dashboard TTS request (${requestId})`, {
        textPreview: String(text || '').slice(0, 120),
        rate: options.rate || 1.0,
        voiceCount: voices.length,
        requestedVoiceName: config.requestedVoiceName,
        candidateCount: candidateVoices.length,
        preferredVoice: candidateVoices[0] ? `${candidateVoices[0].voiceName} (${candidateVoices[0].lang})` : 'none'
    });

    stopDashboardTts();
    dashboardTtsState = makeTtsState('dashboard', requestId, {
        candidateVoices
    });

    if (!candidateVoices.length) {
        return { success: false, error: 'Khong co voice TTS nao kha dung tren he thong nay' };
    }

    runChromeTtsVoiceSequence({
        label: 'Dashboard TTS',
        requestId,
        text,
        options,
        candidateVoices,
        isActive: () => isDashboardSessionActive(requestId),
        setState: (partial) => {
            dashboardTtsState = { ...dashboardTtsState, ...partial };
        },
        emitEvent: (event) => emitDashboardTtsEvent(requestId, event),
        onStopped: stopDashboardTts
    });

    return {
        success: true,
        engine: 'chrome.tts',
        candidateCount: candidateVoices.length,
        fallbackEnabled: config.useGoogleCloudFallback === true
    };
}

async function speakContentTts(tabId, requestId, text, options = {}) {
    if (!chrome.tts?.speak) {
        return { success: false, error: 'chrome.tts unavailable' };
    }

    const config = await getStoredTtsConfig(options);
    const voices = await getTtsVoices();
    const candidateVoices = buildVoiceCandidateList(voices, config.requestedVoiceName);

    console.log(LOG_PREFIX, `Content TTS request (${requestId})`, {
        tabId,
        textPreview: String(text || '').slice(0, 120),
        rate: options.rate || 0.85,
        voiceCount: voices.length,
        requestedVoiceName: config.requestedVoiceName,
        candidateCount: candidateVoices.length,
        mode: options.mode || 'word',
        word: options.word || ''
    });

    stopContentTts();
    contentTtsState = makeTtsState('content', requestId, {
        tabId,
        candidateVoices,
        mode: options.mode || 'word',
        word: options.word || '',
        text
    });

    if (!candidateVoices.length) {
        return { success: false, error: 'Khong co voice TTS nao kha dung tren he thong nay' };
    }

    runChromeTtsVoiceSequence({
        label: 'Content TTS',
        requestId,
        text,
        options,
        candidateVoices,
        isActive: () => isContentSessionActive(requestId, tabId),
        setState: (partial) => {
            contentTtsState = { ...contentTtsState, ...partial };
        },
        emitEvent: (event) => emitContentTtsEvent(tabId, requestId, {
            ...event,
            mode: options.mode || 'word',
            word: options.word || ''
        }),
        onStopped: stopContentTts
    });

    return {
        success: true,
        engine: 'chrome.tts',
        candidateCount: candidateVoices.length
    };
}

// ============================================================================
// INITIALIZATION
// ============================================================================

chrome.runtime.onInstalled.addListener((details) => {
    console.log(LOG_PREFIX, `✅ Extension installed (${details.reason})`);

    // Set default settings
    chrome.storage.local.set({
        overlayEnabled: true,
        autoDetect: true,
        cefrLevel: 'A1',
        ttsRate: 1.0,
        ttsVoiceName: '',
        ttsUseGoogleCloudFallback: false,
        googleCloudTtsApiKey: '',
        googleCloudTtsVoiceName: 'de-DE-Neural2-B',
        showPhonetics: true,
        darkMode: 'auto',
        apiMode: 'cdp', // 'cdp', 'oauth', or 'auto'
    });

    // Create context menu
    createContextMenus();

    // Enable side panel
    try {
        chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false });
    } catch (e) {
        console.warn(LOG_PREFIX, 'Side panel API not available:', e.message);
    }
});

// ============================================================================
// CONTEXT MENUS
// ============================================================================

function createContextMenus() {
    chrome.contextMenus.removeAll(() => {
        chrome.contextMenus.create({
            id: 'dm-translate',
            title: '🇩🇪 DeutschMeister: Dịch & Phân tích',
            contexts: ['selection']
        });

        chrome.contextMenus.create({
            id: 'dm-speak',
            title: '🔊 Đọc tiếng Đức',
            contexts: ['selection']
        });

        chrome.contextMenus.create({
            id: 'dm-practice',
            title: '🎯 Luyện phát âm từ này',
            contexts: ['selection']
        });

        chrome.contextMenus.create({
            id: 'dm-flashcard',
            title: '📝 Thêm vào Flashcard',
            contexts: ['selection']
        });

        chrome.contextMenus.create({
            id: 'dm-copilot',
            title: '💬 Luyện hội thoại về đoạn này',
            contexts: ['selection']
        });
    });
}

chrome.contextMenus.onClicked.addListener((info, tab) => {
    const selectedText = info.selectionText || '';
    if (!selectedText) return;

    switch (info.menuItemId) {
        case 'dm-translate':
            // Open side panel with translation
            openSidePanelWith(tab.id, {
                action: 'translate',
                text: selectedText
            });
            break;

        case 'dm-speak':
            speakContentTts(tab.id, `dm-content-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, selectedText, {
                mode: 'word',
                word: selectedText,
                highlight: true,
                rate: 0.8
            }).catch((e) => {
                console.warn(LOG_PREFIX, 'Context menu TTS failed:', e.message);
            });
            break;

        case 'dm-practice':
            // Open side panel in practice mode
            openSidePanelWith(tab.id, {
                action: 'practice',
                text: selectedText
            });
            break;

        case 'dm-flashcard':
            // Save word to flashcard deck
            saveToFlashcard(selectedText, tab.url);
            break;

        case 'dm-copilot':
            // Open Copilot overlay with selected text as context
            safeTabSendMessage(tab.id, {
                type: 'OPEN_COPILOT',
                data: { contextText: selectedText.substring(0, 5000) }
            });
            break;
    }
});

// ============================================================================
// SIDE PANEL MANAGEMENT
// ============================================================================

function openSidePanelWith(tabId, data) {
    try {
        // Open side panel synchronously to preserve user gesture
        chrome.sidePanel.open({ tabId });

        // Store data asynchronously for the side panel to pick up
        chrome.storage.session.set({
            sidePanelAction: data,
            sidePanelTimestamp: Date.now()
        }).catch((err) => {
            console.error(LOG_PREFIX, 'Failed to save side panel state:', err);
        });
    } catch (e) {
        console.error(LOG_PREFIX, 'Failed to open side panel:', e);
    }
}

// ============================================================================
// MESSAGE ROUTING
// ============================================================================

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    const tabId = sender.tab?.id;

    switch (message.type) {
        case 'PAGE_STATUS': {
            if (tabId) {
                pageStates.set(tabId, message.data);
            }
            sendResponse({ received: true });
            break;
        }

        case 'DICT_LOOKUP': {
            // Fast dictionary lookup for Reader Mode
            if (globalThis.DictionaryProvider && message.data?.word) {
                globalThis.DictionaryProvider.lookup(message.data.word, '').then(result => {
                    if (result.success) {
                        // Parse meaning from the response
                        const lines = result.response.split('\n');
                        const meaningLine = lines.find(l =>
                            l.includes('Nghĩa:') ||
                            l.includes('📗') ||
                            /^MEANING\s*:/i.test(l)
                        );
                        let meaning = meaningLine
                            ? meaningLine.replace(/^.*?(Nghĩa:|📗|MEANING\s*:)\s*/i, '').trim()
                            : lines[0]?.trim() || '';
                        // Also try extracting from raw result
                        if (!meaning && result.raw?.meaning) meaning = result.raw.meaning;
                        sendResponse({ meaning, source: result.source });
                    } else {
                        sendResponse({ meaning: '' });
                    }
                }).catch(() => sendResponse({ meaning: '' }));
                return true; // Async
            }
            sendResponse({ meaning: '' });
            break;
        }

        case 'DM_READER_TTS_SPEAK': {
            if (!tabId) {
                sendResponse({ success: false, error: 'No sender tab for Reader TTS' });
                break;
            }

            speakReaderTts(tabId, message.data?.requestId, message.data?.text || '', message.data || {})
                .then(sendResponse)
                .catch(err => sendResponse({ success: false, error: err.message }));
            return true;
        }

        case 'DM_READER_TTS_STOP': {
            console.log(LOG_PREFIX, 'DM_READER_TTS_STOP');
            stopReaderTts();
            sendResponse({ success: true });
            break;
        }

        case 'DM_READER_TTS_PAUSE': {
            try {
                console.log(LOG_PREFIX, 'DM_READER_TTS_PAUSE');
                chrome.tts?.pause?.();
                readerTtsState.paused = true;
                sendResponse({ success: true });
            } catch (e) {
                sendResponse({ success: false, error: e.message });
            }
            break;
        }

        case 'DM_READER_TTS_RESUME': {
            try {
                console.log(LOG_PREFIX, 'DM_READER_TTS_RESUME');
                chrome.tts?.resume?.();
                readerTtsState.paused = false;
                sendResponse({ success: true });
            } catch (e) {
                sendResponse({ success: false, error: e.message });
            }
            break;
        }

        case 'DM_CONTENT_TTS_SPEAK': {
            if (!tabId) {
                sendResponse({ success: false, error: 'No sender tab for content TTS' });
                break;
            }

            speakContentTts(tabId, message.data?.requestId, message.data?.text || '', message.data || {})
                .then(sendResponse)
                .catch(err => sendResponse({ success: false, error: err.message }));
            return true;
        }

        case 'DM_CONTENT_TTS_STOP': {
            stopContentTts();
            sendResponse({ success: true });
            break;
        }

        case 'DM_DEBUG_TTS_SPEAK': {
            speakDashboardTts(message.data?.requestId, message.data?.text || '', message.data || {})
                .then(sendResponse)
                .catch(err => sendResponse({ success: false, error: err.message }));
            return true;
        }

        case 'DM_DEBUG_TTS_STOP': {
            stopDashboardTts();
            sendResponse({ success: true });
            break;
        }

        case 'DM_GOOGLE_TTS_SYNTHESIZE': {
            synthesizeGoogleCloudTts(message.data?.text || '', message.data || {})
                .then(sendResponse)
                .catch(err => sendResponse({ success: false, error: err.message }));
            return true;
        }

        case 'WORD_SELECTED': {
            // Forward to side panel
            forwardToSidePanel(message);
            sendResponse({ received: true });
            break;
        }

        case 'TEXT_SELECTED': {
            // Forward to side panel
            forwardToSidePanel(message);
            sendResponse({ received: true });
            break;
        }

        case 'SPEAK_COMPLETE': {
            // Forward TTS completion to side panel
            forwardToSidePanel(message);
            sendResponse({ received: true });
            break;
        }

        // ====================================================================
        // COPILOT MESSAGE HANDLERS
        // ====================================================================

        case 'COPILOT_START_SESSION': {
            const { useCase, pageContext, scenario, cefrLevel: clientCefr } = message.data || {};
            if (globalThis.CopilotOrchestrator) {
                (async () => {
                    try {
                        const stored = await chrome.storage.local.get('cefrLevel');
                        const cefr = clientCefr || stored.cefrLevel || 'A1';
                        const sessionId = await globalThis.CopilotOrchestrator.startSession({
                            useCase,
                            pageContext,
                            scenario,
                            cefrLevel: cefr
                        });

                        // UC-AGENTIC: Auto-generate first question from page context
                        if (useCase === 'UC-AGENTIC') {
                            let learningContext = '';
                            if (globalThis.LearningMemory) {
                                try { learningContext = await globalThis.LearningMemory.getSystemContext(); } catch (e) { }
                            }
                            const firstTurn = await globalThis.CopilotOrchestrator.processUserTurn('BẮT ĐẦU', {
                                cefrLevel: cefr,
                                preset: 'adaptive',
                                learningContext
                            });
                            sendResponse({
                                success: true,
                                sessionId,
                                agenticFirstTurn: true,
                                text: firstTurn.text || '',
                                translation: firstTurn.translation || '',
                                suggestions: firstTurn.suggestions || [],
                                policy: firstTurn.policy
                            });
                            return;
                        }

                        // Normal use cases: static opening message
                        let openingMessage = '';
                        if (useCase === 'UC-01') openingMessage = '<de>Gut! Ich stelle dir jetzt Fragen zum Text.</de> <vi>Tốt! Mình sẽ hỏi bạn về nội dung bài viết.</vi>';
                        else if (useCase === 'UC-02') openingMessage = '<vi>Chọn từ bạn muốn luyện từ danh sách bên trên.</vi>';
                        else if (useCase === 'UC-05') openingMessage = '<de>Was denkst du über dieses Thema?</de> <vi>Bạn nghĩ gì về chủ đề này?</vi>';
                        else if (useCase === 'UC-07') openingMessage = '<vi>Nghe câu tiếng Đức và gõ lại những gì bạn nghe được.</vi>';
                        else if (useCase === 'UC-08') openingMessage = '<vi>Dịch câu sau sang tiếng Việt:</vi>';
                        else if (useCase === 'UC-11') openingMessage = '<vi>Hãy dùng các từ flashcard trong câu tiếng Đức.</vi>';
                        else if (useCase === 'scenario' && scenario) {
                            openingMessage = scenario.sample_turns?.[0]?.content || 'Guten Tag! Wie kann ich Ihnen helfen?';
                        }
                        else openingMessage = '<de>Lass uns anfangen!</de> <vi>Bắt đầu nào!</vi>';
                        sendResponse({ success: true, sessionId, openingMessage });
                    } catch (e) {
                        sendResponse({ success: false, error: e.message });
                    }
                })();
            } else {
                sendResponse({ success: false, error: 'CopilotOrchestrator not loaded' });
            }
            return true;
        }

        case 'COPILOT_USER_TURN': {
            const { message: userMsg, cefrLevel: clientCefr } = message.data || {};
            if (globalThis.CopilotOrchestrator && userMsg) {
                (async () => {
                    let learningContext = '';
                    if (globalThis.LearningMemory) {
                        try { learningContext = await globalThis.LearningMemory.getSystemContext(); } catch (e) { }
                    }
                    const stored = await chrome.storage.local.get('cefrLevel');
                    const cefr = clientCefr || stored.cefrLevel || 'A1';
                    try {
                        const result = await globalThis.CopilotOrchestrator.processUserTurn(userMsg, {
                            cefrLevel: cefr,
                            preset: 'adaptive',
                            learningContext
                        });
                        sendResponse(result);
                    } catch (e) {
                        sendResponse({ success: false, error: e.message });
                    }
                })();
            } else {
                sendResponse({ success: false, error: 'No message or orchestrator' });
            }
            return true;
        }

        case 'COPILOT_END_SESSION': {
            if (globalThis.CopilotOrchestrator) {
                globalThis.CopilotOrchestrator.endSession()
                    .then(() => sendResponse({ success: true }))
                    .catch(e => sendResponse({ success: false, error: e.message }));
            } else {
                sendResponse({ success: true });
            }
            return true;
        }

        case 'DM_EDGE_TTS_SYNTHESIZE': {
            const { text: ttsText, voice, rate, lang } = message.data || {};
            if (!ttsText) { sendResponse({ success: false, error: 'No text' }); break; }

            (async () => {
                // 1. Try Native Messaging Host first (best fallback: uses python edge-tts library dynamically, zero API key cost, zero 403 errors)
                const nativeResult = await synthesizeNativeTts(ttsText, voice, rate, lang);
                if (nativeResult.success && nativeResult.audioData) {
                    sendResponse({ success: true, audioData: nativeResult.audioData, engine: 'native-host' });
                    return;
                }

                // 2. If Native Host fails (e.g. not installed or python missing), try direct WebSocket connection
                console.log(LOG_PREFIX, 'Native TTS failed or not installed. Trying direct WebSocket Client...');
                try {
                    const buffer = await EdgeTTSAPI.synthesize(ttsText, voice || 'alloy', rate || '+0%', lang || 'de');
                    const base64Audio = btoa(
                        new Uint8Array(buffer).reduce((data, byte) => data + String.fromCharCode(byte), '')
                    );
                    sendResponse({ success: true, audioData: base64Audio, engine: 'websocket' });
                } catch (e) {
                    const errMsg = e?.message || e || 'Unknown Edge TTS error';
                    console.error('[DM-Background]', 'Edge TTS WebSocket synthesis failed:', errMsg, 'Checking OpenAI fallback...');
                    
                    // 3. Fallback to OpenAI if API key is configured
                    const stored = await chrome.storage.local.get(['openAiApiKey']);
                    if (stored.openAiApiKey) {
                        console.log('[DM-Background]', 'OpenAI API key found, falling back to OpenAI TTS...');
                        const fallbackResult = await synthesizeOpenAiTts(ttsText, { voice, rate, lang });
                        if (fallbackResult.success) {
                            sendResponse({ success: true, audioData: fallbackResult.audioContent, isFallback: true, engine: 'openai' });
                            return;
                        }
                    }
                    sendResponse({ success: false, error: String(errMsg) });
                }
            })();
            return true;
        }

        case 'DM_OPENAI_TTS_SYNTHESIZE': {
            const { text: ttsText, voice, rate, lang } = message.data || {};
            if (!ttsText) { sendResponse({ success: false, error: 'No text' }); break; }

            (async () => {
                const result = await synthesizeOpenAiTts(ttsText, { voice, rate, lang });
                if (result.success) {
                    sendResponse({ success: true, audioData: result.audioContent });
                } else {
                    sendResponse({ success: false, error: result.error });
                }
            })();
            return true;
        }

        case 'DM_COPILOT_TTS_SEGMENT': {
            // TTS a single segment (called by tts-router.js from content script)
            const { text: ttsText, lang, rate } = message.data || {};
            if (!ttsText) { sendResponse({ success: false, error: 'No text' }); break; }

            (async () => {
                try {
                    const voices = await getTtsVoices();
                    const targetPrefix = (lang || 'de').substring(0, 2).toLowerCase();
                    const langVoices = voices.filter(v => String(v.lang || '').toLowerCase().startsWith(targetPrefix));
                    const voice = langVoices[0];

                    let responded = false;
                    const respond = (payload) => {
                        if (responded) return;
                        responded = true;
                        try { sendResponse(payload); } catch (e) { /* channel closed */ }
                    };

                    chrome.tts.speak(ttsText, {
                        lang: lang || 'de-DE',
                        voiceName: voice?.voiceName || undefined,
                        rate: rate || 0.85,
                        pitch: 1.0,
                        volume: 1.0,
                        enqueue: false,
                        onEvent: (event) => {
                            if (event.type === 'end') {
                                // Safety delay to ensure the local audio driver has finished physical playback
                                setTimeout(() => {
                                    respond({ success: true, event: event.type });
                                }, 1000);
                            } else if (event.type === 'interrupted' || event.type === 'cancelled') {
                                respond({ success: true, event: event.type });
                            } else if (event.type === 'error') {
                                respond({ success: false, error: event.errorMessage || 'TTS error' });
                            }
                        }
                    }, () => {
                        if (chrome.runtime.lastError) {
                            respond({ success: false, error: chrome.runtime.lastError.message });
                        }
                    });
                } catch (e) {
                    sendResponse({ success: false, error: e.message });
                }
            })();
            return true;
        }

        case 'DM_COPILOT_TTS_STOP': {
            try { chrome.tts?.stop?.(); } catch (e) { }
            sendResponse({ success: true });
            break;
        }

        // Settings messages
        case 'GET_SETTINGS': {
            chrome.storage.local.get(null, (settings) => {
                sendResponse(settings);
            });
            return true; // Async
        }

        case 'UPDATE_SETTINGS': {
            chrome.storage.local.set(message.data, () => {
                sendResponse({ success: true });
                // Broadcast to all tabs
                broadcastToContentScripts({ type: 'SETTINGS_UPDATED', data: message.data });
            });
            return true;
        }

        // Tab status
        case 'GET_TAB_STATUS': {
            chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
                const tab = tabs[0];
                if (tab) {
                    const state = pageStates.get(tab.id) || {};
                    sendResponse({
                        tabId: tab.id,
                        url: tab.url,
                        ...state
                    });
                } else {
                    sendResponse({ error: 'No active tab' });
                }
            });
            return true;
        }

        // Side panel actions
        case 'OPEN_SIDE_PANEL': {
            chrome.tabs.query({ active: true, currentWindow: true }, async (tabs) => {
                if (tabs[0]) {
                    await openSidePanelWith(tabs[0].id, message.data || {});
                    sendResponse({ success: true });
                }
            });
            return true;
        }

        // Toggle overlay
        case 'TOGGLE_OVERLAY': {
            chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
                if (tabs[0]) {
                    chrome.tabs.sendMessage(tabs[0].id, { type: 'TOGGLE_OVERLAY' }, (response) => {
                        sendResponse(response || { error: 'No response from content script' });
                    });
                }
            });
            return true;
        }

        // Gemini API proxy (will be expanded in Phase 2)
        case 'GEMINI_CHAT': {
            handleGeminiChat(message.data)
                .then(result => sendResponse(result))
                .catch(err => sendResponse({ error: err.message }));
            return true;
        }

        case 'DM_GET_WORD_IMAGE': {
            handleGetWordImage(message.data?.word)
                .then(result => sendResponse(result))
                .catch(err => sendResponse({ success: false, error: err.message }));
            return true; // Async
        }

        case 'SAVE_FLASHCARD': {
            (async () => {
                try {
                    // Save to UserDB if available
                    if (globalThis.UserDB) {
                        await globalThis.UserDB.open();
                        await globalThis.UserDB.addFlashcard(message.data);
                        await globalThis.UserDB.addWord(message.data);
                    }
                    // Also save to chrome.storage (legacy)
                    saveToFlashcard(message.data.word, message.data.context);
                    sendResponse({ success: true });
                } catch (e) {
                    saveToFlashcard(message.data.word, message.data.context);
                    sendResponse({ success: true });
                }
            })();
            return true;
        }

        // ============= AUTH & USER DB =============
        case 'DM_LOGIN': {
            (async () => {
                if (!globalThis.AuthManager) return sendResponse({ success: false, error: 'AuthManager not loaded' });
                const method = message.data?.method || 'google';
                let result;
                if (method === 'google') {
                    result = await globalThis.AuthManager.loginWithGoogle();
                } else {
                    result = await globalThis.AuthManager.loginLocal(message.data?.email, message.data?.name);
                }
                sendResponse(result);
            })();
            return true;
        }

        case 'DM_LOGOUT': {
            (async () => {
                if (globalThis.AuthManager) await globalThis.AuthManager.logout();
                sendResponse({ success: true });
            })();
            return true;
        }

        case 'DM_GET_USER': {
            (async () => {
                if (globalThis.AuthManager) {
                    await globalThis.AuthManager.init();
                    sendResponse({ user: globalThis.AuthManager.getUser() });
                } else {
                    sendResponse({ user: null });
                }
            })();
            return true;
        }

        case 'DM_GET_STATS': {
            (async () => {
                if (globalThis.UserDB) {
                    await globalThis.UserDB.open();
                    const stats = await globalThis.UserDB.getStats();
                    sendResponse({ success: true, stats });
                } else {
                    sendResponse({ success: false, error: 'UserDB not loaded' });
                }
            })();
            return true;
        }

        case 'DM_ADD_WORD': {
            (async () => {
                if (globalThis.UserDB) {
                    await globalThis.UserDB.open();
                    await globalThis.UserDB.addWord(message.data);
                    sendResponse({ success: true });
                } else {
                    sendResponse({ success: false });
                }
            })();
            return true;
        }

        case 'DM_GET_WORDS': {
            (async () => {
                if (globalThis.UserDB) {
                    await globalThis.UserDB.open();
                    const words = message.data?.level
                        ? await globalThis.UserDB.getWordsByLevel(message.data.level)
                        : await globalThis.UserDB.getAllWords();
                    sendResponse({ success: true, words });
                } else {
                    sendResponse({ success: false, words: [] });
                }
            })();
            return true;
        }

        case 'DM_LOG_SESSION': {
            (async () => {
                if (globalThis.UserDB) {
                    await globalThis.UserDB.open();
                    await globalThis.UserDB.logSession(message.data?.type || 'general', message.data);
                    sendResponse({ success: true });
                } else {
                    sendResponse({ success: false });
                }
            })();
            return true;
        }

        case 'DM_GRAMMAR_PROGRESS': {
            (async () => {
                if (globalThis.UserDB) {
                    await globalThis.UserDB.open();
                    if (message.data?.action === 'update') {
                        await globalThis.UserDB.updateGrammarProgress(message.data.topic, message.data.score, message.data.total);
                    }
                    const progress = await globalThis.UserDB.getGrammarProgress();
                    sendResponse({ success: true, progress });
                } else {
                    sendResponse({ success: false });
                }
            })();
            return true;
        }

        case 'DM_GET_FLASHCARDS': {
            (async () => {
                if (globalThis.UserDB) {
                    await globalThis.UserDB.open();
                    const due = message.data?.due ? await globalThis.UserDB.getDueFlashcards() : [];
                    const count = await globalThis.UserDB.getFlashcardCount();
                    sendResponse({ success: true, due, count });
                } else {
                    sendResponse({ success: false });
                }
            })();
            return true;
        }

        case 'DM_REVIEW_FLASHCARD': {
            (async () => {
                if (globalThis.UserDB) {
                    await globalThis.UserDB.open();
                    await globalThis.UserDB.reviewFlashcard(message.data.id, message.data.quality);
                    sendResponse({ success: true });
                } else {
                    sendResponse({ success: false });
                }
            })();
            return true;
        }

        // Phonetic conversion (PhoneticMapper runs in content scripts)
        case 'GET_PHONETIC': {
            chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
                if (tabs[0]) {
                    chrome.tabs.sendMessage(tabs[0].id, {
                        type: 'GET_PHONETIC',
                        text: message.text
                    }, (response) => {
                        if (chrome.runtime.lastError) {
                            sendResponse({ phonetic: null });
                            return;
                        }
                        sendResponse(response || { phonetic: null });
                    });
                } else {
                    sendResponse({ phonetic: null });
                }
            });
            return true;
        }

        // === Phase 2: AI Tutor ===
        case 'AI_TUTOR_CHAT': {
            (async () => {
                try {
                    if (!globalThis.TutorOrchestrator) {
                        sendResponse({ success: false, error: 'TutorOrchestrator not loaded' });
                        return;
                    }
                    const settings = await chrome.storage.local.get(['cefrLevel']);
                    const result = await globalThis.TutorOrchestrator.processMessage(
                        message.data.prompt,
                        { cefrLevel: settings.cefrLevel || 'A1' }
                    );
                    sendResponse(result);
                } catch (e) {
                    sendResponse({ success: false, error: e.message });
                }
            })();
            return true;
        }

        // === Phase 5: Provider Management ===
        case 'DM_SET_PROVIDER': {
            if (globalThis.DMProviderManager) {
                try {
                    globalThis.DMProviderManager.setActive(message.data.name);
                    sendResponse({ success: true });
                } catch (e) {
                    sendResponse({ error: e.message });
                }
            } else {
                sendResponse({ error: 'ProviderManager not loaded' });
            }
            break;
        }

        case 'DM_PROVIDER_CONFIG': {
            (async () => {
                try {
                    await globalThis.DMProviderManager.updateProviderConfig(message.data.name, message.data.config);
                    sendResponse({ success: true });
                } catch (e) {
                    sendResponse({ error: e.message });
                }
            })();
            return true;
        }

        case 'DM_LIST_PROVIDERS': {
            (async () => {
                try {
                    const providers = await globalThis.DMProviderManager.listProviders();
                    sendResponse({ providers });
                } catch (e) {
                    sendResponse({ error: e.message });
                }
            })();
            return true;
        }

        // === Phase 1: Learning Memory ===
        case 'DM_MEMORY_STATS': {
            (async () => {
                try {
                    const stats = await globalThis.LearningMemory.getStats();
                    sendResponse({ stats });
                } catch (e) {
                    sendResponse({ error: e.message });
                }
            })();
            return true;
        }

        // === Phase 3: Vector Search ===
        case 'DM_VECTOR_SEARCH': {
            (async () => {
                try {
                    const results = await globalThis.DMVectorStore.search(message.data.query, message.data.topK || 5);
                    sendResponse({ results });
                } catch (e) {
                    sendResponse({ error: e.message });
                }
            })();
            return true;
        }

        default:
            sendResponse({ error: `Unknown message type: ${message.type}` });
    }

    return true;
});

// ============================================================================
// BROADCAST & FORWARDING
// ============================================================================

function forwardToSidePanel(message) {
    // Side panel is part of the extension, so we can use runtime messaging
    // The side panel listens for these messages
    try {
        safeRuntimeSendMessage(message);
    } catch (e) {
        // Side panel might not be open
    }
}

function broadcastToContentScripts(message) {
    chrome.tabs.query({}, (tabs) => {
        for (const tab of tabs) {
            safeTabSendMessage(tab.id, message);
        }
    });
}

// ============================================================================
// FLASHCARD STORAGE
// ============================================================================

async function saveToFlashcard(word, context = '') {
    try {
        const data = await chrome.storage.local.get('flashcards');
        const flashcards = data.flashcards || [];

        // Check if word already exists
        if (flashcards.some(f => f.word.toLowerCase() === word.toLowerCase())) {
            console.log(LOG_PREFIX, `Flashcard already exists: ${word}`);
            return;
        }

        flashcards.push({
            id: `fc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            word: word,
            context: context,
            addedAt: Date.now(),
            nextReview: Date.now(), // Review immediately
            interval: 1, // 1 day
            easeFactor: 2.5, // SM-2 default
            repetitions: 0,
            translation: '', // To be filled by Gemini
            phonetic: '', // To be filled
            exampleSentences: []
        });

        await chrome.storage.local.set({ flashcards });
        console.log(LOG_PREFIX, `📝 Flashcard saved: ${word}`);
    } catch (e) {
        console.error(LOG_PREFIX, 'Failed to save flashcard:', e);
    }
}

// ============================================================================
// AI CHAT — DictionaryProvider first for hover, Codex/Gemini for advanced
// ============================================================================

// Auto-init on startup
(async () => {
    try {
        if (globalThis.CodexPool) {
            await globalThis.CodexPool.init();
            console.log(LOG_PREFIX, `✅ Codex pool: ${globalThis.CodexPool.accounts.length} accounts`);
        }
    } catch (e) {
        console.warn(LOG_PREFIX, 'Codex pool init failed:', e.message);
    }
    // Init Auth + UserDB
    try {
        if (globalThis.UserDB) await globalThis.UserDB.open();
        if (globalThis.AuthManager) await globalThis.AuthManager.init();
    } catch (e) {
        console.warn(LOG_PREFIX, 'Auth/DB init:', e.message);
    }
    // Prune stale dictionary cache entries once per session
    try {
        if (globalThis.DictionaryProvider) {
            globalThis.DictionaryProvider.initLocalDict(); // Pre-load offline dict
            setTimeout(() => globalThis.DictionaryProvider.pruneStorage(), 5000);
        }
    } catch (e) { /* ignore */ }
})();

async function handleGeminiChat(data) {
    const purpose = data.purpose || 'chat';

    // ── Fast path: Dictionary API (no AI needed for hover lookups) ──────────
    if (purpose === 'hover-word' && globalThis.DictionaryProvider && data.word) {
        try {
            const result = await globalThis.DictionaryProvider.lookup(data.word, data.context || '');
            if (result.success && result.response) {
                console.log(LOG_PREFIX, `📖 DictProvider hit: "${data.word}" (${result.source})`);
                return result;
            }
        } catch (e) {
            console.warn(LOG_PREFIX, `DictionaryProvider failed for "${data.word}":`, e.message);
        }
        // Fall through to Codex if dict failed
    }

    // ── Codex pool: hover-word fallback + hover-sentence ───────────────────
    if ((purpose === 'hover-word' || purpose === 'hover-sentence') && globalThis.CodexPool) {
        try {
            await globalThis.CodexPool.init();
            const result = await globalThis.CodexPool.chat(data.prompt, {
                model: 'gpt-4o-mini',
                temperature: 0.2,
                maxTokens: 300,
                systemPrompt: 'You are a German-Vietnamese dictionary/translator. Always respond concisely.'
            });
            if (result.success) return result;
        } catch (e) {
            console.warn(LOG_PREFIX, 'Codex hover failed, falling back to Gemini:', e.message);
        }
    }

    // ── Gemini fallback for everything else ────────────────────────────────
    if (!globalThis.GeminiManager) {
        if (globalThis.CodexPool) {
            await globalThis.CodexPool.init();
            return globalThis.CodexPool.chat(data.prompt, { model: 'gpt-4o-mini' });
        }
        return { success: false, error: 'No AI provider available' };
    }

    await globalThis.GeminiManager.init();

    switch (purpose) {
        case 'translate':
            return globalThis.GeminiManager.translate(data.text || data.prompt);
        case 'grammar':
            return globalThis.GeminiManager.analyzeGrammar(data.text || data.prompt);
        case 'vocab':
        case 'word':
            return globalThis.GeminiManager.explainWord(data.word || data.text || data.prompt, data.context);
        case 'sentences':
            return globalThis.GeminiManager.generateSentences(data.word || data.prompt, data.count || 3);
        case 'pronunciation':
            return globalThis.GeminiManager.correctPronunciation(data.target, data.spoken);
        case 'flashcard':
            return globalThis.GeminiManager.generateFlashcardData(data.word || data.prompt);
        case 'generate-exercise':
            return globalThis.GeminiManager.chat(data.prompt);
        default:
            return globalThis.GeminiManager.chat(data.prompt);
    }
}

async function handleGetWordImage(word) {
    if (!word) return { success: false, error: 'No word provided' };

    // 1. Try to read from cache (IndexedDB)
    if (globalThis.UserDB) {
        try {
            await globalThis.UserDB.open();
            const cachedUrl = await globalThis.UserDB.getWordImage(word);
            if (cachedUrl) {
                console.log(LOG_PREFIX, `📷 Image cache hit for: "${word}"`);
                return { success: true, imageUrl: cachedUrl, source: 'cache' };
            }
        } catch (e) {
            console.warn(LOG_PREFIX, 'Failed to read image cache:', e.message);
        }
    }

    // 2. Fetch from Google Search API
    try {
        const stored = await chrome.storage.local.get(['googleSearchApiKey', 'googleSearchCx']);
        const apiKey = stored.googleSearchApiKey || '';
        const cx = stored.googleSearchCx || '';

        if (!apiKey || !cx) {
            return { success: false, error: 'Google Search API Key or CX not configured in settings.' };
        }

        console.log(LOG_PREFIX, `📷 Fetching image from Google Search API for: "${word}"`);
        const query = `${word} German vocabulary clipart`;
        const url = `https://www.googleapis.com/customsearch/v1?q=${encodeURIComponent(query)}&key=${apiKey}&cx=${cx}&searchType=image&num=1`;

        const response = await fetch(url);
        if (!response.ok) {
            const errData = await response.json().catch(() => ({}));
            throw new Error(errData.error?.message || `HTTP error! status: ${response.status}`);
        }

        const data = await response.json();
        const imageUrl = data.items?.[0]?.link || null;

        if (imageUrl) {
            // Save to cache
            if (globalThis.UserDB) {
                try {
                    await globalThis.UserDB.saveWordImage(word, imageUrl);
                } catch (e) {
                    console.warn(LOG_PREFIX, 'Failed to save image to cache:', e.message);
                }
            }
            return { success: true, imageUrl, source: 'google-api' };
        } else {
            return { success: false, error: 'No images found for this word' };
        }
    } catch (e) {
        console.error(LOG_PREFIX, 'Google Image Search failed:', e.message);
        return { success: false, error: e.message };
    }
}

// Expose handleGeminiChat to globalThis so CopilotOrchestrator can call it directly
globalThis.handleGeminiChat = handleGeminiChat;

// ============================================================================
// TAB LIFECYCLE
// ============================================================================

chrome.tabs.onRemoved.addListener((tabId) => {
    pageStates.delete(tabId);
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
    if (changeInfo.status === 'loading') {
        pageStates.delete(tabId);
    }
});

// ============================================================================
// KEYBOARD SHORTCUT
// ============================================================================

chrome.commands?.onCommand?.addListener((command) => {
    if (command === 'toggle-overlay') {
        chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
            if (tabs[0]) {
                safeTabSendMessage(tabs[0].id, { type: 'TOGGLE_OVERLAY' });
            }
        });
    }
});

console.log(LOG_PREFIX, '✅ Service Worker started');
