/**
 * DeutschMeister — PhoneticMapper Unit Tests
 * =============================================
 * Tests the core phonetic mapping engine without Chrome.
 * Runs in Node.js directly.
 *
 * Usage: cd tests && node phonetic-mapper.test.js
 */

import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));

// ── Load PhoneticMapper in Node.js context ──
// The module uses IIFE with `window` checks; we mock `window` + `globalThis`.
const moduleCode = readFileSync(
    resolve(__dirname, '..', 'modules', 'phonetic-mapper.js'),
    'utf-8'
);

// Suppress console.log from module init
const origLog = console.log;
console.log = () => {};

// Execute module code — it will attach to globalThis
const fn = new Function('window', 'module', 'globalThis', moduleCode);
const mockWindow = {};
const mockModule = { exports: {} };
fn(mockWindow, mockModule, globalThis);

console.log = origLog;

const PhoneticMapper = mockWindow.PhoneticMapper || globalThis.PhoneticMapper || mockModule.exports;

if (!PhoneticMapper || !PhoneticMapper.germanToPhonetic) {
    console.error('❌ Failed to load PhoneticMapper');
    process.exit(1);
}

console.log(`✅ PhoneticMapper v${PhoneticMapper.VERSION} loaded\n`);

// ── Test Framework ──

let passed = 0, failed = 0;
const failures = [];

function describe(name, fn) {
    console.log(`\n📦 ${name}`);
    fn();
}

function it(name, fn) {
    try {
        fn();
        passed++;
        console.log(`  ✅ ${name}`);
    } catch (e) {
        failed++;
        console.log(`  ❌ ${name}`);
        console.log(`     ${e.message}`);
        failures.push(`${name}: ${e.message}`);
    }
}

