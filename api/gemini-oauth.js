/**
 * DeutschMeister — Gemini OAuth API
 * ====================================
 * Calls Gemini REST API using OAuth token from chrome.identity.
 * Uses official generativelanguage.googleapis.com endpoint.
 * 
 * Ported from gemini-oauth-service
 */

const OAUTH_LOG = '[DeutschMeister-OAuth]';

// ============================================================================
// CONFIG
// ============================================================================

const OAUTH_CONFIG = {
    API_BASE: 'https://generativelanguage.googleapis.com',
    MODEL: 'gemini-2.5-flash',
    CLIENT_ID: '982188617894-ndkm5g1fu6d2olp8ea5h1gr4rjil8sao.apps.googleusercontent.com',
    SCOPES: [
        'https://www.googleapis.com/auth/generative-language.retriever',
        'openid',
        'https://www.googleapis.com/auth/userinfo.email',
        'https://www.googleapis.com/auth/userinfo.profile'
    ],
    TOKEN_STORAGE_KEY: 'gemini_oauth_token',
    TOKEN_REFRESH_BUFFER: 5 * 60 * 1000 // Refresh 5min before expiry
};

// ============================================================================
// STATE
// ============================================================================

let oauthToken = null;  // { access_token, expires_at, email }

// ============================================================================
// TOKEN MANAGEMENT
// ============================================================================

async function loadOAuthToken() {
    try {
        const data = await chrome.storage.local.get(OAUTH_CONFIG.TOKEN_STORAGE_KEY);
        if (data[OAUTH_CONFIG.TOKEN_STORAGE_KEY]) {
            oauthToken = data[OAUTH_CONFIG.TOKEN_STORAGE_KEY];
            console.log(OAUTH_LOG, `📂 Loaded token for ${oauthToken.email || 'unknown'}`);
        }
    } catch (e) {
        console.warn(OAUTH_LOG, 'Failed to load token:', e);
    }
}

async function saveOAuthToken() {
    try {
        await chrome.storage.local.set({ [OAUTH_CONFIG.TOKEN_STORAGE_KEY]: oauthToken });
    } catch (e) {
        console.warn(OAUTH_LOG, 'Failed to save token:', e);
    }
}

function isTokenValid() {
    if (!oauthToken?.access_token) return false;
    if (!oauthToken.expires_at) return false;
    return Date.now() < (oauthToken.expires_at - OAUTH_CONFIG.TOKEN_REFRESH_BUFFER);
}

// ============================================================================
// OAUTH FLOW via chrome.identity
// ============================================================================

async function authenticateOAuth(interactive = true) {
    try {
        console.log(OAUTH_LOG, `🔐 Starting OAuth (interactive=${interactive})...`);

        // Use chrome.identity.getAuthToken for simplest integration
        const token = await new Promise((resolve, reject) => {
            chrome.identity.getAuthToken({ interactive }, (token) => {
                if (chrome.runtime.lastError) {
                    reject(new Error(chrome.runtime.lastError.message));
                    return;
                }
                resolve(token);
            });
        });

        if (!token) throw new Error('No token received');

        // Get user info
        let email = 'oauth-user';
        try {
            const userResp = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
                headers: { 'Authorization': `Bearer ${token}` }
            });
            if (userResp.ok) {
                const userInfo = await userResp.json();
                email = userInfo.email || email;
            }
        } catch (e) { /* ok, email is optional */ }

        oauthToken = {
            access_token: token,
            expires_at: Date.now() + 3600 * 1000, // 1 hour
            email
        };

        await saveOAuthToken();
        console.log(OAUTH_LOG, `✅ Authenticated as ${email}`);
        return true;

    } catch (error) {
        console.error(OAUTH_LOG, '❌ OAuth failed:', error.message);
        return false;
    }
}

async function ensureValidToken() {
    if (isTokenValid()) return true;

    // Try silent refresh first
    const silentOk = await authenticateOAuth(false);
    if (silentOk) return true;

    // Need interactive login
    return authenticateOAuth(true);
}

