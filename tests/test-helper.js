/**
 * DeutschMeister E2E Test Helper
 * ================================
 * Launch Chrome with DeutschMeister extension loaded.
 * Uses chrome.runtime.sendMessage to call background APIs.
 * 
 * Ported from vibeclaw_extension/tests/test-helper.js
 */
import puppeteer from 'puppeteer';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EXTENSION_PATH = path.resolve(__dirname, '..');

let _browser = null;
let _extPage = null;
let _extId = null;

/**
 * (Re)create the relay page for sending messages to extension.
 */
async function ensureRelayPage() {
    try {
        if (_extPage && !_extPage.isClosed()) {
            await _extPage.evaluate(() => true);
            return;
        }
    } catch { /* page detached, recreate */ }

    console.log('[test] (re)creating relay page …');
    _extPage = await _browser.newPage();
    await _extPage.goto(`chrome-extension://${_extId}/popup/popup.html`, {
        waitUntil: 'domcontentloaded', timeout: 10_000
    });
    await new Promise(r => setTimeout(r, 500));
}

/**
 * Launch Chrome with DeutschMeister loaded.
 */
export async function setup() {
    if (_browser) return { browser: _browser, extPage: _extPage, getPage, sendMsg, evalBg };

    console.log('[test] Launching Chrome + DeutschMeister …');
    const userDataDir = path.join(os.tmpdir(), `deutschmeister-test-${Date.now()}`);
    fs.mkdirSync(userDataDir, { recursive: true });
    console.log('[test] User data dir:', userDataDir);

    _browser = await puppeteer.launch({
        headless: false,
        args: [
            `--load-extension=${EXTENSION_PATH}`,
            `--disable-extensions-except=${EXTENSION_PATH}`,
            '--no-first-run',
            '--no-default-browser-check',
            '--disable-search-engine-choice-screen',
            `--user-data-dir=${userDataDir}`,
        ],
        defaultViewport: null,
    });

    // Find extension ID from service worker URL
    const swTarget = await _browser.waitForTarget(
        t => t.type() === 'service_worker' && t.url().includes('background'),
        { timeout: 30_000 }
    );
    _extId = swTarget.url().split('/')[2];
    console.log('[test] Extension ID:', _extId);

    await ensureRelayPage();
    await new Promise(r => setTimeout(r, 2000));
    console.log('[test] Ready!\n');

    return { browser: _browser, extPage: _extPage, getPage, sendMsg, evalBg };
}

/**
 * Send a message to background. Auto-reconnects if detached.
 */
export async function sendMsg(message) {
    await ensureRelayPage();
    try {
        return await _extPage.evaluate(async (msg) => {
            return new Promise((resolve) => {
                chrome.runtime.sendMessage(msg, (response) => resolve(response));
            });
        }, message);
    } catch (e) {
        await ensureRelayPage();
        return _extPage.evaluate(async (msg) => {
            return new Promise((resolve) => {
                chrome.runtime.sendMessage(msg, (response) => resolve(response));
            });
        }, message);
    }
}

/**
 * Alias for sendMsg.
 */
export const evalBg = sendMsg;

/**
 * Open a new page and return it.
 */
async function getPage(url = 'about:blank') {
    const page = await _browser.newPage();
    if (url !== 'about:blank') {
        await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 15_000 });
    }
    return page;
}

/**
 * Teardown.
 */
export async function teardown() {
    if (_browser) {
        await _browser.close();
        _browser = null;
        _extPage = null;
    }
}

/**
 * Tiny assertion helpers.
 */
export const assert = {
    ok(val, msg = '') {
        if (!val) throw new Error(`expected truthy, got ${JSON.stringify(val)}. ${msg}`);
    },
    eq(a, b, msg = '') {
        if (a !== b) throw new Error(`${JSON.stringify(a)} !== ${JSON.stringify(b)}. ${msg}`);
    },
    neq(a, b, msg = '') {
        if (a === b) throw new Error(`${JSON.stringify(a)} should not === ${JSON.stringify(b)}. ${msg}`);
    },
    includes(str, sub, msg = '') {
        if (typeof str !== 'string' || !str.includes(sub))
            throw new Error(`"${String(str).slice(0, 100)}" ∌ "${sub}". ${msg}`);
    },
    isArray(val, msg = '') {
        if (!Array.isArray(val)) throw new Error(`expected array, got ${typeof val}. ${msg}`);
    },
};

/**
 * Simple test runner.
 */
const _suites = [];
let _currentSuite = null;

export function describe(name, fn) {
    _currentSuite = { name, tests: [] };
    _suites.push(_currentSuite);
    fn();
    _currentSuite = null;
}

export function it(name, fn) {
    if (!_currentSuite) throw new Error('it() must be inside describe()');
    _currentSuite.tests.push({ name, fn });
}

export async function runAllTests() {
    let passed = 0, failed = 0;
    const failures = [];

    for (const suite of _suites) {
        console.log(`\n  📦 ${suite.name}`);
        for (const test of suite.tests) {
            try {
                await test.fn();
                passed++;
                console.log(`    ✅ ${test.name}`);
            } catch (e) {
                failed++;
                console.log(`    ❌ ${test.name}`);
                console.log(`       ${e.message}`);
                failures.push(`${suite.name} > ${test.name}: ${e.message}`);
            }
        }
    }

    console.log(`\n${'═'.repeat(60)}`);
    console.log(`  ✅ ${passed} passed  ❌ ${failed} failed  📊 ${passed + failed} total`);
    if (failures.length) {
        console.log('\n  Failures:');
        failures.forEach(f => console.log(`    • ${f}`));
    }
    console.log(`${'═'.repeat(60)}\n`);
    return { passed, failed };
}
