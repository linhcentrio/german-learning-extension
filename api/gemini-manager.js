/**
 * DeutschMeister — Gemini API Manager
 * ======================================
 * Unified interface for Gemini AI with automatic fallback:
 *   CDP (primary) → OAuth (secondary) → Error
 * 
 * High-level API for German learning features:
 *   - translate(text)
 *   - analyzeGrammar(text)
 *   - explainWord(word)
 *   - generateSentences(word)
 *   - generateImage(word)  [future]
 */

const MGR_LOG = '[DeutschMeister-API]';

// ============================================================================
// API MANAGER
// ============================================================================

const GeminiManager = {
    mode: 'auto', // 'cdp', 'oauth', 'auto'
    initialized: false,

    async init() {
        if (this.initialized) return;

        console.log(MGR_LOG, '🚀 Initializing Gemini Manager...');

        // Load persisted sessions
        if (globalThis.GeminiCDP) await globalThis.GeminiCDP.loadSession();
        if (globalThis.GeminiOAuth) await globalThis.GeminiOAuth.loadToken();

        // Load preferred mode
        try {
            const settings = await chrome.storage.local.get('apiMode');
            this.mode = settings.apiMode || 'auto';
        } catch (e) { }

        this.initialized = true;
        console.log(MGR_LOG, `✅ Initialized (mode: ${this.mode})`);
    },

    // ====================================================================
    // CORE CHAT — with fallback
    // ====================================================================

    async chat(prompt, options = {}) {
        await this.init();

        const tryOrder = this.mode === 'cdp' ? ['cdp']
            : this.mode === 'oauth' ? ['oauth']
                : ['cdp', 'oauth']; // auto

        for (const method of tryOrder) {
            try {
                let result;
                if (method === 'cdp' && globalThis.GeminiCDP) {
                    result = await globalThis.GeminiCDP.chat(prompt);
                } else if (method === 'oauth' && globalThis.GeminiOAuth) {
                    result = await globalThis.GeminiOAuth.chat(prompt, options);
                } else {
                    continue;
                }

                if (result?.success) return result;
                console.warn(MGR_LOG, `${method} failed:`, result?.error);
            } catch (e) {
                console.warn(MGR_LOG, `${method} error:`, e.message);
            }
        }

        return { success: false, error: 'All API methods failed. Open gemini.google.com or authenticate OAuth.' };
    },

    // ====================================================================
    // HIGH-LEVEL LEARNING FUNCTIONS
    // ====================================================================

    async translate(text, targetLang = 'vi') {
        const prompt = `Dịch đoạn text tiếng Đức sau sang tiếng Việt. Chỉ trả về bản dịch tự nhiên, không giải thích:\n\n"${text}"`;
        return this.chat(prompt);
    },

    async analyzeGrammar(text) {
        const prompt = `Phân tích ngữ pháp tiếng Đức (5 lớp) cho câu sau. Trả lời bằng tiếng Việt.

Câu: "${text}"

Phân tích theo 5 lớp:
1. **Cấu trúc câu**: Loại câu, thứ tự từ (V2, Nebensatz...)  
2. **Từ vựng**: Loại từ (Nomen, Verb, Adj...), giống/số/cách
3. **Ngữ pháp**: Thì (Präsens, Perfekt...), chia động từ, Kasus
4. **Ngữ cảnh**: Mức độ trang trọng, tình huống sử dụng
5. **Luyện tập**: Đề xuất 2 câu tương tự để luyện tập

Format rõ ràng với heading.`;
        return this.chat(prompt);
    },

    async explainWord(word, context = '') {
        const contextPart = context ? `\nNgữ cảnh: "${context}"` : '';
        const prompt = `Giải thích từ tiếng Đức "${word}" cho người Việt học tiếng Đức level A1-B1.${contextPart}

Trả lời bằng tiếng Việt, bao gồm:
1. **Từ loại** (Nomen + der/die/das, Verb, Adjektiv...)
2. **Nghĩa** tiếng Việt
3. **Phát âm**: IPA + mẹo phát âm tiếng Việt
4. **Ví dụ**: 2 câu ví dụ (Đức + Việt)
5. **Từ liên quan**: 2-3 từ cùng chủ đề
6. **Mẹo nhớ**: 1 cách nhớ từ sáng tạo`;
        return this.chat(prompt);
    },

    async generateSentences(word, count = 3) {
        const prompt = `Tạo ${count} câu ví dụ tiếng Đức dùng từ "${word}", level A1-B1. Mỗi câu kèm dịch tiếng Việt.
Format: câu Đức | dịch Việt (mỗi dòng 1 câu)`;
        return this.chat(prompt);
    },

    async correctPronunciation(targetText, spokenText) {
        const prompt = `Người học tiếng Đức đang luyện phát âm.
Văn bản gốc: "${targetText}"
Họ phát âm thành: "${spokenText}"

Phân tích:
1. Độ chính xác (%)
2. Những từ/âm nào bị sai
3. Mẹo sửa phát âm (bằng tiếng Việt, dùng so sánh âm Việt)

Trả lời ngắn gọn, thân thiện.`;
        return this.chat(prompt);
    },

    async generateFlashcardData(word) {
        const prompt = `Tạo dữ liệu flashcard cho từ tiếng Đức "${word}". Trả về JSON:
{
  "word": "${word}",
  "article": "der/die/das hoặc null",
  "type": "Nomen/Verb/Adjektiv/...",
  "meaning_vi": "nghĩa tiếng Việt",
  "plural": "dạng số nhiều nếu là Nomen",
  "example_de": "1 câu ví dụ tiếng Đức",
  "example_vi": "dịch câu ví dụ",
  "mnemonic": "mẹo nhớ ngắn gọn"
}
Chỉ trả về JSON, không text khác.`;
        const result = await this.chat(prompt);
        if (result.success) {
            try {
                // Try to parse JSON from response
                const jsonMatch = result.response.match(/\{[\s\S]*\}/);
                if (jsonMatch) {
                    result.parsed = JSON.parse(jsonMatch[0]);
                }
            } catch (e) { }
        }
        return result;
    },

    // ====================================================================
    // STATUS
    // ====================================================================

    getStatus() {
        return {
            mode: this.mode,
            cdpAvailable: !!globalThis.GeminiCDP,
            cdpConnected: globalThis.GeminiCDP?.hasSession() || false,
            oauthAvailable: !!globalThis.GeminiOAuth,
            oauthConnected: globalThis.GeminiOAuth?.isAuthenticated() || false,
            oauthEmail: globalThis.GeminiOAuth?.getEmail() || null
        };
    },

    async setMode(mode) {
        this.mode = mode;
        await chrome.storage.local.set({ apiMode: mode });
        console.log(MGR_LOG, `Mode changed to: ${mode}`);
    }
};

// Export
if (typeof globalThis !== 'undefined') {
    globalThis.GeminiManager = GeminiManager;
}
