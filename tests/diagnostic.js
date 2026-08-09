/**
 * DeutschMeister — Runtime Diagnostic (CDP Console Capture)
 * ===========================================================
 * Captures ALL service worker console logs via Chrome DevTools Protocol.
 * Exercises each subsystem, benchmarks, and produces a full diagnostic report.
 *
 * Ported from vibeclaw_extension/tests/diagnostic.js
 *
 * Usage:  cd tests && node diagnostic.js
 */
import puppeteer from 'puppeteer';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EXTENSION_PATH = path.resolve(__dirname, '..');

const logs = [];
const errors = [];
const warnings = [];
const timings = {};

function ts() { return new Date().toISOString().slice(11, 23); }

async function main() {
    console.log('╔════════════════════════════════════════════════════════╗');
    console.log('║  🔬 DeutschMeister Runtime Diagnostic                 ║');
    console.log('╚════════════════════════════════════════════════════════╝\n');

    // ── Launch Chrome ──
    const userDataDir = path.join(os.tmpdir(), `deutschmeister-diag-${Date.now()}`);
    fs.mkdirSync(userDataDir, { recursive: true });

    const browser = await puppeteer.launch({
        headless: false,
        args: [
            `--load-extension=${EXTENSION_PATH}`,
            `--disable-extensions-except=${EXTENSION_PATH}`,
            '--no-first-run',
            '--no-default-browser-check',
            '--disable-search-engine-choice-screen',
            `--user-data-dir=${userDataDir}`,
            '--remote-debugging-port=0',
        ],
        defaultViewport: null,
    });

    // ── Find extension service worker via CDP ──
    const swTarget = await browser.waitForTarget(
        t => t.type() === 'service_worker' && t.url().includes('background'),
        { timeout: 30_000 }
    );
    const extId = swTarget.url().split('/')[2];
    console.log(`[diag] Extension ID: ${extId}`);

    // ── Attach CDP session to the service worker ──
    const cdpSession = await swTarget.createCDPSession();
    await cdpSession.send('Runtime.enable');
    await cdpSession.send('Log.enable');

    // Listen for console output
    cdpSession.on('Runtime.consoleAPICalled', (event) => {
        const type = event.type;
        const text = event.args.map(arg => {
            if (arg.type === 'string') return arg.value;
            if (arg.type === 'number') return String(arg.value);
            if (arg.type === 'boolean') return String(arg.value);
            if (arg.type === 'undefined') return 'undefined';
            if (arg.value !== undefined) return JSON.stringify(arg.value);
            if (arg.description) return arg.description;
            return `[${arg.type}]`;
        }).join(' ');

        const entry = { time: ts(), type, text };
        logs.push(entry);
        if (type === 'error') errors.push(entry);
        if (type === 'warning') warnings.push(entry);
    });

    cdpSession.on('Log.entryAdded', (event) => {
        const e = event.entry;
        const entry = { time: ts(), type: e.level, text: `[${e.source}] ${e.text}` };
        logs.push(entry);
        if (e.level === 'error') errors.push(entry);
        if (e.level === 'warning') warnings.push(entry);
    });

    cdpSession.on('Runtime.exceptionThrown', (event) => {
        const desc = event.exceptionDetails?.exception?.description || 'Unknown exception';
        const entry = { time: ts(), type: 'exception', text: desc };
        logs.push(entry);
        errors.push(entry);
    });

    console.log('[diag] CDP attached — capturing service worker logs...\n');
    await new Promise(r => setTimeout(r, 3000));

    // ── Open relay page ──
    const page = await browser.newPage();
    await page.goto(`chrome-extension://${extId}/popup/popup.html`, {
        waitUntil: 'domcontentloaded', timeout: 10_000
    });
    await new Promise(r => setTimeout(r, 500));

    async function send(msg) {
        return page.evaluate(async (m) => {
            return new Promise(resolve => {
                chrome.runtime.sendMessage(m, r => resolve(r));
            });
        }, msg);
    }

    const initLogCount = logs.length;

    // ═══════════════════════════════════════════════════════════════
    // EXERCISE: Each subsystem
    // ═══════════════════════════════════════════════════════════════

    console.log('── 1. Settings ──');
    let t = Date.now();
    const settings = await send({ type: 'GET_SETTINGS' });
    timings['GET_SETTINGS'] = Date.now() - t;
    console.log(`   apiMode: ${settings?.apiMode}, overlayEnabled: ${settings?.overlayEnabled} (${timings['GET_SETTINGS']}ms)`);

    console.log('\n── 2. Tab Status ──');
    t = Date.now();
    const tabStatus = await send({ type: 'GET_TAB_STATUS' });
    timings['GET_TAB_STATUS'] = Date.now() - t;
    console.log(`   tabId: ${tabStatus?.tabId}, url: ${tabStatus?.url?.slice(0, 60)} (${timings['GET_TAB_STATUS']}ms)`);

    console.log('\n── 3. Side Panel Open ──');
    t = Date.now();
    const spResult = await send({ type: 'OPEN_SIDE_PANEL', data: { action: 'translate' } });
    timings['OPEN_SIDE_PANEL'] = Date.now() - t;
    console.log(`   result: ${JSON.stringify(spResult)?.slice(0, 80)} (${timings['OPEN_SIDE_PANEL']}ms)`);

    console.log('\n── 4. Flashcard Save ──');
    t = Date.now();
    const fcResult = await send({ type: 'SAVE_FLASHCARD', data: { word: 'TestWort', context: 'diagnostic' } });
    timings['SAVE_FLASHCARD'] = Date.now() - t;
    console.log(`   result: ${JSON.stringify(fcResult)} (${timings['SAVE_FLASHCARD']}ms)`);

    console.log('\n── 5. Gemini Chat (translate) ──');
    t = Date.now();
    const chatResult = await send({
        type: 'GEMINI_CHAT',
        data: { prompt: 'Hallo Welt', purpose: 'translate' }
    });
    timings['GEMINI_CHAT'] = Date.now() - t;
    const chatStatus = chatResult?.success ? '✅' : `❌ ${chatResult?.error?.slice(0, 60)}`;
    console.log(`   ${chatStatus} (${timings['GEMINI_CHAT']}ms)`);

    console.log('\n── 6. Update Settings ──');
    t = Date.now();
    const updResult = await send({ type: 'UPDATE_SETTINGS', data: { cefrLevel: 'A2' } });
    timings['UPDATE_SETTINGS'] = Date.now() - t;
    console.log(`   result: ${JSON.stringify(updResult)} (${timings['UPDATE_SETTINGS']}ms)`);
    // Restore
    await send({ type: 'UPDATE_SETTINGS', data: { cefrLevel: 'A1' } });

    console.log('\n── 7. Toggle Overlay ──');
    t = Date.now();
    const toggleResult = await send({ type: 'TOGGLE_OVERLAY' });
    timings['TOGGLE_OVERLAY'] = Date.now() - t;
    console.log(`   result: ${JSON.stringify(toggleResult)?.slice(0, 80)} (${timings['TOGGLE_OVERLAY']}ms)`);

    // Small delay to capture trailing logs
    await new Promise(r => setTimeout(r, 500));

    // ═══════════════════════════════════════════════════════════════
    // REPORT
    // ═══════════════════════════════════════════════════════════════

    console.log('\n\n╔════════════════════════════════════════════════════════╗');
    console.log('║  📊 DIAGNOSTIC REPORT                                  ║');
    console.log('╚════════════════════════════════════════════════════════╝\n');

    // ── Console Log Summary ──
    console.log(`── Console Logs: ${logs.length} total (${initLogCount} init + ${logs.length - initLogCount} exercise) ──`);
    console.log(`   ❌ Errors:    ${errors.length}`);
    console.log(`   ⚠️ Warnings:  ${warnings.length}`);
    console.log(`   ℹ️ Info/Log:   ${logs.length - errors.length - warnings.length}`);

    // ── Init Sequence ──
    if (initLogCount > 0) {
        console.log(`\n── 🚀 Init Sequence (${initLogCount} lines) ──`);
        for (const l of logs.slice(0, Math.min(initLogCount, 20))) {
            const icon = l.type === 'error' ? '❌' : l.type === 'warning' ? '⚠️' : '  ';
            console.log(`   ${icon} [${l.type.padEnd(7)}] ${l.text.slice(0, 200)}`);
        }
        if (initLogCount > 20) console.log(`   ... +${initLogCount - 20} more`);
    }

    // ── Errors ──
    if (errors.length > 0) {
        console.log(`\n── ❌ ALL ERRORS (${errors.length}) ──`);
        for (const e of errors) {
            console.log(`   [${e.time}] ${e.text.slice(0, 300)}`);
        }
    }

    // ── Warnings ──
    if (warnings.length > 0) {
        console.log(`\n── ⚠️ ALL WARNINGS (${warnings.length}) ──`);
        for (const w of warnings.slice(0, 10)) {
            console.log(`   [${w.time}] ${w.text.slice(0, 300)}`);
        }
        if (warnings.length > 10) console.log(`   ... +${warnings.length - 10} more`);
    }

    // ── Benchmark ──
    console.log('\n── ⏱️ Benchmark ──');
    const sorted = Object.entries(timings).sort((a, b) => b[1] - a[1]);
    for (const [name, ms] of sorted) {
        const bar = '█'.repeat(Math.min(Math.ceil(ms / 10), 50));
        const flag = ms > 500 ? ' 🐌' : ms > 200 ? ' ⚠️' : ' ✅';
        console.log(`   ${name.padEnd(22)} ${String(ms).padStart(6)}ms ${bar}${flag}`);
    }
    const totalMs = Object.values(timings).reduce((a, b) => a + b, 0);
    console.log(`   ${'─'.repeat(45)}`);
    console.log(`   ${'TOTAL'.padEnd(22)} ${String(totalMs).padStart(6)}ms`);

    // ── Health ──
    console.log('\n── 🏥 Health Assessment ──');
    const issues = [];
    if (errors.length > 0) issues.push(`${errors.length} console errors`);
    if (warnings.length > 5) issues.push(`${warnings.length} console warnings (excessive)`);
    const slowOps = sorted.filter(([, ms]) => ms > 1000);
    if (slowOps.length > 0) issues.push(`Slow operations: ${slowOps.map(([n, ms]) => `${n}(${ms}ms)`).join(', ')}`);

    if (issues.length === 0) {
        console.log('   🟢 ALL HEALTHY — No issues detected');
    } else {
        for (const issue of issues) {
            console.log(`   🔴 ${issue}`);
        }
    }

    console.log(`\n${'═'.repeat(58)}`);
    console.log(`  Diagnostic complete. ${logs.length} logs captured via CDP.`);
    console.log(`${'═'.repeat(58)}\n`);

    await cdpSession.detach();
    await browser.close();
    process.exit(errors.length > 0 ? 1 : 0);
}

main().catch(e => {
    console.error('💥 Diagnostic failed:', e.message);
    process.exit(2);
});
