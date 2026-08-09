/**
 * DeutschMeister — Codex OAuth (Device Code Flow)
 * ==================================================
 * Ported from VibeClaw/core/providers/codex-auth.js.
 * Device code login for OpenAI Codex/ChatGPT.
 */

class CodexAuth {
    constructor() {
        this._pool = [];
        this._activeIndex = 0;
        this._deviceCode = null;
        this._polling = false;
    }

    get isAuthenticated() {
        return this._pool.length > 0 && !!this._pool[this._activeIndex]?.accessToken;
    }

    get accessToken() {
        return this._pool[this._activeIndex]?.accessToken || null;
    }

    async init() {
        try {
            const data = await chrome.storage.local.get('dm_codex_pool');
            if (data.dm_codex_pool) {
                this._pool = JSON.parse(data.dm_codex_pool);
            }
        } catch (e) { }
    }

    loadPool(data) {
        if (Array.isArray(data)) {
            this._pool = data;
        } else if (data.accounts) {
            this._pool = data.accounts;
        } else if (data.access_token) {
            this._pool = [data];
        }
        this._activeIndex = 0;
        chrome.storage.local.set({ dm_codex_pool: JSON.stringify(this._pool) }).catch(() => { });
    }

    loadFromAuthData(authData) {
        this.loadPool(authData);
    }

    getInfo() {
        const active = this._pool[this._activeIndex];
        return {
            email: active?.email || 'unknown',
            plan: active?.plan || 'unknown',
            poolSize: this._pool.length,
            pool: this._pool.map((a, i) => ({
                email: a.email || 'unknown',
                plan: a.plan || 'unknown',
                active: i === this._activeIndex,
                rateLimited: !!a.rateLimited
            }))
        };
    }

    async startDeviceLogin() {
        const resp = await fetch('https://auth0.openai.com/oauth/device/code', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                client_id: 'pdlLIX2Y72MIl2rhLhTE9VV9bN905kBh',
                scope: 'openid profile email offline_access',
                audience: 'https://api.openai.com/v1'
            })
        });

        if (!resp.ok) throw new Error(`Device code request failed: ${resp.status}`);
        const data = await resp.json();
        this._deviceCode = data.device_code;
        return {
            userCode: data.user_code,
            verificationUrl: data.verification_uri_complete || data.verification_uri,
            expiresIn: data.expires_in,
            interval: data.interval
        };
    }

    async pollForAuthorization() {
        if (!this._deviceCode) throw new Error('No pending device code');
        this._polling = true;

        const maxAttempts = 60;
        for (let i = 0; i < maxAttempts && this._polling; i++) {
            await new Promise(r => setTimeout(r, 5000));

            const resp = await fetch('https://auth0.openai.com/oauth/token', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
                    client_id: 'pdlLIX2Y72MIl2rhLhTE9VV9bN905kBh',
                    device_code: this._deviceCode
                })
            });

            const data = await resp.json();
            if (data.access_token) {
                const account = {
                    accessToken: data.access_token,
                    refreshToken: data.refresh_token,
                    email: 'codex-user',
                    plan: 'unknown',
                    createdAt: Date.now()
                };
                this._pool.push(account);
                this._activeIndex = this._pool.length - 1;
                chrome.storage.local.set({ dm_codex_pool: JSON.stringify(this._pool) }).catch(() => { });
                this._polling = false;
                this._deviceCode = null;
                return { email: account.email, plan: account.plan };
            }

            if (data.error === 'expired_token' || data.error === 'access_denied') {
                this._polling = false;
                throw new Error(data.error_description || data.error);
            }
        }

        this._polling = false;
        throw new Error('Authorization timeout');
    }

    cancelLogin() {
        this._polling = false;
        this._deviceCode = null;
    }
}

const codexAuth = new CodexAuth();
if (typeof window !== 'undefined') window.DMCodexAuth = codexAuth;
if (typeof globalThis !== 'undefined') globalThis.DMCodexAuth = globalThis.DMCodexAuth || codexAuth;
