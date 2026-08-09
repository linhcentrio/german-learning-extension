/**
 * DeutschMeister — Content Script
 * =================================
 * Main content script that coordinates phonetic overlay, text selection,
 * and communication with background service worker and side panel.
 */

(function () {
    'use strict';

    const LOG_PREFIX = '[DeutschMeister-CS]';
    let isExtensionValid = true;

    // ========================================================================
    // EXTENSION CONTEXT CHECK
    // ========================================================================

    function checkExtensionContext() {
        try {
            return chrome.runtime?.id != null;
        } catch (e) {
            return false;
        }
    }

    function safeSendMessage(message, callback) {
        if (!isExtensionValid || !checkExtensionContext()) {
            console.warn(LOG_PREFIX, 'Extension context invalid');
            return;
        }
        try {
            chrome.runtime.sendMessage(message, (response) => {
                if (chrome.runtime.lastError) {
                    console.warn(LOG_PREFIX, 'Message error:', chrome.runtime.lastError.message);
                    return;
                }
                if (callback) callback(response);
            });
        } catch (e) {
            isExtensionValid = false;
        }
    }

    // ========================================================================
    // INITIALIZATION
    // ========================================================================

    async function initialize() {
        console.log(LOG_PREFIX, '🚀 Initializing...');

        // Check if PhoneticMapper and Overlay are loaded
        if (typeof window.PhoneticMapper === 'undefined') {
            console.error(LOG_PREFIX, '❌ PhoneticMapper not loaded');
            return;
        }
        if (typeof window.DeutschMeisterOverlay === 'undefined') {
            console.error(LOG_PREFIX, '❌ Overlay engine not loaded');
            return;
        }

        // Load phonetic rules from JSON (enhances hardcoded fallback)
        await window.PhoneticMapper.initFromJSON();

        // Check if page has German content
        const bodyText = document.body?.innerText?.substring(0, 2000) || '';
        const isGerman = window.PhoneticMapper.isLikelyGerman(bodyText);

        console.log(LOG_PREFIX, `Language detection: ${isGerman ? '🇩🇪 German detected' : '❌ Not German'}`);

        // Load saved settings
        let settings = {};
        try {
            settings = await chrome.storage.local.get(['overlayEnabled', 'autoDetect', 'cefrLevel']);
        } catch (e) {
            settings = { overlayEnabled: true, autoDetect: true, cefrLevel: 'A1' };
        }

        const autoDetect = settings.autoDetect !== false;
        const overlayEnabled = settings.overlayEnabled !== false;

        // Create floating button
        window.DeutschMeisterOverlay.createFAB();

        // Auto-enable overlay if German detected and overlay is enabled
        if (isGerman && overlayEnabled && autoDetect) {
            // Small delay to let page finish rendering
            setTimeout(() => {
                window.DeutschMeisterOverlay.enableOverlay();
                console.log(LOG_PREFIX, '✅ Auto-enabled overlay (German detected)');
            }, 500);
        }

        // Notify background about page status
        safeSendMessage({
            type: 'PAGE_STATUS',
            data: {
                url: window.location.href,
                isGerman: isGerman,
                overlayActive: isGerman && overlayEnabled,
                wordCount: bodyText.split(/\s+/).length
            }
        });
    }

    // ========================================================================
    // TEXT SELECTION HANDLER
    // ========================================================================

    let selectionTimeout = null;

    document.addEventListener('mouseup', () => {
        clearTimeout(selectionTimeout);
        selectionTimeout = setTimeout(() => {
            const selection = window.getSelection();
            const selectedText = selection?.toString().trim();

            if (selectedText && selectedText.length > 0) {
                // Check if selected text looks German
                if (window.PhoneticMapper.isLikelyGerman(selectedText) || selectedText.split(/\s+/).length <= 3) {
                    safeSendMessage({
                        type: 'TEXT_SELECTED',
                        data: {
                            text: selectedText,
                            phonetic: window.PhoneticMapper.annotateText(selectedText)
                                .filter(t => t.isWord)
                                .map(t => t.phonetic)
                                .join(' '),
                            url: window.location.href,
                            isPhrase: selectedText.split(/\s+/).length > 1
                        }
                    });
                }
            }
        }, 300);
    });

    // ========================================================================
    // MESSAGE HANDLER (from background / side panel)
    // ========================================================================

    chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
        if (!isExtensionValid || !checkExtensionContext()) {
            sendResponse({ error: 'Extension context invalid' });
            return;
        }

        switch (message.type) {
            case 'TOGGLE_OVERLAY': {
                const active = window.DeutschMeisterOverlay.toggleOverlay();
                sendResponse({ active });
                break;
            }

            case 'TOGGLE_READER_MODE': {
                if (window.DeutschMeisterReader) {
                    const active = window.DeutschMeisterReader.toggleReaderMode();
                    sendResponse({ active });
                } else {
                    sendResponse({ error: 'Reader Mode not loaded' });
                }
                break;
            }

            case 'ENABLE_OVERLAY': {
                window.DeutschMeisterOverlay.enableOverlay();
                sendResponse({ active: true });
                break;
            }

            case 'DISABLE_OVERLAY': {
                window.DeutschMeisterOverlay.disableOverlay();
                sendResponse({ active: false });
                break;
            }

            case 'GET_PAGE_TEXT': {
                const text = document.body?.innerText || '';
                sendResponse({ text: text.substring(0, message.maxLength || 5000) });
                break;
            }

            case 'GET_SELECTED_TEXT': {
                const sel = window.getSelection()?.toString().trim() || '';
                sendResponse({ text: sel });
                break;
            }

            case 'HIGHLIGHT_WORD': {
                window.DeutschMeisterOverlay.highlightSpeaking(message.word);
                sendResponse({ success: true });
                break;
            }

            case 'CLEAR_HIGHLIGHTS': {
                window.DeutschMeisterOverlay.clearHighlights();
                sendResponse({ success: true });
                break;
            }

            case 'ANNOTATE_ELEMENT': {
                // Annotate a specific selector
                const el = document.querySelector(message.selector);
                if (el) {
                    window.DeutschMeisterOverlay.enableOverlay();
                    sendResponse({ success: true });
                } else {
                    sendResponse({ error: 'Element not found' });
                }
                break;
            }

            case 'GET_PHONETIC': {
                const tokens = window.PhoneticMapper.annotateText(message.text);
                const phonetic = tokens
                    .filter(t => t.isWord)
                    .map(t => t.phonetic)
                    .join(' ');
                sendResponse({ phonetic });
                break;
            }

            case 'GET_STATUS': {
                sendResponse({
                    overlayActive: window.DeutschMeisterOverlay.isActive(),
                    phoneticMapperVersion: window.PhoneticMapper.VERSION,
                    url: window.location.href,
                    isGerman: window.PhoneticMapper.isLikelyGerman(
                        document.body?.innerText?.substring(0, 2000) || ''
                    )
                });
                break;
            }

            case 'SPEAK_WORD': {
                if (window.DeutschMeisterOverlay?.speakText) {
                    window.DeutschMeisterOverlay.speakText(message.text, {
                        mode: 'word',
                        word: message.text,
                        rate: message.rate || 0.85,
                        highlight: message.highlight === true
                    }).then(() => {
                        sendResponse({ success: true });
                    }).catch((error) => {
                        sendResponse({ success: false, error: error.message });
                    });
                    return true;
                }
                sendResponse({ success: false, error: 'Overlay TTS unavailable' });
                break;
            }

            case 'GET_PAGE_SNAPSHOT': {
                if (window.PageExtractor) {
                    window.PageExtractor.extractPageSnapshot().then(snapshot => {
                        sendResponse({ success: true, snapshot });
                    }).catch(err => {
                        sendResponse({ success: false, error: err.message });
                    });
                    return true;
                } else {
                    sendResponse({ success: false, error: 'PageExtractor not loaded' });
                }
                break;
            }

            default:
                sendResponse({ error: 'Unknown message type' });
        }

        return true; // Keep sendResponse channel open
    });

    // ========================================================================
    // CONTEXT MENU INTEGRATION
    // ========================================================================

    // Will be handled by background.js creating context menu items
    // Content script just provides the selected text when asked

    // ========================================================================
    // STARTUP
    // ========================================================================

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initialize);
    } else {
        initialize();
    }

    console.log(LOG_PREFIX, '✅ Content script ready');

})();
