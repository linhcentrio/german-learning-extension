# Requirements Document — Conversation Copilot

## Introduction

The Conversation Copilot is a unified AI-driven practice surface inside the DeutschMeister Chrome Extension that lets Vietnamese speakers practice German conversation, vocabulary, grammar, and comprehension with an AI partner. The Copilot operates in two top-level modes:

1. **Page-context mode** — the user is reading a German webpage (news article, blog, YouTube video). The Copilot extracts the readable content and generates contextual exercises (comprehension Q&A, vocabulary drill, grammar spotlight, summary practice, translation, role-play, listening dictation).
2. **Standalone scenario mode** — pre-defined role-play scenarios (hotel booking, restaurant, doctor, job interview, asking directions) that run independently of any webpage.

The Copilot enforces a bilingual language policy (Vietnamese ↔ German) that adapts to the learner's CEFR level, reuses existing DeutschMeister modules (Phonetic Mapper, SRS Engine, Learning Memory, TTS Engine, STT Engine, Provider Manager, Tutor Orchestrator pattern), and introduces the missing capabilities needed for free-form voice conversation (continuous STT with VAD, streaming AI responses, and a bilingual TTS router that splits DE/VI segments to the correct voice).

This document captures functional requirements (entry points, mode behaviors, per-use-case interactions, language policy), non-functional requirements (performance, privacy, accessibility, offline behavior), and a Correctness Properties section that drives property-based testing.

## Glossary

- **Copilot** — the Conversation Copilot feature defined by this document; a conversational UI surface with an orchestrator, a bilingual TTS router, a continuous STT engine, a scenario runner, and a page-context extractor.
- **Orchestrator** — the state machine that routes user turns to the AI provider, manages conversation history, applies the Language Policy, and emits events. Analogous to the existing `TutorOrchestrator` but extended for voice-first turn-taking.
- **Page_Extractor** — the module that derives a clean readable text snapshot of the active tab (title, headings, paragraphs, topic vocabulary) for page-context exercises. Reuses existing `ContextLearning` and the reader-mode Readability pipeline.
- **Scenario_Runner** — the module that loads a scenario definition (role, setting, objectives, sample turns) and tracks objective completion during role-play.
- **TTS_Router** — a bilingual text-to-speech router that segments an output string into DE and VI runs and dispatches each run to the correct voice (German voice for DE, Vietnamese voice for VI).
- **STT_Engine** — the speech-to-text engine. Must be extended for the Copilot to support continuous listening with Voice Activity Detection and auto-restart on silence.
- **Provider_Manager** — the existing multi-provider AI router (Gemini CDP/OAuth/API, OpenAI Codex pool). The Copilot calls it through the existing `GEMINI_CHAT` message channel.
- **Learning_Memory** — the existing local daily + long-term memory store under `knowledge/learning-memory.js`. The Copilot writes session summaries and flagged vocabulary to it.
- **SRS_Engine** — the existing SM-2 spaced-repetition engine that stores flashcards. The Copilot reads due cards for UC-11 and writes new cards when the user confirms a word.
- **Phonetic_Mapper** — the existing German → Vietnamese phonetic transcription module.
- **FAB** — the floating action button injected by the content script on every webpage; the primary entry point for page-context mode.
- **Side_Panel** — the Chrome side panel UI; hosts the standalone Copilot tab.
- **Turn** — a single exchange pair: one user message (text or voice) plus one assistant message.
- **CEFR** — Common European Framework of Reference for Languages; levels A0, A1, A2, B1, B2, C1, C2. Used to calibrate difficulty and language policy.
- **SRS** — Spaced Repetition System; DeutschMeister uses the SM-2 algorithm.
- **VAD** — Voice Activity Detection; client-side detection of speech vs. silence, used by the continuous STT to decide when a user turn ends.
- **TTS** — Text-to-Speech.
- **STT** — Speech-to-Text.
- **SAPI5** — Microsoft Speech API version 5; the Windows voice backend that `chrome.tts` delegates to. DeutschMeister does not call SAPI5 directly; it uses `chrome.tts` and Web Speech `speechSynthesis`.
- **Edge_TTS** — a local HTTP server wrapper around Microsoft Edge's online neural voices, used as a high-quality TTS fallback when offline neural voices are unavailable.
- **EARS** — Easy Approach to Requirements Syntax; the requirement pattern used in this document.
- **Readability** — Mozilla's Readability.js library (already bundled) that extracts the readable article body of a webpage.
- **Language_Policy** — the deterministic function that maps `(cefr_level, mode, turn_intent)` to an output language composition `(chat_lang, tts_lang, user_input_lang)`.
- **Immersion** — Language Policy preset: full German for chat, TTS, and user input.
- **Mirror** — Language Policy preset: German chat and TTS with Vietnamese translation shown below each German line.
- **Bilingual_Split** — Language Policy preset: Vietnamese chat for explanation with German TTS for examples.
- **Explain** — Language Policy preset: Vietnamese chat and Vietnamese TTS; user inputs German.
- **Role_Play** — Language Policy preset: German only, in-character (no meta-commentary from the assistant).
- **Adaptive** — Language Policy preset: the Orchestrator auto-selects one of the other presets per turn based on CEFR level and confusion signals (repeated errors, explicit "không hiểu", low STT confidence).
- **Confusion_Signal** — any of: user types/says "không hiểu" / "ich verstehe nicht" / "huh" / "?", two consecutive incorrect answers on the same exercise, STT confidence below 0.5, or user idle for more than the configured turn timeout.
- **Scenario** — a JSON-defined role-play setting with fields `id`, `title`, `setting`, `user_role`, `ai_role`, `cefr_level`, `objectives` (ordered list of conversational goals), and `sample_turns`.
- **Objective** — a single measurable conversational goal inside a Scenario (for example, "the user books a room for two nights"); tracked monotonically by the Scenario_Runner.
- **Segment** — a contiguous run of characters in an output string that belongs to a single language (DE or VI). The TTS_Router splits outputs into Segments.
- **Round_Trip** — a property-based test pattern where an operation composed with its inverse must return the original input (used here for segment-parse ↔ segment-print and scenario-save ↔ scenario-load).

## Requirements

### Requirement 1: Copilot entry points

