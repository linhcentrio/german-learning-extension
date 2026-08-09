/**
 * DeutschMeister — Gemini CDP API
 * =================================
 * Calls Gemini AI by extracting session from a logged-in gemini.google.com tab.
 * NO API KEY NEEDED — uses cookies + AT token + SAPISID hash.
 * 
 * Ported from story_video_extension/api/gemini-cdp-api.js
 */

const CDP_LOG = '[DeutschMeister-CDP]';

// ============================================================================
// CONFIG
// ============================================================================

const CDP_CONFIG = {
    GEMINI_URL: 'https://gemini.google.com',
    CHAT_ENDPOINT: '/_/BardChatUi/data/assistant.lamda.BardFrontendService/StreamGenerate',
    COOKIE_DOMAIN: '.google.com',
    MAX_RETRIES: 3,
    TIMEOUT_MS: 60000,
    SESSION_STORAGE_KEY: 'gemini_cdp_session',
    PERSISTENT_SESSION_KEY: 'gemini_cdp_persistent'
};

// ============================================================================
// STATE
// ============================================================================

let cdpSession = null;        // { cookies, atToken, sessionId, blValue, accountPrefix }
let cdpPersistent = {         // Conversation context for continuity
    conversationId: null,
    responseId: null,
    createdAt: null,
    expiresAt: null
};
let cdpRequestIdCounter = 100000;

// ============================================================================
// SESSION PERSISTENCE
// ============================================================================

async function loadCdpPersistentSession() {
    try {
        const data = await chrome.storage.local.get(CDP_CONFIG.PERSISTENT_SESSION_KEY);
        if (data[CDP_CONFIG.PERSISTENT_SESSION_KEY]) {
            cdpPersistent = data[CDP_CONFIG.PERSISTENT_SESSION_KEY];
            console.log(CDP_LOG, '📂 Loaded persistent session');
        }
    } catch (e) {
        console.warn(CDP_LOG, 'Failed to load session:', e);
    }
}

async function saveCdpPersistentSession() {
    try {
        await chrome.storage.local.set({ [CDP_CONFIG.PERSISTENT_SESSION_KEY]: cdpPersistent });
    } catch (e) {
        console.warn(CDP_LOG, 'Failed to save session:', e);
    }
}

// ============================================================================
// SAPISIDHASH CALCULATION
// ============================================================================

async function calculateSAPISIDHASH(sapisid) {
    const now = Math.floor(Date.now() / 1000);
    const input = `${now} ${sapisid} ${CDP_CONFIG.GEMINI_URL}`;
    const encoder = new TextEncoder();
    const data = encoder.encode(input);
    const hashBuffer = await crypto.subtle.digest('SHA-1', data);
    const hashArray = Array.from(new Uint8Array(hashBuffer));
    const hashHex = hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
    return `${now}_${hashHex}`;
}

// ============================================================================
// SESSION EXTRACTION
// ============================================================================

async function extractTokensViaFetch() {
    console.log(CDP_LOG, '🌐 Fetching Gemini homepage directly for session tokens...');
    try {
        const response = await fetch('https://gemini.google.com/', {
            headers: {
                'Upgrade-Insecure-Requests': '1',
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
            }
        });
        if (!response.ok) {
            throw new Error(`Failed to fetch Gemini page: HTTP ${response.status}`);
        }
        const html = await response.text();
        
        let atToken = '';
        const atMatch = html.match(/"SNlM0e":"([^"]+)"/);
        if (atMatch) atToken = atMatch[1];

        let sessionId = '';
        const sidMatch = html.match(/"FdrFJe":"(-?\d+)"/);
        if (sidMatch) sessionId = sidMatch[1];

        let blValue = '';
        const blMatch = html.match(/"cfb2h":"([^"]+)"/);
        if (blMatch) blValue = blMatch[1];

        return { atToken, sessionId, blValue };
    } catch (e) {
        console.warn(CDP_LOG, 'Failed to extract tokens via background fetch:', e.message);
        return { atToken: '', sessionId: '', blValue: '' };
    }
}

