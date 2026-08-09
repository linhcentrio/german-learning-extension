/**
 * DeutschMeister — Furigana Overlay Engine v2
 * ==============================================
 * Japanese-style phonetic annotations ABOVE German words using <ruby>/<rt>.
 * Rich hover popup: meaning, grammar, TTS, examples, flashcard.
 * Sentence-level translation on hover.
 */

(function () {
    'use strict';

    const LOG = '[DM-Overlay]';

    // State
    let isOverlayActive = false;
    let observer = null;
    let annotatedElements = new Set();

    // Popup state
    let activePopup = null;
    let sentencePopup = null;
    let hoverTimeout = null;
    let popupLock = false;  // true when mouse is inside popup
    const contentTtsRequests = new Map();
    let activeContentTtsRequestId = null;

    chrome.runtime.onMessage.addListener((message) => {
        if (message?.type !== 'DM_CONTENT_TTS_EVENT') return;

        const data = message.data || {};
        const pending = contentTtsRequests.get(data.requestId);
        if (!pending) return;

        if (data.type === 'start') {
            setTtsButtonState(pending.buttonEl, true);
            if (pending.mode === 'word' && pending.word && pending.highlight !== false) {
                highlightWord(pending.word);
            }
            if (pending.wordRefs?.length) {
                clearTokenHighlights(pending.wordRefs);
            }
            return;
        }

        if ((data.type === 'word' || data.type === 'sentence') && pending.wordRefs?.length) {
            highlightBoundaryToken(pending.wordRefs, data.charIndex || 0);
            return;
        }

        if (data.type === 'end') {
            finishContentTtsRequest(data.requestId);
            return;
        }

        if (data.type === 'attempt' || data.type === 'attempt_error' || data.type === 'attempt_callback_error' || data.type === 'attempt_exception') {
            return;
        }

        if (data.type === 'error' || data.type === 'interrupted' || data.type === 'cancelled') {
            finishContentTtsRequest(data.requestId, data.errorMessage || data.type);
        }
    });

    // ========================================================================
    // CORE: Annotate text nodes with furigana <ruby>/<rt>
    // ========================================================================

    function annotateTextNode(textNode) {
        if (!textNode || !textNode.textContent) return;
        const text = textNode.textContent.trim();
        if (text.length < 3) return;

        const parent = textNode.parentElement;
        if (!parent) return;

        // Skip our own elements
        if (parent.closest('.dm-ruby, .dm-popup, .dm-sentence-popup, .dm-fab, .dm-copilot-panel, #dm-copilot-panel, .dm-fab-menu, #dm-fab-menu, .dm-reader-overlay, #dm-reader-overlay')) return;
        if (parent.classList?.contains('dm-ruby')) return;

        const tag = parent.tagName?.toLowerCase();
        if (['script', 'style', 'noscript', 'code', 'pre', 'textarea', 'input', 'select', 'svg', 'math'].includes(tag)) return;
        if (parent.isContentEditable) return;

        if (typeof window.PhoneticMapper === 'undefined') return;

        const tokens = window.PhoneticMapper.annotateText(text);
        if (!tokens || tokens.length === 0) return;

        const hasPhonetics = tokens.some(t => t.isWord && t.phonetic && t.phonetic !== t.original);
        if (!hasPhonetics) return;

        // Build furigana fragment
        const fragment = document.createDocumentFragment();

        for (const token of tokens) {
            if (!token.isWord) {
                fragment.appendChild(document.createTextNode(token.original));
            } else {
                // <ruby class="dm-ruby">Word<rt>phiên âm</rt></ruby>
                const ruby = document.createElement('ruby');
                ruby.className = 'dm-ruby';
                ruby.dataset.word = token.original;
                ruby.dataset.phonetic = token.phonetic;

                ruby.appendChild(document.createTextNode(token.original));

                const rt = document.createElement('rt');
                rt.textContent = token.phonetic;
                ruby.appendChild(rt);

                // Hover → show rich popup
                ruby.addEventListener('mouseenter', (e) => {
                    clearTimeout(hoverTimeout);
                    hoverTimeout = setTimeout(() => {
                        if (!popupLock) showWordPopup(token.original, token.phonetic, ruby);
                    }, 300);
                });

                ruby.addEventListener('mouseleave', () => {
                    clearTimeout(hoverTimeout);
                    if (!popupLock) {
                        setTimeout(() => {
                            if (!popupLock) hideWordPopup();
                        }, 200);
                    }
                });

                // Click → select word + TTS
                ruby.addEventListener('click', (e) => {
                    e.stopPropagation();
                    handleWordClick(token.original, token.phonetic, ruby);
                });

                fragment.appendChild(ruby);
            }
        }

        try {
            const wrapper = document.createElement('span');
            wrapper.className = 'dm-ruby-wrapper';
            wrapper.style.cssText = 'display: inline !important;';
            wrapper.dataset.original = textNode.textContent;
            wrapper.appendChild(fragment);

            parent.replaceChild(wrapper, textNode);
            annotatedElements.add(parent);
        } catch (e) { /* node removed */ }
    }

    // ========================================================================
    // WORD POPUP (rich tooltip)
    // ========================================================================

    function showWordPopup(word, phonetic, element) {
        hideWordPopup();

        const popup = document.createElement('div');
        popup.className = 'dm-popup';

        // Header
        popup.innerHTML = `
            <div class="dm-popup-header">
                <div>
                    <div class="dm-popup-word">${word}</div>
                    <div class="dm-popup-phonetic">[${phonetic}]</div>
                </div>
                <div class="dm-popup-actions">
                    <button class="dm-popup-btn" data-action="tts" title="🔊 Nghe phát âm">🔊</button>
                    <button class="dm-popup-btn" data-action="flashcard" title="➕ Thêm flashcard">➕</button>
                </div>
            </div>
            <div class="dm-popup-body">
                <div class="dm-popup-loading">
                    <div class="dm-popup-spinner"></div>
                    <span>Đang tra từ...</span>
                </div>
            </div>
        `;

        // Position popup above the word
        document.body.appendChild(popup);
        positionPopup(popup, element);

        // Keep popup when mouse enters
        popup.addEventListener('mouseenter', () => { popupLock = true; });
        popup.addEventListener('mouseleave', () => {
            popupLock = false;
            setTimeout(() => { if (!popupLock) hideWordPopup(); }, 150);
        });

        // Button handlers
        popup.querySelectorAll('.dm-popup-btn').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const action = btn.dataset.action;
                if (action === 'tts') speakWord(word, btn);
                if (action === 'flashcard') addToFlashcard(word, phonetic, element);
            });
        });

        // Show with animation
        requestAnimationFrame(() => popup.classList.add('dm-popup-visible'));
        activePopup = popup;

        // Fetch AI-powered word info
        fetchWordInfo(word, phonetic, popup, element);
    }

    function positionPopup(popup, element) {
        const rect = element.getBoundingClientRect();
        const popupRect = popup.getBoundingClientRect();

        let top = rect.top - popupRect.height - 10;
        let left = rect.left + rect.width / 2 - popupRect.width / 2;

        // Flip below if not enough space above
        if (top < 10) {
            top = rect.bottom + 10;
            popup.classList.add('dm-popup-below');
        }

        // Clamp to viewport
        left = Math.max(8, Math.min(left, window.innerWidth - popupRect.width - 8));
        top = Math.max(8, top);

        popup.style.left = left + 'px';
        popup.style.top = top + 'px';
    }

    function hideWordPopup() {
        if (activePopup) {
            activePopup.classList.remove('dm-popup-visible');
            setTimeout(() => activePopup?.remove(), 200);
            activePopup = null;
            popupLock = false;
        }
    }

    async function fetchWordInfo(word, phonetic, popup, element) {
        const body = popup.querySelector('.dm-popup-body');
        if (!body) return;

        // Get sentence context
        const sentence = getSentenceContext(element);

        try {
            const response = await new Promise((resolve, reject) => {
                chrome.runtime.sendMessage({
                    type: 'GEMINI_CHAT',
                    data: {
                        // Raw word for DictionaryProvider fast path
                        word: word,
                        context: sentence || '',
                        prompt: `Từ tiếng Đức: "${word}"${sentence ? `\nNgữ cảnh: "${sentence}"` : ''}
Trả lời CHÍNH XÁC theo format:
MEANING: [nghĩa tiếng Việt, ngắn gọn]
TYPE: [loại từ: Nomen (m./f./n.), Verb, Adjektiv, Adverb, Präposition, Konjunktion]
ARTICLE: [der/die/das nếu là Nomen, hoặc bỏ trống]
EX1: [câu ví dụ ngắn tiếng Đức]
EX1_VI: [dịch câu ví dụ 1]
EX2: [câu ví dụ 2]
EX2_VI: [dịch câu ví dụ 2]`,
                        purpose: 'hover-word'
                    }
                }, (resp) => {
                    if (resp?.success && resp?.response) resolve(resp.response);
                    else reject(new Error(resp?.error || 'No response'));
                });
            });

            // Parse response
            const info = parseWordInfo(response);

            // Update popup header with article
            if (info.article) {
                const wordEl = popup.querySelector('.dm-popup-word');
                if (wordEl) wordEl.innerHTML = `<span class="dm-popup-article">${info.article}</span>${word}`;
            }

            body.innerHTML = `
                <div class="dm-popup-meaning">🇻🇳 ${escHtml(info.meaning || 'Chưa có nghĩa')}</div>
                <div class="dm-popup-grammar">${escHtml(info.type || '')}</div>
                <div class="dm-popup-divider"></div>
                <ul class="dm-popup-examples">
                    ${buildExampleMarkup(info.ex1, info.ex1vi)}
                    ${buildExampleMarkup(info.ex2, info.ex2vi)}
                </ul>
            `;

            // Tải ảnh minh họa từ vựng
            chrome.runtime.sendMessage({
                type: 'DM_GET_WORD_IMAGE',
                data: { word: word }
            }, (imgResp) => {
                if (imgResp?.success && imgResp?.imageUrl) {
                    const imgContainer = document.createElement('div');
                    imgContainer.className = 'dm-popup-image-container';
                    imgContainer.style.cssText = 'margin-top: 8px; margin-bottom: 8px; text-align: center; max-height: 100px; overflow: hidden; border-radius: 6px; background: rgba(255,255,255,0.05); border: 1px solid rgba(255,255,255,0.1); display: flex; align-items: center; justify-content: center;';
                    imgContainer.innerHTML = `<img src="${imgResp.imageUrl}" style="max-height: 98px; max-width: 100%; object-fit: contain; border-radius: 4px;" alt="${word}">`;
                    
                    const meaningEl = popup.querySelector('.dm-popup-meaning');
                    if (meaningEl) {
                        meaningEl.after(imgContainer);
                    }
                    positionPopup(popup, element);
                }
            });

            body.querySelectorAll('[data-action="tts-example"]').forEach((btn) => {
                btn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    requestContentTts(btn.dataset.text || '', {
                        mode: 'example',
                        buttonEl: btn,
                        rate: 0.85,
                        highlight: false
                    });
                });
            });

            // Add flashcard footer
            const footer = document.createElement('div');
            footer.className = 'dm-popup-footer';
            footer.innerHTML = `<button class="dm-popup-add-fc" data-word="${word}">➕ Thêm flashcard</button><span style="font-size:10px;color:#475569">DeutschMeister</span>`;
            footer.querySelector('.dm-popup-add-fc').addEventListener('click', () => addToFlashcard(word, phonetic, element));
            popup.appendChild(footer);

            // Reposition after content loaded
            positionPopup(popup, element);

        } catch (err) {
            body.innerHTML = `
                <div class="dm-popup-meaning">📖 ${word}</div>
                <div class="dm-popup-grammar" style="color:#f59e0b">⚠️ ${err.message || 'Chưa kết nối AI'}</div>
            `;
        }
    }

    function parseWordInfo(text) {
        const info = {};
        const lines = text.split('\n');
        for (const line of lines) {
            const m = line.match(/^(MEANING|TYPE|ARTICLE|EX1|EX1_VI|EX2|EX2_VI)\s*:\s*(.+)/i);
            if (m) {
                const key = m[1].toUpperCase().replace('_', '');
                const val = m[2].trim();
                switch (key) {
                    case 'MEANING': info.meaning = val; break;
                    case 'TYPE': info.type = val; break;
                    case 'ARTICLE': info.article = val; break;
                    case 'EX1': info.ex1 = val; break;
                    case 'EX1VI': info.ex1vi = val; break;
                    case 'EX2': info.ex2 = val; break;
                    case 'EX2VI': info.ex2vi = val; break;
                }
            }
        }
        return info;
    }

    function buildExampleMarkup(sentence, translation) {
        if (!sentence) return '';
        return `
            <li class="dm-popup-example">
                <div class="dm-popup-example-row">
                    <button class="dm-popup-btn dm-popup-example-tts" data-action="tts-example" data-text="${escAttr(sentence)}" title="🔊 Nghe câu ví dụ">🔊</button>
                    <span class="dm-popup-example-text">${escHtml(sentence)}</span>
                </div>
                ${translation ? `<em>${escHtml(translation)}</em>` : ''}
            </li>
        `;
    }

    // ========================================================================
    // SENTENCE TRANSLATION (on selection / hover)
    // ========================================================================

    function getSentenceContext(element) {
        const parent = element.closest('p, li, td, h1, h2, h3, h4, h5, h6, blockquote, figcaption, summary, dt, dd') || element.parentElement;
        if (!parent) return '';
        return (parent.textContent || '').substring(0, 300).trim();
    }

    // ========================================================================
    // SENTENCE TRANSLATION POPUP
    // ========================================================================

    let sentencePopupEl = null;
    let sentenceHoverTimeout = null;

    function showSentencePopup(sentence, anchorElement) {
        hideSentencePopup();
        if (!sentence || sentence.length < 10) return;

        const popup = document.createElement('div');
        popup.className = 'dm-sentence-popup';
        popup.innerHTML = `
            <div class="dm-sentence-header">
                <div class="dm-sentence-original"></div>
                <button class="dm-popup-btn dm-sentence-tts-btn" data-action="tts-sentence" title="🔊 Nghe câu này">🔊</button>
            </div>
            <div class="dm-popup-divider" style="margin:6px 0;height:1px;background:rgba(255,255,255,0.06)"></div>
            <div class="dm-popup-loading">
                <div class="dm-popup-spinner"></div>
                <span>Đang dịch câu...</span>
            </div>
        `;

        document.body.appendChild(popup);
        sentencePopupEl = popup;

        const originalEl = popup.querySelector('.dm-sentence-original');
        const sentenceWordRefs = renderHighlightableText(originalEl, sentence, 'dm-sentence-token');

        const ttsBtn = popup.querySelector('[data-action="tts-sentence"]');
        ttsBtn?.addEventListener('click', (e) => {
            e.stopPropagation();
            requestContentTts(sentence, {
                mode: 'sentence',
                buttonEl: ttsBtn,
                rate: 0.85,
                wordRefs: sentenceWordRefs,
                highlight: false
            });
        });

        // Position below anchor
        const rect = anchorElement.getBoundingClientRect();
        popup.style.left = Math.max(8, Math.min(rect.left, window.innerWidth - 420)) + 'px';
        popup.style.top = (rect.bottom + 8) + 'px';

        requestAnimationFrame(() => popup.classList.add('dm-popup-visible'));

        // Fetch translation via Codex
        chrome.runtime.sendMessage({
            type: 'GEMINI_CHAT',
            data: {
                prompt: `Dịch câu tiếng Đức sau sang tiếng Việt. Chỉ trả về bản dịch, không giải thích:\n\n"${sentence}"`,
                purpose: 'hover-sentence'
            }
        }, (resp) => {
            if (!sentencePopupEl) return;
            const loading = popup.querySelector('.dm-popup-loading');
            if (loading) {
                if (resp?.success && resp?.response) {
                    loading.innerHTML = `<div class="dm-sentence-translation">🇻🇳 ${resp.response}</div>`;
                } else {
                    loading.innerHTML = `<span style="color:#f59e0b">⚠️ ${resp?.error || 'Chưa kết nối AI'}</span>`;
                }
            }
        });
    }

    function hideSentencePopup() {
        if (sentencePopupEl) {
            sentencePopupEl.remove();
            sentencePopupEl = null;
        }
    }

    // Double-click paragraph → translate sentence
    document.addEventListener('dblclick', (e) => {
        if (!isOverlayActive) return;
        if (e.target.closest('.dm-popup, .dm-sentence-popup, .dm-fab')) return;

        const paragraph = e.target.closest('p, li, h1, h2, h3, h4, h5, h6, blockquote, td');
        if (paragraph) {
            const text = paragraph.textContent?.trim();
            if (text && text.length > 5) {
                showSentencePopup(text, paragraph);
            }
        }
    });

    // Click elsewhere → close sentence popup
    document.addEventListener('click', (e) => {
        if (sentencePopupEl && !sentencePopupEl.contains(e.target)) {
            hideSentencePopup();
        }
    });

    // ========================================================================
    // ACTIONS
    // ========================================================================

    function requestContentTts(text, options = {}) {
        if (!text) return Promise.resolve({ success: false, error: 'No text to speak' });

        stopContentTts();

        const requestId = `dm-overlay-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        activeContentTtsRequestId = requestId;

        const pending = {
            requestId,
            text,
            mode: options.mode || 'word',
            word: options.word || text,
            buttonEl: options.buttonEl || null,
            highlight: options.highlight !== false,
            wordRefs: options.wordRefs || null
        };

        contentTtsRequests.set(requestId, pending);
        setTtsButtonState(pending.buttonEl, true);

        return new Promise((resolve, reject) => {
            chrome.runtime.sendMessage({
                type: 'DM_CONTENT_TTS_SPEAK',
                data: {
                    requestId,
                    text,
                    word: options.word || text,
                    mode: options.mode || 'word',
                    rate: options.rate || 0.85,
                    pitch: 1,
                    lang: 'de-DE'
                }
            }, (response) => {
                if (chrome.runtime.lastError || !response?.success) {
                    finishContentTtsRequest(requestId, response?.error || chrome.runtime.lastError?.message || 'Content TTS unavailable');
                    reject(new Error(response?.error || chrome.runtime.lastError?.message || 'Content TTS unavailable'));
                    return;
                }

                resolve(response);
            });
        });
    }

    function speakWord(word, buttonEl = null) {
        return requestContentTts(word, {
            mode: 'word',
            word,
            buttonEl,
            rate: 0.85
        });
    }

    function stopContentTts() {
        if (activeContentTtsRequestId) {
            chrome.runtime.sendMessage({ type: 'DM_CONTENT_TTS_STOP' }, () => {
                void chrome.runtime.lastError;
            });
            finishContentTtsRequest(activeContentTtsRequestId);
        }
    }

    function finishContentTtsRequest(requestId, errorMessage = '') {
        const pending = contentTtsRequests.get(requestId);
        if (!pending) return;

        setTtsButtonState(pending.buttonEl, false);
        clearTokenHighlights(pending.wordRefs);
        document.querySelectorAll('.dm-speaking').forEach(el => el.classList.remove('dm-speaking'));
        contentTtsRequests.delete(requestId);
        if (activeContentTtsRequestId === requestId) {
            activeContentTtsRequestId = null;
        }

        if (errorMessage) {
            console.warn(LOG, 'Content TTS failed:', errorMessage);
        }
    }

    function setTtsButtonState(buttonEl, isActive) {
        if (!buttonEl) return;
        buttonEl.classList.toggle('dm-popup-btn-active', isActive);
    }

    function highlightWord(word) {
        document.querySelectorAll('.dm-speaking').forEach(el => el.classList.remove('dm-speaking'));
        document.querySelectorAll(`.dm-ruby[data-word="${cssEscape(word)}" i]`).forEach(el => el.classList.add('dm-speaking'));
    }

    function renderHighlightableText(container, text, tokenClass) {
        const refs = [];
        if (!container) return refs;

        container.textContent = '';
        const fragment = document.createDocumentFragment();
        const tokenRe = /([A-Za-zÄÖÜäöüßẞ]+(?:[-'][A-Za-zÄÖÜäöüßẞ]+)*)|(\s+)|([^\sA-Za-zÄÖÜäöüßẞ]+)/g;
        let match;

        while ((match = tokenRe.exec(text))) {
            const value = match[0];

            if (match[1]) {
                const span = document.createElement('span');
                span.className = tokenClass;
                span.textContent = value;
                fragment.appendChild(span);
                refs.push({
                    start: match.index,
                    end: match.index + value.length,
                    el: span
                });
            } else {
                fragment.appendChild(document.createTextNode(value));
            }
        }

        container.appendChild(fragment);
        return refs;
    }

    function highlightBoundaryToken(wordRefs, charIndex) {
        if (!wordRefs?.length) return;

        let activeRef = wordRefs[0];
        for (const ref of wordRefs) {
            if (charIndex >= ref.start) {
                activeRef = ref;
            }
            if (charIndex >= ref.start && charIndex < ref.end) {
                activeRef = ref;
                break;
            }
        }

        clearTokenHighlights(wordRefs);
        activeRef?.el?.classList.add('dm-sentence-token-speaking');
    }

    function clearTokenHighlights(wordRefs) {
        wordRefs?.forEach(ref => ref.el?.classList.remove('dm-sentence-token-speaking'));
    }

    function cssEscape(value) {
        if (window.CSS?.escape) return window.CSS.escape(value);
        return String(value).replace(/[^a-zA-Z0-9_-]/g, '\\$&');
    }

    function escHtml(text) {
        const div = document.createElement('div');
        div.textContent = text == null ? '' : String(text);
        return div.innerHTML;
    }

    function escAttr(text) {
        return String(text == null ? '' : text)
            .replace(/&/g, '&amp;')
            .replace(/"/g, '&quot;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;');
    }

    function addToFlashcard(word, phonetic, element) {
        const context = getSentenceContext(element);
        try {
            chrome.runtime.sendMessage({
                type: 'SAVE_FLASHCARD',
                data: { word, phonetic, context }
            });
            // Visual feedback
            const btn = activePopup?.querySelector('.dm-popup-add-fc');
            if (btn) {
                btn.textContent = '✅ Đã thêm!';
                btn.style.color = '#10b981';
                btn.disabled = true;
            }
        } catch (e) { }
    }

    function handleWordClick(word, phonetic, element) {
        document.querySelectorAll('.dm-selected').forEach(el => el.classList.remove('dm-selected'));
        element.classList.add('dm-selected');

        try {
            chrome.runtime.sendMessage({
                type: 'WORD_SELECTED',
                data: {
                    word, phonetic,
                    context: getSentenceContext(element)
                }
            });
        } catch (e) { }
    }

    // ========================================================================
    // DOM WALKING & BATCH PROCESSING
    // ========================================================================

    function annotateElement(root) {
        if (!root) return;
        if (root.classList?.contains('dm-ruby') || root.closest?.('.dm-popup, .dm-sentence-popup, .dm-fab, .dm-copilot-panel, #dm-copilot-panel, .dm-fab-menu, #dm-fab-menu, .dm-reader-overlay, #dm-reader-overlay')) return;

        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
            acceptNode: (node) => {
                if (!node.textContent || node.textContent.trim().length < 3) return NodeFilter.FILTER_SKIP;
                if (node.parentElement?.closest('.dm-ruby, .dm-popup, .dm-sentence-popup, .dm-fab, .dm-copilot-panel, #dm-copilot-panel, .dm-fab-menu, #dm-fab-menu, .dm-reader-overlay, #dm-reader-overlay')) return NodeFilter.FILTER_SKIP;
                return NodeFilter.FILTER_ACCEPT;
            }
        });

        const textNodes = [];
        let n;
        while (n = walker.nextNode()) textNodes.push(n);
        processBatch(textNodes, 0);
    }

    function processBatch(nodes, startIndex, batchSize = 40) {
        const end = Math.min(startIndex + batchSize, nodes.length);
        for (let i = startIndex; i < end; i++) annotateTextNode(nodes[i]);
        if (end < nodes.length) requestAnimationFrame(() => processBatch(nodes, end, batchSize));
    }

    // ========================================================================
    // OVERLAY CONTROL
    // ========================================================================

    function enableOverlay() {
        if (isOverlayActive) return;
        isOverlayActive = true;
        console.log(LOG, '✅ Furigana overlay enabled');

        annotateElement(document.body);

        observer = new MutationObserver((mutations) => {
            for (const mutation of mutations) {
                for (const added of mutation.addedNodes) {
                    if (added.nodeType === Node.ELEMENT_NODE &&
                        !added.classList?.contains('dm-ruby') &&
                        !added.classList?.contains('dm-popup')) {
                        requestAnimationFrame(() => annotateElement(added));
                    }
                }
            }
        });
        observer.observe(document.body, { childList: true, subtree: true });
    }

    function disableOverlay() {
        if (!isOverlayActive) return;
        isOverlayActive = false;
        console.log(LOG, '🔴 Overlay disabled');

        if (observer) { observer.disconnect(); observer = null; }
        hideWordPopup();

        // Restore original text from ruby wrappers
        document.querySelectorAll('.dm-ruby-wrapper').forEach(wrapper => {
            const originalText = wrapper.dataset.original || wrapper.textContent || '';
            const textNode = document.createTextNode(originalText);
            wrapper.parentNode?.replaceChild(textNode, wrapper);
        });

        annotatedElements.clear();
    }

    function toggleOverlay() {
        if (isOverlayActive) disableOverlay(); else enableOverlay();
        return isOverlayActive;
    }

    // ========================================================================
    // FAB
    // ========================================================================

    function createFAB() {
        if (document.getElementById('dm-fab')) return;
        const fab = document.createElement('button');
        fab.id = 'dm-fab';
        fab.className = 'dm-fab';
        fab.title = 'DeutschMeister — Bật/Tắt phiên âm Furigana';
        fab.innerHTML = '🇩🇪';

        fab.addEventListener('click', () => {
            const active = toggleOverlay();
            fab.style.opacity = active ? '1' : '0.6';
            fab.innerHTML = active ? '🇩🇪' : '🔇';
            try { chrome.storage.local.set({ overlayEnabled: active }); } catch (e) { }
        });

        document.body.appendChild(fab);
    }

    // Close popup on outside click
    document.addEventListener('click', (e) => {
        if (activePopup && !activePopup.contains(e.target) && !e.target.closest('.dm-ruby')) {
            hideWordPopup();
        }
    });

    // Close popup on scroll
    let scrollTimeout;
    document.addEventListener('scroll', () => {
        clearTimeout(scrollTimeout);
        scrollTimeout = setTimeout(() => {
            if (!popupLock) hideWordPopup();
        }, 100);
    }, { passive: true });

    // ========================================================================
    // EXPORTS
    // ========================================================================

    window.DeutschMeisterOverlay = {
        enableOverlay,
        disableOverlay,
        toggleOverlay,
        speakText: requestContentTts,
        stopTts: stopContentTts,
        highlightSpeaking: (word) => {
            highlightWord(word);
        },
        clearHighlights: () => {
            document.querySelectorAll('.dm-speaking, .dm-selected').forEach(el => el.classList.remove('dm-speaking', 'dm-selected'));
        },
        createFAB,
        isActive: () => isOverlayActive
    };

    console.log(LOG, '✅ Furigana overlay engine v2 loaded');
})();
