# Direct Anthropic provider

Direct profiles keep their existing endpoint and credentials. The shared gateway recognizes the exact `api.anthropic.com` host and translates its internal chat messages into `POST /v1/messages`. OpenRouter and other compatible hosts retain their existing protocol.

- Requests use `x-api-key` and API version `2026-10-21`. No sampling fields are sent on this version.
- Tool loops enable automatic five-minute prompt caching. Single plain requests do not request cache writes.
- System prompts, tool calls, and tool results translate into native blocks. Explicit output schemas use `output_config.format`; JSON-object mode is expressed as a prompt instruction and still needs application validation.
- Native assistant content is retained as opaque continuation data between tool turns, including signed thinking blocks. It is not included in the visible answer or sent to another provider/model. Context fitting never truncates signed blocks.
- Native SSE is bounded and preserves content order, tool arguments, signatures, and cumulative token usage. An interrupted or errored stream is not accepted as a complete result.
- The shared company-chat settlement prices native calls individually, including cache reads/writes. Opus/Sonnet 5.5 cache reads cost 5% of base input. Haiku 5.5 uses its higher input/output rates only when that individual call exceeds 100,000 total input tokens, including cached input. Missing prices or usage remain unknown.

Rates and protocol checked against official documentation on **2026-11-30**:

- [API versioning](https://platform.claude.com/docs/en/api/versioning)
- [Prompt caching](https://platform.claude.com/docs/en/build-with-claude/prompt-caching)
- [Thinking with tools](https://platform.claude.com/docs/en/build-with-claude/thinking-tool-workflows)
- [Streaming](https://platform.claude.com/docs/en/build-with-claude/streaming)
- [Structured outputs](https://platform.claude.com/docs/en/build-with-claude/structured-outputs)
- [Pricing](https://platform.claude.com/docs/en/about-claude/pricing)

Regression tests use mocked responses and credentials. No paid provider calls or production data are required.