**User Story:** As a learner reading a German webpage, I want to open the Conversation Copilot from multiple places, so that I can start practicing without leaving my current context.

#### Acceptance Criteria

1. THE Copilot SHALL expose a FAB injected by the content script on every webpage where the extension is active, and the FAB SHALL become interactive within 1 second of the page's `document_idle` event.
2. WHEN the user presses the FAB and holds it in place for 500 ms or longer with no more than 10 px of pointer movement before releasing, THE Copilot SHALL display a long-press menu containing a "💬 Practice" entry that opens the Copilot overlay in page-context mode for the current tab.
3. IF the user releases the FAB before 500 ms, OR moves the pointer by more than 10 px during the press, THEN THE Copilot SHALL treat the gesture as a short tap and SHALL NOT display the long-press menu.
4. THE Copilot SHALL register a Side_Panel tab labelled "🎧 Conversation" that opens the Copilot UI in standalone scenario mode within 1 second of the Side_Panel becoming visible.
5. THE Copilot SHALL register a context-menu entry labelled "Luyện hội thoại về đoạn này" on the browser context menu.
6. WHEN the user right-clicks a non-empty text selection of between 1 and 5000 characters on any webpage where the extension is active, THE Copilot SHALL make the "Luyện hội thoại về đoạn này" entry visible in the context menu.
7. IF the user's text selection exceeds 5000 characters, THEN THE Copilot SHALL still show the context-menu entry, AND WHEN the user invokes the entry THE Copilot SHALL truncate the selection to the first 5000 characters and SHALL display a non-blocking notice that the selection was truncated.
8. WHEN the user invokes the "Luyện hội thoại về đoạn này" entry, THE Copilot SHALL open the Copilot overlay in page-context mode with the selected text pre-loaded as the active context.
9. THE Copilot SHALL expose a "Start scenario" launcher on the Dashboard page that lists every Scenario provided by the Scenario_Runner as a selectable entry, ordered by Scenario title ascending, and SHALL render the launcher list within 1 second of the Dashboard becoming visible.
10. IF the Scenario_Runner reports zero available Scenarios, THEN THE Copilot SHALL display "Chưa có kịch bản nào" on the Dashboard in place of the Scenario list and SHALL NOT show a selection control.
11. WHEN the user selects a Scenario from the Dashboard launcher, THE Copilot SHALL open the selected Scenario in the Side_Panel.

### Requirement 2: Page-context mode

**User Story:** As a learner reading a German article, I want the Copilot to generate exercises from what I am reading, so that my practice is relevant to my current interest.

#### Acceptance Criteria

1. WHEN the Copilot is opened in page-context mode, THE Page_Extractor SHALL produce a page snapshot within 3 seconds containing the page title (truncated to at most 200 characters), the readable article body, an ordered list of paragraphs (at most 200 entries), and up to 30 topic vocabulary entries, where "readable article body" is defined as the concatenation of the paragraph texts and "readable words" is the count of whitespace-separated tokens in that body.
2. THE Page_Extractor SHALL exclude from the page snapshot every `<nav>`, `<header>`, `<footer>`, `<script>`, `<style>`, and `<aside>` element, every element with role `navigation`, `banner`, `complementary`, or `contentinfo`, and every element whose `id` or `class` attribute contains the case-insensitive substrings `ad`, `ads`, `advert`, `banner`, `sponsor`, or `promo`.
3. WHEN the page snapshot contains fewer than 50 readable words, THE Copilot SHALL display the message "Trang này không có đủ nội dung tiếng Đức để luyện tập" and SHALL NOT start an exercise.
4. WHEN the Page_Extractor produces a page snapshot, THE Copilot SHALL classify the page type deterministically as `youtube` when `location.hostname` equals `www.youtube.com` or `youtube.com` and the path matches `/watch`, as `article` when the snapshot contains at least one paragraph of 50 or more readable words and the page type is not `youtube`, and as `general` otherwise; and THE Copilot SHALL present a menu of UC-01 through UC-11 filtered to the use cases supported by the classified page type.
5. WHERE the active tab is classified as `youtube`, THE Copilot SHALL additionally offer UC-09 (video comprehension) in the page-context mode menu.
6. WHERE the active tab is classified as `youtube`, THE Page_Extractor SHALL attempt subtitle extraction as described in Requirement 12.
7. IF the Page_Extractor fails to produce a page snapshot within 3 seconds or throws an error, THEN THE Copilot SHALL display "Không thể trích xuất nội dung trang này" and SHALL NOT open the page-context mode menu.

### Requirement 3: Standalone scenario mode

**User Story:** As a learner, I want to role-play pre-defined everyday scenarios, so that I can practice practical German conversations without needing a webpage.

#### Acceptance Criteria

1. THE Copilot SHALL ship with at least five built-in Scenarios: hotel booking, restaurant ordering, doctor visit, job interview, and asking directions.
2. EACH Scenario SHALL declare `id`, `title`, `setting`, `user_role`, `ai_role`, `cefr_level` (one of `A1`, `A2`, `B1`, `B2`, `C1`), `objectives` (ordered list of 2 to 8 entries), and `sample_turns` fields.
3. WHEN the user starts a Scenario by selecting a valid `id`, THE Scenario_Runner SHALL initialise the conversation by producing the first assistant turn in the configured `ai_role` within 3 seconds and SHALL display the ordered `objectives` list with every objective marked incomplete.
4. WHEN the user produces a turn, THE Scenario_Runner SHALL request the Provider_Manager to evaluate the turn against each incomplete Objective in its ordered position and SHALL emit an `objective-completed` event carrying the Objective's ordered index for each Objective that the Provider_Manager reports satisfied.
5. THE Scenario_Runner SHALL treat objective completion as monotonic: once an Objective is marked complete within a session, THE Scenario_Runner SHALL NOT mark that same Objective incomplete again within the same session.
6. WHEN all Objectives in the active Scenario are complete, THE Copilot SHALL display a summary containing the total count of user turns, the list of completed Objectives in completion order, and a CEFR-calibrated feedback paragraph of 50 to 200 words generated by the Provider_Manager.
7. IF the user attempts to start a Scenario with an `id` that is not registered in the Scenario_Runner, THEN THE Scenario_Runner SHALL display "Kịch bản không tồn tại" and SHALL NOT initialise a conversation or mutate Scenario state.
8. IF the Provider_Manager fails to return the first assistant turn or an objective evaluation within 30 seconds, THEN THE Scenario_Runner SHALL preserve the current session state, SHALL display "Không nhận được phản hồi từ AI", and SHALL allow the user to retry the turn.
9. WHEN the user explicitly ends a Scenario before all Objectives are complete, THE Scenario_Runner SHALL discard the session state and SHALL NOT display the summary described in acceptance criterion 6.

