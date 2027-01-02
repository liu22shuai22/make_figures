import base64
import anyio
import binascii
import os
from contextlib import redirect_stdout, asynccontextmanager
import json
import logging
from pathlib import Path
import sqlite3
import subprocess
import sys
from threading import BoundedSemaphore
from typing import Annotated, Literal
from uuid import uuid4

from fastapi import Depends, FastAPI, Header, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, Response
from fastapi.exceptions import RequestValidationError
from starlette.exceptions import HTTPException as StarletteHTTPException
from business_model import BusinessModel, shared_context
from compare_review import ReviewInput
from er_web_spec import WEB_MAX_ENTITIES, WEB_MAX_RELATIONS, public_spec, validate_web_spec
from layout_quality import layout_quality
from starlette.concurrency import run_in_threadpool
from fastapi.concurrency import contextmanager_in_threadpool
from assistant.limits import (
    ASSISTANT_CLIENT_HISTORY_TEXT_MAX,
    ASSISTANT_HISTORY_TURNS_LIMIT,
    ASSISTANT_MESSAGE_MAX,
    ASSISTANT_SESSION_HISTORY_TURNS_LIMIT,
    DESCRIBE_TEXT_MAX,
)
from request_scope import RequestScope, current_scope
from request_limits import admit, acquire_slot, BusyError, RENDER_CAPACITY
from pydantic import BaseModel, Field, StringConstraints
from token_usage import read_usage, record_usage
from auth import (
    USERNAME_MAX,
    USERNAME_MIN,
    PASSWORD_MAX,
    PASSWORD_MIN,
    EMAIL_MAX,
    AuthError,
    BadCodeError,
    CodeRateError,
    EmailTakenError,
    InvalidEmailError,
    MailDeliveryError,
    MailNotConfiguredError,
    UsernameTakenError,
    issue_email_code,
    close_session,
    create_user,
    open_session,
    session_username,
    verify_login,
)


@asynccontextmanager
async def lifespan(app):
    # Validate the actual font file before accepting rendering requests.
    await run_in_threadpool(check_render_fonts)
    try:
        import docx  # noqa: F401
    except ImportError:
        print('Warning: python-docx is not installed; Word export will return 503.', flush=True)
    from assistant.job_store import mark_interrupted
    await run_in_threadpool(mark_interrupted)
    from assistant.scheduler import start as start_schedules
    start_schedules()
    try:
        yield
    finally:
        from render_pool import close_pool
        close_pool()


app = FastAPI(title="Semantic Sand", lifespan=lifespan)
# Desktop WebView (Tauri) and Vite dev server call the API cross-origin.
app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://127.0.0.1:5173",
        "http://localhost:5173",
        "http://127.0.0.1:1420",
        "http://localhost:1420",
        "tauri://localhost",
        "https://tauri.localhost",
        "http://tauri.localhost",
    ],
    allow_origin_regex=r"https?://(localhost|127\.0\.0\.1|tauri\.localhost)(:\d+)?",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)
logger = logging.getLogger(__name__)
render_slot = BoundedSemaphore(RENDER_CAPACITY)
usecase_review_slot = BoundedSemaphore(1)
worker_script = Path(__file__).resolve()
RENDER_REQUEST_LIMIT = 128 * 1024
RENDER_WORKER_TIMEOUT = 55


def render_worker_command() -> list[str]:
    """Spawn a render worker. Frozen desktop builds must not re-enter uvicorn."""
    if getattr(sys, "frozen", False):
        return [sys.executable, "--render-worker"]
    return [sys.executable, "-B", "-X", "utf8", str(worker_script)]


def run_render_worker(request: bytes):
    """Render through a resident worker pool, with a one-shot fallback."""
    creationflags = getattr(subprocess, "CREATE_NO_WINDOW", 0) if sys.platform == "win32" else 0
    from render_pool import pool_enabled, run_resident
    if pool_enabled():
        try:
            return run_resident(render_worker_command(), request, RENDER_WORKER_TIMEOUT,
                                RENDER_CAPACITY, creationflags)
        except subprocess.TimeoutExpired:
            raise
        except Exception:
            logger.exception("Resident render worker failed; falling back to a one-shot process")
    kwargs = {
        "input": request,
        "capture_output": True,
        "timeout": RENDER_WORKER_TIMEOUT,
    }
    if creationflags:
        # Avoid flashing a console when the frozen sidecar spawns itself as worker.
        kwargs["creationflags"] = creationflags
    return subprocess.run(render_worker_command(), **kwargs)
MODEL_REQUEST_TIMEOUT = 90
MODEL_GENERATION_BUDGET = 120
WEB_TARGET_ENTITIES = 20
WEB_GENERATION_RULES = f"""网页绘图的硬性约束优先于上面的通用设计规则：
- 实体通常控制在 {WEB_TARGET_ENTITIES} 个以内。确有业务需要时可保留到 {WEB_MAX_ENTITIES} 个，整份 JSON 最多 {WEB_MAX_RELATIONS} 条联系。输出前检查两个数组的数量。
- 优先保留用户明确要求的核心实体和业务联系。状态、类型和描述性信息在语义合适时用属性表达。
- 多实体规格中，每个实体都应与其他实体有业务上成立的联系。若将借阅记录、评论这类事件单列为实体，要连接其参与实体；同一业务含义只表达一次。
- 如果超限，重新规划核心模型，合并含义重复的概念，并省略自行补充的外围内容。
- 每个实体或联系最多 12 个属性（含主键），实体、联系和属性名称最多 24 个可显示字符。
- 输出紧凑 JSON，省略缩进与换行。"""


@app.middleware("http")
async def isolate_user_requests(request: Request, call_next):
    username = None
    token = bearer_token(request.headers.get("authorization"))
    if token:
        try:
            username = await run_in_threadpool(session_username, token)
        except AuthError:
            try:
                from assistant.api_tokens import username as token_username
                username = await run_in_threadpool(token_username, token)
            except sqlite3.Error:
                return JSONResponse({"detail": "服务暂忙，请稍后重试"}, status_code=503)
        except sqlite3.Error:
            return JSONResponse({"detail": "服务暂忙，请稍后重试"}, status_code=503)
    if request.method in {"POST", "PUT", "PATCH"}:
        # Skill zip is JSON+base64 (~4/3 of file). Academic monorepo zip ≤12MB → allow ~18MB body.
        skill_upload = request.url.path.rstrip('/').endswith('/api/assistant/skills')
        max_body = 18 * 1024 * 1024 if skill_upload else 256 * 1024
        read_timeout = 90 if skill_upload else 15
        chunks = []
        size = 0
        try:
            with anyio.fail_after(read_timeout):
                async for chunk in request.stream():
                    size += len(chunk)
                    if size > max_body:
                        detail = (
                            'Skill zip 请求过大（文件约 ≤12MB；请导入仓 zip 或单 Skill zip）'
                            if skill_upload else '请求内容过大'
                        )
                        return JSONResponse({"detail": detail}, status_code=413)
                    chunks.append(chunk)
        except TimeoutError:
            return JSONResponse({"detail": "上传请求超时，请重试"}, status_code=408)
        request._body = b"".join(chunks)
    scope = RequestScope(username)
    marker = current_scope.set(scope)
    try:
        header = request.headers.get("x-semantic-sand-providers", "")
        if header:
            if not username:
                return JSONResponse({"detail": "请先登录"}, status_code=401)
            if len(header) > 32_000:
                return JSONResponse({"detail": "渠道配置过大，请减少保存的渠道"}, status_code=413)
            try:
                store = json.loads(base64.b64decode(header, validate=True).decode("utf-8"))
                if not isinstance(store, dict) or not isinstance(store.get("providers"), list):
                    raise ValueError
                if len(store["providers"]) > 100 or any(not isinstance(p, dict) for p in store["providers"]):
                    raise ValueError
                scope.store = store
            except (ValueError, UnicodeError, binascii.Error, RecursionError):
                return JSONResponse({"detail": "渠道配置格式无效"}, status_code=422)
        path = request.url.path
        kind = ("render" if path in {"/api/render", "/api/render-usecase", "/api/render-sequence"} else
                "auth" if path in {"/api/auth/login", "/api/auth/register", "/api/auth/email-code"} else
                "probe" if path in {"/api/providers/probe-gateway", "/api/providers/list-models"} else
                "assistant" if path in {"/api/assistant/turn", "/api/assistant/changeset", "/mcp"} or path.startswith('/api/assistant/skills') or path.startswith('/api/assistant/papers') or path.startswith('/api/assistant/artifacts') or path.startswith('/api/assistant/sessions') or path.startswith('/api/assistant/jobs') or path.startswith('/api/assistant/schedules') or path.startswith('/api/assistant/draft') or path.startswith('/api/assistant/tokens') or path.startswith('/api/assistant/mcp') or path == '/api/assistant/traces' else None)
        if kind:
            # Authentication is always IP-limited: switching bearer tokens must not reset it.
            owner = ("account:" + username) if username and kind != "auth" else ("ip:" + (request.client.host if request.client else "unknown"))
            async with contextmanager_in_threadpool(admit(owner, kind)):
                response = await call_next(request)
        else:
            response = await call_next(request)
        response.headers["Cache-Control"] = "no-store"
        return response
    except BusyError as error:
        return JSONResponse({"detail": str(error)}, status_code=429, headers={"Retry-After": "5"})
    except sqlite3.Error:
        return JSONResponse({"detail": "服务暂忙，请稍后重试"}, status_code=503)
    finally:
        current_scope.reset(marker)


@app.exception_handler(StarletteHTTPException)
async def http_error_with_layout_quality(request: Request, error: StarletteHTTPException):
    payload = {'detail': error.detail}
    if request.url.path in {'/api/render', '/api/render-usecase', '/api/render-sequence'}:
        payload['layoutQuality'] = getattr(error, 'layout_quality', layout_quality())
    return JSONResponse(payload, status_code=error.status_code, headers=error.headers)


