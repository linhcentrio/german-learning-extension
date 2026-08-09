/**
 * DeutschMeister — Learning Extractor
 * ======================================
 * Adapted from VibeClaw/agent/cross-task-learning.js.
 * Extracts German-specific learning patterns from tutor conversations.
 */

/**
 * Extract learnings from a tutor conversation response.
 * @param {string} userMessage - What user asked
 * @param {string} tutorResponse - AI response
 * @param {string} queryType - grammar/pronunciation/vocabulary/exercise
 * @returns {Array} learnings
 */
function extractLearnings(userMessage, tutorResponse, queryType = 'conversation') {
    const learnings = [];

    // 1. Grammar topics studied
    const grammarTopics = [];
    const GRAMMAR_PATTERNS = {
        'Artikel': /\b(der|die|das|artikel)\b/i,
        'Konjugation': /\b(konjugation|chia động từ|conjugat)/i,
        'Kasus': /\b(akkusativ|dativ|nominativ|genitiv|kasus)\b/i,
        'Präpositionen': /\b(präposition|giới từ|preposition)/i,
        'Perfekt': /\b(perfekt|partizip|ge-)/i,
        'Wortstellung': /\b(wortstellung|word order|thứ tự từ)/i,
    };

    for (const [topic, pattern] of Object.entries(GRAMMAR_PATTERNS)) {
        if (pattern.test(userMessage) || pattern.test(tutorResponse)) {
            grammarTopics.push(topic);
        }
    }

    if (grammarTopics.length > 0) {
        learnings.push({
            type: 'grammar_studied',
            topics: grammarTopics,
            lesson: `Đã học grammar: ${grammarTopics.join(', ')}`,
            confidence: 0.8
        });
    }

    // 2. Words encountered in response
    const germanWords = tutorResponse.match(/\b[A-ZÄÖÜ][a-zäöüß]+\b/g) || [];
    const uniqueWords = [...new Set(germanWords)].filter(w => w.length > 2);
    if (uniqueWords.length >= 3) {
        learnings.push({
            type: 'vocabulary_exposure',
            words: uniqueWords.slice(0, 10),
            lesson: `Tiếp xúc ${uniqueWords.length} từ: ${uniqueWords.slice(0, 5).join(', ')}`,
            confidence: 0.6
        });
    }

    // 3. Pronunciation patterns
    if (queryType === 'pronunciation') {
        const phonPatterns = [];
        if (/sch|ch|z|pf|sp|st/i.test(userMessage)) phonPatterns.push('consonant_clusters');
        if (/ü|ö|ä|umlaut/i.test(userMessage)) phonPatterns.push('umlauts');
        if (/ei|au|eu|äu|ie/i.test(userMessage)) phonPatterns.push('diphthongs');
        if (/[Rr]/.test(userMessage)) phonPatterns.push('R_sounds');

        if (phonPatterns.length > 0) {
            learnings.push({
                type: 'pronunciation_practice',
                patterns: phonPatterns,
                lesson: `Luyện phát âm: ${phonPatterns.join(', ')}`,
                confidence: 0.7
            });
        }
    }

    // 4. Exercise performance (if response contains score)
    const scoreMatch = tutorResponse.match(/(\d+)\s*\/\s*(\d+)/);
    if (scoreMatch && queryType === 'exercise') {
        const score = parseInt(scoreMatch[1]);
        const total = parseInt(scoreMatch[2]);
        const pct = Math.round((score / total) * 100);
        learnings.push({
            type: 'exercise_score',
            score, total, percentage: pct,
            lesson: `Bài tập: ${score}/${total} (${pct}%)`,
            confidence: 0.9
        });
    }

    return learnings.slice(0, 5);
}

/**
 * Detect weak areas from accumulated learnings
 */
function detectWeakAreas(learnings) {
    const weakAreas = [];

    // Low exercise scores
    const exerciseScores = learnings.filter(l => l.type === 'exercise_score');
    exerciseScores.forEach(l => {
        if (l.percentage < 60) {
            weakAreas.push(`Low score in exercises (${l.percentage}%)`);
        }
    });

    return weakAreas;
}

// Export
if (typeof window !== 'undefined') {
    window.DMLearningExtractor = { extractLearnings, detectWeakAreas };
}
if (typeof globalThis !== 'undefined') {
    globalThis.DMLearningExtractor = globalThis.DMLearningExtractor || { extractLearnings, detectWeakAreas };
}
