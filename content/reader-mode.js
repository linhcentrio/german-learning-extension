/**
 * DeutschMeister — Reader Mode v3
 * =================================
 * Interlinear reader for German learning:
 * - Chrome-like focused reading overlay
 * - Each word rendered as 3 aligned rows: phonetic / German / Vietnamese gloss
 * - Sentence-level TTS controls with active-word highlighting
 */
(function () {
    'use strict';

    const LOG = '[DM-Reader]';
    const LOOKUP_LIMIT = 120;
    const LOOKUP_CONCURRENCY = 6;
    const OPENING_PUNCT_RE = /^[([{"'`«„‚]+$/;
    const NOISY_SELECTOR = [
        'script', 'style', 'noscript', 'iframe', 'canvas', 'svg', 'video', 'audio',
        'nav', 'header', 'footer', 'aside', 'form', 'button', 'input', 'select', 'textarea',
        '.advert', '.ads', '.ad', '.banner', '.cookie', '.newsletter', '.share', '.social', '.promo'
    ].join(', ');
    const COMMON_ABBREVIATIONS = [
        'z.B.', 'u.a.', 'd.h.', 'bzw.', 'usw.', 'ca.', 'Nr.', 'Dr.', 'Prof.', 'bspw.'
    ];

    let readerOverlay = null;
    let originalScrollPos = 0;
    let sentenceEntries = [];
    let currentReaderSession = 0;
    const glossCache = new Map();

    const readerState = {
        rate: 0.85,
        currentIndex: -1,
        playbackMode: 'idle',
        paused: false,
        utteranceToken: 0,
        isSpeaking: false,
        ttsSource: 'none'
    };
    let voicesReadyPromise = null;
    const pendingTtsRequests = new Map();
    let activeTtsRequestId = null;
    let readerAudioElement = null;

    chrome.runtime.onMessage.addListener((message) => {
        if (message?.type !== 'DM_READER_TTS_EVENT') return;

        const data = message.data || {};
        console.log(LOG, 'TTS event received', {
            requestId: data.requestId,
            type: data.type,
            charIndex: data.charIndex,
            length: data.length,
            errorMessage: data.errorMessage
        });
        const pending = pendingTtsRequests.get(data.requestId);
        if (!pending) return;

        if (data.type === 'start') {
            readerState.isSpeaking = true;
            readerState.paused = false;
            pending.options.onStart?.(data);
            updatePlaybackControls();
            return;
        }

        if (data.type === 'word' || data.type === 'sentence') {
            pending.options.onBoundary?.(data);
            return;
        }

        if (data.type === 'pause') {
            readerState.paused = true;
            updatePlaybackControls();
            return;
        }

        if (data.type === 'resume') {
            readerState.paused = false;
            updatePlaybackControls();
            return;
        }

        if (data.type === 'end') {
            readerState.isSpeaking = false;
            readerState.paused = false;
            pendingTtsRequests.delete(data.requestId);
            if (activeTtsRequestId === data.requestId) {
                activeTtsRequestId = null;
                readerState.ttsSource = 'none';
            }
            pending.resolve();
            updatePlaybackControls();
            return;
        }

        if (data.type === 'interrupted' || data.type === 'cancelled') {
            readerState.isSpeaking = false;
            readerState.paused = false;
            pendingTtsRequests.delete(data.requestId);
            if (activeTtsRequestId === data.requestId) {
                activeTtsRequestId = null;
                readerState.ttsSource = 'none';
            }
            const err = new Error(`TTS ${data.type}`);
            err.code = data.type;
            pending.reject(err);
            updatePlaybackControls();
            return;
        }

        if (data.type === 'error') {
            readerState.isSpeaking = false;
            readerState.paused = false;
            pendingTtsRequests.delete(data.requestId);
            if (activeTtsRequestId === data.requestId) {
                activeTtsRequestId = null;
                readerState.ttsSource = 'none';
            }
            const err = new Error(data.errorMessage || 'Reader TTS failed');
            err.code = 'error';
            pending.reject(err);
            updatePlaybackControls();
        }
    });

    // ========================================================================
    // CONTENT EXTRACTION
    // ========================================================================

    function extractMainContent() {
        const root = findReadableRoot();
        const clone = root.cloneNode(true);

        // Strip Furigana rt annotations from clone before text extraction
        clone.querySelectorAll('rt').forEach(rt => rt.remove());

        sanitizeClone(clone);

        const title = document.querySelector('h1')?.innerText?.trim() || document.title || 'Reader Mode';
        const blocks = extractTextBlocks(clone);
        const sentences = [];

        for (const block of blocks) {
            sentences.push(...splitSentences(block));
        }

        const deduped = dedupeSequential(sentences).slice(0, 220);

        return {
            title,
            sentences: deduped
        };
    }

    function findReadableRoot() {
        const selectors = [
            'article',
            'main',
            '[role="main"]',
            '.article-body',
            '.post-content',
            '.entry-content',
            '.story-body',
            '.article-content',
            '.main-content',
            '#content'
        ];

        const candidates = [];
        selectors.forEach(selector => {
            document.querySelectorAll(selector).forEach(el => candidates.push(el));
        });

        if (!candidates.includes(document.body)) {
            candidates.push(document.body);
        }

        let best = document.body;
        let bestScore = -Infinity;

        for (const candidate of candidates) {
            const score = scoreCandidate(candidate);
            if (score > bestScore) {
                best = candidate;
                bestScore = score;
            }
        }

        return best || document.body;
    }

    function scoreCandidate(element) {
        const text = (element.innerText || '').replace(/\s+/g, ' ').trim();
        if (text.length < 200) return -Infinity;

        const paragraphCount = element.querySelectorAll('p, li, blockquote').length;
        const headingCount = element.querySelectorAll('h2, h3, h4').length;
        const linkTextLength = Array.from(element.querySelectorAll('a')).reduce((sum, link) => {
            return sum + ((link.innerText || '').trim().length);
        }, 0);
        const linkDensity = text.length ? linkTextLength / text.length : 0;

        return text.length + paragraphCount * 140 + headingCount * 40 - linkDensity * 1200;
    }

    function sanitizeClone(root) {
        root.querySelectorAll(NOISY_SELECTOR).forEach(node => node.remove());
        root.querySelectorAll('[aria-hidden="true"], [hidden], [style*="display:none"]').forEach(node => node.remove());

        Array.from(root.querySelectorAll('*')).forEach(node => {
            if (node.children.length > 25 && (node.textContent || '').trim().length < 120) {
                node.remove();
            }
        });
    }

    function extractTextBlocks(root) {
        const preferred = Array.from(root.querySelectorAll('h2, h3, h4, p, li, blockquote'));
        const blocks = preferred
            .map(el => normalizeWhitespace(el.textContent || ''))
            .filter(text => text.length >= 24);

        if (blocks.length >= 4) {
            return blocks;
        }

        const genericBlocks = Array.from(root.querySelectorAll('div, section, article'))
            .map(el => normalizeWhitespace(el.textContent || ''))
            .filter(text => text.length >= 60);

        if (genericBlocks.length > 0) {
            return dedupeSequential(genericBlocks).slice(0, 80);
        }

        const fallback = normalizeWhitespace(root.textContent || '');
        return fallback ? [fallback] : [];
    }

    function splitSentences(text) {
        const protectedText = protectAbbreviations(normalizeWhitespace(text));
        const matches = protectedText.match(/[^.!?…]+(?:[.!?…]+["'”’)\]]*)?|[^.!?…]+$/g) || [];

        return matches
            .map(restoreAbbreviations)
            .map(sentence => sentence.trim())
            .filter(sentence => sentence.length >= 3);
    }

    function protectAbbreviations(text) {
        let result = text;
        for (const abbr of COMMON_ABBREVIATIONS) {
            const safe = abbr.replace(/\./g, '§');
            result = result.replaceAll(abbr, safe);
        }
        return result;
    }

    function restoreAbbreviations(text) {
        return text.replace(/§/g, '.');
    }

    function normalizeWhitespace(text) {
        return text.replace(/\s+/g, ' ').trim();
    }

    function dedupeSequential(items) {
        const result = [];
        let previous = '';

        for (const item of items) {
            if (item !== previous) {
                result.push(item);
                previous = item;
            }
        }

        return result;
    }

    // ========================================================================
    // RENDERING
    // ========================================================================

    function createOverlay(title, sentences) {
        const overlay = document.createElement('div');
        overlay.className = 'dm-reader-overlay';
        overlay.id = 'dm-reader-overlay';

        const toolbar = document.createElement('div');
        toolbar.className = 'dm-reader-toolbar';
        toolbar.innerHTML = `
            <div class="dm-reader-toolbar-left">
                <span class="dm-reader-toolbar-title" title="${escAttr(title)}">${escHtml(title).substring(0, 80)}</span>
                <span class="dm-reader-toolbar-subtitle">Reader Mode</span>
            </div>
            <div class="dm-reader-toolbar-actions">
                <button class="dm-reader-btn" data-action="prev" title="Cau truoc">◀</button>
                <button class="dm-reader-btn dm-reader-btn-primary" data-action="toggle-play" title="Phat / tam dung">▶ Doc</button>
                <button class="dm-reader-btn" data-action="next" title="Cau tiep">▶</button>
                <label class="dm-reader-rate-wrap" title="Toc do doc">
                    <span class="dm-reader-rate-label">Toc do</span>
                    <input class="dm-reader-rate" id="dm-reader-rate" type="range" min="0.6" max="1.3" step="0.05" value="0.85">
                    <span class="dm-reader-rate-value" id="dm-reader-rate-value">0.85x</span>
                </label>
                <button class="dm-reader-btn" data-action="close" title="Dong Reader Mode">Dong</button>
            </div>
        `;
        overlay.appendChild(toolbar);

        const container = document.createElement('div');
        container.className = 'dm-reader-container';

        const header = document.createElement('header');
        header.className = 'dm-reader-header';
        header.innerHTML = `
            <h1 class="dm-reader-title">${escHtml(title)}</h1>
            <div class="dm-reader-meta">
                <span>${sentences.length} cau</span>
                <span>${escHtml(location.hostname)}</span>
                <span id="dm-reader-status">San sang doc</span>
            </div>
            <div class="dm-reader-legend" aria-hidden="true">
                <span class="dm-legend-item dm-legend-ph">Phien am</span>
                <span class="dm-legend-item dm-legend-de">Tieng Duc</span>
                <span class="dm-legend-item dm-legend-vi">Tieng Viet</span>
            </div>
        `;
        container.appendChild(header);

        const content = document.createElement('div');
        content.className = 'dm-reader-content';

        sentenceEntries = sentences.map((sentence, index) => renderSentence(sentence, index));
        sentenceEntries.forEach(entry => content.appendChild(entry.el));

        container.appendChild(content);
        overlay.appendChild(container);

        overlay.addEventListener('click', handleClick);
        overlay.addEventListener('input', handleInput);

        return overlay;
    }

    function renderSentence(sentence, index) {
        const entry = buildSentenceEntry(sentence, index);
        const block = document.createElement('section');
        block.className = 'dm-reader-sentence';
        block.dataset.index = String(index);
        block.dataset.sentence = sentence;

        const head = document.createElement('div');
        head.className = 'dm-reader-sentence-head';
        head.innerHTML = `
            <span class="dm-reader-sentence-index">Cau ${index + 1}</span>
            <button class="dm-reader-sentence-btn" data-action="play-sentence" data-index="${index}" title="Doc cau nay">🔊</button>
        `;
        block.appendChild(head);

        const flow = document.createElement('div');
        flow.className = 'dm-reader-token-flow';

        entry.units.forEach(unit => {
            const tokenEl = unit.type === 'word'
                ? createWordToken(unit)
                : createPunctuationToken(unit.text);

            unit.el = tokenEl;
            flow.appendChild(tokenEl);
        });

        block.appendChild(flow);
        entry.el = block;

        return entry;
    }

    function buildSentenceEntry(sentence, index) {
        const tokens = window.PhoneticMapper
            ? window.PhoneticMapper.annotateText(sentence)
            : fallbackAnnotateText(sentence);

        const units = [];
        const wordRefs = [];
        let pendingPrefix = '';
        let cursor = 0;

        for (const token of tokens) {
            const original = token.original || '';

            if (token.isWord) {
                const unit = {
                    type: 'word',
                    prefix: pendingPrefix,
                    word: original,
                    phonetic: token.phonetic || original,
                    suffix: '',
                    lookupKey: normalizeLookupKey(original)
                };

                units.push(unit);
                wordRefs.push({
                    start: cursor,
                    end: cursor + original.length,
                    unit
                });
                pendingPrefix = '';
            } else if (original.trim()) {
                if (OPENING_PUNCT_RE.test(original)) {
                    pendingPrefix += original;
                } else if (units.length && units[units.length - 1].type === 'word') {
                    units[units.length - 1].suffix += original;
                } else {
                    units.push({ type: 'punct', text: original });
                }
            }

            cursor += original.length;
        }

        if (pendingPrefix) {
            units.push({ type: 'punct', text: pendingPrefix });
        }

        return {
            index,
            text: sentence,
            units,
            wordRefs,
            el: null
        };
    }

    function createWordToken(unit) {
        const token = document.createElement('button');
        token.type = 'button';
        token.className = 'dm-reader-token dm-reader-token-word';
        token.dataset.word = unit.word;
        token.dataset.lookupKey = unit.lookupKey || '';
        token.title = unit.word;

        const phonetic = document.createElement('span');
        phonetic.className = 'dm-token-ph';
        phonetic.textContent = unit.phonetic;

        const german = document.createElement('span');
        german.className = 'dm-token-de';
        german.textContent = `${unit.prefix || ''}${unit.word}${unit.suffix || ''}`;

        const meaning = document.createElement('span');
        meaning.className = 'dm-token-vi dm-loading';
        meaning.dataset.lookupKey = unit.lookupKey || '';
        meaning.textContent = unit.lookupKey ? '...' : '';

        token.appendChild(phonetic);
        token.appendChild(german);
        token.appendChild(meaning);

        return token;
    }

    function createPunctuationToken(text) {
        const token = document.createElement('span');
        token.className = 'dm-reader-token dm-reader-token-punct';

        const top = document.createElement('span');
        top.className = 'dm-token-ph dm-token-empty';
        top.textContent = ' ';

        const middle = document.createElement('span');
        middle.className = 'dm-token-de';
        middle.textContent = text;

        const bottom = document.createElement('span');
        bottom.className = 'dm-token-vi dm-token-empty';
        bottom.textContent = ' ';

        token.appendChild(top);
        token.appendChild(middle);
        token.appendChild(bottom);

        return token;
    }

    function fallbackAnnotateText(text) {
        return text.split(/(\s+|[.,!?;:()"'\[\]{}-])/).filter(Boolean).map(part => ({
            original: part,
            phonetic: part,
            isWord: !/^\s+$/.test(part) && !/^[.,!?;:()"'\[\]{}-]$/.test(part)
        }));
    }

    // ========================================================================
    // GLOSS LOOKUP
    // ========================================================================

    function startGlossHydration(sessionId) {
        const queue = [];
        const seen = new Set();

        for (const entry of sentenceEntries) {
            for (const unit of entry.units) {
                if (unit.type !== 'word' || !unit.lookupKey || seen.has(unit.lookupKey)) continue;

                seen.add(unit.lookupKey);
                queue.push(unit.lookupKey);

                if (queue.length >= LOOKUP_LIMIT) {
                    runGlossQueue(queue, sessionId);
                    return;
                }
            }
        }

        runGlossQueue(queue, sessionId);
    }

    async function runGlossQueue(words, sessionId) {
        let cursor = 0;

        const workers = Array.from({ length: Math.min(LOOKUP_CONCURRENCY, words.length || 1) }, async () => {
            while (cursor < words.length && readerOverlay && currentReaderSession === sessionId) {
                const word = words[cursor++];
                const gloss = await lookupMeaning(word);

                if (!readerOverlay || currentReaderSession !== sessionId) {
                    return;
                }

                updateGlossElements(word, gloss);
            }
        });

        await Promise.all(workers);
    }

    async function lookupMeaning(word) {
        if (glossCache.has(word)) {
            return glossCache.get(word);
        }

        let result = { short: '', full: '' };

        try {
            const response = await sendRuntimeMessage({
                type: 'DICT_LOOKUP',
                data: { word }
            });

        const full = cleanMeaningText(response?.meaning || '');
        result = {
            short: shortenMeaning(full),
            full
        };
        } catch (err) {
            result = { short: '', full: '' };
        }

        glossCache.set(word, result);
        return result;
    }

    function shortenMeaning(text) {
        if (!text) return '';

        const compact = cleanMeaningText(text)
            .replace(/^\([^)]*\)\s*/, '')
            .replace(/^[\-–]\s*/, '')
            .split(/[;,/]/)[0]
            .trim();

        if (compact.length <= 24) return compact;
        return compact.slice(0, 21).trimEnd() + '...';
    }

    function updateGlossElements(wordKey, gloss) {
        const elements = readerOverlay?.querySelectorAll(`.dm-token-vi[data-lookup-key="${cssEscape(wordKey)}"]`) || [];
        elements.forEach(el => {
            el.classList.remove('dm-loading');
            el.classList.remove('dm-token-empty-gloss');
            el.textContent = gloss.short || '';
            el.title = gloss.full || 'Chua co nghia nhanh';
            if (!gloss.short) {
                el.classList.add('dm-token-empty-gloss');
            }
        });

        const tokens = readerOverlay?.querySelectorAll(`.dm-reader-token-word[data-lookup-key="${cssEscape(wordKey)}"]`) || [];
        tokens.forEach(token => {
            token.title = gloss.full ? `${token.dataset.word}: ${gloss.full}` : token.dataset.word;
        });
    }

    // ========================================================================
    // INTERACTION
    // ========================================================================

    function handleClick(event) {
        const actionEl = event.target.closest('[data-action]');
        if (actionEl) {
            const action = actionEl.dataset.action;

            if (action === 'close') {
                disableReaderMode();
                return;
            }

            if (action === 'toggle-play') {
                togglePlayback();
                return;
            }

            if (action === 'prev') {
                jumpSentence(-1);
                return;
            }

            if (action === 'next') {
                jumpSentence(1);
                return;
            }

            if (action === 'play-sentence') {
                playSentence(parseInt(actionEl.dataset.index, 10), 'single');
                return;
            }
        }

        const token = event.target.closest('.dm-reader-token-word');
        if (token) {
            const sentenceEl = token.closest('.dm-reader-sentence');
            const sentenceIndex = parseInt(sentenceEl?.dataset.index || '-1', 10);
            if (Number.isInteger(sentenceIndex) && sentenceIndex >= 0) {
                setActiveSentence(sentenceIndex, false);
            }

            const word = token.dataset.word;
            const lookupKey = token.dataset.lookupKey;
            if (lookupKey && !glossCache.has(lookupKey)) {
                lookupMeaning(lookupKey).then(gloss => updateGlossElements(lookupKey, gloss));
            }

            speakWord(word, token);
        }
    }

    function handleInput(event) {
        if (event.target.id === 'dm-reader-rate') {
            readerState.rate = parseFloat(event.target.value);
            const label = readerOverlay?.querySelector('#dm-reader-rate-value');
            if (label) {
                label.textContent = `${readerState.rate.toFixed(2)}x`;
            }
        }
    }

    function handleKeydown(event) {
        if (!readerOverlay) return;
        if (event.target instanceof HTMLInputElement) return;

        if (event.key === 'Escape') {
            event.preventDefault();
            disableReaderMode();
            return;
        }

        if (event.code === 'Space') {
            event.preventDefault();
            togglePlayback();
            return;
        }

        if (event.key === 'ArrowRight') {
            event.preventDefault();
            jumpSentence(1);
            return;
        }

        if (event.key === 'ArrowLeft') {
            event.preventDefault();
            jumpSentence(-1);
        }
    }

    // ========================================================================
    // TTS
    // ========================================================================

    function togglePlayback() {
        if (readerState.isSpeaking || readerState.paused) {
            if (readerState.paused) {
                resumeCurrentTts();
            } else {
                pauseCurrentTts();
            }
            updatePlaybackControls();
            return;
        }

        const startIndex = readerState.currentIndex >= 0 ? readerState.currentIndex : 0;
        playSentence(startIndex, 'continuous');
    }

    function jumpSentence(direction) {
        if (!sentenceEntries.length) return;

        const base = readerState.currentIndex >= 0 ? readerState.currentIndex : 0;
        const next = Math.max(0, Math.min(sentenceEntries.length - 1, base + direction));
        playSentence(next, 'single');
    }

    async function playSentence(index, mode) {
        const entry = sentenceEntries[index];
        if (!entry) return;

        console.log(LOG, 'playSentence', { index, mode, text: entry.text.slice(0, 160) });

        stopPlayback(false);

        readerState.currentIndex = index;
        readerState.playbackMode = mode;
        readerState.paused = false;
        const utteranceToken = ++readerState.utteranceToken;

        setActiveSentence(index, true);

        try {
            const ttsReady = await ensureTtsReady();
            if (!ttsReady) {
                updateStatus('TTS khong duoc ho tro tren trang nay');
                updatePlaybackControls();
                return;
            }

            if (utteranceToken !== readerState.utteranceToken) return;

            await speakText(entry.text, {
                rate: readerState.rate,
                onStart: () => {
                    if (utteranceToken !== readerState.utteranceToken) return;
                    updateStatus(`Dang doc cau ${index + 1}/${sentenceEntries.length}`);
                    updatePlaybackControls();
                },
                onBoundary: (event) => {
                    if (utteranceToken !== readerState.utteranceToken) return;
                    highlightWordForChar(entry, event.charIndex || 0);
                }
            });

            if (utteranceToken !== readerState.utteranceToken) return;
            clearSentenceWordHighlights(entry);

            if (readerState.playbackMode === 'continuous' && index < sentenceEntries.length - 1) {
                playSentence(index + 1, 'continuous');
                return;
            }

            readerState.playbackMode = 'idle';
            readerState.paused = false;
            updateStatus(`Da doc xong cau ${index + 1}`);
            updatePlaybackControls();
        } catch (error) {
            if (utteranceToken !== readerState.utteranceToken) return;
            clearSentenceWordHighlights(entry);
            readerState.playbackMode = 'idle';
            readerState.paused = false;
            console.error(LOG, 'Sentence TTS failed', {
                index,
                mode,
                message: error?.message,
                code: error?.code,
                ttsSource: readerState.ttsSource
            });
            updateStatus(error?.message || 'Khong the phat TTS tren trang nay');
            updatePlaybackControls();
        }
    }

    async function speakWord(word, tokenEl) {
        if (!word) return;

        stopPlayback(false);
        readerState.playbackMode = 'idle';
        readerState.paused = false;
        updatePlaybackControls();

        try {
            const ttsReady = await ensureTtsReady();
            if (!ttsReady) {
                updateStatus('TTS khong duoc ho tro tren trang nay');
                return;
            }

            tokenEl.classList.add('dm-speaking');
            updateStatus(`Dang doc: ${word}`);
            await speakText(word, {
                rate: Math.max(0.72, readerState.rate - 0.08)
            });
            updateStatus(`Da doc: ${word}`);
        } catch (err) {
            console.error(LOG, 'Word TTS failed', {
                word,
                message: err?.message,
                code: err?.code,
                ttsSource: readerState.ttsSource
            });
            updateStatus(err?.message || 'Khong the phat TTS tren trang nay');
            console.warn(LOG, 'Word TTS error:', err);
        } finally {
            tokenEl.classList.remove('dm-speaking');
        }
    }

    function stopPlayback(resetState = true) {
        console.log(LOG, 'stopPlayback', {
            resetState,
            ttsSource: readerState.ttsSource,
            activeTtsRequestId
        });
        readerState.utteranceToken++;
        if (readerState.ttsSource === 'background' && activeTtsRequestId) {
            pendingTtsRequests.delete(activeTtsRequestId);
            activeTtsRequestId = null;
            sendRuntimeMessage({ type: 'DM_READER_TTS_STOP' }).catch(() => { });
        } else if (readerState.ttsSource === 'cloud' || readerState.ttsSource === 'edge-tts') {
            stopReaderAudio();
        } else if (window.speechSynthesis?.cancel) {
            window.speechSynthesis.cancel();
        }

        clearAllWordHighlights();
        readerState.isSpeaking = false;
        readerState.paused = false;
        readerState.ttsSource = 'none';

        if (resetState) {
            readerState.playbackMode = 'idle';
            updatePlaybackControls();
        }
    }

    function highlightWordForChar(entry, charIndex) {
        if (!entry?.wordRefs?.length) return;

        let activeRef = entry.wordRefs[0];
        for (const ref of entry.wordRefs) {
            if (charIndex >= ref.start) {
                activeRef = ref;
            }
            if (charIndex >= ref.start && charIndex < ref.end) {
                activeRef = ref;
                break;
            }
        }

        clearSentenceWordHighlights(entry);
        activeRef?.unit?.el?.classList.add('dm-speaking');
    }

    function clearSentenceWordHighlights(entry) {
        entry?.el?.querySelectorAll('.dm-speaking').forEach(el => el.classList.remove('dm-speaking'));
    }

    function clearAllWordHighlights() {
        readerOverlay?.querySelectorAll('.dm-speaking').forEach(el => el.classList.remove('dm-speaking'));
    }

    function setActiveSentence(index, shouldScroll) {
        sentenceEntries.forEach(entry => entry.el?.classList.remove('dm-reader-sentence-active'));

        const entry = sentenceEntries[index];
        if (!entry?.el) return;

        readerState.currentIndex = index;
        entry.el.classList.add('dm-reader-sentence-active');
        updateStatus(`Cau ${index + 1}/${sentenceEntries.length}`);

        if (shouldScroll) {
            entry.el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
    }

    function updateStatus(text) {
        const status = readerOverlay?.querySelector('#dm-reader-status');
        if (status) {
            status.textContent = text;
        }
    }

    function updatePlaybackControls() {
        const button = readerOverlay?.querySelector('[data-action="toggle-play"]');
        if (!button) return;

        if (readerState.paused) {
            button.textContent = '▶ Tiep tuc';
            return;
        }

        if (readerState.isSpeaking) {
            button.textContent = '❚❚ Tam dung';
            return;
        }

        button.textContent = '▶ Doc';
    }

    // ========================================================================
    // ENABLE / DISABLE
    // ========================================================================

    function enableReaderMode() {
        if (readerOverlay) return;

        originalScrollPos = window.scrollY;
        const { title, sentences } = extractMainContent();

        if (!sentences.length) {
            console.warn(LOG, 'No readable content found');
            return;
        }

        currentReaderSession++;
        readerOverlay = createOverlay(title, sentences);
        document.body.appendChild(readerOverlay);
        document.body.style.overflow = 'hidden';
        document.addEventListener('keydown', handleKeydown, true);
        ensureTtsReady();
        updatePlaybackControls();
        setActiveSentence(0, false);
        startGlossHydration(currentReaderSession);

        console.log(LOG, `Reader Mode enabled with ${sentences.length} sentences`);
    }

    function disableReaderMode() {
        if (!readerOverlay) return;

        stopPlayback();
        readerOverlay.remove();
        readerOverlay = null;
        sentenceEntries = [];
        document.body.style.overflow = '';
        document.removeEventListener('keydown', handleKeydown, true);
        window.scrollTo(0, originalScrollPos);
    }

    function toggleReaderMode() {
        if (readerOverlay) {
            disableReaderMode();
        } else {
            enableReaderMode();
        }
        return !!readerOverlay;
    }

    // ========================================================================
    // HELPERS
    // ========================================================================

    function normalizeLookupKey(word) {
        return (word || '')
            .toLowerCase()
            .replace(/^[^a-zA-Zäöüß]+|[^a-zA-Zäöüß]+$/g, '');
    }

    function cleanMeaningText(text) {
        return normalizeWhitespace(String(text || '')
            .replace(/^MEANING\s*:\s*/i, '')
            .replace(/^Nghĩa\s*:\s*/i, '')
            .replace(/^📗\s*/u, ''));
    }

    async function ensureTtsReady() {
        if (chrome.runtime?.id) {
            return true;
        }

        if (!window.speechSynthesis || typeof window.SpeechSynthesisUtterance === 'undefined') {
            return false;
        }

        if (!voicesReadyPromise) {
            voicesReadyPromise = new Promise((resolve) => {
                const done = () => resolve(true);
                const voices = window.speechSynthesis.getVoices();
                if (voices.length > 0) {
                    resolve(true);
                    return;
                }

                let settled = false;
                const finish = () => {
                    if (settled) return;
                    settled = true;
                    done();
                };

                const handler = () => finish();
                if (typeof window.speechSynthesis.addEventListener === 'function') {
                    window.speechSynthesis.addEventListener('voiceschanged', handler, { once: true });
                } else {
                    window.speechSynthesis.onvoiceschanged = handler;
                }

                setTimeout(finish, 1200);
            });
        }

        return voicesReadyPromise;
    }

    async function speakText(text, options = {}) {
        try {
            // Prioritize direct Edge TTS WebSocket synthesis
            return await speakTextViaEdgeTts(text, options);
        } catch (error) {
            console.warn(LOG, 'Direct Edge TTS failed, falling back to background TTS', {
                message: error?.message,
                code: error?.code,
                textPreview: String(text || '').slice(0, 120)
            });

            if (error?.code === 'interrupted' || error?.code === 'cancelled') {
                throw error;
            }

            try {
                return await speakTextViaBackground(text, options);
            } catch (bgError) {
                console.warn(LOG, 'Background TTS failed, considering fallback', {
                    message: bgError?.message,
                    code: bgError?.code,
                    textPreview: String(text || '').slice(0, 120)
                });

                if (bgError?.code === 'interrupted' || bgError?.code === 'cancelled') {
                    throw bgError;
                }

                const useGoogleCloudFallback = await isGoogleCloudFallbackEnabled();
                if (useGoogleCloudFallback) {
                    try {
                        return await speakTextViaGoogleCloud(text, options);
                    } catch (cloudError) {
                        console.warn(LOG, 'Google Cloud TTS failed, considering local fallback', {
                            message: cloudError?.message,
                            code: cloudError?.code,
                            textPreview: String(text || '').slice(0, 120)
                        });

                        if (cloudError?.code === 'interrupted' || cloudError?.code === 'cancelled') {
                            throw cloudError;
                        }
                    }
                }

                return speakTextLocally(text, options);
            }
        }
    }

    function speakTextViaEdgeTts(text, options = {}) {
        return new Promise((resolve, reject) => {
            const requestId = `dm-reader-edge-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
            activeTtsRequestId = requestId;
            readerState.ttsSource = 'edge-tts';

            const rate = options.rate ?? readerState.rate;
            const ratePercent = Math.round((rate - 1.0) * 100);
            const rateStr = `${ratePercent >= 0 ? '+' : ''}${ratePercent}%`;

            pendingTtsRequests.set(requestId, {
                resolve,
                reject,
                options
            });

            if (options.onStart) options.onStart();

            chrome.runtime.sendMessage({
                type: 'DM_EDGE_TTS_SYNTHESIZE',
                data: {
                    text: text,
                    voice: 'alloy', // Mapped to de-DE-KatjaNeural
                    rate: rateStr,
                    lang: 'de'
                }
            }, (response) => {
                if (chrome.runtime.lastError || !response?.success) {
                    pendingTtsRequests.delete(requestId);
                    if (activeTtsRequestId === requestId) {
                        activeTtsRequestId = null;
                        readerState.ttsSource = 'none';
                    }
                    reject(new Error(response?.error || chrome.runtime.lastError?.message || 'Edge TTS failed'));
                    return;
                }

                try {
                    const binaryStr = atob(response.audioData);
                    const len = binaryStr.length;
                    const bytes = new Uint8Array(len);
                    for (let i = 0; i < len; i++) {
                        bytes[i] = binaryStr.charCodeAt(i);
                    }

                    const blob = new Blob([bytes.buffer], { type: 'audio/mp3' });
                    const audioUrl = URL.createObjectURL(blob);

                    if (activeTtsRequestId !== requestId) {
                        URL.revokeObjectURL(audioUrl);
                        resolve();
                        return;
                    }

                    const audio = new Audio(audioUrl);

                    audio.onplay = () => {
                        readerState.isSpeaking = true;
                        readerState.paused = false;
                        readerState.ttsSource = 'edge-tts';
                        updatePlaybackControls();
                    };

                    audio.onended = () => {
                        URL.revokeObjectURL(audioUrl);
                        pendingTtsRequests.delete(requestId);
                        if (activeTtsRequestId === requestId) {
                            activeTtsRequestId = null;
                            readerState.ttsSource = 'none';
                        }
                        readerState.isSpeaking = false;
                        readerState.paused = false;
                        if (options.onEnd) options.onEnd();
                        updatePlaybackControls();
                        resolve();
                    };

                    audio.onerror = (e) => {
                        URL.revokeObjectURL(audioUrl);
                        pendingTtsRequests.delete(requestId);
                        if (activeTtsRequestId === requestId) {
                            activeTtsRequestId = null;
                            readerState.ttsSource = 'none';
                        }
                        readerState.isSpeaking = false;
                        readerState.paused = false;
                        updatePlaybackControls();
                        reject(e);
                    };

                    readerAudioElement = audio;
                    audio.play().catch(reject);
                } catch (e) {
                    pendingTtsRequests.delete(requestId);
                    if (activeTtsRequestId === requestId) {
                        activeTtsRequestId = null;
                        readerState.ttsSource = 'none';
                    }
                    reject(e);
                }
            });
        });
    }

    function speakTextViaBackground(text, options = {}) {
        return new Promise((resolve, reject) => {
            const requestId = `dm-reader-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
            console.log(LOG, 'Sending background TTS request', {
                requestId,
                rate: options.rate ?? readerState.rate,
                textPreview: String(text || '').slice(0, 120)
            });
            activeTtsRequestId = requestId;
            readerState.ttsSource = 'background';

            pendingTtsRequests.set(requestId, {
                resolve,
                reject,
                options
            });

            chrome.runtime.sendMessage({
                type: 'DM_READER_TTS_SPEAK',
                data: {
                    requestId,
                    text,
                    lang: 'de-DE',
                    rate: options.rate ?? readerState.rate,
                    pitch: 1
                }
            }, (response) => {
                console.log(LOG, 'Background TTS response', {
                    requestId,
                    response,
                    lastError: chrome.runtime.lastError?.message || null
                });
                if (chrome.runtime.lastError || !response?.success) {
                    pendingTtsRequests.delete(requestId);
                    if (activeTtsRequestId === requestId) {
                        activeTtsRequestId = null;
                        readerState.ttsSource = 'none';
                    }

                    reject(new Error(response?.error || chrome.runtime.lastError?.message || 'Background TTS unavailable'));
                }
            });
        });
    }

    function speakTextLocally(text, options = {}) {
        console.log(LOG, 'Using local TTS fallback', {
            rate: options.rate ?? readerState.rate,
            hasTTSEngine: !!window.TTSEngine,
            hasSpeechSynthesis: !!window.speechSynthesis,
            textPreview: String(text || '').slice(0, 120)
        });
        readerState.ttsSource = 'local';

        if (window.TTSEngine?.speak) {
            return window.TTSEngine.speak(text, {
                lang: 'de-DE',
                rate: options.rate ?? readerState.rate,
                onStart: () => {
                    readerState.isSpeaking = true;
                    readerState.paused = false;
                    options.onStart?.();
                    updatePlaybackControls();
                },
                onEnd: () => {
                    readerState.isSpeaking = false;
                    readerState.paused = false;
                    readerState.ttsSource = 'none';
                    options.onEnd?.();
                    updatePlaybackControls();
                },
                onWord: (_word, charIndex) => {
                    if (options.onBoundary) {
                        options.onBoundary({ charIndex });
                    }
                }
            });
        }

        return new Promise((resolve, reject) => {
            try {
                const utterance = new SpeechSynthesisUtterance(text);
                utterance.lang = 'de-DE';
                utterance.rate = options.rate ?? readerState.rate;
                utterance.pitch = 1;

                utterance.onstart = () => {
                    readerState.isSpeaking = true;
                    readerState.paused = false;
                    options.onStart?.();
                    updatePlaybackControls();
                };
                utterance.onboundary = (event) => options.onBoundary?.(event);
                utterance.onend = () => {
                    readerState.isSpeaking = false;
                    readerState.paused = false;
                    readerState.ttsSource = 'none';
                    options.onEnd?.();
                    updatePlaybackControls();
                    resolve();
                };
                utterance.onerror = () => {
                    readerState.isSpeaking = false;
                    readerState.paused = false;
                    readerState.ttsSource = 'none';
                    updatePlaybackControls();
                    reject(new Error('Khong the phat TTS tren trang nay'));
                };

                window.speechSynthesis.speak(utterance);
            } catch (error) {
                readerState.isSpeaking = false;
                readerState.paused = false;
                readerState.ttsSource = 'none';
                reject(error);
            }
        });
    }

    async function speakTextViaGoogleCloud(text, options = {}) {
        console.log(LOG, 'Trying Google Cloud TTS fallback', {
            rate: options.rate ?? readerState.rate,
            textPreview: String(text || '').slice(0, 120)
        });

        const response = await sendRuntimeMessage({
            type: 'DM_GOOGLE_TTS_SYNTHESIZE',
            data: {
                text,
                rate: options.rate ?? readerState.rate,
                pitch: 0
            }
        });

        if (!response?.success || !response?.audioContent) {
            const error = new Error(response?.error || 'Google Cloud TTS unavailable');
            error.code = 'google_cloud_error';
            throw error;
        }

        readerState.ttsSource = 'cloud';
        return playGoogleCloudAudio(response.audioContent, response.mimeType || 'audio/mpeg', options);
    }

    function playGoogleCloudAudio(audioContent, mimeType, options = {}) {
        return new Promise((resolve, reject) => {
            try {
                stopReaderAudio();

                const audio = new Audio(`data:${mimeType};base64,${audioContent}`);
                readerAudioElement = audio;

                audio.onplay = () => {
                    readerState.isSpeaking = true;
                    readerState.paused = false;
                    readerState.ttsSource = 'cloud';
                    options.onStart?.();
                    updatePlaybackControls();
                };

                audio.onended = () => {
                    if (readerAudioElement === audio) {
                        readerAudioElement = null;
                    }
                    readerState.isSpeaking = false;
                    readerState.paused = false;
                    readerState.ttsSource = 'none';
                    options.onEnd?.();
                    updatePlaybackControls();
                    resolve();
                };

                audio.onerror = () => {
                    if (readerAudioElement === audio) {
                        readerAudioElement = null;
                    }
                    readerState.isSpeaking = false;
                    readerState.paused = false;
                    readerState.ttsSource = 'none';
                    updatePlaybackControls();
                    reject(new Error('Google Cloud TTS audio play failed'));
                };

                const playPromise = audio.play();
                if (playPromise?.catch) {
                    playPromise.catch((error) => {
                        if (readerAudioElement === audio) {
                            readerAudioElement = null;
                        }
                        readerState.isSpeaking = false;
                        readerState.paused = false;
                        readerState.ttsSource = 'none';
                        updatePlaybackControls();
                        reject(error);
                    });
                }
            } catch (error) {
                readerState.isSpeaking = false;
                readerState.paused = false;
                readerState.ttsSource = 'none';
                reject(error);
            }
        });
    }

    function stopReaderAudio() {
        if (!readerAudioElement) return;

        try {
            readerAudioElement.pause();
            readerAudioElement.currentTime = 0;
        } catch (e) {
            void e;
        }

        readerAudioElement = null;
    }

    async function isGoogleCloudFallbackEnabled() {
        return new Promise((resolve) => {
            try {
                chrome.storage.local.get(['ttsUseGoogleCloudFallback'], (result) => {
                    resolve(result?.ttsUseGoogleCloudFallback === true);
                });
            } catch (e) {
                resolve(false);
            }
        });
    }

    function pauseCurrentTts() {
        if (readerState.ttsSource === 'background') {
            sendRuntimeMessage({ type: 'DM_READER_TTS_PAUSE' }).catch(() => { });
            readerState.paused = true;
            return;
        }

        if ((readerState.ttsSource === 'cloud' || readerState.ttsSource === 'edge-tts') && readerAudioElement) {
            readerAudioElement.pause();
            readerState.isSpeaking = false;
            readerState.paused = true;
            return;
        }

        if (window.speechSynthesis?.pause) {
            window.speechSynthesis.pause();
            readerState.paused = true;
        }
    }

    function resumeCurrentTts() {
        if (readerState.ttsSource === 'background') {
            sendRuntimeMessage({ type: 'DM_READER_TTS_RESUME' }).catch(() => { });
            readerState.paused = false;
            return;
        }

        if ((readerState.ttsSource === 'cloud' || readerState.ttsSource === 'edge-tts') && readerAudioElement) {
            const playPromise = readerAudioElement.play();
            readerState.isSpeaking = true;
            readerState.paused = false;
            if (playPromise?.catch) {
                playPromise.catch((error) => {
                    updateStatus(error.message || 'Khong the tiep tuc TTS');
                });
            }
            return;
        }

        if (window.speechSynthesis?.resume) {
            window.speechSynthesis.resume();
            readerState.paused = false;
        }
    }

    function sendRuntimeMessage(message) {
        return new Promise((resolve, reject) => {
            try {
                chrome.runtime.sendMessage(message, (response) => {
                    if (chrome.runtime.lastError) {
                        reject(new Error(chrome.runtime.lastError.message));
                        return;
                    }
                    resolve(response || null);
                });
            } catch (err) {
                reject(err);
            }
        });
    }

    function cssEscape(value) {
        if (window.CSS?.escape) return window.CSS.escape(value);
        return String(value).replace(/[^a-zA-Z0-9_-]/g, '\\$&');
    }

    function escHtml(text) {
        const div = document.createElement('div');
        div.textContent = text;
        return div.innerHTML;
    }

    function escAttr(text) {
        return String(text).replace(/"/g, '&quot;');
    }

    // ========================================================================
    // EXPORTS
    // ========================================================================

    window.DeutschMeisterReader = {
        enableReaderMode,
        disableReaderMode,
        toggleReaderMode,
        isReaderActive: () => !!readerOverlay
    };

    console.log(LOG, 'Reader Mode v3 loaded');
})();
