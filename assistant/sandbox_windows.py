"""Windows sandbox: AppContainer, restricted token, and a Job Object."""
from __future__ import annotations

import ctypes
import os
import shutil
import subprocess
import sys
from ctypes import wintypes
from pathlib import Path

_PROFILE = "SemanticSand.SkillSandbox"
_MEMORY = 512 * 1024 * 1024
_PROCESS_LIMIT = 32
_CREATE_SUSPENDED = 0x00000004
_CREATE_NO_WINDOW = 0x08000000
_CREATE_UNICODE_ENVIRONMENT = 0x00000400
_EXTENDED_STARTUPINFO_PRESENT = 0x00080000
_STARTF_USESTDHANDLES = 0x00000100
_HANDLE_FLAG_INHERIT = 0x00000001
_JOB_EXTENDED = 9
_JOB_CPU = 15
_LIMIT_ACTIVE_PROCESS = 0x00000008
_LIMIT_KILL_ON_JOB_CLOSE = 0x00002000
_LIMIT_DIE_ON_UNHANDLED = 0x00000400
_LIMIT_JOB_MEMORY = 0x00000200
_LIMIT_PROCESS_MEMORY = 0x00000100
_CPU_ENABLE = 0x1
_CPU_HARD_CAP = 0x4
_ATTR_HANDLE_LIST = 0x00020002
_ATTR_SECURITY_CAPABILITIES = 0x00020009
_DISABLE_MAX_PRIVILEGE = 0x1
_GENERIC_ALL = 0x10000000
_GENERIC_READ = 0x80000000
_GENERIC_EXECUTE = 0x20000000
_INFINITE = 0xFFFFFFFF

kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
advapi32 = ctypes.WinDLL("advapi32", use_last_error=True)
userenv = ctypes.WinDLL("userenv", use_last_error=True)
kernel32.CreateFileW.restype = wintypes.HANDLE
kernel32.CreateJobObjectW.restype = wintypes.HANDLE
kernel32.GetCurrentProcess.restype = wintypes.HANDLE
kernel32.LocalFree.restype = ctypes.c_void_p
advapi32.OpenProcessToken.argtypes = [wintypes.HANDLE, wintypes.DWORD, ctypes.POINTER(wintypes.HANDLE)]
advapi32.OpenProcessToken.restype = wintypes.BOOL
advapi32.CreateRestrictedToken.argtypes = [
    wintypes.HANDLE, wintypes.DWORD, wintypes.DWORD, ctypes.c_void_p,
    wintypes.DWORD, ctypes.c_void_p, wintypes.DWORD, ctypes.c_void_p,
    ctypes.POINTER(wintypes.HANDLE),
]
advapi32.CreateRestrictedToken.restype = wintypes.BOOL
advapi32.GetTokenInformation.argtypes = [
    wintypes.HANDLE, wintypes.DWORD, ctypes.c_void_p, wintypes.DWORD, ctypes.POINTER(wintypes.DWORD),
]
advapi32.GetTokenInformation.restype = wintypes.BOOL
kernel32.CreateProcessW.argtypes = [
    wintypes.LPCWSTR, wintypes.LPWSTR, ctypes.c_void_p, ctypes.c_void_p, wintypes.BOOL,
    wintypes.DWORD, ctypes.c_void_p, wintypes.LPCWSTR, ctypes.c_void_p, ctypes.c_void_p,
]
kernel32.CreateProcessW.restype = wintypes.BOOL
advapi32.CreateProcessAsUserW.argtypes = [
    wintypes.HANDLE, wintypes.LPCWSTR, wintypes.LPWSTR, ctypes.c_void_p, ctypes.c_void_p, wintypes.BOOL,
    wintypes.DWORD, ctypes.c_void_p, wintypes.LPCWSTR, ctypes.c_void_p, ctypes.c_void_p,
]
advapi32.CreateProcessAsUserW.restype = wintypes.BOOL
userenv.CreateAppContainerProfile.argtypes = [
    wintypes.LPCWSTR, wintypes.LPCWSTR, wintypes.LPCWSTR, ctypes.c_void_p, wintypes.DWORD, ctypes.c_void_p,
]
userenv.CreateAppContainerProfile.restype = ctypes.c_long
userenv.DeriveAppContainerSidFromAppContainerName.argtypes = [wintypes.LPCWSTR, ctypes.c_void_p]
userenv.DeriveAppContainerSidFromAppContainerName.restype = ctypes.c_long


