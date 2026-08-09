/**
 * DeutschMeister — Dashboard Script
 * ====================================
 * Full dashboard logic: navigation, flashcard review, grammar exercises,
 * mini games, settings management, and progress tracking.
 */

(function () {
    'use strict';

    const LOG = '[DeutschMeister-Dashboard]';
    const $ = (sel) => document.querySelector(sel);
    const $$ = (sel) => document.querySelectorAll(sel);
    const ttsTestState = {
        voices: [],
        speaking: false,
        logLines: [],
        debugRequestId: null,
        debugMode: 'idle',
        audio: null
    };

    chrome.runtime.onMessage.addListener((message) => {
        if (message?.type !== 'DM_DEBUG_TTS_EVENT') return;
        const data = message.data || {};
        if (!ttsTestState.debugRequestId || data.requestId !== ttsTestState.debugRequestId) return;

        logTts(`[Background] Event: ${data.type}${data.errorMessage ? ` | ${data.errorMessage}` : ''}`);

        if (data.type === 'start') {
            ttsTestState.speaking = true;
            ttsTestState.debugMode = 'background';
            setTtsBadge('Background TTS đang phát', 'success');
            setTtsTestStatus('Background TTS đã bắt đầu phát.');
            return;
        }

        if (data.type === 'end') {
            ttsTestState.speaking = false;
            ttsTestState.debugRequestId = null;
            ttsTestState.debugMode = 'idle';
            setTtsBadge('Background TTS phát xong', 'success');
            setTtsTestStatus('Background TTS phát xong bình thường.');
            return;
        }

        if (data.type === 'interrupted' || data.type === 'cancelled') {
            ttsTestState.speaking = false;
            ttsTestState.debugRequestId = null;
            ttsTestState.debugMode = 'idle';
            setTtsBadge('Background TTS bị dừng', 'warn');
            setTtsTestStatus(`Background TTS dừng với event: ${data.type}`);
            return;
        }

        if (data.type === 'error') {
            ttsTestState.speaking = false;
            ttsTestState.debugRequestId = null;
            ttsTestState.debugMode = 'idle';
            setTtsBadge('Background TTS lỗi', 'error');
            setTtsTestStatus(data.errorMessage || 'Background TTS lỗi không xác định.');
            void maybeFallbackToGoogleCloud('Background');
        }
    });

    // ========================================================================
    // NAVIGATION
    // ========================================================================

    $$('.nav-item').forEach(btn => {
        btn.addEventListener('click', () => switchView(btn.dataset.view));
    });

    // Bind quick actions (CSP compliant)
    $$('.quick-actions .action-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            const view = btn.getAttribute('data-view');
            if (view) switchView(view);
        });
    });

    // Bind mini games buttons (CSP compliant)
    $$('.game-card .action-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            const game = btn.getAttribute('data-start-game');
            if (game && typeof startGame === 'function') startGame(game);
        });
    });

    window.switchView = function (viewName) {
        $$('.nav-item').forEach(b => b.classList.remove('active'));
        $$('.view').forEach(v => v.classList.remove('active'));
        $(`[data-view="${viewName}"]`)?.classList.add('active');
        $(`#view-${viewName}`)?.classList.add('active');

        // Load view data
        switch (viewName) {
            case 'overview': loadOverview(); break;
            case 'flashcards': loadFlashcards(); break;
            case 'speaking': if (window.SpeakingView) window.SpeakingView.init(); break;
            case 'vocabulary': loadVocabulary(); break;
            case 'settings': loadSettings(); break;
        }
    };

    // Handle hash navigation
    const hash = window.location.hash.replace('#', '').trim();
    if (hash) switchView(hash);

    // ========================================================================
    // OVERVIEW
    // ========================================================================

    async function loadOverview() {
        if (!window.SRSEngine) return;
        const stats = await SRSEngine.getStats();

        $('#ov-total-words').textContent = stats.total;
        $('#ov-due').textContent = stats.due;
        $('#ov-accuracy').textContent = `${stats.accuracy}%`;

        // Load streak
        try {
            const data = await chrome.storage.local.get('streak');
            $('#ov-streak').textContent = data.streak || 0;
        } catch (e) { }
    }

    // ========================================================================
    // FLASHCARD REVIEW
    // ========================================================================

    let currentReviewCards = [];
    let currentCardIndex = 0;
    let isFlipped = false;
    let currentAiQuestions = [];
    let currentAiQuestionIndex = 0;
    let currentGrammarType = '';

    async function loadFlashcards() {
        if (!window.SRSEngine) return;

        currentReviewCards = await SRSEngine.getDueCards(20);
        const stats = await SRSEngine.getStats();

        // Update badge
        const badge = $('#badge-due');
        if (badge) badge.textContent = stats.due;

        if (currentReviewCards.length > 0) {
            $('#fc-review-area').style.display = 'block';
            $('#fc-empty').style.display = 'none';
            currentCardIndex = 0;
            showCard(currentReviewCards[0]);
        } else {
            $('#fc-review-area').style.display = 'none';
            $('#fc-empty').style.display = 'block';
        }

        // Load all cards table
        loadCardTable();
    }

    function showCard(card) {
        if (!card) return;
        isFlipped = false;

        $('#fc-front').style.display = 'flex';
        $('#fc-back').style.display = 'none';
        $('#fc-controls').style.display = 'none';

        $('#fc-word').textContent = card.article ? `${card.article} ${card.word}` : card.word;
        $('#fc-phonetic').textContent = card.phonetic || '';
        $('#fc-meaning').textContent = card.meaning || 'Chưa có nghĩa';
        $('#fc-example').textContent = card.example_de || '';
        $('#fc-mnemonic').textContent = card.mnemonic ? `💡 ${card.mnemonic}` : '';
        $('#fc-progress-text').textContent = `${currentCardIndex + 1}/${currentReviewCards.length}`;
    }

    // Flip card
    $('#flashcard')?.addEventListener('click', () => {
        if (!isFlipped) {
            isFlipped = true;
            $('#fc-front').style.display = 'none';
            $('#fc-back').style.display = 'flex';
            $('#fc-controls').style.display = 'flex';
        }
    });

    // Review buttons
    $$('.fc-btn').forEach(btn => {
        btn.addEventListener('click', async () => {
            const quality = parseInt(btn.dataset.quality);
            const card = currentReviewCards[currentCardIndex];
            if (!card) return;

            await SRSEngine.reviewCard(card.id, quality);

            currentCardIndex++;
            if (currentCardIndex < currentReviewCards.length) {
                showCard(currentReviewCards[currentCardIndex]);
            } else {
                // All done
                $('#fc-review-area').style.display = 'none';
                $('#fc-empty').style.display = 'block';
                $('#fc-empty .empty-text').textContent = '🎉 Đã ôn xong tất cả flashcard!';
            }
        });
    });

    async function loadCardTable() {
        const cards = await SRSEngine.loadCards();
        const table = $('#fc-table');
        if (!table) return;

        table.innerHTML = cards.map(c => {
            const statusClass = c.repetitions === 0 ? 'new' : c.interval >= 21 ? 'mature' : 'learning';
            const statusText = c.repetitions === 0 ? 'Mới' : c.interval >= 21 ? 'Thuộc' : 'Đang học';
            return `
                <div class="fc-row" data-id="${c.id}">
                    <span class="fc-r-word">${c.article || ''} ${c.word}</span>
                    <span class="fc-r-meaning">${c.meaning || '—'}</span>
                    <span class="fc-r-status" style="background:rgba(${statusClass === 'new' ? '59,130,246' : statusClass === 'mature' ? '16,185,129' : '245,158,11'},0.15);color:${statusClass === 'new' ? '#93c5fd' : statusClass === 'mature' ? '#6ee7b7' : '#fcd34d'}">${statusText}</span>
                </div>
            `;
        }).join('');
    }

    // Search
    $('#fc-search-input')?.addEventListener('input', async (e) => {
        const query = e.target.value.trim();
        if (query.length < 2) { loadCardTable(); return; }
        const results = await SRSEngine.searchCards(query);
        const table = $('#fc-table');
        if (table) {
            table.innerHTML = results.map(c => `
                <div class="fc-row">
                    <span class="fc-r-word">${c.word}</span>
                    <span class="fc-r-meaning">${c.meaning || '—'}</span>
                </div>
            `).join('');
        }
    });

    // ========================================================================
    // GRAMMAR EXERCISES
    // ========================================================================

    // Artikel exercise data
    const ARTIKEL_DATA = [
        { word: 'Haus', artikel: 'das', hint: 'building, neuter' },
        { word: 'Frau', artikel: 'die', hint: 'woman, feminine' },
        { word: 'Mann', artikel: 'der', hint: 'man, masculine' },
        { word: 'Kind', artikel: 'das', hint: 'child, neuter' },
        { word: 'Schule', artikel: 'die', hint: 'school, feminine' },
        { word: 'Buch', artikel: 'das', hint: 'book, neuter' },
        { word: 'Auto', artikel: 'das', hint: 'car, neuter' },
        { word: 'Tisch', artikel: 'der', hint: 'table, masculine' },
        { word: 'Stadt', artikel: 'die', hint: 'city, feminine' },
        { word: 'Wasser', artikel: 'das', hint: 'water, neuter' },
        { word: 'Hund', artikel: 'der', hint: 'dog, masculine' },
        { word: 'Katze', artikel: 'die', hint: 'cat, feminine' },
        { word: 'Blume', artikel: 'die', hint: 'flower, feminine' },
        { word: 'Stuhl', artikel: 'der', hint: 'chair, masculine' },
        { word: 'Fenster', artikel: 'das', hint: 'window, neuter' }
    ];

    // Konjugation exercise data
    const VERB_DATA = [
        { verb: 'sein', conjugations: { ich: 'bin', du: 'bist', er: 'ist', wir: 'sind', ihr: 'seid', sie: 'sind' } },
        { verb: 'haben', conjugations: { ich: 'habe', du: 'hast', er: 'hat', wir: 'haben', ihr: 'habt', sie: 'haben' } },
        { verb: 'machen', conjugations: { ich: 'mache', du: 'machst', er: 'macht', wir: 'machen', ihr: 'macht', sie: 'machen' } },
        { verb: 'gehen', conjugations: { ich: 'gehe', du: 'gehst', er: 'geht', wir: 'gehen', ihr: 'geht', sie: 'gehen' } },
        { verb: 'kommen', conjugations: { ich: 'komme', du: 'kommst', er: 'kommt', wir: 'kommen', ihr: 'kommt', sie: 'kommen' } }
    ];

    let exerciseScore = 0;
    let exerciseTotal = 0;

    $$('.grammar-card').forEach(card => {
        card.addEventListener('click', () => {
            const type = card.dataset.exercise;
            startGrammarExercise(type);
        });
    });

    function startGrammarExercise(type) {
        exerciseScore = 0;
        exerciseTotal = 0;
        currentGrammarType = type;
        currentAiQuestions = [];
        currentAiQuestionIndex = 0;

        const area = $('#grammar-exercise');
        area.style.display = 'block';

        // Reset check and next buttons
        $('#btn-check-answer').style.display = 'inline-block';
        $('#btn-next-exercise').style.display = 'none';

        switch (type) {
            case 'artikel': generateArtikelExercise(); break;
            case 'konjugation': generateKonjugationExercise(); break;
            default: generateAIExercise(type); break;
        }
    }

    // Event delegation for Artikel exercise
    $('#exercise-content')?.addEventListener('click', (e) => {
        const btn = e.target.closest('.artikel-btn');
        if (!btn) return;
        const correct = btn.dataset.correct;
        const index = parseInt(btn.dataset.index);
        checkArtikel(btn, correct, index);
    });

    function generateArtikelExercise() {
        const shuffled = [...ARTIKEL_DATA].sort(() => Math.random() - 0.5).slice(0, 5);
        exerciseTotal = shuffled.length;

        $('#exercise-title').textContent = '📝 Chọn Artikel đúng';
        $('#exercise-score').textContent = `${exerciseScore}/${exerciseTotal}`;

        const content = $('#exercise-content');
        content.innerHTML = shuffled.map((item, i) => `
            <div class="exercise-question" data-answer="${item.artikel}" data-index="${i}" style="margin-bottom:12px;padding:12px;background:rgba(255,255,255,0.03);border-radius:8px;border:1px solid rgba(255,255,255,0.06)">
                <span style="font-size:16px;font-weight:600">___ ${item.word}</span>
                <div style="display:flex;gap:8px;margin-top:8px">
                    <button class="artikel-btn action-btn" data-value="der" data-correct="${item.artikel}" data-index="${i}">der</button>
                    <button class="artikel-btn action-btn" data-value="die" data-correct="${item.artikel}" data-index="${i}">die</button>
                    <button class="artikel-btn action-btn" data-value="das" data-correct="${item.artikel}" data-index="${i}">das</button>
                </div>
                <div class="exercise-feedback" id="feedback-${i}" style="margin-top:6px;font-size:12px"></div>
            </div>
        `).join('');
    }

    function checkArtikel(btn, correct, index) {
        const question = btn.closest('.exercise-question');
        const buttons = question.querySelectorAll('.artikel-btn');
        buttons.forEach(b => b.disabled = true);

        const feedback = $(`#feedback-${index}`);
        if (btn.dataset.value === correct) {
            exerciseScore++;
            btn.style.background = 'rgba(16,185,129,0.3)';
            btn.style.color = '#10b981';
            feedback.innerHTML = '✅ Đúng rồi!';
            feedback.style.color = '#10b981';
        } else {
            btn.style.background = 'rgba(239,68,68,0.3)';
            btn.style.color = '#ef4444';
            const correctBtn = [...buttons].find(b => b.dataset.value === correct);
            if (correctBtn) { correctBtn.style.background = 'rgba(16,185,129,0.3)'; correctBtn.style.color = '#10b981'; }
            feedback.innerHTML = `❌ Sai! Đáp án đúng: <strong>${correct}</strong>`;
            feedback.style.color = '#ef4444';
        }

        $('#exercise-score').textContent = `${exerciseScore}/${exerciseTotal}`;
    }

    function generateKonjugationExercise() {
        const verb = VERB_DATA[Math.floor(Math.random() * VERB_DATA.length)];
        const pronouns = Object.keys(verb.conjugations);
        exerciseTotal = pronouns.length;

        $('#exercise-title').textContent = `🔄 Chia động từ: "${verb.verb}"`;
        $('#exercise-score').textContent = `${exerciseScore}/${exerciseTotal}`;

        const content = $('#exercise-content');
        content.innerHTML = pronouns.map((pronoun, i) => `
            <div class="exercise-question" style="display:flex;align-items:center;gap:10px;margin-bottom:8px;padding:8px 12px;background:rgba(255,255,255,0.03);border-radius:8px">
                <span style="min-width:40px;font-weight:600">${pronoun}</span>
                <input type="text" class="konj-input" data-answer="${verb.conjugations[pronoun]}" data-index="${i}"
                       placeholder="..." 
                       style="flex:1;padding:6px 10px;background:rgba(255,255,255,0.04);border:1px solid rgba(255,255,255,0.1);border-radius:6px;color:#e2e8f0;font-family:inherit"
                       title="Chia động từ ${verb.verb} với ${pronoun}">
                <span class="konj-feedback" id="konj-fb-${i}" style="min-width:30px"></span>
            </div>
        `).join('');
    }

    function generateAIExercise(type) {
        const content = $('#exercise-content');
        content.innerHTML = `
            <div style="text-align:center;padding:30px;color:#64748b">
                <p>🤖 Đang tạo bài tập "${type}" bằng Gemini AI...</p>
                <p style="font-size:12px;margin-top:8px">Quá trình này có thể mất vài giây...</p>
            </div>
        `;

        // Request from Gemini (via background)
        chrome.runtime.sendMessage({
            type: 'GEMINI_CHAT',
            data: {
                prompt: `Tạo 5 câu hỏi trắc nghiệm về chủ đề ngữ pháp "${type}" tiếng Đức level A1-A2 cho người Việt.
Mỗi câu hỏi phải bao gồm: câu hỏi (có dấu gạch dưới ___ chỗ trống), 3 đáp án lựa chọn, chỉ số đáp án đúng (0-indexed, từ 0 đến 2), giải thích ngữ pháp ngắn gọn bằng tiếng Việt.
Trả về duy nhất một chuỗi JSON hợp lệ theo định dạng như sau, không bọc ngoài bằng bất cứ lời giải thích nào khác ngoài JSON:
[
  {
    "question": "câu hỏi với ___",
    "options": ["Lựa chọn A", "Lựa chọn B", "Lựa chọn C"],
    "answer": 0,
    "explanation": "Giải thích tiếng Việt"
  }
]`,
                purpose: 'generate-exercise'
            }
        }, (response) => {
            if (response?.success) {
                try {
                    let cleanText = response.response.trim();
                    const jsonMatch = cleanText.match(/\[[\s\S]*\]/);
                    if (jsonMatch) {
                        cleanText = jsonMatch[0];
                    }
                    
                    const questions = JSON.parse(cleanText);
                    if (Array.isArray(questions) && questions.length > 0) {
                        currentAiQuestions = questions;
                        exerciseTotal = questions.length;
                        currentAiQuestionIndex = 0;
                        exerciseScore = 0;
                        displayCurrentAiQuestion();
                    } else {
                        throw new Error('Dữ liệu không đúng định dạng array');
                    }
                } catch (e) {
                    console.error(LOG, 'Failed to parse AI exercise:', e, response.response);
                    content.innerHTML = `
                        <p style="color:#ef4444;font-size:13px">❌ Lỗi phân tích câu hỏi từ AI. Vui lòng bấm thử lại.</p>
                        <pre style="font-size:11px;background:rgba(0,0,0,0.1);padding:8px;border-radius:4px;overflow-x:auto">${response.response}</pre>
                    `;
                }
            } else {
                content.innerHTML = `<p style="color:#f59e0b;font-size:13px">⚠️ Chưa kết nối hoặc lỗi kết nối Gemini AI. Vui lòng kiểm tra tab Cài đặt.</p>`;
            }
        });
    }

    function displayCurrentAiQuestion() {
        if (!currentAiQuestions || currentAiQuestions.length === 0) return;
        const q = currentAiQuestions[currentAiQuestionIndex];
        const content = $('#exercise-content');

        $('#exercise-title').textContent = `🤖 Ngữ pháp AI: Câu ${currentAiQuestionIndex + 1}/${exerciseTotal}`;
        $('#exercise-score').textContent = `${exerciseScore}/${exerciseTotal}`;

        content.innerHTML = `
            <div class="exercise-question" style="margin-bottom:12px;padding:16px;background:rgba(255,255,255,0.03);border-radius:12px;border:1px solid rgba(255,255,255,0.06)">
                <p style="font-size:15px;font-weight:600;margin-bottom:16px;line-height:1.5">${q.question}</p>
                <div style="display:flex;flex-direction:column;gap:8px">
                    ${q.options.map((opt, i) => `
                        <button class="ai-opt-btn action-btn" data-index="${i}"
                                style="text-align:left;padding:12px 16px;font-size:14px;border-radius:8px">${opt}</button>
                    `).join('')}
                </div>
                <div id="ai-exercise-feedback" style="margin-top:16px;font-size:13px;display:none;padding:12px;background:rgba(255,255,255,0.02);border-radius:8px;border:1px solid rgba(255,255,255,0.04)">
                    <p id="ai-fb-text" style="font-weight:600"></p>
                    <p id="ai-fb-explanation" style="margin-top:6px;color:#94a3b8;line-height:1.4"></p>
                </div>
            </div>
        `;

        const buttons = content.querySelectorAll('.ai-opt-btn');
        buttons.forEach(btn => {
            btn.addEventListener('click', () => {
                if (btn.disabled) return;
                buttons.forEach(b => b.classList.remove('active', 'primary'));
                btn.classList.add('active', 'primary');
            });
        });

        $('#btn-check-answer').style.display = 'inline-block';
        $('#btn-next-exercise').style.display = 'none';
    }

    // Bind check answer click for local and AI exercises
    $('#btn-check-answer')?.addEventListener('click', () => {
        if (currentGrammarType === 'konjugation') {
            const inputs = $$('.konj-input');
            if (inputs.length === 0) return;

            exerciseScore = 0;
            inputs.forEach(input => {
                const answer = input.dataset.answer;
                const value = input.value.trim().toLowerCase();
                const fb = $(`#konj-fb-${input.dataset.index}`);

                if (value === answer) {
                    exerciseScore++;
                    input.style.borderColor = '#10b981';
                    fb.textContent = '✅';
                } else {
                    input.style.borderColor = '#ef4444';
                    fb.textContent = `❌ ${answer}`;
                    fb.style.color = '#ef4444';
                    fb.style.fontSize = '11px';
                }
            });

            $('#exercise-score').textContent = `${exerciseScore}/${exerciseTotal}`;
        } else if (currentAiQuestions.length > 0) {
            const selectedOpt = $('#exercise-content .ai-opt-btn.active');
            if (!selectedOpt) {
                alert('Vui lòng chọn một đáp án trước!');
                return;
            }

            const buttons = $$('.ai-opt-btn');
            buttons.forEach(b => b.disabled = true);

            const q = currentAiQuestions[currentAiQuestionIndex];
            const selectedIndex = parseInt(selectedOpt.dataset.index);
            const correctIndex = parseInt(q.answer);

            const feedbackDiv = $('#ai-exercise-feedback');
            const feedbackText = $('#ai-fb-text');
            const explanationText = $('#ai-fb-explanation');

            feedbackDiv.style.display = 'block';
            explanationText.textContent = q.explanation || '';

            if (selectedIndex === correctIndex) {
                exerciseScore++;
                selectedOpt.style.background = 'rgba(16,185,129,0.3)';
                selectedOpt.style.color = '#10b981';
                feedbackText.textContent = '✅ Chính xác!';
                feedbackText.style.color = '#10b981';
            } else {
                selectedOpt.style.background = 'rgba(239,68,68,0.3)';
                selectedOpt.style.color = '#ef4444';
                buttons[correctIndex].style.background = 'rgba(16,185,129,0.3)';
                buttons[correctIndex].style.color = '#10b981';
                feedbackText.textContent = '❌ Chưa chính xác!';
                feedbackText.style.color = '#ef4444';
            }

            $('#exercise-score').textContent = `${exerciseScore}/${exerciseTotal}`;
            $('#btn-check-answer').style.display = 'none';
            $('#btn-next-exercise').style.display = 'inline-block';
        }
    });

    $('#btn-next-exercise')?.addEventListener('click', () => {
        if (currentAiQuestions.length > 0) {
            currentAiQuestionIndex++;
            if (currentAiQuestionIndex < currentAiQuestions.length) {
                displayCurrentAiQuestion();
            } else {
                const content = $('#exercise-content');
                content.innerHTML = `
                    <div style="text-align:center;padding:40px">
                        <span style="font-size:48px">${exerciseScore >= 4 ? '🎉' : exerciseScore >= 2 ? '👍' : '💪'}</span>
                        <h3 style="margin-top:12px">Hoàn thành bài tập ngữ pháp!</h3>
                        <p style="font-size:18px;margin-top:12px;font-weight:700">Điểm của bạn: ${exerciseScore}/${exerciseTotal}</p>
                        <p style="color:#94a3b8;margin-top:8px">${exerciseScore >= 4 ? 'Bạn nắm kiến thức rất vững vàng!' : 'Hãy tiếp tục cố gắng nhé!'}</p>
                        <button class="action-btn" style="margin-top:16px" id="btn-replay-grammar">🔄 Thử lại chủ đề này</button>
                    </div>
                `;
                
                $('#exercise-score').textContent = `${exerciseScore}/${exerciseTotal}`;
                $('#btn-check-answer').style.display = 'none';
                $('#btn-next-exercise').style.display = 'none';

                $('#btn-replay-grammar')?.addEventListener('click', () => {
                    startGrammarExercise(currentGrammarType);
                });
            }
        }
    });

    // ========================================================================
    // MINI GAMES

    window._memCards = [];
    window._memFlipped = [];
    window._memMatched = 0;

    window.startGame = async function (type) {
        const area = $('#game-area');
        const content = $('#game-content');
        area.style.display = 'block';

        switch (type) {
            case 'memory': startMemoryGame(content); break;
            case 'scramble': startScrambleGame(content); break;
            case 'hangman': startHangmanGame(content); break;
            case 'quiz': startQuizGame(content); break;
        }
    };

    // Event delegation for memory cards
    $('#game-content')?.addEventListener('click', (e) => {
        const btn = e.target.closest('.mem-card');
        if (btn) {
            flipMemCard(btn);
        }
    });

    function startMemoryGame(container) {
        const pairs = [
            { de: 'Haus', vi: 'Nhà' }, { de: 'Schule', vi: 'Trường' },
            { de: 'Wasser', vi: 'Nước' }, { de: 'Brot', vi: 'Bánh mì' },
            { de: 'Milch', vi: 'Sữa' }, { de: 'Hund', vi: 'Chó' }
        ];

        const cards = [];
        pairs.forEach(p => {
            cards.push({ text: p.de, pairId: p.de, lang: 'de' });
            cards.push({ text: p.vi, pairId: p.de, lang: 'vi' });
        });
        cards.sort(() => Math.random() - 0.5);

        container.innerHTML = `
            <h3 style="margin-bottom:12px">🧠 Memory Match — Nối từ Đức-Việt</h3>
            <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:8px;max-width:500px">
                ${cards.map((c, i) => `
                    <button class="mem-card action-btn" data-index="${i}" data-pair="${c.pairId}" data-lang="${c.lang}"
                            style="padding:16px;font-size:14px;min-height:60px;font-weight:600">?</button>
                `).join('')}
            </div>
            <p id="mem-status" style="margin-top:12px;font-size:13px;color:#64748b">Bấm 2 lá bài để nối cặp Đức-Việt</p>
        `;

        window._memCards = cards;
        window._memFlipped = [];
        window._memMatched = 0;
    }

    function flipMemCard(btn) {
        if (btn.classList.contains('matched') || window._memFlipped.length >= 2) return;

        const index = parseInt(btn.dataset.index);
        const card = window._memCards[index];
        btn.textContent = card.text;
        btn.style.background = card.lang === 'de' ? 'rgba(102,126,234,0.2)' : 'rgba(16,185,129,0.2)';
        window._memFlipped.push({ btn, card });

        if (window._memFlipped.length === 2) {
            const [a, b] = window._memFlipped;
            if (a.card.pairId === b.card.pairId && a.card.lang !== b.card.lang) {
                a.btn.classList.add('matched');
                b.btn.classList.add('matched');
                a.btn.style.opacity = '0.5';
                b.btn.style.opacity = '0.5';
                window._memMatched++;

                if (window._memMatched === window._memCards.length / 2) {
                    $('#mem-status').textContent = '🎉 Hoàn thành! Xuất sắc!';
                    $('#mem-status').style.color = '#10b981';
                }
                window._memFlipped = [];
            } else {
                setTimeout(() => {
                    a.btn.textContent = '?';
                    b.btn.textContent = '?';
                    a.btn.style.background = '';
                    b.btn.style.background = '';
                    window._memFlipped = [];
                }, 800);
            }
        }
    }

    // Event delegation for Mini Games
    $('#game-content')?.addEventListener('click', (e) => {
        const btn = e.target.closest('.mem-card');
        if (btn) { flipMemCard(btn); return; }

        const scrambleBtn = e.target.closest('.scramble-btn');
        if (scrambleBtn) {
            const answer = scrambleBtn.dataset.answer;
            checkScramble(answer);
            return;
        }

        const hmLetterBtn = e.target.closest('.hm-letter');
        if (hmLetterBtn) {
            const letter = hmLetterBtn.textContent.trim();
            guessLetter(letter);
            return;
        }

        const quizOptBtn = e.target.closest('.quiz-opt');
        if (quizOptBtn) {
            const selected = parseInt(quizOptBtn.dataset.index);
            const correct = parseInt(quizOptBtn.dataset.correct);
            answerQuiz(selected, correct);
            return;
        }

        const replayGameBtn = e.target.closest('.replay-game-btn');
        if (replayGameBtn) {
            const game = replayGameBtn.dataset.game;
            startGame(game);
            return;
        }
    });

    function startScrambleGame(container) {
        const words = ['SCHULE', 'WASSER', 'FENSTER', 'KUCHEN', 'FREUND', 'KINDER', 'MORGEN', 'ABEND'];
        const word = words[Math.floor(Math.random() * words.length)];
        const scrambled = word.split('').sort(() => Math.random() - 0.5).join('');

        container.innerHTML = `
            <h3 style="margin-bottom:12px">🔀 Word Scramble</h3>
            <div style="text-align:center;padding:20px">
                <div style="font-size:32px;font-weight:800;letter-spacing:8px;margin-bottom:16px;color:#a5b4fc">${scrambled}</div>
                <input type="text" id="scramble-input" placeholder="Nhập từ đúng..." 
                       style="padding:10px 16px;font-size:16px;background:rgba(255,255,255,0.04);border:1px solid rgba(255,255,255,0.1);border-radius:8px;color:#e2e8f0;text-transform:uppercase;text-align:center;width:200px;font-family:inherit"
                       title="Xếp lại chữ cái thành từ đúng">
                <br>
                <button class="action-btn scramble-btn" style="margin-top:12px" data-answer="${word}">✅ Kiểm tra</button>
                <p id="scramble-result" style="margin-top:12px;font-size:14px"></p>
            </div>
        `;
    }

    function checkScramble(answer) {
        const input = $('#scramble-input').value.trim().toUpperCase();
        const result = $('#scramble-result');
        if (input === answer) {
            result.textContent = '🎉 Đúng rồi!';
            result.style.color = '#10b981';
        } else {
            result.textContent = `❌ Sai. Đáp án: ${answer}`;
            result.style.color = '#ef4444';
        }
    }

    function startHangmanGame(container) {
        const words = [
            { word: 'LIEBE', hint: 'Tình yêu' },
            { word: 'FREUND', hint: 'Bạn bè' },
            { word: 'WASSER', hint: 'Nước' },
            { word: 'BLUME', hint: 'Hoa' },
            { word: 'SONNE', hint: 'Mặt trời' }
        ];
        const item = words[Math.floor(Math.random() * words.length)];
        window._hangmanWord = item.word;
        window._hangmanGuessed = new Set();
        window._hangmanLives = 6;

        const display = item.word.split('').map(() => '_').join(' ');
        const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÜ'.split('');

        container.innerHTML = `
            <h3 style="margin-bottom:12px">🪢 Hangman — Đoán từ</h3>
            <div style="text-align:center;padding:20px">
                <p style="font-size:13px;color:#94a3b8;margin-bottom:12px">Gợi ý: ${item.hint}</p>
                <div id="hangman-display" style="font-size:28px;font-weight:800;letter-spacing:8px;margin-bottom:16px">${display}</div>
                <p id="hangman-lives" style="margin-bottom:12px;font-size:13px">❤️ Mạng: ${window._hangmanLives}</p>
                <div style="display:flex;flex-wrap:wrap;gap:4px;justify-content:center;max-width:400px;margin:0 auto">
                    ${alphabet.map(l => `<button class="action-btn hm-letter" style="padding:6px 10px;font-size:13px;font-weight:600">${l}</button>`).join('')}
                </div>
                <p id="hangman-result" style="margin-top:12px;font-size:14px"></p>
            </div>
        `;
    }

    function guessLetter(letter) {
        if (window._hangmanGuessed.has(letter)) return;
        window._hangmanGuessed.add(letter);

        const btn = [...$$('.hm-letter')].find(b => b.textContent === letter);
        if (btn) btn.disabled = true;

        if (window._hangmanWord.includes(letter)) {
            if (btn) { btn.style.background = 'rgba(16,185,129,0.2)'; btn.style.color = '#10b981'; }
        } else {
            window._hangmanLives--;
            if (btn) { btn.style.background = 'rgba(239,68,68,0.2)'; btn.style.color = '#ef4444'; }
            $('#hangman-lives').textContent = `❤️ Mạng: ${window._hangmanLives}`;
        }

        const display = window._hangmanWord.split('').map(c => window._hangmanGuessed.has(c) ? c : '_').join(' ');
        $('#hangman-display').textContent = display;

        if (!display.includes('_')) {
            $('#hangman-result').textContent = '🎉 Bạn thắng!';
            $('#hangman-result').style.color = '#10b981';
            $$('.hm-letter').forEach(b => b.disabled = true);
        } else if (window._hangmanLives <= 0) {
            $('#hangman-result').textContent = `😢 Thua rồi! Đáp án: ${window._hangmanWord}`;
            $('#hangman-result').style.color = '#ef4444';
            $$('.hm-letter').forEach(b => b.disabled = true);
        }
    }

    let quizQuestions = [];
    let quizQIndex = 0;
    let quizScore = 0;
    let quizContainer = null;

    function startQuizGame(container) {
        quizContainer = container;
        quizQuestions = [
            { q: '"Guten Morgen" nghĩa là gì?', options: ['Chào buổi tối', 'Chào buổi sáng', 'Tạm biệt', 'Xin cảm ơn'], answer: 1 },
            { q: '"Wasser" nghĩa là gì?', options: ['Lửa', 'Đất', 'Nước', 'Gió'], answer: 2 },
            { q: '"Ich liebe dich" nghĩa là gì?', options: ['Tôi ghét bạn', 'Anh yêu em', 'Tôi xin lỗi', 'Tôi vui'], answer: 1 },
            { q: 'Artikel của "Haus" là gì?', options: ['der', 'die', 'das'], answer: 2 },
            { q: '"Danke" nghĩa là gì?', options: ['Xin lỗi', 'Cảm ơn', 'Xin chào', 'Tạm biệt'], answer: 1 }
        ];

        quizQIndex = 0;
        quizScore = 0;

        showQuizQuestion();
    }

    function showQuizQuestion() {
        if (!quizContainer || quizQIndex >= quizQuestions.length) return;
        const q = quizQuestions[quizQIndex];
        quizContainer.innerHTML = `
            <h3 style="margin-bottom:16px">❓ Quiz — Câu ${quizQIndex + 1}/${quizQuestions.length}</h3>
            <div style="padding:20px;background:rgba(255,255,255,0.03);border-radius:12px;border:1px solid rgba(255,255,255,0.06)">
                <p style="font-size:16px;font-weight:600;margin-bottom:16px">${q.q}</p>
                <div style="display:flex;flex-direction:column;gap:8px">
                    ${q.options.map((opt, i) => `
                        <button class="action-btn quiz-opt" data-index="${i}" data-correct="${q.answer}"
                                style="text-align:left;padding:12px 16px;font-size:14px">${opt}</button>
                    `).join('')}
                </div>
                <p id="quiz-feedback" style="margin-top:12px;font-size:14px"></p>
            </div>
            <p style="margin-top:12px;font-size:13px;color:#64748b">Điểm: ${quizScore}/${quizQuestions.length}</p>
        `;
    }

    function answerQuiz(selected, correct) {
        if (!quizContainer) return;
        const buttons = quizContainer.querySelectorAll('.quiz-opt');
        buttons.forEach(b => b.disabled = true);

        if (selected === correct) {
            quizScore++;
            buttons[selected].style.background = 'rgba(16,185,129,0.2)';
            buttons[selected].style.color = '#10b981';
            $('#quiz-feedback').textContent = '✅ Đúng!';
            $('#quiz-feedback').style.color = '#10b981';
        } else {
            buttons[selected].style.background = 'rgba(239,68,68,0.2)';
            buttons[selected].style.color = '#ef4444';
            buttons[correct].style.background = 'rgba(16,185,129,0.2)';
            buttons[correct].style.color = '#10b981';
            $('#quiz-feedback').textContent = '❌ Sai!';
            $('#quiz-feedback').style.color = '#ef4444';
        }

        setTimeout(() => {
            quizQIndex++;
            if (quizQIndex < quizQuestions.length) {
                showQuizQuestion();
            } else {
                quizContainer.innerHTML = `
                    <div style="text-align:center;padding:40px">
                        <span style="font-size:48px">${quizScore >= 4 ? '🎉' : quizScore >= 2 ? '👍' : '💪'}</span>
                        <h3 style="margin-top:12px">Kết quả: ${quizScore}/${quizQuestions.length}</h3>
                        <p style="color:#94a3b8;margin-top:8px">${quizScore >= 4 ? 'Xuất sắc!' : quizScore >= 2 ? 'Khá tốt!' : 'Cần luyện thêm!'}</p>
                        <button class="action-btn replay-game-btn" style="margin-top:16px" data-game="quiz">🔄 Chơi lại</button>
                    </div>
                `;
            }
        }, 1500);
    }

    // ========================================================================
    // VOCABULARY VIEW
    // ========================================================================

    async function loadVocabulary() {
        if (!window.SRSEngine) return;
        const cards = await SRSEngine.loadCards();
        const list = $('#vocab-list');
        if (!list) return;

        list.innerHTML = cards.map(c => `
            <div class="fc-row" style="flex-direction:column;align-items:flex-start;gap:4px">
                <div style="font-weight:700;font-size:14px">${c.article || ''} ${c.word}</div>
                <div style="font-size:12px;color:#a5b4fc">${c.phonetic || ''}</div>
                <div style="font-size:12px;color:#94a3b8">${c.meaning || '—'}</div>
            </div>
        `).join('');
    }

    // ========================================================================
    // SETTINGS

    async function loadSettings() {
        try {
            const settings = await chrome.storage.local.get(null);

            const autoDetect = $('#setting-auto-detect');
            if (autoDetect) autoDetect.checked = settings.autoDetect !== false;

            const showPhonetic = $('#setting-show-phonetic');
            if (showPhonetic) showPhonetic.checked = settings.showPhonetics !== false;

            const ttsRate = $('#setting-tts-rate');
            if (ttsRate) {
                ttsRate.value = settings.ttsRate || 1.0;
                $('#tts-rate-value').textContent = `${parseFloat(ttsRate.value).toFixed(1)}x`;
            }

            const cloudKey = $('#setting-google-tts-key');
            if (cloudKey) cloudKey.value = settings.googleCloudTtsApiKey || '';

            const cloudVoice = $('#setting-google-tts-voice');
            if (cloudVoice) cloudVoice.value = settings.googleCloudTtsVoiceName || 'de-DE-Neural2-B';

            const cloudFallback = $('#setting-google-tts-fallback');
            if (cloudFallback) cloudFallback.checked = settings.ttsUseGoogleCloudFallback === true;

            const openAiKey = $('#setting-openai-tts-key');
            if (openAiKey) openAiKey.value = settings.openAiApiKey || '';

            const openAiUrl = $('#setting-openai-tts-url');
            if (openAiUrl) openAiUrl.value = settings.openAiTtsUrl || 'https://api.openai.com/v1';

            const openAiVoice = $('#setting-openai-tts-voice');
            if (openAiVoice) openAiVoice.value = settings.openAiTtsVoice || 'alloy';

            const googleSearchKey = $('#setting-google-search-key');
            if (googleSearchKey) googleSearchKey.value = settings.googleSearchApiKey || '';

            const googleSearchCx = $('#setting-google-search-cx');
            if (googleSearchCx) googleSearchCx.value = settings.googleSearchCx || '';

            if (!$('#setting-tts-sample')?.value.trim()) {
                $('#setting-tts-sample').value = 'Auf deutsch. Neben Online-Kursen findet man hier praktische Informationen.';
            }

            await loadTtsVoices(settings.ttsVoiceName || '');
        } catch (e) { }

        // Check API status
        chrome.runtime.sendMessage({ type: 'GET_SETTINGS' }, (resp) => {
            const statusEl = $('#api-status-text');
            if (statusEl) statusEl.textContent = resp?.apiMode === 'cdp' ? 'CDP Mode' : resp?.apiMode === 'oauth' ? 'OAuth Mode' : 'Auto';
        });
    }

    // Settings event listeners
    $('#setting-api-mode')?.addEventListener('change', (e) => {
        chrome.runtime.sendMessage({ type: 'UPDATE_SETTINGS', data: { apiMode: e.target.value } });
    });

    $('#setting-auto-detect')?.addEventListener('change', (e) => {
        chrome.runtime.sendMessage({ type: 'UPDATE_SETTINGS', data: { autoDetect: e.target.checked } });
    });

    $('#setting-show-phonetic')?.addEventListener('change', (e) => {
        chrome.runtime.sendMessage({ type: 'UPDATE_SETTINGS', data: { showPhonetics: e.target.checked } });
    });

    $('#setting-tts-rate')?.addEventListener('input', (e) => {
        const val = parseFloat(e.target.value).toFixed(1);
        $('#tts-rate-value').textContent = `${val}x`;
        chrome.runtime.sendMessage({ type: 'UPDATE_SETTINGS', data: { ttsRate: parseFloat(val) } });
    });

    $('#btn-test-api')?.addEventListener('click', () => {
        chrome.runtime.sendMessage({
            type: 'GEMINI_CHAT',
            data: { prompt: 'Nói "Xin chào" bằng tiếng Đức', purpose: 'chat' }
        }, (resp) => {
            const status = $('#api-status-text');
            if (resp?.success) {
                status.textContent = `✅ OK: ${resp.response.slice(0, 50)}`;
                status.style.color = '#10b981';
            } else {
                status.textContent = `❌ ${resp?.error || 'Lỗi kết nối'}`;
                status.style.color = '#ef4444';
            }
        });
    });

    $('#btn-auth-oauth')?.addEventListener('click', async () => {
        await chrome.storage.local.set({ apiMode: 'oauth' });
        chrome.runtime.sendMessage({ type: 'UPDATE_SETTINGS', data: { apiMode: 'oauth' } });
        chrome.tabs.create({ url: 'https://gemini.google.com/app' });
        const status = $('#api-status-text');
        if (status) {
            status.textContent = 'Đã mở Gemini để đăng nhập/session';
            status.style.color = '#a5b4fc';
        }
    });

    $('#btn-export')?.addEventListener('click', async () => {
        const data = await chrome.storage.local.get(null);
        const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `deutschmeister-backup-${new Date().toISOString().slice(0, 10)}.json`;
        a.click();
        URL.revokeObjectURL(url);
    });

    $('#btn-import')?.addEventListener('click', () => {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = 'application/json,.json';
        input.addEventListener('change', async () => {
            const file = input.files?.[0];
            if (!file) return;

            try {
                const text = await file.text();
                const parsed = JSON.parse(text);
                if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
                    throw new Error('File không đúng định dạng backup JSON');
                }

                if (!confirm('Import sẽ ghi đè các key trùng trong chrome.storage.local. Tiếp tục?')) return;

                await chrome.storage.local.set(parsed);
                alert('Import dữ liệu thành công. Trang sẽ reload để cập nhật.');
                location.reload();
            } catch (error) {
                alert(`Import thất bại: ${error.message}`);
            }
        });
        input.click();
    });

    $('#btn-reset')?.addEventListener('click', async () => {
        if (confirm('⚠️ Xóa TẤT CẢ dữ liệu học tập? Hành động này không thể hoàn tác!')) {
            await chrome.storage.local.clear();
            location.reload();
        }
    });

    $('#setting-tts-voice')?.addEventListener('change', async (e) => {
        const voiceName = e.target.value || '';
        await chrome.storage.local.set({ ttsVoiceName: voiceName });
        logTts(`Đã chọn giọng đọc: ${voiceName || 'Tự động chọn giọng Đức'}`);
    });

    $('#btn-tts-refresh')?.addEventListener('click', async () => {
        const selectedVoice = $('#setting-tts-voice')?.value || '';
        await loadTtsVoices(selectedVoice);
    });

    $('#btn-tts-stop')?.addEventListener('click', () => {
        stopTtsTest(true);
    });

    $('#btn-tts-test')?.addEventListener('click', async () => {
        await runTtsTest();
    });

    $('#btn-tts-test-bg')?.addEventListener('click', async () => {
        await runBackgroundTtsTest();
    });

    $('#btn-tts-scan')?.addEventListener('click', async () => {
        await scanWorkingGermanVoices();
    });

    $('#btn-save-google-tts')?.addEventListener('click', async () => {
        await saveGoogleCloudTtsSettings(true);
    });

    $('#btn-test-google-tts')?.addEventListener('click', async () => {
        await runGoogleCloudTtsTest();
    });

    $('#btn-save-openai-tts')?.addEventListener('click', async () => {
        await saveOpenAiTtsSettings(true);
    });

    $('#btn-test-openai-tts')?.addEventListener('click', async () => {
        await runOpenAiTtsTest();
    });

    $('#btn-save-google-search')?.addEventListener('click', async () => {
        const key = $('#setting-google-search-key').value.trim();
        const cx = $('#setting-google-search-cx').value.trim();
        await chrome.storage.local.set({ googleSearchApiKey: key, googleSearchCx: cx });
        alert('💾 Đã lưu cấu hình Google Search API thành công!');
    });

    function setTtsBadge(text, tone = 'neutral') {
        const badge = $('#tts-engine-status');
        if (!badge) return;
        badge.textContent = text;
        badge.className = 'tts-status-badge';
        if (tone !== 'neutral') badge.classList.add(tone);
    }

    function setTtsTestStatus(text) {
        const el = $('#tts-test-status');
        if (el) el.textContent = text;
    }

    function shouldUseGoogleCloudFallback() {
        return $('#setting-google-tts-fallback')?.checked === true;
    }

    function logTts(message) {
        const ts = new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
        ttsTestState.logLines.push(`[${ts}] ${message}`);
        ttsTestState.logLines = ttsTestState.logLines.slice(-18);
        const logEl = $('#tts-test-log');
        if (logEl) logEl.textContent = ttsTestState.logLines.join('\n');
    }

    function getVoiceLocalePriority(lang = '') {
        const normalized = String(lang || '').toLowerCase();
        if (normalized.startsWith('de-de')) return 0;
        if (normalized.startsWith('de-at')) return 1;
        if (normalized.startsWith('de-ch')) return 2;
        if (normalized.startsWith('de')) return 3;
        return 9;
    }

    function getVoiceVendorPriority(voiceName = '') {
        const normalized = String(voiceName || '').toLowerCase();
        if (normalized.startsWith('google ')) return 0;
        if (normalized.includes('chrome')) return 1;
        if (normalized.startsWith('microsoft ')) return 5;
        return 2;
    }

    function buildVoiceCandidateList(voices, requestedVoiceName = '') {
        const base = [...(voices || [])];
        base.sort((a, b) => {
            const aRequested = requestedVoiceName && a.voiceName === requestedVoiceName ? -100 : 0;
            const bRequested = requestedVoiceName && b.voiceName === requestedVoiceName ? -100 : 0;
            if (aRequested !== bRequested) return aRequested - bRequested;

            const localeDiff = getVoiceLocalePriority(a.lang) - getVoiceLocalePriority(b.lang);
            if (localeDiff !== 0) return localeDiff;

            const vendorDiff = getVoiceVendorPriority(a.voiceName) - getVoiceVendorPriority(b.voiceName);
            if (vendorDiff !== 0) return vendorDiff;

            return (a.voiceName || '').localeCompare(b.voiceName || '');
        });

        return base;
    }

    function loadTtsVoices(selectedVoiceName = '') {
        return new Promise((resolve) => {
            const select = $('#setting-tts-voice');
            if (!select) {
                resolve([]);
                return;
            }

            if (!chrome.tts?.getVoices) {
                select.innerHTML = '<option value="">TTS API không khả dụng</option>';
                setTtsBadge('TTS API không khả dụng', 'error');
                setTtsTestStatus('Chrome TTS API không khả dụng trong trang dashboard này.');
                logTts('chrome.tts.getVoices không khả dụng');
                resolve([]);
                return;
            }

            setTtsBadge('Đang tải giọng đọc...', 'warn');
            chrome.tts.getVoices((voices) => {
                if (chrome.runtime.lastError) {
                    const error = chrome.runtime.lastError.message;
                    select.innerHTML = '<option value="">Không đọc được danh sách giọng</option>';
                    setTtsBadge('Lỗi load giọng đọc', 'error');
                    setTtsTestStatus(error);
                    logTts(`Lỗi load voices: ${error}`);
                    resolve([]);
                    return;
                }

                const sorted = buildVoiceCandidateList(voices || [], selectedVoiceName);

                ttsTestState.voices = sorted;
                select.innerHTML = '';

                const autoOption = document.createElement('option');
                autoOption.value = '';
                autoOption.textContent = 'Tự động chọn giọng Đức';
                select.appendChild(autoOption);

                sorted.forEach((voice) => {
                    const option = document.createElement('option');
                    option.value = voice.voiceName || '';
                    option.textContent = `${voice.voiceName || 'Unknown'}${voice.lang ? ` (${voice.lang})` : ''}`;
                    select.appendChild(option);
                });

                const germanVoices = sorted.filter(v => v.lang?.toLowerCase().startsWith('de'));
                const hasSelected = sorted.some(v => v.voiceName === selectedVoiceName);
                const autoPreferredVoice = germanVoices[0]?.voiceName || '';
                select.value = hasSelected ? selectedVoiceName : autoPreferredVoice;
                $('#tts-voice-count').textContent = `${sorted.length} giọng đọc • ${germanVoices.length} giọng Đức`;

                if (germanVoices.length > 0) {
                    setTtsBadge('TTS sẵn sàng', 'success');
                    setTtsTestStatus(`Đã tải ${germanVoices.length} giọng Đức. Có thể test ngay trong trang này.`);
                    logTts(`Load voices OK: ${sorted.length} voices, ${germanVoices.length} giọng Đức.`);
                    if (!hasSelected && autoPreferredVoice) {
                        logTts(`Tự chọn voice ưu tiên: ${autoPreferredVoice}`);
                    }
                } else if (sorted.length > 0) {
                    setTtsBadge('Không thấy giọng Đức', 'warn');
                    setTtsTestStatus('Có TTS nhưng chưa thấy giọng Đức. Sẽ thử giọng mặc định của hệ thống.');
                    logTts(`Load voices OK nhưng không thấy giọng Đức. Tổng voices: ${sorted.length}.`);
                } else {
                    setTtsBadge('Không có giọng đọc', 'error');
                    setTtsTestStatus('Chrome không trả về giọng đọc nào. Kiểm tra voice hệ thống hoặc TTS engine.');
                    logTts('chrome.tts.getVoices trả về 0 voices.');
                }

                resolve(sorted);
            });
        });
    }

    function stopTtsTest(showStatus = false) {
        if (ttsTestState.debugMode === 'background') {
            chrome.runtime.sendMessage({ type: 'DM_DEBUG_TTS_STOP' }, () => {
                void chrome.runtime.lastError;
            });
        } else if (ttsTestState.audio) {
            ttsTestState.audio.pause();
            ttsTestState.audio.currentTime = 0;
            ttsTestState.audio = null;
        } else if (chrome.tts?.stop) {
            chrome.tts.stop();
        }

        ttsTestState.speaking = false;
        ttsTestState.debugRequestId = null;
        ttsTestState.debugMode = 'idle';
        if (showStatus) {
            setTtsBadge('Đã dừng TTS', 'warn');
            setTtsTestStatus('Đã dừng test TTS.');
            logTts('Đã dừng phát TTS thủ công.');
        }
    }

    async function runTtsTest() {
        const text = $('#setting-tts-sample')?.value?.trim();
        const rate = parseFloat($('#setting-tts-rate')?.value || '1');
        const voiceName = $('#setting-tts-voice')?.value || ttsTestState.voices[0]?.voiceName || '';

        if (!text) {
            setTtsBadge('Thiếu nội dung test', 'error');
            setTtsTestStatus('Nhập đoạn tiếng Đức trước khi test TTS.');
            return;
        }

        if (!chrome.tts?.speak) {
            setTtsBadge('chrome.tts không khả dụng', 'error');
            setTtsTestStatus('chrome.tts.speak không khả dụng trong dashboard.');
            logTts('chrome.tts.speak không khả dụng.');
            return;
        }

        stopTtsTest(false);
        ttsTestState.speaking = true;
        ttsTestState.debugMode = 'local';
        setTtsBadge('Đang test TTS...', 'warn');
        setTtsTestStatus('Đang gửi yêu cầu TTS...');
        logTts(`Bắt đầu test TTS | rate=${rate.toFixed(1)} | voice=${voiceName || 'auto'}`);

        try {
            chrome.tts.speak(text, {
                lang: 'de-DE',
                rate,
                enqueue: false,
                voiceName: voiceName || undefined,
                onEvent: (event) => {
                    if (event.type === 'start') {
                        setTtsBadge('TTS đang phát', 'success');
                        setTtsTestStatus('TTS đã bắt đầu phát trong extension page.');
                        logTts('Event: start');
                        return;
                    }

                    if (event.type === 'end') {
                        ttsTestState.speaking = false;
                        ttsTestState.debugMode = 'idle';
                        setTtsBadge('TTS phát xong', 'success');
                        setTtsTestStatus('TTS phát xong bình thường.');
                        logTts('Event: end');
                        return;
                    }

                    if (event.type === 'interrupted' || event.type === 'cancelled') {
                        ttsTestState.speaking = false;
                        ttsTestState.debugMode = 'idle';
                        setTtsBadge('TTS bị dừng', 'warn');
                        setTtsTestStatus(`TTS dừng với event: ${event.type}`);
                        logTts(`Event: ${event.type}`);
                        return;
                    }

                    if (event.type === 'error') {
                        ttsTestState.speaking = false;
                        ttsTestState.debugMode = 'idle';
                        setTtsBadge('TTS lỗi', 'error');
                        setTtsTestStatus(event.errorMessage || 'Chrome TTS trả về lỗi không xác định.');
                        logTts(`Event: error | ${event.errorMessage || 'unknown error'}`);
                        void maybeFallbackToGoogleCloud('Local');
                        return;
                    }

                    if (event.type === 'pause' || event.type === 'resume') {
                        logTts(`Event: ${event.type}`);
                    }
                }
            }, () => {
                if (chrome.runtime.lastError) {
                    ttsTestState.speaking = false;
                    ttsTestState.debugMode = 'idle';
                    const error = chrome.runtime.lastError.message;
                    setTtsBadge('TTS callback lỗi', 'error');
                    setTtsTestStatus(error);
                    logTts(`Callback lỗi: ${error}`);
                    void maybeFallbackToGoogleCloud('Local callback');
                    return;
                }

                logTts('Callback: speak() accepted by Chrome.');
            });
        } catch (error) {
            ttsTestState.speaking = false;
            ttsTestState.debugMode = 'idle';
            setTtsBadge('TTS exception', 'error');
            setTtsTestStatus(error.message);
            logTts(`Exception: ${error.message}`);
            void maybeFallbackToGoogleCloud('Local exception');
        }
    }

    async function runBackgroundTtsTest() {
        const text = $('#setting-tts-sample')?.value?.trim();
        const rate = parseFloat($('#setting-tts-rate')?.value || '1');
        const voiceName = $('#setting-tts-voice')?.value || '';

        if (!text) {
            setTtsBadge('Thiếu nội dung test', 'error');
            setTtsTestStatus('Nhập đoạn tiếng Đức trước khi test background TTS.');
            return;
        }

        stopTtsTest(false);
        const requestId = `dm-dashboard-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        ttsTestState.debugRequestId = requestId;
        ttsTestState.debugMode = 'background';
        setTtsBadge('Đang test qua Background...', 'warn');
        setTtsTestStatus('Đang gửi yêu cầu tới background TTS...');
        logTts(`Bắt đầu background TTS | requestId=${requestId} | rate=${rate.toFixed(1)} | voice=${voiceName || 'auto'}`);

        chrome.runtime.sendMessage({
            type: 'DM_DEBUG_TTS_SPEAK',
            data: {
                requestId,
                text,
                rate,
                voiceName,
                lang: 'de-DE'
            }
        }, (response) => {
            logTts(`[Background] Response: ${JSON.stringify(response || null)}`);
            if (chrome.runtime.lastError) {
                const error = chrome.runtime.lastError.message;
                ttsTestState.debugRequestId = null;
                ttsTestState.debugMode = 'idle';
                setTtsBadge('Background callback lỗi', 'error');
                setTtsTestStatus(error);
                logTts(`[Background] Callback lỗi: ${error}`);
                return;
            }

            if (!response?.success) {
                ttsTestState.debugRequestId = null;
                ttsTestState.debugMode = 'idle';
                setTtsBadge('Background TTS từ chối', 'error');
                setTtsTestStatus(response?.error || 'Background TTS bị từ chối.');
                void maybeFallbackToGoogleCloud('Background response');
            }
        });
    }

    async function saveGoogleCloudTtsSettings(showNotice = false) {
        const payload = {
            googleCloudTtsApiKey: $('#setting-google-tts-key')?.value?.trim() || '',
            googleCloudTtsVoiceName: $('#setting-google-tts-voice')?.value || 'de-DE-Neural2-B',
            ttsUseGoogleCloudFallback: $('#setting-google-tts-fallback')?.checked === true
        };

        await chrome.storage.local.set(payload);
        logTts(`Đã lưu Google Cloud TTS | voice=${payload.googleCloudTtsVoiceName} | fallback=${payload.ttsUseGoogleCloudFallback ? 'on' : 'off'}`);
        if (showNotice) {
            setTtsBadge('Đã lưu Cloud TTS', 'success');
            setTtsTestStatus('Đã lưu API key/voice Google Cloud TTS.');
        }
        return payload;
    }

    function playBase64Audio(audioContent, mimeType = 'audio/mpeg') {
        return new Promise((resolve, reject) => {
            try {
                if (ttsTestState.audio) {
                    ttsTestState.audio.pause();
                    ttsTestState.audio.currentTime = 0;
                }

                const audio = new Audio(`data:${mimeType};base64,${audioContent}`);
                ttsTestState.audio = audio;
                ttsTestState.debugMode = 'cloud';

                audio.onplay = () => {
                    ttsTestState.speaking = true;
                    setTtsBadge('Google Cloud đang phát', 'success');
                    setTtsTestStatus('Google Cloud TTS đã bắt đầu phát audio.');
                    logTts('[Google Cloud] Audio play');
                };

                audio.onended = () => {
                    ttsTestState.speaking = false;
                    ttsTestState.debugMode = 'idle';
                    ttsTestState.audio = null;
                    setTtsBadge('Google Cloud phát xong', 'success');
                    setTtsTestStatus('Google Cloud TTS phát xong bình thường.');
                    logTts('[Google Cloud] Audio end');
                    resolve();
                };

                audio.onerror = () => {
                    ttsTestState.speaking = false;
                    ttsTestState.debugMode = 'idle';
                    ttsTestState.audio = null;
                    const error = 'Khong the phat audio Google Cloud TTS';
                    setTtsBadge('Google Cloud audio lỗi', 'error');
                    setTtsTestStatus(error);
                    logTts(`[Google Cloud] Audio error: ${error}`);
                    reject(new Error(error));
                };

                const playPromise = audio.play();
                if (playPromise?.catch) {
                    playPromise.catch((error) => {
                        ttsTestState.speaking = false;
                        ttsTestState.debugMode = 'idle';
                        ttsTestState.audio = null;
                        setTtsBadge('Google Cloud play() lỗi', 'error');
                        setTtsTestStatus(error.message);
                        logTts(`[Google Cloud] play() lỗi: ${error.message}`);
                        reject(error);
                    });
                }
            } catch (error) {
                ttsTestState.speaking = false;
                ttsTestState.debugMode = 'idle';
                ttsTestState.audio = null;
                reject(error);
            }
        });
    }

    async function runGoogleCloudTtsTest() {
        const text = $('#setting-tts-sample')?.value?.trim();
        const rate = parseFloat($('#setting-tts-rate')?.value || '1');
        const voiceName = $('#setting-google-tts-voice')?.value || 'de-DE-Neural2-B';
        const key = $('#setting-google-tts-key')?.value?.trim() || '';

        if (!text) {
            setTtsBadge('Thiếu nội dung test', 'error');
            setTtsTestStatus('Nhập đoạn tiếng Đức trước khi test Google Cloud TTS.');
            return;
        }

        if (!key) {
            setTtsBadge('Thiếu Google API key', 'error');
            setTtsTestStatus('Nhập Google Cloud TTS API key trước khi test.');
            return;
        }

        await saveGoogleCloudTtsSettings(false);
        stopTtsTest(false);
        setTtsBadge('Đang synthesize Cloud...', 'warn');
        setTtsTestStatus('Đang gọi Google Cloud Text-to-Speech...');
        logTts(`[Google Cloud] Request | voice=${voiceName} | rate=${rate.toFixed(1)}`);

        chrome.runtime.sendMessage({
            type: 'DM_GOOGLE_TTS_SYNTHESIZE',
            data: {
                text,
                rate,
                voiceName,
                googleCloudTtsApiKey: key
            }
        }, async (response) => {
            logTts(`[Google Cloud] Response: ${JSON.stringify(response || null)}`);
            if (chrome.runtime.lastError) {
                const error = chrome.runtime.lastError.message;
                setTtsBadge('Google Cloud callback lỗi', 'error');
                setTtsTestStatus(error);
                logTts(`[Google Cloud] Callback lỗi: ${error}`);
                return;
            }

            if (!response?.success) {
                setTtsBadge('Google Cloud synth lỗi', 'error');
                setTtsTestStatus(response?.error || 'Google Cloud TTS thất bại.');
                return;
            }

            try {
                await playBase64Audio(response.audioContent, response.mimeType || 'audio/mpeg');
            } catch (error) {
                logTts(`[Google Cloud] Playback lỗi: ${error.message}`);
            }
        });
    }

    async function saveOpenAiTtsSettings(showNotice = false) {
        const payload = {
            openAiApiKey: $('#setting-openai-tts-key')?.value?.trim() || '',
            openAiTtsUrl: $('#setting-openai-tts-url')?.value?.trim() || 'https://api.openai.com/v1',
            openAiTtsVoice: $('#setting-openai-tts-voice')?.value || 'alloy'
        };

        await chrome.storage.local.set(payload);
        logTts(`Đã lưu OpenAI TTS | url=${payload.openAiTtsUrl} | voice=${payload.openAiTtsVoice}`);
        if (showNotice) {
            setTtsBadge('Đã lưu OpenAI TTS', 'success');
            setTtsTestStatus('Đã lưu API key/URL/Voice cho OpenAI TTS.');
        }
        return payload;
    }

    async function runOpenAiTtsTest() {
        const text = $('#setting-tts-sample')?.value?.trim();
        const rate = parseFloat($('#setting-tts-rate')?.value || '1');
        const voice = $('#setting-openai-tts-voice')?.value || 'alloy';
        const key = $('#setting-openai-tts-key')?.value?.trim() || '';

        if (!text) {
            setTtsBadge('Thiếu nội dung test', 'error');
            setTtsTestStatus('Nhập đoạn tiếng Đức trước khi test OpenAI TTS.');
            return;
        }

        if (!key) {
            setTtsBadge('Thiếu OpenAI API key', 'error');
            setTtsTestStatus('Nhập OpenAI API Key trước khi test.');
            return;
        }

        await saveOpenAiTtsSettings(false);
        stopTtsTest(false);
        setTtsBadge('Đang gọi OpenAI TTS...', 'warn');
        setTtsTestStatus('Đang gọi OpenAI Text-to-Speech API...');
        logTts(`[OpenAI TTS] Request | voice=${voice} | rate=${rate.toFixed(1)}`);

        chrome.runtime.sendMessage({
            type: 'DM_OPENAI_TTS_SYNTHESIZE',
            data: {
                text,
                rate,
                voice
            }
        }, async (response) => {
            logTts(`[OpenAI TTS] Response: ${JSON.stringify(response || null)}`);
            if (chrome.runtime.lastError) {
                const error = chrome.runtime.lastError.message;
                setTtsBadge('OpenAI TTS callback lỗi', 'error');
                setTtsTestStatus(error);
                logTts(`[OpenAI TTS] Callback lỗi: ${error}`);
                return;
            }

            if (!response?.success) {
                setTtsBadge('OpenAI TTS synth lỗi', 'error');
                setTtsTestStatus(response?.error || 'OpenAI TTS thất bại.');
                return;
            }

            try {
                // OpenAI returns audioContent as base64
                if (ttsTestState.audio) {
                    ttsTestState.audio.pause();
                    ttsTestState.audio.currentTime = 0;
                }
                const audio = new Audio(`data:audio/mpeg;base64,${response.audioData}`);
                ttsTestState.audio = audio;
                ttsTestState.debugMode = 'cloud'; // reuse same playing flag

                audio.onplay = () => {
                    ttsTestState.speaking = true;
                    setTtsBadge('OpenAI đang phát', 'success');
                    setTtsTestStatus('OpenAI TTS đã bắt đầu phát audio.');
                    logTts('[OpenAI TTS] Audio play');
                };

                audio.onended = () => {
                    ttsTestState.speaking = false;
                    ttsTestState.debugMode = 'idle';
                    ttsTestState.audio = null;
                    setTtsBadge('OpenAI phát xong', 'success');
                    setTtsTestStatus('OpenAI TTS phát xong bình thường.');
                    logTts('[OpenAI TTS] Audio end');
                };

                audio.onerror = () => {
                    ttsTestState.speaking = false;
                    ttsTestState.debugMode = 'idle';
                    ttsTestState.audio = null;
                    setTtsBadge('OpenAI audio lỗi', 'error');
                    setTtsTestStatus('Không thể phát audio OpenAI TTS');
                    logTts('[OpenAI TTS] Audio error');
                };

                audio.play();
            } catch (error) {
                logTts(`[OpenAI TTS] Playback lỗi: ${error.message}`);
            }
        });
    }

    function testVoiceOnce(voice, text = 'Guten Tag. DeutschMeister testet diese Stimme.') {
        return new Promise((resolve) => {
            let settled = false;
            const finish = (result) => {
                if (settled) return;
                settled = true;
                resolve(result);
            };

            const timeoutId = setTimeout(() => {
                finish({ success: false, error: 'timeout' });
            }, 7000);

            try {
                chrome.tts.speak(text, {
                    lang: voice.lang || 'de-DE',
                    voiceName: voice.voiceName || undefined,
                    rate: 1.0,
                    enqueue: false,
                    onEvent: (event) => {
                        if (event.type === 'end') {
                            clearTimeout(timeoutId);
                            finish({ success: true });
                        }

                        if (event.type === 'error') {
                            clearTimeout(timeoutId);
                            finish({ success: false, error: event.errorMessage || 'unknown error' });
                        }

                        if (event.type === 'interrupted' || event.type === 'cancelled') {
                            clearTimeout(timeoutId);
                            finish({ success: false, error: event.type });
                        }
                    }
                }, () => {
                    if (chrome.runtime.lastError) {
                        clearTimeout(timeoutId);
                        finish({ success: false, error: chrome.runtime.lastError.message });
                    }
                });
            } catch (error) {
                clearTimeout(timeoutId);
                finish({ success: false, error: error.message });
            }
        });
    }

    async function maybeFallbackToGoogleCloud(sourceLabel) {
        if (!shouldUseGoogleCloudFallback()) return false;
        logTts(`[${sourceLabel}] Local TTS thất bại, chuyển sang Google Cloud fallback.`);
        await runGoogleCloudTtsTest();
        return true;
    }

    async function scanWorkingGermanVoices() {
        const selectedVoice = $('#setting-tts-voice')?.value || '';
        const voices = ttsTestState.voices.length ? ttsTestState.voices : await loadTtsVoices(selectedVoice);
        const germanVoices = buildVoiceCandidateList((voices || []).filter(v => String(v.lang || '').toLowerCase().startsWith('de')), selectedVoice);

        if (!germanVoices.length) {
            setTtsBadge('Không có voice Đức', 'error');
            setTtsTestStatus('Không tìm thấy voice Đức để quét.');
            logTts('[Scan] Không có voice Đức nào để test.');
            return;
        }

        stopTtsTest(false);
        setTtsBadge('Đang quét voice...', 'warn');
        setTtsTestStatus(`Đang quét ${germanVoices.length} voice Đức...`);
        logTts(`[Scan] Bắt đầu quét ${germanVoices.length} voice Đức.`);

        const working = [];
        const failed = [];

        for (let i = 0; i < germanVoices.length; i++) {
            const voice = germanVoices[i];
            if (chrome.tts?.stop) chrome.tts.stop();
            setTtsTestStatus(`Đang test ${i + 1}/${germanVoices.length}: ${voice.voiceName} (${voice.lang})`);
            logTts(`[Scan] Test voice ${i + 1}/${germanVoices.length}: ${voice.voiceName} (${voice.lang})`);
            const result = await testVoiceOnce(voice);

            if (result.success) {
                working.push(voice);
                logTts(`[Scan] OK: ${voice.voiceName} (${voice.lang})`);
            } else {
                failed.push({ voice, error: result.error || 'unknown error' });
                logTts(`[Scan] FAIL: ${voice.voiceName} (${voice.lang}) | ${result.error || 'unknown error'}`);
            }
        }

        ttsTestState.debugMode = 'idle';
        ttsTestState.speaking = false;

        if (working.length) {
            $('#setting-tts-voice').value = working[0].voiceName || '';
            await chrome.storage.local.set({ ttsVoiceName: working[0].voiceName || '' });
            setTtsBadge(`Scan xong: ${working.length} voice OK`, 'success');
            setTtsTestStatus(`Đã tìm thấy ${working.length} voice chạy được. Đã chọn voice đầu tiên: ${working[0].voiceName}.`);
        } else {
            setTtsBadge('Không voice nào chạy được', 'error');
            setTtsTestStatus('Không có voice Đức local nào phát thành công trên máy này. Nên dùng Google Cloud TTS fallback.');
        }
    }

    // ========================================================================
    // LOGIN / PROFILE
    // ========================================================================

    function updateSidebarUser(user) {
        if (!user) {
            $('#user-name').textContent = 'Chưa đăng nhập';
            $('#user-level').textContent = '---';
            $('#user-avatar').innerHTML = '👤';
            return;
        }
        $('#user-name').textContent = user.name || user.email;
        $('#user-level').textContent = `${user.cefrLevel || 'A1'} • ${user.streak || 0}🔥`;
        if (user.avatar) {
            $('#user-avatar').innerHTML = `<img src="${user.avatar}" alt="avatar" style="width:28px;height:28px;border-radius:50%">`;
        }
    }

    function showLoginPanel(user) {
        const loginPanel = $('#login-panel');
        const profilePanel = $('#profile-panel');
        if (!loginPanel || !profilePanel) return;

        if (user) {
            loginPanel.style.display = 'none';
            profilePanel.style.display = 'block';
            $('#profile-name').textContent = user.name || user.email;
            $('#profile-email').textContent = user.email || '';
            if (user.avatar) {
                $('#profile-avatar').innerHTML = `<img src="${user.avatar}" alt="avatar" style="width:48px;height:48px;border-radius:50%">`;
            }
            // Load stats
            chrome.runtime.sendMessage({ type: 'DM_GET_STATS' }, (resp) => {
                if (resp?.success && resp?.stats) {
                    $('#ps-words').textContent = resp.stats.totalWords || 0;
                    $('#ps-streak').textContent = `${resp.stats.streak || 0}🔥`;
                    $('#ps-sessions').textContent = resp.stats.todaySessions || 0;
                    $('#ps-flashcards').textContent = resp.stats.totalFlashcards || 0;
                }
            });
        } else {
            loginPanel.style.display = 'block';
            profilePanel.style.display = 'none';
        }
    }

    // Google login
    $('#btn-login-google')?.addEventListener('click', () => {
        chrome.runtime.sendMessage({ type: 'DM_LOGIN', data: { method: 'google' } }, (resp) => {
            if (resp?.success && resp?.user) {
                updateSidebarUser(resp.user);
                showLoginPanel(resp.user);
            } else {
                alert('Đăng nhập thất bại: ' + (resp?.error || 'Lỗi không xác định'));
            }
        });
    });

    // Local login
    $('#btn-login-local')?.addEventListener('click', () => {
        const name = $('#login-name')?.value?.trim() || 'Học viên';
        chrome.runtime.sendMessage({ type: 'DM_LOGIN', data: { method: 'local', name } }, (resp) => {
            if (resp?.success && resp?.user) {
                updateSidebarUser(resp.user);
                showLoginPanel(resp.user);
            }
        });
    });

    // Sidebar login button
    $('#btn-login-sidebar')?.addEventListener('click', () => {
        switchView('login');
    });

    // Logout
    $('#btn-logout')?.addEventListener('click', () => {
        chrome.runtime.sendMessage({ type: 'DM_LOGOUT' }, () => {
            updateSidebarUser(null);
            showLoginPanel(null);
        });
    });

    // Auto-check login status on load
    function checkLoginStatus() {
        chrome.runtime.sendMessage({ type: 'DM_GET_USER' }, (resp) => {
            if (chrome.runtime.lastError) return;
            const user = resp?.user || null;
            updateSidebarUser(user);
            showLoginPanel(user);
        });
    }

    // ========================================================================
    // INIT
    // ========================================================================

    loadOverview();
    checkLoginStatus();
    console.log(LOG, '✅ Dashboard loaded');
})();
