/**
 * DeutschMeister — Direct Edge TTS WebSocket Client
 * ====================================================
 * Connects directly to Microsoft Speech Platform WebSocket.
 * Generates high-quality German/English/Vietnamese neural voices.
 * Handles SSML packaging and binary MP3 chunk parsing.
 * Includes Sec-MS-GEC dynamic token generation for anti-abuse auth.
 */

(function (global) {
    'use strict';

    const LOG = '[DM-Edge-TTS-API]';
    const TRUSTED_CLIENT_TOKEN = "6A5AA1D4EAFF4E9FB37E23D68491D6F4";
    const WIN_EPOCH = 11644473600;
    const SEC_MS_GEC_VERSION = "1-130.0.2849.68";
    const WS_BASE_URL = "wss://speech.platform.bing.com/consumer/speech/synthesize/readaloud/edge/v1";

    // OpenAI voice mapping to Edge TTS Neural voices
    const VOICE_MAPS = {
        'de': {
            'alloy': 'de-DE-KatjaNeural',
            'echo': 'de-DE-ConradNeural',
            'fable': 'de-DE-AmalaNeural',
            'onyx': 'de-DE-KillianNeural',
            'nova': 'de-DE-KatjaNeural',
            'shimmer': 'de-DE-AmalaNeural',
            'ash': 'de-DE-KillianNeural',
            'ballad': 'de-DE-ConradNeural',
            'coral': 'de-DE-AmalaNeural',
            'sage': 'de-DE-KatjaNeural',
            'verse': 'de-DE-KillianNeural'
        },
        'en': {
            'alloy': 'en-US-JennyNeural',
            'echo': 'en-US-GuyNeural',
            'fable': 'en-GB-SoniaNeural',
            'onyx': 'en-US-EricNeural',
            'nova': 'en-US-AriaNeural',
            'shimmer': 'en-US-EmmaNeural',
            'ash': 'en-US-AndrewNeural',
            'ballad': 'en-GB-ThomasNeural',
            'coral': 'en-AU-NatashaNeural',
            'sage': 'en-US-MichelleNeural',
            'verse': 'en-US-BrianNeural'
        },
        'vi': {
            'alloy': 'vi-VN-HoaiMyNeural',
            'echo': 'vi-VN-NamMinhNeural',
            'fable': 'vi-VN-HoaiMyNeural',
            'onyx': 'vi-VN-NamMinhNeural',
            'nova': 'vi-VN-HoaiMyNeural',
            'shimmer': 'vi-VN-HoaiMyNeural',
            'ash': 'vi-VN-NamMinhNeural',
            'ballad': 'vi-VN-NamMinhNeural',
            'coral': 'vi-VN-HoaiMyNeural',
            'sage': 'vi-VN-HoaiMyNeural',
            'verse': 'vi-VN-NamMinhNeural'
        }
    };

    function escapeXml(unsafe) {
        return unsafe.replace(/[<>&'"]/g, function (c) {
            switch (c) {
                case '<': return '&lt;';
                case '>': return '&gt;';
                case '&': return '&amp;';
                case '\'': return '&apos;';
                case '"': return '&quot;';
            }
        });
    }

    function generateUUID() {
        return 'xxxxxxxxxxxx4xxxyxxxxxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
            const r = Math.random() * 16 | 0, v = c === 'x' ? r : (r & 0x3 | 0x8);
            return v.toString(16);
        }).replace(/-/g, "");
    }

    /**
     * Generate Sec-MS-GEC token (anti-abuse dynamic token)
     * Algorithm: SHA-256 hash of (ticks + TRUSTED_CLIENT_TOKEN)
     * where ticks = (unix_time + WIN_EPOCH) rounded down to 5min window * 10^7
     */
    async function generateSecMsGec() {
        const now = Math.floor(Date.now() / 1000);
        let ticks = now + WIN_EPOCH;
        ticks -= (ticks % 300); // Round down to 5-minute window
        const tickString = (ticks * 1e7).toFixed(0);
        const strToHash = `${tickString}${TRUSTED_CLIENT_TOKEN}`;

        // Use Web Crypto API (available in Service Workers and content scripts)
        const encoder = new TextEncoder();
        const data = encoder.encode(strToHash);
        const hashBuffer = await crypto.subtle.digest('SHA-256', data);
        const hashArray = Array.from(new Uint8Array(hashBuffer));
        return hashArray.map(b => b.toString(16).padStart(2, '0')).join('').toUpperCase();
    }

    /**
     * Build the full WebSocket URL with all required auth params
     */
    async function buildWsUrl() {
        const gecToken = await generateSecMsGec();
        const connectionId = generateUUID();
        return `${WS_BASE_URL}?TrustedClientToken=${TRUSTED_CLIENT_TOKEN}&Sec-MS-GEC=${gecToken}&Sec-MS-GEC-Version=${SEC_MS_GEC_VERSION}&ConnectionId=${connectionId}`;
    }

    class EdgeTTSAPI {
        /**
         * Synthesize text to speech
         * @param {string} text - Text to speak
         * @param {string} voice - Voice key (OpenAI voice like 'alloy' or direct Edge voice name)
         * @param {string} rate - Prosody rate (e.g. '+0%', '-15%')
         * @param {string} lang - Language code ('de', 'en', 'vi')
         * @returns {Promise<ArrayBuffer>} MP3 Audio Data
         */
        static async synthesize(text, voice = 'alloy', rate = '+0%', lang = 'de') {
            if (!text || !text.trim()) {
                throw new Error("Text is empty");
            }

            // Clean language code prefix
            const cleanLang = lang.substring(0, 2).toLowerCase();
            const activeMap = VOICE_MAPS[cleanLang] || VOICE_MAPS['de'];

            // Resolve voice
            let edgeVoice = voice;
            if (activeMap[voice]) {
                edgeVoice = activeMap[voice];
            } else if (voice.includes('Neural')) {
                // Direct Edge voice name
                edgeVoice = voice;
            } else {
                // Fallback to language default voice
                edgeVoice = cleanLang === 'vi' ? 'vi-VN-HoaiMyNeural' : (cleanLang === 'en' ? 'en-US-JennyNeural' : 'de-DE-KatjaNeural');
            }

            // Format lang code for SSML
            const ssmlLang = cleanLang === 'vi' ? 'vi-VN' : (cleanLang === 'en' ? 'en-US' : 'de-DE');

            // Build URL with dynamic Sec-MS-GEC token
            const wsUrl = await buildWsUrl();
            console.log(LOG, `Synthesizing via WebSocket: lang=${ssmlLang}, voice=${edgeVoice}, rate=${rate}`);

            return new Promise((resolve, reject) => {
                let socket;
                let timeoutTimer;
                const audioChunks = [];
                const requestId = generateUUID();

                // 15s connection & download timeout
                timeoutTimer = setTimeout(() => {
                    cleanup();
                    reject(new Error("Edge TTS timeout (15000ms)"));
                }, 15000);

                function cleanup() {
                    clearTimeout(timeoutTimer);
                    if (socket) {
                        try {
                            socket.close();
                        } catch (e) {}
                        socket = null;
                    }
                }

                try {
                    socket = new WebSocket(wsUrl);
                    socket.binaryType = 'arraybuffer';
                } catch (e) {
                    clearTimeout(timeoutTimer);
                    reject(new Error(`Edge TTS WebSocket connection failed: ${e.message}`));
                    return;
                }

                socket.onopen = () => {
                    // Send Speech Config Message
                    const configMsg = 
                        `Path: speech.config\r\n` +
                        `X-RequestId: ${requestId}\r\n` +
                        `X-Timestamp: ${new Date().toISOString()}\r\n` +
                        `Content-Type: application/json; charset=utf-8\r\n\r\n` +
                        JSON.stringify({
                            context: {
                                system: { name: "SpeechSDK", version: "1.30.0", build: "JavaScript" },
                                os: { platform: "Browser", name: "Chrome", version: "130.0.0.0" }
                            }
                        });
                    socket.send(configMsg);

                    // Send SSML Message
                    const ssmlMsg = 
                        `Path: ssml\r\n` +
                        `X-RequestId: ${requestId}\r\n` +
                        `X-Timestamp: ${new Date().toISOString()}\r\n` +
                        `Content-Type: application/ssml+xml\r\n\r\n` +
                        `<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='${ssmlLang}'>` +
                            `<voice name='${edgeVoice}'>` +
                                `<prosody rate='${rate}'>${escapeXml(text)}</prosody>` +
                            `</voice>` +
                        `</speak>`;
                    socket.send(ssmlMsg);
                };

                socket.onmessage = (event) => {
                    if (typeof event.data === "string") {
                        if (event.data.includes("Path: turn.end")) {
                            cleanup();
                            if (audioChunks.length === 0) {
                                reject(new Error("No audio chunks received from Edge TTS"));
                                return;
                            }
                            
                            // Merge all ArrayBuffer chunks into a single ArrayBuffer
                            const totalLength = audioChunks.reduce((sum, chunk) => sum + chunk.byteLength, 0);
                            const mergedBuffer = new Uint8Array(totalLength);
                            let offset = 0;
                            for (const chunk of audioChunks) {
                                mergedBuffer.set(new Uint8Array(chunk), offset);
                                offset += chunk.byteLength;
                            }
                            
                            resolve(mergedBuffer.buffer);
                        }
                    } else if (event.data instanceof ArrayBuffer) {
                        try {
                            const view = new DataView(event.data);
                            const headerLength = view.getUint16(0);
                            const audioData = event.data.slice(2 + headerLength);
                            if (audioData.byteLength > 0) {
                                audioChunks.push(audioData);
                            }
                        } catch (e) {
                            console.error(LOG, "Error slicing binary packet:", e);
                        }
                    }
                };

                socket.onerror = (err) => {
                    cleanup();
                    reject(new Error(`Edge TTS WebSocket error: ${err?.message || 'Connection refused (403?)'}`));
                };

                socket.onclose = (event) => {
                    cleanup();
                    if (audioChunks.length > 0) {
                        // Merge and resolve if closed but have chunks
                        const totalLength = audioChunks.reduce((sum, chunk) => sum + chunk.byteLength, 0);
                        const mergedBuffer = new Uint8Array(totalLength);
                        let offset = 0;
                        for (const chunk of audioChunks) {
                            mergedBuffer.set(new Uint8Array(chunk), offset);
                            offset += chunk.byteLength;
                        }
                        resolve(mergedBuffer.buffer);
                    } else {
                        reject(new Error(`Edge TTS WebSocket closed (code: ${event.code}, reason: ${event.reason || 'none'})`));
                    }
                };
            });
        }
    }

    // Export to global context
    if (typeof window !== 'undefined') window.EdgeTTSAPI = EdgeTTSAPI;
    if (typeof globalThis !== 'undefined') globalThis.EdgeTTSAPI = EdgeTTSAPI;
    if (typeof module !== 'undefined' && module.exports) module.exports = EdgeTTSAPI;

})(typeof window !== 'undefined' ? window : globalThis);
