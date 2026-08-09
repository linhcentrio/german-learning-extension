/**
 * DeutschMeister — Provider Manager
 * ====================================
 * Ported from VibeClaw/core/provider-manager.js.
 * Registry + switching for multiple AI providers.
 */

class ProviderManager {
    constructor() {
        this._providers = new Map();
        this._active = null;
        this._initialized = false;
    }

    registerProvider(name, provider) {
        this._providers.set(name, provider);
        console.log(`[DM-ProviderManager] Registered: ${name}`);
    }

    async init() {
        if (this._initialized) return;
        try {
            const data = await chrome.storage.local.get('dm_provider_config');
            const config = data.dm_provider_config;
            if (config?.active && this._providers.has(config.active)) {
                this._active = config.active;
            }
        } catch (e) { }
        this._initialized = true;
    }

    setActive(name) {
        if (!this._providers.has(name)) throw new Error(`Unknown provider: ${name}`);
        this._active = name;
        chrome.storage.local.set({ dm_provider_config: { active: name } }).catch(() => { });
        console.log(`[DM-ProviderManager] Active → ${name}`);
    }

    getActive() {
        if (this._active && this._providers.has(this._active)) {
            return this._providers.get(this._active);
        }
        // Fallback to first registered
        const first = this._providers.entries().next().value;
        return first ? first[1] : null;
    }

    getProvider(name) {
        return this._providers.get(name) || null;
    }

    async sendPrompt(prompt, options = {}) {
        const provider = this.getActive();
        if (!provider) throw new Error('No active provider');
        return provider.sendPrompt(prompt, options);
    }

    async listProviders() {
        const result = [];
        for (const [name, provider] of this._providers) {
            const status = await provider.getStatus().catch(() => ({ available: false }));
            result.push({ name, ...status, active: name === this._active });
        }
        return result;
    }

    async updateProviderConfig(name, config) {
        const provider = this._providers.get(name);
        if (!provider) throw new Error(`Unknown provider: ${name}`);
        if (config.apiKey) provider.apiKey = config.apiKey;
        if (config.model) provider.setModel(config.model);
        if (config.temperature !== undefined) provider.temperature = config.temperature;
    }
}

// Singleton
const providerManager = new ProviderManager();
if (typeof window !== 'undefined') window.DMProviderManager = providerManager;
if (typeof globalThis !== 'undefined') globalThis.DMProviderManager = globalThis.DMProviderManager || providerManager;
