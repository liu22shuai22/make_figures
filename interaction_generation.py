"""Request attempts and time budgets shared by UML use-case and sequence generation."""
import time

from er_generator import (
    LLMConnectionClosedError, LLMStreamInterruptedError, LLMTimeoutError,
    LLMUpstreamUnavailableError, SILICONFLOW_BASE_URL, SpecError,
    extract_json, llm_chat, llm_settings,
)


class InteractionGeneration:
    def __init__(self, args, label, prompt, timeout, total_timeout, on_usage):
        self.settings = llm_settings(args)
        provider, model, _, base_url = self.settings
        siliconflow = provider == "openai" and (base_url or "").rstrip("/") == SILICONFLOW_BASE_URL
        self.modes = (False, True, False) if siliconflow else (True, False)
        self.label = label
        self.prompt = prompt
        self.timeout = timeout
        self.on_usage = on_usage
        self.last_reply = ""
        print(f"正在请求大模型生成{label}规格（{provider} / {model}）……", flush=True)
        self.deadline = time.monotonic() + total_timeout
        self.initial_deadline = self.deadline - min(30, total_timeout / 4)

    def _send(self, messages, prompt, remaining, *, stream):
        return llm_chat(messages, *self.settings, timeout=min(self.timeout, remaining),
                        system_prompt=prompt, stream=stream, on_usage=self.on_usage)

    def request(self, messages, deadline, parse, *, resume=None):
        for index, stream in enumerate(self.modes):
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise LLMTimeoutError(f"已达到{self.label}生成等待上限，请稍后重试")
            can_retry = index + 1 < len(self.modes)
            try:
                self.last_reply = self._send(messages, self.prompt, remaining / 2 if can_retry else remaining,
                                             stream=stream)
            except (LLMConnectionClosedError, LLMTimeoutError, LLMUpstreamUnavailableError) as error:
                if isinstance(error, LLMStreamInterruptedError) and error.partial:
                    try:
                        extract_json(error.partial)
                    except SpecError:
                        if resume is None:
                            self.last_reply = error.partial
                            raise
                        recovered = resume(error.partial, self._send, messages, self.prompt, deadline)
                        if recovered is not None:
                            return recovered
                    else:
                        self.last_reply = error.partial
                        return parse(self.last_reply)
                if not can_retry or deadline - time.monotonic() <= 1:
                    raise
                mode = "流式" if self.modes[index + 1] else "一次返回"
                print(f"{self.label}规格请求未完成（{error}），正在同一入口改用{mode}响应重试……", flush=True)
                continue
            return parse(self.last_reply)
