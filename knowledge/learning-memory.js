/**
 * DeutschMeister — Learning Memory System
 * ==========================================
 * Adapted from VibeClaw's memory.js for German learning context.
 *
 * Two layers:
 *   - Daily log (dm_memory_daily_YYYY-MM-DD): words learned, exercises done, pronunciation errors
 *   - Long-term (dm_memory_long): CEFR progress, mastered grammar, weak areas, preferences
 *
 * Storage: chrome.storage.local
 */

const LONG_TERM_KEY = 'dm_memory_long';
const DAILY_PREFIX = 'dm_memory_daily_';
const INDEX_KEY = 'dm_memory_index';

function todayKey() {
    return new Date().toISOString().split('T')[0];
}

function yesterdayKey() {
    const d = new Date();
    d.setDate(d.getDate() - 1);
    return d.toISOString().split('T')[0];
}

class LearningMemory {
    constructor() {
        this._cache = {};
    }

    // ── Long-term memory ─────────────────────────────────────

    async readLong() {
        if (this._cache[LONG_TERM_KEY] !== undefined) return this._cache[LONG_TERM_KEY];
        const data = await chrome.storage.local.get(LONG_TERM_KEY);
        this._cache[LONG_TERM_KEY] = data[LONG_TERM_KEY] || '';
        return this._cache[LONG_TERM_KEY];
    }

    async writeLong(content) {
        this._cache[LONG_TERM_KEY] = content;
        await chrome.storage.local.set({ [LONG_TERM_KEY]: content });
    }

    async appendLong(section) {
        const current = await this.readLong();
        const updated = current ? `${current}\n\n${section}` : section;
        await this.writeLong(updated);
    }

    // ── Daily log ────────────────────────────────────────────

    async writeDaily(entry) {
        const key = DAILY_PREFIX + todayKey();
        const data = await chrome.storage.local.get(key);
        const current = data[key] || '';
        const timestamp = new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
        const updated = current
            ? `${current}\n- [${timestamp}] ${entry}`
            : `# ${todayKey()}\n- [${timestamp}] ${entry}`;

        this._cache[key] = updated;
        await chrome.storage.local.set({ [key]: updated });
        await this._addToIndex(todayKey());
    }

    async readToday() {
        const key = DAILY_PREFIX + todayKey();
        if (this._cache[key] !== undefined) return this._cache[key];
        const data = await chrome.storage.local.get(key);
        this._cache[key] = data[key] || '';
        return this._cache[key];
    }

    async readYesterday() {
        const key = DAILY_PREFIX + yesterdayKey();
        if (this._cache[key] !== undefined) return this._cache[key];
        const data = await chrome.storage.local.get(key);
        this._cache[key] = data[key] || '';
        return this._cache[key];
    }

    async readRecentDaily() {
        const today = await this.readToday();
        const yesterday = await this.readYesterday();
        let result = '';
        if (yesterday) result += `${yesterday}\n\n`;
        if (today) result += today;
        return result.trim();
    }

    // ── German-specific logging helpers ──────────────────────

    async logWordLearned(word, phonetic, meaning) {
        await this.writeDaily(`📖 Học từ: "${word}" [${phonetic}] = ${meaning}`);
    }

    async logExerciseDone(type, score, total) {
        const pct = Math.round((score / total) * 100);
        await this.writeDaily(`📝 Bài tập ${type}: ${score}/${total} (${pct}%)`);
    }

    async logPronunciationPractice(word, accuracy) {
        await this.writeDaily(`🎤 Phát âm "${word}": ${accuracy}%`);
    }

    async logGrammarMastered(topic) {
        await this.appendLong(`✅ Grammar mastered: ${topic} (${todayKey()})`);
    }

    async logWeakArea(area, detail) {
        await this.writeDaily(`⚠️ Weak area: ${area} — ${detail}`);
    }

    async logFlashcardReview(total, correct) {
        await this.writeDaily(`🃏 Flashcard review: ${correct}/${total}`);
    }

    // ── System context injection ─────────────────────────────

    async getSystemContext() {
        const longTerm = await this.readLong();
        const daily = await this.readRecentDaily();

        if (!longTerm && !daily) return '';

        let ctx = '\n\n[LEARNING HISTORY — dữ liệu học tập của user]\n';
        if (longTerm) {
            ctx += `\n## Long-term Progress\n${longTerm.substring(0, 2000)}\n`;
        }
        if (daily) {
            ctx += `\n## Recent Activity (today + yesterday)\n${daily.substring(0, 1500)}\n`;
        }
        return ctx;
    }

    // ── Index management ─────────────────────────────────────

    async _addToIndex(date) {
        const data = await chrome.storage.local.get(INDEX_KEY);
        const index = data[INDEX_KEY] || [];
        if (!index.includes(date)) {
            index.push(date);
            index.sort().reverse();
            while (index.length > 90) {
                const old = index.pop();
                await chrome.storage.local.remove(DAILY_PREFIX + old);
            }
            await chrome.storage.local.set({ [INDEX_KEY]: index });
        }
    }

    async listDays() {
        const data = await chrome.storage.local.get(INDEX_KEY);
        return data[INDEX_KEY] || [];
    }

    // ── Stats & clear ────────────────────────────────────────

    async clear() {
        const days = await this.listDays();
        const keysToRemove = days.map(d => DAILY_PREFIX + d);
        keysToRemove.push(LONG_TERM_KEY, INDEX_KEY);
        await chrome.storage.local.remove(keysToRemove);
        this._cache = {};
    }

    async getStats() {
        const longTerm = await this.readLong();
        const days = await this.listDays();
        const today = await this.readToday();
        return {
            longTermLength: longTerm.length,
            longTermLines: longTerm ? longTerm.split('\n').length : 0,
            dailyDays: days.length,
            todayLength: today.length,
            todayEntries: today ? today.split('\n- ').length - 1 : 0,
            empty: !longTerm && days.length === 0
        };
    }
}

// Singleton — exported globally for content scripts & background
if (typeof window !== 'undefined') {
    window.LearningMemory = new LearningMemory();
}
if (typeof globalThis !== 'undefined') {
    globalThis.LearningMemory = globalThis.LearningMemory || new LearningMemory();
}
