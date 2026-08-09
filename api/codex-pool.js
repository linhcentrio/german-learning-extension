/**
 * DeutschMeister — Codex Pool Manager
 * ======================================
 * Auto-loads codex accounts from codex_accounts.json.
 * Round-robin across accounts, auto-skip rate-limited ones.
 * Uses OpenAI ChatCompletion API with access_token as Bearer.
 */

const CODEX_LOG = '[DM-Codex]';

const CodexPool = {
    accounts: [],
    activeIndex: 0,
    initialized: false,
    rateLimited: new Set(), // account_ids that are rate-limited

    async init() {
        if (this.initialized) return;

        // 1. Try loading from storage first (faster)
        try {
            const data = await chrome.storage.local.get('dm_codex_accounts');
            if (data.dm_codex_accounts && data.dm_codex_accounts.length > 0) {
                this.accounts = data.dm_codex_accounts;
                console.log(CODEX_LOG, `✅ Loaded ${this.accounts.length} accounts from storage`);
                this.initialized = true;
                return;
            }
        } catch (e) { }

        // 2. Load from bundled JSON file
        try {
            const url = chrome.runtime.getURL('codex_accounts.json');
            const resp = await fetch(url);
            if (resp.ok) {
                const json = await resp.json();
                const raw = json.accounts || [];
                this.accounts = raw.map(a => ({
                    email: a.profile_dir,
                    accessToken: a.auth?.tokens?.access_token,
                    refreshToken: a.auth?.tokens?.refresh_token,
                    accountId: a.auth?.tokens?.account_id,
                    plan: this._extractPlan(a.auth?.tokens?.id_token),
                    rateLimited: false
                })).filter(a => a.accessToken);

                // Persist to storage for faster next load
                await chrome.storage.local.set({ dm_codex_accounts: this.accounts });
                console.log(CODEX_LOG, `✅ Loaded ${this.accounts.length} accounts from JSON`);
            }
        } catch (e) {
            console.warn(CODEX_LOG, 'Failed to load codex_accounts.json:', e.message);
        }

        this.initialized = true;
    },

    _extractPlan(idToken) {
        if (!idToken) return 'unknown';
        try {
            const payload = JSON.parse(atob(idToken.split('.')[1]));
            return payload?.['https://api.openai.com/auth']?.chatgpt_plan_type || 'unknown';
        } catch { return 'unknown'; }
    },

    /**
     * Get next available account (round-robin, skip rate-limited)
     */
    getAccount() {
        if (this.accounts.length === 0) return null;

        // Try each account starting from activeIndex
        for (let i = 0; i < this.accounts.length; i++) {
            const idx = (this.activeIndex + i) % this.accounts.length;
            const account = this.accounts[idx];
            if (!this.rateLimited.has(account.accountId)) {
                this.activeIndex = (idx + 1) % this.accounts.length;
                return account;
            }
        }

        // All rate-limited → clear and try again
        this.rateLimited.clear();
        const account = this.accounts[this.activeIndex];
        this.activeIndex = (this.activeIndex + 1) % this.accounts.length;
        return account;
    },

    /**
     * Mark account as rate-limited (will be skipped for 60s)
     */
    markRateLimited(accountId) {
        this.rateLimited.add(accountId);
        console.warn(CODEX_LOG, `⚠️ Rate limited: ${accountId}`);
        setTimeout(() => this.rateLimited.delete(accountId), 60000);
    },

    /**
     * Send chat via OpenAI ChatCompletion API
     */
    async chat(prompt, options = {}) {
        await this.init();
        const account = this.getAccount();
        if (!account) return { success: false, error: 'No codex accounts available' };

        const model = options.model || 'gpt-4o-mini';
        const messages = [];

        if (options.systemPrompt) {
            messages.push({ role: 'system', content: options.systemPrompt });
        }
        messages.push({ role: 'user', content: prompt });

        try {
            const resp = await fetch('https://api.openai.com/v1/chat/completions', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${account.accessToken}`
                },
                body: JSON.stringify({
                    model,
                    messages,
                    temperature: options.temperature ?? 0.3,
                    max_tokens: options.maxTokens ?? 500
                })
            });

            if (resp.status === 429) {
                this.markRateLimited(account.accountId);
                // Retry with next account
                return this.chat(prompt, options);
            }

            if (!resp.ok) {
                const errText = await resp.text().catch(() => '');
                throw new Error(`Codex API ${resp.status}: ${errText.substring(0, 100)}`);
            }

            const data = await resp.json();
            const text = data.choices?.[0]?.message?.content || '';
            return {
                success: true,
                response: text,
                model: data.model,
                account: account.email,
                usage: data.usage
            };
        } catch (e) {
            return { success: false, error: e.message };
        }
    },

    getStatus() {
        return {
            total: this.accounts.length,
            rateLimited: this.rateLimited.size,
            available: this.accounts.length - this.rateLimited.size,
            accounts: this.accounts.map(a => ({
                email: a.email,
                plan: a.plan,
                rateLimited: this.rateLimited.has(a.accountId)
            }))
        };
    }
};

// Export
if (typeof globalThis !== 'undefined') {
    globalThis.CodexPool = CodexPool;
}
