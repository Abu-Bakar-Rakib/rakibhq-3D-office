"""Parallel live job board fetcher, normalizer, deduplicator, and scorer."""
import json
import re
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor

from . import runtime

RAKIB_JOB_TERMS = (
    "ai", "ml", "machine learning", "deep learning", "llm", "rag", "nlp",
    "natural language", "computer vision", "python", "pytorch", "tensorflow",
    "langchain", "fastapi", "django", "data scientist", "data science",
    "software engineer", "backend", "agent", "generative ai", "genai",
)
QUERY_STOPWORDS = {
    "find", "job", "jobs", "me", "for", "a", "an", "the", "and", "or", "in",
    "to", "of", "with", "on", "please", "some", "get", "hunt", "search", "latest",
    "current", "openings", "role", "roles", "apply", "draft", "mail", "email",
}


def _fetch_json(url, timeout=6):
    req = urllib.request.Request(url, headers={"User-Agent": "RakibHQ/1.0"})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode())


def _normalize_jobs(raw_feeds):
    jobs = []
    for source, payload in raw_feeds:
        if not payload:
            continue
        if source.startswith("remotive"):
            for j in payload.get("jobs", []):
                jobs.append({
                    "title": j.get("title", ""),
                    "company": j.get("company_name", ""),
                    "location": j.get("candidate_required_location", "Remote"),
                    "tags": j.get("tags") or [],
                    "url": j.get("url", ""),
                    "published": (j.get("publication_date") or "")[:10],
                    "source": "Remotive",
                })
        elif source == "remoteok" and isinstance(payload, list):
            for j in payload[1:]:
                if not isinstance(j, dict) or not j.get("position"):
                    continue
                jobs.append({
                    "title": j.get("position", ""),
                    "company": j.get("company", ""),
                    "location": j.get("location") or "Remote",
                    "tags": j.get("tags") or [],
                    "url": j.get("url") or j.get("apply_url") or "",
                    "published": (j.get("date") or "")[:10],
                    "source": "RemoteOK",
                })
        elif source == "arbeitnow":
            for j in payload.get("data", []):
                loc = j.get("location", "")
                if j.get("remote") and "remote" not in loc.lower():
                    loc = f"Remote ({loc})" if loc else "Remote"
                jobs.append({
                    "title": j.get("title", ""),
                    "company": j.get("company_name", ""),
                    "location": loc or "Unspecified",
                    "tags": j.get("tags") or [],
                    "url": j.get("url", ""),
                    "published": "",
                    "source": "Arbeitnow",
                })
        elif source == "jobicy":
            for j in payload.get("jobs", []):
                jobs.append({
                    "title": j.get("jobTitle", ""),
                    "company": j.get("companyName", ""),
                    "location": j.get("jobGeo") or "Remote",
                    "tags": j.get("jobIndustry") or [],
                    "url": j.get("url", ""),
                    "published": (j.get("pubDate") or "")[:10],
                    "source": "Jobicy",
                })
        elif source == "himalayas":
            for j in payload.get("jobs", []):
                locs = j.get("locationRestrictions") or []
                loc = ", ".join(locs) if locs else "Worldwide / Remote"
                jobs.append({
                    "title": j.get("title", ""),
                    "company": j.get("companyName", ""),
                    "location": loc,
                    "tags": j.get("categories") or [],
                    "url": j.get("applicationLink") or j.get("guid") or "",
                    "published": "",
                    "source": "Himalayas",
                })
    return [j for j in jobs if j["title"] and j["url"]]


def _score_job(job, query):
    title = job["title"].lower()
    tags_text = " ".join(str(t).lower() for t in job["tags"])
    loc = job["location"].lower()
    hay = f"{title} {tags_text} {job['company'].lower()}"
    q_words = [w for w in re.findall(r"[a-z0-9+#]+", query.lower()) if w not in QUERY_STOPWORDS]

    score = 0
    for w in q_words:
        if re.search(r"\b" + re.escape(w) + r"\b", f"{hay} {loc}"):
            score += 4
    for term in RAKIB_JOB_TERMS:
        pat = r"\b" + re.escape(term) + r"\b"
        if re.search(pat, title):
            score += 5
        elif re.search(pat, tags_text):
            score += 1
    if any(k in loc for k in ("worldwide", "anywhere", "global", "apac", "asia", "bangladesh", "dhaka")):
        score += 3
    elif "remote" in loc and not any(r in loc for r in ("us only", "usa only", "uk only", "canada only")):
        score += 1
    if any(r in loc for r in ("us only", "usa only", "united states only")) and "us" not in q_words and "usa" not in q_words:
        score -= 3
    if any(k in title for k in ("junior", "entry", "intern", "associate", "graduate")):
        score += 2
    if any(k in title for k in ("director", "vp ", "vice president", "principal", "staff", "head of")):
        score -= 2
    return score


def fetch_live_jobs(query, limit=12, seen_text=""):
    """Fetch, deduplicate, and rank live job openings from public job APIs."""
    q_terms = [w for w in re.findall(r"[a-z0-9]+", query.lower()) if w not in QUERY_STOPWORDS]
    search_q = urllib.parse.quote_plus(" ".join(q_terms[:3]) or "ai python")
    urls = {
        "remotive_q": f"https://remotive.com/api/remote-jobs?search={search_q}&limit=30",
        "remotive_ai": "https://remotive.com/api/remote-jobs?search=python&limit=30",
        "remoteok": "https://remoteok.com/api",
        "arbeitnow": "https://www.arbeitnow.com/api/job-board-api",
        "jobicy": "https://jobicy.com/api/v2/remote-jobs?count=40",
        "himalayas": "https://himalayas.app/jobs/api?limit=40",
    }
    fetcher = runtime.get("_fetch_json", _fetch_json)

    def _pull(item):
        k, u = item
        try:
            return k, fetcher(u, timeout=6)
        except Exception:
            return k, None

    with ThreadPoolExecutor(max_workers=6) as ex:
        raw_feeds = list(ex.map(_pull, urls.items()))

    seen_urls = set()
    seen_pairs = set()
    seen_lower = seen_text.lower()
    ranked = []
    for job in _normalize_jobs(raw_feeds):
        u_key = job["url"].split("?", 1)[0].rstrip("/").lower()
        p_key = (job["company"].strip().lower(), job["title"].strip().lower())
        if u_key in seen_urls or p_key in seen_pairs:
            continue
        seen_urls.add(u_key)
        seen_pairs.add(p_key)
        if u_key in seen_lower:
            continue
        ranked.append((_score_job(job, query), job))

    ranked.sort(key=lambda x: x[0], reverse=True)
    best = [j for sc, j in ranked if sc > 0][:limit]
    return best or [j for _, j in ranked[:min(limit, 6)]]


def format_live_jobs(jobs):
    """Render live jobs as a structured prompt block for Job Hunter."""
    if not jobs:
        return ""
    lines = ["LIVE JOB FEED (real current listings with verified URLs):"]
    for i, j in enumerate(jobs, 1):
        tags = ", ".join(str(t) for t in j["tags"][:5]) if j["tags"] else "-"
        pub = f" | Posted: {j['published']}" if j["published"] else ""
        lines.append(
            f"{i}. {j['title']} — {j['company']} | Location: {j['location']} | "
            f"Tags: {tags} | Source: {j['source']}{pub} | URL: {j['url']}"
        )
    return "\n".join(lines)