### Requirement 4: UC-01 Reading comprehension Q&A

**User Story:** As a learner reading a German paragraph, I want the Copilot to ask me comprehension questions, so that I can verify I understood the content.

#### Acceptance Criteria

1. IF the user selects a paragraph with fewer than 20 readable words, THEN THE Copilot SHALL display "Đoạn văn quá ngắn để luyện đọc hiểu" and SHALL NOT start a UC-01 session.
2. WHEN the user selects UC-01 and picks a paragraph with at least 20 readable words from the page snapshot, THE Copilot SHALL request the Provider_Manager to generate between three and five comprehension questions calibrated to the user's CEFR level, treating an unset or unknown CEFR level as `A2`, with a generation timeout of 20 seconds.
3. IF the Provider_Manager does not return between three and five questions within 20 seconds, THEN THE Copilot SHALL display "Không tạo được câu hỏi. Hãy thử lại." and SHALL offer a "Retry" control that re-issues the same generation request up to two additional times.
4. THE Copilot SHALL present one question per Turn and SHALL wait for the user's answer before showing the next question.
5. WHEN the user submits an answer, THE Copilot SHALL send the answer and the source paragraph to the Provider_Manager for scoring with a scoring timeout of 15 seconds, and SHALL display a correctness verdict and an explanation of at most 300 characters.
6. IF the Provider_Manager does not return a verdict within 15 seconds, THEN THE Copilot SHALL display "Không chấm được câu trả lời. Hãy thử lại." and SHALL NOT count the attempt toward the consecutive-incorrect counter described in acceptance criterion 7.
7. IF the user's answer is graded incorrect two times consecutively on the same question, THEN within 500 ms of the second incorrect verdict THE Copilot SHALL reveal the correct answer, log the weakness via `Learning_Memory.logWeakArea`, and advance to the next question.
8. WHEN the user has answered the last question of the generated set, THE Copilot SHALL end the UC-01 session and SHALL display a summary listing the question count and the per-question verdicts.

### Requirement 5: UC-02 Vocabulary deep-dive

**User Story:** As a learner, I want to pick an unknown word from the article and practice it in sentences, so that I can move it into active vocabulary.

#### Acceptance Criteria

1. WHEN the user selects UC-02, THE Copilot SHALL display the page snapshot's topic vocabulary list sorted by descending frequency count, with ties broken by ascending lexicographic order of the lemma, and with each entry showing the lemma, the Phonetic_Mapper transcription, and the frequency count.
2. IF the page snapshot's topic vocabulary list is empty, THEN THE Copilot SHALL display "Không tìm thấy từ vựng phù hợp trong trang này" and SHALL NOT allow further UC-02 interaction.
3. WHEN the user picks a word from the list, THE Copilot SHALL request the Provider_Manager to produce a deep-dive within 10 seconds containing the meaning in Vietnamese, the article (`der`, `die`, or `das`) if the word is a noun, two example sentences in German, and one mnemonic.
4. IF the Provider_Manager fails to return the deep-dive within 10 seconds or returns a response missing any required field, THEN THE Copilot SHALL display "Không tải được chi tiết từ. Hãy thử lại." and SHALL offer a control to retry the request.
5. WHEN the Copilot has presented the deep-dive, THE Copilot SHALL prompt the user to produce two German sentences that use the selected word, and for each submission the Copilot SHALL display a grammatical-correctness integer score from 0 to 100 and a word-use integer score from 0 to 100.
6. IF the user submits an empty sentence or a sentence that does not contain the selected word matched case-insensitively, THEN THE Copilot SHALL display a validation message and SHALL NOT score the submission or count it toward the two-sentence requirement.
7. WHEN the user confirms a visible "Add to flashcards" control, THE Copilot SHALL call `SRS_Engine.addCard` with the selected word, the Phonetic_Mapper transcription, and the Vietnamese meaning, and SHALL call `Learning_Memory.logWordLearned`, regardless of the scores produced in acceptance criterion 5.
8. IF `SRS_Engine.addCard` or `Learning_Memory.logWordLearned` fails, THEN THE Copilot SHALL display "Không lưu được flashcard. Hãy thử lại." and SHALL keep the "Add to flashcards" control enabled so the user can retry.

### Requirement 6: UC-03 Grammar spotlight

**User Story:** As a learner, I want to pick a sentence from the article and have the Copilot explain its grammar, so that I learn grammar in authentic context.

#### Acceptance Criteria

1. WHEN the user selects UC-03 and picks a single sentence of 1 to 500 characters from the page snapshot, THE Copilot SHALL request the Provider_Manager to produce a grammar breakdown that names one grammatical phenomenon using standard German grammar terminology (for example, `Perfekt`, `Akkusativ`, `Nebensatz`), provides a Vietnamese explanation of 20 to 400 characters, and lists every token from the selected sentence that participates in the phenomenon.
2. WHEN the grammar breakdown is displayed, THE Copilot SHALL generate exactly three practice sentences of 3 to 30 tokens each that each contain the same named grammatical phenomenon, SHALL present them one at a time as a fill-in-the-blank or reordering task, and SHALL prompt the user to submit a completion for each before advancing to the next.
3. WHEN the user submits a completion for a practice sentence, THE Copilot SHALL grade it as correct only if every required answer matches at least one acceptable answer supplied by the Provider_Manager under case-insensitive comparison, and SHALL display a per-sentence pass or fail indicator together with the expected answer whenever the submission is graded incorrect.
4. WHEN the user has submitted completions for all three practice sentences with at least two graded correct, THE Copilot SHALL call `Learning_Memory.logGrammarMastered` exactly once per session with the grammatical phenomenon name.
5. IF the Provider_Manager fails to return a grammar breakdown or the three practice sentences within 15 seconds, or returns a response missing the phenomenon name, Vietnamese explanation, token citations, or three practice sentences, THEN THE Copilot SHALL display an error indicating the grammar spotlight could not be produced, SHALL allow the user to retry or pick a different sentence, and SHALL NOT call `Learning_Memory.logGrammarMastered`.

