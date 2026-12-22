"""Speaks a text with the Edge voices. Input: JSON on standard input. Output: word timings as JSON."""
import asyncio
import json
import sys

import edge_tts


async def speak(p):
    words = []
    speech = edge_tts.Communicate(p["text"], p["voice"], rate=p["speed"], boundary="WordBoundary")
    with open(p["output"], "wb") as file:
        async for part in speech.stream():
            if part["type"] == "audio":
                file.write(part["data"])
            elif part["type"] == "WordBoundary":
                start = part["offset"] / 1e7
                words.append({"start": start, "end": start + part["duration"] / 1e7, "text": part["text"]})
    return words


sys.stdout.reconfigure(encoding="utf-8")
print(json.dumps(asyncio.run(speak(json.loads(sys.stdin.buffer.read())))))