async function extractCdpSession(retryCount = 0, forceRefresh = false) {
    const MAX_RETRIES = CDP_CONFIG.MAX_RETRIES;

    try {
        console.log(CDP_LOG, `🔍 Extracting Gemini session... (forceRefresh=${forceRefresh})`);

        // 1. Get cookies first
        const cookies = await chrome.cookies.getAll({ domain: CDP_CONFIG.COOKIE_DOMAIN });
        const cookieMap = {};
        for (const cookie of cookies) {
            if (['__Secure-1PSID', '__Secure-1PSIDTS', '__Secure-1PSIDCC',
                '__Secure-3PSID', '__Secure-3PSIDTS', '__Secure-3PSIDCC',
                'SAPISID', 'APISID', 'HSID', 'SSID', 'SID', 'NID', 'AEC',
                '__Secure-1PAPISID', 'SIDCC'].includes(cookie.name)) {
                cookieMap[cookie.name] = cookie.value;
            }
        }

        if (!cookieMap['__Secure-1PSID'] || !cookieMap['SAPISID']) {
            throw new Error('Missing required cookies. Make sure you are logged into Gemini.');
        }

        // 2. Detect multi-account prefix from active Gemini tab (if any)
        let accountPrefix = '';
        const tabs = await chrome.tabs.query({ url: 'https://gemini.google.com/*' });
        let geminiTab = tabs.find(t => t.url && !t.url.includes('error'));
        if (geminiTab) {
            const accountMatch = geminiTab.url.match(/\/u\/(\d+)/);
            if (accountMatch) {
                accountPrefix = `/u/${accountMatch[1]}`;
            }
        }

        // 3. Extract tokens from tab (preferred) or via background fetch (fallback)
        let atToken = '', sessionId = '', blValue = '';
        let extracted = false;

        if (geminiTab) {
            try {
                if (forceRefresh) {
                    console.log(CDP_LOG, '🔄 Force refreshing Gemini tab to clear stale tokens...');
                    await chrome.tabs.reload(geminiTab.id);
                    await new Promise(r => setTimeout(r, 4000)); // Wait for reload to complete
                }
                console.log(CDP_LOG, '💉 Attempting to extract via Script Injection...');
                const results = await chrome.scripting.executeScript({
                    target: { tabId: geminiTab.id },
                    func: () => {
                        const html = document.documentElement.innerHTML;
                        let atToken = '';
                        const atMatch = html.match(/"SNlM0e":"([^"]+)"/);
                        if (atMatch) atToken = atMatch[1];

                        let sessionId = '';
                        const sidMatch = html.match(/"FdrFJe":"(-?\d+)"/);
                        if (sidMatch) sessionId = sidMatch[1];

                        let blValue = '';
                        const blMatch = html.match(/"cfb2h":"([^"]+)"/);
                        if (blMatch) blValue = blMatch[1];

                        return { atToken, sessionId, blValue };
                    }
                });

                if (results?.[0]?.result) {
                    atToken = results[0].result.atToken || '';
                    sessionId = results[0].result.sessionId || '';
                    blValue = results[0].result.blValue || '';
                    if (atToken) {
                        extracted = true;
                        console.log(CDP_LOG, '✅ Extracted tokens via Script Injection.');
                    }
                }
            } catch (err) {
                console.warn(CDP_LOG, 'Script Injection failed, falling back to fetch:', err.message);
            }
        }

        if (!extracted) {
            // Fallback: Fetch directly from background
            try {
                const tokens = await extractTokensViaFetch();
                atToken = tokens.atToken || '';
                sessionId = tokens.sessionId || '';
                blValue = tokens.blValue || '';
                if (atToken) {
                    extracted = true;
                    console.log(CDP_LOG, '✅ Extracted tokens via direct Background Fetch.');
                }
            } catch (fetchErr) {
                console.error(CDP_LOG, 'Background Fetch extraction failed:', fetchErr.message);
            }
        }

        if (!extracted || !atToken) {
            if (retryCount < MAX_RETRIES) {
                console.log(CDP_LOG, `⚠️ Extraction failed, retrying... (attempt ${retryCount + 1})`);
                if (geminiTab) {
                    await chrome.tabs.reload(geminiTab.id);
                }
                await new Promise(r => setTimeout(r, 4000));
                return extractCdpSession(retryCount + 1);
            }
            throw new Error('Failed to extract Gemini session tokens (AT token not found). Please make sure you are logged into gemini.google.com.');
        }

        cdpSession = { cookies: cookieMap, atToken, sessionId, blValue, accountPrefix };
        console.log(CDP_LOG, `🔐 Session extracted (account: ${accountPrefix || 'default'})`);
        return true;

    } catch (error) {
        console.error(CDP_LOG, '❌ Session extraction failed:', error);
        throw error;
    }
}

