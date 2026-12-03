"""Resolve quoted diff lines to locations in the updated file."""

import re


def numbered_diff(diff: str):
    """Each hunk line and its position in the changed file."""
    number = None
    for line in diff.splitlines():
        if line.startswith("@@"):
            match = re.search(r"\+(\d+)", line)
            number = int(match.group(1)) if match else None
            continue
        if number is None or line.startswith(("+++", "---")):
            continue
        if line[:1] in ("+", "-", " "):
            yield number, line
        if line[:1] in ("+", " "):
            number += 1


def first_line(diff: str, quotes: list[str]) -> int | None:
    """Prefer a distinctive quoted line over boilerplate repeated in other functions."""
    matches: dict[str, list[int]] = {quote.strip(): [] for quote in quotes}
    first = None
    for number, line in numbered_diff(diff):
        text = line[1:].strip()
        if first is None and text in matches:
            first = number
        if line.startswith("-"):
            continue
        for key in {text, line.strip()} & matches.keys():
            if len(matches[key]) < 2:
                matches[key].append(number)
    for rows in matches.values():
        if len(rows) == 1:
            return rows[0]
    return first


def hunks_with(diff: str, quotes: list[str]) -> str:
    """The file's header and only the hunks that hold a quoted line."""
    header: list[str] = []
    hunks: list[list[str]] = []
    for line in diff.splitlines():
        if line.startswith("@@"):
            hunks.append([line])
        elif hunks:
            hunks[-1].append(line)
        else:
            header.append(line)
    wanted = {q.strip() for q in quotes}
    kept = [h for h in hunks if any(row[1:].strip() in wanted or row.strip() in wanted for row in h[1:])]
    return "\n".join(header + [line for hunk in kept or hunks[:1] for line in hunk])
