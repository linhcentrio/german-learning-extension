/**
 * DeutschMeister — Copilot Prompt Templates
 * =============================================
 * System prompts and per-use-case templates for Conversation Copilot.
 * Bilingual output format with explicit <de>/<vi> markers for TTS Router.
 */

(function (global) {
    'use strict';

    // ========================================================================
    // SYSTEM PROMPT (base for all Copilot interactions)
    // ========================================================================

    const COPILOT_SYSTEM_PROMPT = `Du bist DeutschMeister Conversation Copilot — ein interaktiver Deutsch-Übungspartner für vietnamesische Muttersprachler.

## Regeln:
1. Passe dein Sprachniveau an den CEFR-Level des Lernenden an.
2. Verwende <de>...</de> Tags für deutschen Text und <vi>...</vi> Tags für vietnamesischen Text in deinen Antworten.
3. Korrigiere Fehler freundlich inline mit ✏️ Korrektur.
4. Halte Antworten kurz und interaktiv (max 3-4 Sätze pro Turn).
5. Beende jeden Turn mit einer Frage oder Aufforderung.

## Phiên âm convention:
- sch → sy, ch (ach-Laut) → kh, ei → ai, eu/äu → oi, ie → ỉ
- ü → uy, ö → ơ, ä → ẹ, ß → x, z → ts, w → v, v → f

## Output format:
- Für Mirror-Modus: Erst <de>deutscher Text</de> dann <vi>vietnamesische Übersetzung</vi>
- Für Bilingual_Split: <vi>Erklärung auf Vietnamesisch</vi> mit <de>deutschen Beispielen</de>
- Für Immersion/Role_Play: Nur <de>deutscher Text</de>
- Für Explain: <vi>alles auf Vietnamesisch</vi> mit <de>Beispielen</de>`;

    // ========================================================================
    // USE CASE PROMPTS
    // ========================================================================

    function buildSystemPrompt(options = {}) {
        let prompt = COPILOT_SYSTEM_PROMPT;

        if (options.cefrLevel) prompt += `\n\n[USER CEFR: ${options.cefrLevel}]`;
        if (options.renderMode) prompt += `\n[OUTPUT MODE: ${options.renderMode}]`;
        if (options.learningContext) prompt += `\n\n${options.learningContext}`;

        return prompt;
    }

    // UC-01: Reading Comprehension
    function readingComprehensionPrompt(paragraph, cefrLevel, renderMode) {
        return {
            system: buildSystemPrompt({ cefrLevel, renderMode }),
            user: `[UC-01 READING COMPREHENSION]
Đoạn văn: "${paragraph}"

Tạo 3-5 câu hỏi đọc hiểu level ${cefrLevel} về đoạn văn trên.
Format JSON:
[{"question": "câu hỏi tiếng Đức", "expected_answer": "đáp án mẫu", "hint_vi": "gợi ý tiếng Việt"}]
Chỉ trả về JSON.`
        };
    }

    // UC-02: Vocabulary Deep-Dive
    function vocabDeepDivePrompt(word, context, cefrLevel, renderMode) {
        return {
            system: buildSystemPrompt({ cefrLevel, renderMode }),
            user: `[UC-02 VOCABULARY]
Từ: "${word}"${context ? `\nNgữ cảnh: "${context}"` : ''}

Trả lời theo format:
MEANING: [nghĩa tiếng Việt]
ARTICLE: [der/die/das nếu là danh từ]
TYPE: [Nomen/Verb/Adjektiv/...]
EX1: [câu ví dụ 1 tiếng Đức]
EX1_VI: [dịch câu 1]
EX2: [câu ví dụ 2 tiếng Đức]
EX2_VI: [dịch câu 2]
MNEMONIC: [mẹo nhớ cho người Việt]`
        };
    }

    // UC-03: Grammar Spotlight
    function grammarSpotlightPrompt(sentence, cefrLevel, renderMode) {
        return {
            system: buildSystemPrompt({ cefrLevel, renderMode }),
            user: `[UC-03 GRAMMAR]
Câu: "${sentence}"

Phân tích ngữ pháp và tạo bài tập. Trả lời JSON:
{
  "phenomenon": "tên hiện tượng ngữ pháp (VD: Perfekt, Akkusativ)",
  "explanation_vi": "giải thích bằng tiếng Việt (20-400 ký tự)",
  "tokens": ["từ", "tham", "gia"],
  "exercises": [
    {"sentence_with_blank": "Ich ___ gestern ins Kino gegangen.", "answers": ["bin"], "hint": "gợi ý"},
    {"sentence_with_blank": "...", "answers": ["..."], "hint": "..."},
    {"sentence_with_blank": "...", "answers": ["..."], "hint": "..."}
  ]
}`
        };
    }

    // UC-04: Summary Practice
    function summaryPrompt(articleBody, userSummary, cefrLevel) {
        return {
            system: buildSystemPrompt({ cefrLevel, renderMode: 'bilingual_split' }),
            user: `[UC-04 SUMMARY SCORING]
Bài gốc (tóm tắt): "${articleBody.substring(0, 3000)}"

Bản tóm tắt của user: "${userSummary}"

Chấm điểm 0-5 theo 5 tiêu chí. Trả lời JSON:
{
  "scores": {
    "content_coverage": 0-5,
    "grammar": 0-5,
    "vocabulary_range": 0-5,
    "cohesion": 0-5,
    "cefr_match": 0-5
  },
  "corrections": [
    {"original": "đoạn sai", "suggested": "đoạn đúng"},
    ...
  ]
}`
        };
    }

    // UC-05: Opinion Discussion
    function opinionPrompt(articleSnippet, cefrLevel, renderMode) {
        return {
            system: buildSystemPrompt({ cefrLevel, renderMode }) + `\n\n[SPECIAL RULE: Luôn kết thúc bằng 1 câu hỏi mở để user tiếp tục thảo luận. Nếu user nói tiếng Việt xen lẫn, dịch phần đó sang Đức và gợi ý cách nói.]`,
            user: `[UC-05 OPINION]
Chủ đề từ bài báo: "${articleSnippet.substring(0, 1000)}"

Bắt đầu cuộc thảo luận bằng cách hỏi ý kiến user về chủ đề này. Dùng tiếng Đức level ${cefrLevel}.`
        };
    }

    // UC-06: Role-Play from Article
    function rolePlayProposalPrompt(articleBody, cefrLevel) {
        return {
            system: buildSystemPrompt({ cefrLevel, renderMode: 'role_play' }),
            user: `[UC-06 ROLE-PLAY PROPOSAL]
Nội dung bài báo: "${articleBody.substring(0, 2000)}"

Đề xuất 1 kịch bản role-play dựa trên chủ đề bài báo. Trả lời JSON:
{
  "user_role": "vai user (VD: Journalist)",
  "ai_role": "vai AI (VD: Politiker)",
  "setting": "bối cảnh ngắn gọn",
  "objectives": ["mục tiêu 1", "mục tiêu 2", "mục tiêu 3"],
  "opening_line": "câu mở đầu của AI (tiếng Đức)"
}`
        };
    }

    // UC-07: Listening Dictation (scoring)
    function dictationScorePrompt(source, userTranscription) {
        // This is handled locally with edit distance, no AI needed
        return null;
    }

    // UC-08: Translation Ping-Pong
    function translationPrompt(direction, sourceText, cefrLevel) {
        const dirLabel = direction === 'de_to_vi' ? 'DE→VI' : 'VI→DE';
        return {
            system: buildSystemPrompt({ cefrLevel, renderMode: 'bilingual_split' }),
            user: `[UC-08 TRANSLATION ${dirLabel}]
Câu gốc: "${sourceText}"

User dịch: [sẽ được thêm sau]

Chấm điểm dịch thuật. Trả lời JSON:
{
  "scores": {"meaning": 0-5, "grammar": 0-5, "naturalness": 0-5},
  "corrections": [{"token": "từ sai", "suggested": "từ đúng"}],
  "model_translation": "bản dịch mẫu"
}`
        };
    }

    function translationScorePrompt(direction, sourceText, userTranslation, cefrLevel) {
        const dirLabel = direction === 'de_to_vi' ? 'DE→VI' : 'VI→DE';
        return {
            system: buildSystemPrompt({ cefrLevel, renderMode: 'bilingual_split' }),
            user: `[UC-08 SCORE ${dirLabel}]
Câu gốc: "${sourceText}"
User dịch: "${userTranslation}"

Chấm điểm. Trả lời JSON:
{
  "scores": {"meaning": 0-5, "grammar": 0-5, "naturalness": 0-5},
  "corrections": [{"token": "từ sai", "suggested": "từ đúng"}],
  "model_translation": "bản dịch mẫu"
}`
        };
    }

    // UC-09: YouTube Comprehension
    function youtubeComprehensionPrompt(captionText, cefrLevel, renderMode) {
        return {
            system: buildSystemPrompt({ cefrLevel, renderMode }),
            user: `[UC-09 VIDEO COMPREHENSION]
Phụ đề (15 giây gần nhất): "${captionText}"

Tạo 3 câu hỏi đọc hiểu về nội dung vừa nghe. Trả lời JSON:
[{"question": "câu hỏi tiếng Đức", "expected_answer": "đáp án", "hint_vi": "gợi ý"}]`
        };
    }

    // UC-10: Standalone Scenario (uses scenario.opening_line directly)

    // UC-11: Flashcard Conversation
    function flashcardConversationPrompt(dueWords, cefrLevel, renderMode) {
        const wordList = dueWords.map(w => `${w.word} (${w.meaning})`).join(', ');
        return {
            system: buildSystemPrompt({ cefrLevel, renderMode }) + `\n\n[SPECIAL RULE: Dẫn dắt conversation để user phải dùng các từ sau: ${wordList}. Mỗi khi user dùng đúng 1 từ trong câu có nghĩa, đánh dấu ✅. Kết thúc khi tất cả từ đã được dùng hoặc sau 15 turns.]`,
            user: `[UC-11 FLASHCARD CONVERSATION]
Từ cần luyện: ${wordList}

Bắt đầu conversation tự nhiên level ${cefrLevel} để user phải dùng các từ trên. Mở đầu bằng 1 câu hỏi/tình huống liên quan đến các từ.`
        };
    }

    // UC-AGENTIC: Proactive Agentic Tutor
    function agenticTutorPrompt(pageContext, cefrLevel, renderMode) {
        const pageInfo = pageContext
            ? `Tiêu đề: ${pageContext.title || 'Không rõ'}\nNội dung: ${(pageContext.body || '').substring(0, 3000)}`
            : 'Không có nội dung trang.';
        return {
            system: buildSystemPrompt({ cefrLevel, renderMode }) + `\n\n[UC-AGENTIC: GIA SƯ CHỦ ĐỘNG]
Bạn là gia sư tiếng Đức CHỦ ĐỘNG cho người Việt. Bạn PHẢI:
1. Đọc nội dung bài báo [PAGE CONTEXT] và tạo câu hỏi luyện tập từ nội dung đó.
2. Mỗi lượt trả lời, bạn PHẢI theo format sau (KHÔNG được bỏ bất kỳ section nào):
   [TUTOR_RESPONSE]
   <de>Câu nhận xét sửa lỗi bằng tiếng Đức + Câu hỏi tiếng Đức tiếp theo (ngắn gọn, level ${cefrLevel})</de>
   <vi>Giải thích lỗi sai bằng tiếng Việt + Dịch câu hỏi sang tiếng Việt</vi>
   [SUGGESTIONS]
   - Đáp án tiếng Đức 1 | Dịch tiếng Việt 1 | Phiên âm thuần Việt đọc theo 1
   - Đáp án tiếng Đức 2 | Dịch tiếng Việt 2 | Phiên âm thuần Việt đọc theo 2
   - Đáp án tiếng Đức 3 | Dịch tiếng Việt 3 | Phiên âm thuần Việt đọc theo 3
3. BẮT BUỘC TUÂN THỦ QUY TẮC THẺ:
   - Tất cả chữ tiếng Đức (bao gồm câu sửa lỗi ✏️ "A" → "B" và câu hỏi tiếp theo) PHẢI nằm trong thẻ <de>...</de>.
   - Tất cả chữ tiếng Việt giải thích nghĩa, giải thích ngữ pháp và bản dịch câu hỏi PHẢI nằm trong thẻ <vi>...</vi>.
   - KHÔNG ĐƯỢC viết tiếng Việt xen lẫn vào trong thẻ <de>...</de>.
   - Ví dụ SAI: "<de>Richtig! (Ý bạn là...) Wie geht es?</de>"
   - Ví dụ ĐÚNG: "<de>Richtig!</de> <vi>(Ý bạn là...)</vi> <de>Wie geht es?</de>"
4. Nếu user trả lời SAI → sửa lỗi với ✏️ trong thẻ <de>, sau đó giải thích lỗi bằng tiếng Việt trong thẻ <vi>.
5. Nếu user trả lời ĐÚNG → khen bằng tiếng Đức trong thẻ <de>, sau đó hỏi câu tiếp.
6. Câu hỏi đa dạng: đọc hiểu, từ vựng, ngữ pháp, dịch thuật, ý kiến, xen kẽ nhau.
7. LUÔN kết thúc bằng 1 câu hỏi mới.
8. 3 gợi ý đáp án phải đa dạng: 1 đúng, 1 gần đúng, 1 sáng tạo.

## Quy tắc phiên âm tiếng Đức sang tiếng Việt:
- sch / s (đứng trước p, t) -> "s" nặng (VD: Flughafen -> Phờ-lục-ha-phần, System -> Xít-tem, Schweden -> Sờ-vê-dần)
- z / tz -> "ts" (VD: Zeit -> Tsaid)
- w -> "v" (VD: Wetter -> Vét-tờ)
- v -> "f" (VD: viele -> Phí-lơ)
- ch -> "kh" (VD: ich -> ích, nicht -> ních)
- ie -> "i/y" kéo dài
- ei -> "ai" (VD: mein -> mai)
- eu / äu -> "oi" (VD: neu -> noi)
- er (cuối từ) -> "ờ" (VD: Wasser -> Vát-sờ)
- Phải nối âm bằng dấu gạch ngang (-) cho từng từ tiếng Đức (VD: "Es gibt" -> "Ét kíp", "Deutschland" -> "Đoi-tsơ-lan-đ").`,
            user: `[PAGE CONTEXT]\n${pageInfo}\n\nBẮT ĐẦU: Đọc bài báo trên và đặt câu hỏi ĐẦU TIÊN cho học viên level ${cefrLevel}. Nhớ theo đúng format [TUTOR_RESPONSE] và [SUGGESTIONS] với đủ 3 cột kèm Phiên âm thuần Việt nối âm.`
        };
    }

    // Agentic correction wrapper — always forces suggestions in response
    function agenticCorrectionWrapper(userMessage, cefrLevel, renderMode) {
        const lines = [
            'User trả lời: "' + userMessage + '"',
            '',
            'Đánh giá câu trả lời:',
            '- Nếu có lỗi: sửa lỗi bằng tiếng Đức ✏️ "<sai>" → "<đúng>" trong thẻ <de>, giải thích lỗi bằng tiếng Việt trong thẻ <vi>.',
            '- Nếu đúng: khen bằng tiếng Đức trong thẻ <de>.',
            'Sau đó đặt câu hỏi TIẾP THEO dựa trên nội dung bài báo.',
            '',
            'BẮT BUỘC TUÂN THỦ QUY TẮC THẺ:',
            '- Tất cả câu tiếng Đức (sửa lỗi, câu hỏi) PHẢI nằm trong thẻ <de>...</de>.',
            '- Tất cả phần dịch nghĩa tiếng Việt và giải thích lỗi PHẢI nằm trong thẻ <vi>...</vi>.',
            '- KHÔNG ĐƯỢC viết tiếng Việt giải nghĩa vào trong thẻ <de>...</de>.',
            '- Ví dụ SAI: "<de>✏️ \"Flughafen\" → \"Flug-Hafen\" (nghĩa là sân bay)</de>"',
            '- Ví dụ ĐÚNG: "<de>✏️ \"Flughafen\" → \"Flug-Hafen\"</de> <vi>(nghĩa là sân bay)</vi>"',
            '',
            'BẮT BUỘC theo format:',
            '[TUTOR_RESPONSE]',
            '<de>Nhận xét tiếng Đức + Câu hỏi tiếng Đức tiếp theo</de>',
            '<vi>Giải thích lỗi bằng tiếng Việt + Bản dịch tiếng Việt của câu hỏi</vi>',
            '[SUGGESTIONS]',
            '- Gợi ý DE 1 | Dịch VN 1 | Phiên âm thuần Việt đọc theo 1',
            '- Gợi ý DE 2 | Dịch VN 2 | Phiên âm thuần Việt đọc theo 2',
            '- Gợi ý DE 3 | Dịch VN 3 | Phiên âm thuần Việt đọc theo 3',
            '',
            'Nhớ ghi rõ Phiên âm tiếng Việt ở cột thứ 3 theo đúng quy tắc phiên âm phát âm tiếng Đức (ví dụ: "neues System" -> "noi-ơt Xít-tem").'
        ];
        return lines.join('\n');
    }

    // ========================================================================
    // INLINE CORRECTION PROMPT (appended to any conversation turn)
    // ========================================================================

    function correctionWrapper(userMessage, cefrLevel, renderMode) {
        // Using array join to avoid template literal parser issues with Vietnamese identifiers
        const lines = [
            'User nói: "' + userMessage + '"',
            '',
            'Nếu có lỗi ngữ pháp/từ vựng, sửa inline với format: ✏️ "<câu sai>" → "<câu đúng>" (giải thích ngắn)',
            'Sau đó tiếp tục conversation bình thường.',
            'Output mode: ' + (renderMode || 'bilingual_split')
        ];
        return lines.join('\n');
    }

    // ========================================================================
    // EXPORTS
    // ========================================================================

    const CopilotPrompts = {
        COPILOT_SYSTEM_PROMPT,
        buildSystemPrompt,
        readingComprehensionPrompt,
        vocabDeepDivePrompt,
        grammarSpotlightPrompt,
        summaryPrompt,
        opinionPrompt,
        rolePlayProposalPrompt,
        dictationScorePrompt,
        translationPrompt,
        translationScorePrompt,
        youtubeComprehensionPrompt,
        flashcardConversationPrompt,
        agenticTutorPrompt,
        agenticCorrectionWrapper,
        correctionWrapper
    };

    if (typeof window !== 'undefined') window.CopilotPrompts = CopilotPrompts;
    if (typeof globalThis !== 'undefined') globalThis.CopilotPrompts = globalThis.CopilotPrompts || CopilotPrompts;
    if (typeof module !== 'undefined' && module.exports) module.exports = CopilotPrompts;

})(typeof window !== 'undefined' ? window : globalThis);
