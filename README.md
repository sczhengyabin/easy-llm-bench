# LLM Bench

Measure Prefill / Decode behaviour of a local OpenAI-compatible model service with a single `easy-llm-bench.html` file. The UI is bilingual (Chinese / English); styles, scripts, and SVG charts are all inlined — no frameworks, CDNs, build steps, or runtime dependencies.

Docs: [English](README.md) · [中文](README_zh.md)

![Results view: status bar, context × concurrency line chart and heatmap (concurrency level c2, metric Per-request tok/s, data from the built-in mock server)](screenshot-en.png)

*Screenshot data comes from the built-in mock server (see [Development verification](#development-verification)).*

## Quick start

1. Open `easy-llm-bench.html` in Chrome / Edge.
2. Fill in the API Base URL (e.g. `http://localhost:8000/v1`), click **Get models** and pick a model or type a custom ID; fill in the API Key when authentication is required (kept in page memory only, never written to configs, history, or exports).
3. Use the toggle switches to pick **Prefill** / **Decode** (both can be on and measured in one run), set the context length levels (`2K,8K,32K`), the concurrency levels (`1,2,4`) and the other parameters, then click **Start measurement**.
4. Supplementary notes for every setting live in native hover tooltips (on the input when there is one, otherwise on the small heading).

Direct browser requests require the server to allow CORS (including the OPTIONS preflight for JSON POST; with a key set, `Authorization` must be allowed). The origin of a `file://` page is `null`; if the browser blocks it, run `python3 -m http.server 8080 --bind 127.0.0.1` in this directory and visit <http://127.0.0.1:8080> (static files only; cross-port access to the model service still requires CORS).

## What it measures

**Prefill: random long input.** Levels default to 2K / 8K / 32K; up to 16 custom levels (1K–256K, `K`/`M` shorthand and decimals allowed). Every request regenerates synthetic logs (random identifier plus re-randomized content throughout, not a nonce appended to one fixed text); the random content sits at the start of the user message with a short task appended, and no fixed system message is added. Output cap defaults to 16 tokens — the focus is how TTFT moves with input size. Character count ≠ token count: actual input tokens come from the server's `usage`, and records keep the input fingerprint and character counts for verification.

**Decode: random context + task directive.** Each request = a random context prefix at the same context length level as Prefill + a category directive (always at the end of the prompt). Within a category all levels share one random text and a smaller level is a character prefix of a larger one, and requests in a group reuse the same prompt, so prefix cache hits occur across levels and concurrency levels (Prefill does the opposite: re-randomizing per request to keep the cache cold). Output cap defaults to 512 tokens. The four task categories can be selected individually or combined and are reported separately:

| Category | Fixed directive at the start of the prompt |
|---|---|
| Deep thinking | `请深度思考，谨慎决定后再做回答。` |
| Creative writing / Code generation / Structured output | `不要思考。` |

The directives live in the prompt and are best-effort: reasoning models may still produce hidden thinking (then the group's Decode speed and TPOT are left empty while the end-to-end rate is kept); this page never sends server-specific thinking parameters.

## Key rules

- **Context window limit is entered in tokens** on the top row (`400K` / `1M` supported); the rule is `concurrency × (level context + maxTokens of the mode) ≤ limit`, where concurrency is that Decode level's concurrency and is always 1 for Prefill (measured at fixed single concurrency). Over-budget groups are skipped by default (marked Skipped: over limit in the chart, kept as a `skipped` row with the reason in the CSV); checking **Force run** runs them anyway. The plan notice previews how many groups will be skipped before you start, and shows the actual planned formal request count computed after excluding those skipped groups (with **Force run** checked, over-limit groups are included, so the count matches what will really be sent).
- **Prefill runs first: one formal request per context at fixed single concurrency**. Prefill does not use the concurrency levels at all — each context level gets exactly 1 formal request at c=1, so its formal sample count is 1 per context and its values appear only in the c1 view. Every Prefill group completes before the first Decode group starts.
- **Decode follows the concurrency levels as the outermost loop**: all Decode groups run first at c=1, then c=2, c=4; levels never interleave. Each group runs one round per level (a round = as many in-flight requests as that level's concurrency), so the Decode formal sample count equals the concurrency level. Total formal requests = number of Prefill context groups + number of Decode base groups × Σ concurrency levels; over-limit groups are still skipped and left out of that total unless **Force run** is checked.
- **Warm-up defaults to "Auto"**: one single request (c1) at the longest *runnable* Prefill context length is sent before the first runnable Prefill group — the length respects the context budget unless **Force run** is checked, so it is not the longest configured level when that one is skipped; on actually entering a Decode concurrency level, one short-context Decode round at the shortest level runs first (concurrency = that level, once per level). Neither enters the statistics. A single-mode run warms only its own mode: Prefill-only sends just the long Prefill request, Decode-only runs just the per-level Decode rounds. Decode's KV prefix cache is keyed by content and only gets warm with the real prompt, while Prefill's cache is deliberately kept cold. Can also be set to "1 per group" or "Off".
- `temperature` is fixed at 0; `maxTokens` is set independently per mode; groups run sequentially and formal requests are not retried automatically.
- Under HTTP/1.1, high concurrency is additionally limited by the browser's connection pool; interpret alongside server-side metrics — this is not a replacement for server-side load testing.

## UI Language

The **中文 / EN** switch in the top-right corner changes the UI language; the choice is stored in `localStorage` (`llm-bench-lang-v1`) and, on first open, the browser language decides. Switching immediately redraws the config area, results area, history, and baseline comparison.

The English catalog is the `#bench-i18n` script in the file: the Chinese source text is the key and missing entries fall back to Chinese as-is, so translations can be added incrementally. Language affects UI copy only — the prompts (random context, category directives, custom prompt) are not translated, so both languages send the exact same requests, and history and export files are unaffected; engine-generated Chinese (stage names, group names, over-limit reasons) is localized at display time.

## Results

- The status bar shows exactly three things: **current measurement item**, **Passed / Tested / Total items** (Passed = items whose group's requests all succeeded; hover for request-level detail), and **total run time**. There are no metric cards — read TTFT and throughput for the selected concurrency level from the line chart / heatmap.
- One concurrency level and one metric at a time (`c1 / c2 …` and `TTFT / Per-request tok/s / Aggregate tok/s` in the top right); only the c1 view carries Prefill values, higher concurrency views show Decode only. The line chart's X axis = context length levels, each line = one measurement item; the heatmap shows values and background colors for "task × context" (TTFT normalized across the whole table, throughput normalized separately for Prefill / Decode).
- The line chart supports hover readout: it snaps to the nearest context length level, draws a vertical dashed guide, enlarges the data points, and floats out all values of that column (the header gives level · metric · concurrency level and the better/worse direction).
- **Baseline comparison compares speed only**: per group it lists `TTFT mean` and `speed tok/s mean` as "baseline → current" with percentage deltas (lower TTFT is better, ▲ means slower; speed uses the group's own unit, ▲ means faster). It refreshes while a run is in progress; groups not finished yet show "—".
- The last 10 runs are kept in local history, named "model + time" by default, with inline rename (double-click the name) and multi-select delete; differing parameters are annotated.
- Export the currently viewed run as a JSON report and CSV details: per-request timing, output text, end-to-end latency, TPOT, token counts, P50/P95, wall-clock throughput, and usage coverage live only in the export files. Output and reasoning text are capped at 32,768 characters each per request.

## Metric definitions

| Metric | Definition |
|---|---|
| TTFT | From request start to the first non-empty content / reasoning delta; role-only deltas and heartbeats are filtered out |
| End-to-end latency | From request start to `[DONE]` or a clean EOF with a termination marker, including delivery of the final usage |
| Prefill approximate rate | `prompt_tokens / TTFT seconds`; a proxy that includes queuing, network, and first-token overhead |
| Decode approximate rate | `(completion_tokens - 1) / (last output time − first output time)`; requires at least two output events |
| TPOT (approximate) | Reciprocal of the Decode approximate rate, in ms/token |
| Per-request / aggregate tok/s | Per-request = mean of the per-request rates; aggregate = successful tokens / formal window (input tokens for Prefill, output tokens for Decode) |
| Group output throughput | Effective output tokens / **busy time** (Σ per-request active windows ÷ concurrency) — the same denominator as per-request speed, so the two are equal at concurrency 1; wall-clock figures including dispatch gaps are in the exported JSON as `wallOutputThroughput` / `wallInputThroughput` |
| P50 / P95 | Nearest-rank percentiles over successful requests, kept in the export files |

**SSE chunks are not tokens.** Decode rate is affected by server-side chunking and buffering and is only approximate; when the server reports hidden reasoning tokens without a reasoning stream, Decode speed and TPOT are left empty. Tokens are never estimated without complete `usage`, missing metrics show `—`, and throughput is computed only when usage is present for all successful requests. Warm-up and the compatibility probe never enter the formal samples. All of this is measured browser-side, including network and browser connection queueing: keep the page in the foreground and compare models under identical parameters.

## Development verification

Tests load the engine embedded in the HTML; `tests/` takes no part in the running page (Node.js 22+; covering SSE / UTF-8 chunk boundaries, usage, errors, cancellation, timeouts, concurrency, random context, category prompts, and metric definitions):

```sh
node --test "tests/*.test.js"
```

Local mock endpoint (Python standard library, no real model; normal streaming, reasoning streaming, no usage, errors, truncated stream, slow response). Its timing deliberately imitates a real inference server: TTFT grows with prompt tokens (linear plus a quadratic attention term) and slows down under batch contention, Decode speed and output length depend on the task category, SSE emits 3-8 tokens per chunk, and higher concurrency makes each stream slower while aggregate throughput grows sub-linearly:

```sh
python3 tests/mock-server/mock_server.py --port 8766
```

Set the API base URL to `http://127.0.0.1:8766/v1`. Its numbers only validate functionality and say nothing about real model performance.
