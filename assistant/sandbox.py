"""Docker-backed sandbox for Skill Agent scripts. No host subprocess fallback."""
from __future__ import annotations

import json
import os
import shutil
import subprocess
import tempfile
import time
from pathlib import Path
from typing import Any

from . import skill_store
from .runtime import check_budget, io_timeout

_SANDBOX_IMAGE = os.environ.get('ASSISTANT_SANDBOX_IMAGE', 'python:3.12-slim')
_TIMEOUT_SEC = 20
_MAX_STDOUT = 12_000
_MAX_OUT_FILES = 20
_MAX_OUT_BYTES = 2_000_000
_MAX_ARTIFACT_STORE = 1_500_000
_ALLOWED_INTERPRETERS = {
    'sh': ['/bin/sh'],
    'bash': ['/bin/bash'],
    'python': ['python'],
    'python3': ['python3'],
    'node': ['node'],
}
_OUT_SUFFIXES = {
    '.docx', '.pptx', '.png', '.svg', '.pdf', '.csv', '.json', '.md', '.txt', '.html',
}


def docker_available() -> bool:
    if not shutil.which('docker'):
        return False
    try:
        proc = subprocess.run(
            ['docker', 'info'],
            capture_output=True,
            text=True,
            timeout=8,
            check=False,
        )
        return proc.returncode == 0
    except Exception:
        return False


def run_exec(
    *,
    account_id: str,
    skill_id: str,
    script: str,
    interpreter: str = 'sh',
    args: list[str] | None = None,
    timeout_sec: float | None = None,
    allow_network: bool | None = None,
) -> dict[str, Any]:
    """Run a skill script inside a one-shot Docker container."""
    check_budget()
    if not docker_available():
        raise RuntimeError('沙箱不可用：未检测到可用的 Docker。Skill 脚本不会在宿主机直接执行。')
    package = skill_store.installed_package(account_id, skill_id)
    if not package:
        raise ValueError('技能未安装')
    if package.mode != 'agent' or not package.permissions.exec:
        raise ValueError('该技能未授权脚本执行')
    rel = _safe_script_rel(script)
    allowed = {_safe_script_rel(e.path) for e in package.entrypoints}
    if package.entrypoints and rel not in allowed:
        raise ValueError(f'脚本不在白名单：{rel}')
    if not package.entrypoints:
        if not (rel.startswith('scripts/') or _is_nested_script(rel)):
            raise ValueError('脚本路径须位于 scripts/ 或 references/**/scripts/')
    interp_key = (interpreter or 'sh').strip().lower()
    if interp_key not in _ALLOWED_INTERPRETERS:
        raise ValueError(f'不支持的解释器：{interpreter}')
    bundle = skill_store.bundle_dir(account_id, skill_id)
    if not bundle.is_dir():
        raise ValueError('技能脚本包缺失，请重新安装 zip 技能')
    script_path = (bundle / rel).resolve()
    if not str(script_path).startswith(str(bundle.resolve())) or not script_path.is_file():
        raise ValueError('脚本文件不存在或路径非法')

    use_network = bool(package.permissions.network) if allow_network is None else bool(allow_network)
    if use_network and not package.permissions.network:
        raise ValueError('该技能未授权沙箱联网')

    timeout = min(float(timeout_sec or _TIMEOUT_SEC), _TIMEOUT_SEC)
    timeout = max(2.0, min(timeout, io_timeout(timeout)))
    work = Path(tempfile.mkdtemp(prefix='skill-sandbox-'))
    try:
        scripts_dst = work / 'scripts'
        assets_dst = work / 'assets'
        references_dst = work / 'references'
        out_dst = work / 'out'
        out_dst.mkdir(parents=True, exist_ok=True)
        if (bundle / 'scripts').is_dir():
            shutil.copytree(bundle / 'scripts', scripts_dst)
        else:
            scripts_dst.mkdir(parents=True, exist_ok=True)
        if (bundle / 'assets').is_dir():
            shutil.copytree(bundle / 'assets', assets_dst)
        else:
            assets_dst.mkdir(parents=True, exist_ok=True)
        if (bundle / 'references').is_dir():
            shutil.copytree(bundle / 'references', references_dst)
        else:
            references_dst.mkdir(parents=True, exist_ok=True)

        cmd_args = [str(a) for a in (args or [])][:20]
        interp_cmd = _ALLOWED_INTERPRETERS[interp_key]
        container_script = f'/work/{rel.replace(chr(92), "/")}'
        network_flag = '--network=bridge' if use_network else '--network=none'
        run_cmd = [
            'docker', 'run', '--rm',
            network_flag,
            '--memory=512m',
            '--cpus=1',
            '--pids-limit=128',
            '--read-only',
            '--tmpfs', '/tmp:rw,noexec,nosuid,size=64m',
            '-v', f'{work.resolve()}:/work:rw',
            '-w', '/work',
            _SANDBOX_IMAGE,
            *interp_cmd,
            container_script,
            *cmd_args,
        ]
        started = time.monotonic()
        proc = subprocess.run(
            run_cmd,
            capture_output=True,
            text=True,
            timeout=timeout + 2,
            check=False,
        )
        elapsed_ms = int((time.monotonic() - started) * 1000)
        stdout = (proc.stdout or '')[:_MAX_STDOUT]
        stderr = (proc.stderr or '')[:_MAX_STDOUT]
        artifacts = _collect_out(out_dst)
        return {
            'ok': proc.returncode == 0,
            'exit_code': proc.returncode,
            'stdout': stdout,
            'stderr': stderr,
            'elapsed_ms': elapsed_ms,
            'artifacts': artifacts,
            'script': rel,
            'interpreter': interp_key,
            'network': use_network,
        }
    except subprocess.TimeoutExpired as error:
        raise RuntimeError(f'沙箱执行超时（>{timeout:.0f}s）') from error
    finally:
        shutil.rmtree(work, ignore_errors=True)


