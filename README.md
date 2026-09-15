# LLM Bench

Test a local OpenAI-compatible model service with a single `easy-llm-bench.html` file. The UI is bilingual (Chinese / English); styles, scripts, and SVG charts are all inlined — no frameworks, CDNs, build steps, or runtime dependencies.

Docs: [English](README.md) · [中文](README_zh.md)

## Usage

1. Open `easy-llm-bench.html` in Chrome / Edge.
2. Fill in the API Base URL, e.g. `http://localhost:8000/v1` or `http://localhost:1234/v1`.
3. Click **Get models** to load the model list; click the model input (or the arrow on its right) to expand the full list, filter while typing, or just type a custom model ID. Fill in the API Key when authentication is required.
4. Use the toggle switches to enable the items you want to measure (**Prefill** and **Decode** can be enabled together and measured in the same run), configure the parameters (concurrency accepts `1,2,4` for a concurrency sweep; the "Context window limit" field at the top lets over-budget combinations be skipped automatically), then click **Start measurement**. Supplementary notes for settings live in native hover tooltips (on the input when there is one, otherwise on the small heading); the page no longer shows long blocks of inline explanation.

Uses the `/models` and streaming `/chat/completions` endpoints. `/v1` is appended automatically to a bare root URL; custom paths are kept as-is. The API Key is used only in page memory and is never saved to configs, history, or reports.

Direct browser requests require the server to allow CORS (including the OPTIONS preflight for JSON POST; with a key set, `Authorization` must be allowed). The origin of a `file://` page is usually `null`. If opening the file directly is blocked by the browser, you can serve this directory with:

```sh
python3 -m http.server 8080 --bind 127.0.0.1
```

Then visit <http://127.0.0.1:8080>. This only serves static pages; cross-port access to the model service still requires CORS. On connection failures, check the address, the server's CORS setup, and the browser's local network access permission.

## UI Language

The **中文 / EN** switch in the top-right corner changes the UI language; the choice is stored in `localStorage` (`llm-bench-lang-v1`). On first open, the browser language decides (`zh*` → Chinese, everything else → English). Switching immediately redraws the config area, results area, history, and baseline comparison; a running view follows the switch as well.

- The English catalog is the `#bench-i18n` script in the file: the Chinese source text is the key; missing entries fall back to Chinese as-is, so translations can be added incrementally.
- Language affects UI copy only: the prompts (random context, category directives, custom prompt) are not translated, so both languages send the exact same requests, and history and export files are unaffected.
- Engine-generated Chinese (stage names, group names, over-limit reasons) is localized at display time by rules; field names and data in exported JSON / CSV stay as-is (CSV headers are already English).

## Measurement items (multiple can be checked)

Prefill and Decode share one set of context length levels, expanded in a single run as levels × concurrency levels, with results landing in the same line chart and heatmap.

### Prefill: random long input

- Defaults to groups of **2K / 8K / 32K**; up to 16 custom levels, each 1K–256K. Inputs accept `K`/`M` shorthand (1K = 1024 characters, 1M = 1024K, case-insensitive, decimals like `1.5K` allowed), or plain character counts; separators can be English/Chinese commas, the ideographic comma, or spaces, e.g. `2K, 16K, 128K`.
- **Context lengths are shown in K/M everywhere** (up to 2 decimals): level feedback, table column headers, and group names (e.g. `Prefill 8K 上下文` → `Prefill 8K context`) all display in K; export files keep the raw character counts for verification.
- Every formal request and every warm-up request generates brand-new synthetic logs: a random identifier at the start, with timestamps, node names, numbers, and record content re-randomized throughout; it is not a nonce appended to the end of one fixed long text.
- The random content sits at the start of the user message, with a short task appended at the end; no fixed system message is added.
- At most 16 output tokens by default, `temperature` fixed at 0; the focus is how time to first token changes with input size.
- **Character count is not token count**: the actual input token count comes from the server's `usage`. Records keep the input fingerprint, a head excerpt, and the actual character count for verification.
- Prefill's randomization aims to reduce prefix cache hits for user context; the server's chat template, model residency, and other caches are not controlled by the browser.