### Requirement 7: UC-04 Summary practice

**User Story:** As a learner, I want to write a short summary of an article in German and receive feedback, so that I practice productive writing.

#### Acceptance Criteria

1. WHEN the user selects UC-04, THE Copilot SHALL display the full article body and SHALL prompt the user to write a summary of between 50 and 150 German words.
2. WHEN the user submits a summary containing between 50 and 150 whitespace-separated tokens, THE Copilot SHALL request the Provider_Manager to return integer scores from 0 to 5 on five axes (content coverage, grammatical accuracy, vocabulary range, cohesion, CEFR-level match) and up to 20 corrections, each correction carrying the original segment from the user's text and a suggested replacement.
3. IF the user submits a summary outside the 50 to 150 token range, THEN THE Copilot SHALL reject the submission with a message stating the required range and the current token count, and SHALL retain the submitted text in the editor.
4. IF the Provider_Manager fails to return the five axis scores and correction list within 30 seconds, THEN THE Copilot SHALL display an error indicating the summary could not be graded and SHALL retain the submitted text in the editor for retry.
5. WHEN the Provider_Manager response is received, THE Copilot SHALL display the five axis scores as a bar chart with one bar per axis on a fixed 0 to 5 scale and SHALL display each correction as a diff between the original segment and the suggested replacement.

### Requirement 8: UC-05 Opinion discussion

**User Story:** As a B1 or higher learner, I want to discuss my opinion about an article with the Copilot, so that I practice free-form conversation.

#### Acceptance Criteria

1. WHERE the user's stored CEFR level is `B1`, `B2`, `C1`, or `C2`, THE Copilot SHALL display UC-05 as a selectable entry in the page-context mode menu.
2. WHERE the user's stored CEFR level is unset, unknown, or `A0`, `A1`, or `A2`, THE Copilot SHALL NOT display UC-05 in the page-context mode menu.
3. WHEN a UC-05 session starts, THE Copilot SHALL apply the Immersion Language_Policy preset as the default effective policy for that session.
4. WHEN the user sets the Language_Policy via the Copilot controls during an active UC-05 session to Mirror or Adaptive, THE Copilot SHALL apply the selected preset on every subsequent Turn within the same session.
5. WHEN the user submits a Turn during an active UC-05 session, THE Copilot SHALL return a reply that contains at least one open-ended follow-up question addressing the content of the user's Turn.
6. WHEN the user submits a message whose trimmed, case-insensitive full content equals the string `/stop`, OR WHEN the user closes the Copilot, THE Copilot SHALL terminate the active UC-05 session and SHALL NOT generate further Turns for that session.

### Requirement 9: UC-06 Role-play from article context

**User Story:** As a learner, I want to role-play a conversation derived from the article topic, so that I apply article vocabulary in a speaking context.

#### Acceptance Criteria

1. IF the page snapshot `readable article body` contains fewer than 200 characters when the user selects UC-06, THEN THE Copilot SHALL display "Trang này không đủ nội dung để tạo vai diễn" and SHALL NOT initiate the role proposal request.
2. WHEN the user selects UC-06 and the article body contains at least 200 characters, THE Copilot SHALL request the Provider_Manager to propose a role pair (`user_role`, `ai_role`) and a setting derived from the page snapshot, truncating the article body injected into the request to at most 8000 characters and applying a 20-second response timeout.
3. IF the Provider_Manager does not return a valid role proposal within the 20-second timeout, THEN THE Copilot SHALL display "Không tạo được vai diễn, vui lòng thử lại" and SHALL offer a control to retry the request up to two times before ending UC-06.
4. WHEN the Provider_Manager returns a valid role proposal, THE Copilot SHALL display the proposed `user_role`, `ai_role`, and setting to the user together with controls to confirm or reject the proposal.
5. WHEN the user rejects the proposal, THE Copilot SHALL request a new role proposal subject to the same acceptance criteria as criteria 2 and 3.
6. WHEN the user confirms the proposed roles, THE Scenario_Runner SHALL start a session using the Role_Play Language_Policy preset, SHALL inject the truncated article body as background material into the system prompt, and SHALL generate between three and five Objectives whose text references tokens or concepts present in the article body.

### Requirement 10: UC-07 Listening dictation

**User Story:** As a learner, I want the Copilot to read a German sentence aloud and have me type what I heard, so that I practice listening and spelling.

#### Acceptance Criteria

1. WHEN the user selects UC-07, THE Copilot SHALL pick one sentence from the page snapshot whose CEFR tag is at or below the user's stored CEFR level and whose length is between 20 and 200 characters inclusive, and SHALL dispatch the selected sentence to the TTS_Router within 2 seconds.
2. IF no sentence in the page snapshot matches the CEFR and length criteria when the user selects UC-07, THEN THE Copilot SHALL NOT open a dictation session and SHALL display the non-blocking message "Không tìm thấy câu phù hợp trong trang này".
3. IF sentence picking or TTS dispatch fails or does not complete within 2 seconds, THEN THE Copilot SHALL discard the partial UC-07 session without displaying a modal or blocking error, SHALL reset the UC-07 state indicator to idle, and SHALL allow the user to retrigger UC-07.
4. WHILE the TTS utterance is being dispatched or played, and until the user submits a transcription, THE Copilot SHALL hide the source sentence text from the UI.
5. WHEN the user submits a non-empty transcription of at most 500 characters, THE Copilot SHALL compute a per-character diff between the submission and the source sentence and SHALL display the rendered diff together with a score equal to `min(100, max(0, round((1 - editDistance / max(len(source), 1)) * 100)))`.
6. IF the submitted transcription is empty or exceeds 500 characters, THEN THE Copilot SHALL reject the submission without incrementing the score attempt counter and SHALL display a validation message indicating that the transcription must contain between 1 and 500 characters.
7. WHEN the user submits a transcription, THE Copilot SHALL reveal the source sentence text alongside the score and diff so the user can compare the submission against the source.
8. WHEN the user presses "Replay" and the user has not yet submitted a transcription for the current sentence, THE TTS_Router SHALL replay the same sentence without incrementing the score attempt counter, up to a maximum of 5 replays per sentence.