function eq(actual, expected, msg = '') {
    if (actual !== expected) {
        throw new Error(`${msg} — expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
    }
}

function includes(actual, sub, msg = '') {
    if (!actual.includes(sub)) {
        throw new Error(`${msg} — "${actual}" should include "${sub}"`);
    }
}

function notIncludes(actual, sub, msg = '') {
    if (actual.includes(sub)) {
        throw new Error(`${msg} — "${actual}" should NOT include "${sub}"`);
    }
}

// ═══════════════════════════════════════════════════════════════
// TESTS
// ═══════════════════════════════════════════════════════════════

const g2p = PhoneticMapper.germanToPhonetic;

describe('Consonant Clusters', () => {
    it('sch → sy', () => {
        const r = g2p('Schule');
        includes(r.toLowerCase(), 'sy', 'Schule');
    });

    it('tsch → ch', () => {
        const r = g2p('Deutsch');
        includes(r.toLowerCase(), 'ch', 'Deutsch tsch mapping');
    });

    it('ch after back vowel (ach-Laut) → kh', () => {
        const r = g2p('Buch');
        includes(r.toLowerCase(), 'kh', 'Buch ch mapping');
    });

    it('z → ts', () => {
        const r = g2p('Zeit');
        includes(r.toLowerCase(), 'ts', 'Zeit z mapping');
    });

    it('pf → p-f', () => {
        const r = g2p('Apfel');
        includes(r.toLowerCase(), 'p-f', 'Apfel pf mapping');
    });

    it('sp at start → xp', () => {
        const r = g2p('spielen');
        includes(r.toLowerCase(), 'xp', 'spielen sp mapping');
    });

    it('st at start → xt', () => {
        const r = g2p('Stadt');
        includes(r.toLowerCase(), 'xt', 'Stadt st mapping');
    });

    it('v → f', () => {
        const r = g2p('Vater');
        includes(r.toLowerCase(), 'f', 'Vater v mapping');
    });

    it('w → v', () => {
        const r = g2p('Wasser');
        eq(r[0].toLowerCase(), 'v', 'Wasser w→v');
    });

    it('j → gi', () => {
        const r = g2p('ja');
        includes(r.toLowerCase(), 'gi', 'ja j mapping');
    });
});

describe('Umlauts', () => {
    it('ü → uy', () => {
        const r = g2p('für');
        includes(r.toLowerCase(), 'uy', 'für ü mapping');
    });

    it('ö → ơ', () => {
        const r = g2p('schön');
        includes(r.toLowerCase(), 'ơ', 'schön ö mapping');
    });

    it('ä → ẹ', () => {
        const r = g2p('Käse');
        includes(r.toLowerCase(), 'ẹ', 'Käse ä mapping');
    });
});

describe('Diphthongs', () => {
    it('ei → ai', () => {
        const r = g2p('mein');
        includes(r.toLowerCase(), 'ai', 'mein ei mapping');
    });

    it('au → ao', () => {
        const r = g2p('Haus');
        includes(r.toLowerCase(), 'ao', 'Haus au mapping');
    });

    it('eu → oi', () => {
        const r = g2p('neu');
        includes(r.toLowerCase(), 'oi', 'neu eu mapping');
    });

    it('äu → oi', () => {
        const r = g2p('Häuser');
        includes(r.toLowerCase(), 'oi', 'Häuser äu mapping');
    });

    it('ie → ỉ (long i)', () => {
        const r = g2p('Liebe');
        includes(r.toLowerCase(), 'ỉ', 'Liebe ie mapping');
    });
});

describe('R Positions', () => {
    it('initial R → r', () => {
        const r = g2p('rot');
        eq(r[0].toLowerCase(), 'r', 'rot initial R');
    });

    it('final R → ờ', () => {
        const r = g2p('hier');
        includes(r.toLowerCase(), 'ờ', 'hier final R');
    });

    it('-er at end → ờ', () => {
        const r = g2p('Lehrer');
        // Should end with ờ (for -er suffix)
        includes(r.toLowerCase(), 'ờ', 'Lehrer -er suffix');
    });
});

describe('Final Consonant Devoicing', () => {
    it('final d → t', () => {
        const r = g2p('Hund');
        const lastChar = r[r.length - 1];
        eq(lastChar, 't', 'Hund final d→t');
    });

    it('final b → p', () => {
        const r = g2p('halb');
        const lastChar = r[r.length - 1];
        eq(lastChar, 'p', 'halb final b→p');
    });

    it('final g → k', () => {
        const r = g2p('Tag');
        const lastChar = r[r.length - 1];
        eq(lastChar, 'k', 'Tag final g→k');
    });
});

describe('Special Cases', () => {
    it('ß → x', () => {
        const r = g2p('Fuß');
        includes(r.toLowerCase(), 'x', 'Fuß ß mapping');
    });

    it('Dehnungs-h is silent (h after vowel)', () => {
        const r = g2p('Bahn');
        // h after a should be silent
        notIncludes(r.toLowerCase(), 'ah', 'Bahn silent h');
    });

    it('Schwa e at end → ờ', () => {
        const r = g2p('Liebe');
        // Final e becomes ờ
        includes(r.toLowerCase(), 'ờ', 'Liebe final schwa');
    });
});

describe('Bug Fix: er before vowel', () => {
    it('er before vowel does NOT return null (Ferien)', () => {
        const r = g2p('Ferien');
        // Should not lose characters — "Ferien" should produce non-empty result
        // containing both 'ê' (or part of er mapping) and 'i'
        eq(r.length > 3, true, `Ferien result "${r}" should be > 3 chars`);
        notIncludes(r, 'null', 'should not contain null');
    });

    it('er before vowel in "Eltern" preserves output', () => {
        const r = g2p('Eltern');
        eq(r.length > 3, true, `Eltern result "${r}" should be > 3 chars`);
    });

    it('er at end still maps to ờ (Lehrer)', () => {
        const r = g2p('Lehrer');
        includes(r.toLowerCase(), 'ờ', 'Lehrer final er→ờ');
    });
});

describe('annotateText', () => {
    it('returns array of tokens', () => {
        const tokens = PhoneticMapper.annotateText('Das ist gut');
        eq(Array.isArray(tokens), true, 'should be array');
        eq(tokens.length > 0, true, 'should have tokens');
    });

    it('marks words vs non-words', () => {
        const tokens = PhoneticMapper.annotateText('Hallo, Welt!');
        const words = tokens.filter(t => t.isWord);
        const nonWords = tokens.filter(t => !t.isWord);
        eq(words.length > 0, true, 'should have word tokens');
        eq(nonWords.length > 0, true, 'should have non-word tokens');
    });

    it('each word token has phonetic', () => {
        const tokens = PhoneticMapper.annotateText('Schule');
        const words = tokens.filter(t => t.isWord);
        eq(words[0].phonetic.length > 0, true, 'should have phonetic');
    });
});

describe('isLikelyGerman', () => {
    it('detects text with umlauts', () => {
        eq(PhoneticMapper.isLikelyGerman('Ich möchte ein Brötchen'), true, 'text with ö');
    });

    it('detects common German words', () => {
        eq(PhoneticMapper.isLikelyGerman('Der Mann ist groß und die Frau ist klein'), true, 'common words');
    });

    it('rejects English text', () => {
        eq(PhoneticMapper.isLikelyGerman('The quick brown fox jumps over the lazy dog'), false, 'English');
    });

    it('rejects short text', () => {
        eq(PhoneticMapper.isLikelyGerman('hello'), false, 'too short');
    });
});

// ═══════════════════════════════════════════════════════════════
// REPORT
// ═══════════════════════════════════════════════════════════════

console.log(`\n${'═'.repeat(60)}`);
console.log(`  ✅ ${passed} passed  ❌ ${failed} failed  📊 ${passed + failed} total`);
if (failures.length) {
    console.log('\n  Failures:');
    failures.forEach(f => console.log(`    • ${f}`));
}
console.log(`${'═'.repeat(60)}\n`);

process.exit(failed > 0 ? 1 : 0);
