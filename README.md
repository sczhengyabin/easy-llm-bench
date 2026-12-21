# LLM Bench

Measure Prefill / Decode behaviour of a local OpenAI-compatible model service with a single `easy-llm-bench.html` file. The UI is bilingual (Chinese / English); styles, scripts, and charts are all inlined — no frameworks, CDNs, build steps, or runtime dependencies.

Docs: [English](README.md) · [中文](README_zh.md)

![Benchmark settings and live test plan](screenshot-en.png)

## Quick start

1. Open `easy-llm-bench.html` in Chrome / Edge.
2. Fill in the API Base URL (e.g. `http://localhost:8000/v1`), click **Get models** and pick a model or type a custom ID; fill in the API Key when authentication is required (kept in page memory only, never written to configs or history).
3. Under **Bench parameters**, set input lengths and maximum output tokens for Prefill and Decode. Prefill runs first by default. Clear either row’s input lengths to skip that phase.
4. Review the input lengths, concurrency levels and request counts in **Test plan**, then click **Start measurement**. Counts exclude warm-up requests. Hover over settings for details.

Direct browser requests require the server to allow CORS (including the OPTIONS preflight for JSON POST; with a key set, `Authorization` must be allowed). The origin of a `file://` page is `null`; if the browser blocks it, run `python3 -m http.server 8080 --bind 127.0.0.1` in this directory and visit <http://127.0.0.1:8080> (static files only; cross-port access to the model service still requires CORS).

## What it measures

**Context sizing** applies to both Prefill and Decode. Levels specify target input tokens, so 64K means 65,536 tokens. Budget checks use the target. Hover over a result cell for the server-reported mean `usage.prompt_tokens` when available. Saved levels retain their numeric values but now represent target tokens instead of characters. Comparisons across sizing methods or ratios show raw speeds only.

- **Estimate from characters** (default) makes no extra requests. Adjust the starting estimate of 2.5 characters per token between 1 and 8 to suit the model.
- **Calibrate with vLLM /tokenize** measures chat inputs before timing and adjusts log lengths iteratively. For a base URL of `https://host/proxy/v1`, route `POST /proxy/tokenize` through your proxy as well. An unavailable endpoint or failure to converge stops the run. Prefill generates fresh logs per request. Decode calibrates once per context length and reuses the cutoff across categories and concurrency levels. The reference message targets 99.5–100% of the requested size. Other categories may differ due to directives and chat templates. Calibration adds setup time for long inputs.

**Prefill: random long input.** Prefill has its own context levels, defaulting to 2K / 8K / 32K; up to 16 custom levels (1K–1024K, `K`/`M` shorthand and decimals allowed). Every request regenerates synthetic logs (random identifier plus re-randomized content throughout, not a nonce appended to one fixed text); the random content sits at the start of the user message with a short task appended, and no fixed system message is added. Output cap defaults to 16 tokens — the focus is how TTFT moves with input size. Character count ≠ token count: actual input tokens come from the server's `usage`, and records keep the input fingerprint and character counts for verification.

**Decode shares a fixed context.** All concurrent requests in a group use the same prompt. Categories change only the final directive. Concurrency levels share the same logs, with shorter contexts using prefixes of longer ones. This measures shared-prefix generation and does not reproduce the KV capacity demands of independent long contexts. Comparisons across different Decode context sharing strategies show raw speeds only. Model output may still vary by engine even at temperature 0. Output cap defaults to 512 tokens. The four task categories can be selected individually or combined and are reported separately:

| Category | Fixed directive at the start of the prompt |
|---|---|
| Deep thinking | `请深度思考，谨慎决定后再做回答。` |
| Creative writing / Code generation / Cyclic counting | `不要思考。` |

**Code generation** asks for a playable Tetris game in one HTML file with inline CSS and JavaScript, a 10×20 Canvas board, and no external dependencies. **Cyclic counting** asks for `1 2 3 4 5 6 7 8 9 10` repeated 1,000 times on one line, with a single space between numbers. It is unchecked by default and provides a deliberately predictable workload for speculative decoding. The long requested count makes it less likely that the task ends before the default 512-token cap. Both tests measure generation speed, not whether the game or count is completed.

Prompt directives are best-effort. Reasoning models may still generate hidden reasoning.

**vLLM enhanced mode** is off by default. Enabling it sends `return_token_ids: true` for every Decode category, including warm-ups. This overrides the matching extra JSON key and leaves EOS handling unchanged. Prefill and compatibility probes are unaffected. Disable the option if the server rejects this parameter.

