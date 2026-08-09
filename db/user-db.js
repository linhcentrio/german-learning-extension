/**
 * DeutschMeister — User Database (IndexedDB)
 * =============================================
 * Stores user profile, learning history, vocabulary, flashcards,
 * settings, and sync state. One DB per logged-in user.
 */

const USERDB_LOG = '[DM-UserDB]';
const USER_DB_NAME = 'DeutschMeisterDB';
const USER_DB_VERSION = 2;

const UserDB = {
    db: null,
    user: null,

    async open() {
        if (this.db) return this.db;

        return new Promise((resolve, reject) => {
            const req = indexedDB.open(USER_DB_NAME, USER_DB_VERSION);

            req.onupgradeneeded = (e) => {
                const db = e.target.result;

                // User profile
                if (!db.objectStoreNames.contains('profile')) {
                    db.createObjectStore('profile', { keyPath: 'id' });
                }

                // Learned vocabulary
                if (!db.objectStoreNames.contains('vocabulary')) {
                    const vocabStore = db.createObjectStore('vocabulary', { keyPath: 'word' });
                    vocabStore.createIndex('level', 'level', { unique: false });
                    vocabStore.createIndex('type', 'type', { unique: false });
                    vocabStore.createIndex('updatedAt', 'updatedAt', { unique: false });
                }

                // Flashcards (SRS)
                if (!db.objectStoreNames.contains('flashcards')) {
                    const fcStore = db.createObjectStore('flashcards', { keyPath: 'id', autoIncrement: true });
                    fcStore.createIndex('word', 'word', { unique: false });
                    fcStore.createIndex('nextReview', 'nextReview', { unique: false });
                    fcStore.createIndex('level', 'level', { unique: false });
                }

                // Learning sessions log
                if (!db.objectStoreNames.contains('sessions')) {
                    const sessStore = db.createObjectStore('sessions', { keyPath: 'id', autoIncrement: true });
                    sessStore.createIndex('date', 'date', { unique: false });
                    sessStore.createIndex('type', 'type', { unique: false });
                }

                // Grammar progress
                if (!db.objectStoreNames.contains('grammar')) {
                    const gramStore = db.createObjectStore('grammar', { keyPath: 'topic' });
                    gramStore.createIndex('mastery', 'mastery', { unique: false });
                }

                // Settings
                if (!db.objectStoreNames.contains('settings')) {
                    db.createObjectStore('settings', { keyPath: 'key' });
                }

                // Word images cache (Visual Dictionary)
                if (!db.objectStoreNames.contains('word_images')) {
                    db.createObjectStore('word_images', { keyPath: 'word' });
                }

                console.log(USERDB_LOG, '✅ DB schema created');
            };

            req.onsuccess = (e) => {
                this.db = e.target.result;
                console.log(USERDB_LOG, '✅ DB opened');
                resolve(this.db);
            };

            req.onerror = (e) => {
                console.error(USERDB_LOG, '❌ DB error:', e.target.error);
                reject(e.target.error);
            };
        });
    },

    // ====================================================================
    // USER PROFILE
    // ====================================================================

    async getProfile() {
        await this.open();
        return this._get('profile', 'current');
    },

    async saveProfile(profile) {
        await this.open();
        profile.id = 'current';
        profile.updatedAt = Date.now();
        return this._put('profile', profile);
    },

    async login(userInfo) {
        const profile = {
            id: 'current',
            email: userInfo.email,
            name: userInfo.name || userInfo.email.split('@')[0],
            avatar: userInfo.picture || null,
            cefrLevel: userInfo.cefrLevel || 'A1',
            createdAt: Date.now(),
            updatedAt: Date.now(),
            streak: 0,
            lastActiveDate: new Date().toISOString().slice(0, 10),
            totalWords: 0,
            totalSessions: 0
        };
        await this.saveProfile(profile);
        this.user = profile;
        return profile;
    },

    async logout() {
        this.user = null;
        await this._delete('profile', 'current');
    },

    // ====================================================================
    // VOCABULARY
    // ====================================================================

    async addWord(wordData) {
        await this.open();
        const entry = {
            word: wordData.word,
            phonetic: wordData.phonetic || '',
            meaning: wordData.meaning || '',
            article: wordData.article || '',
            type: wordData.type || '',
            level: wordData.level || 'A1',
            examples: wordData.examples || [],
            context: wordData.context || '',
            timesReviewed: 0,
            timesCorrect: 0,
            mastery: 0,
            createdAt: Date.now(),
            updatedAt: Date.now()
        };
        return this._put('vocabulary', entry);
    },

    async getWord(word) {
        await this.open();
        return this._get('vocabulary', word);
    },

    async getAllWords() {
        await this.open();
        return this._getAll('vocabulary');
    },

    async getWordsByLevel(level) {
        await this.open();
        return this._getByIndex('vocabulary', 'level', level);
    },

    // ====================================================================
    // FLASHCARDS (SRS)
    // ====================================================================

    async addFlashcard(data) {
        await this.open();
        const card = {
            word: data.word,
            phonetic: data.phonetic || '',
            meaning: data.meaning || '',
            context: data.context || '',
            interval: 1,
            easeFactor: 2.5,
            repetitions: 0,
            nextReview: Date.now(),
            level: data.level || 'A1',
            createdAt: Date.now()
        };
        return this._add('flashcards', card);
    },

    async getDueFlashcards(limit = 20) {
        await this.open();
        const all = await this._getAll('flashcards');
        const now = Date.now();
        return all.filter(c => c.nextReview <= now).slice(0, limit);
    },

    async reviewFlashcard(id, quality) {
        // SM-2 algorithm
        await this.open();
        const card = await this._get('flashcards', id);
        if (!card) return;

        if (quality >= 3) {
            if (card.repetitions === 0) card.interval = 1;
            else if (card.repetitions === 1) card.interval = 6;
            else card.interval = Math.round(card.interval * card.easeFactor);
            card.repetitions++;
        } else {
            card.repetitions = 0;
            card.interval = 1;
        }

        card.easeFactor = Math.max(1.3, card.easeFactor + 0.1 - (5 - quality) * (0.08 + (5 - quality) * 0.02));
        card.nextReview = Date.now() + card.interval * 24 * 60 * 60 * 1000;

        return this._put('flashcards', card);
    },

    async getFlashcardCount() {
        await this.open();
        const all = await this._getAll('flashcards');
        return all.length;
    },

    // ====================================================================
    // SESSIONS
    // ====================================================================

    async logSession(type, data = {}) {
        await this.open();
        const session = {
            type,
            date: new Date().toISOString().slice(0, 10),
            timestamp: Date.now(),
            ...data
        };
        await this._add('sessions', session);

        // Update streak
        const profile = await this.getProfile();
        if (profile) {
            const today = new Date().toISOString().slice(0, 10);
            if (profile.lastActiveDate !== today) {
                const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
                profile.streak = (profile.lastActiveDate === yesterday) ? profile.streak + 1 : 1;
                profile.lastActiveDate = today;
                profile.totalSessions = (profile.totalSessions || 0) + 1;
                await this.saveProfile(profile);
            }
        }
    },

    async getSessionsByDate(date) {
        await this.open();
        return this._getByIndex('sessions', 'date', date);
    },

    async getSpeakingHighScores() {
        await this.open();
        const allSessions = await this._getAll('sessions');
        const speakingSessions = allSessions.filter(s => s.type === 'speaking');
        const highScores = {};
        for (const s of speakingSessions) {
            if (s.scenarioId && s.score !== undefined) {
                const currentMax = highScores[s.scenarioId] || 0;
                if (s.score > currentMax) {
                    highScores[s.scenarioId] = s.score;
                }
            }
        }
        return highScores;
    },

    // ====================================================================
    // GRAMMAR PROGRESS
    // ====================================================================

    async updateGrammarProgress(topic, score, total) {
        await this.open();
        const existing = await this._get('grammar', topic) || { topic, attempts: 0, totalScore: 0, totalQuestions: 0 };
        existing.attempts++;
        existing.totalScore += score;
        existing.totalQuestions += total;
        existing.mastery = Math.round((existing.totalScore / existing.totalQuestions) * 100);
        existing.updatedAt = Date.now();
        return this._put('grammar', existing);
    },

    async getGrammarProgress() {
        await this.open();
        return this._getAll('grammar');
    },

    // ====================================================================
    // SETTINGS
    // ====================================================================

    async getSetting(key, defaultValue = null) {
        await this.open();
        const entry = await this._get('settings', key);
        return entry?.value ?? defaultValue;
    },

    async setSetting(key, value) {
        await this.open();
        return this._put('settings', { key, value });
    },

    // ====================================================================
    // WORD IMAGES CACHE
    // ====================================================================

    async getWordImage(word) {
        if (!word) return null;
        await this.open();
        if (!this.db.objectStoreNames.contains('word_images')) return null;
        const entry = await this._get('word_images', word.toLowerCase().trim());
        return entry?.imageUrl || null;
    },

    async saveWordImage(word, imageUrl) {
        if (!word || !imageUrl) return null;
        await this.open();
        if (!this.db.objectStoreNames.contains('word_images')) return null;
        return this._put('word_images', { word: word.toLowerCase().trim(), imageUrl, timestamp: Date.now() });
    },

    // ====================================================================
    // STATS
    // ====================================================================

    async getStats() {
        await this.open();
        const profile = await this.getProfile();
        const words = await this._getAll('vocabulary');
        const flashcards = await this._getAll('flashcards');
        const today = new Date().toISOString().slice(0, 10);
        const todaySessions = await this._getByIndex('sessions', 'date', today);
        const grammar = await this._getAll('grammar');

        return {
            profile,
            totalWords: words.length,
            totalFlashcards: flashcards.length,
            dueFlashcards: flashcards.filter(c => c.nextReview <= Date.now()).length,
            streak: profile?.streak || 0,
            todaySessions: todaySessions.length,
            grammarTopics: grammar.length,
            avgGrammarMastery: grammar.length > 0
                ? Math.round(grammar.reduce((s, g) => s + g.mastery, 0) / grammar.length) : 0
        };
    },

    // ====================================================================
    // INTERNAL HELPERS
    // ====================================================================

    _get(store, key) {
        return new Promise((resolve, reject) => {
            const tx = this.db.transaction(store, 'readonly');
            const req = tx.objectStore(store).get(key);
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
        });
    },

    _getAll(store) {
        return new Promise((resolve, reject) => {
            const tx = this.db.transaction(store, 'readonly');
            const req = tx.objectStore(store).getAll();
            req.onsuccess = () => resolve(req.result || []);
            req.onerror = () => reject(req.error);
        });
    },

    _getByIndex(store, indexName, value) {
        return new Promise((resolve, reject) => {
            const tx = this.db.transaction(store, 'readonly');
            const index = tx.objectStore(store).index(indexName);
            const req = index.getAll(value);
            req.onsuccess = () => resolve(req.result || []);
            req.onerror = () => reject(req.error);
        });
    },

    _put(store, value) {
        return new Promise((resolve, reject) => {
            const tx = this.db.transaction(store, 'readwrite');
            const req = tx.objectStore(store).put(value);
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
        });
    },

    _add(store, value) {
        return new Promise((resolve, reject) => {
            const tx = this.db.transaction(store, 'readwrite');
            const req = tx.objectStore(store).add(value);
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
        });
    },

    _delete(store, key) {
        return new Promise((resolve, reject) => {
            const tx = this.db.transaction(store, 'readwrite');
            const req = tx.objectStore(store).delete(key);
            req.onsuccess = () => resolve();
            req.onerror = () => reject(req.error);
        });
    }
};

// Export
if (typeof globalThis !== 'undefined') {
    globalThis.UserDB = UserDB;
}