@app.exception_handler(RequestValidationError)
async def safe_validation_error(request: Request, error: RequestValidationError):
    # Pydantic includes rejected input (potentially passwords/keys) by default.
    details = [{key: item[key] for key in ("loc", "msg", "type") if key in item}
               for item in error.errors()]
    payload = {"detail": details}
    if request.url.path in {'/api/render', '/api/render-usecase', '/api/render-sequence'}:
        payload['layoutQuality'] = layout_quality()
    return JSONResponse(payload, status_code=422)


@app.middleware("http")
async def protect_response_headers(request: Request, call_next):
    # Outer layer also covers early 401/413/422/429 returns from admission.
    response = await call_next(request)
    # Admission/body-limit failures happen outside route handlers; still expose unknown quality.
    if response.status_code >= 400 and request.url.path in {'/api/render', '/api/render-usecase', '/api/render-sequence'}:
        response.headers['X-Layout-Quality'] = json.dumps(layout_quality(), separators=(',', ':'))
    response.headers["Cache-Control"] = "no-store"
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["Referrer-Policy"] = "no-referrer"
    return response


class GenerateRequest(BaseModel):
    text: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=DESCRIBE_TEXT_MAX)]


class DiagramGenerateRequest(GenerateRequest):
    business: BusinessModel | None = None


class ReviewRequest(BaseModel):
    spec: dict
    text: Annotated[str, StringConstraints(max_length=DESCRIBE_TEXT_MAX)] = ""
    semantic: bool = False


class UseCaseReviewRequest(GenerateRequest):
    spec: dict


class AssistantHistoryItem(BaseModel):
    role: Literal["user", "bot"]
    text: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=ASSISTANT_CLIENT_HISTORY_TEXT_MAX)]
    band: str | None = None
    topic: str | None = None


class AssistantTurnRequest(BaseModel):
    source_text: Annotated[str, StringConstraints(max_length=DESCRIBE_TEXT_MAX)] = ''
    message: Annotated[str, StringConstraints(strip_whitespace=True, min_length=0, max_length=ASSISTANT_MESSAGE_MAX)]
    surface: Literal["welcome", "workbench"] = "welcome"
    locale: Literal["zh", "zh-Hant", "ja", "en"] = "zh"
    diagram_kind: str = "er"
    spec: dict | None = None
    history: list[AssistantHistoryItem] | None = None
    session_id: Annotated[str, StringConstraints(strip_whitespace=True, max_length=64)] | None = None
    thinking: bool = False
    thinking_budget: Literal["low", "medium", "high"] = "medium"


class AuthCredentials(BaseModel):
    username: Annotated[str, StringConstraints(strip_whitespace=True, min_length=USERNAME_MIN, max_length=USERNAME_MAX)]
    password: Annotated[str, StringConstraints(min_length=PASSWORD_MIN, max_length=PASSWORD_MAX)]


class RegisterRequest(AuthCredentials):
    email: Annotated[str, StringConstraints(strip_whitespace=True, min_length=3, max_length=EMAIL_MAX)]
    code: Annotated[str, StringConstraints(strip_whitespace=True, min_length=6, max_length=6)]


class EmailCodeRequest(BaseModel):
    email: Annotated[str, StringConstraints(strip_whitespace=True, min_length=3, max_length=EMAIL_MAX)]


class LogoutRequest(BaseModel):
    token: str


def bearer_token(authorization: str | None) -> str:
    """从 Authorization: Bearer <token> 里取出会话 token。"""
    if authorization and authorization.startswith("Bearer "):
        return authorization[len("Bearer "):].strip()
    return ""


@app.post("/api/auth/email-code")
def auth_email_code(body: EmailCodeRequest):
    try:
        issue_email_code(body.email)
    except CodeRateError as error:
        raise HTTPException(status_code=429, detail=str(error)) from None
    except InvalidEmailError as error:
        raise HTTPException(status_code=422, detail=str(error)) from None
    except MailNotConfiguredError as error:
        raise HTTPException(status_code=503, detail=str(error)) from None
    except (MailDeliveryError, AuthError) as error:
        raise HTTPException(status_code=502, detail=str(error)) from None
    return {"ok": True, "message": "验证码请求已处理，请检查邮箱；已有账号请直接登录。"}


@app.post("/api/auth/register", status_code=201)
def auth_register(credentials: RegisterRequest):
    try:
        token = create_user(credentials.username, credentials.password, credentials.email, credentials.code)
    except (UsernameTakenError, EmailTakenError) as error:
        raise HTTPException(status_code=409, detail=str(error)) from None
    except BadCodeError as error:
        raise HTTPException(status_code=422, detail=str(error)) from None
    except AuthError as error:
        raise HTTPException(status_code=422, detail=str(error)) from None
    return {"username": credentials.username, "token": token}


@app.post("/api/auth/login")
def auth_login(credentials: AuthCredentials):
    try:
        verify_login(credentials.username, credentials.password)
    except AuthError as error:
        raise HTTPException(status_code=401, detail=str(error)) from None
    return {"token": open_session(credentials.username), "username": credentials.username}


@app.post("/api/auth/logout")
def auth_logout(request: LogoutRequest):
    close_session(request.token)
    return {"ok": True}


@app.get("/api/auth/me")
def auth_me(authorization: str | None = Header(default=None)):
    try:
        return {"username": session_username(bearer_token(authorization))}
    except AuthError as error:
        raise HTTPException(status_code=401, detail=str(error)) from None


def require_render_account(authorization: Annotated[str | None, Header()] = None) -> str:
    try:
        return session_username(bearer_token(authorization))
    except AuthError:
        raise HTTPException(status_code=401, detail="请先登录，再生成或排版 E-R 图") from None


@app.get("/api/usage", dependencies=[Depends(require_render_account)])
def get_usage():
    from token_usage import ensure_usage_schema

    try:
        ensure_usage_schema()
        return read_usage()
    except sqlite3.Error:
        logger.exception("Could not read model token usage")
        raise HTTPException(status_code=503, detail="暂时无法读取用量记录") from None


class ProviderUpsert(BaseModel):
    id: str | None = None
    name: str | None = None
    kind: Literal["openai", "anthropic"] | None = None
    base_url: str | None = None
    api_key: str | None = None
    model: str | None = None
    preset: str | None = None
    activate: bool = False


class ProviderActive(BaseModel):
    id: str


class GatewayProbeRequest(BaseModel):
    base_url: str = ""
    api_key: str | None = None
    id: str | None = None


# 兼容旧前端字段名


class ModelsProbeRequest(BaseModel):
    base_url: str
    api_key: str | None = None
    id: str | None = None


class ProviderImportRequest(BaseModel):
    bundle: dict
    mode: Literal["merge", "replace"] = "merge"


@app.get("/api/fonts")
def get_render_fonts():
    """Fonts the render workers can actually open on this host."""
    return {"fonts": list_render_fonts()}


class DiscoverySubmit(BaseModel):
    channel: str | None = None
    dismissed: bool = False
    locale: Literal["zh", "en"] = "zh"
    client_id: Annotated[str | None, StringConstraints(max_length=64)] = None


@app.get("/api/discovery/config")
def discovery_config():
    from discovery_survey import collection_enabled

    return {"collect": collection_enabled()}


@app.post("/api/discovery", status_code=201)
async def discovery_submit(
    body: DiscoverySubmit,
    authorization: Annotated[str | None, Header()] = None,
):
    from discovery_survey import collection_enabled, record_event

    if not collection_enabled():
        return Response(status_code=204)
    username = None
    token = bearer_token(authorization)
    if token:
        try:
            username = await run_in_threadpool(session_username, token)
        except AuthError:
            pass
        except sqlite3.Error:
            return JSONResponse({"detail": "服务暂忙，请稍后重试"}, status_code=503)
    if body.dismissed:
        channel = None
    else:
        channel = (body.channel or "").strip() or None
        if not channel:
            raise HTTPException(status_code=422, detail="请选择渠道或关闭问卷")
    try:
        await run_in_threadpool(
            record_event,
            channel=channel,
            dismissed=body.dismissed,
            locale=body.locale,
            username=username,
            client_id=body.client_id,
        )
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error)) from None
    except sqlite3.Error:
        logger.exception("Could not record discovery survey")
        raise HTTPException(status_code=503, detail="暂时无法记录，请稍后重试") from None
    return {"ok": True}


@app.get("/api/providers", dependencies=[Depends(require_render_account)])
def get_providers():
    from llm_providers import public_store

    return public_store()


@app.get("/api/providers/export", dependencies=[Depends(require_render_account)])
def export_providers(include_keys: bool = False, secrets: bool | None = None):
    # Prefer include_keys: some reverse proxies / WAFs strip query names containing "secret".
    from llm_providers import export_bundle

    return export_bundle(include_secrets=include_keys if secrets is None else (include_keys or secrets))


@app.post("/api/providers/import", dependencies=[Depends(require_render_account)])
def import_providers(body: ProviderImportRequest):
    from llm_providers import import_bundle

    try:
        return import_bundle(body.bundle, mode=body.mode)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from None


@app.post("/api/providers", dependencies=[Depends(require_render_account)])
def upsert_provider(body: ProviderUpsert):
    from llm_providers import load_store, normalize_provider, public_store, save_store

    store = load_store()
    previous = next((item for item in store["providers"] if item["id"] == body.id), None) if body.id else None
    raw = body.model_dump(exclude_none=False)
    entry = normalize_provider(raw, keep_id=bool(body.id), previous=previous)
    if not entry:
        raise HTTPException(status_code=422, detail="供应商配置无效：请检查接口类型与 Base URL")
    if previous:
        store["providers"] = [entry if item["id"] == previous["id"] else item for item in store["providers"]]
    else:
        store["providers"].append(entry)
    if body.activate or not store.get("active_id"):
        store["active_id"] = entry["id"]
    save_store(store)
    return public_store(store)


@app.put("/api/providers/active", dependencies=[Depends(require_render_account)])
def set_active_provider(body: ProviderActive):
    from llm_providers import load_store, public_store, save_store

    store = load_store()
    if not any(item["id"] == body.id for item in store["providers"]):
        raise HTTPException(status_code=404, detail="找不到该供应商")
    store["active_id"] = body.id
    save_store(store)
    return public_store(store)


