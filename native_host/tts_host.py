#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
DeutschMeister Native Edge TTS Host
Handles direct, robust speech synthesis without 403 Forbidden extension errors.
"""

import sys
import json
import struct
import asyncio
import base64
import os
import logging

# Set up logging for debugging
LOG_FILE = os.path.join(os.path.dirname(__file__), "tts_host.log")
logging.basicConfig(
    filename=LOG_FILE,
    level=logging.DEBUG,
    format='%(asctime)s - %(levelname)s - %(message)s'
)
logger = logging.getLogger(__name__)

# OpenAI to Edge TTS voice mapping
VOICE_MAPS = {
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
}

def read_message():
    """Read a message from stdin using Chrome's native messaging protocol"""
    try:
        raw_length = sys.stdin.buffer.read(4)
        if not raw_length:
            return None
        message_length = struct.unpack('I', raw_length)[0]
        message = sys.stdin.buffer.read(message_length).decode('utf-8')
        return json.loads(message)
    except Exception as e:
        logger.error(f"Error reading message: {e}")
        return None

def send_message(message):
    """Send a message to stdout using Chrome's native messaging protocol"""
    try:
        encoded = json.dumps(message).encode('utf-8')
        sys.stdout.buffer.write(struct.pack('I', len(encoded)))
        sys.stdout.buffer.write(encoded)
        sys.stdout.buffer.flush()
    except Exception as e:
        logger.error(f"Error sending message: {e}")

async def handle_synthesize(data):
    """Synthesize text via python edge-tts library"""
    text = data.get("text", "")
    voice = data.get("voice", "alloy")
    rate = data.get("rate", "+0%")
    lang = data.get("lang", "de")

    if not text.strip():
        return {"success": False, "error": "Text is empty"}

    # Resolve language code
    clean_lang = lang[:2].lower()
    active_map = VOICE_MAPS.get(clean_lang, VOICE_MAPS['de'])

    # Resolve voice name
    edge_voice = voice
    if voice in active_map:
        edge_voice = active_map[voice]
    elif "Neural" not in voice:
        edge_voice = 'vi-VN-HoaiMyNeural' if clean_lang == 'vi' else ('en-US-JennyNeural' if clean_lang == 'en' else 'de-DE-KatjaNeural')

    logger.info(f"Synthesizing: lang={clean_lang}, voice={edge_voice}, rate={rate}, text_len={len(text)}")

    try:
        # Import dynamically to fail gracefully if not installed
        import edge_tts
        
        # Speed mapping: format "+0%" or "-10%" is accepted directly by edge-tts as rate string
        # Let's ensure it has correct edge-tts rate format (e.g., "+10Hz" or "+10%" or "-15%")
        rate_str = rate
        if isinstance(rate_str, (int, float)):
            # convert raw rate to percent string
            rate_percent = int((rate_str - 1.0) * 100)
            rate_str = f"{'+' if rate_percent >= 0 else ''}{rate_percent}%"
        elif not rate_str.endswith('%') and not rate_str.endswith('Hz'):
            rate_str = "+0%"

        communicate = edge_tts.Communicate(text, edge_voice, rate=rate_str)
        
        audio_data = b""
        async for chunk in communicate.stream():
            if chunk["type"] == "audio":
                audio_data += chunk["data"]

        if not audio_data:
            logger.error("Synthesis produced empty audio data")
            return {"success": False, "error": "No audio data synthesized"}

        logger.info(f"Synthesized successfully: {len(audio_data)} bytes")

        base64_audio = base64.b64encode(audio_data).decode("utf-8")
        return {
            "success": True,
            "audioData": base64_audio,
            "mimeType": "audio/mp3"
        }

    except ImportError:
        logger.error("edge-tts library is not installed")
        return {"success": False, "error": "edge-tts library is not installed in Python env"}
    except Exception as e:
        logger.error(f"Edge-TTS synthesis failed: {e}")
        return {"success": False, "error": str(e)}

async def main():
    logger.info("DeutschMeister TTS Native Host started")
    
    # Read message from Chrome
    message = read_message()
    if not message:
        logger.error("No message received")
        send_message({"success": False, "error": "No message received"})
        return

    action = message.get("action", "")
    if action == "health":
        try:
            import edge_tts
            send_message({"success": True, "status": "ok", "edge_tts_installed": True})
        except ImportError:
            send_message({"success": True, "status": "degraded", "edge_tts_installed": False, "error": "edge-tts not installed"})
    elif action == "synthesize":
        response = await handle_synthesize(message)
        send_message(response)
    else:
        send_message({"success": False, "error": f"Unknown action: {action}"})

if __name__ == "__main__":
    asyncio.run(main())
