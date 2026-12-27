"""Minimal stdlib client for Google Gemini API (blocking + real SSE streaming)."""
import json
import urllib.request

from . import runtime


def _build_request(api_key, system_prompt, user_text, stream=False):
    model = runtime.get("GEMINI_MODEL", runtime.GEMINI_MODEL)
    action = "streamGenerateContent?alt=sse" if stream else "generateContent"
    url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:{action}"
    payload = {
        "systemInstruction": {"parts": [{"text": system_prompt}]},
        "contents": [{"parts": [{"text": user_text}]}],
    }
    return urllib.request.Request(
        url,
        data=json.dumps(payload).encode(),
        headers={"Content-Type": "application/json", "x-goog-api-key": api_key},
        method="POST",
    )


def call_gemini(api_key, system_prompt, user_text):
    """Call Gemini generateContent endpoint and return plain text output."""
    req = _build_request(api_key, system_prompt, user_text, stream=False)
    with urllib.request.urlopen(req, timeout=120) as resp:
        data = json.loads(resp.read().decode())
    return data["candidates"][0]["content"]["parts"][0]["text"]


def stream_gemini(api_key, system_prompt, user_text, on_chunk=None):
    """Stream Gemini SSE deltas chunk-by-chunk; returns complete concatenated text."""
    req = _build_request(api_key, system_prompt, user_text, stream=True)
    parts = []
    with urllib.request.urlopen(req, timeout=120) as resp:
        for raw_line in resp:
            line = raw_line.decode("utf-8", errors="ignore").strip()
            if not line.startswith("data:"):
                continue
            body = line[5:].strip()
            if not body or body == "[DONE]":
                continue
            try:
                chunk = json.loads(body)
                cands = chunk.get("candidates") or []
                if not cands:
                    continue
                text_parts = (cands[0].get("content") or {}).get("parts") or []
                delta = "".join(p.get("text", "") for p in text_parts if isinstance(p, dict))
                if delta:
                    parts.append(delta)
                    if on_chunk:
                        on_chunk(delta)
            except json.JSONDecodeError:
                continue
    return "".join(parts)