def _is_nested_script(path: str) -> bool:
    text = path.replace('\\', '/')
    return text.startswith('references/') and '/scripts/' in text


def _safe_script_rel(path: str) -> str:
    text = str(path or '').replace('\\', '/').lstrip('/')
    if not text or '..' in text.split('/') or text.startswith('/'):
        raise ValueError('非法脚本路径')
    if text.startswith('scripts/') or _is_nested_script(text):
        return text
    if text.startswith('assets/'):
        raise ValueError('脚本须位于 scripts/ 或 references/**/scripts/')
    return f'scripts/{text}'


def _collect_out(out_dir: Path) -> list[dict[str, Any]]:
    items: list[dict[str, Any]] = []
    total = 0
    if not out_dir.is_dir():
        return items
    for path in sorted(out_dir.rglob('*')):
        if not path.is_file():
            continue
        if len(items) >= _MAX_OUT_FILES:
            break
        size = path.stat().st_size
        if size <= 0 or total + size > _MAX_OUT_BYTES:
            break
        rel = str(path.relative_to(out_dir)).replace('\\', '/')
        if '..' in rel.split('/'):
            continue
        preview = ''
        content: bytes | None = None
        suffix = path.suffix.lower()
        try:
            if size <= 4000 and suffix in {'.txt', '.json', '.md', '.csv', '.log'}:
                preview = path.read_text(encoding='utf-8', errors='replace')[:2000]
            if suffix in _OUT_SUFFIXES and size <= _MAX_ARTIFACT_STORE:
                content = path.read_bytes()
        except Exception:
            preview = ''
            content = None
        item: dict[str, Any] = {'path': rel, 'bytes': size, 'preview': preview}
        if content is not None:
            item['content'] = content
        items.append(item)
        total += size
    return items


def health() -> dict[str, Any]:
    return {
        'docker': docker_available(),
        'image': _SANDBOX_IMAGE,
        'network': 'optional',
        'timeout_sec': _TIMEOUT_SEC,
    }
