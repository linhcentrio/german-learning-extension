/**
 * DeutschMeister — Service Worker Entry Point
 * Imports all modules then the main background logic.
 */
importScripts(
    // Phase 5: Multi-Provider API
    '../api/provider-base.js',
    '../api/provider-manager.js',
    '../api/providers/openai-provider.js',
    '../api/providers/codex-auth.js',
    '../api/providers/gemini-api-provider.js',
    '../api/providers/gemini-cli-provider.js',
    '../api/providers/gemini-cli-auth.js',

    // Existing API modules
    '../api/gemini-cdp.js',
    '../api/gemini-oauth.js',
    '../api/gemini-manager.js',
    '../api/codex-pool.js',
    '../api/edge-tts-api.js',

    // Fast dictionary lookup (cache + FreeDictionary + MyMemory)
    '../api/dictionary-provider.js',

    // Phase 1: Learning Memory
    '../knowledge/learning-memory.js',

    // Phase 2: AI Tutor
    '../agent/tutor-prompts.js',
    '../agent/tutor-orchestrator.js',

    // Phase 3: Knowledge (RAG)
    '../knowledge/embedder.js',
    '../knowledge/chunker.js',
    '../knowledge/vector-store.js',

    // Phase 4: Smart Context
    '../agent/context-compactor.js',
    '../agent/learning-extractor.js',

    // User DB & Auth
    '../db/user-db.js',
    '../db/auth-manager.js',

    // Phase 6: Conversation Copilot
    '../agent/language-policy.js',
    '../agent/copilot-prompts.js',
    '../agent/scenario-runner.js',
    '../agent/page-extractor.js',
    '../agent/copilot-orchestrator.js',

    // Main background logic
    'background.js'
);