@app.delete("/api/providers/{provider_id}", dependencies=[Depends(require_render_account)])
def delete_provider(provider_id: str):
    from llm_providers import load_store, public_store, save_store

    store = load_store()
    before = len(store["providers"])
    store["providers"] = [item for item in store["providers"] if item["id"] != provider_id]
    if len(store["providers"]) == before:
        raise HTTPException(status_code=404, detail="找不到该供应商")
    if store.get("active_id") == provider_id:
        store["active_id"] = store["providers"][0]["id"] if store["providers"] else None
    from llm_providers import _clean_roles
    store["roles"] = _clean_roles(store.get("roles"), store["providers"])
    save_store(store)
    return public_store(store)


class ProviderRoles(BaseModel):
    roles: dict[str, str] = {}


@app.put("/api/providers/roles", dependencies=[Depends(require_render_account)])
def set_provider_roles(body: ProviderRoles):
    from llm_providers import set_roles

    return set_roles(body.roles)


def _resolve_provider_api_key(raw_key: str | None, provider_id: str | None) -> str:
    from llm_providers import load_store

    key = (raw_key or "").strip()
    if provider_id and (not key or "•" in key):
        store = load_store()
        found = next((item for item in store["providers"] if item["id"] == provider_id), None)
        if found:
            key = found.get("api_key") or ""
    return key


@app.post("/api/providers/probe-gateway", dependencies=[Depends(require_render_account)])
def providers_probe_gateway(body: GatewayProbeRequest):
    from llm_providers import probe_gateway

    base_url = (body.base_url or "").strip()
    if not base_url:
        raise HTTPException(status_code=422, detail="请先填写 Base URL")
    return probe_gateway(base_url, _resolve_provider_api_key(body.api_key, body.id))


@app.post("/api/providers/list-models", dependencies=[Depends(require_render_account)])
def providers_list_models(body: ModelsProbeRequest):
    from llm_providers import list_openai_models

    key = _resolve_provider_api_key(body.api_key, body.id)
    if not key:
        raise HTTPException(status_code=422, detail="请先填写 API Key")
    try:
        models = list_openai_models(body.base_url, key)
    except Exception as error:  # noqa: BLE001 - 探测失败直接回给前端
        raise HTTPException(status_code=502, detail=f"拉取模型列表失败：{type(error).__name__}") from error
    return {"models": models}


def _job_runner(request: dict):
    body = AssistantTurnRequest(**request["body"])
    return _assistant_turn_sync(body, None, from_job=True, owner=request["owner"])


def _maybe_start_job(body: AssistantTurnRequest, authorization: str | None):
    from assistant.jobs import start, wants_job
    username = None
    token = bearer_token(authorization)
    if token:
        try:
            username = session_username(token)
        except AuthError:
            raise HTTPException(401, "登录已失效，请重新登录") from None
    kind = wants_job(body.message, surface=body.surface, diagram_kind=body.diagram_kind,
                     spec=body.spec, authenticated=username is not None)
    if not kind or not username:
        return None
    from assistant import session_store
    session_id = body.session_id
    if session_store.save_enabled(username):
        session = session_store.get(username, session_id) if session_id else None
        if session_id and session is None:
            raise HTTPException(404, "会话不存在")
        if session is None:
            session = session_store.create(username, title=body.message, kind=body.diagram_kind, surface=body.surface)
        session_id = session["id"]
        body = body.model_copy(update={"session_id": session_id})
    try:
        job = start(username, session_id=session_id, kind=kind,
                    request={"owner": username, "body": body.model_dump()}, runner=_job_runner)
    except BusyError as error:
        raise HTTPException(429, str(error)) from error
    return {"job_id": job["id"], "session_id": session_id, "username": username}


def _stream_job(job_id: str, username: str, seq: int = 0):
    from assistant.jobs import stream_payload
    from fastapi.responses import StreamingResponse

    async def generate():
        last = seq
        seen_live = 0
        last_progress = ""
        yield "data: " + json.dumps({"type": "job", "id": job_id}, ensure_ascii=False) + "\n\n"
        while True:
            snap = await run_in_threadpool(stream_payload, username, job_id, last)
            if snap is None:
                yield "data: " + json.dumps({"type": "error", "status": 404, "text": "任务不存在"}, ensure_ascii=False) + "\n\n"
                return
            progress = str((snap["job"].get("progress") or {}).get("text") or "")
            if progress and progress != last_progress:
                last_progress = progress
                yield "data: " + json.dumps({"type": "status", "text": progress}, ensure_ascii=False) + "\n\n"
            for item in snap["events"]:
                last = max(last, int(item.get("seq") or 0))
                payload = item.get("payload") or {}
                text = str(payload.get("text") or payload.get("name") or item.get("type") or "")
                if text:
                    kind = "reasoning" if item.get("type") == "reasoning" else "status"
                    yield "data: " + json.dumps({"type": kind, "text": text[:500], "seq": item.get("seq")}, ensure_ascii=False) + "\n\n"
            live = snap.get("live") or []
            for event in live[seen_live:]:
                yield "data: " + json.dumps(event, ensure_ascii=False) + "\n\n"
            seen_live = len(live)
            status = snap["job"]["status"]
            if status in {"done", "error", "stopped", "interrupted"}:
                if status == "done" and isinstance(snap["job"].get("result"), dict):
                    yield "data: " + json.dumps({"type": "result", "data": snap["job"]["result"]}, ensure_ascii=False) + "\n\n"
                elif status == "stopped":
                    yield "data: " + json.dumps({"type": "error", "status": 499, "text": "已停止本轮请求。"}, ensure_ascii=False) + "\n\n"
                else:
                    text = (snap["job"].get("progress") or {}).get("text") or "后台任务失败"
                    yield "data: " + json.dumps({"type": "error", "status": 500, "text": text}, ensure_ascii=False) + "\n\n"
                return
            await anyio.sleep(0.2)

    return StreamingResponse(generate(), media_type="text/event-stream",
                             headers={"Cache-Control": "no-store", "X-Accel-Buffering": "no"})


@app.post("/api/assistant/turn")
async def assistant_turn(http_request: Request, body: AssistantTurnRequest, authorization: str | None = Header(default=None)):
    scope = current_scope.get()
    if 'text/event-stream' in http_request.headers.get('accept', ''):
        token = bearer_token(authorization)
        if token:
            try:
                await run_in_threadpool(session_username, token)
            except AuthError:
                raise HTTPException(401, '登录已失效，请重新登录') from None
        if body.spec is not None and len(render_request_body(body.spec, 'png')) > RENDER_REQUEST_LIMIT:
            raise HTTPException(413, '规格太大')
        started = await run_in_threadpool(_maybe_start_job, body, authorization)
        if started:
            return _stream_job(started["job_id"], started["username"])
        from assistant.streaming import stream_response
        return stream_response(body, authorization, _assistant_turn_sync, scope)
    async def watch_disconnect():
        while True:
            if await http_request.is_disconnected():
                if scope:
                    scope.cancelled.set()
                return
            await anyio.sleep(0.2)
    failure = None
    result = None
    async with anyio.create_task_group() as group:
        group.start_soon(watch_disconnect)
        try:
            started = await run_in_threadpool(_maybe_start_job, body, authorization)
            if started:
                from assistant.job_store import get as get_job
                while True:
                    job = await run_in_threadpool(get_job, started["username"], started["job_id"])
                    if job and job["status"] in {"done", "error", "stopped", "interrupted"}:
                        if job["status"] == "done" and isinstance(job.get("result"), dict):
                            result = job["result"]
                        elif job["status"] == "stopped":
                            raise HTTPException(499, "已停止本轮请求。")
                        else:
                            raise HTTPException(500, (job.get("progress") or {}).get("text") or "后台任务失败")
                        break
                    await anyio.sleep(0.2)
            else:
                result = await run_in_threadpool(_assistant_turn_sync, body, authorization)
        except Exception as error:
            failure = error
        finally:
            group.cancel_scope.cancel()
    if failure is not None:
        raise failure
    return result


