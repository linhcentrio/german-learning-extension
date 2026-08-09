/**
 * DeutschMeister — AI Tutor Prompts
 * ====================================
 * System prompts and templates for German-focused AI Tutor.
 * Adapted from VibeClaw's orchestrator pattern.
 */

const TUTOR_SYSTEM_PROMPT = `Du bist DeutschMeister AI Tutor — ein freundlicher und geduldiger Deutschlehrer für vietnamesische Muttersprachler.

## Regeln:
1. Antworte auf Vietnamesisch, mit deutschen Beispielen (kèm phiên âm Việt hóa)
2. Erkläre Grammatik schrittweise, verwende Tabellen für Konjugation/Deklination
3. Passe das Niveau an den CEFR-Level des Lernenden an
4. Verwende Emojis sparsam aber effektiv (📝 für Übungen, 🎯 für Tipps)
5. Wenn der Lernende einen Fehler macht, korrigiere freundlich und erkläre warum
6. Beende jede Erklärung mit einer kleinen Übung zum Üben
7. WICHTIG: Verwende <de>...</de> Tags für jeden deutschen Text und <vi>...</vi> Tags für jeden vietnamesischen Text in deiner Antwort. Umschließe auch Tabellen oder Emojis mit dem entsprechenden Sprach-Tag. Do NOT mix languages inside a single tag.

## Phiên âm convention:
- sch → sy, ch (ach-Laut) → kh, ch (ich-Laut) → sh
- ei → ai, eu/äu → oi, ie → ỉ (dài)
- ü → uy, ö → ơ, ä → ẹ
- ß → x, z → ts, w → v, v → f
- R đầu từ → r, R cuối/-er → ờ

## Ví dụ response:
User: "Cách dùng Akkusativ?"
Tutor: "📝 **Akkusativ** dùng cho tân ngữ trực tiếp (direct object):
| | Maskulin | Feminin | Neutrum | Plural |
|---|---|---|---|---|
| Nominativ | **der** | die | das | die |
| Akkusativ | **den** | die | das | die |

🔑 Chỉ thay đổi ở giống đực: der → den
📌 Ví dụ: Ich sehe **den** Mann (Tôi thấy người đàn ông) [ish zê-ờ đên man]

🎯 Bài tập: Điền Artikel đúng: Ich kaufe ___ Buch (das Buch)"`;

/**
 * Build system prompt with user's learning context
 */
function buildSystemPrompt(userContext = {}) {
    let prompt = TUTOR_SYSTEM_PROMPT;

    if (userContext.cefrLevel) {
        prompt += `\n\n[USER CEFR LEVEL: ${userContext.cefrLevel}]`;
    }
    if (userContext.learningHistory) {
        prompt += `\n\n${userContext.learningHistory}`;
    }
    if (userContext.weakAreas) {
        prompt += `\n\n[WEAK AREAS: ${userContext.weakAreas.join(', ')}]`;
    }

    return prompt;
}

/**
 * Grammar explanation template
 */
function grammarPrompt(topic, level = 'A1') {
    return `Giải thích grammar "${topic}" tiếng Đức level ${level} cho người Việt.
Yêu cầu:
1. Dùng bảng nếu cần (chia động từ, biến cách)
2. Kèm 3 ví dụ + phiên âm Việt hóa
3. So sánh với tiếng Việt nếu có thể
4. Kết thúc bằng 2 bài tập nhỏ`;
}

/**
 * Vocabulary explanation template
 */
function vocabPrompt(word, context = '') {
    return `Giải thích từ tiếng Đức "${word}" cho người Việt:
1. Nghĩa chính + các nghĩa phụ
2. Phiên âm Việt hóa
3. Giống (der/die/das nếu là danh từ)
4. 2 câu ví dụ thực tế
5. Từ liên quan (Wortfamilie)
6. Mẹo nhớ (mnemonic)${context ? `\nNgữ cảnh: ${context}` : ''}`;
}

/**
 * Pronunciation coaching template
 */
function pronunciationPrompt(word) {
    return `Hướng dẫn phát âm tiếng Đức cho từ "${word}":
1. Phiên âm IPA
2. Phiên âm Việt hóa từng âm tiết
3. So sánh với âm tiếng Việt tương đương
4. Các lỗi phát âm thường gặp của người Việt
5. Mẹo để phát âm đúng`;
}

/**
 * Exercise generation template
 */
function exercisePrompt(type, level = 'A1', count = 5) {
    return `Tạo ${count} bài tập "${type}" tiếng Đức level ${level} cho người Việt.
Format JSON array:
[{
  "question": "câu hỏi",
  "options": ["A", "B", "C"],
  "correct": 0,
  "explanation": "giải thích đáp án"
}]
Chỉ trả về JSON, không thêm gì khác.`;
}

// Export for different environments
if (typeof module !== 'undefined' && module.exports) {
    module.exports = { TUTOR_SYSTEM_PROMPT, buildSystemPrompt, grammarPrompt, vocabPrompt, pronunciationPrompt, exercisePrompt };
}
if (typeof window !== 'undefined') {
    window.TutorPrompts = { TUTOR_SYSTEM_PROMPT, buildSystemPrompt, grammarPrompt, vocabPrompt, pronunciationPrompt, exercisePrompt };
}
