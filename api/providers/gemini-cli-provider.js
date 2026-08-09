/**
 * DeutschMeister — Gemini CLI Provider
 * =======================================
 * Google OAuth-based Gemini endpoint (same as Gemini CLI tool).
 */

class GeminiCLIProvider {
    constructor() {
        this._name = 'gemini-cli';
        this.model = 'gemini-2.5-pro';
        this.temperature = 0.7;
        this.maxTokens = 4096;
        this._auth = null;
    }

    get name() { return this._name; }
    setModel(m) { this.model = m; }
    setAuth(auth) { this._auth = auth; }

    async sendPrompt(prompt, options = {}) {
        const token = this._auth?.accessToken;
        if (!token) throw new Error('Gemini CLI not authenticated. Login with Google first.');

        const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${this.model}:generateContent`;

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
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${token}`
            },
            body: JSON.stringify({
                contents,
                generationConfig: {
                    temperature: this.temperature,
                    maxOutputTokens: this.maxTokens,
                }
            })
        });

        if (!response.ok) throw new Error(`Gemini CLI error: ${response.status}`);

        const data = await response.json();
        return {
            text: data.candidates?.[0]?.content?.parts?.[0]?.text || '',
            model: this.model,
        };
    }

    async isAvailable() {
        return !!this._auth?.accessToken;
    }

    getCapabilities() {
        return { provider: 'gemini-cli', model: this.model, supportsStreaming: true, supportsTools: true, maxTokens: this.maxTokens };
    }

    getModels() {
        return [
            { value: 'gemini-2.5-pro', label: '💎 2.5 Pro' },
            { value: 'gemini-2.0-flash', label: '⚡ 2.0 Flash' },
        ];
    }

    async getStatus() {
        return { provider: 'gemini-cli', available: await this.isAvailable(), model: this.model };
    }
}

if (typeof window !== 'undefined') window.GeminiCLIProvider = GeminiCLIProvider;
if (typeof globalThis !== 'undefined') globalThis.GeminiCLIProvider = globalThis.GeminiCLIProvider || GeminiCLIProvider;
