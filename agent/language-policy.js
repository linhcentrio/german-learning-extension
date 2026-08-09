/**
 * DeutschMeister — Language Policy Engine
 * ==========================================
 * Pure function: resolveLanguagePolicy(cefrLevel, preset, turnIntent)
 * Returns: { chatLang, ttsLang, userInputLang, renderMode }
 * 
 * Presets: immersion, mirror, bilingual_split, explain, role_play, adaptive
 * CP-1: Deterministic — same input always produces same output.
 */

(function (global) {
    'use strict';

    const PRESETS = ['explain', 'bilingual_split', 'mirror', 'immersion', 'role_play'];
    const PRESET_INDEX = { explain: 0, bilingual_split: 1, mirror: 2, immersion: 3, role_play: 4 };

    // Adaptive state (per-session, not persisted)
    let _adaptiveIndex = 1; // default bilingual_split
    let _turnsWithoutConfusion = 0;
    let _downshiftTurnsRemaining = 0;

    /**
     * Resolve language policy for a given turn.
     * @param {string} cefrLevel - A0, A1, A2, B1, B2, C1, C2
     * @param {string} preset - immersion|mirror|bilingual_split|explain|role_play|adaptive
     * @param {string} turnIntent - conversation|grammar|pronunciation|exercise|vocabulary
     * @returns {{ chatLang: string, ttsLang: string, userInputLang: string, renderMode: string }}
     */
    function resolveLanguagePolicy(cefrLevel, preset, turnIntent) {
        const level = (cefrLevel || 'A1').toUpperCase();
        const p = (preset || 'adaptive').toLowerCase();

        if (p === 'adaptive') {
            return resolveAdaptive(level, turnIntent);
        }

        return resolveFixed(p, turnIntent);
    }

    function resolveFixed(preset, turnIntent) {
        switch (preset) {
            case 'immersion':
                return { chatLang: 'de', ttsLang: 'de', userInputLang: 'de', renderMode: 'immersion' };
            case 'mirror':
                return { chatLang: 'de+vi', ttsLang: 'de', userInputLang: 'de', renderMode: 'mirror' };
            case 'bilingual_split':
                return { chatLang: 'vi', ttsLang: 'de', userInputLang: 'de', renderMode: 'bilingual_split' };
            case 'explain':
                return { chatLang: 'vi', ttsLang: 'vi', userInputLang: 'de', renderMode: 'explain' };
            case 'role_play':
                return { chatLang: 'de', ttsLang: 'de', userInputLang: 'de', renderMode: 'role_play' };
            default:
                return { chatLang: 'vi', ttsLang: 'de', userInputLang: 'de', renderMode: 'bilingual_split' };
        }
    }

    function resolveAdaptive(cefrLevel, turnIntent) {
        // Determine base index from CEFR
        let baseIndex;
        if (cefrLevel === 'A0' || cefrLevel === 'A1') baseIndex = 0; // explain
        else if (cefrLevel === 'A2' || cefrLevel === 'B1') baseIndex = 1; // bilingual_split
        else baseIndex = 2; // mirror (B2+)

        // Apply downshift if active
        let effectiveIndex;
        if (_downshiftTurnsRemaining > 0) {
            effectiveIndex = Math.max(0, _adaptiveIndex);
            _downshiftTurnsRemaining--;
        } else {
            effectiveIndex = baseIndex;
            _adaptiveIndex = baseIndex;
        }

        // Clamp
        effectiveIndex = Math.max(0, Math.min(effectiveIndex, 3));

        const effectivePreset = PRESETS[effectiveIndex];
        return resolveFixed(effectivePreset, turnIntent);
    }

    /**
     * Signal confusion — downshift by 1 for next 3 turns
     */
    function signalConfusion() {
        _adaptiveIndex = Math.max(0, _adaptiveIndex - 1);
        _downshiftTurnsRemaining = 3;
        _turnsWithoutConfusion = 0;
    }

    /**
     * Signal successful turn — upshift after 3 consecutive successes
     */
    function signalSuccess() {
        if (_downshiftTurnsRemaining > 0) return; // don't upshift during downshift
        _turnsWithoutConfusion++;
        if (_turnsWithoutConfusion >= 3) {
            _adaptiveIndex = Math.min(3, _adaptiveIndex + 1);
            _turnsWithoutConfusion = 0;
        }
    }

    /**
     * Reset adaptive state (new session)
     */
    function resetAdaptive(cefrLevel) {
        const level = (cefrLevel || 'A1').toUpperCase();
        if (level === 'A0' || level === 'A1') _adaptiveIndex = 0;
        else if (level === 'A2' || level === 'B1') _adaptiveIndex = 1;
        else _adaptiveIndex = 2;
        _turnsWithoutConfusion = 0;
        _downshiftTurnsRemaining = 0;
    }

    const LanguagePolicy = {
        resolveLanguagePolicy,
        signalConfusion,
        signalSuccess,
        resetAdaptive,
        PRESETS,
        PRESET_INDEX
    };

    if (typeof window !== 'undefined') window.LanguagePolicy = LanguagePolicy;
    if (typeof globalThis !== 'undefined') globalThis.LanguagePolicy = globalThis.LanguagePolicy || LanguagePolicy;
    if (typeof module !== 'undefined' && module.exports) module.exports = LanguagePolicy;

})( typeof window !== 'undefined' ? window : globalThis);
