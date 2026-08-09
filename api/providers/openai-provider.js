/**
 * DeutschMeister — OpenAI Provider
 * ===================================
 * Ported from VibeClaw. Supports API key and Codex OAuth.
 */

class OpenAIProvider {
    constructor() {
        this._name = 'openai';
        this.model = 'gpt-4o';
        this.apiKey = '';
        this.temperature = 0.7;
        this.maxTokens = 4096;
        this._codexAuth = null;
    }

    get name() { return this._name; }

    setModel(m) { this.model = m; }
    setCodexAuth(auth) { this._codexAuth = auth; }

    async sendPrompt(prompt, options = {}) {
        const key = this._getApiKey();
        if (!key) throw new Error('OpenAI API key not configured');

        const body = {
            model: this.model,
            messages: [
                { role: 'system', content: options.systemPrompt || 'You are a helpful German language tutor for Vietnamese speakers.' },
                ...(options.conversationHistory || []).map(m => ({ role: m.role, content: m.content })),
                { role: 'user', content: prompt }
            ],
            temperature: this.temperature,
            max_tokens: this.maxTokens
        };

        const response = await fetch('https://api.openai.com/v1/chat/completions', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${key}`
            },
            body: JSON.stringify(body)
        });

        if (!response.ok) throw new Error(`OpenAI API error: ${response.status}`);
        const data = await response.json();
        return {
            text: data.choices?.[0]?.message?.content || '',
            model: data.model,
            usage: data.usage
        };
    }

    _getApiKey() {
        if (this.apiKey) return this.apiKey;
        if (this._codexAuth?.accessToken) return this._codexAuth.accessToken;
        return null;
    }

    async isAvailable() {
        return !!this._getApiKey();
    }

    getCapabilities() {
        return { provider: 'openai', model: this.model, supportsStreaming: true, supportsTools: true, maxTokens: this.maxTokens };
    }

    getModels() {
        return [
            { value: 'gpt-4o', label: '👁️ GPT-4o' },
            { value: 'gpt-4o-mini', label: '⚡ GPT-4o Mini' },
        ];
    }

    async getStatus() {
        return { provider: 'openai', available: await this.isAvailable(), model: this.model };
    }
}

if (typeof window !== 'undefined') window.OpenAIProvider = OpenAIProvider;
if (typeof globalThis !== 'undefined') globalThis.OpenAIProvider = globalThis.OpenAIProvider || OpenAIProvider;
