/**
 * DeutschMeister — Copilot Overlay (Content Script)
 * ====================================================
 * FAB long-press → "💬 Practice" menu entry → opens Copilot panel on page.
 * Chat UI with bilingual TTS, continuous STT, use-case selection.
 * 🤖 Agentic Mode: auto-read page, auto-question, auto-speak, auto-listen.
 */

(function () {
    'use strict';

    const LOG = '[DM-Copilot-Overlay]';
    let panelOpen = false;
    let panelEl = null;
    let messagesEl = null;
    let inputEl = null;
    let isListening = false;
    let currentUseCase = null;
    let pageSnapshot = null;
    let agenticMode = true; // Default ON for agentic behavior
    let agenticLoopActive = false;
    let ttsTimeoutId = null;
    let sttLang = 'de-DE'; // Default STT input language

    // ========================================================================
    // PANEL CREATION
    // ========================================================================

    function createCopilotPanel() {
        if (document.getElementById('dm-copilot-panel')) return;

        const panel = document.createElement('div');
        panel.id = 'dm-copilot-panel';
        panel.className = 'dm-copilot-panel';
        panel.innerHTML = `
            <div class="dm-copilot-header">
                <div class="dm-copilot-title">
                    🎧 <span>Conversation Copilot</span>
                    <span class="dm-copilot-status" id="dm-copilot-status">Ready</span>
                </div>
                <div class="dm-copilot-actions">
                    <button class="dm-copilot-btn active" id="dm-copilot-agentic-btn" title="Agentic Mode: AI chủ động hỏi & nói">🤖 Auto</button>
                    <button class="dm-copilot-btn" id="dm-copilot-mode-btn" title="Language mode">🌐 Adaptive</button>
                    <button class="dm-copilot-btn danger" id="dm-copilot-stop">Stop</button>
                    <button class="dm-copilot-btn" id="dm-copilot-close">✕</button>
                </div>
            </div>
            <div class="dm-copilot-body" id="dm-copilot-messages" role="log" aria-live="polite"></div>
            <div class="dm-copilot-objectives" id="dm-copilot-objectives" style="display:none">
                <h4>🎯 Objectives</h4>
                <div id="dm-copilot-obj-list"></div>
            </div>
            <div class="dm-copilot-suggestions" id="dm-copilot-suggestions" style="display:none"></div>
            <div class="dm-copilot-footer">
                <div class="dm-copilot-toolbar" id="dm-copilot-toolbar">
                    <button class="dm-copilot-chip" data-uc="UC-01">📖 Đọc hiểu</button>
                    <button class="dm-copilot-chip" data-uc="UC-02">📝 Từ vựng</button>
                    <button class="dm-copilot-chip" data-uc="UC-03">🔤 Ngữ pháp</button>
                    <button class="dm-copilot-chip" data-uc="UC-04">✍️ Tóm tắt</button>
                    <button class="dm-copilot-chip" data-uc="UC-05">💬 Thảo luận</button>
                    <button class="dm-copilot-chip" data-uc="UC-07">👂 Nghe chép</button>
                    <button class="dm-copilot-chip" data-uc="UC-08">🔄 Dịch</button>
                    <button class="dm-copilot-chip" data-uc="UC-11">🃏 Flashcard</button>
                </div>
                <textarea class="dm-copilot-input" id="dm-copilot-input" 
                    placeholder="Nói hoặc gõ tiếng Đức... (Enter gửi)" rows="1"></textarea>
                <div class="dm-copilot-toolbar">
                    <button class="dm-copilot-btn" id="dm-copilot-stt-lang" title="Chuyển ngôn ngữ STT (Đức/Việt)">🇩🇪 DE</button>
                    <button class="dm-copilot-btn" id="dm-copilot-mic" title="Alt+M: Nói">🎤 Talk</button>
                    <button class="dm-copilot-btn primary" id="dm-copilot-send">Gửi</button>
                    <span class="dm-copilot-mode" id="dm-copilot-lang-indicator">🇩🇪 de + 🇻🇳 vi</span>
                </div>
            </div>
        `;

        document.body.appendChild(panel);
        panelEl = panel;
        messagesEl = panel.querySelector('#dm-copilot-messages');
        inputEl = panel.querySelector('#dm-copilot-input');

        // Event handlers
        panel.querySelector('#dm-copilot-close').addEventListener('click', closeCopilot);
        panel.querySelector('#dm-copilot-stop').addEventListener('click', stopAll);
        panel.querySelector('#dm-copilot-send').addEventListener('click', sendMessage);
        panel.querySelector('#dm-copilot-mic').addEventListener('click', toggleMic);
        panel.querySelector('#dm-copilot-stt-lang').addEventListener('click', toggleSttLang);
        panel.querySelector('#dm-copilot-agentic-btn').addEventListener('click', toggleAgenticMode);

        updateSttLangUi();

        inputEl.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                sendMessage();
            }
        });

        // Use case chips
        panel.querySelectorAll('[data-uc]').forEach(chip => {
            chip.addEventListener('click', () => {
                const uc = chip.dataset.uc;
                startUseCase(uc);
            });
        });

        // Inject suggestion chip styles
        injectAgenticStyles();

        console.log(LOG, '✅ Copilot panel created');
    }

    function injectAgenticStyles() {
        if (document.getElementById('dm-copilot-agentic-styles')) return;
        const style = document.createElement('style');
        style.id = 'dm-copilot-agentic-styles';
        style.textContent = `
            .dm-copilot-suggestions {
                display: flex;
                flex-direction: column;
                gap: 6px;
                padding: 8px 12px;
                background: rgba(30, 30, 50, 0.6);
                border-top: 1px solid rgba(102, 126, 234, 0.2);
            }
            .dm-copilot-suggestion-chip {
                display: flex;
                flex-direction: column;
                gap: 2px;
                padding: 8px 12px;
                border: 1px solid rgba(102, 126, 234, 0.3);
                border-radius: 10px;
                background: rgba(102, 126, 234, 0.08);
                color: #e2e8f0;
                cursor: pointer;
                font-family: inherit;
                font-size: 13px;
                text-align: left;
                transition: all 0.2s ease;
            }
            .dm-copilot-suggestion-chip:hover {
                background: rgba(102, 126, 234, 0.2);
                border-color: rgba(102, 126, 234, 0.5);
                transform: translateX(4px);
            }
            .dm-copilot-suggestion-chip .de-text {
                color: #a5b4fc;
                font-weight: 500;
            }
            .dm-copilot-suggestion-chip .vi-text {
                color: #86efac;
                font-size: 11px;
                opacity: 0.8;
            }
            .dm-copilot-suggestion-chip .phonetic-text {
                color: #fbd38d; /* Warm light orange/yellow */
                font-size: 11px;
                font-style: italic;
                margin-top: 1px;
                opacity: 0.95;
            }
            .dm-copilot-btn.active {
                background: rgba(102, 126, 234, 0.3) !important;
                border-color: rgba(102, 126, 234, 0.6) !important;
                color: #a5b4fc !important;
            }
            .dm-copilot-listening-indicator {
                display: flex;
                align-items: center;
                gap: 6px;
                padding: 6px 12px;
                background: rgba(239, 68, 68, 0.1);
                border-radius: 8px;
                color: #fca5a5;
                font-size: 12px;
                animation: dm-pulse 1.5s ease-in-out infinite;
            }
            @keyframes dm-pulse {
                0%, 100% { opacity: 0.6; }
                50% { opacity: 1; }
            }
        `;
        document.head.appendChild(style);
    }

    // ========================================================================
    // AGENTIC MODE TOGGLE
    // ========================================================================

    function toggleAgenticMode() {
        agenticMode = !agenticMode;
        const btn = document.getElementById('dm-copilot-agentic-btn');
        if (btn) {
            btn.classList.toggle('active', agenticMode);
            btn.textContent = agenticMode ? '🤖 Auto' : '🤖 Manual';
        }
        if (!agenticMode) {
            agenticLoopActive = false;
            stopListening();
        }
        console.log(LOG, `Agentic mode: ${agenticMode ? 'ON' : 'OFF'}`);
    }

    // ========================================================================
    // OPEN / CLOSE
    // ========================================================================

    function openCopilot(contextText) {
        createCopilotPanel();

        // Extract page context
        if (window.PageExtractor) {
            window.PageExtractor.extractPageSnapshot().then(snapshot => {
                pageSnapshot = snapshot;
                if (snapshot) {
                    appendMessage(`📄 Đã tải nội dung: "${snapshot.title}" (${snapshot.wordCount} từ)`, 'system');
                } else {
                    appendMessage('⚠️ Trang này không có đủ nội dung tiếng Đức để luyện tập', 'system');
                }

                // 🤖 Agentic Mode: Auto-start immediately
                if (agenticMode && snapshot && snapshot.wordCount >= 30) {
                    setTimeout(() => startAgenticSession(), 300);
                }
            });
        }

        if (contextText) {
            appendMessage(`📋 Context: "${contextText.substring(0, 100)}..."`, 'system');
        }

        panelEl.classList.add('open');
        panelOpen = true;
        inputEl?.focus();

        if (!agenticMode) {
            appendMessage('Xin chào! Chọn bài tập bên dưới hoặc gõ/nói tiếng Đức để bắt đầu luyện tập. 🇩🇪', 'assistant');
        }
    }

    function closeCopilot() {
        agenticLoopActive = false;
        if (panelEl) {
            panelEl.classList.remove('open');
        }
        panelOpen = false;
        stopListening();
        hideSuggestions();

        // End session if active
        chrome.runtime.sendMessage({ type: 'COPILOT_END_SESSION' }, () => {
            void chrome.runtime?.lastError;
        });
    }

    function toggleCopilot(contextText) {
        if (panelOpen) closeCopilot();
        else openCopilot(contextText);
    }

    // ========================================================================
    // 🤖 AGENTIC SESSION
    // ========================================================================

    function startAgenticSession() {
        currentUseCase = 'UC-AGENTIC';
        agenticLoopActive = true;

        // Hide manual use-case toolbar
        const toolbar = document.getElementById('dm-copilot-toolbar');
        if (toolbar) toolbar.style.display = 'none';

        appendMessage('🤖 Chế độ Agentic — AI sẽ chủ động hỏi, nói và lắng nghe bạn...', 'system');
        setStatus('🤖 Đang phân tích bài báo...');

        // Start agentic session with page context
        chrome.runtime.sendMessage({
            type: 'COPILOT_START_SESSION',
            data: {
                useCase: 'UC-AGENTIC',
                pageContext: pageSnapshot ? { title: pageSnapshot.title, body: pageSnapshot.body?.substring(0, 3000) } : null
            }
        }, (response) => {
            if (chrome.runtime.lastError) {
                appendMessage('⚠️ ' + chrome.runtime.lastError.message, 'system');
                setStatus('Error');
                agenticLoopActive = false;
                return;
            }

            if (response?.agenticFirstTurn && response.success) {
                handleAgenticResponse(response);
            } else if (response?.openingMessage) {
                appendMessage(response.openingMessage, 'assistant');
            } else {
                appendMessage('⚠️ ' + (response?.error || 'Không khởi tạo được Agentic session'), 'system');
                agenticLoopActive = false;
            }
        });
    }

    /**
     * Handle AI response in agentic mode:
     * 1. Display response text
     * 2. Show suggestion chips
     * 3. Speak German text via TTS
     * 4. After TTS ends, auto-start STT
     */
    function handleAgenticResponse(response) {
        setStatus('Ready');

        // Display AI response
        if (response.text) {
            appendMessage(response.text, 'assistant');
        }

        // Show suggestion chips
        if (response.suggestions && response.suggestions.length > 0) {
            showSuggestions(response.suggestions);
        }

        // 🔊 Auto-speak bilingual text via TTS (segments automatically spoken by correct voices)
        if (agenticMode && agenticLoopActive && response.text) {
            const ttsText = response.text;

            // 🎤 Ensure microphone is STOPPED before speaking to prevent loop feedback
            stopListening();

            if (ttsText && window.TTSRouter) {
                setStatus('🔊 Đang nói...');
                window.TTSRouter.speak(ttsText, {
                    rate: 0.85,
                    onComplete: () => {
                        // Cancel fallback timeout since onComplete fired successfully
                        if (ttsTimeoutId) { clearTimeout(ttsTimeoutId); ttsTimeoutId = null; }
                        // 🎤 After TTS finishes completely, auto-start STT
                        if (agenticMode && agenticLoopActive && panelOpen) {
                            setStatus('🎤 Đang nghe bạn...');
                            startListeningAgentic();
                        }
                    }
                });

                // Fallback: only start listening after a safe long estimated duration if callback fails
                const estimatedDuration = Math.max(5000, ttsText.length * 90);
                ttsTimeoutId = setTimeout(() => {
                    if (agenticMode && agenticLoopActive && panelOpen && !isListening) {
                        setStatus('🎤 Đang nghe bạn...');
                        startListeningAgentic();
                    }
                }, estimatedDuration);
            } else {
                // No TTS available, just auto-start STT
                if (agenticMode && agenticLoopActive) {
                    setTimeout(() => startListeningAgentic(), 500);
                }
            }
        }
    }

    // ========================================================================
    // SUGGESTION CHIPS
    // ========================================================================

    function showSuggestions(suggestions) {
        const container = document.getElementById('dm-copilot-suggestions');
        if (!container) return;

        container.innerHTML = '';
        container.style.display = 'flex';

        suggestions.forEach((sug, idx) => {
            const chip = document.createElement('button');
            chip.className = 'dm-copilot-suggestion-chip';
            chip.innerHTML = `
                <span class="de-text">💬 ${sug.german || sug}</span>
                ${sug.vietnamese ? `<span class="vi-text">🇻🇳 ${sug.vietnamese}</span>` : ''}
                ${sug.phonetic ? `<span class="phonetic-text">🗣️ Pronounce: ${sug.phonetic}</span>` : ''}
            `;
            chip.addEventListener('click', () => {
                const text = sug.german || sug;
                hideSuggestions();
                stopListening(); // Stop mic if listening
                inputEl.value = text;
                sendMessage();
            });
            container.appendChild(chip);
        });

        // Scroll into view
        container.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }

    function hideSuggestions() {
        const container = document.getElementById('dm-copilot-suggestions');
        if (container) {
            container.style.display = 'none';
            container.innerHTML = '';
        }
    }

    // ========================================================================
    // MESSAGING
    // ========================================================================

    function appendMessage(text, role = 'assistant') {
        if (!messagesEl) return;
        const msg = document.createElement('div');
        msg.className = `dm-copilot-msg ${role}`;

        // Parse bilingual markers for display
        let displayText = text
            .replace(/<de>([\s\S]*?)<\/de>/g, '<span style="color:#a5b4fc">$1</span>')
            .replace(/<vi>([\s\S]*?)<\/vi>/g, '<span style="color:#86efac">🇻🇳 $1</span>')
            .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
            .replace(/\n/g, '<br>');

        msg.innerHTML = displayText;
        messagesEl.appendChild(msg);
        messagesEl.scrollTop = messagesEl.scrollHeight;
        return msg;
    }

    function setStatus(text) {
        const el = document.getElementById('dm-copilot-status');
        if (el) el.textContent = text;
    }

    function sendMessage() {
        const text = inputEl?.value?.trim();
        if (!text) return;
        inputEl.value = '';
        hideSuggestions();

        appendMessage(text, 'user');
        setStatus('Thinking...');

        // Send to background
        chrome.runtime.sendMessage({
            type: 'COPILOT_USER_TURN',
            data: {
                message: text,
                useCase: currentUseCase,
                pageContext: pageSnapshot ? { title: pageSnapshot.title, body: pageSnapshot.body?.substring(0, 3000) } : null
            }
        }, (response) => {
            if (chrome.runtime.lastError) {
                appendMessage('⚠️ ' + chrome.runtime.lastError.message, 'system');
                setStatus('Error');
                return;
            }

            setStatus('Ready');

            if (response?.success && response.text) {
                // Agentic mode: use agentic response handler
                if (agenticMode && currentUseCase === 'UC-AGENTIC') {
                    handleAgenticResponse(response);
                } else {
                    // Normal mode
                    appendMessage(response.text, 'assistant');
                    if (window.TTSRouter) {
                        window.TTSRouter.speak(response.text, { rate: 0.85 });
                    }
                }
            } else {
                appendMessage('⚠️ ' + (response?.error || 'Không nhận được phản hồi'), 'system');
            }
        });
    }

    // ========================================================================
    // USE CASE SELECTION
    // ========================================================================

    function startUseCase(uc) {
        // Guard: use cases requiring page content
        const PAGE_REQUIRED_UCS = ['UC-01', 'UC-03', 'UC-04', 'UC-07', 'UC-08'];
        if (PAGE_REQUIRED_UCS.includes(uc) && (!pageSnapshot || pageSnapshot.wordCount < 50)) {
            appendMessage(`⚠️ ${uc} cần nội dung tiếng Đức trên trang. Trang hiện tại không đủ nội dung.`, 'system');
            return;
        }

        currentUseCase = uc;
        const toolbar = document.getElementById('dm-copilot-toolbar');
        if (toolbar) toolbar.style.display = 'none'; // Hide chips after selection

        const labels = {
            'UC-01': '📖 Bắt đầu luyện đọc hiểu...',
            'UC-02': '📝 Chọn từ vựng để luyện...',
            'UC-03': '🔤 Chọn câu để phân tích ngữ pháp...',
            'UC-04': '✍️ Hãy viết tóm tắt bài báo (50-150 từ)...',
            'UC-05': '💬 Bắt đầu thảo luận...',
            'UC-07': '👂 Nghe và chép lại...',
            'UC-08': '🔄 Bắt đầu dịch qua lại...',
            'UC-11': '🃏 Luyện từ flashcard trong hội thoại...'
        };

        appendMessage(labels[uc] || `Bắt đầu ${uc}...`, 'system');

        // Start session via background
        chrome.runtime.sendMessage({
            type: 'COPILOT_START_SESSION',
            data: {
                useCase: uc,
                pageContext: pageSnapshot ? { title: pageSnapshot.title, body: pageSnapshot.body?.substring(0, 3000) } : null
            }
        }, (response) => {
            if (chrome.runtime.lastError) {
                appendMessage('⚠️ ' + chrome.runtime.lastError.message, 'system');
                currentUseCase = null;
                if (toolbar) toolbar.style.display = '';
                return;
            }
            if (response?.success === false) {
                appendMessage('⚠️ ' + (response.error || 'Không khởi tạo được session'), 'system');
                currentUseCase = null;
                if (toolbar) toolbar.style.display = '';
                return;
            }
            if (response?.openingMessage) {
                appendMessage(response.openingMessage, 'assistant');
                if (window.TTSRouter) {
                    window.TTSRouter.speak(response.openingMessage, { rate: 0.85 });
                }
            }
        });
    }

    // ========================================================================
    // STT (MICROPHONE) — Normal & Agentic
    // ========================================================================

    function toggleMic() {
        if (isListening) {
            stopListening();
        } else {
            startListening();
        }
    }

    function startListening() {
        if (!window.STTContinuous || !window.STTContinuous.isAvailable()) {
            appendMessage('⚠️ Trình duyệt không hỗ trợ STT', 'system');
            return;
        }

        const micBtn = document.getElementById('dm-copilot-mic');
        if (micBtn) {
            micBtn.classList.add('recording');
            micBtn.textContent = '⏹ Stop';
        }

        isListening = true;
        setStatus('🎙️ Đang nghe...');

        window.STTContinuous.startContinuous({
            lang: sttLang,
            silenceThresholdMs: 800,
            onInterim: (transcript) => {
                if (inputEl) inputEl.value = transcript;
            },
            onTurnFinal: (result) => {
                if (inputEl) inputEl.value = result.transcript;
                // Auto-send after VAD
                setTimeout(() => {
                    if (inputEl.value.trim()) sendMessage();
                }, 200);
            }
        });

        window.STTContinuous.on('degraded', (data) => {
            appendMessage(`⚠️ STT degraded: ${data.error}`, 'system');
            stopListening();
        });
    }

    /**
     * Agentic STT: auto-start listening with longer silence threshold,
     * auto-send when speech detected and finalized.
     */
    function startListeningAgentic() {
        if (!window.STTContinuous || !window.STTContinuous.isAvailable()) {
            // Fallback: show listening indicator but rely on text input
            appendMessage('🎤 Mic không khả dụng. Hãy gõ câu trả lời hoặc bấm gợi ý bên trên.', 'system');
            return;
        }

        if (isListening) return; // Already listening

        // Stop any active TTS playbacks immediately before listening
        if (window.TTSRouter) {
            window.TTSRouter.stop();
        }

        const micBtn = document.getElementById('dm-copilot-mic');
        if (micBtn) {
            micBtn.classList.add('recording');
            micBtn.textContent = '⏹ Stop';
        }

        isListening = true;

        window.STTContinuous.startContinuous({
            lang: sttLang,
            silenceThresholdMs: 1200, // Longer silence for agentic (give user time to think)
            onInterim: (transcript) => {
                if (inputEl) inputEl.value = transcript;
                setStatus('🎤 ' + transcript.substring(0, 30) + '...');
            },
            onTurnFinal: (result) => {
                if (inputEl) inputEl.value = result.transcript;
                stopListening();
                // Auto-send in agentic mode
                setTimeout(() => {
                    if (inputEl.value.trim()) {
                        sendMessage();
                    }
                }, 300);
            }
        });

        window.STTContinuous.on('degraded', () => {
            stopListening();
        });

        window.STTContinuous.on('stopped', (data) => {
            if (data?.reason === 'no-speech-timeout') {
                stopListening();
                setStatus('🎤 Bấm Talk hoặc chọn gợi ý để trả lời');
            }
        });
    }

    function stopListening() {
        if (window.STTContinuous) {
            window.STTContinuous.stopContinuous();
        }
        isListening = false;

        const micBtn = document.getElementById('dm-copilot-mic');
        if (micBtn) {
            micBtn.classList.remove('recording');
            micBtn.textContent = '🎤 Talk';
        }
        setStatus('Ready');
    }

    // ========================================================================
    // STOP ALL
    // ========================================================================

    function stopAll() {
        agenticLoopActive = false;
        stopListening();
        hideSuggestions();
        if (window.TTSRouter) window.TTSRouter.stop();
        setStatus('Stopped');
    }

    // ========================================================================
    // FAB MENU INTEGRATION
    // ========================================================================

    // Hook into existing FAB long-press menu
    function addCopilotToFABMenu() {
        // Wait for FAB menu to be created by overlay.js
        const observer = new MutationObserver((mutations) => {
            for (const mutation of mutations) {
                for (const node of mutation.addedNodes) {
                    if (node.id === 'dm-fab-menu') {
                        injectCopilotMenuItem(node);
                    }
                }
            }
        });
        observer.observe(document.body, { childList: true });
    }

    function injectCopilotMenuItem(menu) {
        // Check if already added
        if (menu.querySelector('[data-action="copilot"]')) return;

        const btn = document.createElement('button');
        btn.dataset.action = 'copilot';
        btn.style.cssText = `
            display: flex; align-items: center; gap: 8px; width: 100%;
            padding: 8px 12px; border: none; background: transparent;
            color: #e2e8f0; font-size: 13px; cursor: pointer;
            border-radius: 8px; font-family: inherit;
        `;
        btn.innerHTML = '<span>💬</span><span>Practice (Copilot)</span>';
        btn.addEventListener('mouseenter', () => btn.style.background = 'rgba(102,126,234,0.15)');
        btn.addEventListener('mouseleave', () => btn.style.background = 'transparent');
        btn.addEventListener('click', () => {
            menu.remove();
            openCopilot();
        });

        menu.appendChild(btn);
    }

    // ========================================================================
    // KEYBOARD SHORTCUTS
    // ========================================================================

    document.addEventListener('keydown', (e) => {
        // Alt+C: Toggle Copilot
        if (e.altKey && e.key === 'c') {
            e.preventDefault();
            toggleCopilot();
        }
        // Alt+M: Toggle mic
        if (e.altKey && e.key === 'm' && panelOpen) {
            e.preventDefault();
            toggleMic();
        }
        // Alt+S: Stop TTS
        if (e.altKey && e.key === 's' && panelOpen) {
            e.preventDefault();
            stopAll();
        }
        // Esc: Close
        if (e.key === 'Escape' && panelOpen) {
            closeCopilot();
        }
    });

    // ========================================================================
    // MESSAGE LISTENER
    // ========================================================================

    chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
        if (message.type === 'TOGGLE_COPILOT') {
            toggleCopilot(message.data?.contextText);
            sendResponse({ success: true });
        } else if (message.type === 'OPEN_COPILOT') {
            openCopilot(message.data?.contextText);
            sendResponse({ success: true });
        }
    });

    // ========================================================================
    // INIT
    // ========================================================================

    addCopilotToFABMenu();

    function toggleSttLang() {
        if (sttLang === 'de-DE') {
            sttLang = 'vi-VN';
        } else {
            sttLang = 'de-DE';
        }
        updateSttLangUi();
        
        // If actively listening, restart with the new language setting
        if (isListening) {
            stopListening();
            setTimeout(() => {
                if (agenticLoopActive) {
                    startListeningAgentic();
                } else {
                    startListening();
                }
            }, 300);
        }
    }

    function updateSttLangUi() {
        const btn = document.getElementById('dm-copilot-stt-lang');
        if (btn) {
            if (sttLang === 'de-DE') {
                btn.textContent = '🇩🇪 DE';
                btn.title = 'Ngôn ngữ STT: Tiếng Đức. Click để đổi sang Tiếng Việt';
            } else {
                btn.textContent = '🇻🇳 VI';
                btn.title = 'Ngôn ngữ STT: Tiếng Việt. Click để đổi sang Tiếng Đức';
            }
        }
    }

    // Expose for content.js
    window.DeutschMeisterCopilot = {
        open: openCopilot,
        close: closeCopilot,
        toggle: toggleCopilot,
        isOpen: () => panelOpen
    };

    console.log(LOG, '✅ Copilot Overlay loaded (Agentic Mode enabled)');

})();