// ============================================================================
// REQUEST BUILDING
// ============================================================================

function generateUUID() {
    const hex = () => Math.random().toString(16).substring(2, 10).toUpperCase();
    return `${hex()}-${hex().slice(0, 4)}-${hex().slice(0, 4)}-${hex().slice(0, 4)}-${hex()}${hex().slice(0, 4)}`;
}

function buildCdpCookieHeader() {
    if (!cdpSession) return '';
    return Object.entries(cdpSession.cookies).map(([k, v]) => `${k}=${v}`).join('; ');
}

async function buildCdpHeaders() {
    if (!cdpSession) throw new Error('CDP session not initialized');

    const sapisid = cdpSession.cookies.SAPISID || '';
    const sapisidhash = sapisid ? await calculateSAPISIDHASH(sapisid) : '';

    const headers = {
        'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
        'X-Same-Domain': '1',
        'Origin': 'https://gemini.google.com',
        'Referer': 'https://gemini.google.com/',
        'Cookie': buildCdpCookieHeader(),
        'x-goog-ext-525001261-jspb': '[1,null,null,null,null,null,null,null,[4],null,null,3]',
        'x-goog-ext-525005358-jspb': `["${generateUUID()}",1]`,
        'x-goog-ext-73010989-jspb': '[0]',
        'x-goog-ext-73010990-jspb': '[0]'
    };

    if (sapisidhash) {
        headers['Authorization'] = `SAPISIDHASH ${sapisidhash}`;
    }
    return headers;
}

function buildCdpPayload(message) {
    if (!cdpSession) throw new Error('Session not initialized');

    const requestUuid = generateUUID();
    const context = cdpPersistent.conversationId && cdpPersistent.responseId
        ? [cdpPersistent.conversationId, cdpPersistent.responseId, '', null, null, null, null, null, null, '']
        : ['', '', '', null, null, null, null, null, null, ''];

    const innerPayload = JSON.stringify([
        [message, 0, null, null, null, null, 0],
        ['vi'],
        context,
        null, null, null,
        [1], 1, null, null, 1, 0,
        null, null, null, null, null, null, 0,
        null, null, null, null, null, null, null, null,
        1, null, null, [4],
        null, null, null, null, null, null, null, null, null, null,
        [1],
        null, null, null, null, null, null, null, null, null, null, null,
        0, null, [],
        null, null, null,
        requestUuid,
        null, [],
        null, null, null, null, null, null,
        2, null, null, null, 2
    ]);

    const outerPayload = JSON.stringify([null, innerPayload]);
    return `f.req=${encodeURIComponent(outerPayload)}&at=${encodeURIComponent(cdpSession.atToken)}&`;
}

// ============================================================================
// RESPONSE PARSING
// ============================================================================

function parseCdpStreamingResponse(text) {
    text = text.replace(")]}'", '').trim();
    const lines = text.split('\n');
    let fullText = '';

    for (let i = 0; i < lines.length; i++) {
        const line = lines[i].trim();
        if (/^\d+$/.test(line)) continue;

        if (line.startsWith('[[')) {
            try {
                const data = JSON.parse(line);
                if (data.length > 0 && data[0].length > 2) {
                    const innerJson = data[0][2];
                    if (typeof innerJson === 'string') {
                        const innerData = JSON.parse(innerJson);

                        // Save conversation IDs
                        if (innerData.length > 1 && innerData[1]) {
                            const ids = innerData[1];
                            if (ids.length >= 2) {
                                if (ids[0]?.startsWith('c_')) cdpPersistent.conversationId = ids[0];
                                if (ids[1]?.startsWith('r_')) cdpPersistent.responseId = ids[1];
                                saveCdpPersistentSession().catch(() => { });
                            }
                        }

                        // Get text content
                        if (innerData.length > 4 && innerData[4]) {
                            const chunks = innerData[4];
                            if (chunks.length > 0 && chunks[0].length > 1) {
                                const textArray = chunks[0][1];
                                if (Array.isArray(textArray) && textArray.length > 0) {
                                    fullText = textArray[0] || '';
                                }
                            }
                        }
                    }
                }
            } catch (e) { /* continue */ }
        }
    }
    return fullText;
}