class _BasicLimit(ctypes.Structure):
    _fields_ = [
        ("PerProcessUserTimeLimit", ctypes.c_int64),
        ("PerJobUserTimeLimit", ctypes.c_int64),
        ("LimitFlags", wintypes.DWORD),
        ("MinimumWorkingSetSize", ctypes.c_size_t),
        ("MaximumWorkingSetSize", ctypes.c_size_t),
        ("ActiveProcessLimit", wintypes.DWORD),
        ("Affinity", ctypes.c_size_t),
        ("PriorityClass", wintypes.DWORD),
        ("SchedulingClass", wintypes.DWORD),
    ]


class _IoCounters(ctypes.Structure):
    _fields_ = [(name, ctypes.c_uint64) for name in (
        "ReadOperationCount", "WriteOperationCount", "OtherOperationCount",
        "ReadTransferCount", "WriteTransferCount", "OtherTransferCount",
    )]


class _ExtendedLimit(ctypes.Structure):
    _fields_ = [
        ("BasicLimitInformation", _BasicLimit),
        ("IoInfo", _IoCounters),
        ("ProcessMemoryLimit", ctypes.c_size_t),
        ("JobMemoryLimit", ctypes.c_size_t),
        ("PeakProcessMemoryUsed", ctypes.c_size_t),
        ("PeakJobMemoryUsed", ctypes.c_size_t),
    ]


class _CpuRate(ctypes.Structure):
    _fields_ = [("ControlFlags", wintypes.DWORD), ("CpuRate", wintypes.DWORD)]


class _SecurityCapabilities(ctypes.Structure):
    _fields_ = [
        ("AppContainerSid", ctypes.c_void_p),
        ("Capabilities", ctypes.c_void_p),
        ("CapabilityCount", wintypes.DWORD),
        ("Reserved", wintypes.DWORD),
    ]


class _SidAndAttributes(ctypes.Structure):
    _fields_ = [("Sid", ctypes.c_void_p), ("Attributes", wintypes.DWORD)]


class _StartupInfo(ctypes.Structure):
    _fields_ = [
        ("cb", wintypes.DWORD),
        ("lpReserved", wintypes.LPWSTR),
        ("lpDesktop", wintypes.LPWSTR),
        ("lpTitle", wintypes.LPWSTR),
        ("dwX", wintypes.DWORD),
        ("dwY", wintypes.DWORD),
        ("dwXSize", wintypes.DWORD),
        ("dwYSize", wintypes.DWORD),
        ("dwXCountChars", wintypes.DWORD),
        ("dwYCountChars", wintypes.DWORD),
        ("dwFillAttribute", wintypes.DWORD),
        ("dwFlags", wintypes.DWORD),
        ("wShowWindow", wintypes.WORD),
        ("cbReserved2", wintypes.WORD),
        ("lpReserved2", ctypes.c_void_p),
        ("hStdInput", wintypes.HANDLE),
        ("hStdOutput", wintypes.HANDLE),
        ("hStdError", wintypes.HANDLE),
    ]


class _StartupInfoEx(ctypes.Structure):
    _fields_ = [("StartupInfo", _StartupInfo), ("lpAttributeList", ctypes.c_void_p)]


class _ProcessInfo(ctypes.Structure):
    _fields_ = [
        ("hProcess", wintypes.HANDLE),
        ("hThread", wintypes.HANDLE),
        ("dwProcessId", wintypes.DWORD),
        ("dwThreadId", wintypes.DWORD),
    ]


def _check(ok, label: str):
    if not ok:
        raise OSError(ctypes.get_last_error(), label)


