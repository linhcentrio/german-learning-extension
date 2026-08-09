/**
 * DeutschMeister — Gemini CLI Auth (Google OAuth)
 * ==================================================
 * Ported from VibeClaw/core/providers/gemini-cli-auth.js.
 * Google OAuth web login for Gemini CLI endpoints.
 */

class GeminiCLIAuth {
    constructor() {
        this.accessToken = null;
        this.refreshToken = null;
        this.email = null;
        this._initialized = false;
    }

    async init() {
        if (this._initialized) return;
        try {
            const data = await chrome.storage.local.get('dm_gemini_cli_auth');
            if (data.dm_gemini_cli_auth) {
                const parsed = JSON.parse(data.dm_gemini_cli_auth);
                this.accessToken = parsed.accessToken;
                this.refreshToken = parsed.refreshToken;
                this.email = parsed.email;
            }
        } catch (e) { }
        this._initialized = true;
    }

    loadFromTokenData(tokenData) {
        this.accessToken = tokenData.access_token || tokenData.accessToken;
        this.refreshToken = tokenData.refresh_token || tokenData.refreshToken;
        this.email = tokenData.email || 'google-user';
        this._save();
    }

    async startWebLogin() {
        // Use chrome.identity for Google OAuth
        try {
            const token = await new Promise((resolve, reject) => {
                chrome.identity.getAuthToken({ interactive: true }, (token) => {
                    if (chrome.runtime.lastError) {
                        reject(new Error(chrome.runtime.lastError.message));
                    } else {
                        resolve(token);
                    }
                });
            });

            this.accessToken = token;
            this.email = 'google-oauth';

            // Try to get user info
            try {
                const resp = await fetch('https://www.googleapis.com/oauth2/v1/userinfo', {
                    headers: { Authorization: `Bearer ${token}` }
                });
                if (resp.ok) {
                    const info = await resp.json();
                    this.email = info.email || 'google-user';
                }
            } catch (e) { }

            this._save();
            return { email: this.email };
        } catch (e) {
            throw new Error(`Google login failed: ${e.message}`);
        }
    }

    getInfo() {
        return {
            email: this.email || 'Not logged in',
            authenticated: !!this.accessToken,
        };
    }

    _save() {
        chrome.storage.local.set({
            dm_gemini_cli_auth: JSON.stringify({
                accessToken: this.accessToken,
                refreshToken: this.refreshToken,
                email: this.email
            })
        }).catch(() => { });
    }
}

const geminiCLIAuth = new GeminiCLIAuth();
if (typeof window !== 'undefined') window.DMGeminiCLIAuth = geminiCLIAuth;
if (typeof globalThis !== 'undefined') globalThis.DMGeminiCLIAuth = globalThis.DMGeminiCLIAuth || geminiCLIAuth;
