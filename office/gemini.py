"""Minimal stdlib client for Google Gemini API."""
import json
import urllib.request

from . import runtime


def call_gemini(api_key, system_prompt, user_text):
    """Call Gemini generateContent endpoint and return plain text output."""
    model = runtime.get("GEMINI_MODEL", runtime.GEMINI_MODEL)
    url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
    payload = {
        "systemInstruction": {"parts": [{"text": system_prompt}]},
        "contents": [{"parts": [{"text": user_text}]}],
    }
    req = urllib.request.Request(
        url,
        data=json.dumps(payload).encode(),
        headers={"Content-Type": "application/json", "x-goog-api-key": api_key},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=120) as resp:
        data = json.loads(resp.read().decode())
    return data["candidates"][0]["content"]["parts"][0]["text"]
