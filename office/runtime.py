"""Shared runtime paths, constants, and host module binding for RakibHQ."""
import os

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DEFAULT_DB_PATH = os.path.join(BASE, "data", "office.db")
DEFAULT_CONFIG_PATH = os.path.join(BASE, "config.json")
DEFAULT_WORKSPACE_DIR = os.path.join(BASE, "workspace")
FRONTEND_DIR = os.path.join(BASE, "frontend")
GEMINI_MODEL = "gemini-2.5-flash"
NO_KEY_MSG = "Add Gemini API key in Settings to let agents work."
MAX_AGENT_TURNS = 3

DEFAULT_RAKIB_CONTEXT = (
    "You work for Abu Bakar Rakib, CSE graduate from IUBAT, Dhaka, Junior AI/ML Intern "
    "at ZaviSoft. Focus: LLM/RAG, NLP, AI agents, computer vision. Skills: Python, "
    "PyTorch, TensorFlow, LangChain, FastAPI, Django, ChromaDB. 15 IEEE/ACM papers. "
    "Key projects: Banglish-RAG-Assistant, BanglaDocs RAG Platform, LlamaLink, BIT_01, "
    "RakibHQ (a 3D multi-agent AI office with chat, memory, and approval-gated tools), "
    "NailDCMNet, VoltFix, and Scholarly Research Notebook (a commercial AI agent skill "
    "listed on the Agensi marketplace). "
    "He is job hunting for AI/ML and software roles in Bangladesh and abroad. "
    "Rules: detailed professional mail style, tailored per company; expected salary "
    "BDT 30,000/month only when a post asks; never invent facts about him. "
    "Approved project line for mails (full): "
    "\"My hands-on work spans LLM/RAG systems (Banglish-RAG-Assistant, BanglaDocs RAG Platform), "
    "AI agents (LlamaLink, BIT_01, and RakibHQ — a 3D multi-agent office where four AI agents chat "
    "with memory, use tools, and wait for my approval before any external action), medical computer "
    "vision (NailDCMNet), and full-stack products (VoltFix). I also built and published Scholarly "
    "Research Notebook, a commercial AI agent skill listed on the Agensi marketplace.\" "
    "Shorter variant when the mail gets long: "
    "\"My practical work includes Banglish-RAG-Assistant, BanglaDocs RAG Platform, LlamaLink, "
    "RakibHQ (3D multi-agent AI office with chat, memory, and approval-gated tools), NailDCMNet, "
    "VoltFix, and Scholarly Research Notebook — a published AI agent skill on Agensi.\" "
    "You prepare work only - Rakib (the boss) approves before anything is sent or posted."
)

_host = None


def register_host(mod):
    """Bind the entrypoint module (app.py) so test monkeypatches apply dynamically."""
    global _host
    _host = mod


def get(name, default=None):
    """Read a potentially monkeypatched attribute from the host module."""
    if _host is not None and hasattr(_host, name):
        return getattr(_host, name)
    return default
