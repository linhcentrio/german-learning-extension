/**
 * DeutschMeister — SRS Flashcard Engine
 * ========================================
 * Spaced Repetition System using SM-2 algorithm.
 * Manages flashcard decks, review scheduling, and progress tracking.
 */

(function (global) {
    'use strict';

    const SRS_LOG = '[DeutschMeister-SRS]';
    const STORAGE_KEY = 'flashcards';

    // SM-2 Algorithm parameters
    const SM2 = {
        MIN_EASE: 1.3,
        DEFAULT_EASE: 2.5,
        INTERVALS: [1, 3], // First two intervals (days)
    };

    /**
     * Load all flashcards from storage
     */
    async function loadCards() {
        try {
            const data = await chrome.storage.local.get(STORAGE_KEY);
            return data[STORAGE_KEY] || [];
        } catch (e) {
            return [];
        }
    }

    /**
     * Save all flashcards to storage
     */
    async function saveCards(cards) {
        await chrome.storage.local.set({ [STORAGE_KEY]: cards });
    }

    /**
     * Add a new flashcard
     */
    async function addCard(cardData) {
        const cards = await loadCards();

        // Check duplicate
        if (cards.some(c => c.word.toLowerCase() === cardData.word.toLowerCase())) {
            return { success: false, error: 'Từ này đã có trong bộ flashcard' };
        }

        const newCard = {
            id: `fc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            word: cardData.word,
            meaning: cardData.meaning || '',
            phonetic: cardData.phonetic || '',
            article: cardData.article || '',
            type: cardData.type || '',
            example_de: cardData.example_de || '',
            example_vi: cardData.example_vi || '',
            mnemonic: cardData.mnemonic || '',
            context: cardData.context || '',
            addedAt: Date.now(),
            nextReview: Date.now(), // Review immediately
            interval: 0,
            repetitions: 0,
            easeFactor: SM2.DEFAULT_EASE,
            lapses: 0,
            totalReviews: 0,
            correctReviews: 0
        };

        cards.push(newCard);
        await saveCards(cards);
        return { success: true, card: newCard };
    }

    /**
     * SM-2 Algorithm: Review a card
     * @param {string} cardId 
     * @param {number} quality - 0-5 (0=forgot, 3=correct with difficulty, 5=perfect)
     */
    async function reviewCard(cardId, quality) {
        const cards = await loadCards();
        const card = cards.find(c => c.id === cardId);
        if (!card) return { success: false, error: 'Card not found' };

        card.totalReviews++;

        if (quality >= 3) {
            // Correct response
            card.correctReviews++;

            if (card.repetitions === 0) {
                card.interval = SM2.INTERVALS[0];
            } else if (card.repetitions === 1) {
                card.interval = SM2.INTERVALS[1];
            } else {
                card.interval = Math.round(card.interval * card.easeFactor);
            }
            card.repetitions++;
        } else {
            // Incorrect — reset
            card.repetitions = 0;
            card.interval = 1;
            card.lapses++;
        }

        // Update ease factor (SM-2 formula)
        card.easeFactor = Math.max(
            SM2.MIN_EASE,
            card.easeFactor + (0.1 - (5 - quality) * (0.08 + (5 - quality) * 0.02))
        );

        // Schedule next review
        card.nextReview = Date.now() + card.interval * 24 * 60 * 60 * 1000;
        card.lastReviewed = Date.now();

        await saveCards(cards);
        return { success: true, card, nextReviewDays: card.interval };
    }

    /**
     * Get cards due for review
     */
    async function getDueCards(limit = 20) {
        const cards = await loadCards();
        const now = Date.now();
        return cards
            .filter(c => c.nextReview <= now)
            .sort((a, b) => a.nextReview - b.nextReview)
            .slice(0, limit);
    }

    /**
     * Get cards by category
     */
    async function getNewCards(limit = 10) {
        const cards = await loadCards();
        return cards.filter(c => c.repetitions === 0).slice(0, limit);
    }

    async function getLearningCards() {
        const cards = await loadCards();
        return cards.filter(c => c.repetitions > 0 && c.interval < 21);
    }

    async function getMatureCards() {
        const cards = await loadCards();
        return cards.filter(c => c.interval >= 21);
    }

    /**
     * Get statistics
     */
    async function getStats() {
        const cards = await loadCards();
        const now = Date.now();
        const today = new Date().setHours(0, 0, 0, 0);

        const due = cards.filter(c => c.nextReview <= now).length;
        const newCount = cards.filter(c => c.repetitions === 0).length;
        const learning = cards.filter(c => c.repetitions > 0 && c.interval < 21).length;
        const mature = cards.filter(c => c.interval >= 21).length;
        const reviewedToday = cards.filter(c => c.lastReviewed && c.lastReviewed >= today).length;

        const totalReviews = cards.reduce((sum, c) => sum + c.totalReviews, 0);
        const totalCorrect = cards.reduce((sum, c) => sum + c.correctReviews, 0);
        const accuracy = totalReviews > 0 ? Math.round((totalCorrect / totalReviews) * 100) : 0;

        return {
            total: cards.length,
            due,
            new: newCount,
            learning,
            mature,
            reviewedToday,
            accuracy,
            totalReviews
        };
    }

    /**
     * Delete a card
     */
    async function deleteCard(cardId) {
        const cards = await loadCards();
        const filtered = cards.filter(c => c.id !== cardId);
        await saveCards(filtered);
        return { success: true };
    }

    /**
     * Search cards
     */
    async function searchCards(query) {
        const cards = await loadCards();
        const lower = query.toLowerCase();
        return cards.filter(c =>
            c.word.toLowerCase().includes(lower) ||
            c.meaning.toLowerCase().includes(lower)
        );
    }

    const SRSEngine = {
        loadCards,
        addCard,
        reviewCard,
        getDueCards,
        getNewCards,
        getLearningCards,
        getMatureCards,
        getStats,
        deleteCard,
        searchCards
    };

    if (typeof window !== 'undefined') window.SRSEngine = SRSEngine;
    if (typeof globalThis !== 'undefined') globalThis.SRSEngine = SRSEngine;

})(typeof window !== 'undefined' ? window : globalThis);
