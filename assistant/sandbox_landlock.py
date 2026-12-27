"""Apply Landlock then exec the skill script. Linux only."""
from __future__ import annotations

import ctypes
import os
import sys
from pathlib import Path

# Landlock syscall numbers on x86_64 / aarch64 Linux.
_CREATE = 444
_ADD = 445
_RESTRICT = 446
_PR_SET_NO_NEW_PRIVS = 38

_ACCESS_FS = (
    1 << 0 |  # EXECUTE
    1 << 1 |  # WRITE_FILE
    1 << 2 |  # READ_FILE
    1 << 3 |  # READ_DIR
    1 << 4 |  # REMOVE_DIR
    1 << 5 |  # REMOVE_FILE
    1 << 6 |  # MAKE_CHAR
    1 << 7 |  # MAKE_DIR
    1 << 8 |  # MAKE_REG
    1 << 9 |  # MAKE_SOCK
    1 << 10 |  # MAKE_FIFO
    1 << 11 |  # MAKE_BLOCK
    1 << 12 |  # MAKE_SYM
    1 << 13 |  # REFER
    1 << 14    # TRUNCATE
)
_READ = (1 << 0) | (1 << 2) | (1 << 3)


class RulesetAttr(ctypes.Structure):
    _fields_ = [("handled_access_fs", ctypes.c_uint64), ("handled_access_net", ctypes.c_uint64)]


class PathBeneath(ctypes.Structure):
    _fields_ = [("allowed_access", ctypes.c_uint64), ("parent_fd", ctypes.c_int32)]


def _libc():
    return ctypes.CDLL(None, use_errno=True)


def _add_path(libc, ruleset: int, path: Path, access: int) -> None:
    if not path.exists():
        return
    fd = os.open(path, os.O_PATH | os.O_CLOEXEC)
    try:
        attr = PathBeneath(access, fd)
        if libc.syscall(_ADD, ruleset, 1, ctypes.byref(attr), 0) != 0:
            raise OSError(ctypes.get_errno(), "landlock_add_rule")
    finally:
        os.close(fd)


def apply(work: Path, network: bool) -> None:
    libc = _libc()
    libc.prctl(_PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0)
    net = 0 if network else ((1 << 0) | (1 << 1))
    attr = RulesetAttr(_ACCESS_FS, net)
    size = ctypes.sizeof(attr) if net else ctypes.sizeof(ctypes.c_uint64)
    ruleset = libc.syscall(_CREATE, ctypes.byref(attr), size, 0)
    if ruleset < 0:
        raise OSError(ctypes.get_errno(), "landlock_create_ruleset")
    try:
        for path in (Path("/usr"), Path("/lib"), Path("/lib64"), Path("/bin"), Path("/etc"),
                     Path(sys.executable).resolve().parent, Path(sys.prefix), Path(sys.base_prefix)):
            _add_path(libc, ruleset, path, _READ)
        _add_path(libc, ruleset, work, _ACCESS_FS)
        if libc.syscall(_RESTRICT, ruleset, 0) != 0:
            raise OSError(ctypes.get_errno(), "landlock_restrict_self")
    finally:
        os.close(ruleset)
    if not network:
        os.environ["http_proxy"] = "http://127.0.0.1:9"
        os.environ["https_proxy"] = "http://127.0.0.1:9"
        os.environ["ALL_PROXY"] = "http://127.0.0.1:9"


def main() -> None:
    network = sys.argv[1] == "1"
    work = Path(sys.argv[2])
    cmd = sys.argv[3:]
    apply(work, network)
    os.chdir(work)
    os.execv(cmd[0], cmd)


if __name__ == "__main__":
    main()
