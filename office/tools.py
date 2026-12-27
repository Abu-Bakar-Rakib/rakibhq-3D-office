"""Real zero-dependency tools for Job Hunter, Coder, Writer, and attachments."""
import base64
import io
import json
import os
import re
import sqlite3
import subprocess
import sys
import tempfile
import urllib.error
import urllib.parse
import urllib.request
import zipfile
import zlib

from . import db as store

ALLOWED_UPLOAD_EXTS = {".txt", ".md", ".py", ".json", ".pdf", ".csv"}
MAX_UPLOAD_BYTES = 2 * 1024 * 1024
MAX_EXTRACTED_CHARS = 80000


def safe_workspace_path(rel_path):
    """Resolve rel_path strictly inside workspace/; raises ValueError on traversal."""
    root = os.path.abspath(store.workspace_dir())
    os.makedirs(root, exist_ok=True)
    cleaned = (rel_path or "").replace("\\", "/").lstrip("/")
    if not cleaned:
        raise ValueError("Empty file path")
    target = os.path.abspath(os.path.join(root, cleaned))
    if os.path.commonpath([root, target]) != root:
        raise ValueError("Path escapes workspace")
    return target


def write_workspace_file(rel_path, content):
    """Write text content to a real file inside workspace/."""
    target = safe_workspace_path(rel_path)
    os.makedirs(os.path.dirname(target), exist_ok=True)
    with open(target, "w", encoding="utf-8") as f:
        f.write(content)
    rel_norm = os.path.relpath(target, os.path.abspath(store.workspace_dir())).replace("\\", "/")
    store.log_activity(f"Saved workspace file: {rel_norm}")
    return {"path": rel_norm, "size": len(content.encode("utf-8"))}


def read_workspace_file(rel_path):
    """Read a text file inside workspace/."""
    target = safe_workspace_path(rel_path)
    if not os.path.isfile(target):
        return None
    with open(target, "r", encoding="utf-8", errors="replace") as f:
        return f.read(100000)


def list_workspace_tree():
    """Return a flat sorted list of files in workspace/."""
    root = os.path.abspath(store.workspace_dir())
    if not os.path.isdir(root):
        return []
    out = []
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = [d for d in sorted(dirnames) if not d.startswith(".")]
        for fn in sorted(filenames):
            full = os.path.join(dirpath, fn)
            rel = os.path.relpath(full, root).replace("\\", "/")
            st = os.stat(full)
            out.append({"path": rel, "size": st.st_size})
    return out


def build_workspace_zip_bytes():
    """Zip the entire workspace/ directory into bytes."""
    root = os.path.abspath(store.workspace_dir())
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        if os.path.isdir(root):
            for dirpath, dirnames, filenames in os.walk(root):
                dirnames[:] = [d for d in sorted(dirnames) if not d.startswith(".")]
                for fn in sorted(filenames):
                    full = os.path.join(dirpath, fn)
                    rel = os.path.relpath(full, root).replace("\\", "/")
                    zf.write(full, arcname=rel)
    return buf.getvalue()


def extract_file_blocks(text):
    """Extract <<<FILE path="...">...<<<ENDFILE>>> or fenced code blocks with filename=..."""
    saved = []
    for m in re.finditer(r'<<<FILE\s+path=["\']([^"\']+)["\']\s*>>>\s*\n?([\s\S]*?)<<<ENDFILE>>>', text):
        rel = m.group(1).strip()
        body = m.group(2)
        try:
            saved.append(write_workspace_file(rel, body))
        except ValueError:
            continue
    if not saved:
        for m in re.finditer(r'```[a-zA-Z0-9_+-]*\s+filename=["\']([^"\']+)["\']\s*\n([\s\S]*?)```', text):
            rel = m.group(1).strip()
            body = m.group(2)
            try:
                saved.append(write_workspace_file(rel, body))
            except ValueError:
                continue
    return saved


