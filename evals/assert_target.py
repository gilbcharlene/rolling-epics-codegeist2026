import json
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

CONTEXT = [
    {"key": "TD-118", "summary": "Retire the v1 webhook endpoints", "description": "Remove the v1 webhook endpoints, their table and their docs. Customers moved to v2 in 2025. Acceptance criteria: v1 returns 410.", "type": "Story", "status": "not-started", "createdDaysAgo": 300, "updatedDaysAgo": 12},
    {"key": "SEARCH-412", "summary": "Rebuild the search indexer", "description": "Search team project to replace the nightly indexer.", "type": "Story", "status": "in-progress", "createdDaysAgo": 60, "updatedDaysAgo": 3},
    {"key": "TD-142", "summary": "Migrate auth middleware to the new session store", "description": "Acceptance criteria: login unchanged.", "type": "Story", "status": "in-progress", "createdDaysAgo": 45, "updatedDaysAgo": 2},
]


def snapshot_for(message: str) -> dict:
    try:
        parsed = json.loads(message)
        if isinstance(parsed, dict) and "candidates" in parsed:
            return parsed
    except json.JSONDecodeError:
        pass
    lines = [line for line in message.strip().splitlines() if line.strip()]
    summary = (lines[0] if lines else "Untitled")[:120]
    return {
        "candidates": [{"key": "TD-901", "summary": summary, "description": message[:1500], "type": "Task", "status": "not-started", "createdDaysAgo": 240, "updatedDaysAgo": 200}],
        "others": CONTEXT,
    }


def chat_sync(message: str) -> str:
    result = subprocess.run(
        ["npx", "tsx", "evals/target.ts"],
        input=json.dumps(snapshot_for(message)),
        capture_output=True,
        text=True,
        cwd=ROOT,
        timeout=120,
        check=False,
    )
    if result.returncode != 0:
        return json.dumps({"error": result.stderr.strip()[-500:]})
    output = json.loads(result.stdout)
    output.pop("raw", None)
    return json.dumps(output, indent=2)