def _assistant_turn_sync(body: AssistantTurnRequest, authorization: str | None = Header(default=None),
                        from_job: bool = False, owner: str | None = None):
    """One turn on the assistant execution plane (FAQ / refuse / tools)."""
    from assistant import run_turn

    username = owner
    token = bearer_token(authorization)
    if username is None and token:
        try:
            username = session_username(token)
        except AuthError:
            raise HTTPException(401, "登录已失效，请重新登录") from None
    scope = current_scope.get()
    if scope is not None:
        from llm_capabilities import capabilities, normalize_level
        from llm_providers import provider_for_role
        wanted = bool(body.thinking)
        entry = provider_for_role("main")
        scope.thinking = wanted and bool(capabilities(entry).get("supports_thinking"))
        scope.thinking_budget = normalize_level(body.thinking_budget)
    if not from_job:
        started = _maybe_start_job(body, authorization)
        if started:
            return {
                "job_id": started["job_id"],
                "session_id": started["session_id"],
                "band": "product_tool",
                "messages": [{"role": "bot", "text": "已放到后台运行。", "band": "product_tool", "trace": {}}],
                "actions": [{"type": "job", "id": started["job_id"]}],
                "cardinality": None,
                "trace": {"job_id": started["job_id"]},
                "edits": [],
            }

    if body.spec is not None and len(render_request_body(body.spec, "png")) > RENDER_REQUEST_LIMIT:
        raise HTTPException(413, "规格太大")

    # Model admission happens only when the assistant actually calls llm_chat.
    history = None
    history_limit = ASSISTANT_HISTORY_TURNS_LIMIT
    session_id = None
    log_token = None
    if username:
        from assistant import session_log, session_store
        try:
            if session_store.save_enabled(username):
                session = session_store.get(username, body.session_id) if body.session_id else None
                if body.session_id and session is None:
                    raise HTTPException(404, "会话不存在")
                if session is None:
                    session = session_store.create(
                        username, title=body.message, kind=body.diagram_kind, surface=body.surface)
                session_id = session["id"]
                prior = session_store.events(username, session_id) or []
                history = session_log.history_from_events(prior)
                history_limit = ASSISTANT_SESSION_HISTORY_TURNS_LIMIT
                resume_open = False
                if from_job and prior:
                    last_user = next((item for item in reversed(prior) if item["type"] == "user_message"), None)
                    later_visible = bool(last_user) and any(
                        item["seq"] > last_user["seq"] and item["type"] == "model_output" and item["payload"].get("visible")
                        for item in prior
                    )
                    resume_open = bool(
                        last_user
                        and str(last_user["payload"].get("text") or "") == body.message
                        and not later_visible
                    )
                if resume_open:
                    if history and history[-1].get("role") == "user":
                        history = history[:-1]
                else:
                    session_store.append(username, session_id, [
                        ("user_message", {"text": body.message}),
                        ("context_snapshot", session_log.draft_ref(body.spec, body.diagram_kind)),
                    ])
                log_token = session_log.current.set(session_log.SessionLog(username, session_id))
        except HTTPException:
            raise
        except sqlite3.Error:
            logger.warning("Assistant session could not be opened", exc_info=True)
            history = None
            session_id = None
    if history is None and body.history:
        history = [item.model_dump() for item in body.history[-ASSISTANT_HISTORY_TURNS_LIMIT:]]
    try:
        result = run_turn(
            body.message,
            surface=body.surface,
            locale=body.locale,
            diagram_kind=body.diagram_kind,
            spec=body.spec,
            authenticated=username is not None,
            source_text=body.source_text,
            history=history,
            history_limit=history_limit,
        )
    finally:
        if log_token is not None:
            from assistant.session_log import current
            current.reset(log_token)
    payload = result.to_dict()
    if username and session_id:
        from assistant import session_log, session_store
        try:
            events = []
            steps = result.trace.get("steps") if isinstance(result.trace, dict) else None
            for item in result.messages:
                events.append(("model_output", {
                    "text": item.text,
                    "band": item.band or result.band,
                    "visible": True,
                    "steps": steps if isinstance(steps, list) else [],
                }))
            for action in result.actions:
                if action.get("type") == "plan":
                    events.append(("plan", {"items": action.get("items")}))
                elif action.get("type") == "changeset":
                    events.append(("changeset_proposed", action))
            if result.trace.get("stopped") or result.trace.get("agent_stop") in {"stopped", "budget"}:
                events.append(("stopped", {"reason": result.trace.get("agent_stop") or "stopped"}))
            if events:
                session_store.append(username, session_id, events)
            session_log.maybe_summarize(username, session_id)
        except sqlite3.Error:
            logger.warning("Assistant session could not be saved", exc_info=True)
        payload["session_id"] = session_id
        payload["trace"] = {**payload.get("trace", {}), "session_id": session_id}
    return payload


@app.get("/api/assistant/jobs")
def assistant_jobs(username: Annotated[str, Depends(require_render_account)]):
    from assistant.job_store import list_jobs
    from assistant.jobs import public_job
    return {"jobs": [public_job(item) for item in list_jobs(username)]}


@app.get("/api/assistant/jobs/{job_id}")
def assistant_job(job_id: str, username: Annotated[str, Depends(require_render_account)]):
    from assistant.job_store import get as get_job
    from assistant.jobs import public_job
    job = get_job(username, job_id)
    if job is None:
        raise HTTPException(404, "任务不存在")
    return public_job(job)


@app.get("/api/assistant/jobs/{job_id}/stream")
def assistant_job_stream(job_id: str, username: Annotated[str, Depends(require_render_account)], seq: int = 0):
    from assistant.job_store import get as get_job
    if get_job(username, job_id) is None:
        raise HTTPException(404, "任务不存在")
    return _stream_job(job_id, username, seq)


@app.post("/api/assistant/jobs/{job_id}/stop")
def assistant_job_stop(job_id: str, username: Annotated[str, Depends(require_render_account)]):
    from assistant.jobs import public_job, stop
    job = stop(username, job_id)
    if job is None:
        raise HTTPException(404, "任务不存在")
    return public_job(job)


class AssistantScheduleCreate(BaseModel):
    skill_id: Annotated[str, StringConstraints(strip_whitespace=True, min_length=3, max_length=64)]
    repeat: Literal["daily", "weekly"] = "weekly"
    hour: int = Field(ge=0, le=23, default=9)
    minute: int = Field(ge=0, le=59, default=0)
    tz_offset: int = Field(default=0, ge=-840, le=840)
    title: Annotated[str, StringConstraints(strip_whitespace=True, max_length=80)] | None = None
    enabled: bool = True


class AssistantScheduleUpdate(BaseModel):
    skill_id: Annotated[str, StringConstraints(strip_whitespace=True, min_length=3, max_length=64)] | None = None
    repeat: Literal["daily", "weekly"] | None = None
    hour: int | None = Field(default=None, ge=0, le=23)
    minute: int | None = Field(default=None, ge=0, le=59)
    tz_offset: int | None = Field(default=None, ge=-840, le=840)
    title: Annotated[str, StringConstraints(strip_whitespace=True, max_length=80)] | None = None
    enabled: bool | None = None


def _schedule_providers() -> dict:
    scope = current_scope.get()
    if scope is None or not scope.store.get("providers"):
        raise HTTPException(422, "请先在 API 平台接通模型渠道，再创建定时任务")
    return dict(scope.store)


def _validate_schedule_skill(owner: str, skill_id: str) -> dict:
    from assistant.skill_store import list_skills
    skill = next((item for item in list_skills(owner) if item.get("id") == skill_id and item.get("enabled")), None)
    if not skill:
        raise HTTPException(404, "找不到已启用的 Skill")
    if skill.get("mode") != "review":
        raise HTTPException(422, "定时任务目前只支持审查类 Skill")
    return skill


@app.get("/api/assistant/schedules")
def assistant_schedules(username: Annotated[str, Depends(require_render_account)]):
    from assistant.schedule_store import list_schedules, public
    return {"schedules": [public(item) for item in list_schedules(username)]}


@app.post("/api/assistant/schedules")
def assistant_schedule_create(body: AssistantScheduleCreate, username: Annotated[str, Depends(require_render_account)]):
    from assistant.schedule_store import create, public
    skill = _validate_schedule_skill(username, body.skill_id)
    store = _schedule_providers()
    try:
        item = create(
            username,
            title=body.title or skill.get("name") or body.skill_id,
            skill_id=body.skill_id,
            repeat=body.repeat,
            hour=body.hour,
            minute=body.minute,
            tz_offset=body.tz_offset,
            enabled=body.enabled,
            providers=store,
        )
    except ValueError as error:
        raise HTTPException(422, str(error)) from None
    return public(item)


@app.put("/api/assistant/schedules/{schedule_id}")
def assistant_schedule_update(schedule_id: str, body: AssistantScheduleUpdate,
                              username: Annotated[str, Depends(require_render_account)]):
    from assistant.schedule_store import get, public, update
    if body.skill_id:
        _validate_schedule_skill(username, body.skill_id)
    providers = None
    if current_scope.get() and current_scope.get().store.get("providers"):
        providers = dict(current_scope.get().store)
    try:
        item = update(
            username,
            schedule_id,
            title=body.title,
            skill_id=body.skill_id,
            repeat=body.repeat,
            hour=body.hour,
            minute=body.minute,
            tz_offset=body.tz_offset,
            enabled=body.enabled,
            providers=providers,
        )
    except ValueError as error:
        raise HTTPException(422, str(error)) from None
    if item is None:
        raise HTTPException(404, "定时任务不存在")
    return public(item)


@app.delete("/api/assistant/schedules/{schedule_id}")
def assistant_schedule_delete(schedule_id: str, username: Annotated[str, Depends(require_render_account)]):
    from assistant.schedule_store import delete
    if not delete(username, schedule_id):
        raise HTTPException(404, "定时任务不存在")
    return {"ok": True}


@app.post("/api/assistant/jobs/{job_id}/resume")
def assistant_job_resume(job_id: str, username: Annotated[str, Depends(require_render_account)]):
    from assistant.jobs import public_job, resume
    try:
        job = resume(username, job_id, _job_runner)
    except BusyError as error:
        raise HTTPException(429, str(error)) from error
    if job is None:
        raise HTTPException(404, "任务不存在")
    return public_job(job)


@app.get("/api/assistant/traces")
def assistant_traces(username: Annotated[str, Depends(require_render_account)]):
    from assistant.session_store import recent_turns
    turns = recent_turns(username)
    return {"turns": [{"id": index + 1, "created": item["created"], "steps": item["steps"]}
                      for index, item in enumerate(turns)]}


class SessionSettingsRequest(BaseModel):
    save: bool


class SessionMarkRequest(BaseModel):
    type: Literal["changeset_confirmed", "changeset_rejected", "applied", "undo", "stopped"]


@app.get("/api/assistant/sessions")
def assistant_sessions(username: Annotated[str, Depends(require_render_account)]):
    from assistant.session_store import list_sessions, save_enabled
    return {"sessions": list_sessions(username), "save": save_enabled(username)}


@app.get("/api/assistant/sessions/settings")
def assistant_session_settings(username: Annotated[str, Depends(require_render_account)]):
    from assistant.session_store import save_enabled
    return {"save": save_enabled(username)}


@app.put("/api/assistant/sessions/settings")
def assistant_session_settings_put(body: SessionSettingsRequest,
                                   username: Annotated[str, Depends(require_render_account)]):
    from assistant.session_store import set_save
    return set_save(username, body.save)


@app.delete("/api/assistant/sessions")
def assistant_sessions_clear(username: Annotated[str, Depends(require_render_account)]):
    from assistant.session_store import clear
    return {"deleted": clear(username)}


