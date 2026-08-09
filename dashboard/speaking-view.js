/**
 * DeutschMeister — Speaking View Controller
 * ============================================
 * Manages the UI and logic for the Scenario Speaking Practice tab.
 * Interacts with STTEngine, CopilotOrchestrator and UserDB.
 */

(function (global) {
    'use strict';

    const LOG = '[DM-SpeakingView]';
    const $ = (sel) => document.querySelector(sel);
    const $$ = (sel) => document.querySelectorAll(sel);

    let activeSession = null;
    let currentTargetText = '';
    let isListening = false;
    let scoresList = [];
    let isTutorThinking = false;

    // ========================================================================
    // INITIALIZATION & SCENARIOS RENDERING
    // ========================================================================

    async function init() {
        showScreen('selection');
        scoresList = [];
        currentTargetText = '';
        updateTargetBar();

        if (!global.ScenarioRunner || !global.UserDB) {
            console.error(LOG, 'ScenarioRunner or UserDB not loaded');
            return;
        }

        // Get scenarios and high scores
        const scenarios = global.ScenarioRunner.getScenarios();
        let highScores = {};
        try {
            highScores = await global.UserDB.getSpeakingHighScores();
        } catch (e) {
            console.warn(LOG, 'Failed to read speaking high scores:', e.message);
        }

        renderScenariosList(scenarios, highScores);
        bindGlobalEvents();
    }

    function renderScenariosList(scenarios, highScores) {
        const container = $('#scenarios-list-container');
        if (!container) return;

        container.innerHTML = scenarios.map(s => {
            const score = highScores[s.id] !== undefined ? Math.round(highScores[s.id]) : 0;
            const levelClass = s.cefr_level.toLowerCase();

            return `
                <div class="grammar-card" style="display:flex; flex-direction:column; justify-content:space-between; align-items:flex-start; padding:20px; min-height:180px; border-radius:12px; background:rgba(255,255,255,0.03); border:1px solid rgba(255,255,255,0.06); box-shadow: 0 4px 6px -1px rgba(0,0,0,0.1);">
                    <div style="width:100%;">
                        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:10px; width:100%;">
                            <span style="font-size:11px; font-weight:700; padding:3px 8px; border-radius:12px; background:rgba(59,130,246,0.15); color:#93c5fd; text-transform:uppercase;">${s.cefr_level}</span>
                            <span style="font-size:12px; color:#10b981; font-weight:600;">🏆 Kỷ lục: ${score}%</span>
                        </div>
                        <h4 style="font-size:16px; font-weight:700; color:#ffffff; margin-bottom:6px;">${s.title}</h4>
                        <p style="font-size:12px; color:#94a3b8; line-height:1.4;">Bối cảnh: ${s.ai_role} và ${s.id === 'doctor_visit' ? 'Bệnh nhân' : 'Khách'}</p>
                    </div>
                    <button class="action-btn sp-start-btn" style="margin-top:16px; width:100%; border-radius:8px;" data-id="${s.id}">Bắt đầu</button>
                </div>
            `;
        }).join('');
    }

    function bindGlobalEvents() {
        // Prevent duplicate bindings
        const micBtn = $('#btn-sp-mic');
        if (micBtn && !micBtn.dataset.bound) {
            micBtn.dataset.bound = 'true';
            micBtn.addEventListener('click', toggleListening);
        }

        const clearBtn = $('#btn-clear-target');
        if (clearBtn && !clearBtn.dataset.bound) {
            clearBtn.dataset.bound = 'true';
            clearBtn.addEventListener('click', clearTargetText);
        }

        const endBtn = $('#btn-end-scenario');
        if (endBtn && !endBtn.dataset.bound) {
            endBtn.dataset.bound = 'true';
            endBtn.addEventListener('click', endScenario);
        }

        // Scenario selection delegation
        const scenariosContainer = $('#scenarios-list-container');
        if (scenariosContainer && !scenariosContainer.dataset.bound) {
            scenariosContainer.dataset.bound = 'true';
            scenariosContainer.addEventListener('click', (e) => {
                const startBtn = e.target.closest('.sp-start-btn');
                if (startBtn) {
                    const scenarioId = startBtn.dataset.id;
                    startScenario(scenarioId);
                }
            });
        }

        // Suggestions selection delegation
        const suggestionsList = $('#sp-suggestions-list');
        if (suggestionsList && !suggestionsList.dataset.bound) {
            suggestionsList.dataset.bound = 'true';
            suggestionsList.addEventListener('click', (e) => {
                const sugBtn = e.target.closest('.sp-suggestion-btn');
                if (sugBtn) {
                    const germanText = sugBtn.dataset.german;
                    selectSuggestion(germanText);
                }
            });
        }
    }

    // ========================================================================
    // SCENARIO LIFECYCLE
    // ========================================================================

    async function startScenario(scenarioId) {
        if (isTutorThinking) return;

        const result = global.ScenarioRunner.startSession(scenarioId);
        if (!result.success) {
            alert(result.error);
            return;
        }

        activeSession = result;
        scoresList = [];
        currentTargetText = '';
        isListening = false;
        isTutorThinking = true;

        showScreen('practice');
        renderObjectives(result.objectives);
        $('#sp-chat-messages').innerHTML = '';
        $('#sp-suggestions-list').innerHTML = '';
        setStatus('Đang khởi tạo AI Tutor...');

        // Start session on orchestrator via background proxy
        chrome.runtime.sendMessage({
            type: 'COPILOT_START_SESSION',
            data: {
                useCase: 'scenario',
                scenario: result.scenario,
                cefrLevel: result.scenario.cefr_level
            }
        }, (resp) => {
            isTutorThinking = false;
            if (resp?.success) {
                setStatus('AI Tutor sẵn sàng. Đang gửi lượt mở đầu...');
                
                // Gửi tin nhắn ẩn để AI sinh 3 câu gợi ý đầu tiên
                const startPrompt = `Bắt đầu kịch bản. Lời thoại mở đầu của bạn là: "${result.openingLine}". Hãy lặp lại lời thoại này dưới dạng [TUTOR_RESPONSE] và dịch tiếng Việt dưới dạng [TUTOR_TRANSLATION], đồng thời gợi ý 3 phương án trả lời tiếp theo cho người học dưới dạng [SUGGESTIONS] để bắt đầu.`;
                sendMessageToTutor(startPrompt, true);
            } else {
                alert('Khởi tạo AI Tutor thất bại: ' + (resp?.error || 'Không phản hồi'));
                showScreen('selection');
            }
        });
    }

    function renderObjectives(objectives) {
        const list = $('#sp-objectives-list');
        if (!list) return;

        list.innerHTML = objectives.map((o, idx) => `
            <li id="obj-${idx}" style="font-size:13px; color:#475569; display:flex; align-items:flex-start; gap:8px;">
                <span class="status-box" style="font-weight:bold; color:#cbd5e1;">⬜</span>
                <span class="text">${o.text}</span>
            </li>
        `).join('');
    }

    function updateObjectiveUI(index) {
        const item = $(`#obj-${index}`);
        if (!item) return;
        const box = item.querySelector('.status-box');
        if (box) {
            box.textContent = '✅';
            box.style.color = '#10b981';
            item.style.color = '#0f766e';
        }
    }

    // ========================================================================
    // CHAT & INTERACTIONS
    // ========================================================================

    function renderAiMessage(text, translation, suggestions) {
        const chatContainer = $('#sp-chat-messages');
        if (!chatContainer) return;

        const bubbleId = `ai-msg-${Date.now()}`;

        const div = document.createElement('div');
        div.style.display = 'flex';
        div.style.flexDirection = 'column';
        div.style.alignItems = 'flex-start';
        div.style.width = '100%';

        div.innerHTML = `
            <div style="display:flex; align-items:flex-start; gap:8px; max-width:80%;">
                <div style="width:32px; height:32px; border-radius:50%; background:#f1f5f9; display:flex; align-items:center; justify-content:center; font-size:16px; border:1px solid #cbd5e1; flex-shrink:0;">🤖</div>
                <div style="background:#f1f5f9; border:1px solid #e2e8f0; border-radius:0 12px 12px 12px; padding:12px 16px; display:flex; flex-direction:column; gap:6px;">
                    <div style="display:flex; align-items:center; gap:8px;">
                        <span class="german-text" style="font-size:14px; font-weight:600; color:#1e293b;">${text}</span>
                        <button class="speaker-btn" style="background:none; border:none; cursor:pointer; font-size:14px; padding:2px;" title="Nghe câu này">🔊</button>
                    </div>
                    ${translation ? `<div style="font-size:12px; color:#64748b; font-style:italic; border-top:1px solid #e2e8f0; padding-top:4px; margin-top:2px;">Dịch: ${translation}</div>` : ''}
                </div>
            </div>
        `;

        // Bind TTS speaker button
        const speakerBtn = div.querySelector('.speaker-btn');
        if (speakerBtn) {
            speakerBtn.addEventListener('click', () => speakText(text));
        }

        chatContainer.appendChild(div);
        chatContainer.scrollTop = chatContainer.scrollHeight;

        // Render suggestions list
        renderSuggestions(suggestions);
    }

    function renderUserMessage(text, analysis = null) {
        const chatContainer = $('#sp-chat-messages');
        if (!chatContainer) return;

        const div = document.createElement('div');
        div.style.display = 'flex';
        div.style.flexDirection = 'column';
        div.style.alignItems = 'flex-end';
        div.style.width = '100%';

        if (analysis) {
            // Enhanced pronunciation display
            div.innerHTML = `
                <div style="display:flex; align-items:flex-start; gap:8px; max-width:80%; flex-direction:row-reverse;">
                    <div style="width:32px; height:32px; border-radius:50%; background:#dbeafe; display:flex; align-items:center; justify-content:center; font-size:16px; border:1px solid #bfdbfe; flex-shrink:0;">👤</div>
                    <div style="background:#eff6ff; border:1px solid #bfdbfe; border-radius:12px 0 12px 12px; padding:12px 16px; display:flex; flex-direction:column; gap:6px; align-items:flex-end;">
                        <div style="font-size:14px; line-height:1.4; display:flex; flex-wrap:wrap; gap:2px;">
                            ${analysis.coloredHTML}
                        </div>
                        <div style="display:flex; justify-content:space-between; align-items:center; width:100%; margin-top:4px; font-size:11px; font-weight:600; color:${analysis.overallCategoryColor};">
                            <span>Phát âm: ${analysis.overallCategoryLabel} (${analysis.overallAccuracy}%)</span>
                            <button class="replay-all-btn" style="background:none; border:none; cursor:pointer; font-size:12px; color:#2563eb; text-decoration:underline; padding:2px;" title="Nghe lại bản ghi âm của bạn">🔁 Nghe lại</button>
                        </div>
                    </div>
                </div>
            `;

            // Bind click for word-replay
            div.querySelectorAll('.dm-pronunciation-word').forEach(wordEl => {
                wordEl.addEventListener('click', (e) => {
                    e.stopPropagation();
                    const index = parseInt(wordEl.dataset.wordIndex);
                    const total = div.querySelectorAll('.dm-pronunciation-word').length;
                    if (global.STTEngine && global.STTEngine.hasRecording()) {
                        global.STTEngine.replayWord(index, total);
                    }
                });
            });

            // Bind replay all audio
            const replayBtn = div.querySelector('.replay-all-btn');
            if (replayBtn) {
                replayBtn.addEventListener('click', () => {
                    if (global.STTEngine && global.STTEngine.hasRecording()) {
                        global.STTEngine.replayRecording();
                    }
                });
            }
        } else {
            // Plain text display for free speech
            div.innerHTML = `
                <div style="display:flex; align-items:flex-start; gap:8px; max-width:80%; flex-direction:row-reverse;">
                    <div style="width:32px; height:32px; border-radius:50%; background:#dbeafe; display:flex; align-items:center; justify-content:center; font-size:16px; border:1px solid #bfdbfe; flex-shrink:0;">👤</div>
                    <div style="background:#eff6ff; border:1px solid #bfdbfe; border-radius:12px 0 12px 12px; padding:12px 16px;">
                        <span style="font-size:14px; font-weight:500; color:#1e3a8a;">${text}</span>
                    </div>
                </div>
            `;
        }

        chatContainer.appendChild(div);
        chatContainer.scrollTop = chatContainer.scrollHeight;
    }

    function renderSuggestions(suggestions) {
        const container = $('#sp-suggestions-list');
        if (!container) return;

        if (!suggestions || suggestions.length === 0) {
            container.innerHTML = `<div style="font-size:12px; color:#94a3b8; font-style:italic;">Không có gợi ý nào cho lượt này.</div>`;
            return;
        }

        container.innerHTML = suggestions.map((s, idx) => `
            <button class="suggestion-badge sp-suggestion-btn" data-german="${s.german.replace(/"/g, '&quot;')}" 
                    style="display:block; text-align:left; width:100%; padding:10px 14px; background:#ffffff; border:1px solid #e2e8f0; border-radius:8px; cursor:pointer; font-family:inherit; transition: all 0.2s;">
                <div style="font-size:13px; font-weight:600; color:#1e293b;">${s.german}</div>
                <div style="font-size:11px; color:#64748b; margin-top:2px;">Nghĩa: ${s.vietnamese}</div>
            </button>
        `).join('');
    }

    function selectSuggestion(text) {
        currentTargetText = text;
        updateTargetBar();
        setStatus('Sẵn sàng luyện phát âm. Nhấn giữ hoặc nhấn nút Mic để bắt đầu nói!');
    }

    function clearTargetText() {
        currentTargetText = '';
        updateTargetBar();
        setStatus('Chọn câu gợi ý phía trên hoặc nhấn Mic để nói tự do');
    }

    function updateTargetBar() {
        const bar = $('#sp-target-bar');
        const txt = $('#sp-target-text');
        if (!bar || !txt) return;

        if (currentTargetText) {
            txt.textContent = currentTargetText;
            bar.style.display = 'flex';
        } else {
            txt.textContent = '';
            bar.style.display = 'none';
        }
    }

    // ========================================================================
    // SPEECH RECOGNITION & AI COMMUNICATION
    // ========================================================================

    function toggleListening() {
        if (isTutorThinking) return;

        if (isListening) {
            stopListening();
        } else {
            startListening();
        }
    }

    function startListening() {
        if (!global.STTEngine || !global.STTEngine.isAvailable()) {
            alert('Trình duyệt của bạn không hỗ trợ Speech Recognition.');
            return;
        }

        isListening = true;
        const btn = $('#btn-sp-mic');
        if (btn) {
            btn.style.background = '#ef4444';
            btn.style.boxShadow = '0 4px 10px rgba(239, 68, 68, 0.4)';
        }
        setStatus('🎙️ Đang ghi âm giọng nói của bạn...');

        global.STTEngine.listen({
            recordAudio: true,
            timeout: 8000,
            onStart: () => console.log(LOG, 'STT listen started'),
            onInterim: (text) => setStatus(`🎙️ Đang nghe: "${text}"`)
        }).then(result => {
            isListening = false;
            resetMicBtn();
            processSpeechResult(result.transcript);
        }).catch(err => {
            isListening = false;
            resetMicBtn();
            console.warn(LOG, 'STT failed:', err.message);
            setStatus('❌ Lỗi nhận dạng: ' + err.message + '. Thử lại.');
        });
    }

    function stopListening() {
        if (global.STTEngine && isListening) {
            global.STTEngine.stopListening();
            isListening = false;
            resetMicBtn();
            setStatus('Đã dừng ghi âm.');
        }
    }

    function resetMicBtn() {
        const btn = $('#btn-sp-mic');
        if (btn) {
            btn.style.background = '#3b82f6';
            btn.style.boxShadow = '0 4px 6px -1px rgba(59,130,246,0.4)';
        }
    }

    function processSpeechResult(transcript) {
        if (!transcript || !transcript.trim()) {
            setStatus('Không nghe thấy giọng nói của bạn. Hãy thử lại.');
            return;
        }

        setStatus('Đang phân tích phát âm...');

        if (currentTargetText) {
            // Analyze pronunciation with Target Text
            const analysis = global.STTEngine.analyzePronounciation(currentTargetText, transcript);
            renderUserMessage(transcript, analysis);
            scoresList.push(analysis.overallAccuracy);

            // Gửi câu trả lời target text (đã được bôi đen và sửa phát âm) sang AI
            sendMessageToTutor(currentTargetText);
            clearTargetText();
        } else {
            // Free speech turn
            renderUserMessage(transcript);
            sendMessageToTutor(transcript);
        }
    }

    function sendMessageToTutor(userText, isOpening = false) {
        if (isTutorThinking) return;
        isTutorThinking = true;
        setStatus('AI Tutor đang suy nghĩ và chuẩn bị phản hồi...');

        chrome.runtime.sendMessage({
            type: 'COPILOT_USER_TURN',
            data: {
                message: userText,
                cefrLevel: activeSession?.scenario?.cefr_level || 'A1'
            }
        }, (resp) => {
            isTutorThinking = false;
            if (resp?.success) {
                // Đánh dấu hoàn thành mục tiêu nếu AI chỉ định
                if (resp.completedIndexes && resp.completedIndexes.length > 0) {
                    resp.completedIndexes.forEach(idx => {
                        global.ScenarioRunner.completeObjective(idx);
                        updateObjectiveUI(idx);
                    });
                }

                // Render phản hồi của AI
                renderAiMessage(resp.text, resp.translation, resp.suggestions);

                // Đọc phát âm (TTS)
                if (!isOpening) {
                    speakText(resp.text);
                }
                
                setStatus('Chọn câu gợi ý phía trên hoặc nhấn Mic để nói tự do');
            } else {
                console.error(LOG, 'AI turn error:', resp?.error);
                setStatus('❌ AI không phản hồi: ' + (resp?.error || 'Lỗi mạng'));
            }
        });
    }

    function speakText(text) {
        chrome.runtime.sendMessage({
            type: 'DM_READER_TTS_SPEAK',
            data: {
                text: text,
                options: { rate: 0.9 }
            }
        });
    }

    // ========================================================================
    // DATABASE LOGGING & VIEW TRANSITION
    // ========================================================================

    async function endScenario() {
        if (!activeSession) return;

        stopListening();
        setStatus('Đang kết thúc kịch bản và lưu trữ dữ liệu...');

        // End session on orchestrator
        chrome.runtime.sendMessage({ type: 'COPILOT_END_SESSION' });

        // Calculate average pronunciation score
        let finalScore = 0;
        if (scoresList.length > 0) {
            const sum = scoresList.reduce((acc, cur) => acc + cur, 0);
            finalScore = Math.round(sum / scoresList.length);
        }

        // Objectives count
        const active = global.ScenarioRunner.getActiveSession();
        const completedCount = active ? active.objectives.filter(o => o.completed).length : 0;
        const totalObjectives = active ? active.objectives.length : 0;

        // Log session to IndexedDB
        if (global.UserDB) {
            try {
                await global.UserDB.logSession('speaking', {
                    scenarioId: activeSession.scenario.id,
                    score: finalScore,
                    turns: scoresList.length,
                    completedObjectivesCount: completedCount
                });
                console.log(LOG, 'Saved speaking session data.');
            } catch (e) {
                console.error(LOG, 'Failed to log session data:', e.message);
            }
        }

        global.ScenarioRunner.endSession();
        activeSession = null;

        // Show congrats message
        alert(`🎉 Kịch bản kết thúc!\n- Số lượt đã luyện nói: ${scoresList.length}\n- Điểm phát âm trung bình: ${finalScore}%\n- Mục tiêu hoàn thành: ${completedCount}/${totalObjectives}`);

        // Reload views
        init();
    }

    // ========================================================================
    // UI HELPERS
    // ========================================================================

    function showScreen(screen) {
        const sel = $('#sp-selection-screen');
        const prac = $('#sp-practice-screen');
        if (!sel || !prac) return;

        if (screen === 'selection') {
            sel.style.display = 'block';
            prac.style.display = 'none';
        } else {
            sel.style.display = 'none';
            prac.style.display = 'block';
        }
    }

    function setStatus(text) {
        const el = $('#sp-status-text');
        if (el) el.textContent = text;
    }

    // Global Exposure
    const SpeakingView = {
        init,
        startScenario,
        selectSuggestion
    };

    global.SpeakingView = SpeakingView;

})(typeof window !== 'undefined' ? window : globalThis);