Under the Decode settings there is an optional **Extra JSON to disable thinking** field. It takes a JSON object and its fields are merged into the top-level `/chat/completions` request body — the same way an SDK's `extra_body` merges — not sent under an `extra_body` wrapper; blank or `{}` keeps the existing behaviour. Example: `{"chat_template_kwargs":{"enable_thinking":false}}` — whether it has any effect depends on the upstream model and service, the page only forwards it. It applies only to creative writing, code generation and cyclic counting (including their category-matched warm-up rounds), never to deep reasoning, Prefill, or the compatibility/usage probe, and the prompt-level directives above still apply. Keys the page owns, such as `model`, `messages`, `stream` and `max_tokens`, cannot be overridden. Unlike the API Key, this field is part of the saved settings and history, so do not put credentials in it.

## Key rules

- Enter the **Context window limit** in tokens under **Context** (`400K` / `1M` supported); the rule is `concurrency × (level context + maxTokens of the mode) ≤ limit`, where concurrency is that Decode level's concurrency and is always 1 for Prefill (measured at fixed single concurrency). Over-budget groups are skipped by default (marked "Skipped: over limit" in the Decode matrix, reason on hover); checking **Force run** runs them anyway.
- **Prefill runs first: one formal request per selected Prefill context at fixed single concurrency**. Prefill does not use the concurrency levels at all — each selected level of the Prefill block's own context list gets exactly 1 formal request at c=1, so its formal sample count is 1 per context and its values appear in the Prefill table only (never in the Decode matrices). Every Prefill group completes before the first Decode group starts.
- **Decode follows the concurrency levels as the outermost loop**: all Decode groups run first at c=1, then c=2, c=4; levels never interleave. The Decode groups are built from the Decode block's own selected context levels (which need not match the Prefill ones). Each group runs one round per level (a round = as many in-flight requests as that level's concurrency), so the Decode formal sample count equals the concurrency level. Total formal requests = number of Prefill context groups + number of Decode base groups × Σ concurrency levels; over-limit groups are still skipped and left out of that total unless **Force run** is checked.
- **Automatic warm-up (default)** sends one request per Decode concurrency level using the longest runnable context, the first eligible category and an output cap of 1 token. The status strip above results shows the level and completed request count. Prefix reuse depends on the server template and cache retention. Prefill warms up once with fresh random input at its longest runnable level. Skipped groups are excluded based on the measurement budget. Force run uses the longest configured level. Warm-ups are excluded from results. You can also select one warm-up per group or turn warm-up off.
- `temperature` is fixed at 0; `maxTokens` is set independently per mode; groups run sequentially and formal requests are not retried automatically.
- Under HTTP/1.1, high concurrency is additionally limited by the browser's connection pool; interpret alongside server-side metrics — this is not a replacement for server-side load testing.

## UI Language

The **中文 / EN** switch in the top-left brand block, next to the logo, changes the UI language; the choice is stored in `localStorage` (`llm-bench-lang-v1`) and, on first open, the browser language decides. Switching immediately redraws the config area, results area, history, and baseline comparison.

The English catalog is the `#bench-i18n` script in the file: the Chinese source text is the key and missing entries fall back to Chinese as-is, so translations can be added incrementally. Language affects UI copy only — the prompts (random context, category directives, custom prompt) are not translated, so both languages send the exact same requests, and history is unaffected; engine-generated Chinese (stage names, group names, over-limit reasons) is localized at display time.

## Results