@app.get("/api/assistant/sessions/{session_id}")
def assistant_session(session_id: str, username: Annotated[str, Depends(require_render_account)]):
    from assistant.session_log import restore_view
    from assistant.session_store import events, get
    session = get(username, session_id)
    log = events(username, session_id)
    if session is None or log is None:
        raise HTTPException(404, "会话不存在")
    return {"session": session, "events": log, "view": restore_view(log)}


@app.post("/api/assistant/sessions/{session_id}/fork")
def assistant_session_fork(session_id: str, username: Annotated[str, Depends(require_render_account)],
                           seq: int = 0):
    from assistant.session_log import restore_view
    from assistant.session_store import events, fork
    try:
        child = fork(username, session_id, seq)
    except ValueError:
        raise HTTPException(422, "分叉位置无效") from None
    if child is None:
        raise HTTPException(404, "会话不存在")
    log = events(username, child["id"]) or []
    return {"session": child, "events": log, "view": restore_view(log)}


@app.post("/api/assistant/sessions/{session_id}/mark")
def assistant_session_mark(session_id: str, body: SessionMarkRequest,
                           username: Annotated[str, Depends(require_render_account)]):
    from assistant.session_store import append, get
    if get(username, session_id) is None:
        raise HTTPException(404, "会话不存在")
    append(username, session_id, [(body.type, {})])
    return {"ok": True}


@app.delete("/api/assistant/sessions/{session_id}")
def assistant_session_delete(session_id: str, username: Annotated[str, Depends(require_render_account)]):
    from assistant.session_store import delete
    if not delete(username, session_id):
        raise HTTPException(404, "会话不存在")
    return {"ok": True}


class ChangesetOp(BaseModel):
    op: Annotated[str, StringConstraints(max_length=40)]
    args: dict


class ChangesetRequest(BaseModel):
    diagram_kind: str
    spec: dict
    ops: Annotated[list[ChangesetOp], Field(min_length=1, max_length=40)]


@app.post("/api/assistant/changeset", dependencies=[Depends(require_render_account)])
def assistant_changeset(body: ChangesetRequest):
    """Replay the ticked subset of an assistant changeset on the live draft."""
    from assistant import ops

    if len(render_request_body(body.spec, "png")) > RENDER_REQUEST_LIMIT:
        raise HTTPException(413, "规格太大")
    try:
        spec = ops.replay(body.diagram_kind, body.spec, [item.model_dump() for item in body.ops])
    except ops.OpError as error:
        raise HTTPException(422, f"所选改动无法单独应用：{error}") from None
    return {"spec": spec}


class CloudDraftRequest(BaseModel):
    diagram_kind: str
    spec: dict


@app.put("/api/assistant/draft")
def assistant_draft_put(body: CloudDraftRequest, username: Annotated[str, Depends(require_render_account)]):
    from assistant.draft_store import put
    if len(render_request_body(body.spec, "png")) > RENDER_REQUEST_LIMIT:
        raise HTTPException(413, "规格太大")
    try:
        row = put(username, body.diagram_kind, body.spec)
    except ValueError as error:
        raise HTTPException(422, str(error)) from None
    return {"kind": row["kind"], "version": row["version"], "pending": bool(row["pending"])}


@app.get("/api/assistant/draft")
def assistant_draft_get(username: Annotated[str, Depends(require_render_account)]):
    from assistant.draft_store import get
    row = get(username)
    if row is None:
        return {"kind": None, "spec": None, "version": None, "pending": None}
    return {"kind": row["kind"], "spec": row["spec"], "version": row["version"], "pending": row["pending"]}


@app.get("/api/assistant/draft/pending")
def assistant_draft_pending(username: Annotated[str, Depends(require_render_account)]):
    from assistant.draft_store import pending
    return {"changeset": pending(username)}


@app.post("/api/assistant/draft/pending/clear")
def assistant_draft_pending_clear(username: Annotated[str, Depends(require_render_account)]):
    from assistant.draft_store import clear_pending
    clear_pending(username)
    return {"ok": True}


@app.get("/api/assistant/tokens")
def assistant_tokens(username: Annotated[str, Depends(require_render_account)]):
    from assistant.api_tokens import list_tokens
    return {"tokens": list_tokens(username)}


@app.post("/api/assistant/tokens", status_code=201)
def assistant_token_create(username: Annotated[str, Depends(require_render_account)]):
    from assistant.api_tokens import create
    try:
        return create(username)
    except ValueError as error:
        raise HTTPException(422, str(error)) from None


@app.delete("/api/assistant/tokens/{token_id}")
def assistant_token_revoke(token_id: str, username: Annotated[str, Depends(require_render_account)]):
    from assistant.api_tokens import revoke
    if not revoke(username, token_id):
        raise HTTPException(404, "令牌不存在")
    return {"ok": True}


@app.post("/mcp")
async def mcp_endpoint(request: Request, authorization: str | None = Header(default=None)):
    from assistant.mcp_server import account, handle
    owner = account(authorization)
    if not owner:
        raise HTTPException(401, "请使用账号的外部工具令牌")
    try:
        message = await request.json()
    except Exception:
        return JSONResponse({"jsonrpc": "2.0", "id": None, "error": {"code": -32700, "message": "Parse error"}},
                            status_code=400)
    status, payload = handle(owner, message)
    if payload is None:
        return Response(status_code=status)
    return JSONResponse(payload, status_code=status)


@app.get("/mcp")
def mcp_get():
    raise HTTPException(405, "请用 POST 访问 MCP")


class McpEnableRequest(BaseModel):
    enabled: bool


@app.get("/api/assistant/mcp")
def assistant_mcp_list(username: Annotated[str, Depends(require_render_account)]):
    from assistant.mcp_registry import enabled_ids, is_admin, list_servers, public_view
    admin = is_admin(username)
    enabled = enabled_ids(username)
    return {
        "admin": admin,
        "servers": [public_view(item, admin=admin, enabled=item["id"] in enabled) for item in list_servers()],
    }


@app.post("/api/assistant/mcp", status_code=201)
def assistant_mcp_register(body: dict, username: Annotated[str, Depends(require_render_account)]):
    from assistant.mcp_registry import is_admin, public_view, register
    if not is_admin(username):
        raise HTTPException(403, "只有管理员可以登记外部工具")
    try:
        server = register(body)
    except ValueError as error:
        raise HTTPException(422, str(error)) from None
    return public_view(server, admin=True, enabled=False)


@app.delete("/api/assistant/mcp/{server_id}")
def assistant_mcp_delete(server_id: str, username: Annotated[str, Depends(require_render_account)]):
    from assistant.mcp_registry import is_admin, remove
    if not is_admin(username):
        raise HTTPException(403, "只有管理员可以删除外部工具")
    if not remove(server_id):
        raise HTTPException(404, "外部工具不存在")
    return {"ok": True}


@app.put("/api/assistant/mcp/{server_id}")
def assistant_mcp_enable(server_id: str, body: McpEnableRequest, username: Annotated[str, Depends(require_render_account)]):
    from assistant.mcp_client import probe
    from assistant.mcp_registry import public_view, set_enabled
    try:
        server = set_enabled(username, server_id, body.enabled)
    except KeyError:
        raise HTTPException(404, "外部工具不存在") from None
    tools = None
    warning = None
    if body.enabled:
        try:
            tools = probe(server_id)
        except Exception as error:  # noqa: BLE001 — enable even if the remote list fails
            warning = str(error)[:160]
    return {**public_view(server, admin=False, enabled=body.enabled), "tools": tools, "warning": warning}


@app.get('/api/assistant/skills')
def assistant_skills(username: Annotated[str, Depends(require_render_account)]):
    from assistant.skill_store import list_skills, builtin_packages
    return {'installed': list_skills(username), 'catalog': [s.model_dump() for s in builtin_packages()]}


@app.post('/api/assistant/skills')
def assistant_install_skill(body: dict, username: Annotated[str, Depends(require_render_account)]):
    from assistant.skill_store import install
    from assistant.skill_md import packages_from_import
    from pydantic import ValidationError
    try:
        packages = packages_from_import(body)
        installed: list[str] = []
        for package in packages:
            install(username, package)
            installed.append(str(package.get('id') or ''))
    except ValidationError as error:
        # Pydantic v2 ValidationError is not a ValueError — without this, bad packages 500.
        detail = '; '.join(
            item.get('msg', '字段无效') for item in error.errors()[:4]
        ) or 'Skill 包字段无效'
        raise HTTPException(422, detail) from None
    except (ValueError, TypeError, OSError, MemoryError) as error:
        detail = str(error).strip() or 'Skill 包无效：请检查 SKILL.md / zip、字段、权限与安装数量'
        raise HTTPException(422, detail) from None
    return {'ok': True, 'installed': [item for item in installed if item]}


@app.put('/api/assistant/skills/{skill_id}')
def assistant_toggle_skill(skill_id: str, body: dict, username: Annotated[str, Depends(require_render_account)]):
    from assistant.skill_store import change
    if set(body) != {'enabled'} or not isinstance(body['enabled'], bool):
        raise HTTPException(422, 'enabled 必须为布尔值')
    change(username, skill_id, body['enabled'])
    return {'ok': True}


@app.delete('/api/assistant/skills/{skill_id}')
def assistant_remove_skill(skill_id: str, username: Annotated[str, Depends(require_render_account)]):
    from assistant.skill_store import change
    change(username, skill_id)
    return {'ok': True}


@app.get('/api/assistant/papers')
def assistant_list_papers(username: Annotated[str, Depends(require_render_account)]):
    from assistant.paper_store import list_papers
    return {'papers': list_papers(username)}


@app.post('/api/assistant/papers')
def assistant_create_paper(body: dict, username: Annotated[str, Depends(require_render_account)]):
    from assistant.paper_store import create_paper
    if not isinstance(body, dict):
        raise HTTPException(422, '请求体无效')
    try:
        paper = create_paper(username, title=body.get('title') or '', body=body.get('body') or '')
    except ValueError as error:
        raise HTTPException(422, str(error)) from None
    return {'paper': paper}


