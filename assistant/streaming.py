"""Request-scoped progress; never publish router prompts or credentials."""
from contextvars import ContextVar
import json
from time import monotonic

sink = ContextVar('assistant_stream_sink', default=None)


def stream_response(body, authorization, runner, scope):
    from queue import Queue, Empty, Full
    import anyio
    from fastapi import HTTPException
    from fastapi.responses import StreamingResponse
    from starlette.concurrency import run_in_threadpool
    from request_scope import current_scope
    from request_limits import BusyError
    events = Queue(maxsize=512)
    started = monotonic()
    observed = {'answer_events': 0, 'reasoning_events': 0, 'first_answer_ms': None}
    def publish(event):
        if scope and scope.cancelled.is_set():
            return
        # Network backpressure must not hold a model lease indefinitely.
        try:
            events.put_nowait(event)
        except Full:
            pass  # final result is sent separately, not dropped
    terminal = []
    def work():
        marker = sink.set(publish)
        scope_marker = current_scope.set(scope)
        try:
            terminal.append({'type': 'result', 'data': runner(body, authorization)})
        except (HTTPException, BusyError) as error:
            terminal.append({'type': 'error', 'status': getattr(error, 'status_code', 429),
                             'text': str(getattr(error, 'detail', error))})
        except Exception:
            terminal.append({'type': 'error', 'status': 500, 'text': '助手执行失败，请重试。'})
        finally:
            current_scope.reset(scope_marker)
            sink.reset(marker)
    async def generate():
        try:
            async with anyio.create_task_group() as group:
                async def run():
                    await run_in_threadpool(work)
                group.start_soon(run)
                yield 'data: ' + json.dumps({'type': 'status', 'text': '正在处理…'}, ensure_ascii=False) + '\n\n'
                while True:
                    try:
                        event = events.get_nowait()
                    except Empty:
                        if terminal:
                            data = terminal[0].get('data')
                            if isinstance(data, dict):
                                data['stream_observation'] = {**observed, 'result_ms': round((monotonic() - started) * 1000)}
                            yield 'data: ' + json.dumps(terminal[0], ensure_ascii=False) + '\n\n'
                            break
                        await anyio.sleep(.05)
                        continue
                    if event.get('type') == 'answer':
                        observed['answer_events'] += 1
                        if observed['first_answer_ms'] is None:
                            observed['first_answer_ms'] = round((monotonic() - started) * 1000)
                    elif event.get('type') == 'reasoning':
                        observed['reasoning_events'] += 1
                    yield 'data: ' + json.dumps(event, ensure_ascii=False) + '\n\n'
        finally:
            if scope:
                scope.cancelled.set()
    return StreamingResponse(generate(), media_type='text/event-stream',
                             headers={'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no'})


def emit(kind, text):
    callback = sink.get()
    if callback and isinstance(text, str) and text:
        callback({'type': kind, 'text': text})
    if isinstance(text, str) and text:
        try:
            from .jobs import current_job, publish
            job_id = current_job.get()
            if job_id:
                publish(job_id, {'type': kind, 'text': text})
        except Exception:
            return


def review_delta():
    buffer, published = '', 0
    def callback(kind, text):
        nonlocal buffer, published
        if kind == 'reasoning':
            emit('reasoning', text)
            return
        from .limits import STREAM_SSE_BUFFER_MAX

        buffer = (buffer + text)[:STREAM_SSE_BUFFER_MAX]
        start = buffer.find('[')
        if start < 0:
            return
        pos, items = start + 1, []
        while pos < len(buffer):
            while pos < len(buffer) and buffer[pos] in ' \n\r\t,':
                pos += 1
            try:
                value, end = json.JSONDecoder().raw_decode(buffer, pos)
            except ValueError:
                break
            if not isinstance(value, dict):
                break
            items.append(value)
            pos = end
        for value in items[published:6]:
            if isinstance(value.get('object'), str) and isinstance(value.get('message'), str):
                emit('answer', f"{value['object']}：{value['message']}\n")
        published = len(items)
    return callback
