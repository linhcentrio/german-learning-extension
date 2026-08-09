/**
 * DeutschMeister — Provider Base Class
 * =======================================
 * Ported from VibeClaw/core/provider-base.js.
 * Abstract base for all LLM providers.
 */

class ProviderBase {
    constructor(config = {}) {
        this._name = config.name || 'unknown';
        this.model = config.model || '';
        this.apiKey = config.apiKey || '';
        this.temperature = config.temperature ?? 0.7;
        this.maxTokens = config.maxTokens ?? 4096;
    }

    get name() { return this._name; }

    async sendPrompt(prompt, options = {}) {
        throw new Error(`${this._name}.sendPrompt() not implemented`);
    }

    async isAvailable() {
        return false;
    }

    getCapabilities() {
        return {
            provider: this._name,
            model: this.model,
            supportsStreaming: false,
            supportsTools: false,
            maxTokens: this.maxTokens,
        };
    }

    getModels() { return []; }
    setModel(modelName) { this.model = modelName; }

    async getStatus() {
        const available = await this.isAvailable().catch(() => false);
        return {
            provider: this._name,
            available,
            model: this.model,
            info: available ? 'Ready' : 'Not configured',
        };
    }
}

// Export
if (typeof window !== 'undefined') window.ProviderBase = ProviderBase;
if (typeof globalThis !== 'undefined') globalThis.ProviderBase = globalThis.ProviderBase || ProviderBase;
