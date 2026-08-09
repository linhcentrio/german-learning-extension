/**
 * DeutschMeister — Copilot Orchestrator
 * ========================================
 * Unified conversation state machine for Helpdesk Copilot.
 * States: idle → listening → thinking → streaming → speaking → idle
 * 
 * Integrates: LanguagePolicy, CopilotPrompts, LearningMemory, ProviderManager
 * Pattern: EventBus (from CentrioClaw orchestrator)
 */

(function (global) {
    'use strict';

    const LOG = '[DM-Copilot]';

    // ========================================================================
    // STATE MACHINE
    // ========================================================================

    class CopilotOrchestrator {
        constructor() {
            this._state = 'idle';
            this._listeners = new Map();
            this._conversationHistory = [];
            this._abortController = null;
            this._sessionId = null;
            this._useCase = null;
            this._pageContext = null;
            this._scenario = null;
            this._objectives = [];
            this._dueWords = []; // UC-11
            this._usedWords = new Set(); // UC-11
            this._turnCount = 0;
            this._correctCount = 0;
            this._confusionCount = 0;
        }

        get state() { return this._state; }
        get useCase() { return this._useCase; }
        get sessionId() { return this._sessionId; }

        // ── Event system ─────────────────────────────────────

        on(event, callback) {
            if (!this._listeners.has(event)) this._listeners.set(event, new Set());
            this._listeners.get(event).add(callback);
        }

        off(event, callback) {
            this._listeners.get(event)?.delete(callback);
        }

        _emit(event, data) {
            this._listeners.get(event)?.forEach(cb => {
                try { cb(data); } catch (e) { console.error(LOG, `${event} error:`, e); }
            });
        }

        _setState(newState) {
            const from = this._state;
            this._state = newState;
            this._emit('state-change', { from, to: newState });
        }

        // ── Session management ───────────────────────────────

        /**
         * Start a new Copilot session
         * @param {object} options - { useCase, pageContext, scenario, cefrLevel, preset }
         */
        async startSession(options = {}) {
            this._sessionId = `copilot-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
            this._useCase = options.useCase || null;
            this._pageContext = options.pageContext || null;
            this._scenario = options.scenario || null;
            this._conversationHistory = [];
            this._turnCount = 0;
            this._correctCount = 0;
            this._confusionCount = 0;
            this._objectives = options.scenario?.objectives?.map(o => ({ text: typeof o === 'string' ? o : o.text, completed: false })) || [];
            this._dueWords = [];
            this._usedWords = new Set();

            // UC-11: Load due flashcards
            if (this._useCase === 'UC-11' && globalThis.SRSEngine) {
                try {
                    this._dueWords = await globalThis.SRSEngine.getDueCards(10);
                    console.log(LOG, `📇 Loaded ${this._dueWords.length} due flashcards`);
                } catch (e) {
                    console.warn(LOG, 'Failed to load due cards:', e.message);
                }
            }

            // Reset adaptive language policy
            if (globalThis.LanguagePolicy) {
                globalThis.LanguagePolicy.resetAdaptive(options.cefrLevel || 'A1');
            }

            this._emit('session-start', {
                sessionId: this._sessionId,
                useCase: this._useCase,
                objectives: this._objectives,
                dueWords: this._dueWords
            });

            console.log(LOG, `📝 Session started: ${this._sessionId} (UC: ${this._useCase})`);
            return this._sessionId;
        }

        /**
         * Process a user turn (text or voice transcript)
         */
        async processUserTurn(userMessage, options = {}) {
            if (this._state !== 'idle') {
                throw new Error('Copilot đang bận. Hãy đợi.');
            }

            this._abortController = new AbortController();
            this._setState('thinking');
            this._turnCount++;

            const cefrLevel = options.cefrLevel || 'A1';
            const preset = options.preset || 'adaptive';

            // Resolve language policy
            const policy = globalThis.LanguagePolicy
                ? globalThis.LanguagePolicy.resolveLanguagePolicy(cefrLevel, preset, this._useCase || 'conversation')
                : { chatLang: 'vi', ttsLang: 'de', userInputLang: 'de', renderMode: 'bilingual_split' };

            // Add user message to history
            this._conversationHistory.push({
                role: 'user',
                content: userMessage,
                timestamp: Date.now()
            });
            this._emit('message', { role: 'user', content: userMessage });

            // Check for confusion signals
            if (this._isConfusionSignal(userMessage)) {
                this._confusionCount++;
                if (globalThis.LanguagePolicy) globalThis.LanguagePolicy.signalConfusion();
            }

            // UC-11: Check if user used a due word
            if (this._useCase === 'UC-11' && this._dueWords.length > 0) {
                this._checkWordUsage(userMessage);
            }

            try {
                // Build prompt with context
                const prompt = this._buildPrompt(userMessage, policy, options);

                // Send to AI provider
                this._setState('streaming');
                const response = await this._sendToProvider(prompt, options);

                // Add assistant response
                this._conversationHistory.push({
                    role: 'assistant',
                    content: response.text,
                    timestamp: Date.now()
                });

                // Signal success for adaptive policy
                if (globalThis.LanguagePolicy) globalThis.LanguagePolicy.signalSuccess();

                let parsedResponse = {
                    tutorResponse: response.text,
                    tutorTranslation: '',
                    completedIndexes: [],
                    suggestions: []
                };

                if (this._scenario || this._useCase === 'UC-AGENTIC') {
                    parsedResponse = this._parseTutorOutput(response.text);
                }

                // Check objectives (scenario mode)
                if (this._scenario && this._objectives.length > 0) {
                    await this._evaluateObjectives(userMessage, parsedResponse.completedIndexes);
                }

                this._emit('message', {
                    role: 'assistant',
                    content: parsedResponse.tutorResponse,
                    translation: parsedResponse.tutorTranslation,
                    suggestions: parsedResponse.suggestions,
                    completedIndexes: parsedResponse.completedIndexes,
                    policy,
                    ttsText: parsedResponse.tutorResponse
                });

                // Context compaction
                if (this._conversationHistory.length > 30) {
                    this._conversationHistory = [
                        this._conversationHistory[0],
                        { role: 'system', content: `[Compacted: ${this._conversationHistory.length - 8} messages removed]` },
                        ...this._conversationHistory.slice(-6)
                    ];
                }

                this._setState('idle');
                return {
                    success: true,
                    text: parsedResponse.tutorResponse,
                    translation: parsedResponse.tutorTranslation,
                    suggestions: parsedResponse.suggestions,
                    completedIndexes: parsedResponse.completedIndexes,
                    policy
                };

            } catch (error) {
                this._emit('error', { message: error.message });
                this._setState('idle');
                return { success: false, error: error.message };
            } finally {
                this._abortController = null;
            }
        }

        /**
         * End current session and save to Learning Memory
         */
        async endSession() {
            if (!this._sessionId) return;

            // Save session summary
            if (globalThis.LearningMemory) {
                try {
                    const summary = `🎧 Copilot ${this._useCase || 'chat'}: ${this._turnCount} turns, ${this._correctCount} correct`;
                    await globalThis.LearningMemory.writeDaily(summary);
                } catch (e) { /* ignore */ }
            }

            // UC-11: Grade flashcards
            if (this._useCase === 'UC-11' && this._dueWords.length > 0) {
                await this._gradeFlashcards();
            }

            // Save session to storage
            try {
                const sessionData = {
                    id: this._sessionId,
                    useCase: this._useCase,
                    turnCount: this._turnCount,
                    correctCount: this._correctCount,
                    endedAt: Date.now(),
                    history: this._conversationHistory.slice(-20) // Keep last 20 turns
                };
                await chrome.storage.local.set({ [`dm_copilot_session_${this._sessionId}`]: sessionData });
            } catch (e) { /* ignore */ }

            this._emit('session-end', {
                sessionId: this._sessionId,
                turnCount: this._turnCount,
                correctCount: this._correctCount,
                objectives: this._objectives
            });

            console.log(LOG, `✅ Session ended: ${this._sessionId}`);
            this._sessionId = null;
            this._useCase = null;
            this._setState('idle');
        }

        cancel() {
            if (this._abortController) {
                this._abortController.abort();
                this._setState('idle');
                this._emit('message', { role: 'system', content: '⏹️ Đã hủy.' });
            }
        }

        // ── Private helpers ──────────────────────────────────

        _isConfusionSignal(message) {
            const m = message.toLowerCase().trim();
            return /^(không hiểu|ich verstehe nicht|huh|was\?|\?)$/.test(m) ||
                   m.length <= 2;
        }

        _checkWordUsage(message) {
            const lower = message.toLowerCase();
            const words = lower.split(/\s+/);
            if (words.length < 3) return; // Need at least 3 words

            for (const card of this._dueWords) {
                if (!this._usedWords.has(card.word) && lower.includes(card.word.toLowerCase())) {
                    this._usedWords.add(card.word);
                    this._emit('word-used', { word: card.word });
                }
            }
        }

        async _gradeFlashcards() {
            if (!globalThis.SRSEngine) return;

            for (const card of this._dueWords) {
                const quality = this._usedWords.has(card.word) ? 4 : 2; // good vs hard
                try {
                    await globalThis.SRSEngine.reviewCard(card.id, quality);
                } catch (e) {
                    console.warn(LOG, 'Failed to grade card:', card.word, e.message);
                }
            }
        }

        async _evaluateObjectives(userMessage, completedIndexes = []) {
            if (completedIndexes && completedIndexes.length > 0) {
                for (const idx of completedIndexes) {
                    if (idx >= 0 && idx < this._objectives.length && !this._objectives[idx].completed) {
                        this._objectives[idx].completed = true;
                        this._emit('objective-completed', { index: idx, text: this._objectives[idx].text });
                    }
                }
                return;
            }

            // Simple keyword-based objective checking (can be enhanced with AI)
            for (let i = 0; i < this._objectives.length; i++) {
                if (this._objectives[i].completed) continue;

                // Basic heuristic: check if user message relates to objective
                const objText = this._objectives[i].text.toLowerCase();
                const msgLower = userMessage.toLowerCase();

                // Extract key nouns from objective
                const keywords = objText.split(/\s+/).filter(w => w.length > 4);
                const matches = keywords.filter(k => msgLower.includes(k));

                if (matches.length >= Math.ceil(keywords.length * 0.3)) {
                    this._objectives[i].completed = true;
                    this._emit('objective-completed', { index: i, text: this._objectives[i].text });
                }
            }
        }

        _parseTutorOutput(text) {
            const responseMatch = text.match(/\[TUTOR_RESPONSE\]\s*([\s\S]*?)(?=\[TUTOR_TRANSLATION\]|\[OBJECTIVES_STATUS\]|\[SUGGESTIONS\]|$)/i);
            const translationMatch = text.match(/\[TUTOR_TRANSLATION\]\s*([\s\S]*?)(?=\[TUTOR_RESPONSE\]|\[OBJECTIVES_STATUS\]|\[SUGGESTIONS\]|$)/i);
            const statusMatch = text.match(/\[OBJECTIVES_STATUS\]\s*([\s\S]*?)(?=\[TUTOR_RESPONSE\]|\[TUTOR_TRANSLATION\]|\[SUGGESTIONS\]|$)/i);
            const suggestionsMatch = text.match(/\[SUGGESTIONS\]\s*([\s\S]*?)$/i);

            const tutorResponse = responseMatch ? responseMatch[1].trim() : '';
            const tutorTranslation = translationMatch ? translationMatch[1].trim() : '';
            const statusText = statusMatch ? statusMatch[1].trim() : '';
            const completedIndexes = statusText ? statusText.split(',').map(x => parseInt(x.trim())).filter(x => !isNaN(x)) : [];

            const suggestions = [];
            if (suggestionsMatch) {
                const lines = suggestionsMatch[1].trim().split('\n');
                for (const line of lines) {
                    const cleanLine = line.replace(/^-\s*/, '').trim();
                    if (!cleanLine) continue;
                    const parts = cleanLine.split('|');
                    suggestions.push({
                        german: parts[0] ? parts[0].trim() : '',
                        vietnamese: parts[1] ? parts[1].trim() : '',
                        phonetic: parts[2] ? parts[2].trim() : ''
                    });
                }
            }

            return {
                tutorResponse: tutorResponse || text,
                tutorTranslation: tutorTranslation,
                completedIndexes,
                suggestions
            };
        }

        _buildPrompt(userMessage, policy, options) {
            let systemPrompt = '';
            const cefrLevel = options.cefrLevel || 'A1';

            // UC-AGENTIC: Use dedicated agentic prompt
            if (this._useCase === 'UC-AGENTIC' && globalThis.CopilotPrompts) {
                const isFirstTurn = this._turnCount <= 1;
                if (isFirstTurn) {
                    // First turn: generate initial question from page context
                    const agenticPrompt = globalThis.CopilotPrompts.agenticTutorPrompt(
                        this._pageContext, cefrLevel, policy.renderMode
                    );
                    return {
                        system: agenticPrompt.system,
                        user: agenticPrompt.user,
                        history: []
                    };
                } else {
                    // Follow-up turns: evaluate answer + ask next question
                    const agenticPrompt = globalThis.CopilotPrompts.agenticTutorPrompt(
                        this._pageContext, cefrLevel, policy.renderMode
                    );
                    const enrichedMessage = globalThis.CopilotPrompts.agenticCorrectionWrapper(
                        userMessage, cefrLevel, policy.renderMode
                    );
                    return {
                        system: agenticPrompt.system,
                        user: enrichedMessage,
                        history: this._conversationHistory.slice(-8)
                    };
                }
            }

            if (globalThis.CopilotPrompts) {
                systemPrompt = globalThis.CopilotPrompts.buildSystemPrompt({
                    cefrLevel,
                    renderMode: policy.renderMode,
                    learningContext: options.learningContext || ''
                });
            }

            // Add page context if available
            if (this._pageContext) {
                systemPrompt += `\n\n[PAGE CONTEXT]\nTitle: ${this._pageContext.title || ''}\nContent: ${(this._pageContext.body || '').substring(0, 3000)}`;
            }

            // Add scenario context
            if (this._scenario) {
                systemPrompt += `\n\n[SCENARIO]\nRole: ${this._scenario.ai_role}\nSetting: ${this._scenario.setting}\nObjectives: ${this._objectives.map((o, i) => `${o.completed ? '✅' : '⬜'} ${o.text}`).join(', ')}`;
                systemPrompt += `\n\n[OUTPUT FORMAT RULE]\nBạn BẮT BUỘC phải định dạng câu trả lời của mình theo đúng cấu trúc sau (không viết thêm lời giải thích nào khác ở ngoài):\n[TUTOR_RESPONSE]\n(Lời thoại tiếng Đức của bạn đóng vai ${this._scenario.ai_role})\n[TUTOR_TRANSLATION]\n(Bản dịch tiếng Việt của lời thoại trên)\n[OBJECTIVES_STATUS]\n(Danh sách số index mục tiêu đã được người dùng hoàn thành trong lượt này, ví dụ: 0, 1. Nếu không có hoặc chưa hoàn thành thêm mục tiêu nào thì để trống)\n[SUGGESTIONS]\n- (Câu gợi ý tiếng Đức 1 cho người học trả lời) | (Bản dịch tiếng Việt 1)\n- (Câu gợi ý tiếng Đức 2) | (Bản dịch tiếng Việt 2)\n- (Câu gợi ý tiếng Đức 3) | (Bản dịch tiếng Việt 3)`;
            }

            // Wrap user message with correction instruction
            let enrichedMessage = userMessage;
            if (globalThis.CopilotPrompts && policy.renderMode !== 'role_play') {
                enrichedMessage = globalThis.CopilotPrompts.correctionWrapper(userMessage, cefrLevel, policy.renderMode);
            }

            return {
                system: systemPrompt,
                user: enrichedMessage,
                history: this._conversationHistory.slice(-8)
            };
        }

        async _sendToProvider(prompt, options = {}) {
            const fullPrompt = prompt.system
                ? `${prompt.system}\n\n---\n\n${prompt.history.map(h => `${h.role}: ${h.content}`).join('\n')}\n\nUser: ${prompt.user}`
                : prompt.user;

            const data = {
                prompt: fullPrompt,
                purpose: 'copilot',
                conversationHistory: prompt.history.slice(-6)
            };

            // Call handleGeminiChat directly (we're already in the Service Worker context)
            if (typeof globalThis.handleGeminiChat === 'function') {
                const resp = await globalThis.handleGeminiChat(data);
                if (resp?.success) {
                    return { text: resp.response || resp.text || '' };
                } else {
                    throw new Error(resp?.error || 'AI không phản hồi');
                }
            }

            // Fallback: try chrome.runtime.sendMessage (if running outside SW)
            return new Promise((resolve, reject) => {
                chrome.runtime.sendMessage({
                    type: 'GEMINI_CHAT',
                    data
                }, (resp) => {
                    if (chrome.runtime.lastError) {
                        reject(new Error(chrome.runtime.lastError.message));
                    } else if (resp?.success) {
                        resolve({ text: resp.response || resp.text || '' });
                    } else {
                        reject(new Error(resp?.error || 'AI không phản hồi'));
                    }
                });
            });
        }
    }

    // Singleton
    const copilotOrchestrator = new CopilotOrchestrator();

    if (typeof window !== 'undefined') window.CopilotOrchestrator = copilotOrchestrator;
    if (typeof globalThis !== 'undefined') globalThis.CopilotOrchestrator = globalThis.CopilotOrchestrator || copilotOrchestrator;

    console.log(LOG, '✅ Copilot Orchestrator loaded');

})(typeof window !== 'undefined' ? window : globalThis);
