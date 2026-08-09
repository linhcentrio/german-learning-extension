/**
 * Smoke tests for Conversation Copilot modules
 * Tests: Language Policy determinism, Scenario round-trip, TTS segmentation
 */

const LP = require('../agent/language-policy.js');
const SR = require('../agent/scenario-runner.js');
const TR = require('../modules/tts-router.js');

let passed = 0, failed = 0;

function assert(cond, msg) {
    if (cond) { passed++; console.log(`  ✅ ${msg}`); }
    else { failed++; console.error(`  ❌ ${msg}`); }
}

function assertEqual(actual, expected, msg) {
    const ok = JSON.stringify(actual) === JSON.stringify(expected);
    if (ok) { passed++; console.log(`  ✅ ${msg}`); }
    else { failed++; console.error(`  ❌ ${msg}\n     expected: ${JSON.stringify(expected)}\n     actual: ${JSON.stringify(actual)}`); }
}

console.log('\n=== CP-1: Language Policy Determinism ===');

// Immersion: always German
const p1 = LP.resolveLanguagePolicy('A1', 'immersion', 'conversation');
const p2 = LP.resolveLanguagePolicy('A1', 'immersion', 'conversation');
assertEqual(p1, p2, 'immersion is deterministic');
assertEqual(p1.chatLang, 'de', 'immersion chat is de');
assertEqual(p1.ttsLang, 'de', 'immersion tts is de');

// Explain: Vietnamese chat, Vietnamese TTS
const p3 = LP.resolveLanguagePolicy('A1', 'explain', 'vocabulary');
assertEqual(p3.chatLang, 'vi', 'explain chat is vi');
assertEqual(p3.ttsLang, 'vi', 'explain tts is vi');
assertEqual(p3.userInputLang, 'de', 'explain user input is de');

// Bilingual Split
const p4 = LP.resolveLanguagePolicy('A2', 'bilingual_split', 'grammar');
assertEqual(p4.chatLang, 'vi', 'bilingual_split chat is vi');
assertEqual(p4.ttsLang, 'de', 'bilingual_split tts is de');

// Adaptive @ A1 → explain
LP.resetAdaptive('A1');
const p5 = LP.resolveLanguagePolicy('A1', 'adaptive', 'conversation');
assertEqual(p5.renderMode, 'explain', 'adaptive @ A1 → explain');

// Adaptive @ B2 → mirror
LP.resetAdaptive('B2');
const p6 = LP.resolveLanguagePolicy('B2', 'adaptive', 'conversation');
assertEqual(p6.renderMode, 'mirror', 'adaptive @ B2 → mirror');

console.log('\n=== CP-2: Scenario Monotonicity ===');

const result = SR.startSession('hotel_booking');
assert(result.success, 'start hotel_booking session');
assert(result.objectives.length >= 2, 'has objectives');

// Complete objective 0
const ok1 = SR.completeObjective(0);
assert(ok1, 'complete objective 0 first time');

// Try to complete again — should return false (monotonic)
const ok2 = SR.completeObjective(0);
assert(!ok2, 'cannot re-complete objective 0 (monotonic)');

const session = SR.getActiveSession();
assert(session.objectives[0].completed === true, 'objective 0 stays completed');

SR.endSession();

console.log('\n=== CP-3: Scenario Round-Trip ===');

const scenario = SR.getScenario('restaurant_order');
const json1 = SR.printScenario(scenario);
const parsed = SR.parseScenario(json1);
const json2 = SR.printScenario(parsed);
assertEqual(json1, json2, 'printScenario(parseScenario(printScenario(s))) === printScenario(s)');
assertEqual(parsed, scenario, 'parseScenario(printScenario(s)) === s (deep equal)');

// Test invalid scenarios
try {
    SR.parseScenario('{"id":"bad"}');
    assert(false, 'should throw on missing fields');
} catch (e) {
    assert(e.name === 'ScenarioParseError', 'throws ScenarioParseError');
}

console.log('\n=== CP-4: TTS Segmentation ===');

// Explicit markers
const segs1 = TR.parseSegments('<de>Hallo</de> <vi>Xin chào</vi>');
assertEqual(segs1.length, 2, 'splits into 2 segments');
assertEqual(segs1[0].language, 'de', 'first segment is de');
assertEqual(segs1[1].language, 'vi', 'second segment is vi');

// Round-trip
const joined = TR.joinSegments(segs1);
const reparsed = TR.parseSegments(joined);
assertEqual(reparsed.length, segs1.length, 'round-trip preserves segment count');
assertEqual(reparsed[0].language, segs1[0].language, 'round-trip preserves lang[0]');
assertEqual(reparsed[0].text, segs1[0].text, 'round-trip preserves text[0]');

// Heuristic detection
assertEqual(TR.detectLanguage('Ich bin müde'), 'de', 'umlaut → de');
assertEqual(TR.detectLanguage('Tôi mệt'), 'vi', 'vi diacritic → vi');
assertEqual(TR.detectLanguage('der Hund'), 'de', 'der stop word → de');
assertEqual(TR.detectLanguage('Xin chao ban'), 'vi', 'vi ASCII hint → vi');

// Segmentation determinism (CP-4)
const s1 = TR.parseSegments('<de>Test</de>');
const s2 = TR.parseSegments('<de>Test</de>');
assertEqual(s1, s2, 'segmentation is deterministic');

console.log(`\n=== Results: ${passed} passed, ${failed} failed ===`);
process.exit(failed > 0 ? 1 : 0);
