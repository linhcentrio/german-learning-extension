/**
 * DeutschMeister — Gemini API Provider
 * =======================================
 * Official Gemini REST API via API key.
 */

class GeminiAPIProvider {
    constructor() {
        this._name = 'gemini-api';
        this.model = 'gemini-2.5-pro';
        this.apiKey = '';
        this.temperature = 0.7;
        this.maxTokens = 4096;
    }

    get name() { return this._name; }
    setModel(m) { this.model = m; }

    async sendPrompt(prompt, options = {}) {
        if (!this.apiKey) throw new Error('Gemini API key not configured');

        const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${this.model}:generateContent?key=${this.apiKey}`;

        const contents = [];
        if (options.conversationHistory) {
            for (const msg of options.conversationHistory) {
                contents.push({
                    role: msg.role === 'assistant' ? 'model' : 'user',
                    parts: [{ text: msg.content }]
                });
            }
        }
        contents.push({ role: 'user', parts: [{ text: prompt }] });

        const response = await fetch(endpoint, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                contents,
                generationConfig: {
                    temperature: this.temperature,
                    maxOutputTokens: this.maxTokens,
                }
            })
        });

        if (!response.ok) {
            const err = await response.text().catch(() => '');
            throw new Error(`Gemini API error ${response.status}: ${err.substring(0, 200)}`);
        }

        const data = await response.json();
        const text = data.candidates?.[0]?.content?.parts?.[0]?.text || '';
        return { text, model: this.model, usage: data.usageMetadata };
    }

    async isAvailable() {
        return !!this.apiKey;
    }

    getCapabilities() {
        return { provider: 'gemini-api', model: this.model, supportsStreaming: true, supportsTools: true, maxTokens: this.maxTokens };
    }

    getModels() {
        return [
            { value: 'gemini-2.5-pro', label: '💎 2.5 Pro' },
            { value: 'gemini-2.0-flash', label: '⚡ 2.0 Flash' },
            { value: 'gemini-2.0-flash-lite', label: '⚡ Flash Lite' },
        ];
    }

    async getStatus() {
        return { provider: 'gemini-api', available: await this.isAvailable(), model: this.model };
    }
}

if (typeof window !== 'undefined') window.GeminiAPIProvider = GeminiAPIProvider;
if (typeof globalThis !== 'undefined') globalThis.GeminiAPIProvider = globalThis.GeminiAPIProvider || GeminiAPIProvider;
