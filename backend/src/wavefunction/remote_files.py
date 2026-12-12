"""Filesystem boundary for a remote turn and its automatic Git bookkeeping."""

from pathlib import Path

from .coding_snapshots import private


def permitted(root: Path, target: Path) -> bool:
    # Reject symlinks even when their destination is another allowed file.
    # A path must have the same meaning at the tool and in the checkout.
    try:
        relative = target.relative_to(root)
        return (
            ".." not in relative.parts
            and not private(str(relative).casefold())
            and target.resolve() == target
        )
    except (ValueError, OSError, RuntimeError):
        return False


async def remote_git(ws, folder: str, action: str, **params):
    from .hands import file_operation
    from .sandbox import Grant, Sandbox, scratch_for

    root = Path(folder)
    if action not in {"state", "diff", "checkpoint_capture"} or root.resolve() != root:
        raise ValueError("Unavailable checkout")
    grants = [g for g in ws.services.grants() if root.is_relative_to(g.path)]
    if not grants:
        raise ValueError("Folder access removed")
    checkpoint = action == "checkpoint_capture"
    # Linked worktree metadata must come from the verified registration.
    extra = ws.worktree_grants(root, [Grant(root, any(g.writable for g in grants))])[1:]
    access = [Grant(root), *(Grant(g.path, checkpoint and g.writable) for g in extra)]
    if checkpoint:
        if not any(g.writable for g in grants):
            raise ValueError("Code history requires a writable checkout.")
        metadata = root / ".git"
        if metadata.is_dir() and not metadata.is_symlink():
            access.append(Grant(metadata, True))
    runner = Sandbox(
        access,
        scratch=scratch_for(ws.services.settings.agent_dir) / "remote-git",
        network=False,
        restrict_reads=True,
        private_roots=[ws.services.settings.data_dir.resolve()],
    )
    return await file_operation(
        runner, {"op": "git", "root": folder, "remote": True, "action": action, **params}, timeout=120
    )