### Requirement 11: UC-08 Translation ping-pong

**User Story:** As a learner, I want to translate sentences back and forth between German and Vietnamese, so that I build two-way fluency.

#### Acceptance Criteria

1. WHEN the user selects UC-08, THE Copilot SHALL alternate the translation direction between DE→VI and VI→DE on every Turn, where a Turn comprises one prompt presentation followed by one user submission and its scored response, for the full duration of the session, starting with DE→VI.
2. WHEN a DE→VI Turn begins, THE Copilot SHALL source the prompt as a single sentence of 5 to 40 words extracted from a page snapshot paragraph, AND WHEN a VI→DE Turn begins, THE Copilot SHALL request from the Provider_Manager a single-sentence prompt of 5 to 40 words using the current paragraph topic as context.
3. WHEN the user submits a translation of 1 to 500 characters, THE Copilot SHALL return within 10 seconds a score containing three integer components (meaning accuracy, grammatical accuracy, naturalness), each from 0 to 5.
4. WHEN a score is returned, THE Copilot SHALL highlight at most three token-level corrections in the user's submission, each identifying the incorrect token and its suggested replacement, or SHALL indicate that no corrections are needed if the submission contains no correctable tokens.
5. IF the page snapshot contains no usable paragraph for a DE→VI Turn, OR IF the Provider_Manager fails to return a VI→DE prompt within 10 seconds, THEN THE Copilot SHALL display an error message indicating that the prompt could not be produced AND SHALL preserve the current Turn direction without advancing to the next Turn.
6. IF the user submits an empty translation or a translation exceeding 500 characters, THEN THE Copilot SHALL reject the submission with a validation message AND SHALL NOT score the submission or advance the Turn.

### Requirement 12: UC-09 YouTube video comprehension

**User Story:** As a learner watching a German YouTube video, I want to pause at any moment and have the Copilot ask me about what was just said, so that I verify listening comprehension.

#### Acceptance Criteria

1. WHEN the active tab is a YouTube watch page, THE Page_Extractor SHALL attempt to load the German caption track via `ContextLearning.extractYouTubeSubtitles` with a 5-second timeout.
2. IF no German caption track is loaded within the 5-second timeout, THEN THE Copilot SHALL display "Video này không có phụ đề tiếng Đức" and SHALL NOT start UC-09.
3. WHEN the user triggers UC-09, THE Copilot SHALL read the YouTube player's `currentTime` and SHALL select the caption segments whose time intervals overlap the 15-second interval ending at `currentTime`.
4. IF the selected caption segments contain fewer than 20 readable words, THEN THE Copilot SHALL display "Đoạn video này quá ngắn để tạo câu hỏi" and SHALL NOT request question generation.
5. WHEN the selected caption segments contain at least 20 readable words, THE Copilot SHALL request the Provider_Manager to generate three comprehension questions based on those segments within 15 seconds.
6. WHEN the user submits an answer, THE Copilot SHALL display a "Jump to timestamp" control for the question's associated caption segments.
7. WHEN the user clicks the "Jump to timestamp" control, THE Copilot SHALL seek the YouTube player to the start of the earliest selected caption segment within 1 second of the click, and SHALL preserve the current UC-09 question state.

### Requirement 13: UC-10 Standalone Scenario run

**User Story:** As a learner, I want to launch a pre-defined scenario like "hotel booking" and practice it end-to-end, so that I rehearse real-world situations.

#### Acceptance Criteria

1. WHEN the user activates a Scenario launch control from the Dashboard or the Side_Panel, THE Scenario_Runner SHALL start a session as specified in Requirement 3 within 2 seconds of activation.
2. IF the selected Scenario fails to load or its definition is invalid, THEN THE Scenario_Runner SHALL abort session start, retain the user on the originating view (Dashboard or Side_Panel), and display an error indication identifying the Scenario that failed to load.
3. WHEN a Scenario session starts, THE Scenario_Runner SHALL apply the Role_Play Language_Policy preset as the default and SHALL expose a toolbar toggle control offering the Role_Play and Mirror options.
4. WHEN the user selects a different Language_Policy option via the toolbar toggle during an active Scenario session, THE Scenario_Runner SHALL switch the active Language_Policy to the selected option within 1 second and SHALL reflect the new selection in the toggle state.
5. WHILE a Scenario session is active, THE Copilot SHALL display the Objectives list in the order defined by the Scenario, rendering one checkbox per Objective with each checkbox initially unchecked.
6. WHEN the Copilot receives an `objective-completed` event for an Objective in the active Scenario session, THE Copilot SHALL mark the corresponding Objective's checkbox as checked within 500 ms of event receipt.
7. IF the Copilot receives an `objective-completed` event referencing an Objective that is not present in the active Scenario's Objectives list, THEN THE Copilot SHALL ignore the event and leave all existing checkbox states unchanged.

### Requirement 14: UC-11 Flashcard-integrated vocabulary

**User Story:** As a learner with due SRS flashcards, I want the Copilot to weave those cards into a conversation, so that I review vocabulary in context.

#### Acceptance Criteria

1. WHEN the user selects UC-11, THE Copilot SHALL request up to ten due flashcards from `SRS_Engine.getDueCards` and SHALL wait no longer than 5 seconds for a response.
2. IF `SRS_Engine.getDueCards` returns zero due flashcards, THEN THE Copilot SHALL display "Không có flashcard nào đến hạn" and SHALL present a visible control that, when activated, launches UC-02.
3. IF `SRS_Engine.getDueCards` fails or does not respond within 5 seconds, THEN THE Copilot SHALL display "Không tải được flashcard. Hãy thử lại." and SHALL end UC-11 without starting a conversation session.
4. WHEN UC-11 begins with at least one due flashcard, THE Copilot SHALL construct a conversation prompt that lists every due word returned and SHALL instruct the user to use each listed word at least once during the session.
5. WHEN the user submits a message that contains a due word matched case-insensitively against the card's word form within a message of at least three words, THE Copilot SHALL mark that due word as "used".
6. WHEN the session ends, THE Copilot SHALL call `SRS_Engine.reviewCard` with quality `4` (good) for each due word marked "used" and SHALL call `SRS_Engine.reviewCard` with quality `2` (hard) for each due word not marked "used".
7. IF any call to `SRS_Engine.reviewCard` fails, THEN THE Copilot SHALL display "Không chấm được flashcard. Hãy thử lại." and SHALL retain the "used"/"unused" state of each due word until grading completes successfully.

