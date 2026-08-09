/**
 * DeutschMeister — AI Tutor Orchestrator
 * =========================================
 * State machine for AI Tutor interactions.
 * Adapted from VibeClaw's AgentOrchestrator.
 *
 * States: idle → analyzing → teaching → quizzing → idle
 * Integrates: LearningMemory, TutorPrompts, Provider Manager
 */

class TutorOrchestrator {
    constructor() {
        this._state = 'idle';
        this._conversationHistory = [];
        this._listeners = new Map();
        this._abortController = null;
    }

    get state() { return this._state; }

    // ── Event system ─────────────────────────────────────────

    on(event, callback) {
        if (!this._listeners.has(event)) this._listeners.set(event, new Set());
        this._listeners.get(event).add(callback);
    }

    off(event, callback) {
        this._listeners.get(event)?.delete(callback);
    }

    _emit(event, data) {
        this._listeners.get(event)?.forEach(cb => {
            try { cb(data); } catch (e) { console.error(`[TutorOrchestrator] ${event} error:`, e); }
        });
    }

    _setState(newState) {
        const from = this._state;
        this._state = newState;
        this._emit('state-change', { from, to: newState });
    }

    // ── Main message processing ──────────────────────────────

    async processMessage(userMessage, options = {}) {
        if (this._state !== 'idle') {
            throw new Error('Tutor đang bận. Hãy đợi hoàn thành.');
        }

        this._abortController = new AbortController();
        this._setState('analyzing');

        try {
            // 1. Classify the query
            const queryType = this._classifyQuery(userMessage);
            console.log(`[TutorOrchestrator] Query type: ${queryType}`);

            // 2. Build context from Learning Memory
            let learningContext = '';
            if (typeof globalThis !== 'undefined' && globalThis.LearningMemory) {
                try {
                    learningContext = await globalThis.LearningMemory.getSystemContext();
                } catch (e) { console.warn('[TutorOrchestrator] Memory context failed:', e.message); }
            }

            // 3. Build system prompt with context
            const TutorPrompts = typeof window !== 'undefined' ? window.TutorPrompts : null;
            let systemPrompt = TutorPrompts ? TutorPrompts.buildSystemPrompt({
                cefrLevel: options.cefrLevel || 'A1',
                learningHistory: learningContext,
                weakAreas: options.weakAreas || []
            }) : '';

            // 4. Enrich user message based on type
            let enrichedMessage = userMessage;
            if (TutorPrompts) {
                switch (queryType) {
                    case 'grammar':
                        enrichedMessage = TutorPrompts.grammarPrompt(userMessage, options.cefrLevel);
                        break;
                    case 'pronunciation':
                        const word = userMessage.replace(/phát âm|pronunciation|cách đọc|đọc/gi, '').trim();
                        if (word) enrichedMessage = TutorPrompts.pronunciationPrompt(word);
                        break;
                    case 'exercise':
                        enrichedMessage = TutorPrompts.exercisePrompt(
                            userMessage.replace(/tạo bài tập|exercise|bài tập/gi, '').trim(),
                            options.cefrLevel
                        );
                        break;
                }
            }

            // 5. Add to conversation history
            this._conversationHistory.push({
                role: 'user',
                content: userMessage,
                timestamp: Date.now()
            });
            this._emit('message', { role: 'user', content: userMessage });

            // 6. Send to AI provider
            this._setState('teaching');
            const response = await this._sendToProvider(enrichedMessage, systemPrompt, options);

            // 7. Add assistant response to history
            this._conversationHistory.push({
                role: 'assistant',
                content: response.text,
                timestamp: Date.now()
            });
            this._emit('message', { role: 'assistant', content: response.text });

            // 8. Log to Learning Memory
            if (typeof globalThis !== 'undefined' && globalThis.LearningMemory) {
                try {
                    await globalThis.LearningMemory.writeDaily(`💬 Chat: "${userMessage.substring(0, 50)}" → ${queryType}`);
                } catch (e) { /* ignore */ }
            }

            // 9. Context compaction if needed
            if (this._conversationHistory.length > 20) {
                this._conversationHistory = [
                    this._conversationHistory[0],
                    { role: 'system', content: `[Context compacted: ${this._conversationHistory.length - 6} older messages removed]`, timestamp: Date.now() },
                    ...this._conversationHistory.slice(-4)
                ];
            }

            this._setState('idle');
            return { success: true, text: response.text, queryType };

        } catch (error) {
            this._emit('error', { message: error.message });
            this._setState('idle');
            return { success: false, error: error.message };
        } finally {
            this._abortController = null;
        }
    }

    // ── Query classification ─────────────────────────────────

    _classifyQuery(message) {
        const m = message.toLowerCase();

        if (/ngữ pháp|grammar|artikel|konjugation|kasus|deklination|satzstellung|nebensatz|akkusativ|dativ|nominativ|genitiv|perfekt|präteritum/i.test(m)) {
            return 'grammar';
        }
        if (/phát âm|pronunciation|cách đọc|đọc như thế nào|how to say|how to pronounce/i.test(m)) {
            return 'pronunciation';
        }
        if (/tạo bài tập|exercise|luyện tập|quiz|practice|übung/i.test(m)) {
            return 'exercise';
        }
        if (/nghĩa|meaning|dịch|translate|từ vựng|vocabulary|was bedeutet|wortschatz/i.test(m)) {
            return 'vocabulary';
        }
        return 'conversation';
    }

    // ── Provider routing ─────────────────────────────────────

    async _sendToProvider(message, systemPrompt, options = {}) {
        // Try to use provider manager first
        return new Promise((resolve, reject) => {
            chrome.runtime.sendMessage({
                type: 'GEMINI_CHAT',
                data: {
                    prompt: systemPrompt ? `${systemPrompt}\n\n---\n\nUser: ${message}` : message,
                    purpose: 'tutor',
                    conversationHistory: this._conversationHistory.slice(-6)
                }
            }, (resp) => {
                if (chrome.runtime.lastError) {
                    reject(new Error(chrome.runtime.lastError.message));
                } else if (resp?.success) {
                    resolve({ text: resp.response || resp.text || '' });
                } else {
                    reject(new Error(resp?.error || 'AI provider không phản hồi'));
                }
            });
        });
    }

    // ── Session management ───────────────────────────────────

    cancel() {
        if (this._abortController) {
            this._abortController.abort();
            this._setState('idle');
            this._emit('message', { role: 'system', content: '⏹️ Đã hủy.' });
        }
    }

    resetConversation() {
        this._conversationHistory = [];
        this._emit('message', { role: 'system', content: '🔄 Conversation đã reset.' });
    }

    getHistory() {
        return [...this._conversationHistory];
    }
}

// Singleton export
if (typeof window !== 'undefined') {
    window.TutorOrchestrator = new TutorOrchestrator();
}
if (typeof globalThis !== 'undefined') {
    globalThis.TutorOrchestrator = globalThis.TutorOrchestrator || new TutorOrchestrator();
}