### Decode: random context + task directive

Each Decode request = **a random context prefix at the same context length level as Prefill** + a category instruction (with a fixed thinking directive); the instruction always sits at the end of the prompt, so Decode also carries a controllable-size context load. Across context levels within one category, **all levels share the same random text, and a smaller level is a character prefix of a larger one**; all requests in a group (including each one within a concurrency level) also reuse the same prompt, so prefix cache hits occur across levels and across concurrency levels (Prefill does the opposite: re-randomizing per request to keep the cache as cold as possible). The four task categories can be selected individually or combined, and each is reported separately:

- Creative writing: story creation.
- Deep thinking: multi-dimensional analysis and reasoning.
- Code generation: cache implementation and test code.
- Structured output: JSON generation.

Output cap defaults to 512 tokens (Prefill defaults to 16; the two are set independently), `temperature` fixed at 0. Category directives are hardcoded in the page (there is no unified appended-requirement input anymore); see the table below and the category notes for the full text. The server may stop early; reports keep the actual output token count and `finish_reason`.

Each category directive starts with a fixed thinking directive, meant to reduce run-to-run variance caused by the thinking phase of reasoning models:

| Category | Fixed directive at the start of the prompt |
|---|---|
| Deep thinking | `请深度思考，谨慎决定后再做回答。` |
| Creative writing / Code generation / Structured output | `不要思考。` |