// ============================================================================
// MAIN CHAT FUNCTION
// ============================================================================

async function chatWithGeminiCDP(message, retryCount = 0) {
    const MAX_RETRIES = CDP_CONFIG.MAX_RETRIES;
    const TIMEOUT_MS = CDP_CONFIG.TIMEOUT_MS;

    try {
        if (!cdpSession) await extractCdpSession(0, retryCount > 0);

        const url = `${CDP_CONFIG.GEMINI_URL}${cdpSession.accountPrefix || ''}${CDP_CONFIG.CHAT_ENDPOINT}`;
        const params = new URLSearchParams({
            bl: cdpSession.blValue,
            'f.sid': cdpSession.sessionId,
            hl: 'vi',
            _reqid: String(++cdpRequestIdCounter),
            rt: 'c'
        });

        const headers = await buildCdpHeaders();
        const payload = buildCdpPayload(message);

        console.log(CDP_LOG, `📤 Sending (attempt ${retryCount + 1}): ${message.slice(0, 60)}...`);

        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), TIMEOUT_MS);

        try {
            const response = await fetch(`${url}?${params}`, {
                method: 'POST',
                headers,
                body: payload,
                credentials: 'include',
                signal: controller.signal
            });
            clearTimeout(timeoutId);

            // Session expired
            if (response.status === 401 || response.status === 403) {
                cdpSession = null;
                cdpPersistent.conversationId = null;
                cdpPersistent.responseId = null;
                if (retryCount < MAX_RETRIES) {
                    await new Promise(r => setTimeout(r, 2000));
                    return chatWithGeminiCDP(message, retryCount + 1);
                }
            }

            // Bad request — stale tokens
            if (response.status === 400) {
                cdpSession = null;
                cdpPersistent.conversationId = null;
                cdpPersistent.responseId = null;
                if (retryCount < MAX_RETRIES) {
                    await new Promise(r => setTimeout(r, (retryCount + 1) * 2000));
                    return chatWithGeminiCDP(message, retryCount + 1);
                }
                throw new Error(`HTTP 400`);
            }

            if (!response.ok) throw new Error(`HTTP ${response.status}`);

            const responseText = await response.text();
            const fullResponse = parseCdpStreamingResponse(responseText);

            console.log(CDP_LOG, `✅ Response: ${fullResponse.slice(0, 80)}...`);
            return { success: true, response: fullResponse, source: 'cdp' };

        } catch (fetchError) {
            clearTimeout(timeoutId);
            throw fetchError;
        }

    } catch (error) {
        console.error(CDP_LOG, `❌ Error (attempt ${retryCount + 1}):`, error.message);

        const isRetryable = error.name === 'AbortError' ||
            error.message.includes('network') || error.message.includes('Failed to fetch');

        if (retryCount < MAX_RETRIES && isRetryable) {
            await new Promise(r => setTimeout(r, (retryCount + 1) * 3000));
            return chatWithGeminiCDP(message, retryCount + 1);
        }

        return { success: false, error: error.message, source: 'cdp' };
    }
}

// ============================================================================
// SESSION MANAGEMENT
// ============================================================================

async function resetCdpSession(full = false) {
    cdpSession = null;
    cdpPersistent.conversationId = null;
    cdpPersistent.responseId = null;
    if (full) {
        cdpPersistent.createdAt = null;
        cdpPersistent.expiresAt = null;
    }
    await saveCdpPersistentSession();
    console.log(CDP_LOG, full ? '🔄 Full reset' : '🔄 Conversation reset');
}

function hasCdpSession() {
    return cdpSession !== null;
}

// Export for module usage
if (typeof globalThis !== 'undefined') {
    globalThis.GeminiCDP = {
        chat: chatWithGeminiCDP,
        extractSession: extractCdpSession,
        resetSession: resetCdpSession,
        hasSession: hasCdpSession,
        loadSession: loadCdpPersistentSession
    };
}