def run_python_snippet(code, timeout=5):
    """Run a small Python snippet in isolated mode (-I) with strict timeout."""
    if not isinstance(code, str) or not code.strip():
        raise ValueError("Code snippet is empty")
    timeout = max(1, min(int(timeout or 5), 10))
    tmp_dir = tempfile.mkdtemp(prefix="rakibhq-run-")
    script = os.path.join(tmp_dir, "snippet.py")
    try:
        with open(script, "w", encoding="utf-8") as f:
            f.write(code)
        proc = subprocess.run(
            [sys.executable, "-I", script],
            cwd=tmp_dir,
            capture_output=True,
            text=True,
            timeout=timeout,
        )
        return {
            "ok": proc.returncode == 0,
            "returncode": proc.returncode,
            "stdout": (proc.stdout or "")[:4000],
            "stderr": (proc.stderr or "")[:4000],
            "timed_out": False,
            "note": f"Executed locally with python -I (timeout {timeout}s; not a VM sandbox).",
        }
    except subprocess.TimeoutExpired as e:
        return {
            "ok": False,
            "returncode": -1,
            "stdout": (e.stdout.decode() if isinstance(e.stdout, bytes) else (e.stdout or ""))[:2000],
            "stderr": f"Timed out after {timeout}s",
            "timed_out": True,
            "note": f"Killed after {timeout}s timeout.",
        }
    finally:
        try:
            os.remove(script)
            os.rmdir(tmp_dir)
        except OSError:
            pass


def fetch_github_repo(url, max_files=6):
    """Fetch public GitHub repo metadata, tree, README, and key code snippets."""
    m = re.search(r"github\.com/([A-Za-z0-9_.-]+)/([A-Za-z0-9_.-]+)", url or "")
    if not m:
        return None
    owner, repo = m.group(1), m.group(2).removesuffix(".git")
    headers = {"User-Agent": "RakibHQ/1.0", "Accept": "application/vnd.github+json"}

    def _get(api_url):
        req = urllib.request.Request(api_url, headers=headers)
        with urllib.request.urlopen(req, timeout=8) as r:
            return json.loads(r.read().decode())

    try:
        info = _get(f"https://api.github.com/repos/{owner}/{repo}")
        contents = _get(f"https://api.github.com/repos/{owner}/{repo}/contents")
        tree = [
            f"{'📁' if item.get('type') == 'dir' else '📄'} {item.get('name')}"
            for item in (contents if isinstance(contents, list) else [])[:40]
        ]
        snippets = []
        picked = 0
        # Read README + a few key code files
        if isinstance(contents, list):
            priority = sorted(
                contents,
                key=lambda x: (
                    0 if str(x.get("name", "")).lower().startswith("readme") else
                    1 if str(x.get("name", "")).lower().endswith((".py", ".js", ".ts", ".json", ".toml", ".md")) else 2
                ),
            )
            for item in priority:
                if picked >= max_files or item.get("type") != "file":
                    continue
                if (item.get("size") or 0) > 60000:
                    continue
                dl = item.get("download_url")
                if not dl:
                    continue
                try:
                    req = urllib.request.Request(dl, headers={"User-Agent": "RakibHQ/1.0"})
                    with urllib.request.urlopen(req, timeout=6) as r:
                        txt = r.read().decode("utf-8", errors="replace")[:3500]
                    snippets.append(f"--- {item.get('name')} ---\n{txt}")
                    picked += 1
                except Exception:
                    continue
        return {
            "repo": f"{owner}/{repo}",
            "description": info.get("description") or "",
            "language": info.get("language") or "",
            "stars": info.get("stargazers_count", 0),
            "url": info.get("html_url") or url,
            "tree": tree,
            "snippets": snippets,
        }
    except Exception as e:
        return {"repo": f"{owner}/{repo}", "error": str(e), "url": url}


def format_github_context(gh):
    if not gh:
        return ""
    if gh.get("error"):
        return f"GITHUB REPO ({gh['repo']}): Could not fetch public API ({gh['error']})."
    lines = [
        f"GITHUB REPO SNAPSHOT: {gh['repo']} ({gh['url']})",
        f"Description: {gh['description']} | Language: {gh['language']} | Stars: {gh['stars']}",
        "Top-level files: " + ", ".join(gh.get("tree", [])),
    ]
    if gh.get("snippets"):
        lines.append("\n".join(gh["snippets"]))
    return "\n".join(lines)