### Requirement 15: Language Policy presets

**User Story:** As a learner, I want the Copilot to use a language mix appropriate to my level, so that I am challenged but not overwhelmed.

#### Acceptance Criteria

1. THE Copilot SHALL implement the Language_Policy presets `Immersion`, `Mirror`, `Bilingual_Split`, `Explain`, `Role_Play`, and `Adaptive`.
2. WHEN the Language_Policy is `Immersion`, THE Copilot SHALL render chat in German, SHALL dispatch TTS in German, and SHALL expect user input in German.
3. WHEN the Language_Policy is `Mirror`, THE Copilot SHALL render each assistant message as two lines: the first in German, the second in Vietnamese prefixed with "🇻🇳".
4. WHEN the Language_Policy is `Bilingual_Split`, THE Copilot SHALL render explanation prose in Vietnamese and SHALL mark inline German examples with the class `dm-de-segment` so the TTS_Router speaks them in German.
5. WHEN the Language_Policy is `Explain`, THE Copilot SHALL render chat in Vietnamese, SHALL dispatch TTS in Vietnamese for prose and in German for examples, and SHALL accept user input in German.
6. WHEN the Language_Policy is `Role_Play`, THE Copilot SHALL render chat in German only, SHALL NOT produce meta-commentary in Vietnamese, and SHALL dispatch TTS in German.
7. THE Language_Policy function SHALL be deterministic: for any fixed `(cefr_level, preset, turn_intent)` input, THE Copilot SHALL produce the same `(chat_lang, tts_lang, user_input_lang)` output across invocations.

### Requirement 16: Adaptive Language Policy

**User Story:** As a learner whose comfort level varies, I want the Copilot to switch language mix automatically when I am struggling, so that I stay engaged.

#### Acceptance Criteria

1. WHEN the Language_Policy is `Adaptive` and the user's CEFR level is `A0` or `A1`, THE Copilot SHALL default the effective preset to `Explain`.
2. WHEN the Language_Policy is `Adaptive` and the user's CEFR level is `A2` or `B1`, THE Copilot SHALL default the effective preset to `Bilingual_Split`.
3. WHEN the Language_Policy is `Adaptive` and the user's CEFR level is `B2` or higher, THE Copilot SHALL default the effective preset to `Mirror`.
4. WHEN the Language_Policy is `Adaptive` and a Confusion_Signal is detected, THE Copilot SHALL downshift the effective preset by one level toward Vietnamese (`Immersion`→`Mirror`→`Bilingual_Split`→`Explain`) for the next three Turns.
5. WHEN three consecutive Turns complete without a Confusion_Signal, THE Copilot SHALL upshift the effective preset by one level toward German.

### Requirement 17: Bilingual TTS Router

**User Story:** As a learner, I want German text spoken with a German voice and Vietnamese text spoken with a Vietnamese voice in the same assistant message, so that the audio is natural.

#### Acceptance Criteria

1. THE TTS_Router SHALL accept an input string that may contain interleaved German and Vietnamese text and SHALL produce an ordered list of Segments where each Segment has a `language` field in `{"de", "vi"}` and a `text` field.
2. THE TTS_Router SHALL segment using the following priority order: first split on explicit markers (text wrapped in `<de>...</de>` or `<vi>...</vi>`), then on CSS class hints (`dm-de-segment`, `dm-vi-segment`), and finally on script-based heuristic detection. The heuristic SHALL classify a run as `vi` when it contains any Vietnamese-specific diacritic character `[ăâđêôơư]` or any character bearing a Vietnamese tone mark, and as `de` when it contains any German umlaut character `[äöüß]` or when it is pure ASCII and contains at least one of the German stop words `der`, `die`, `das`, `und`, `ist` as a whole-word match.
3. THE TTS_Router SHALL dispatch each `de` Segment through the existing `TTSEngine.speak` with `lang: "de-DE"` and each `vi` Segment through `chrome.tts.speak` with `lang: "vi-VN"`.
4. THE TTS_Router SHALL play Segments sequentially in input order and SHALL NOT begin a Segment until the preceding Segment has completed or has been cancelled.
5. THE TTS_Router segmentation SHALL be a pure function: for any fixed input string, THE TTS_Router SHALL produce the same ordered list of Segments across invocations.
6. THE round-trip property `parseSegments(joinSegments(segments)) == segments` SHALL hold for every segment list produced by the TTS_Router, where `joinSegments` wraps each Segment with its explicit marker.

### Requirement 18: Edge-TTS local server fallback

**User Story:** As a learner without high-quality local German neural voices, I want the Copilot to use Edge-TTS when available, so that spoken German sounds natural.

#### Acceptance Criteria

1. WHERE the user has enabled "Edge-TTS fallback" in settings and configured a local server URL, THE TTS_Router SHALL probe the configured URL with a 500 ms timeout at Copilot startup.
2. IF the Edge-TTS probe succeeds, THEN THE TTS_Router SHALL route `de` Segments to the Edge-TTS server; AND IF a subsequent Edge-TTS request fails for a `de` Segment, THEN THE TTS_Router SHALL fall back to `TTSEngine.speak` for that `de` Segment only, without routing `vi` Segments through `TTSEngine.speak`.
3. IF the Edge-TTS probe fails or the feature is disabled, THEN THE TTS_Router SHALL route `de` Segments to `TTSEngine.speak` with no attempt to reach the network.

### Requirement 19: Continuous STT with Voice Activity Detection

**User Story:** As a learner in a voice conversation, I want to speak multiple turns without pressing a button between them, so that the exchange flows naturally.

#### Acceptance Criteria