def _sid_string(sid) -> str:
    text = wintypes.LPWSTR()
    _check(advapi32.ConvertSidToStringSidW(sid, ctypes.byref(text)), "ConvertSidToStringSidW")
    try:
        return text.value
    finally:
        kernel32.LocalFree(text)


def _sid_from_string(value: str):
    sid = ctypes.c_void_p()
    _check(advapi32.ConvertStringSidToSidW(value, ctypes.byref(sid)), "ConvertStringSidToSidW")
    return sid


def _app_sid():
    sid = ctypes.c_void_p()
    hr = userenv.CreateAppContainerProfile(
        _PROFILE, "Semantic Sand", "Skill scripts", None, 0, ctypes.byref(sid))
    if hr == 0 and sid.value:
        return sid
    if (hr & 0xFFFFFFFF) != 0x800700B7:
        raise OSError(hr, "CreateAppContainerProfile")
    derived = userenv.DeriveAppContainerSidFromAppContainerName(_PROFILE, ctypes.byref(sid))
    if derived != 0 or not sid.value:
        raise OSError(derived, "DeriveAppContainerSidFromAppContainerName")
    return sid


def available() -> bool:
    if os.name != "nt":
        return False
    try:
        sid = _app_sid()
        kernel32.LocalFree(sid)
        return True
    except OSError:
        return False


_GRANTED: set[str] = set()


def _grant(path: Path, sid: str, rights: str, *, timeout: float = 8) -> None:
    key = f"{path}:{rights}:{sid}"
    if key in _GRANTED:
        return
    probe = path / "python.exe" if path.is_dir() and (path / "python.exe").is_file() else path
    shown = subprocess.run(
        ["icacls", str(probe)], capture_output=True, text=True, timeout=8, check=False,
    )
    if sid in (shown.stdout or ""):
        _GRANTED.add(key)
        return
    proc = subprocess.run(
        ["icacls", str(path), "/grant", f"*{sid}:{rights}", "/Q", "/C"],
        capture_output=True, text=True, timeout=timeout, check=False,
    )
    if proc.returncode != 0:
        raise OSError(proc.returncode, (proc.stderr or proc.stdout or "icacls")[:240])
    _GRANTED.add(key)


def _read_paths(interpreter: str, command: list[str]) -> list[Path]:
    roots = {Path(sys.base_prefix).resolve(), Path(sys.prefix).resolve()}
    if interpreter in {"python", "python3"}:
        roots.add(Path(sys.executable).resolve().parent)
    else:
        roots.add(Path(command[0]).resolve().parent)
    return [path for path in roots if path.exists()]


def _command(interpreter: str, script: Path, args: list[str]) -> list[str]:
    if interpreter in {"python", "python3"}:
        return [sys.executable, str(script), *args]
    if interpreter == "node":
        node = shutil.which("node")
        if not node:
            raise RuntimeError("本机没有 node")
        return [node, str(script), *args]
    shell = shutil.which("bash") or shutil.which("sh")
    if not shell or Path(shell).resolve().parent == Path(os.environ.get("SYSTEMROOT", r"C:\Windows")) / "System32":
        git = Path(os.environ.get("ProgramFiles", r"C:\Program Files")) / "Git" / "bin" / "bash.exe"
        shell = str(git) if git.is_file() else None
    if not shell:
        raise RuntimeError("本机没有可用的 shell")
    return [shell, str(script), *args]


def _env_block(work: Path) -> ctypes.Array:
    values = {
        "SYSTEMROOT": os.environ.get("SYSTEMROOT", r"C:\Windows"),
        "WINDIR": os.environ.get("WINDIR", r"C:\Windows"),
        "PATH": os.environ.get("SYSTEMROOT", r"C:\Windows") + r"\System32",
        "LOCALAPPDATA": os.environ.get("LOCALAPPDATA", str(work)),
        "TEMP": str(work),
        "TMP": str(work),
        "PYTHONUTF8": "1",
        "PYTHONIOENCODING": "utf-8",
        "PYTHONDONTWRITEBYTECODE": "1",
    }
    raw = ("".join(f"{key}={value}\0" for key, value in sorted(values.items())) + "\0").encode("utf-16-le")
    buf = (ctypes.c_char * len(raw)).from_buffer_copy(raw)
    return buf