# --- Gmail OAuth API Status & Real Send (ONLY called after Boss approves!) ---
def gmail_status():
    cfg = store.load_config()
    has_creds = bool(
        cfg.get("gmail_client_id")
        and cfg.get("gmail_client_secret")
        and cfg.get("gmail_refresh_token")
    )
    return {
        "connected": has_creds,
        "sender_email": cfg.get("gmail_sender_email", ""),
    }


def _send_via_gmail_api(to_addr, subject, body):
    cfg = store.load_config()
    cid = cfg.get("gmail_client_id", "")
    csec = cfg.get("gmail_client_secret", "")
    rtok = cfg.get("gmail_refresh_token", "")
    sender = cfg.get("gmail_sender_email", "")
    if not (cid and csec and rtok):
        return False, "Gmail API is not connected in Settings — email was NOT sent. Copy-ready draft preserved."

    try:
        token_data = urllib.parse.urlencode({
            "client_id": cid,
            "client_secret": csec,
            "refresh_token": rtok,
            "grant_type": "refresh_token",
        }).encode()
        req = urllib.request.Request(
            "https://oauth2.googleapis.com/token",
            data=token_data,
            headers={"Content-Type": "application/x-www-form-urlencoded"},
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=15) as r:
            access_token = json.loads(r.read().decode())["access_token"]

        headers_lines = []
        if sender:
            headers_lines.append(f"From: {sender}")
        headers_lines.append(f"To: {to_addr}")
        headers_lines.append(f"Subject: {subject}")
        headers_lines.append("Content-Type: text/plain; charset=utf-8")
        raw_msg = "\r\n".join(headers_lines) + "\r\n\r\n" + body
        encoded = base64.urlsafe_b64encode(raw_msg.encode("utf-8")).decode("ascii")

        send_req = urllib.request.Request(
            "https://gmail.googleapis.com/gmail/v1/users/me/messages/send",
            data=json.dumps({"raw": encoded}).encode(),
            headers={"Authorization": f"Bearer {access_token}", "Content-Type": "application/json"},
            method="POST",
        )
        with urllib.request.urlopen(send_req, timeout=15) as r:
            res = json.loads(r.read().decode())
        return True, f"Sent via Gmail API (message id: {res.get('id', 'ok')})."
    except Exception as e:
        return False, f"Gmail API send failed: {e}"


def execute_approved_action(approval):
    """Execute an approved external action. NEVER called without explicit Boss approval."""
    atype = approval["action_type"]
    payload = approval.get("payload") or {}

    if atype == "send_email":
        to_addr = (payload.get("to") or "").strip()
        subject = (payload.get("subject") or "").strip()
        body = (payload.get("body") or "").strip()
        if not to_addr:
            return False, "No recipient email address specified — copy-ready draft saved, NOT sent."
        ok, msg = _send_via_gmail_api(to_addr, subject, body)
        if ok:
            comp = payload.get("company") or to_addr
            role = payload.get("role") or subject
            store.add_applied_job(comp, role, url=payload.get("url", ""), status="applied", notes="Sent via Gmail API")
        return ok, msg

    if atype == "save_writer_doc":
        raw_name = (payload.get("filename") or approval["title"] or "draft").strip()
        stem = os.path.splitext(os.path.basename(raw_name))[0]
        slug = re.sub(r"[^a-z0-9-]+", "-", stem.lower()).strip("-") or "draft"
        res = write_workspace_file(f"content/{slug}.md", payload.get("content", approval.get("preview", "")))
        return True, f"Saved approved draft to workspace/{res['path']}."

    if atype == "post_social":
        return False, "No LinkedIn/social account connected — copy-ready post preserved, NOT posted."

    return True, "Approved."