1. THE STT_Engine SHALL expose a continuous-listen mode that, when enabled, sets `recognition.continuous = true` and `recognition.interimResults = true`, while still allowing callers to set `recognition.continuous` and `recognition.interimResults` independently of continuous-listen mode.
2. WHILE the STT_Engine is in continuous-listen mode, THE STT_Engine SHALL use a client-side VAD to segment speech into user turns and SHALL emit a `turn-final` event when silence exceeds the configured turn-end threshold (default 800 ms).
3. WHEN the Web Speech API emits its internal `onend` event during continuous-listen mode, THE STT_Engine SHALL automatically restart recognition within 200 ms unless the Copilot has explicitly called `stopContinuous`.
4. IF recognition restart fails three times within ten seconds, THEN THE STT_Engine SHALL emit a `degraded` event with the last error message and SHALL fall back to single-utterance mode.
5. THE STT_Engine SHALL preserve all interim transcripts belonging to an in-progress turn across an internal auto-restart regardless of whether continuous-listen mode is enabled, so that no spoken content is lost when the Web Speech API recycles its session.

### Requirement 20: Streaming AI responses

**User Story:** As a learner, I want to see the AI's reply appear as it is generated rather than waiting for the full response, so that the exchange feels responsive.

#### Acceptance Criteria

1. WHEN the Copilot sends a chat request to the Provider_Manager, THE Copilot SHALL request a streaming response when the selected provider supports streaming.
2. WHILE a streaming response is arriving, THE Copilot SHALL append incoming text chunks to the active assistant message bubble at intervals no longer than 100 ms.
3. THE Copilot SHALL NOT dispatch TTS until the streaming response has completed, unless the user has enabled "Speak as you read" mode, in which case THE TTS_Router SHALL speak each completed sentence as it arrives.
4. WHEN the user issues the command "/stop" or clicks the stop button during streaming, THE Copilot SHALL cancel the in-flight Provider_Manager request, SHALL stop any active TTS utterance, and SHALL mark the partial message as interrupted.

### Requirement 21: Page context extraction correctness

**User Story:** As a learner, I want the Copilot to work with the real article content, not with site chrome, so that my exercises are relevant.

#### Acceptance Criteria

1. WHEN the Page_Extractor processes a page, THE Page_Extractor SHALL use Readability as the primary extraction path, SHALL immediately switch to `ContextLearning.extractPageContent` when Readability returns zero readable words, and SHALL fall back to `ContextLearning.extractPageContent` when Readability returns between one and forty-nine readable words. THE Page_Extractor SHALL use the Readability output when Readability returns fifty or more readable words.
2. THE Page_Extractor output SHALL NOT contain content from `<script>`, `<style>`, `<nav>`, `<header>`, `<footer>`, or elements with role `navigation`, `banner`, `complementary`, or `contentinfo`.
3. THE Page_Extractor SHALL assign a `contentHash` to each page snapshot computed from the concatenation of paragraphs, so that two snapshots of the same article produce the same hash.
4. WHEN the content script detects that the active article has navigated (the URL pathname changed) while the Copilot overlay is open, THE Copilot SHALL invalidate the current page snapshot and SHALL prompt the user "Bài viết đã thay đổi. Tải lại ngữ cảnh?" before continuing.

### Requirement 22: Learning Memory integration

**User Story:** As a learner, I want the Copilot to remember what I practiced, so that my progress carries over between sessions.

#### Acceptance Criteria

1. WHEN a Copilot session ends, THE Copilot SHALL write a session summary to `Learning_Memory.writeDaily` containing the use-case ID, the page URL or Scenario ID, the Turn count, and the count of correct answers.
2. WHEN the user commits a new word to flashcards via UC-02, THE Copilot SHALL call `Learning_Memory.logWordLearned` in addition to `SRS_Engine.addCard`.
3. WHEN the user makes two consecutive errors on the same grammatical phenomenon, THE Copilot SHALL call `Learning_Memory.logWeakArea` with the phenomenon name.
4. WHEN the Copilot builds the Provider_Manager system prompt, THE Copilot SHALL prepend `Learning_Memory.getSystemContext()` so the AI is aware of the learner's history.

### Requirement 23: Privacy and local-only conversation log

**User Story:** As a privacy-conscious user, I want my conversations to stay on my device, so that my learning data is not uploaded to third-party servers beyond the AI provider call itself.

#### Acceptance Criteria

1. THE Copilot SHALL store all conversation transcripts in `chrome.storage.local` under keys prefixed with `dm_copilot_session_`.
2. THE Copilot SHALL NOT transmit the full conversation transcript to any endpoint other than the currently selected AI Provider_Manager endpoint.
3. THE Copilot SHALL provide a "Clear conversation history" control in settings that, when activated by the user, SHALL remove all `dm_copilot_session_*` keys from `chrome.storage.local` before returning control to the user.
4. THE Copilot SHALL NOT log audio waveforms to persistent storage; STT audio buffers SHALL be released once the associated turn has been finalised.

### Requirement 24: Offline-capable behaviour

**User Story:** As a learner on an unreliable connection, I want the Copilot to still do what it can offline, so that I am not blocked from studying.

#### Acceptance Criteria

1. WHERE the network is offline, THE Copilot SHALL continue to serve cached dictionary lookups via the existing multi-layer dictionary cache.
2. IF the dictionary cache is unavailable or corrupted while the network is offline, THEN THE Copilot SHALL display the error banner "Không thể tra từ điển khi offline" and SHALL disable the dictionary lookup control until connectivity is restored or the cache is repaired.
3. WHERE the network is offline, THE Copilot SHALL continue to run SRS_Engine flashcard reviews using local card data.
4. WHERE the network is offline, THE Copilot SHALL display the banner "Chế độ offline — chỉ dùng được flashcard và từ điển cache" and SHALL disable the use cases that require the Provider_Manager (UC-01, UC-02 deep-dive, UC-03, UC-04, UC-05, UC-06, UC-08, UC-09, UC-11 scoring).

### Requirement 25: Accessibility

**User Story:** As a learner using assistive technology, I want keyboard access and screen-reader support for the Copilot, so that I can use it without a mouse.

#### Acceptance Criteria

