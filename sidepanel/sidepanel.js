/**
 * DeutschMeister — Side Panel Script
 * =====================================
 * Handles tab switching, translation input, TTS/STT controls,
 * and communication with background + content scripts.
 */

(function () {
    'use strict';

    const LOG = '[DeutschMeister-SP]';
    const $ = (sel) => document.querySelector(sel);
    const $$ = (sel) => document.querySelectorAll(sel);

    // ========================================================================
    // USER HEADER
    // ========================================================================

    (function loadUserHeader() {
        chrome.runtime.sendMessage({ type: 'DM_GET_USER' }, (resp) => {
            if (chrome.runtime.lastError) return;
            if (resp?.user) {
                const h = $('.header-left');
                if (h) {
                    const avatar = resp.user.avatar ? `<img src="${resp.user.avatar}" style="width:22px;height:22px;border-radius:50%">` : '🇩🇪';
                    h.innerHTML = `<span class="header-logo">${avatar}</span><div><h1 class="header-title" style="font-size:13px;margin:0">${resp.user.name || 'DeutschMeister'}</h1><span style="font-size:10px;color:#64748b">${resp.user.cefrLevel || 'A1'} • ${resp.user.streak || 0}🔥</span></div>`;
                }
            }
        });
    })();

    $('#btn-settings')?.addEventListener('click', () => {
        chrome.tabs.create({ url: chrome.runtime.getURL('dashboard/dashboard.html#settings') });
    });

    // ========================================================================
    // TAB SWITCHING
    // ========================================================================

    $$('.tab-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            // Deactivate all
            $$('.tab-btn').forEach(b => b.classList.remove('active'));
            $$('.tab-pane').forEach(p => p.classList.remove('active'));

            // Activate selected
            btn.classList.add('active');
            const tabId = btn.dataset.tab;
            $(`#pane-${tabId}`).classList.add('active');
        });
    });

    // ========================================================================
    // TRANSLATE TAB
    // ========================================================================

    const inputText = $('#input-text');
    const btnTranslate = $('#btn-translate');
    const btnPaste = $('#btn-paste');

    btnPaste.addEventListener('click', async () => {
        try {
            const text = await navigator.clipboard.readText();
            inputText.value = text;
        } catch (e) {
            console.warn(LOG, 'Clipboard error:', e);
        }
    });

    btnTranslate.addEventListener('click', () => {
        const text = inputText.value.trim();
        if (!text) return;
        analyzeText(text);
    });

    function analyzeText(text) {
        // 1. Phonetic analysis (local, instant)
        showPhoneticResult(text);

        // 2. Word breakdown (local, instant)
        showWordBreakdown(text);

        // 3. Translation via Gemini (async, Phase 2)
        showTranslation(text);
    }

    function showPhoneticResult(text) {
        if (!window.PhoneticMapper && !self.PhoneticMapper) {
            // Load PhoneticMapper dynamically if not available
            // In side panel context, PhoneticMapper may need to be imported
        }

        const section = $('#section-phonetic');
        const result = $('#result-phonetic');

        // Simple phonetic display
        // Note: PhoneticMapper isn't directly available in side panel context
        // We'll request phonetics from background or use embedded logic
        section.classList.remove('hidden');

        result.innerHTML = `
            <div class="original-line">🇩🇪 ${escapeHtml(text)}</div>
            <div class="phonetic-line" id="phonetic-output">Đang xử lý...</div>
        `;

        // Request phonetic conversion from background
        sendMessage({ type: 'GET_PHONETIC', text: text }, (response) => {
            if (response?.phonetic) {
                $('#phonetic-output').textContent = `🇻🇳 ${response.phonetic}`;
            } else {
                // Fallback: basic inline conversion
                $('#phonetic-output').textContent = `(Cần PhoneticMapper)`;
            }
        });
    }

    function showWordBreakdown(text) {
        const section = $('#section-words');
        const container = $('#result-words');

        const words = text.split(/\s+/).filter(w => w.length > 1);
        if (words.length === 0) return;

        section.classList.remove('hidden');
        container.innerHTML = words.map(word => `
            <div class="word-item" data-word="${escapeHtml(word)}">
                <span class="word-de">${escapeHtml(word)}</span>
                <span class="word-phonetic">...</span>
                <span class="word-vi">đang tra...</span>
                <span class="word-speak" title="Nghe">🔊</span>
            </div>
        `).join('');

        // Add click handlers
        container.querySelectorAll('.word-item').forEach(item => {
            const word = item.dataset.word;

            item.querySelector('.word-speak').addEventListener('click', (e) => {
                e.stopPropagation();
                speakWord(word);
            });

            item.addEventListener('click', () => {
                showVocabDetail(word);
            });
        });

        // Batch fetch word meanings via Codex
        fetchWordMeanings(words);
    }

    function fetchWordMeanings(words) {
        const prompt = `Dịch từng từ tiếng Đức sau sang tiếng Việt. Mỗi dòng format: TỪ = NGHĨA\n\n${words.join('\n')}`;
        sendMessage({
            type: 'GEMINI_CHAT',
            data: { prompt, purpose: 'hover-word' }
        }, (resp) => {
            if (!resp?.success || !resp?.response) return;
            const lines = resp.response.split('\n');
            for (const line of lines) {
                const match = line.match(/^(.+?)\s*[=:\–\—]\s*(.+)$/i);
                if (match) {
                    const w = match[1].trim();
                    const meaning = match[2].trim();
                    // Try exact match then case-insensitive
                    const el = document.querySelector(`.word-item[data-word="${w}"] .word-vi`) ||
                               document.querySelector(`.word-item[data-word="${w.charAt(0).toUpperCase() + w.slice(1)}"] .word-vi`);
                    if (el) el.textContent = meaning;
                }
            }
        });
    }

    function showTranslation(text) {
        const section = $('#section-translation');
        const result = $('#result-translation');

        section.classList.remove('hidden');
        result.innerHTML = `
            <div class="loading-indicator">
                <div class="spinner"></div>
                <span>Đang dịch qua Gemini AI...</span>
            </div>
        `;

        // Request translation from Gemini (via background)
        sendMessage({
            type: 'GEMINI_CHAT',
            data: {
                prompt: `Dịch câu tiếng Đức sau sang tiếng Việt. Chỉ trả về bản dịch, không giải thích thêm:\n\n"${text}"`,
                purpose: 'translate'
            }
        }, (response) => {
            if (response?.success && response.response) {
                result.innerHTML = `<div style="color:#e2e8f0;line-height:1.6">${escapeHtml(response.response)}</div>`;
            } else {
                result.innerHTML = `
                    <div style="color:#64748b;font-size:13px">
                        ⚠️ Gemini AI chưa được kết nối.<br>
                        <small>Mở tab gemini.google.com và đăng nhập, hoặc cấu hình OAuth trong cài đặt.</small>
                    </div>
                `;
            }
        });
    }

    // ========================================================================
    // GRAMMAR TAB
    // ========================================================================

    const grammarInput = $('#grammar-input');
    const btnGrammar = $('#btn-grammar');

    btnGrammar?.addEventListener('click', () => {
        const text = grammarInput?.value?.trim() || inputText?.value?.trim();
        if (!text) return;
        analyzeGrammar(text);
    });

    function analyzeGrammar(text) {
        const emptyState = $('#grammar-empty');
        const resultDiv = $('#grammar-result');

        if (emptyState) emptyState.classList.add('hidden');
        resultDiv.classList.remove('hidden');
        resultDiv.innerHTML = `<div class="loading-indicator"><div class="spinner"></div><span>Đang phân tích ngữ pháp qua AI...</span></div>`;

        sendMessage({
            type: 'GEMINI_CHAT',
            data: {
                prompt: `Phân tích ngữ pháp tiếng Đức (5 lớp) cho câu sau. Trả lời bằng tiếng Việt.\n\nCâu: "${text}"\n\nPhân tích theo 5 lớp:\n1. **Cấu trúc câu**: Loại câu, thứ tự từ\n2. **Từ vựng**: Loại từ, giống/số/cách\n3. **Ngữ pháp**: Thì, chia động từ, Kasus\n4. **Ngữ cảnh**: Mức độ trang trọng\n5. **Luyện tập**: 2 câu tương tự`,
                purpose: 'grammar'
            }
        }, (resp) => {
            if (resp?.success && resp?.response) {
                resultDiv.innerHTML = `<div style="line-height:1.7;color:#e2e8f0">${formatResponse(resp.response)}</div>`;
            } else {
                resultDiv.innerHTML = `<div style="color:#f59e0b">⚠️ ${resp?.error || 'Chưa kết nối AI'}</div>`;
            }
        });
    }

    // ========================================================================
    // VOCABULARY TAB
    // ========================================================================

    function showVocabDetail(word) {
        // Switch to vocab tab
        $$('.tab-btn').forEach(b => b.classList.remove('active'));
        $$('.tab-pane').forEach(p => p.classList.remove('active'));
        $('[data-tab="vocab"]').classList.add('active');
        $('#pane-vocab').classList.add('active');

        // Show detail
        $('#vocab-empty')?.classList.add('hidden');
        $('#vocab-page-context')?.classList.add('hidden');
        $('#vocab-detail').classList.remove('hidden');

        $('#vocab-word').textContent = word;
        $('#vocab-phonetic').textContent = '...'; // Will be filled
        $('#vocab-meaning').textContent = 'Đang tải nghĩa từ Gemini AI...';
        document.getElementById('vocab-detail-image-container')?.remove();

        // Request meaning from Gemini
        sendMessage({
            type: 'GEMINI_CHAT',
            data: {
                prompt: `Giải thích từ tiếng Đức "${word}" cho người Việt học tiếng Đức. Bao gồm: loại từ (danh từ/động từ/...), nghĩa tiếng Việt, 2 câu ví dụ. Trả lời ngắn gọn.`,
                purpose: 'vocab'
            }
        }, (response) => {
            if (response?.success && response.response) {
                $('#vocab-meaning').innerHTML = formatResponse(response.response);
            } else {
                $('#vocab-meaning').textContent = '(Chưa kết nối AI — xem hướng dẫn trong cài đặt)';
            }
        });

        // Tải ảnh minh họa từ vựng
        chrome.runtime.sendMessage({
            type: 'DM_GET_WORD_IMAGE',
            data: { word: word }
        }, (imgResp) => {
            const imgContainerId = 'vocab-detail-image-container';
            document.getElementById(imgContainerId)?.remove();

            if (imgResp?.success && imgResp?.imageUrl) {
                const imgContainer = document.createElement('div');
                imgContainer.id = imgContainerId;
                imgContainer.style.cssText = 'margin-top: 16px; margin-bottom: 16px; text-align: center; max-height: 150px; overflow: hidden; border-radius: 8px; background: rgba(255,255,255,0.05); border: 1px solid rgba(255,255,255,0.1); display: flex; align-items: center; justify-content: center;';
                imgContainer.innerHTML = `<img src="${imgResp.imageUrl}" style="max-height: 148px; max-width: 100%; object-fit: contain; border-radius: 6px;" alt="${word}">`;
                
                const meaningEl = $('#vocab-meaning');
                if (meaningEl) {
                    meaningEl.after(imgContainer);
                }
            }
        });
    }

    // Back to vocabulary list view
    $('#btn-vocab-back-list')?.addEventListener('click', () => {
        $('#vocab-detail').classList.add('hidden');
        $('#vocab-empty').classList.remove('hidden');
        if (activeSnapshot && activeSnapshot.vocabulary && activeSnapshot.vocabulary.length > 0) {
            $('#vocab-page-context').classList.remove('hidden');
        }
    });

    // Vocab action buttons
    $('#btn-speak-word')?.addEventListener('click', () => {
        const word = $('#vocab-word').textContent;
        if (word) speakWord(word);
    });

    $('#btn-save-word')?.addEventListener('click', () => {
        const word = $('#vocab-word').textContent;
        if (word) {
            sendMessage({ type: 'SAVE_FLASHCARD', data: { word, context: '' } });
            $('#btn-save-word').textContent = '✅ Đã lưu!';
            setTimeout(() => { $('#btn-save-word').textContent = '📝 Lưu flashcard'; }, 2000);
        }
    });

    // ========================================================================
    // LISTEN TAB (TTS)
    // ========================================================================

    const speedSlider = $('#speed-slider');
    const speedValue = $('#speed-value');

    speedSlider?.addEventListener('input', () => {
        speedValue.textContent = `${parseFloat(speedSlider.value).toFixed(1)}x`;
    });

    function speakWord(text, rate) {
        const utterance = new SpeechSynthesisUtterance(text);
        utterance.lang = 'de-DE';
        utterance.rate = rate || parseFloat(speedSlider?.value || 1.0);
        utterance.pitch = 1.0;
        speechSynthesis.speak(utterance);
    }

    $('#btn-listen-word')?.addEventListener('click', () => {
        const word = inputText.value.trim() || $('#vocab-word')?.textContent || '';
        if (word) speakWord(word);
    });

    $('#btn-listen-sentence')?.addEventListener('click', () => {
        const text = inputText.value.trim();
        if (text) speakWord(text);
    });

    $('#btn-listen-paragraph')?.addEventListener('click', () => {
        // Ask content script for selected text or paragraph
        chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
            if (tabs[0]) {
                chrome.tabs.sendMessage(tabs[0].id, { type: 'GET_SELECTED_TEXT' }, (resp) => {
                    if (resp?.text) speakWord(resp.text);
                });
            }
        });
    });

    // ========================================================================
    // SPEAK TAB (Enhanced STT with ai-pronunciation-trainer features)
    // ========================================================================

    const btnRecord = $('#btn-record');
    let sttRecognition = null;
    let isRecording = false;
    let currentTargetText = '';  // The text user is trying to pronounce

    // Use the enhanced STTEngine if available, otherwise fallback
    if ('webkitSpeechRecognition' in window || 'SpeechRecognition' in window) {
        const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
        sttRecognition = new SpeechRecognition();
        sttRecognition.lang = 'de-DE';
        sttRecognition.interimResults = true;
        sttRecognition.maxAlternatives = 5;

        if (btnRecord) btnRecord.disabled = false;

        sttRecognition.onresult = (event) => {
            const transcript = event.results[0][0].transcript;
            const confidence = event.results[0][0].confidence;

            // Show interim results
            if (!event.results[0].isFinal) {
                const interimDiv = $('#speak-interim');
                if (interimDiv) {
                    interimDiv.classList.remove('hidden');
                    interimDiv.textContent = `🎧 "${transcript}"`;
                }
            }

            if (event.results[0].isFinal) {
                const interimDiv = $('#speak-interim');
                if (interimDiv) interimDiv.classList.add('hidden');
                showEnhancedSpeakResult(transcript, confidence);
            }
        };

        sttRecognition.onend = () => {
            isRecording = false;
            if (btnRecord) {
                btnRecord.classList.remove('recording');
                btnRecord.querySelector('.record-text').textContent = 'Giữ để ghi âm';
            }
        };

        sttRecognition.onerror = (event) => {
            console.error(LOG, 'STT error:', event.error);
            isRecording = false;
        };
    }

    btnRecord?.addEventListener('mousedown', () => {
        if (!sttRecognition) return;
        isRecording = true;
        btnRecord.classList.add('recording');
        btnRecord.querySelector('.record-text').textContent = 'Đang ghi âm...';

        // Get target text
        currentTargetText = $('#speak-target-input')?.value?.trim()
            || inputText?.value?.trim()
            || '';

        sttRecognition.start();
    });

    btnRecord?.addEventListener('mouseup', () => {
        if (sttRecognition && isRecording) {
            sttRecognition.stop();
        }
    });

    /**
     * Enhanced result display with per-letter coloring, IPA, and categories
     */
    function showEnhancedSpeakResult(transcript, confidence) {
        const resultDiv = $('#speak-result');
        const accuracyFill = $('#accuracy-fill');
        const accuracyText = $('#accuracy-text');
        const feedbackDiv = $('#speak-feedback');

        resultDiv.classList.remove('hidden');

        // If we have a target text and STTEngine, use enhanced analysis
        if (currentTargetText && window.STTEngine && window.STTEngine.analyzePronounciation) {
            const analysis = STTEngine.analyzePronounciation(currentTargetText, transcript);

            // Accuracy bar
            const percent = analysis.overallAccuracy;
            accuracyFill.style.width = `${percent}%`;

            const gradients = {
                GOOD: 'linear-gradient(90deg, #10b981, #34d399)',
                OKAY: 'linear-gradient(90deg, #f59e0b, #fbbf24)',
                BAD: 'linear-gradient(90deg, #ef4444, #f87171)'
            };
            accuracyFill.style.background = gradients[analysis.overallCategory];
            accuracyText.style.color = analysis.overallCategoryColor;
            accuracyText.textContent = `${analysis.overallCategoryLabel} — ${percent}% chính xác`;

            // Color-coded HTML (Feature #1: per-letter green/red)
            feedbackDiv.innerHTML = `
                <div style="margin-bottom:12px">
                    <div style="font-size:11px;color:#64748b;margin-bottom:6px">📝 Phân tích từng chữ cái (xanh=đúng, đỏ=sai):</div>
                    <div style="font-size:18px;line-height:1.8;letter-spacing:0.5px" id="colored-words-container">
                        ${analysis.coloredHTML}
                    </div>
                </div>
                <div style="margin-bottom:12px">
                    <div style="font-size:11px;color:#64748b;margin-bottom:6px">🔤 IPA so sánh:</div>
                    ${analysis.words.map(w => `
                        <div style="display:flex;gap:8px;margin-bottom:4px;font-size:12px;align-items:center">
                            <span style="color:${w.categoryColor};font-weight:700;min-width:20px">${w.category === 'GOOD' ? '🟢' : w.category === 'OKAY' ? '🟡' : '🔴'}</span>
                            <span style="color:#94a3b8;min-width:100px">${escapeHtml(w.targetWord)}</span>
                            <span style="color:#64748b">/${w.targetIPA}/</span>
                            <span style="color:#475569">→</span>
                            <span style="color:${w.categoryColor}">/${w.spokenIPA}/</span>
                            <span style="color:${w.categoryColor};font-weight:600">${w.ipaAccuracy}%</span>
                        </div>
                    `).join('')}
                </div>
                <div style="margin-bottom:12px">
                    <div style="font-size:11px;color:#64748b;margin-bottom:6px">💡 Góp ý phát âm:</div>
                    ${analysis.feedbackTips.map(tip => `
                        <div style="font-size:13px;line-height:1.6;color:#cbd5e1;margin-bottom:4px">${tip}</div>
                    `).join('')}
                </div>
                <div style="display:flex;gap:8px;margin-top:12px">
                    <button class="action-btn" id="btn-replay-native" style="font-size:12px;padding:6px 12px">
                        🔊 Nghe mẫu
                    </button>
                    <button class="action-btn" id="btn-replay-recording" style="font-size:12px;padding:6px 12px" ${!STTEngine.hasRecording() ? 'disabled' : ''}>
                        🎧 Nghe lại ghi âm
                    </button>
                </div>
            `;

            // Replay buttons
            $('#btn-replay-native')?.addEventListener('click', () => {
                speakWord(currentTargetText, 0.8);
            });
            $('#btn-replay-recording')?.addEventListener('click', () => {
                if (STTEngine.hasRecording()) STTEngine.replayRecording();
            });

            // Word-click replay (Feature #4)
            document.querySelectorAll('.dm-pronunciation-word').forEach(wordEl => {
                wordEl.addEventListener('click', () => {
                    const idx = parseInt(wordEl.dataset.wordIndex);
                    const totalWords = analysis.words.length;
                    // Play native pronunciation of this word
                    speakWord(analysis.words[idx].targetWord, 0.8);
                    // Then replay recording segment
                    if (STTEngine.hasRecording()) {
                        setTimeout(() => STTEngine.replayWord(idx, totalWords), 1200);
                    }
                });
            });

        } else {
            // Fallback: basic confidence display (no target text)
            const percent = Math.round(confidence * 100);
            accuracyFill.style.width = `${percent}%`;

            if (percent >= 80) {
                accuracyFill.style.background = 'linear-gradient(90deg, #10b981, #34d399)';
                accuracyText.style.color = '#10b981';
                accuracyText.textContent = `🎉 Xuất sắc! ${percent}% chính xác`;
            } else if (percent >= 60) {
                accuracyFill.style.background = 'linear-gradient(90deg, #f59e0b, #fbbf24)';
                accuracyText.style.color = '#f59e0b';
                accuracyText.textContent = `👍 Khá tốt! ${percent}% chính xác`;
            } else {
                accuracyFill.style.background = 'linear-gradient(90deg, #ef4444, #f87171)';
                accuracyText.style.color = '#ef4444';
                accuracyText.textContent = `💪 Cần luyện thêm! ${percent}% chính xác`;
            }

            feedbackDiv.innerHTML = `<p><strong>Bạn nói:</strong> ${escapeHtml(transcript)}</p>`;
        }
    }

    // ========================================================================
    // MESSAGE LISTENER (from background / content scripts)
    // ========================================================================

    chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
        switch (message.type) {
            case 'WORD_SELECTED':
                if (message.data?.word) {
                    inputText.value = message.data.word;
                    analyzeText(message.data.word);
                }
                break;

            case 'TEXT_SELECTED':
                if (message.data?.text) {
                    inputText.value = message.data.text;
                    analyzeText(message.data.text);
                }
                break;

            case 'SPEAK_COMPLETE':
                // TTS finished
                break;
        }
    });

    // Check for pending side panel action
    chrome.storage.session?.get(['sidePanelAction'], (data) => {
        if (data?.sidePanelAction) {
            const action = data.sidePanelAction;
            if (action.text) {
                inputText.value = action.text;
                analyzeText(action.text);
            }
            if (action.action === 'practice') {
                // Switch to speak tab
                $('[data-tab="speak"]')?.click();
                $('#speak-target').innerHTML = `
                    <div style="font-size:20px;font-weight:700;color:#e2e8f0;margin-bottom:4px">${escapeHtml(action.text)}</div>
                    <div style="font-size:13px;color:#64748b">Bấm giữ nút ghi âm để luyện phát âm</div>
                `;
            }
            // Clear action
            chrome.storage.session.set({ sidePanelAction: null });
        }
    });

    // ========================================================================
    // UTILITIES
    // ========================================================================

    function sendMessage(message, callback) {
        try {
            chrome.runtime.sendMessage(message, (response) => {
                if (chrome.runtime.lastError) {
                    console.warn(LOG, chrome.runtime.lastError.message);
                    if (callback) callback(null);
                    return;
                }
                if (callback) callback(response);
            });
        } catch (e) {
            if (callback) callback(null);
        }
    }

    function escapeHtml(text) {
        const div = document.createElement('div');
        div.textContent = text;
        return div.innerHTML;
    }

    // ========================================================================
    // TUTOR TAB LOGIC
    // ========================================================================

    let activeSnapshot = null;

    $('[data-tab="tutor"]')?.addEventListener('click', () => {
        showTutorScreen('scan');
        autoDetectCurrentTab();
    });

    function autoDetectCurrentTab() {
        chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
            const activeTab = tabs[0];
            if (!activeTab || !activeTab.id || !activeTab.url || activeTab.url.startsWith('chrome://')) {
                activeSnapshot = null;
                const isTutorTabActive = $('[data-tab="tutor"]')?.classList.contains('active');
                if (isTutorTabActive) {
                    showTutorScreen('scan');
                }
                return;
            }

            chrome.tabs.sendMessage(activeTab.id, { type: 'GET_PAGE_SNAPSHOT' }, (response) => {
                if (chrome.runtime.lastError) {
                    activeSnapshot = null;
                    const isTutorTabActive = $('[data-tab="tutor"]')?.classList.contains('active');
                    if (isTutorTabActive) {
                        showTutorScreen('scan');
                    }
                    return;
                }

                if (response?.success && response.snapshot) {
                    if (!activeSnapshot || activeSnapshot.url !== response.snapshot.url || activeSnapshot.contentHash !== response.snapshot.contentHash) {
                        activeSnapshot = response.snapshot;
                        console.log(LOG, '🔄 Auto-detected German page context updated:', activeSnapshot.title);
                        
                        // Auto-fill other tabs (Dịch, Ngữ pháp, Nói)
                        updateOtherTabsContext(activeSnapshot);

                        const isTutorTabActive = $('[data-tab="tutor"]')?.classList.contains('active');
                        if (isTutorTabActive) {
                            showTutorScreen('menu');
                        }
                    }
                } else {
                    activeSnapshot = null;
                    const isTutorTabActive = $('[data-tab="tutor"]')?.classList.contains('active');
                    if (isTutorTabActive) {
                        showTutorScreen('scan');
                    }
                }
            });
        });
    }

    function updateOtherTabsContext(snapshot) {
        if (!snapshot) return;

        // 1. Fill Translate input
        const transInput = $('#input-text');
        if (transInput) {
            transInput.value = snapshot.body.substring(0, 1000);
        }

        // 2. Fill Grammar input
        const gramInput = $('#grammar-input');
        if (gramInput && snapshot.sentences && snapshot.sentences.length > 0) {
            gramInput.value = snapshot.sentences[0];
        }

        // 3. Fill Speak input
        const speakInput = $('#speak-target-input');
        if (speakInput && snapshot.sentences && snapshot.sentences.length > 0) {
            speakInput.value = snapshot.sentences[0];
        }

        // 4. Fill and display Vocab list
        displayPageVocabulary(snapshot.vocabulary);
    }

    function displayPageVocabulary(vocabList) {
        const container = $('#vocab-list-container');
        const pageContextDiv = $('#vocab-page-context');

        if (!vocabList || vocabList.length === 0) {
            pageContextDiv?.classList.add('hidden');
            return;
        }

        pageContextDiv?.classList.remove('hidden');

        if (container) {
            container.innerHTML = vocabList.map(item => `
                <div class="vocab-list-item" data-word="${escapeHtml(item.word)}">
                    <span class="word-de">${escapeHtml(item.word)}</span>
                    <span class="word-phonetic">${escapeHtml(item.phonetic || '')}</span>
                    <span class="word-speak-mini" data-word="${escapeHtml(item.word)}" title="🔊 Nghe phát âm">🔊</span>
                </div>
            `).join('');

            // Add click listeners to items
            container.querySelectorAll('.vocab-list-item').forEach(item => {
                const word = item.dataset.word;
                item.addEventListener('click', (e) => {
                    if (e.target.classList.contains('word-speak-mini')) return;
                    showVocabDetail(word);
                });

                item.querySelector('.word-speak-mini')?.addEventListener('click', (e) => {
                    e.stopPropagation();
                    speakWord(word);
                });
            });
        }
    }

    // Listen for tab activated and tab updated to automatically sync context
    chrome.tabs.onActivated?.addListener(() => {
        setTimeout(autoDetectCurrentTab, 400);
    });

    chrome.tabs.onUpdated?.addListener((tabId, changeInfo, tab) => {
        if (changeInfo.status === 'complete') {
            autoDetectCurrentTab();
        }
    });

    // Auto detect on load
    setTimeout(autoDetectCurrentTab, 500);

    function showTutorScreen(screenName) {
        $$('#pane-tutor .tutor-screen').forEach(s => s.classList.add('hidden'));
        if (screenName === 'scan') {
            $('#tutor-scan-screen').classList.remove('hidden');
        } else if (screenName === 'menu') {
            $('#tutor-menu-screen').classList.remove('hidden');
            if (activeSnapshot) {
                $('#tutor-page-title').textContent = activeSnapshot.title || 'Trang hiện tại';
                $('#tutor-page-stats').textContent = `${activeSnapshot.wordCount || 0} từ • ${activeSnapshot.vocabulary?.length || 0} từ vựng`;
            }
        } else if (screenName === 'practice') {
            $('#tutor-practice-screen').classList.remove('hidden');
        }
    }

    // Scan button listener
    $('#btn-tutor-scan')?.addEventListener('click', () => {
        const scanBtn = $('#btn-tutor-scan');
        scanBtn.textContent = '⏳ Đang quét trang...';
        scanBtn.disabled = true;

        chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
            if (!tabs[0]) {
                alert('Không tìm thấy tab nào đang hoạt động.');
                resetScanBtn();
                return;
            }

            chrome.tabs.sendMessage(tabs[0].id, { type: 'GET_PAGE_SNAPSHOT' }, (response) => {
                resetScanBtn();
                if (chrome.runtime.lastError) {
                    alert('Không thể quét trang này. Vui lòng tải lại trang tin tức và thử lại.');
                    return;
                }

                if (response?.success && response.snapshot) {
                    activeSnapshot = response.snapshot;
                    showTutorScreen('menu');
                } else {
                    alert('Lỗi quét nội dung: ' + (response?.error || 'Trang không có đủ nội dung tiếng Đức.'));
                }
            });
        });

        function resetScanBtn() {
            scanBtn.textContent = '🔍 Quét nội dung trang';
            scanBtn.disabled = false;
        }
    });

    // Back button listener
    $('#btn-tutor-back')?.addEventListener('click', () => {
        speechSynthesis.cancel();
        if (tutorRecognition && isTutorRecording) {
            tutorRecognition.stop();
        }
        showTutorScreen('menu');
    });

    // Menu buttons listeners
    $$('.tutor-menu-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            const mode = btn.dataset.mode;
            showTutorScreen('practice');
            
            if (mode === 'read') {
                startReadingQuiz();
            } else if (mode === 'listen') {
                startListeningDictation();
            } else if (mode === 'write') {
                startWritingSummary();
            } else if (mode === 'speak') {
                startSpeakingRoleplay();
            }
        });
    });

    // --- 1. READING QUIZ ---
    function startReadingQuiz() {
        $('#tutor-practice-title').textContent = '📖 Luyện Đọc — Quiz trắc nghiệm';
        const contentDiv = $('#tutor-practice-content');
        contentDiv.innerHTML = `<div class="loading-indicator" style="padding: 20px 0;"><div class="spinner"></div><span>AI đang thiết kế câu hỏi đọc hiểu...</span></div>`;

        const prompt = `Dựa trên bài viết tiếng Đức sau, hãy sinh ra 3 câu hỏi trắc nghiệm tiếng Đức để kiểm tra đọc hiểu (cấp độ phù hợp với người học). Mỗi câu hỏi có 3 đáp án (A, B, C) và chỉ ra đáp án đúng cùng giải thích ngắn gọn bằng tiếng Việt.
Trả về định dạng JSON thuần túy theo cấu trúc này (không có markdown codeblock \`\`\`json hay \`\`\`, chỉ trả về mảng JSON trực tiếp):
[
  {
    "question": "Câu hỏi bằng tiếng Đức",
    "options": ["Đáp án A", "Đáp án B", "Đáp án C"],
    "answer": 0,
    "explanation": "Giải thích ngắn bằng tiếng Việt"
  }
]
Bài viết: "${activeSnapshot.body.substring(0, 3000)}"`;

        sendMessage({
            type: 'GEMINI_CHAT',
            data: { prompt, purpose: 'tutor-quiz' }
        }, (resp) => {
            if (!resp?.success || !resp?.response) {
                contentDiv.innerHTML = `<p style="color:#ef4444; font-size:13px; text-align:center;">⚠️ Lỗi kết nối AI: ${resp?.error || 'Không thể tạo quiz.'}</p>`;
                return;
            }

            try {
                let cleanJson = resp.response.replace(/```json/g, '').replace(/```/g, '').trim();
                const quizData = JSON.parse(cleanJson);
                
                let currentQuizIdx = 0;
                let score = 0;

                function renderQuizQuestion() {
                    if (currentQuizIdx >= quizData.length) {
                        contentDiv.innerHTML = `
                            <div class="empty-state" style="padding:20px 10px;">
                                <span class="empty-icon">🏆</span>
                                <p class="empty-text" style="font-weight:700; color:#10b981; margin-bottom:8px;">Hoàn thành bài tập đọc hiểu!</p>
                                <p class="empty-text" style="font-size:14px; margin-bottom:16px;">Kết quả: <strong>${score}/${quizData.length}</strong> câu trả lời đúng.</p>
                                <button class="sm-btn primary" id="btn-quiz-restart" style="padding:6px 12px;">Làm lại</button>
                            </div>
                        `;
                        $('#btn-quiz-restart').addEventListener('click', startReadingQuiz);
                        return;
                    }

                    const q = quizData[currentQuizIdx];
                    contentDiv.innerHTML = `
                        <div style="font-size: 13px; color: #a5b4fc; font-weight:600; margin-bottom:8px;">Câu hỏi ${currentQuizIdx + 1}/${quizData.length}</div>
                        <div style="font-size: 14px; font-weight:700; color:#ffffff; line-height:1.5; margin-bottom:16px;">🇩🇪 ${escapeHtml(q.question)}</div>
                        <div style="display:flex; flex-direction:column; gap:8px;" id="quiz-options-container">
                            ${q.options.map((opt, i) => `<button class="quiz-option-btn" data-idx="${i}">${escapeHtml(opt)}</button>`).join('')}
                        </div>
                        <div id="quiz-feedback" class="hidden" style="margin-top:16px; padding:12px; background:rgba(255,255,255,0.03); border:1px solid rgba(255,255,255,0.06); border-radius:8px;">
                            <div style="font-size:11px; font-weight:700; margin-bottom:4px;" id="quiz-result-title">Kết quả</div>
                            <div style="font-size:12px; color:#cbd5e1; line-height:1.4;" id="quiz-explanation"></div>
                            <button class="sm-btn primary" id="btn-quiz-next" style="margin-top:12px; width:100%; padding:8px;">Tiếp theo ➡</button>
                        </div>
                    `;

                    const btns = contentDiv.querySelectorAll('.quiz-option-btn');
                    btns.forEach(btn => {
                        btn.addEventListener('click', () => {
                            btns.forEach(b => b.disabled = true);
                            const selectedIdx = parseInt(btn.dataset.idx);
                            const correctIdx = q.answer;

                            if (selectedIdx === correctIdx) {
                                btn.classList.add('correct');
                                score++;
                                $('#quiz-result-title').textContent = '🟢 CHÍNH XÁC!';
                                $('#quiz-result-title').style.color = '#10b981';
                            } else {
                                btn.classList.add('incorrect');
                                btns[correctIdx].classList.add('correct');
                                $('#quiz-result-title').textContent = '🔴 CHƯA CHÍNH XÁC';
                                $('#quiz-result-title').style.color = '#ef4444';
                            }

                            $('#quiz-explanation').textContent = q.explanation;
                            $('#quiz-feedback').classList.remove('hidden');

                            $('#btn-quiz-next').addEventListener('click', () => {
                                currentQuizIdx++;
                                renderQuizQuestion();
                            });
                        });
                    });
                }

                renderQuizQuestion();

            } catch (e) {
                console.error(e);
                contentDiv.innerHTML = `<p style="color:#ef4444; font-size:13px; text-align:center;">⚠️ Không thể phân tích câu hỏi do lỗi định dạng AI. Hãy thử lại.</p>
                <div style="margin-top:12px; text-align:center;"><button class="sm-btn" id="btn-quiz-retry">Thử lại</button></div>`;
                $('#btn-quiz-retry')?.addEventListener('click', startReadingQuiz);
            }
        });
    }

    // --- 2. LISTENING DICTATION ---
    function startListeningDictation() {
        $('#tutor-practice-title').textContent = '🔊 Luyện Nghe — Viết chính tả';
        const contentDiv = $('#tutor-practice-content');
        contentDiv.innerHTML = `<div class="loading-indicator" style="padding: 20px 0;"><div class="spinner"></div><span>AI đang trích xuất câu thoại...</span></div>`;

        const prompt = `Dựa trên bài viết tiếng Đức sau, hãy chọn ra 3 câu tiếng Đức quan trọng nhất, ngắn gọn, dễ nghe (từ 5 đến 12 từ) để luyện nghe viết. Chỉ trả về danh sách các câu phân tách bằng dấu xuống dòng, không thêm bất kỳ số thứ tự hay văn bản nào khác.
Bài viết: "${activeSnapshot.body.substring(0, 3000)}"`;

        sendMessage({
            type: 'GEMINI_CHAT',
            data: { prompt, purpose: 'tutor-dictation' }
        }, (resp) => {
            if (!resp?.success || !resp?.response) {
                contentDiv.innerHTML = `<p style="color:#ef4444; font-size:13px; text-align:center;">⚠️ Lỗi kết nối AI: ${resp?.error || 'Không thể trích xuất câu.'}</p>`;
                return;
            }

            const sentences = resp.response.split('\n')
                .map(s => s.replace(/^\d+[\.\-\s]+/, '').trim())
                .filter(s => s.length > 10)
                .slice(0, 3);

            if (sentences.length === 0) {
                contentDiv.innerHTML = `<p style="color:#ef4444; font-size:13px; text-align:center;">⚠️ Không có câu phù hợp. Vui lòng quét bài khác.</p>`;
                return;
            }

            let currentIdx = 0;
            
            function renderDictation() {
                if (currentIdx >= sentences.length) {
                    contentDiv.innerHTML = `
                        <div class="empty-state" style="padding:20px 10px;">
                            <span class="empty-icon">🎉</span>
                            <p class="empty-text" style="font-weight:700; color:#10b981; margin-bottom:8px;">Hoàn thành bài luyện nghe!</p>
                            <p class="empty-text" style="font-size:13px; margin-bottom:16px;">Bạn đã hoàn thành 3 câu chính tả.</p>
                            <button class="sm-btn primary" id="btn-dictation-restart" style="padding:6px 12px;">Luyện lại</button>
                        </div>
                    `;
                    $('#btn-dictation-restart').addEventListener('click', startListeningDictation);
                    return;
                }

                const targetSentence = sentences[currentIdx];
                contentDiv.innerHTML = `
                    <div style="font-size: 13px; color: #a5b4fc; font-weight:600; margin-bottom:12px;">Câu hỏi ${currentIdx + 1}/${sentences.length}</div>
                    
                    <div style="display:flex; flex-direction:column; align-items:center; padding:20px; background:rgba(255,255,255,0.02); border:1px solid rgba(255,255,255,0.06); border-radius:10px; gap:12px; margin-bottom:16px;">
                        <button class="sm-btn primary" id="btn-dictation-play" style="padding:10px 20px; font-size:14px; border-radius:50px; cursor:pointer;">🔊 Bấm để nghe phát âm</button>
                        <span style="font-size:11px; color:#64748b;">(Tốc độ: 0.8x)</span>
                    </div>

                    <div class="input-group">
                        <textarea id="dictation-input" placeholder="Gõ lại câu tiếng Đức bạn nghe được..." rows="2" style="font-size:14px;"></textarea>
                    </div>

                    <button class="sm-btn primary" id="btn-dictation-check" style="width:100%; padding:10px; cursor:pointer;">🔍 Kiểm tra chính tả</button>

                    <div id="dictation-feedback" class="hidden" style="margin-top:16px; padding:12px; background:rgba(255,255,255,0.03); border:1px solid rgba(255,255,255,0.06); border-radius:8px;">
                        <div id="dictation-result-title" style="font-weight:700; font-size:13px; margin-bottom:8px;">Kết quả</div>
                        <div id="dictation-result-diff" style="font-size:14px; line-height:1.6; margin-bottom:12px; font-weight:600;"></div>
                        <div style="font-size:11px; color:#64748b; margin-bottom:12px;">
                            <strong>Đáp án đúng:</strong><br>
                            <span style="color:#ffffff;">${escapeHtml(targetSentence)}</span>
                        </div>
                        <button class="sm-btn primary" id="btn-dictation-next" style="width:100%; padding:8px; cursor:pointer;">Tiếp theo ➡</button>
                    </div>
                `;

                $('#btn-dictation-play').addEventListener('click', () => {
                    speakWord(targetSentence, 0.8);
                });

                speakWord(targetSentence, 0.8);

                $('#btn-dictation-check').addEventListener('click', () => {
                    const inputVal = $('#dictation-input').value.trim();
                    if (!inputVal) return;

                    $('#btn-dictation-check').classList.add('hidden');
                    $('#dictation-feedback').classList.remove('hidden');

                    const targetClean = targetSentence.replace(/[.,\/#!$%\^&\*;:{}=\-_`~()?]/g,"").toLowerCase().split(/\s+/);
                    const inputClean = inputVal.replace(/[.,\/#!$%\^&\*;:{}=\-_`~()?]/g,"").toLowerCase().split(/\s+/);

                    let correctWords = 0;
                    const diffHTML = targetClean.map((w, i) => {
                        const userW = inputClean[i] || '';
                        if (userW === w) {
                            correctWords++;
                            return `<span style="color:#10b981;">${escapeHtml(targetSentence.split(/\s+/)[i] || w)}</span>`;
                        } else {
                            return `<span style="color:#ef4444; text-decoration:line-through; margin-right:4px;">${escapeHtml(userW || '?')}</span><span style="color:#fbbf24; font-weight:700;">${escapeHtml(targetSentence.split(/\s+/)[i] || w)}</span>`;
                        }
                    }).join(' ');

                    const accuracy = Math.round((correctWords / targetClean.length) * 100);
                    const titleEl = $('#dictation-result-title');
                    titleEl.textContent = `Độ chính xác: ${accuracy}%`;
                    titleEl.style.color = accuracy >= 80 ? '#10b981' : accuracy >= 50 ? '#fbbf24' : '#ef4444';

                    $('#dictation-result-diff').innerHTML = diffHTML;

                    $('#btn-dictation-next').addEventListener('click', () => {
                        currentIdx++;
                        renderDictation();
                    });
                });
            }

            renderDictation();
        });
    }

    // --- 3. WRITING SUMMARY ---
    function startWritingSummary() {
        $('#tutor-practice-title').textContent = '✍️ Luyện Viết — Viết tóm tắt';
        const contentDiv = $('#tutor-practice-content');
        
        contentDiv.innerHTML = `
            <div style="font-size:12px; color:#94a3b8; line-height:1.5; margin-bottom:12px;">
                Đọc kỹ bài viết và viết một đoạn tóm tắt ngắn bằng tiếng Đức (từ 1 đến 3 câu). AI sẽ chấm điểm cấu trúc ngữ pháp và đưa ra bản sửa lỗi.
            </div>

            <div class="input-group">
                <textarea id="summary-input" placeholder="Nhập đoạn tóm tắt tiếng Đức của bạn..." rows="4" style="font-size:13px; min-height:100px;"></textarea>
            </div>

            <button class="sm-btn primary" id="btn-summary-submit" style="width:100%; padding:10px; cursor:pointer;">📝 Nộp bài tóm tắt</button>

            <div id="summary-feedback" class="hidden" style="margin-top:16px; padding:12px; background:rgba(255,255,255,0.02); border:1px solid rgba(255,255,255,0.06); border-radius:10px;">
                <h4 style="font-size:13px; font-weight:700; color:#a5b4fc; margin-bottom:8px;">Phản hồi từ AI Tutor</h4>
                <div id="summary-result-text" style="font-size:13px; color:#cbd5e1; line-height:1.6;"></div>
            </div>
        `;

        $('#btn-summary-submit').addEventListener('click', () => {
            const inputVal = $('#summary-input').value.trim();
            if (!inputVal) return;

            const submitBtn = $('#btn-summary-submit');
            submitBtn.textContent = '⏳ AI đang đánh giá bài viết...';
            submitBtn.disabled = true;

            const prompt = `Dựa trên bài viết gốc: "${activeSnapshot.body.substring(0, 3000)}"
Hãy đánh giá bài tóm tắt tiếng Đức sau của người học: "${inputVal}"
Hãy nhận xét ngắn gọn, thân thiện bằng tiếng Việt theo định dạng:
- **Điểm số**: [X/100]
- **Lỗi ngữ pháp & Từ vựng**: [Phân tích cụ thể các từ dùng sai, chia động từ sai, lỗi Kasus...]
- **Gợi ý viết lại tự nhiên hơn (Suggested Rewrite)**: [Phiên bản viết lại trôi chảy bằng tiếng Đức]`;

            sendMessage({
                type: 'GEMINI_CHAT',
                data: { prompt, purpose: 'tutor-summary' }
            }, (resp) => {
                submitBtn.textContent = '📝 Nộp bài tóm tắt';
                submitBtn.disabled = false;

                if (resp?.success && resp?.response) {
                    $('#summary-feedback').classList.remove('hidden');
                    $('#summary-result-text').innerHTML = formatResponse(resp.response);
                } else {
                    alert('Lỗi đánh giá bài viết: ' + (resp?.error || 'Chưa kết nối AI'));
                }
            });
        });
    }

    // --- 4. SPEAKING ROLEPLAY ---
    let tutorRecognition = null;
    let isTutorRecording = false;
    let tutorChatHistory = [];

    function startSpeakingRoleplay() {
        $('#tutor-practice-title').textContent = '🎙️ Luyện Giao Tiếp — Giả lập hội thoại';
        const contentDiv = $('#tutor-practice-content');
        
        contentDiv.innerHTML = `
            <div style="font-size:12px; color:#94a3b8; line-height:1.5; margin-bottom:12px;">
                AI sẽ đóng vai đối thoại tiếng Đức cùng bạn dựa trên chủ đề của bài viết. Bấm loa để nghe và nhấn giữ nút Mic để phản hồi bằng tiếng nói.
            </div>

            <div class="tutor-chat-container" id="tutor-chat-history">
            </div>

            <div id="tutor-speak-interim" class="speak-interim hidden"></div>

            <button class="btn-record" id="btn-tutor-record" style="margin-bottom:8px;" disabled>
                <span class="record-icon">🎤</span>
                <span class="record-text">Giữ để nói</span>
            </button>
        `;

        const chatHistoryEl = $('#tutor-chat-history');
        tutorChatHistory = [];

        initTutorSpeechRecognition();

        chatHistoryEl.innerHTML = `<div class="loading-indicator" style="padding:10px;"><div class="spinner"></div><span>AI đang khởi tạo kịch bản giao tiếp...</span></div>`;

        const prompt = `Bạn đóng vai một người bạn bản xứ thảo luận bằng tiếng Đức về bài viết có tiêu đề: "${activeSnapshot.title}". Hãy đưa ra một câu chào tiếng Đức và một câu hỏi ngắn gọn (tầm 10-15 từ) liên quan đến chủ đề bài viết để bắt đầu trò chuyện. Cung cấp bản dịch tiếng Việt theo định dạng:
[RESP] Câu tiếng Đức
[TRANS] Bản dịch tiếng Việt`;

        sendMessage({
            type: 'GEMINI_CHAT',
            data: { prompt, purpose: 'tutor-roleplay' }
        }, (resp) => {
            chatHistoryEl.innerHTML = '';
            if (resp?.success && resp?.response) {
                addAiChatBubble(resp.response);
            } else {
                chatHistoryEl.innerHTML = `<p style="color:#ef4444; font-size:12px;">⚠️ Không thể khởi tạo hội thoại: ${resp?.error || 'Lỗi AI'}</p>`;
            }
        });
    }

    function initTutorSpeechRecognition() {
        if ('webkitSpeechRecognition' in window || 'SpeechRecognition' in window) {
            const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
            tutorRecognition = new SpeechRecognition();
            tutorRecognition.lang = 'de-DE';
            tutorRecognition.interimResults = true;

            const recBtn = $('#btn-tutor-record');
            if (recBtn) recBtn.disabled = false;

            tutorRecognition.onresult = (event) => {
                const transcript = event.results[0][0].transcript;
                if (!event.results[0].isFinal) {
                    const interimDiv = $('#tutor-speak-interim');
                    if (interimDiv) {
                        interimDiv.classList.remove('hidden');
                        interimDiv.textContent = `🎧 "${transcript}"`;
                    }
                }

                if (event.results[0].isFinal) {
                    const interimDiv = $('#tutor-speak-interim');
                    if (interimDiv) interimDiv.classList.add('hidden');
                    handleUserSpeechInput(transcript);
                }
            };

            tutorRecognition.onend = () => {
                isTutorRecording = false;
                const recBtn = $('#btn-tutor-record');
                if (recBtn) {
                    recBtn.classList.remove('recording');
                    recBtn.querySelector('.record-text').textContent = 'Giữ để nói';
                }
            };

            tutorRecognition.onerror = (e) => {
                console.error(LOG, 'Tutor STT Error:', e.error);
                isTutorRecording = false;
            };

            recBtn?.addEventListener('mousedown', () => {
                if (!tutorRecognition) return;
                isTutorRecording = true;
                recBtn.classList.add('recording');
                recBtn.querySelector('.record-text').textContent = 'Đang ghi âm...';
                tutorRecognition.start();
            });

            recBtn?.addEventListener('mouseup', () => {
                if (tutorRecognition && isTutorRecording) {
                    tutorRecognition.stop();
                }
            });
        }
    }

    function handleUserSpeechInput(transcript) {
        addUserChatBubble(transcript);

        const chatHistoryEl = $('#tutor-chat-history');
        const loadingBubble = document.createElement('div');
        loadingBubble.className = 'tutor-chat-bubble ai';
        loadingBubble.innerHTML = `<div class="loading-indicator"><div class="spinner"></div><span>AI đang suy nghĩ...</span></div>`;
        chatHistoryEl.appendChild(loadingBubble);
        chatHistoryEl.scrollTop = chatHistoryEl.scrollHeight;

        const contextStr = tutorChatHistory.map(h => `${h.role}: ${h.text}`).join('\n');
        const prompt = `Bạn là người Đức đang trò chuyện thân mật về bài viết: "${activeSnapshot.title}".
Lịch sử cuộc hội thoại:
${contextStr}
Người học vừa nói: "${transcript}"
Hãy phản hồi lại ngắn gọn (1-2 câu tiếng Đức) và hỏi tiếp 1 câu để duy trì hội thoại. Cung cấp bản dịch tiếng Việt theo định dạng:
[RESP] Câu tiếng Đức
[TRANS] Bản dịch tiếng Việt`;

        sendMessage({
            type: 'GEMINI_CHAT',
            data: { prompt, purpose: 'tutor-roleplay' }
        }, (resp) => {
            loadingBubble.remove();
            if (resp?.success && resp?.response) {
                addAiChatBubble(resp.response);
            } else {
                const errDiv = document.createElement('div');
                errDiv.className = 'tutor-chat-bubble ai';
                errDiv.style.color = '#ef4444';
                errDiv.textContent = '⚠️ Lỗi phản hồi AI. Vui lòng nói lại.';
                chatHistoryEl.appendChild(errDiv);
            }
        });
    }

    function addAiChatBubble(rawResponse) {
        let deText = '';
        let viText = '';

        const respMatch = rawResponse.match(/\[RESP\]([\s\S]*?)(?:\[TRANS\]|$)/i);
        const transMatch = rawResponse.match(/\[TRANS\]([\s\S]*?)$/i);

        if (respMatch) deText = respMatch[1].trim();
        if (transMatch) viText = transMatch[1].trim();

        if (!deText) {
            deText = rawResponse.replace(/\[RESP\]/gi, '').replace(/\[TRANS\][\s\S]*$/gi, '').trim();
        }

        tutorChatHistory.push({ role: 'German Friend', text: deText });

        const chatHistoryEl = $('#tutor-chat-history');
        const bubble = document.createElement('div');
        bubble.className = 'tutor-chat-bubble ai';
        bubble.innerHTML = `
            <div style="font-weight:700; color:#a5b4fc; font-size:11px; margin-bottom:4px; display:flex; justify-content:space-between;">
                <span>AI Friend</span>
                <span class="bubble-tts-btn" style="cursor:pointer;" title="Nghe câu này">🔊</span>
            </div>
            <div style="color:#ffffff;">${escapeHtml(deText)}</div>
            ${viText ? `<div class="translation">🇻🇳 ${escapeHtml(viText)}</div>` : ''}
        `;

        chatHistoryEl.appendChild(bubble);
        chatHistoryEl.scrollTop = chatHistoryEl.scrollHeight;

        speakWord(deText, 0.85);

        bubble.querySelector('.bubble-tts-btn').addEventListener('click', (e) => {
            e.stopPropagation();
            speakWord(deText, 0.85);
        });
    }

    function addUserChatBubble(text) {
        tutorChatHistory.push({ role: 'User', text: text });
        const chatHistoryEl = $('#tutor-chat-history');
        const bubble = document.createElement('div');
        bubble.className = 'tutor-chat-bubble user';
        bubble.innerHTML = `
            <div style="font-weight:700; font-size:11px; margin-bottom:4px; text-align:right;">Bạn</div>
            <div>${escapeHtml(text)}</div>
        `;
        chatHistoryEl.appendChild(bubble);
        chatHistoryEl.scrollTop = chatHistoryEl.scrollHeight;
    }

    function formatResponse(text) {
        return text
            .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
            .replace(/\n/g, '<br>')
            .replace(/- /g, '• ');
    }

    console.log(LOG, '✅ Side Panel ready');
})();