def extract_pdf_text_stdlib(raw_bytes):
    """Best-effort stdlib text extractor for simple text-based PDFs (no external libs)."""
    chunks = []
    for m in re.finditer(rb"stream\r?\n([\s\S]*?)\r?\nendstream", raw_bytes):
        data = m.group(1)
        try:
            data = zlib.decompress(data)
        except Exception:
            pass
        for tm in re.finditer(rb"\(([^()\\]*(?:\\.[^()\\]*)*)\)\s*Tj", data):
            chunks.append(tm.group(1).decode("latin-1", errors="ignore"))
        for arr in re.finditer(rb"\[(.*?)\]\s*TJ", data, re.S):
            for s in re.finditer(rb"\(([^()\\]*(?:\\.[^()\\]*)*)\)", arr.group(1)):
                chunks.append(s.group(1).decode("latin-1", errors="ignore"))
    text = " ".join(chunks)
    text = re.sub(r"\\([nrt()\\])", " ", text)
    text = re.sub(r"\s+", " ", text).strip()
    return text


def process_upload(channel, filename, raw_bytes, mime=""):
    """Validate and extract text from an uploaded .txt/.md/.py/.json/.csv/.pdf file."""
    base = os.path.basename(filename or "file.txt")
    ext = os.path.splitext(base)[1].lower()
    if ext not in ALLOWED_UPLOAD_EXTS:
        raise ValueError(f"Unsupported file type '{ext}'. Allowed: {', '.join(sorted(ALLOWED_UPLOAD_EXTS))}")
    if len(raw_bytes) > MAX_UPLOAD_BYTES:
        raise ValueError("File exceeds 2 MB limit")
    if ext == ".pdf":
        text = extract_pdf_text_stdlib(raw_bytes)
        if not text:
            text = (
                "[PDF notice: Could not extract embedded text with stdlib parser — "
                "this PDF may be scanned/compressed. Paste the text or upload a .txt/.md version.]"
            )
    else:
        text = raw_bytes.decode("utf-8", errors="replace")
    return store.save_attachment(channel, base, mime, text[:MAX_EXTRACTED_CHARS], len(raw_bytes))


# --- Backup Export / Restore ---
def build_backup_zip_bytes():
    """Export SQLite database (consistent online backup) + workspace/ as one zip (no secrets)."""
    buf = io.BytesIO()
    tmp_db = os.path.join(tempfile.gettempdir(), f"rakibhq_bak_{os.getpid()}.db")
    try:
        src = store.db()
        dst = sqlite3.connect(tmp_db)
        src.backup(dst)
        dst.close()
        src.close()
        with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
            zf.write(tmp_db, arcname="data/office.db")
            root = os.path.abspath(store.workspace_dir())
            if os.path.isdir(root):
                for dirpath, dirnames, filenames in os.walk(root):
                    dirnames[:] = [d for d in sorted(dirnames) if not d.startswith(".")]
                    for fn in sorted(filenames):
                        full = os.path.join(dirpath, fn)
                        rel = os.path.relpath(full, root).replace("\\", "/")
                        zf.write(full, arcname=f"workspace/{rel}")
    finally:
        if os.path.exists(tmp_db):
            try:
                os.remove(tmp_db)
            except OSError:
                pass
    return buf.getvalue()


def restore_backup_zip(raw_bytes):
    """Safely restore data/office.db and workspace/ from a backup zip."""
    buf = io.BytesIO(raw_bytes)
    with zipfile.ZipFile(buf, "r") as zf:
        names = zf.namelist()
        if "data/office.db" not in names:
            raise ValueError("Backup zip missing data/office.db")
        db_bytes = zf.read("data/office.db")
        if not db_bytes.startswith(b"SQLite format 3\x00"):
            raise ValueError("Invalid SQLite database inside backup")

        target_db = store.db_path()
        os.makedirs(os.path.dirname(target_db), exist_ok=True)
        with open(target_db, "wb") as f:
            f.write(db_bytes)

        ws_root = os.path.abspath(store.workspace_dir())
        os.makedirs(ws_root, exist_ok=True)
        restored_files = 0
        for name in names:
            if not name.startswith("workspace/") or name.endswith("/"):
                continue
            rel = name[len("workspace/"):]
            dest = safe_workspace_path(rel)
            os.makedirs(os.path.dirname(dest), exist_ok=True)
            with open(dest, "wb") as f:
                f.write(zf.read(name))
            restored_files += 1
    store.init_db()
    store.log_activity(f"Restored backup ({restored_files} workspace file(s))")
    return {"restored_files": restored_files}
