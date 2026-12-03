"""Select bounded excerpts from source versions the agent opened in the current run."""

from __future__ import annotations

import re
from keyword import kwlist
from pathlib import PurePosixPath

MAX_FILES = 2
MAX_EXCERPT = 1400
READ_RECEIPTS = 16
_SOURCE = {
    ".py",
    ".pyi",
    ".js",
    ".jsx",
    ".ts",
    ".tsx",
    ".rs",
    ".go",
    ".java",
    ".kt",
    ".swift",
    ".c",
    ".cc",
    ".cpp",
    ".h",
    ".hpp",
    ".rb",
    ".cs",
    ".scala",
    ".php",
}
_PRIVATE = {
    "secret",
    "secrets",
    "credentials",
    "password",
    "passwords",
    "private_key",
    "node_modules",
    "vendor",
}
_STOP = set(kwlist) | set(
    "assert async await break case class const continue default else elif except export false finally float from function import include int internal None null private public raise return self static str string bool list self len super then this throw true type value void where while with yield".lower().split()
)


def source_path(path: str) -> bool:
    parts = PurePosixPath(path)
    return (
        not parts.is_absolute()
        and parts.suffix.lower() in _SOURCE
        and all(not p.startswith(".") and p.lower().split(".")[0] not in _PRIVATE for p in parts.parts)
    )


def terms(text: str) -> set[str]:
    """Retain whole identifiers and their components so prose can match code."""
    tokens = re.findall(r"[A-Za-z][A-Za-z_0-9]*", text)
    words = {
        word.lower()
        for token in tokens
        for word in (token, *re.findall(r"[A-Z]?[a-z]+|[A-Z]+(?=[A-Z]|$)", token))
    }
    return {word for word in words if len(word) >= 3 and word not in _STOP}


def select_companions(request: str, diffs: dict[str, str], files: dict) -> dict:
    """Rank matching code by changed symbols and public request, then return bounded whole lines."""
    changed = terms(
        "\n".join(
            line[1:]
            for diff in diffs.values()
            for line in diff.splitlines()
            if line.startswith(("+", "-")) and not line.startswith(("+++", "---"))
        )
    )
    if not changed:
        return {}
    asked = terms(request[:8000])
    ranked = []
    for path, page in files.items():
        if path in diffs or not source_path(path) or not page.get("version"):
            continue
        lines = (page.get("text") or "")[:40_000].splitlines(keepends=True)
        if len(page.get("text") or "") > 40_000 and lines and not lines[-1].endswith(("\n", "\r")):
            lines.pop()
        lines = [line.rstrip("\r\n") for line in lines]
        best, center = 0, 0
        for i, line in enumerate(lines):
            words = terms(line[:MAX_EXCERPT])
            shared = words & changed
            if not shared or len(line) > MAX_EXCERPT:
                continue
            score = sum(3 if "_" in word else 1 for word in shared) + 2 * len(words & asked)
            if score > best:
                best, center = score, i
        if not best:
            continue
        # Keep the selected line and immediate surroundings. Never emit a partial source line.
        lo, hi, size = center, center + 1, len(lines[center])
        for distance in range(1, 9):
            for index in (center - distance, center + distance):
                if not 0 <= index < len(lines) or index not in (lo - 1, hi):
                    continue
                cost = len(lines[index]) + 1
                if size + cost <= MAX_EXCERPT:
                    lo, hi, size = min(lo, index), max(hi, index + 1), size + cost
        rank = best + 3 * len(terms(PurePosixPath(path).stem) & asked)
        ranked.append(
            (
                -rank,
                path,
                {
                    "line": page.get("line", 1) + lo,
                    "text": "\n".join(lines[lo:hi]),
                    "version": page["version"],
                },
            )
        )
    return {path: excerpt for _, path, excerpt in sorted(ranked)[:MAX_FILES]}


def candidate_reads(request: str, diffs: dict[str, str], reads: list[dict], folder: str) -> dict[str, str]:
    """At most four source paths, scoped to the captured checkout and successful reads of this run."""
    terms_used = terms(request[:8000]) | terms(" ".join(diffs))
    for diff in diffs.values():
        terms_used.update(terms(diff))
    versions = {}
    for receipt in reads:  # newest first
        path = PurePosixPath(receipt["path"])
        if not path.is_relative_to(folder):
            continue
        relative = path.relative_to(folder).as_posix()
        if relative not in diffs and source_path(relative):
            versions.setdefault(relative, receipt["version"])
    ranked = sorted(versions, key=lambda path: -len(terms(PurePosixPath(path).stem) & terms_used))
    return {path: versions[path] for path in ranked[:4]}