async function revokeOAuthToken() {
    if (!oauthToken?.access_token) return;

    try {
        chrome.identity.removeCachedAuthToken({ token: oauthToken.access_token }, () => {
            console.log(OAUTH_LOG, '🔄 Token revoked');
        });
        oauthToken = null;
        await chrome.storage.local.remove(OAUTH_CONFIG.TOKEN_STORAGE_KEY);
    } catch (e) {
        console.warn(OAUTH_LOG, 'Revoke error:', e);
    }
}

// ============================================================================
// GEMINI API CALLS
// ============================================================================

async function chatWithGeminiOAuth(message, options = {}) {
    try {
        const hasToken = await ensureValidToken();
        if (!hasToken) {
            return { success: false, error: 'OAuth authentication required', source: 'oauth' };
        }

        const model = options.model || OAUTH_CONFIG.MODEL;
        const endpoint = options.stream
            ? `${OAUTH_CONFIG.API_BASE}/v1beta/models/${model}:streamGenerateContent`
            : `${OAUTH_CONFIG.API_BASE}/v1beta/models/${model}:generateContent`;

        const body = {
            contents: [{
                role: 'user',
                parts: [{ text: message }]
            }],
            generationConfig: {
                temperature: options.temperature ?? 0.7,
                maxOutputTokens: options.maxTokens ?? 8192,
                topP: options.topP ?? 0.95,
                topK: options.topK ?? 40
            }
        };

        // Add system instruction if provided
        if (options.systemPrompt) {
            body.systemInstruction = {
                parts: [{ text: options.systemPrompt }]
            };
        }

        // Add conversation history
        if (options.history && options.history.length > 0) {
            body.contents = [
                ...options.history.map(h => ({
                    role: h.role === 'assistant' ? 'model' : 'user',
                    parts: [{ text: h.content }]
                })),
                body.contents[0]
            ];
        }

        console.log(OAUTH_LOG, `📤 Calling ${model}: ${message.slice(0, 60)}...`);

        const response = await fetch(endpoint, {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${oauthToken.access_token}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify(body)
        });

        if (response.status === 401) {
            // Token expired, retry
            oauthToken = null;
            const refreshed = await ensureValidToken();
            if (refreshed) {
                return chatWithGeminiOAuth(message, options);
            }
            return { success: false, error: 'Token expired', source: 'oauth' };
        }

        if (!response.ok) {
            const errorText = await response.text();
            throw new Error(`HTTP ${response.status}: ${errorText.slice(0, 200)}`);
        }

        const data = await response.json();

        // Extract text from response
        const content = extractOAuthContent(data);
        const usage = extractOAuthUsage(data);

        console.log(OAUTH_LOG, `✅ Response: ${content.slice(0, 80)}...`);

        return {
            success: true,
            response: content,
            usage,
            model,
            source: 'oauth'
        };

    } catch (error) {
        console.error(OAUTH_LOG, '❌ Error:', error.message);
        return { success: false, error: error.message, source: 'oauth' };
    }
}

function extractOAuthContent(data) {
    try {
        const candidates = data.candidates || [];
        if (!candidates.length) return '';
        const parts = candidates[0].content?.parts || [];
        if (!parts.length) return '';
        return parts[0].text || '';
    } catch (e) {
        return '';
    }
}

function extractOAuthUsage(data) {
    try {
        const usage = data.usageMetadata || {};
        return {
            promptTokens: usage.promptTokenCount || 0,
            completionTokens: usage.candidatesTokenCount || 0,
            totalTokens: usage.totalTokenCount || 0
        };
    } catch (e) {
        return { promptTokens: 0, completionTokens: 0, totalTokens: 0 };
    }
}

// ============================================================================
// EXPORTS
// ============================================================================

if (typeof globalThis !== 'undefined') {
    globalThis.GeminiOAuth = {
        chat: chatWithGeminiOAuth,
        authenticate: authenticateOAuth,
        revokeToken: revokeOAuthToken,
        isAuthenticated: isTokenValid,
        loadToken: loadOAuthToken,
        getEmail: () => oauthToken?.email || null
    };
}
