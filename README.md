# LLM Bench

Measure Prefill / Decode behaviour of a local OpenAI-compatible model service with a single `easy-llm-bench.html` file. The UI is bilingual (Chinese / English); styles, scripts, and charts are all inlined — no frameworks, CDNs, build steps, or runtime dependencies.

Docs: [English](README.md) · [中文](README_zh.md)

![Earlier results view: status bar, context × concurrency line chart and heatmap (data from the built-in mock server)](screenshot-en.png)

*The screenshot shows the earlier results layout (line chart + heatmap). Its status bar, history and baseline comparison are still current, but the **Export JSON / Export CSV** buttons it shows at the top right no longer exist — result export was removed, so results stay in the page and in local history — and the **中文 / EN** switch has moved from that top-right corner into the brand block at the top left next to the logo. Its left settings column also still has Prefill / Decode toggle switches, one context length field shared by both modes, and an estimated-formal-requests note — all three are gone now: Prefill and Decode each have their own context list and both run by default (see [Quick start](#quick-start)). The current results overview is described under [Results](#results). Data comes from the built-in mock server (see [Development verification](#development-verification)).*

## Quick start

1. Open `easy-llm-bench.html` in Chrome / Edge.
2. Fill in the API Base URL (e.g. `http://localhost:8000/v1`), click **Get models** and pick a model or type a custom ID; fill in the API Key when authentication is required (kept in page memory only, never written to configs or history).
3. Both phases are measured by default: the left settings column is split into a **Prefill block first, then a Decode block**, and each block carries its own prefilled context size list, so clicking **Start measurement** runs Prefill and then Decode with no mode switch to set. The two lists are independent, so the phases can measure different context length levels. To skip a phase, clear its context size list — an empty list means that phase does not run (and at least one list must be non-empty; with neither filled there is nothing to measure). Set the context levels (e.g. `2K,8K,32K`), the concurrency levels (`1,2,4`) and the other parameters, then click **Start measurement**.
4. Supplementary notes for every setting live in native hover tooltips (on the input when there is one, otherwise on the small heading).

Direct browser requests require the server to allow CORS (including the OPTIONS preflight for JSON POST; with a key set, `Authorization` must be allowed). The origin of a `file://` page is `null`; if the browser blocks it, run `python3 -m http.server 8080 --bind 127.0.0.1` in this directory and visit <http://127.0.0.1:8080> (static files only; cross-port access to the model service still requires CORS).

## What it measures

**Prefill: random long input.** Prefill has its own context levels, defaulting to 2K / 8K / 32K; up to 16 custom levels (1K–1024K, `K`/`M` shorthand and decimals allowed). Every request regenerates synthetic logs (random identifier plus re-randomized content throughout, not a nonce appended to one fixed text); the random content sits at the start of the user message with a short task appended, and no fixed system message is added. Output cap defaults to 16 tokens — the focus is how TTFT moves with input size. Character count ≠ token count: actual input tokens come from the server's `usage`, and records keep the input fingerprint and character counts for verification.

**Decode: random context + task directive.** Each request = a random context prefix at one of the selected Decode context levels (the Decode block's own list, independent of the Prefill levels) + a category directive (always at the end of the prompt). Within a category all levels share one random text and a smaller level is a character prefix of a larger one, and requests in a group reuse the same prompt, so prefix cache hits occur across levels and concurrency levels (Prefill does the opposite: re-randomizing per request to keep the cache cold). Output cap defaults to 512 tokens. The four task categories can be selected individually or combined and are reported separately:

| Category | Fixed directive at the start of the prompt |
|---|---|
| Deep thinking | `请深度思考，谨慎决定后再做回答。` |
| Creative writing / Code generation / Cyclic counting | `不要思考。` |

**Code generation** asks for a playable Tetris game in one HTML file with inline CSS and JavaScript, a 10×20 Canvas board, and no external dependencies. **Cyclic counting** asks for `1 2 3 4 5 6 7 8 9 10` repeated 1,000 times on one line, with a single space between numbers. It is unchecked by default and provides a deliberately predictable workload for speculative decoding. The long requested count makes it less likely that the task ends before the default 512-token cap. Both tests measure generation speed, not whether the game or count is completed.

The directives live in the prompt and are best-effort: reasoning models may still produce hidden thinking (then the group's Decode speed and TPOT are left empty while the end-to-end rate is kept).

Under the Decode settings there is an optional **Extra JSON to disable thinking** field. It takes a JSON object and its fields are merged into the top-level `/chat/completions` request body — the same way an SDK's `extra_body` merges — not sent under an `extra_body` wrapper; blank or `{}` keeps the existing behaviour. Example: `{"chat_template_kwargs":{"enable_thinking":false}}` — whether it has any effect depends on the upstream model and service, the page only forwards it. It applies only to creative writing, code generation and cyclic counting (including their category-matched warm-up rounds), never to deep reasoning, Prefill, or the compatibility/usage probe, and the prompt-level directives above still apply. Keys the page owns, such as `model`, `messages`, `stream` and `max_tokens`, cannot be overridden. Unlike the API Key, this field is part of the saved settings and history, so do not put credentials in it.

## Key rules

- **Context window limit is entered in tokens** on the top row (`400K` / `1M` supported); the rule is `concurrency × (level context + maxTokens of the mode) ≤ limit`, where concurrency is that Decode level's concurrency and is always 1 for Prefill (measured at fixed single concurrency). Over-budget groups are skipped by default (marked "Skipped: over limit" in the Decode matrix, reason on hover); checking **Force run** runs them anyway.
- **Prefill runs first: one formal request per selected Prefill context at fixed single concurrency**. Prefill does not use the concurrency levels at all — each selected level of the Prefill block's own context list gets exactly 1 formal request at c=1, so its formal sample count is 1 per context and its values appear in the Prefill table only (never in the Decode matrices). Every Prefill group completes before the first Decode group starts.
- **Decode follows the concurrency levels as the outermost loop**: all Decode groups run first at c=1, then c=2, c=4; levels never interleave. The Decode groups are built from the Decode block's own selected context levels (which need not match the Prefill ones). Each group runs one round per level (a round = as many in-flight requests as that level's concurrency), so the Decode formal sample count equals the concurrency level. Total formal requests = number of Prefill context groups + number of Decode base groups × Σ concurrency levels; over-limit groups are still skipped and left out of that total unless **Force run** is checked.
- **Warm-up defaults to "Auto"**: one single request (c1) at the longest *runnable* Prefill context length is sent before the first runnable Prefill group — the length respects the context budget unless **Force run** is checked, so it is not the longest configured level when that one is skipped; on actually entering a Decode concurrency level, one short-context Decode round at the shortest level runs first (concurrency = that level, once per level). That per-level Decode warm-up runs as the **first selected category**, so it carries the optional extra JSON only when that warm-up category is one of the eligible three; this rule keeps the existing behaviour. Neither enters the statistics. A phase whose context list is empty is skipped and warms nothing: Prefill-only sends just the long Prefill request, Decode-only runs just the per-level Decode rounds. Decode's KV prefix cache is keyed by content and only gets warm with the real prompt, while Prefill's cache is deliberately kept cold. Can also be set to "1 per group" or "Off".
- `temperature` is fixed at 0; `maxTokens` is set independently per mode; groups run sequentially and formal requests are not retried automatically.
- Under HTTP/1.1, high concurrency is additionally limited by the browser's connection pool; interpret alongside server-side metrics — this is not a replacement for server-side load testing.

## UI Language

The **中文 / EN** switch in the top-left brand block, next to the logo, changes the UI language; the choice is stored in `localStorage` (`llm-bench-lang-v1`) and, on first open, the browser language decides. Switching immediately redraws the config area, results area, history, and baseline comparison.

The English catalog is the `#bench-i18n` script in the file: the Chinese source text is the key and missing entries fall back to Chinese as-is, so translations can be added incrementally. Language affects UI copy only — the prompts (random context, category directives, custom prompt) are not translated, so both languages send the exact same requests, and history is unaffected; engine-generated Chinese (stage names, group names, over-limit reasons) is localized at display time.

## Results

- The top status bar keeps exactly three things: **current measurement item**, **Passed / Tested / Total items** (Passed = items whose group's requests all succeeded; hover for request-level detail) and **total run time**.
- Four summary cards under it read the viewed run at a glance; a card that the run has nothing to back shows `—`:
  - **Peak Prefill effective tok/s** — the highest effective Prefill rate (`prompt_tokens / TTFT seconds`) across the Prefill context levels; a proxy that includes queueing, network and first-token overhead.
  - **Fastest group-average single-route Decode** — the highest group mean of the per-request Decode rate (`(completion_tokens - 1) / (last output time − first output time)`).
  - **Peak aggregate Decode throughput** — the highest group aggregate Decode tok/s (effective output tokens ÷ busy time).
  - **Exact 8K Prefill TTFT** — TTFT of an exactly 8K Prefill level, in seconds; `—` when no such level ran (8K not configured, skipped as over limit, or a level set that never lands on 8K).
- The results body is one page with no chart / concurrency / view switches and no speed-metric switch: every cell gives both speeds at once, so there is nothing to flip. The left side is the **Prefill table**: one row per selected Prefill context length, a proportional bar plus the TTFT in seconds.
- The right side holds **one matrix per selected Decode category, all shown at once** (there is no category selector, view switch, or tab filter): rows = the selected Decode context length levels, columns = concurrency levels. Heatmap shading follows aggregate throughput, not the per-request rate.
- **A c1 cell prints one rate only**: per-request and aggregate throughput are identical at concurrency 1, so it shows one number with nothing beside it.
- **A c>1 cell prints both speeds on one line**: `123.1 | 492.4` — the group's per-request mean tok/s first, its aggregate tok/s second. The order is fixed — there is no primary-metric switch to pick between them.
- Over-limit groups read "Skipped: over limit" in place (reason on hover); a group still in flight reads `Running 0 / 4` (finished / planned requests), and cells missing the metric show `—`.
- With several categories selected the matrices scroll vertically together; when the window is too narrow for a matrix, that matrix scrolls horizontally inside its own box, so the page itself never scrolls sideways.
- **Baseline comparison compares speed only**: per group it lists `TTFT mean` and `speed tok/s mean` as "baseline → current" with percentage deltas (lower TTFT is better, ▲ means slower; speed uses the group's own unit, ▲ means faster). It refreshes while a run is in progress; groups not finished yet show "—".
- **Local history keeps up to 50 runs**, named "model + time" by default, with inline rename (double-click the name) and multi-select delete; differing parameters are annotated. Saved runs are made smaller by deduplicating repeated data and, where the browser supports it, by gzip compression — this only means less storage is used, not a fixed or guaranteed ratio. History written by earlier versions stays readable. When browser storage runs short, fewer entries are kept rather than losing the newest run: the oldest are evicted first so the latest one is saved; if even a single run cannot fit, the history already saved is left untouched and the page indicates that this run was not saved. A run keeps the category labels it was measured with, so a snapshot may predate a category prompt change; when the two runs' stored Decode prompts differ, that group is marked "task differs" and shows only the raw "baseline → current" values, without a percentage.
- On desktop, the connection settings share the top row with the brand, so the results start directly below the connection settings.
- Results stay in the page and local history; there are no CSV or JSON downloads.

## Metric definitions

| Metric | Definition |
|---|---|
| TTFT | From request start to the first non-empty content / reasoning delta; role-only deltas and heartbeats are filtered out |
| End-to-end latency | From request start to `[DONE]` or a clean EOF with a termination marker, including delivery of the final usage |
| Prefill approximate rate | `prompt_tokens / TTFT seconds`; a proxy that includes queuing, network, and first-token overhead |
| Decode approximate rate | `(completion_tokens - 1) / (last output time − first output time)`; requires at least two output events |
| TPOT (approximate) | Reciprocal of the Decode approximate rate, in ms/token |
| Per-request / aggregate tok/s | Per-request = mean of the per-request rates; aggregate = successful tokens / formal window (input tokens for Prefill, output tokens for Decode) |
| Group output throughput | Effective output tokens / **busy time** (Σ per-request active windows ÷ concurrency) — the same denominator as per-request speed, so the two are equal at concurrency 1; the wall-clock variant including dispatch gaps is kept in the run data but not displayed |
| P50 / P95 | Nearest-rank percentiles over successful requests, kept in the run data but not displayed |

**SSE chunks are not tokens.** Decode rate is affected by server-side chunking and buffering and is only approximate; when the server reports hidden reasoning tokens without a reasoning stream, Decode speed and TPOT are left empty. Tokens are never estimated without complete `usage`, missing metrics show `—`, and throughput is computed only when usage is present for all successful requests. Warm-up and the compatibility probe never enter the formal samples. All of this is measured browser-side, including network and browser connection queueing: keep the page in the foreground and compare models under identical parameters.

## Development verification

Tests load the engine embedded in the HTML; `tests/` takes no part in the running page (Node.js 22+; covering SSE / UTF-8 chunk boundaries, usage, errors, cancellation, timeouts, concurrency, random context, category prompts, and metric definitions):

```sh
node --test "tests/*.test.js"
```

Local mock endpoint (Python standard library, no real model; normal streaming, reasoning streaming, no usage, errors, truncated stream, slow response). Its timing deliberately imitates a real inference server: TTFT grows with prompt tokens (linear plus a quadratic attention term) and slows down under batch contention, Decode speed and output length depend on the task category (creative writing / deep thinking / code generation / cyclic counting each come with its own output length and tok/s), SSE emits 3-8 tokens per chunk, and higher concurrency makes each stream slower while aggregate throughput grows sub-linearly:

```sh
python3 tests/mock-server/mock_server.py --port 8766
```

Set the API base URL to `http://127.0.0.1:8766/v1`. Its numbers only validate functionality and say nothing about real model performance.
