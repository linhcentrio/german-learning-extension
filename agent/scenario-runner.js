/**
 * DeutschMeister — Scenario Runner
 * ====================================
 * Loads scenario definitions, tracks objective completion (monotonic).
 * parseScenario / printScenario with round-trip guarantee.
 */

(function (global) {
    'use strict';

    const LOG = '[DM-Scenario]';
    const SCENARIO_KEY_ORDER = ['id', 'title', 'setting', 'user_role', 'ai_role', 'cefr_level', 'objectives', 'sample_turns'];
    const VALID_CEFR = ['A1', 'A2', 'B1', 'B2', 'C1'];

    // ========================================================================
    // SCENARIO SCHEMA VALIDATION
    // ========================================================================

    class ScenarioParseError extends Error {
        constructor(fieldPath, message) {
            super(`Scenario validation failed at "${fieldPath}": ${message}`);
            this.fieldPath = fieldPath;
            this.name = 'ScenarioParseError';
        }
    }

    /**
     * Parse and validate a scenario JSON string
     * @param {string} text - JSON string
     * @returns {object} Validated scenario object
     * @throws {ScenarioParseError}
     */
    function parseScenario(text) {
        let obj;
        try {
            obj = JSON.parse(text);
        } catch (e) {
            throw new ScenarioParseError('root', `Invalid JSON: ${e.message}`);
        }

        // Required fields
        if (!obj.id || typeof obj.id !== 'string') throw new ScenarioParseError('id', 'must be a non-empty string');
        if (!obj.title || typeof obj.title !== 'string') throw new ScenarioParseError('title', 'must be a non-empty string');
        if (!obj.setting || typeof obj.setting !== 'string') throw new ScenarioParseError('setting', 'must be a non-empty string');
        if (!obj.user_role || typeof obj.user_role !== 'string') throw new ScenarioParseError('user_role', 'must be a non-empty string');
        if (!obj.ai_role || typeof obj.ai_role !== 'string') throw new ScenarioParseError('ai_role', 'must be a non-empty string');
        if (!VALID_CEFR.includes(obj.cefr_level)) throw new ScenarioParseError('cefr_level', `must be one of ${VALID_CEFR.join(', ')}`);
        if (!Array.isArray(obj.objectives) || obj.objectives.length < 2 || obj.objectives.length > 8) {
            throw new ScenarioParseError('objectives', 'must be an array of 2-8 strings');
        }
        for (let i = 0; i < obj.objectives.length; i++) {
            if (typeof obj.objectives[i] !== 'string' || !obj.objectives[i].trim()) {
                throw new ScenarioParseError(`objectives[${i}]`, 'must be a non-empty string');
            }
        }
        if (!Array.isArray(obj.sample_turns)) throw new ScenarioParseError('sample_turns', 'must be an array');

        return obj;
    }

    /**
     * Print scenario to canonical JSON (stable key order for round-trip)
     * @param {object} scenario - Validated scenario object
     * @returns {string} Canonical JSON string
     */
    function printScenario(scenario) {
        const ordered = {};
        for (const key of SCENARIO_KEY_ORDER) {
            if (scenario[key] !== undefined) {
                ordered[key] = scenario[key];
            }
        }
        return JSON.stringify(ordered, null, 2);
    }

    // ========================================================================
    // BUILT-IN SCENARIOS
    // ========================================================================

    const BUILT_IN_SCENARIOS = [
        {
            id: 'hotel_booking',
            title: 'Đặt phòng khách sạn',
            setting: 'User gọi điện đến Hotel Adlon Berlin để đặt phòng',
            user_role: 'Gast (Khách)',
            ai_role: 'Rezeptionist/in',
            cefr_level: 'A2',
            objectives: [
                'Chào hỏi và nêu mục đích (đặt phòng)',
                'Nói ngày check-in và check-out',
                'Hỏi giá phòng',
                'Xác nhận đặt phòng'
            ],
            sample_turns: [
                { role: 'assistant', content: 'Hotel Adlon, guten Tag! Wie kann ich Ihnen helfen?' },
                { role: 'user', content: 'Guten Tag! Ich möchte ein Zimmer buchen, bitte.' }
            ]
        },
        {
            id: 'restaurant_order',
            title: 'Gọi món ở nhà hàng',
            setting: 'User ngồi trong nhà hàng Đức, nhân viên phục vụ đến bàn',
            user_role: 'Gast',
            ai_role: 'Kellner/in',
            cefr_level: 'A1',
            objectives: [
                'Chào hỏi và xác nhận có đặt bàn không',
                'Gọi đồ uống',
                'Gọi món ăn',
                'Thanh toán'
            ],
            sample_turns: [
                { role: 'assistant', content: 'Guten Abend! Willkommen im Restaurant. Haben Sie reserviert?' },
                { role: 'user', content: 'Guten Abend! Ja, auf den Namen Nguyen.' }
            ]
        },
        {
            id: 'doctor_visit',
            title: 'Đi khám bác sĩ',
            setting: 'User đến phòng khám bác sĩ gia đình vì bị cảm',
            user_role: 'Patient/in',
            ai_role: 'Arzt/Ärztin',
            cefr_level: 'B1',
            objectives: [
                'Mô tả triệu chứng',
                'Trả lời câu hỏi của bác sĩ về tiền sử bệnh',
                'Hiểu chẩn đoán và hướng dẫn điều trị',
                'Hỏi về đơn thuốc'
            ],
            sample_turns: [
                { role: 'assistant', content: 'Guten Tag! Nehmen Sie bitte Platz. Was kann ich für Sie tun?' },
                { role: 'user', content: 'Guten Tag, Herr Doktor. Ich fühle mich seit drei Tagen nicht gut.' }
            ]
        },
        {
            id: 'job_interview',
            title: 'Phỏng vấn xin việc',
            setting: 'User đi phỏng vấn vị trí Software Developer tại công ty Đức',
            user_role: 'Bewerber/in',
            ai_role: 'Personalleiter/in',
            cefr_level: 'B1',
            objectives: [
                'Giới thiệu bản thân',
                'Mô tả kinh nghiệm làm việc',
                'Giải thích tại sao muốn làm ở công ty này',
                'Hỏi về điều kiện làm việc'
            ],
            sample_turns: [
                { role: 'assistant', content: 'Guten Tag! Schön, dass Sie da sind. Bitte setzen Sie sich. Erzählen Sie uns etwas über sich.' },
                { role: 'user', content: 'Guten Tag! Vielen Dank für die Einladung. Mein Name ist...' }
            ]
        },
        {
            id: 'ask_directions',
            title: 'Hỏi đường',
            setting: 'User đang ở trung tâm Berlin, cần tìm đường đến Brandenburger Tor',
            user_role: 'Tourist/in',
            ai_role: 'Passant/in (Người đi đường)',
            cefr_level: 'A1',
            objectives: [
                'Xin lỗi và hỏi đường',
                'Hiểu hướng dẫn (trái/phải/thẳng)',
                'Hỏi lại nếu không hiểu',
                'Cảm ơn'
            ],
            sample_turns: [
                { role: 'assistant', content: 'Oh, Sie sehen etwas verloren aus. Kann ich Ihnen helfen?' },
                { role: 'user', content: 'Ja, bitte! Wie komme ich zum Brandenburger Tor?' }
            ]
        },
        {
            id: 'supermarket_shopping',
            title: 'Mua sắm ở siêu thị',
            setting: 'User đang ở siêu thị REWE, cần hỏi nhân viên về sản phẩm',
            user_role: 'Kunde/Kundin',
            ai_role: 'Verkäufer/in',
            cefr_level: 'A1',
            objectives: [
                'Hỏi vị trí sản phẩm',
                'Hỏi giá',
                'Thanh toán tại quầy'
            ],
            sample_turns: [
                { role: 'assistant', content: 'Hallo! Kann ich Ihnen helfen? Sie suchen etwas?' },
                { role: 'user', content: 'Ja, wo finde ich die Milch?' }
            ]
        }
    ];

    // ========================================================================
    // SCENARIO RUNNER
    // ========================================================================

    let _scenarios = [...BUILT_IN_SCENARIOS];
    let _activeSession = null;

    /**
     * Get all available scenarios
     */
    function getScenarios() {
        return _scenarios.map(s => ({
            id: s.id,
            title: s.title,
            cefr_level: s.cefr_level,
            ai_role: s.ai_role,
            objectiveCount: s.objectives.length
        }));
    }

    /**
     * Get full scenario by ID
     */
    function getScenario(id) {
        return _scenarios.find(s => s.id === id) || null;
    }

    /**
     * Start a scenario session
     */
    function startSession(scenarioId) {
        const scenario = getScenario(scenarioId);
        if (!scenario) {
            return { success: false, error: 'Kịch bản không tồn tại' };
        }

        _activeSession = {
            scenarioId,
            scenario,
            objectives: scenario.objectives.map(text => ({ text, completed: false })),
            turnCount: 0,
            startedAt: Date.now()
        };

        return {
            success: true,
            scenario,
            openingLine: scenario.sample_turns?.[0]?.content || `Guten Tag! ${scenario.setting}`,
            objectives: _activeSession.objectives
        };
    }

    /**
     * Mark an objective as completed (monotonic — never un-completes)
     */
    function completeObjective(index) {
        if (!_activeSession) return false;
        if (index < 0 || index >= _activeSession.objectives.length) return false;
        if (_activeSession.objectives[index].completed) return false; // Already done

        _activeSession.objectives[index].completed = true;
        return true;
    }

    /**
     * Check if all objectives are complete
     */
    function allObjectivesComplete() {
        if (!_activeSession) return false;
        return _activeSession.objectives.every(o => o.completed);
    }

    /**
     * Get active session state
     */
    function getActiveSession() {
        return _activeSession;
    }

    /**
     * End active session
     */
    function endSession() {
        const session = _activeSession;
        _activeSession = null;
        return session;
    }

    /**
     * Load custom scenarios from storage
     */
    async function loadCustomScenarios() {
        try {
            const data = await chrome.storage.local.get('dm_custom_scenarios');
            const custom = data.dm_custom_scenarios || [];
            // Validate each
            for (const s of custom) {
                try {
                    parseScenario(JSON.stringify(s));
                    if (!_scenarios.find(existing => existing.id === s.id)) {
                        _scenarios.push(s);
                    }
                } catch (e) {
                    console.warn(LOG, 'Invalid custom scenario:', s.id, e.message);
                }
            }
            console.log(LOG, `✅ Loaded ${custom.length} custom scenarios`);
        } catch (e) { /* ignore */ }
    }

    // ========================================================================
    // EXPORTS
    // ========================================================================

    const ScenarioRunner = {
        parseScenario,
        printScenario,
        ScenarioParseError,
        getScenarios,
        getScenario,
        startSession,
        completeObjective,
        allObjectivesComplete,
        getActiveSession,
        endSession,
        loadCustomScenarios,
        BUILT_IN_SCENARIOS
    };

    if (typeof window !== 'undefined') window.ScenarioRunner = ScenarioRunner;
    if (typeof globalThis !== 'undefined') globalThis.ScenarioRunner = globalThis.ScenarioRunner || ScenarioRunner;
    if (typeof module !== 'undefined' && module.exports) module.exports = ScenarioRunner;

    console.log(LOG, `✅ Scenario Runner loaded (${BUILT_IN_SCENARIOS.length} built-in scenarios)`);

})(typeof window !== 'undefined' ? window : globalThis);