The directives live in the prompt and are best-effort: reasoning models may still produce hidden thinking (in that case the group's Decode speed and TPOT are left empty, while the end-to-end rate is kept); explicit server-side thinking switches (e.g. `chat_template_kwargs.enable_thinking`, `think: false`) are never sent by this page. Selecting "Deep thinking" does not automatically enable any service-specific thinking parameter.

Prefill and Decode can be checked together and measured in one run (`maxTokens` set independently); neither has **a "repeat count" option**: with concurrency `1,2,4`, each group at each level runs **one round only**, one round = as many in-flight requests as that level's concurrency, so concurrency is always fully exercised and the sample count is set by the concurrency level. Warm-up defaults to "Auto": on entering each concurrency level, one short Decode round at the **shortest level** runs first (concurrency = that level), then one single-concurrency Prefill request at the **longest level** (once for the whole run), neither counted in the statistics; it can also be switched to "1 per group" (the old behavior) or "Off". This is because the two workloads cache differently: Decode's KV prefix cache is keyed by content (vLLM block hash chains / SGLang radix tree) and only gets warm with the real prompt; CUDA graph applies to Decode only and replays batch buckets captured at startup, which client-side warm-up cannot change; Prefill's cache is deliberately kept cold, and per-group warm-up would only stuff one-shot entries into the cache tree and slow down later TTFT. A failed warm-up logs a warning and continues; only connection / authentication-level errors terminate the run.
`temperature` is fixed at 0 (sampling temperature is meaningless for speed measurement and only adds output-length jitter); `maxTokens` remains adjustable. Groups run sequentially, and formal requests are not retried automatically. The `usage` auto mode performs one compatibility probe before the formal test only, degrading for errors that clearly indicate the option is unsupported.

### Model context window limit (skip over-budget groups)

The "Context window limit" is entered in **tokens** on the server-address row at the top (supports `400K` / `1M`, the same unit as the context length levels; leave empty for no limit), and the **Force run** checkbox next to it is unchecked by default. The test is:

```text
concurrency × (the level's context + the mode's maxTokens) ≤ limit
```

Groups over budget are **skipped by default**: the line chart and heatmap show "Skipped: over limit", the status bar at the top annotates the number of skipped groups in the item count, the run notice gives the reason (e.g. `并发 2 ×（输入 4K + 输出 512）= 9.22K > 上限 5K`), and the exported CSV keeps one `skipped` row with the reason; checking **Force run** runs them anyway. The plan notice previews how many groups will be skipped before you click "Start measurement". Under this rule, with a 400K limit, 4-way 128K is skipped while single-request 128K is still measurable.

### Concurrency levels

The concurrency input accepts levels like `1,2,4` (deduplicated, ascending, each level 1–32, at most 8 levels). Semantics:

- **Concurrency levels form the outermost loop**: all groups run first at c=1, then c=2, c=4; levels never interleave, so high-concurrency requests cannot contaminate low-concurrency samples.
- **One round per group per level**: one round = as many requests as that level's concurrency; the formal sample count = the concurrency level (higher concurrency means more samples, and concurrency is always fully exercised — there is no under-count from "concurrency not filled"). Total formal requests = number of groups × Σ concurrency levels; warm-up (Auto) adds Σ concurrency levels (short-context Decode) + 1 (longest Prefill) more requests.
- **The results show one concurrency level and one metric at a time**: the top-right switches concurrency level via `c1 / c2 …` and the metric via `TTFT / Per-request tok/s / Aggregate tok/s`. Once selected: the line chart's X axis = context length levels, each line = one measurement item (Prefill dashed, the rest colored by category); the heatmap shows values and background colors for "task × context" under the same metric (TTFT normalized across the whole table; throughput normalized separately for Prefill / Decode, otherwise Decode would be flattened by Prefill).
- **The line chart supports hover readout**: moving the mouse over the chart snaps to the nearest context length level, draws a vertical dashed reference line, enlarges that column's data points, and floats out all values in the column (the header gives the level · metric · concurrency level and the better/worse direction, listing each measurement item by value; states like Skipped: over limit or No successful requests are labeled directly on the row; the overlay flips left near the right edge).
- The top of the results area is a status bar showing exactly three things: **current measurement item**, **Passed / Tested / Total items** (Passed = number of items whose group's requests all succeeded; hover for request-level detail), and **total elapsed time**; there are no metric cards — the TTFT mean and throughput for the selected concurrency level are read from the line chart / heatmap. Per-request speed and aggregate throughput **share the same denominator** (both divide by busy time = Σ per-request active windows ÷ concurrency), so **at concurrency 1 they are equal**; wall-clock throughput including dispatch gaps and tail idle time is in the exported JSON's `wallOutputThroughput` / `wallInputThroughput`. End-to-end, TPOT, token counts, and usage coverage live in the export files.
- Under HTTP/1.1, high concurrency is additionally limited by the browser's connection pool; interpret alongside server-side metrics.

## Metric definitions

| Metric | Definition |
|---|---|
| TTFT / time to first token | From request start to the first non-empty content / reasoning delta; role-only deltas and heartbeats are filtered out |
| First body latency | From request start to the first non-empty content; reported separately from first reasoning output |
| End-to-end latency | From request start to `[DONE]` or a clean EOF with a termination marker, including delivery of the final usage |
| Prefill approximate rate | `prompt_tokens / TTFT seconds`; a proxy that includes queuing, network, and first-token overhead — not pure server-side Prefill speed |
| Decode approximate rate | `(completion_tokens - 1) / (last output time − first output time)`; requires at least two output events and more than 1 token |
| TPOT (approximate) | Reciprocal of the Decode approximate rate, in ms/token |
| End-to-end output rate | `completion_tokens / end-to-end seconds`, including reasoning tokens reported by the server |
| Group output throughput | Effective output tokens (first token deducted per request, same basis as per-request) / **busy time** (Σ per-request active windows ÷ concurrency); equals the per-request speed at concurrency 1 |
| Wall-clock throughput (export only) | Total successful output tokens / the group's formal-test wall-clock time, including dispatch gaps and SSE tail idle; JSON fields `wallOutputThroughput` / `wallInputThroughput` |
| Per-request tok/s | Mean of each request's own rate (Prefill uses `prompt_tokens / TTFT`, Decode uses the generation rate); answers "how fast is one request" |
| Aggregate tok/s | Total successful tokens of the measurement item / formal window duration; answers "how fast is this whole level"; Prefill uses input tokens, Decode uses output tokens |
| P50 / P95 | Nearest-rank percentiles over successful requests, kept in the exported JSON/CSV; the results view shows means only to stay lean |

**An SSE chunk is not a token.** Decode rate is affected by server-side chunking and buffering and is labeled approximate only; chunk gaps must not be read as true per-token latency. If the server reports hidden reasoning tokens but provides no reasoning stream, Decode speed and TPOT are left empty; the end-to-end total output rate still has a well-defined basis.

Tokens are not estimated when usage is incomplete; missing metrics show `—`, and characters/second rates remain viewable. Throughput is computed only when usage is complete for all successful requests. Warm-up and the compatibility probe do not enter formal samples or the group throughput windows; total elapsed time covers the whole run. Success rate is successes / finished requests; cancelled requests count in the denominator and are marked separately; reports after a stop explicitly show partial results.

These are browser-side measurements, including network, browser connection queuing, and server-side scheduling. High concurrency under HTTP/1.1 is bounded by the browser's per-origin connection limit and cannot substitute for a server-side stress test. Keep the page in the foreground while testing, and compare models using the same parameters and browser conditions as much as possible.

## Results

- A "context × concurrency" line chart + heatmap (switched by concurrency level and metric; hovering the line chart shows all values for the current context length level). The page no longer has per-request detail or a request waterfall; per-request timing, output text, and error details all live in the exported JSON / CSV.
- The status bar at the top of the results area keeps exactly three pieces of information: the item currently being tested, successes / tested / total items (success = all requests in the group succeeded; hover for request-level detail), and total elapsed time; the page's top title bar keeps only the logo and export buttons.
- Supplementary notes for settings moved to native hover tooltips (attached to the input when there is one, otherwise to the small heading) and take no fixed layout space; Prefill / Decode are selected via toggle switches. There is no "metric definitions" card on the page anymore; this README's "Metric definitions" section is the authoritative reference.
- Baseline comparison **compares speed only**: per group it lists the "baseline → current" of `TTFT mean` and `speed tok/s mean`, with the percentage change alongside (TTFT: lower is better, ▲ means slower; speed uses the group's own basis — input tok/s for Prefill groups, generation tok/s for Decode groups, ▲ means faster). Success rate is no longer compared. Pairing is by "group identity + concurrency level"; when the two sides' concurrency levels or measurement items differ, matching groups are still compared and the mismatch is noted below the table. It also updates live during a run: groups not yet finished show "—" first, and it refreshes each time a group completes (judged by a value fingerprint, no pointless redraws).
- The last 10 local history entries, compared as baseline per matching group; differing parameters (including the context window limit and whether over-limit groups were force-run) are noted. History cards are collapsed by default (the title bar shows only the triangle arrow and the entry count); click the whole title bar to expand (the left triangle is keyboard-operable); expanded, the list is at most 5 records tall with scroll-wheel for more, and the expanded state is stored in localStorage.
- Every history entry has a name, defaulting to "model name + time"; click "Rename" or double-click the name to edit in place (Enter commits, Esc cancels, clearing restores the default name). The name is also used in the Baseline dropdown and the "history" notice bar.
- History entries support checkbox multi-select for batch deletion (the title bar shows "Delete selected (N)"); "Clear" still clears everything.
- JSON report and CSV detail export the results currently being viewed.
- Per request, content and reasoning each keep at most 32,768 characters (present only in the run object and export files; the page no longer shows detail); character counts are independent of content truncation. History keeps output excerpts, with counts, prompt snapshots, and performance metrics intact.

## Development verification

Tests load the inlined engine from the HTML directly; `tests/` does not participate in the page runtime.

```sh
node --test "tests/*.test.js"
```

Requires Node.js 22 or newer. Tests cover SSE / UTF-8 across chunk boundaries, final usage, cumulative usage, exceptions, cancellation, timeouts, concurrency, random context, category prompts, and statistical definitions.

Local browser mock endpoint (Python standard library, no real model):

```sh
python3 tests/mock-server/mock_server.py --port 8766
```

Visit <http://127.0.0.1:8766> and set the API address to `http://127.0.0.1:8766/v1`. The mock models cover normal streaming, reasoning streaming, no usage, errors, truncated streams, and slow responses. Their numbers exist only to verify functionality and do not represent real model performance.