@app.get('/api/assistant/papers/{paper_id}')
def assistant_get_paper(paper_id: str, username: Annotated[str, Depends(require_render_account)]):
    from assistant.paper_store import get_paper
    paper = get_paper(username, paper_id)
    if not paper:
        raise HTTPException(404, '文稿不存在')
    return {'paper': paper}


@app.put('/api/assistant/papers/{paper_id}')
def assistant_update_paper(paper_id: str, body: dict, username: Annotated[str, Depends(require_render_account)]):
    from assistant.paper_store import update_paper
    if not isinstance(body, dict) or not body:
        raise HTTPException(422, '请求体无效')
    allowed = {'title', 'body'}
    if set(body) - allowed:
        raise HTTPException(422, '只能更新 title / body')
    try:
        paper = update_paper(
            username,
            paper_id,
            title=body['title'] if 'title' in body else None,
            body=body['body'] if 'body' in body else None,
        )
    except ValueError as error:
        status = 404 if '不存在' in str(error) else 422
        raise HTTPException(status, str(error)) from None
    return {'paper': paper}


@app.delete('/api/assistant/papers/{paper_id}')
def assistant_delete_paper(paper_id: str, username: Annotated[str, Depends(require_render_account)]):
    from assistant.paper_store import delete_paper
    if not delete_paper(username, paper_id):
        raise HTTPException(404, '文稿不存在')
    return {'ok': True}


def _paper_disposition(filename: str, fallback: str) -> str:
    from urllib.parse import quote
    ascii_name = fallback if any(ord(ch) > 127 for ch in filename) else filename
    return f"attachment; filename=\"{ascii_name}\"; filename*=UTF-8''{quote(filename)}"


@app.get('/api/assistant/papers/{paper_id}/export.md')
def assistant_export_paper_md(paper_id: str, username: Annotated[str, Depends(require_render_account)]):
    from fastapi.responses import PlainTextResponse
    from assistant.paper_export import export_markdown
    try:
        filename, text = export_markdown(username, paper_id)
    except ValueError as error:
        raise HTTPException(404, str(error)) from None
    return PlainTextResponse(
        text,
        media_type='text/markdown; charset=utf-8',
        headers={'Content-Disposition': _paper_disposition(filename, 'paper.md')},
    )


@app.get('/api/assistant/papers/{paper_id}/export.docx')
def assistant_export_paper_docx(paper_id: str, username: Annotated[str, Depends(require_render_account)]):
    from fastapi.responses import Response
    from assistant.paper_export import export_docx
    try:
        filename, data = export_docx(username, paper_id)
    except ValueError as error:
        raise HTTPException(404, str(error)) from None
    except ImportError:
        raise HTTPException(503, 'Word 导出依赖未安装（python-docx）。请在服务器执行 pip install -r requirements.txt 后重启服务。') from None
    return Response(
        content=data,
        media_type='application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        headers={'Content-Disposition': _paper_disposition(filename, 'paper.docx')},
    )


@app.get('/api/assistant/artifacts')
def assistant_list_artifacts(username: Annotated[str, Depends(require_render_account)]):
    from assistant.artifacts import list_artifacts
    return {'artifacts': list_artifacts(username)}


@app.get('/api/assistant/artifacts/{artifact_id}')
def assistant_download_artifact(artifact_id: str, username: Annotated[str, Depends(require_render_account)]):
    from fastapi.responses import Response
    from assistant.artifacts import get_artifact
    found = get_artifact(username, artifact_id)
    if not found:
        raise HTTPException(404, '生成物不存在')
    meta, data = found
    return Response(
        content=data,
        media_type=meta['media_type'],
        headers={'Content-Disposition': _paper_disposition(meta['filename'], 'artifact.bin')},
    )


@app.post("/api/assistant/review", dependencies=[Depends(require_render_account)])
def assistant_review(body: ReviewRequest):
    from er_generator import SpecError, normalize_spec
    from model_review import review_model

    if len(render_request_body(body.spec, "png")) > RENDER_REQUEST_LIMIT:
        raise HTTPException(413, "规格太大")
    try:
        model = normalize_spec(body.spec, report_isolated=False)
        validate_web_spec(model)
        spec = public_spec(model)
    except SpecError as error:
        raise HTTPException(422, str(error)) from None
    if body.semantic:
        from llm_providers import apply_active_to_environ
        apply_active_to_environ()
    return review_model(spec, body.text, semantic=body.semantic)


@app.post("/api/assistant/review-usecase", dependencies=[Depends(require_render_account)])
def assistant_review_usecase(body: UseCaseReviewRequest):
    from er_generator import SpecError
    from llm_providers import apply_active_to_environ
    from model_review import review_usecase

    if len(render_request_body(body.spec, "png", kind="usecase")) > RENDER_REQUEST_LIMIT:
        raise HTTPException(413, "用例图草稿太大")
    if not acquire_slot(usecase_review_slot):
        raise HTTPException(429, "正在审查另一份用例图", headers={"Retry-After": "5"})
    try:
        apply_active_to_environ()
        return review_usecase(body.text, body.spec)
    except SpecError as error:
        raise HTTPException(422, str(error)) from None
    finally:
        usecase_review_slot.release()


@app.post("/api/generate", dependencies=[Depends(require_render_account)])
def generate(request: DiagramGenerateRequest):
    from er_generator import LLMConfigurationError, LLMError, LLMTimeoutError, spec_from_text
    from llm_providers import apply_active_to_environ

    apply_active_to_environ()
    try:
        model, _ = spec_from_text(request.text, retries=1, timeout=MODEL_REQUEST_TIMEOUT,
                                  total_timeout=MODEL_GENERATION_BUDGET,
                                  validate=validate_generated_spec, retry_disconnect=True,
                                  validate_final=validate_generated_connectivity,
                                  entity_limit=WEB_MAX_ENTITIES, relation_limit=WEB_MAX_RELATIONS,
                                  generation_rules=WEB_GENERATION_RULES, on_usage=record_usage,
                                  context_suffix=shared_context(request.business, "er"))
    except LLMConfigurationError:
        raise HTTPException(status_code=503, detail="未配置可用的大模型，请到 API 平台接入并启用渠道") from None
    except LLMTimeoutError as error:
        logger.warning("Model generation timed out: %s", error)
        raise HTTPException(status_code=504, detail=str(error)) from None
    except LLMError as error:
        logger.warning("Model generation failed: %s", error)
        raise HTTPException(status_code=502, detail=str(error)) from None
    from spec_acceptance import accept_spec
    public = public_spec(model)
    return {"spec": public, "acceptance": accept_spec(request.text, public)}


def generate_interaction(request, kind, generator, rules, **options):
    """Shared HTTP contract for interaction diagrams; generators retain their own retries."""
    from er_generator import LLMConfigurationError, LLMError, LLMTimeoutError, SpecError, SpecSizeError
    from llm_providers import apply_active_to_environ
    from spec_acceptance import accept_spec

    label = {"review": "审查范围", "business": "business model", "flow": "节点或连线", "usecase": "参与者或用例", "sequence": "参与者或消息"}[kind]
    apply_active_to_environ()
    try:
        _, public = generator(
            request.text, timeout=MODEL_REQUEST_TIMEOUT,
            total_timeout=MODEL_GENERATION_BUDGET, on_usage=record_usage,
            generation_rules=rules,
            **options,
            **({"context_suffix": shared_context(request.business, kind)} if isinstance(request, DiagramGenerateRequest) else {}),
        )
        if len(json.dumps({"spec": public}, ensure_ascii=False).encode("utf-8")) > RENDER_REQUEST_LIMIT:
            raise SpecSizeError(f"JSON 规格太大，请减少{label}")
    except LLMConfigurationError:
        raise HTTPException(503, "未配置可用的大模型，请到 API 平台接入并启用渠道") from None
    except LLMTimeoutError as error:
        logger.warning("%s generation timed out: %s", kind, error)
        raise HTTPException(504, str(error)) from None
    except SpecError as error:
        logger.warning("%s generation rejected: %s", kind, error)
        raise HTTPException(502, f"模型规格未通过校验：{error}") from None
    except LLMError as error:
        logger.warning("%s generation failed: %s", kind, error)
        raise HTTPException(502, str(error)) from None
    if kind in {"flow", "business", "review"}:
        return {"spec": public}
    return {"spec": public, "acceptance": accept_spec(request.text, public, kind)}


class CompareReviewRequest(GenerateRequest):
    review: ReviewInput


@app.post("/api/generate-compare-review", dependencies=[Depends(require_render_account)])
def compare_review(request: CompareReviewRequest):
    from compare_review import review_from_text
    return generate_interaction(request, "review", review_from_text, "", review=request.review)


@app.post("/api/generate-business", dependencies=[Depends(require_render_account)])
def generate_business(request: GenerateRequest):
    from business_model import business_from_text
    return generate_interaction(request, "business", business_from_text, "")


@app.post("/api/generate-flow", dependencies=[Depends(require_render_account)])
def generate_flow(request: DiagramGenerateRequest):
    from flow_generator import flow_from_text
    return generate_interaction(request, "flow", flow_from_text, "")


@app.post("/api/generate-usecase", dependencies=[Depends(require_render_account)])
def generate_usecase(request: DiagramGenerateRequest):
    from usecase_generator import USECASE_WEB_RULES, usecase_from_text
    return generate_interaction(request, "usecase", usecase_from_text, USECASE_WEB_RULES)


@app.post("/api/generate-sequence", dependencies=[Depends(require_render_account)])
def generate_sequence(request: DiagramGenerateRequest):
    from sequence_generator import SEQUENCE_WEB_RULES, sequence_from_text
    return generate_interaction(request, "sequence", sequence_from_text, SEQUENCE_WEB_RULES)