- The top status bar keeps exactly three things: **current measurement item**, **Passed / Tested / Total items** (Passed = items whose group's requests all succeeded; hover for request-level detail) and **total run time**.
- Four summary cards under it read the viewed run at a glance; a card that the run has nothing to back shows `—`:
  - **Peak Prefill effective tok/s** — the highest effective Prefill rate (`prompt_tokens / TTFT seconds`) across the Prefill context levels; a proxy that includes queueing, network and first-token overhead.
  - **Fastest single-route Decode** is the highest per-route speed across groups.
  - **Peak aggregate Decode throughput** is the highest aggregate speed across groups.
  - **Exact 8K Prefill TTFT** — TTFT of an exactly 8K Prefill level, in seconds; `—` when no such level ran (8K not configured, skipped as over limit, or a level set that never lands on 8K).
- The results body is one page with no chart / concurrency / view switches and no speed-metric switch: every cell gives both speeds at once, so there is nothing to flip. The left side is the **Prefill table**: one row per selected Prefill context length, a proportional bar plus the TTFT in seconds.
- The right side holds **one matrix per selected Decode category, all shown at once** (there is no category selector, view switch, or tab filter): rows = the selected Decode context length levels, columns = concurrency levels. Heatmap shading follows aggregate throughput, not the per-request rate.
- **A c1 cell prints one rate only**: per-request and aggregate throughput are identical at concurrency 1, so it shows one number with nothing beside it.
- **A c>1 cell prints both speeds on one line**: `123.1 | 492.4` — the group's per-request mean tok/s first, its aggregate tok/s second. The order is fixed — there is no primary-metric switch to pick between them.
- Over-limit groups read "Skipped: over limit" in place (reason on hover); a group still in flight reads `Running 0 / 4` (finished / planned requests), and cells missing the metric show `—`.
- With several categories selected the matrices scroll vertically together; when the window is too narrow for a matrix, that matrix scrolls horizontally inside its own box, so the page itself never scrolls sideways.
- **Baseline comparison** shows mean speed (tok/s) per group as “baseline → current” with percentage changes. ▲ means faster and ▼ means slower. Values refresh during a run. Unfinished groups show “—”.
- **Local history keeps up to 50 runs**, named "model + time" by default, with inline rename (double-click the name) and multi-select delete; differing parameters are annotated. Saved runs are made smaller by deduplicating repeated data and, where the browser supports it, by gzip compression — this only means less storage is used, not a fixed or guaranteed ratio. History written by earlier versions stays readable. When browser storage runs short, fewer entries are kept rather than losing the newest run: the oldest are evicted first so the latest one is saved; if even a single run cannot fit, the history already saved is left untouched and the page indicates that this run was not saved. A run keeps the category labels it was measured with, so a snapshot may predate a category prompt change; when the two runs' stored Decode prompts differ, that group is marked "task differs" and shows only the raw "baseline → current" values, without a percentage.
- On desktop, the connection settings share the top row with the brand, so the results start directly below the connection settings.
- Results stay in the page and local history; there are no CSV or JSON downloads.

## Metric definitions

| Metric | Definition |
|---|---|
| TTFT | From request start to the first non-empty content / reasoning delta; role-only deltas and heartbeats are filtered out |
| End-to-end latency | From request start to `[DONE]` or a clean EOF with a termination marker, including delivery of the final usage |
| Prefill approximate rate | `prompt_tokens / TTFT seconds`; a proxy that includes queuing, network, and first-token overhead |
| Individual request Decode rate | Generated IDs after the first chunk divided by first-to-last output seconds. Without complete IDs, the numerator is `completion_tokens - 1`. Requires two output events. C1 uses this rate directly |
| TPOT (approximate) | Reciprocal of the Decode approximate rate, in ms/token |
| Concurrent Decode throughput | Sum of output tokens within the full-concurrency interval across all requests divided by the interval in seconds |
| Concurrent Decode speed per route | Aggregate throughput divided by concurrency |
| P50 / P95 | Nearest-rank percentiles over successful requests, kept in the run data but not displayed |

**Full concurrency** starts just after the latest first output and includes the earliest last output. Requests run to completion. Output outside the interval and time waiting for usage are excluded. Hover over a cell for the duration and counting method. Both speeds are unavailable if a request fails, lacks usable counts, or the streams have no common interval. Comparisons against older concurrent results show raw rates only.

**Counting priority** applies independently per stream. Enhanced mode first sums the lengths of `choices[0].token_ids` inside the interval, including chunks without visible text and excluding `prompt_token_ids`. Complete IDs work without usage. Missing, invalid or inconsistent IDs trigger a fallback to differences in cumulative `completion_tokens` per chunk. With only final usage, the estimate uses the fraction of output characters inside the interval.

**SSE chunks are not tokens.** Chunking and network buffering affect timing. Without complete IDs, Decode speed requires full usage and an observable reasoning stream if reasoning tokens are reported. Warm-ups and probes are excluded. Keep the page in the foreground.

## Development verification

Tests load the engine embedded in the HTML; `tests/` takes no part in the running page (Node.js 22+; covering SSE / UTF-8 chunk boundaries, usage, errors, cancellation, timeouts, concurrency, random context, category prompts, and metric definitions):

```sh
node --test decode-window.test.cjs
node --test "tests/*.test.js"
```

Local mock endpoint (Python standard library, no real model; normal streaming, reasoning streaming, no usage, errors, truncated stream, slow response). Its timing deliberately imitates a real inference server: TTFT grows with prompt tokens (linear plus a quadratic attention term) and slows down under batch contention, Decode speed and output length depend on the task category (creative writing / deep thinking / code generation / cyclic counting each come with its own output length and tok/s), SSE emits 3-8 tokens per chunk, and higher concurrency makes each stream slower while aggregate throughput grows sub-linearly:

```sh
python3 tests/mock-server/mock_server.py --port 8766
```

Set the API base URL to `http://127.0.0.1:8766/v1`. Its numbers only validate functionality and say nothing about real model performance.
