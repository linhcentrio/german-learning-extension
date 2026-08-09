/**
 * DeutschMeister — Progress & Gamification Module
 * ==================================================
 * Tracks learning progress, streaks, badges, CEFR level progression.
 * Implements gamification based on Self-Determination Theory (SDT).
 */

(function (global) {
    'use strict';

    const PROG_LOG = '[DeutschMeister-Progress]';
    const PROGRESS_KEY = 'user_progress';

    // Default user profile
    const DEFAULT_PROFILE = {
        createdAt: Date.now(),
        totalXP: 0,
        cefrLevel: 'A1',
        streak: 0,
        longestStreak: 0,
        lastActiveDay: null,
        wordsLearned: 0,
        exercisesCompleted: 0,
        minutesPracticed: 0,
        sessionsCount: 0,
        badges: ['starter'], // Earned badge IDs
        dailyGoal: 10, // Words per day target
        dailyProgress: 0,
        history: [] // Last 30 days activity
    };

    // Badge definitions
    const BADGES = {
        starter: { name: '🌱 Khởi đầu', desc: 'Cài đặt DeutschMeister', xp: 10 },
        first_word: { name: '📝 Từ đầu tiên', desc: 'Học từ đầu tiên', xp: 20 },
        words_10: { name: '📚 10 từ', desc: 'Học 10 từ vựng', xp: 50 },
        words_50: { name: '📖 50 từ', desc: 'Học 50 từ vựng', xp: 100 },
        words_100: { name: '🏆 100 từ', desc: 'Học 100 từ vựng', xp: 200 },
        words_500: { name: '👑 500 từ', desc: 'Học 500 từ vựng', xp: 500 },
        streak_3: { name: '🔥 3 ngày', desc: '3 ngày streak', xp: 30 },
        streak_7: { name: '🔥 Tuần lễ', desc: '7 ngày streak', xp: 80 },
        streak_30: { name: '🔥 Tháng', desc: '30 ngày streak', xp: 300 },
        accuracy_80: { name: '🎯 80%', desc: '80% chính xác', xp: 100 },
        accuracy_90: { name: '🎯 90%', desc: '90% chính xác', xp: 200 },
        first_speak: { name: '🎤 Nói rồi!', desc: 'Hoàn thành luyện nói', xp: 30 },
        first_listen: { name: '🔊 Nghe rồi!', desc: 'Hoàn thành luyện nghe', xp: 30 },
        game_master: { name: '🎮 Master', desc: 'Hoàn thành tất cả mini game', xp: 150 },
        cefr_a2: { name: '📈 A2', desc: 'Đạt level A2', xp: 500 },
        cefr_b1: { name: '📈 B1', desc: 'Đạt level B1', xp: 1000 }
    };

    // CEFR level requirements (words known)
    const CEFR_REQUIREMENTS = {
        A1: 0,
        A2: 100,
        B1: 300,
        B2: 600,
        C1: 1200
    };

    // XP per action
    const XP_REWARDS = {
        word_learned: 5,
        flashcard_review: 2,
        exercise_correct: 3,
        game_completed: 10,
        speak_practice: 5,
        listen_practice: 3,
        daily_goal: 20
    };

    // ====================================================================
    // PROFILE MANAGEMENT
    // ====================================================================

    async function loadProfile() {
        try {
            const data = await chrome.storage.local.get(PROGRESS_KEY);
            return { ...DEFAULT_PROFILE, ...data[PROGRESS_KEY] };
        } catch (e) {
            return { ...DEFAULT_PROFILE };
        }
    }

    async function saveProfile(profile) {
        await chrome.storage.local.set({ [PROGRESS_KEY]: profile });
    }

    // ====================================================================
    // PROGRESS TRACKING
    // ====================================================================

    async function recordActivity(type) {
        const profile = await loadProfile();
        const today = new Date().toISOString().slice(0, 10);

        // Update streak
        if (profile.lastActiveDay !== today) {
            const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
            if (profile.lastActiveDay === yesterday) {
                profile.streak++;
            } else if (profile.lastActiveDay !== today) {
                profile.streak = 1;
            }
            profile.lastActiveDay = today;
            profile.longestStreak = Math.max(profile.longestStreak, profile.streak);
            profile.sessionsCount++;
        }

        // Award XP
        const xp = XP_REWARDS[type] || 1;
        profile.totalXP += xp;

        // Update specific counters
        switch (type) {
            case 'word_learned':
                profile.wordsLearned++;
                profile.dailyProgress++;
                break;
            case 'flashcard_review':
                break;
            case 'exercise_correct':
                profile.exercisesCompleted++;
                break;
            case 'game_completed':
                break;
            case 'speak_practice':
            case 'listen_practice':
                break;
        }

        // Check daily goal
        if (profile.dailyProgress >= profile.dailyGoal) {
            profile.totalXP += XP_REWARDS.daily_goal;
        }

        // Update CEFR level
        updateCEFRLevel(profile);

        // Check for new badges
        const newBadges = checkBadges(profile);

        // Update history
        updateHistory(profile, today);

        await saveProfile(profile);

        return { xp, newBadges, profile };
    }

    function updateCEFRLevel(profile) {
        const words = profile.wordsLearned;
        if (words >= CEFR_REQUIREMENTS.C1) profile.cefrLevel = 'C1';
        else if (words >= CEFR_REQUIREMENTS.B2) profile.cefrLevel = 'B2';
        else if (words >= CEFR_REQUIREMENTS.B1) profile.cefrLevel = 'B1';
        else if (words >= CEFR_REQUIREMENTS.A2) profile.cefrLevel = 'A2';
        else profile.cefrLevel = 'A1';
    }

    function checkBadges(profile) {
        const newBadges = [];
        const earned = new Set(profile.badges);

        const checks = [
            ['first_word', profile.wordsLearned >= 1],
            ['words_10', profile.wordsLearned >= 10],
            ['words_50', profile.wordsLearned >= 50],
            ['words_100', profile.wordsLearned >= 100],
            ['words_500', profile.wordsLearned >= 500],
            ['streak_3', profile.streak >= 3],
            ['streak_7', profile.streak >= 7],
            ['streak_30', profile.streak >= 30],
            ['cefr_a2', profile.cefrLevel === 'A2' || ['B1', 'B2', 'C1'].includes(profile.cefrLevel)],
            ['cefr_b1', ['B1', 'B2', 'C1'].includes(profile.cefrLevel)]
        ];

        for (const [badgeId, condition] of checks) {
            if (condition && !earned.has(badgeId)) {
                profile.badges.push(badgeId);
                profile.totalXP += BADGES[badgeId].xp;
                newBadges.push(BADGES[badgeId]);
            }
        }

        return newBadges;
    }

    function updateHistory(profile, today) {
        if (!profile.history) profile.history = [];

        const lastEntry = profile.history[profile.history.length - 1];
        if (lastEntry?.date === today) {
            lastEntry.xp += 1;
            lastEntry.activities++;
        } else {
            profile.history.push({ date: today, xp: 1, activities: 1 });
        }

        // Keep only last 30 days
        if (profile.history.length > 30) {
            profile.history = profile.history.slice(-30);
        }
    }

    // ====================================================================
    // EXPORTS
    // ====================================================================

    const ProgressTracker = {
        loadProfile,
        saveProfile,
        recordActivity,
        BADGES,
        CEFR_REQUIREMENTS,
        XP_REWARDS
    };

    if (typeof window !== 'undefined') window.ProgressTracker = ProgressTracker;
    if (typeof globalThis !== 'undefined') globalThis.ProgressTracker = ProgressTracker;

})(typeof window !== 'undefined' ? window : globalThis);