@app.post("/api/render")
def render(spec: dict, username: Annotated[str, Depends(require_render_account)],
           format: Literal["png", "svg", "pdf"] = "png",
           aspect: Literal["auto", "16:9", "4:3", "1:1", "9:16"] = "auto"):
    request = render_request_body(spec, format, aspect)
    if len(request) > RENDER_REQUEST_LIMIT:
        raise HTTPException(status_code=413, detail="JSON 规格太大")
    if not acquire_slot(render_slot):
        raise HTTPException(status_code=429, detail="正在为另一份规格出图，请稍后重试", headers={"Retry-After": "5"})
    try:
        try:
            result = run_render_worker(request)
        except subprocess.TimeoutExpired:
            raise HTTPException(status_code=504, detail="排版超时，请减少实体或联系后重试") from None
        if result.returncode:
            logger.error("Render worker failed: %s", result.stderr[-2000:].decode("utf-8", errors="replace"))
            raise HTTPException(status_code=500, detail="出图失败，请检查服务端的中文字体和运行日志")
        payload = json.loads(result.stdout)
        if "error" in payload:
            logger.warning("Render rejected (%s, %s layout): %s", format,
                           "manual" if "positions" in spec else "automatic", payload["error"])
            error = HTTPException(status_code=422, detail=payload["error"])
            error.layout_quality = payload.get('layoutQuality', layout_quality())
            raise error
        if not payload.get("overview", {}).get("url") or not payload.get("entities"):
            logger.error("Render worker did not produce a complete diagram set")
            raise HTTPException(status_code=500, detail="出图结果不完整，请重新排版")
        return payload
    finally:
        render_slot.release()


@app.post("/api/render-usecase")
def render_usecase(spec: dict, username: Annotated[str, Depends(require_render_account)],
                   format: Literal["png", "svg", "pdf"] = "png",
                   aspect: Literal["auto", "16:9", "4:3", "1:1", "9:16"] = "auto"):
    return render_interaction(spec, format, aspect, "usecase")


@app.post("/api/render-sequence")
def render_sequence(spec: dict, username: Annotated[str, Depends(require_render_account)],
                    format: Literal["png", "svg", "pdf"] = "png",
                    aspect: Literal["auto", "16:9", "4:3", "1:1", "9:16"] = "auto"):
    return render_interaction(spec, format, aspect, "sequence")


def render_interaction(spec, format, aspect, kind):
    """Run the shared worker protocol without merging diagram layout engines."""
    label, objects = ("用例图", "参与者或用例") if kind == "usecase" else ("时序图", "参与者或消息")
    request = render_request_body(spec, format, aspect, kind=kind)
    if len(request) > RENDER_REQUEST_LIMIT:
        raise HTTPException(status_code=413, detail="JSON 规格太大")
    if not acquire_slot(render_slot):
        raise HTTPException(status_code=429, detail="正在为另一份规格出图，请稍后重试", headers={"Retry-After": "5"})
    try:
        try:
            result = run_render_worker(request)
        except subprocess.TimeoutExpired:
            raise HTTPException(status_code=504, detail=f"{label}排版超时，请减少{objects}后重试") from None
        if result.returncode:
            failure_id = uuid4().hex[:12]
            logger.error("%s render worker failed: id=%s exit_code=%s format=%s aspect=%s\n%s", kind,
                         failure_id, result.returncode, format, aspect,
                         result.stderr[-6000:].decode("utf-8", errors="replace"))
            raise HTTPException(status_code=500, detail=f"{label}渲染进程异常（诊断编号 {failure_id}）")
        try:
            payload = json.loads(result.stdout)
            if not isinstance(payload, dict):
                raise ValueError("render worker returned a non-object payload")
        except (ValueError, UnicodeError) as error:
            failure_id = uuid4().hex[:12]
            logger.error("%s render worker failed: id=%s invalid response: %s", kind, failure_id, error)
            raise HTTPException(status_code=500, detail=f"{label}渲染返回异常（诊断编号 {failure_id}）") from None
        if "error" in payload:
            logger.warning("%s render rejected (%s): %s", kind, format, payload["error"])
            error = HTTPException(status_code=422, detail=payload["error"])
            error.layout_quality = payload.get('layoutQuality', layout_quality())
            raise error
        if not payload.get("overview", {}).get("url"):
            logger.error("%s render worker did not produce overview", kind)
            raise HTTPException(status_code=500, detail=f"{label}出图结果不完整，请重新排版")
        return payload
    finally:
        render_slot.release()


def render_request_body(spec, image_format, aspect="auto", kind="er"):
    return json.dumps({"kind": kind, "spec": spec, "format": image_format, "aspect": aspect},
                      ensure_ascii=False).encode("utf-8", "backslashreplace")


def validate_generated_spec(model):
    from er_generator import SpecError, SpecSizeError

    validate_web_spec(model)
    if any(name.startswith("*") for entity in model["ents"] for name, _ in entity["attrs"]):
        raise SpecError("属性名称不能以 * 开头，请用 pk 字段或字符串前缀标记主键")
    if len(render_request_body(public_spec(model), "png")) > RENDER_REQUEST_LIMIT:
        raise SpecSizeError("JSON 规格太大，请减少实体、联系或属性")


def validate_generated_connectivity(model):
    from er_generator import SpecConnectivityError, isolated_entity_names

    if len(model["ents"]) > 1:
        isolated = isolated_entity_names(model)
        if isolated:
            raise SpecConnectivityError("以下实体未连接其他实体：「" + "」、「".join(isolated) + "」")


def read_attribute_positions(spec, model, positions):
    from er_generator import SpecError
    values = spec.get('attributePositions')
    if 'attributePositions' not in spec:
        return None
    if positions is None or not isinstance(values, list) or len(values) != len(model['rels']):
        raise SpecError('属性坐标须与联系顺序一一对应，并同时提供实体坐标')
    for relation, points in zip(model['rels'], values):
        if not isinstance(points, list) or len(points) != len(relation['attrs']):
            raise SpecError('属性坐标数量与当前联系属性不一致')
        for point in points:
            if (not isinstance(point, list) or len(point) != 2
                    or any(type(v) not in (int, float) or not -48 <= v <= 48 for v in point)):
                raise SpecError('属性布局坐标无效')
    return values


def read_positions(spec, model):
    from er_generator import SpecError

    if "positions" not in spec:
        return None
    positions = spec["positions"]
    names = [entity["name"] for entity in model["ents"]]
    if not isinstance(positions, dict) or positions.keys() != set(names):
        raise SpecError("布局坐标必须与当前实体一一对应")
    ordered = []
    for name in names:
        point = positions[name]
        if (not isinstance(point, list) or len(point) != 2
                or any(type(value) not in (int, float) or not -48 <= value <= 48 for value in point)):
            raise SpecError(f"实体“{name}”的布局坐标无效")
        ordered.append(tuple(point))
    return ordered


# Logical chart fonts → candidate basenames / absolute paths.
# Search order in resolve_render_font: FONT_PATH (simsun only) → repo fonts/ → Windows Fonts → system paths.
RENDER_FONT_FILES = {
    "simsun": "simsun.ttc",
    "simhei": "simhei.ttf",
    "msyh": "msyh.ttc",
    "simkai": "simkai.ttf",
    "simfang": "simfang.ttf",
}
RENDER_FONT_CANDIDATES = {
    "simsun": [
        "simsun.ttc",
        "/usr/share/fonts/opentype/noto/NotoSerifCJK-Regular.ttc",
        "/usr/share/fonts/opentype/noto/NotoSerifCJKsc-Regular.otf",
        "/usr/share/fonts/truetype/noto/NotoSerifCJKsc-Regular.otf",
        "/usr/share/fonts/truetype/arphic/uming.ttc",
    ],
    "simhei": [
        "simhei.ttf",
        "/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc",
        "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc",
        "/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc",
        "/usr/share/fonts/truetype/noto/NotoSansCJKsc-Bold.otf",
    ],
    "msyh": [
        "msyh.ttc",
        "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc",
        "/usr/share/fonts/truetype/noto/NotoSansCJKsc-Regular.otf",
        "/usr/share/fonts/truetype/wqy/wqy-microhei.ttc",
    ],
    "simkai": [
        "simkai.ttf",
        "/usr/share/fonts/truetype/arphic/ukai.ttc",
        "/usr/share/fonts/opentype/noto/NotoSerifCJK-Regular.ttc",
        "/usr/share/fonts/truetype/noto/NotoSerifCJKsc-Regular.otf",
    ],
    "simfang": [
        "simfang.ttf",
        "/usr/share/fonts/truetype/arphic/uming.ttc",
        "/usr/share/fonts/opentype/noto/NotoSerifCJK-Regular.ttc",
        "/usr/share/fonts/truetype/noto/NotoSerifCJKsc-Regular.otf",
    ],
}
RENDER_FONT_LABELS = {
    "simsun": "宋体",
    "simhei": "黑体",
    "msyh": "微软雅黑",
    "simkai": "楷体",
    "simfang": "仿宋",
}
def _project_fonts_dir() -> Path:
    env = os.environ.get("SEMANTIC_SAND_FONTS_DIR", "").strip()
    if env:
        return Path(env)
    return Path(__file__).resolve().parent / "fonts"


PROJECT_FONTS_DIR = _project_fonts_dir()


def _windows_fonts_dir() -> Path:
    return Path(os.environ.get("WINDIR", "C:/Windows")) / "Fonts"


def resolve_render_font(name: str) -> Path | None:
    """Return the first installed file for a logical font id, or None."""
    import er_generator as er

    candidates: list[str] = []
    local_name = RENDER_FONT_FILES.get(name)
    if local_name:
        candidates.append(str(PROJECT_FONTS_DIR / local_name))
    candidates.extend(RENDER_FONT_CANDIDATES.get(name) or [])
    if name == "simsun":
        candidates.extend(er.FONT_CANDIDATES)
        env = os.environ.get("FONT_PATH")
        if env:
            candidates.insert(0, env)
    windir = _windows_fonts_dir()
    seen: set[str] = set()
    for item in candidates:
        path = Path(item)
        if not path.is_absolute():
            path = windir / item
        key = str(path).lower()
        if key in seen:
            continue
        seen.add(key)
        if path.is_file():
            return path
    return None


