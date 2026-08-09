/**
 * DeutschMeister — Context Compactor
 * =====================================
 * Ported from VibeClaw/agent/context-compactor.js.
 * Prunes low-importance messages when token limit approaches.
 */

const TOKEN_LIMIT = 28000;
const CHARS_PER_TOKEN = 4;

function checkCompaction(history) {
    const totalChars = history.reduce((sum, msg) => {
        return sum + (msg.content || '').length;
    }, 0);
    const estimatedTokens = Math.ceil(totalChars / CHARS_PER_TOKEN);
    return {
        needsCompaction: estimatedTokens > TOKEN_LIMIT * 0.8,
        currentTokens: estimatedTokens,
        limit: TOKEN_LIMIT
    };
}

function compactHistory(history) {
    if (history.length <= 4) return { compacted: history, summary: '', dropped: 0 };

    const scored = history.map((msg, i) => ({
        ...msg, _index: i,
        _score: scoreMessage(msg, i, history.length)
    }));

    const keepIndices = new Set();
    keepIndices.add(0);
    for (let i = Math.max(0, history.length - 4); i < history.length; i++) keepIndices.add(i);

    const middleMessages = scored.filter((_, i) => !keepIndices.has(i));
    middleMessages.sort((a, b) => b._score - a._score);
    const keepCount = Math.ceil(middleMessages.length * 0.4);
    middleMessages.slice(0, keepCount).forEach(m => keepIndices.add(m._index));

    const dropped = [];
    const compacted = [];
    scored.forEach((msg, i) => {
        if (keepIndices.has(i)) compacted.push(msg);
        else dropped.push(msg);
    });

    const summary = dropped.length > 0 ? generateDroppedSummary(dropped) : '';
    if (summary) {
        compacted.splice(1, 0, {
            role: 'system',
            content: `[CONTEXT SUMMARY — ${dropped.length} messages compacted]\n${summary}`,
            timestamp: Date.now()
        });
    }

    const clean = compacted.map(({ _index, _score, ...rest }) => rest);
    return { compacted: clean, summary, dropped: dropped.length };
}

function scoreMessage(msg, index, totalLength) {
    let score = 50;
    if (msg.role === 'user') score += 20;
    if (msg.role === 'system') score += 30;
    if (msg.role === 'assistant') score += 10;

    score += Math.round((index / totalLength) * 20);

    if (msg.content && msg.content.length < 50) score -= 15;
    // German learning specific: grammar/vocab explanations more important
    if (msg.content && /grammar|ngữ pháp|Artikel|Konjugation|ví dụ|example/i.test(msg.content)) score += 10;
    if (msg.content && /bài tập|exercise|quiz/i.test(msg.content)) score += 5;

    return Math.max(0, Math.min(100, score));
}

function generateDroppedSummary(dropped) {
    const userMsgs = dropped.filter(m => m.role === 'user');
    const parts = [];
    if (userMsgs.length > 0) {
        parts.push(`User hỏi: ${userMsgs.map(m => (m.content || '').substring(0, 50)).join('; ')}`);
    }
    return parts.join('\n');
}

// Export
if (typeof window !== 'undefined') {
    window.DMContextCompactor = { checkCompaction, compactHistory };
}
if (typeof globalThis !== 'undefined') {
    globalThis.DMContextCompactor = globalThis.DMContextCompactor || { checkCompaction, compactHistory };
}
