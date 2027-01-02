"""Resident Matplotlib render workers.

Each API process keeps a small pool of long-lived interpreters so a render
request does not pay for a fresh Python start and font import. A worker still
handles one JSON request at a time, which keeps Matplotlib global state isolated
from the FastAPI process.
"""
from __future__ import annotations

from collections import deque
import atexit
import os
import struct
import subprocess
import sys
from threading import Condition, Lock, Thread
from types import SimpleNamespace

_HEADER = struct.Struct('>Q')
_POOL = None
_POOL_LOCK = Lock()


def _read_exact(stream, size):
    chunks = []
    remaining = size
    while remaining:
        chunk = stream.read(remaining)
        if not chunk:
            raise EOFError('render worker closed the pipe')
        chunks.append(chunk)
        remaining -= len(chunk)
    return b''.join(chunks)


def read_frame(stream):
    header = stream.read(8)
    if not header:
        return None
    if len(header) != 8:
        header += _read_exact(stream, 8 - len(header))
    size = _HEADER.unpack(header)[0]
    if size > 64 * 1024 * 1024:
        raise ValueError('render worker frame is too large')
    return _read_exact(stream, size)


def write_frame(stream, payload: bytes):
    stream.write(_HEADER.pack(len(payload)))
    stream.write(payload)
    stream.flush()


class _Worker:
    def __init__(self, command, creationflags=0):
        env = os.environ.copy()
        env['SEMANTIC_SAND_RENDER_WORKER'] = 'resident'
        env.setdefault('MPLBACKEND', 'Agg')
        self.proc = subprocess.Popen(
            command,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            env=env,
            creationflags=creationflags,
        )
        self.stderr = bytearray()
        self._stderr_thread = Thread(target=self._drain_stderr, daemon=True)
        self._stderr_thread.start()

    def _drain_stderr(self):
        stream = self.proc.stderr
        if stream is None:
            return
        try:
            while True:
                chunk = stream.read(4096)
                if not chunk:
                    return
                self.stderr.extend(chunk)
                if len(self.stderr) > 16000:
                    del self.stderr[:-8000]
        except (OSError, ValueError):
            return

    def alive(self):
        return self.proc.poll() is None

    def close(self):
        for stream in (self.proc.stdin, self.proc.stdout, self.proc.stderr):
            if stream:
                try:
                    stream.close()
                except OSError:
                    pass
        if self.alive():
            self.proc.kill()
        try:
            self.proc.wait(timeout=2)
        except subprocess.TimeoutExpired:
            self.proc.kill()
        self._stderr_thread.join(timeout=1)

    def request(self, payload: bytes, timeout: float):
        if not self.alive() or self.proc.stdin is None or self.proc.stdout is None:
            raise BrokenPipeError('render worker is not running')
        write_frame(self.proc.stdin, payload)
        box = {}

        def reader():
            try:
                box['data'] = read_frame(self.proc.stdout)
            except Exception as error:  # noqa: BLE001 - pipe failures become worker errors
                box['error'] = error

        thread = Thread(target=reader, daemon=True)
        thread.start()
        thread.join(timeout)
        if thread.is_alive():
            self.close()
            raise subprocess.TimeoutExpired(self.proc.args, timeout)
        if 'error' in box:
            stderr = bytes(self.stderr)
            self.close()
            raise RuntimeError(stderr[-2000:].decode('utf-8', errors='replace') or str(box['error']))
        data = box.get('data')
        if data is None:
            stderr = bytes(self.stderr)
            self.close()
            raise RuntimeError(stderr[-2000:].decode('utf-8', errors='replace') or 'render worker exited')
        return SimpleNamespace(returncode=0, stdout=data, stderr=bytes(self.stderr))


class RenderPool:
    def __init__(self, command, size, timeout, creationflags=0):
        self.command = command
        self.size = max(1, size)
        self.timeout = timeout
        self.creationflags = creationflags
        self._idle = deque()
        self._live = 0
        self._cond = Condition()
        self._closed = False

    def _spawn(self):
        worker = _Worker(self.command, self.creationflags)
        self._live += 1
        return worker

    def _checkout(self):
        with self._cond:
            while True:
                if self._closed:
                    raise RuntimeError('render pool is closed')
                while self._idle:
                    worker = self._idle.popleft()
                    if worker.alive():
                        return worker
                    worker.close()
                    self._live -= 1
                if self._live < self.size:
                    return self._spawn()
                self._cond.wait(timeout=0.2)

    def _checkin(self, worker):
        with self._cond:
            if self._closed or not worker.alive():
                worker.close()
                self._live = max(0, self._live - 1)
            else:
                self._idle.append(worker)
            self._cond.notify()

    def request(self, payload: bytes, timeout: float | None = None):
        worker = self._checkout()
        try:
            result = worker.request(payload, self.timeout if timeout is None else timeout)
        except Exception:
            with self._cond:
                worker.close()
                self._live = max(0, self._live - 1)
                self._cond.notify()
            raise
        self._checkin(worker)
        return result

    def close(self):
        with self._cond:
            self._closed = True
            workers = list(self._idle)
            self._idle.clear()
            self._live = 0
            self._cond.notify_all()
        for worker in workers:
            worker.close()


def pool_enabled():
    return os.getenv('SEMANTIC_SAND_RENDER_POOL', '1') != '0'


def get_pool(command, size, timeout, creationflags=0):
    global _POOL
    with _POOL_LOCK:
        if _POOL is None:
            _POOL = RenderPool(command, size, timeout, creationflags)
        return _POOL


def close_pool():
    global _POOL
    with _POOL_LOCK:
        pool = _POOL
        _POOL = None
    if pool is not None:
        pool.close()


def run_resident(command, payload, timeout, size, creationflags=0):
    return get_pool(command, size, timeout, creationflags).request(payload, timeout)


atexit.register(close_pool)