def list_render_fonts() -> list[dict]:
    fonts = []
    for font_id, label in RENDER_FONT_LABELS.items():
        path = resolve_render_font(font_id)
        if path is None:
            continue
        try:
            actual = render_font_name(path)
        except (OSError, RuntimeError, ValueError):
            continue
        display = label if path.name.lower() == RENDER_FONT_FILES[font_id] else f"{actual}（替代{label}）"
        fonts.append({"id": font_id, "label": display, "file": path.name})
    return fonts


def render_font_name(path: Path) -> str:
    from matplotlib import font_manager
    font = font_manager.get_font(str(path))
    if not all(ord(char) in font.get_charmap() for char in '中文学生课程图'):
        raise ValueError('字体不含必需中文字符')
    family = font.family_name
    aliases = {'Noto Serif CJK JP': '思源宋体 CJK', 'Noto Serif CJK SC': '思源宋体 SC',
               'Noto Sans CJK JP': '思源黑体 CJK', 'Noto Sans CJK SC': '思源黑体 SC',
               'AR PL UKai CN': '文鼎楷体', 'AR PL UMing CN': '文鼎明体'}
    return aliases.get(family, family)


def check_render_fonts():
    path = resolve_render_font('simsun')
    if path is None:
        raise RuntimeError('未找到默认中文字体。请运行 deploy/install-fonts.sh 或配置 FONT_PATH，参见 fonts/README.md。')
    try:
        actual = render_font_name(path)
    except (OSError, RuntimeError, ValueError) as error:
        raise RuntimeError('默认字体无法读取或缺少中文字形，请检查 FONT_PATH 与 fonts/README.md。') from error
    logging.getLogger('uvicorn.error').info('Default chart font: %s (%s)', actual, path.name)
    if path.name.lower() != 'simsun.ttc':
        logging.getLogger('uvicorn.error').info('Using a substitute for SimSun; layout metrics may differ from Windows.')


def read_render_style(spec):
    import er_generator as er
    import usecase_generator as uc

    style = spec.get("renderStyle", {})
    if not isinstance(style, dict):
        raise er.SpecError("绘图样式必须是对象")
    name = style.get("font", "simsun")
    size = style.get("fontSize", 10.5)
    width = style.get("lineWidth", 0.5)
    if not isinstance(name, str) or name not in RENDER_FONT_FILES:
        raise er.SpecError("不支持的字体")
    if type(size) not in (int, float) or size not in (9, 10.5, 12, 14, 16, 18):
        raise er.SpecError("字号须选择 9、10.5、12、14、16 或 18 磅")
    if type(width) not in (int, float) or width not in (0.25, 0.5, 0.75, 1, 1.5, 2):
        raise er.SpecError("线宽须选择 0.25、0.5、0.75、1、1.5 或 2 磅")
    font = resolve_render_font(name)
    if font is None:
        available = "、".join(item["label"] for item in list_render_fonts()) or "无"
        raise er.SpecError(f"服务器未安装所选字体（当前可用：{available}）")
    er.FONT_SIZE = uc.USECASE_TEXT_SIZE = float(size)
    er.LINE_W = uc.USECASE_LINE_WIDTH = float(width)
    return str(font)


def render_in_worker(request):
    from er_generator import SpecError, matplotlib, normalize_spec, render_spec

    image_format = request["format"]
    mime_type = {"png": "image/png", "svg": "image/svg+xml", "pdf": "application/pdf"}[image_format]
    try:
        spec = request["spec"]
        font = read_render_style(spec)
        model = normalize_spec(spec)
        validate_web_spec(model)
        positions = read_positions(spec, model)
        relation_positions = {}
        if "relationPositions" in spec:
            points = spec["relationPositions"]
            if positions is None or not isinstance(points, list) or len(points) != len(model["rels"]):
                raise SpecError("联系坐标须与规格中的联系顺序一一对应，并同时提供实体坐标")
            for index, point in enumerate(points):
                if point is None:
                    continue
                if (not isinstance(point, list) or len(point) != 2
                        or any(type(value) not in (int, float) or not -48 <= value <= 48 for value in point)):
                    raise SpecError(f"第 {index + 1} 条联系的布局坐标无效")
                relation_positions[index] = tuple(point)
        aspect = request.get("aspect", "auto")
        attribute_positions = read_attribute_positions(spec, model, positions)
        canvas_ratio = None if aspect == "auto" else tuple(map(int, aspect.split(":")))
        from layout_budget import er_layout_budget
        budget = er_layout_budget(model)
        with matplotlib.rc_context({"text.parse_math": False, "text.usetex": False, "svg.fonttype": "path", "pdf.fonttype": 42}):
            diagrams = render_spec(model, image_format=image_format, font=font, **budget, positions=positions,
                                   canvas_ratio=canvas_ratio,
                                   relation_positions=relation_positions, attribute_positions=attribute_positions)
    except SpecError as error:
        return {"error": str(error), "layoutQuality": layout_quality(getattr(error, 'layout_quality', None))}
    entities = []
    for diagram in diagrams:
        data = base64.b64encode(diagram["content"]).decode("ascii")
        image = {"filename": diagram["filename"], "url": f"data:{mime_type};base64,{data}"}
        if diagram["entity"] is None:
            overview = image
            layout = diagram["layout"]
        else:
            entities.append(dict(image, entity=diagram["entity"], frame=diagram["layout"]))
    return {"overview": overview, "entities": entities, "layout": layout,
            "layoutQuality": layout_quality(layout.get('quality'))}


def render_usecase_in_worker(request):
    from er_generator import SpecError, SpecSizeError, matplotlib
    from usecase_generator import (
        normalize_usecase_spec, read_dependency_label_positions, read_usecase_positions, render_usecase_spec,
    )

    image_format = request["format"]
    mime_type = {"png": "image/png", "svg": "image/svg+xml", "pdf": "application/pdf"}[image_format]
    try:
        spec = request["spec"]
        font = read_render_style(spec)
        model = normalize_usecase_spec(spec)
        positions = read_usecase_positions(spec, model)
        label_positions = read_dependency_label_positions(spec, model)
        aspect = request.get("aspect", "auto")
        canvas_ratio = None if aspect == "auto" else tuple(map(int, aspect.split(":")))
        with matplotlib.rc_context({"text.parse_math": False, "text.usetex": False, "svg.fonttype": "path", "pdf.fonttype": 42}):
            diagrams = render_usecase_spec(
                model, image_format=image_format, font=font, canvas_ratio=canvas_ratio, positions=positions,
                label_positions=label_positions,
            )
    except (SpecError, SpecSizeError) as error:
        return {"error": str(error), "layoutQuality": layout_quality(getattr(error, 'layout_quality', None))}
    overview = None
    layout = None
    for diagram in diagrams:
        data = base64.b64encode(diagram["content"]).decode("ascii")
        overview = {"filename": diagram["filename"], "url": f"data:{mime_type};base64,{data}"}
        layout = diagram.get("layout")
    if overview is None:
        return {"error": "用例图没有生成任何图片"}
    return {"overview": overview, "entities": [], "layout": layout,
            "layoutQuality": layout_quality((layout or {}).get('useCaseQuality'))}


def render_sequence_in_worker(request):
    from er_generator import SpecError, SpecSizeError, matplotlib
    from sequence_generator import normalize_sequence_spec, read_sequence_positions, render_sequence_spec

    image_format = request["format"]
    mime_type = {"png": "image/png", "svg": "image/svg+xml", "pdf": "application/pdf"}[image_format]
    try:
        spec = request["spec"]
        font = read_render_style(spec)
        model = normalize_sequence_spec(spec)
        positions = read_sequence_positions(spec, model)
        aspect = request.get("aspect", "auto")
        canvas_ratio = None if aspect == "auto" else tuple(map(int, aspect.split(":")))
        with matplotlib.rc_context({"text.parse_math": False, "text.usetex": False, "svg.fonttype": "path", "pdf.fonttype": 42}):
            diagrams = render_sequence_spec(
                model, image_format=image_format, font=font, canvas_ratio=canvas_ratio,
                positions=positions,
            )
    except (SpecError, SpecSizeError) as error:
        return {"error": str(error), "layoutQuality": layout_quality(getattr(error, 'layout_quality', None))}
    overview = None
    layout = None
    for diagram in diagrams:
        data = base64.b64encode(diagram["content"]).decode("ascii")
        overview = {"filename": diagram["filename"], "url": f"data:{mime_type};base64,{data}"}
        layout = diagram.get("layout")
    if overview is None:
        return {"error": "时序图没有生成任何图片"}
    return {"overview": overview, "entities": [], "layout": layout,
            "layoutQuality": layout_quality((layout or {}).get('sequenceQuality'))}


def render_worker_payload(inbound):
    if inbound.get("kind") == "usecase":
        return render_usecase_in_worker(inbound)
    if inbound.get("kind") == "sequence":
        return render_sequence_in_worker(inbound)
    return render_in_worker(inbound)


def run_render_worker_main() -> None:
    """stdin/stdout render worker used by the resident pool, one-shot fallback, and frozen sidecars."""
    os.environ.setdefault("MPLBACKEND", "Agg")
    # Frozen Windows builds read pipes with the ANSI code page unless told otherwise.
    # The API always sends UTF-8 JSON, including Chinese entity names.
    if os.environ.get("SEMANTIC_SAND_RENDER_WORKER") == "resident":
        from render_pool import read_frame, write_frame
        while True:
            frame = read_frame(sys.stdin.buffer)
            if frame is None:
                return
            inbound = json.loads(frame.decode("utf-8"))
            with redirect_stdout(sys.stderr):
                payload = render_worker_payload(inbound)
            write_frame(sys.stdout.buffer, json.dumps(payload, ensure_ascii=False).encode("utf-8"))
        return
    inbound = json.loads(sys.stdin.buffer.read().decode("utf-8"))
    with redirect_stdout(sys.stderr):
        payload = render_worker_payload(inbound)
    sys.stdout.buffer.write(json.dumps(payload, ensure_ascii=False).encode("utf-8"))


if __name__ == "__main__":
    run_render_worker_main()