1. THE Copilot SHALL expose keyboard shortcuts: `Alt+C` opens the Copilot overlay, `Alt+M` toggles the microphone, `Alt+S` stops the current TTS utterance, `Esc` closes the Copilot overlay.
2. THE Copilot SHALL render chat messages with ARIA role `log` and `aria-live="polite"`, so that new assistant messages are announced by screen readers.
3. THE Copilot SHALL render every interactive control with a non-empty accessible name via `aria-label` or visible text.
4. THE Copilot SHALL support tab navigation in reading order across controls and SHALL ensure focus is restored to the last focused control when the overlay closes.

### Requirement 26: Performance

**User Story:** As a user on a modest laptop, I want the Copilot to open quickly and stream responses without jank, so that it feels lightweight.

#### Acceptance Criteria

1. WHEN the user triggers an entry point, THE Copilot overlay SHALL become interactive within 300 ms on a reference device (Intel i5, 8 GB RAM, Chrome stable).
2. WHILE streaming an assistant response, THE Copilot SHALL append new text at most once per 60 ms to avoid excessive layout thrash.
3. THE Page_Extractor SHALL complete a page snapshot within 500 ms for pages up to 20 000 readable characters, and SHALL still attempt the snapshot for pages exceeding 20 000 readable characters on a best-effort basis without the 500 ms bound applying.
4. THE TTS_Router segmentation SHALL complete within 10 ms for input strings up to 4 000 characters on the reference device.

### Requirement 27: Error handling

**User Story:** As a user, I want clear feedback when something fails, so that I know whether to retry or change settings.

#### Acceptance Criteria

1. IF the Provider_Manager returns an error for a chat request, THEN THE Copilot SHALL display the error message prefixed with "⚠️ " in the chat log and SHALL offer a "Retry" button.
2. IF `SpeechRecognition` is not available in the current browser, THEN THE Copilot SHALL disable the microphone control and SHALL display the tooltip "Trình duyệt không hỗ trợ STT".
3. IF the TTS_Router fails to dispatch a Segment, THEN THE TTS_Router SHALL skip that Segment, SHALL log a warning to the console prefixed `[DM-Copilot-TTS]`, and SHALL continue with the next Segment.
4. IF the Scenario JSON fails schema validation when loaded, THEN THE Scenario_Runner SHALL refuse to start the session, SHALL emit an `invalid-scenario` event with the failed field path, and SHALL display "Scenario không hợp lệ" to the user.

### Requirement 28: Scenario parser and pretty-printer

**User Story:** As a developer, I want Scenarios to be defined in a stable text format that round-trips, so that authoring and editing scenarios is safe.

#### Acceptance Criteria

1. THE Scenario_Runner SHALL provide a `parseScenario(text)` function that accepts a JSON string and returns a validated Scenario object or throws a `ScenarioParseError` with a field path.
2. THE Scenario_Runner SHALL provide a `printScenario(scenario)` function that accepts a Scenario object and returns a canonical JSON string with stable key ordering (`id`, `title`, `setting`, `user_role`, `ai_role`, `cefr_level`, `objectives`, `sample_turns`).
3. FOR ALL valid Scenario objects `s`, the round-trip property `parseScenario(printScenario(s))` SHALL produce an object deep-equal to `s`.
4. FOR ALL valid canonical Scenario JSON strings `j`, the round-trip property `printScenario(parseScenario(j))` SHALL produce a string equal to `j` character for character.

## Correctness Properties

These properties are the candidates for property-based testing during the design phase. Each property is phrased so that it can be checked by a generator-backed test harness (for example, `fast-check`).

### CP-1: Language Policy determinism

For all inputs `(cefr_level, preset, turn_intent)` drawn from the finite domain `CEFR × Preset × TurnIntent`, the function `resolveLanguagePolicy(cefr_level, preset, turn_intent)` SHALL return the same `(chat_lang, tts_lang, user_input_lang)` tuple across invocations. Ref: Requirement 15.7, Requirement 16.

### CP-2: Scenario objectives monotonicity

For any sequence of user turns processed by the Scenario_Runner, once `objectives[i].completed` transitions from `false` to `true`, it SHALL NOT transition back to `false` within the same session. Ref: Requirement 3.5.

### CP-3: Bilingual segmentation round-trip

For any segment list `S` produced by `parseSegments`, the equality `parseSegments(joinSegments(S)) == S` SHALL hold, where `joinSegments` wraps each segment in its explicit marker. Ref: Requirement 17.6.

### CP-4: Bilingual segmentation non-crossing

For any input string split into segments, concatenating the `text` fields of the segments in order SHALL produce a string equal to the original input with explicit markers removed. Segments SHALL NOT overlap and SHALL cover the full input. Ref: Requirement 17.1, 17.2.

### CP-5: Continuous STT preserves spoken content across auto-restart

For any user turn whose duration spans an internal Web Speech API session boundary, the concatenation of interim transcripts emitted by the STT_Engine SHALL have the final transcript as a prefix-preserving superset: the final transcript SHALL contain every word present in the last interim transcript before the session boundary. Ref: Requirement 19.5.

### CP-6: Page snapshot excludes non-content nodes

For any DOM fixture containing a mix of `<article>`, `<nav>`, `<header>`, `<footer>`, `<script>`, `<style>` elements, the `Page_Extractor` output SHALL NOT contain any token that appears only inside the excluded elements. Ref: Requirement 21.2.

### CP-7: Page snapshot content hash stability

For any two calls to `Page_Extractor` against the same DOM fixture, the `contentHash` of the produced page snapshots SHALL be equal. Ref: Requirement 21.3.

### CP-8: Scenario round-trip

For all valid Scenario objects `s`, `parseScenario(printScenario(s))` SHALL be deep-equal to `s`, and for all valid canonical JSON strings `j`, `printScenario(parseScenario(j))` SHALL equal `j` character for character. Ref: Requirement 28.3, 28.4.

### CP-9: Session summary monotonic Turn count

For any Copilot session, the Turn count written to `Learning_Memory` at session end SHALL be greater than or equal to the Turn count emitted by the Orchestrator at any earlier point during that session. Ref: Requirement 22.1.

### CP-10: Adaptive Language Policy bounded drift

For any sequence of Confusion_Signal observations of length `n`, the effective preset index returned by the Adaptive policy SHALL stay within the bounds `[0, number_of_presets - 1]` and SHALL never move by more than one step per Turn. Ref: Requirement 16.4, 16.5.