def _file_handle(path: Path, write: bool):
    access = 0x40000000 if write else 0x80000000
    handle = kernel32.CreateFileW(
        str(path), access, 0x00000001 | 0x00000002, None, 2 if write else 3, 0x00000080, None)
    if handle in (0, -1, 0xFFFFFFFFFFFFFFFF):
        raise OSError(ctypes.get_last_error(), path.name)
    return handle


def _job() -> int:
    job = kernel32.CreateJobObjectW(None, None)
    _check(job, "CreateJobObjectW")
    limits = _ExtendedLimit()
    limits.BasicLimitInformation.LimitFlags = (
        _LIMIT_ACTIVE_PROCESS | _LIMIT_KILL_ON_JOB_CLOSE | _LIMIT_DIE_ON_UNHANDLED
        | _LIMIT_JOB_MEMORY | _LIMIT_PROCESS_MEMORY
    )
    limits.BasicLimitInformation.ActiveProcessLimit = _PROCESS_LIMIT
    limits.ProcessMemoryLimit = _MEMORY
    limits.JobMemoryLimit = _MEMORY
    _check(kernel32.SetInformationJobObject(
        job, _JOB_EXTENDED, ctypes.byref(limits), ctypes.sizeof(limits)), "SetInformationJobObject")
    cpu = _CpuRate(_CPU_ENABLE | _CPU_HARD_CAP, max(2500, 10000 // max(1, os.cpu_count() or 1)))
    kernel32.SetInformationJobObject(job, _JOB_CPU, ctypes.byref(cpu), ctypes.sizeof(cpu))
    return job


def _restricted_token():
    current = wintypes.HANDLE()
    _check(advapi32.OpenProcessToken(kernel32.GetCurrentProcess(), 0x0008 | 0x0002, ctypes.byref(current)),
           "OpenProcessToken")
    token = wintypes.HANDLE()
    ok = advapi32.CreateRestrictedToken(current, _DISABLE_MAX_PRIVILEGE, 0, None, 0, None, 0, None, ctypes.byref(token))
    kernel32.CloseHandle(current)
    _check(ok, "CreateRestrictedToken")
    return token


def _is_appcontainer(process) -> bool:
    token = wintypes.HANDLE()
    if not advapi32.OpenProcessToken(process, 0x0008, ctypes.byref(token)):
        return False
    try:
        value = wintypes.DWORD()
        needed = wintypes.DWORD()
        if not advapi32.GetTokenInformation(token, 29, ctypes.byref(value), ctypes.sizeof(value), ctypes.byref(needed)):
            return False
        return bool(value.value)
    finally:
        kernel32.CloseHandle(token)


def _spawn(command, cmdline, env, work, startup, info, token):
    flags = _CREATE_SUSPENDED | _CREATE_NO_WINDOW | _CREATE_UNICODE_ENVIRONMENT | _EXTENDED_STARTUPINFO_PRESENT
    if token and advapi32.CreateProcessAsUserW(
        token, command[0], cmdline, None, None, True, flags,
        ctypes.cast(env, ctypes.c_void_p), str(work), ctypes.byref(startup), ctypes.byref(info),
    ) and _is_appcontainer(info.hProcess):
        return
    if info.hProcess:
        kernel32.TerminateProcess(info.hProcess, 1)
        kernel32.CloseHandle(info.hThread)
        kernel32.CloseHandle(info.hProcess)
        info.hProcess = None
        info.hThread = None
    _check(kernel32.CreateProcessW(
        command[0], cmdline, None, None, True, flags,
        ctypes.cast(env, ctypes.c_void_p), str(work), ctypes.byref(startup), ctypes.byref(info),
    ), "CreateProcessW")
    if not _is_appcontainer(info.hProcess):
        kernel32.TerminateProcess(info.hProcess, 1)
        raise OSError("未能把脚本放进 AppContainer")


def run(work: Path, script: str, interpreter: str, args: list[str], timeout: float, network: bool) -> dict:
    script_path = (work / script).resolve()
    command = _command(interpreter, script_path, args)
    sid = _app_sid()
    job = None
    process = None
    thread = None
    attr = None
    handles = []
    stdout_path = work / ".sandbox-stdout"
    stderr_path = work / ".sandbox-stderr"
    try:
        sid_text = _sid_string(sid)
        _grant(work, sid_text, "(OI)(CI)M")
        for path in _read_paths(interpreter, command):
            _grant(path, sid_text, "(OI)(CI)RX", timeout=120)
        caps = None
        cap_sid = None
        if network:
            cap_sid = _sid_from_string("S-1-15-3-1")
            caps = _SidAndAttributes(cap_sid, 0)
        security = _SecurityCapabilities(
            sid, ctypes.addressof(caps) if caps else None, 1 if caps else 0, 0)
        stdin = _file_handle(Path(os.environ.get("SYSTEMROOT", r"C:\Windows")) / "System32" / "nul", False)
        stdout = _file_handle(stdout_path, True)
        stderr = _file_handle(stderr_path, True)
        handles.extend([stdin, stdout, stderr])
        for handle in handles:
            kernel32.SetHandleInformation(handle, _HANDLE_FLAG_INHERIT, _HANDLE_FLAG_INHERIT)
        size = ctypes.c_size_t(0)
        kernel32.InitializeProcThreadAttributeList(None, 2, 0, ctypes.byref(size))
        attr = ctypes.create_string_buffer(size.value)
        _check(kernel32.InitializeProcThreadAttributeList(attr, 2, 0, ctypes.byref(size)),
               "InitializeProcThreadAttributeList")
        handle_list = (wintypes.HANDLE * len(handles))(*handles)
        _check(kernel32.UpdateProcThreadAttribute(
            attr, 0, _ATTR_SECURITY_CAPABILITIES, ctypes.byref(security), ctypes.sizeof(security), None, None),
               "UpdateProcThreadAttribute")
        _check(kernel32.UpdateProcThreadAttribute(
            attr, 0, _ATTR_HANDLE_LIST, handle_list, ctypes.sizeof(handle_list), None, None),
               "UpdateProcThreadAttribute")
        startup = _StartupInfoEx()
        startup.StartupInfo.cb = ctypes.sizeof(startup)
        startup.StartupInfo.dwFlags = _STARTF_USESTDHANDLES
        startup.StartupInfo.hStdInput = stdin
        startup.StartupInfo.hStdOutput = stdout
        startup.StartupInfo.hStdError = stderr
        startup.lpAttributeList = ctypes.cast(attr, ctypes.c_void_p)
        info = _ProcessInfo()
        cmdline = ctypes.create_unicode_buffer(subprocess.list2cmdline(command))
        env = _env_block(work)
        job = _job()
        token = _restricted_token()
        try:
            _spawn(command, cmdline, env, work, startup, info, token)
        finally:
            kernel32.CloseHandle(token)
        process, thread = info.hProcess, info.hThread
        _check(kernel32.AssignProcessToJobObject(job, process), "AssignProcessToJobObject")
        kernel32.ResumeThread(thread)
        waited = kernel32.WaitForSingleObject(process, int(timeout * 1000))
        if waited != 0:
            kernel32.TerminateJobObject(job, 1)
            raise RuntimeError(f"沙箱执行超时（>{timeout:.0f}s）")
        code = wintypes.DWORD()
        kernel32.GetExitCodeProcess(process, ctypes.byref(code))
        return {
            "returncode": int(code.value),
            "stdout": stdout_path.read_text(encoding="utf-8", errors="replace") if stdout_path.is_file() else "",
            "stderr": stderr_path.read_text(encoding="utf-8", errors="replace") if stderr_path.is_file() else "",
        }
    finally:
        if thread:
            kernel32.CloseHandle(thread)
        if process:
            kernel32.CloseHandle(process)
        if job:
            kernel32.CloseHandle(job)
        if attr:
            kernel32.DeleteProcThreadAttributeList(attr)
        for handle in handles:
            kernel32.CloseHandle(handle)
        if sid:
            kernel32.LocalFree(sid)
