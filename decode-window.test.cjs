const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const html = fs.readFileSync(path.join(__dirname, 'easy-llm-bench.html'), 'utf8');
const engine = html.split('<script id="bench-engine">')[1].split('</script>')[0];

// Feed real SSE frames on a virtual clock. Final usage arrives well after the last output.
async function measure(lanes, { cumulative = false, omitUsage = -1, vllmEnhanced = false } = {}) {
  let now = 0, next = 0;
  const env = { performance: { now: () => now }, URL, TextDecoder, AbortController, setTimeout, clearTimeout };
  vm.runInNewContext(engine, env);
  const pending = [];
  function dispatch() {
    pending.sort((a, b) => a.t - b.t);
    const frame = pending.shift();
    now = frame.t;
    frame.resolve({ value: Buffer.from(frame.data), done: false });
  }
  function fetchImpl(url, options) {
    const body = JSON.parse(options.body);
    assert.equal(body.return_token_ids, vllmEnhanced || undefined);
    assert.equal(body.ignore_eos, undefined);
    const index = next++;
    const { events, total } = lanes[index];
    const usage = n => ({ prompt_tokens: 100, completion_tokens: n });
    const frames = events.map(([t, content, tokens, ids]) => ({
      t, data: 'data: ' + JSON.stringify({
        prompt_token_ids: [11, 12, 13], choices: [{ delta: { content }, token_ids: ids }],
        usage: cumulative ? usage(tokens) : null,
      }) + '\n\n',
    }));
    const end = { choices: [], usage: index === omitUsage ? null : usage(total) };
    frames.push({ t: 60000, data: 'data: ' + JSON.stringify(end) + '\n\ndata: [DONE]\n\n' });
    const reader = {
      read: () => new Promise(resolve => {
        pending.push({ ...frames.shift(), resolve });
        setImmediate(dispatch);
      }),
    };
    return { ok: true, status: 200, headers: { get: () => 'text/event-stream' }, body: { getReader: () => reader } };
  }
  const run = await env.LLMBench.run({
    endpoint: 'http://localhost', model: 'mock', modes: ['decode'], categories: ['creative'],
    lengthsByMode: { decode: [2048] }, concurrencyLevels: [lanes.length], rounds: 1,
    vllmEnhanced, warmupMode: 'off', usageMode: 'on',
  }, { fetchImpl });
  assert.equal(run.status, 'completed', run.error);
  const group = run.groups[0];
  assert.equal(group.summary.success, lanes.length, group.records[0].error);
  assert.equal(run.concurrencySummary[0].summary.outputThroughput, group.summary.outputThroughput);
  return group;
}

const lanes = [
  { events: [[100, 'a', 1], [500, 'b', 3], [2000, 'cc', 7], [4000, 'dd', 9]], total: 9 },
  { events: [[1000, 'a', 1], [1500, 'b', 4], [3000, 'cc', 8]], total: 8 },
  { events: [[300, 'a', 1], [2500, 'b', 6], [5000, 'cc', 8]], total: 8 },
  { events: [[400, 'a', 1], [1200, 'bb', 3], [6000, 'c', 4]], total: 4 },
];

test('C4 counts cumulative token deltas only in (1000, 3000] ms', async () => {
  const { summary: s } = await measure(lanes, { cumulative: true });
  assert.equal(s.decodeWindow.estimated, false);
  assert.equal(s.decodeWindow.ms, 2000);
  assert.equal(s.decodeWindow.tokens, 4 + 7 + 5 + 2);
  assert.equal(s.outputThroughput, 9);
  assert.equal(s.decodeTps.mean, 2.25);
});

test('C4 estimates each lane separately from final usage and character share', async () => {
  const { summary: s } = await measure(lanes);
  assert.equal(s.decodeWindow.estimated, true);
  assert.equal(s.decodeWindow.tokens, 9 * 2/6 + 8 * 3/4 + 8 * 1/4 + 4 * 2/4);
  assert.equal(s.outputThroughput, 6.5);
  assert.equal(s.decodeTps.mean, 1.625);
});

test('no overlap or incomplete usage leaves both rates unavailable', async () => {
  const early = { events: [[100, 'a'], [900, 'b']], total: 2 };
  for (const g of [await measure([early, lanes[1]]), await measure(lanes, { omitUsage: 2 })]) {
    assert.equal(g.summary.decodeTps.mean, null);
    assert.equal(g.summary.outputThroughput, null);
  }
});

test('C1 keeps its original first-to-last output formula', async () => {
  const { summary: s } = await measure([lanes[1]]);
  assert.equal(s.decodeTps.mean, 3.5);
  assert.equal(s.outputThroughput, 3.5);
});

const idLanes = [
  { events: [[100, 'a', 1, [1]], [1500, '', 2, [2, 3, 4]], [4000, 'b', 5, [5]]], total: 5 },
  { events: [[1000, 'ab', 2, [6, 7]], [3000, 'c', 3, [8]]], total: 3 },
];

test('token_ids take priority over usage, counting ID-only chunks and excluding prompt IDs', async () => {
  const { summary: s } = await measure(idLanes, { vllmEnhanced: true, cumulative: true });
  assert.equal(s.decodeWindow.tokens, 4);
  assert.equal(s.decodeWindow.sources.join(), 'token_ids');
  assert.equal(s.outputThroughput, 2);
  assert.equal(s.decodeTps.mean, 1);
});

test('complete IDs work without usage and C1 excludes the entire first chunk', async () => {
  const { summary: s } = await measure([idLanes[1]], { vllmEnhanced: true, omitUsage: 0 });
  assert.equal(s.decodeTps.mean, 0.5);
  assert.equal(s.outputThroughput, 0.5);
  const group = await measure(idLanes, { vllmEnhanced: true, omitUsage: 0 });
  assert.equal(group.summary.outputThroughput, 2);
});

test('a stream with missing IDs falls back independently, without double counting', async () => {
  const partial = { events: [[1000, 'a', 1, [6]], [3000, 'b', 3]], total: 3 };
  const g = await measure([idLanes[0], partial], { vllmEnhanced: true, cumulative: true });
  assert.equal(g.summary.decodeWindow.tokens, 5);
  assert.equal(g.records[1].decodeWindow.source, 'usage');
  const h = await measure([idLanes[0], partial], { vllmEnhanced: true });
  assert.equal(h.summary.decodeWindow.tokens, 4.5);
  assert.equal(h.summary.decodeWindow.estimated, true);
});

test('enhancements apply only to Decode, including warm-up and reasoning', async () => {
  const env = { URL, TextDecoder, AbortController, setTimeout, clearTimeout };
  vm.runInNewContext(engine, env);
  const calls = [];
  await env.LLMBench.run({
    endpoint: 'http://localhost', model: 'mock', modes: ['prefill', 'decode'],
    categories: ['creative', 'reasoning'], lengthsByMode: { prefill: [2048], decode: [2048] },
    concurrencyLevels: [1], rounds: 1, warmupMode: 'auto', usageMode: 'auto',
    vllmEnhanced: true, extraBody: { chat_template_kwargs: { enable_thinking: false } },
  }, { fetchImpl: async (url, options) => {
    calls.push(JSON.parse(options.body));
    return new Response('data: {"choices":[{"delta":{"content":"ok"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
      { headers: { 'Content-Type': 'text/event-stream' } });
  } });
  assert.equal(calls.length, 6);
  for (const [i, body] of calls.entries()) {
    assert.equal(body.ignore_eos, undefined);
    assert.equal(body.return_token_ids, i >= 3 ? true : undefined);
    assert.equal(!!body.chat_template_kwargs, i === 3 || i === 4);
  }
});

async function capturePrompts(config = {}, tokenize) {
  const env = { URL, TextDecoder, AbortController, setTimeout, clearTimeout };
  vm.runInNewContext(engine, env);
  const calls = [];
  let warming = 0, peak = 0;
  const progress = [];
  const run = await env.LLMBench.run({
    endpoint: 'http://localhost', model: 'mock', modes: ['decode'], categories: ['creative'],
    lengthsByMode: { decode: [2048, 65536] }, concurrencyLevels: [32], rounds: 1,
    maxTokensByMode: { decode: 512, prefill: 16 }, warmupMode: 'auto', usageMode: 'off',
    ...config,
  }, { onEvent({type, run}) {
    if (type === 'warmup-progress') progress.push({ ...run.warmup });
  }, fetchImpl: async (url, options) => {
    const body = JSON.parse(options.body);
    const prompt = body.messages[0].content;
    if (url.endsWith('/tokenize')) return tokenize(url, options, body);
    calls.push({ prompt, context: env.LLMBench.decodeContextOf(prompt), limit: body.max_tokens });
    if (body.max_tokens === 1) {
      peak = Math.max(peak, ++warming);
      await new Promise(resolve => setImmediate(resolve));
      warming--;
    }
    return new Response('data: {"choices":[{"delta":{"content":"ok"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
      { headers: { 'Content-Type': 'text/event-stream' } });
  } });
  assert.equal(run.status, 'completed', run.error);
  return { calls, peak, run, progress };
}

test('C32 shares one 64K warm-up and identical prompts across all 32 measured streams', async () => {
  const { calls, peak, run } = await capturePrompts();
  assert.equal(peak, 1);
  assert.equal(calls.length, 65);
  assert.equal(run.records.length, 64);
  assert.equal(calls[0].limit, 1);
  assert.ok(calls.slice(1).every(c => c.limit === 512));
  assert.ok(calls.slice(33).every(c => c.prompt === calls[0].prompt));
  assert.ok(calls.slice(1, 33).every(c => c.prompt === calls[1].prompt));
  assert.ok(calls[0].context.startsWith(calls[1].context));
  const smaller = await capturePrompts({
    concurrencyLevels: [1, 4], lengthsByMode: { decode: [2048] }, warmupMode: 'off',
  });
  assert.ok(smaller.calls.every(c => c.prompt === calls[1].prompt));
});

test('warm-up respects budgets, keeps Prefill random and shares Decode logs across categories', async () => {
  const { calls } = await capturePrompts({
    modes: ['prefill', 'decode'], categories: ['creative', 'reasoning'],
    concurrencyLevels: [4], lengthsByMode: { prefill: [2048], decode: [2048, 8192] },
    maxContextTokens: 12000, skipOverLimit: true,
  });
  assert.equal(calls.length, 11);
  assert.notEqual(calls[0].prompt.slice(0, 64), calls[1].prompt.slice(0, 64));
  assert.ok(calls.slice(3, 7).every(c => c.prompt === calls[2].prompt));
  assert.ok(calls.slice(7).every(c => c.context === calls[2].context && c.prompt !== calls[2].prompt));
});

test('one warm-up per concurrency level covers all four categories and reports progress', async () => {
  const { calls, progress, run } = await capturePrompts({
    categories: ['structured', 'creative', 'reasoning', 'code'],
    lengthsByMode: { decode: [2048, 8192] }, concurrencyLevels: [1, 4],
  });
  assert.equal(calls.length, 42);
  assert.deepEqual(progress.map(p => [p.done, p.total]), [[1, 1], [1, 1]]);
  assert.equal(run.warmup, null);
  assert.equal(calls[9].limit, 1);
  assert.equal(calls[9].prompt, calls[0].prompt);
  calls.slice(10).forEach((c, i) => {
    assert.equal(c.limit, 512);
    assert.equal(c.prompt, calls[1 + Math.floor(i / 4)].prompt);
    assert.ok(calls[0].context.startsWith(c.context));
  });
});

test('estimation uses the configured ratio and budgets by target tokens without /tokenize', async () => {
  const { calls, run } = await capturePrompts({
    lengthMode: 'estimate', charsPerToken: 3.25, warmupMode: 'off', concurrencyLevels: [1],
    modes: ['prefill', 'decode'], lengthsByMode: { prefill: [2048], decode: [2048] },
    maxContextTokens: 2560,
  });
  assert.equal(calls.length, 2);
  for (const call of calls) assert.equal(call.prompt.length, 6656);
  assert.equal(run.records[0].targetTokens, 2048);
  assert.equal(run.groups[1].tokensNeeded, 2560);
});

test('vLLM calibrates chat messages before timing and shares one cutoff per length across categories', async () => {
  const requests = [];
  const count = prompt => Math.ceil(prompt.length / 3) + 18;
  const { calls, run } = await capturePrompts({
    endpoint: 'https://example.org/proxy/v1/', apiKey: 'local-test', lengthMode: 'tokenize',
    modes: ['prefill', 'decode'], lengthsByMode: { prefill: [2048], decode: [2048, 8192] },
    categories: ['code', 'creative'], concurrencyLevels: [2],
    extraBody: { chat_template_kwargs: { enable_thinking: false } },
  }, (url, options, body) => {
    assert.equal(url, 'https://example.org/proxy/tokenize');
    assert.equal(options.headers.Authorization, 'Bearer local-test');
    assert.equal(body.model, 'mock');
    assert.equal(body.add_generation_prompt, true);
    const prompt = body.messages[0].content;
    if (prompt.includes('HTML')) assert.equal(body.chat_template_kwargs.enable_thinking, false);
    requests.push(prompt);
    return Response.json({ count: count(prompt) });
  });
  assert.equal(calls.length, 11);
  assert.equal(run.records.length, 9);
  assert.notEqual(calls[0].prompt.slice(0, 64), calls[1].prompt.slice(0, 64));
  for (const i of [0, 1, 2, 3, 4, 7, 8]) {
    const target = [2, 7, 8].includes(i) ? 8192 : 2048;
    assert.ok(count(calls[i].prompt) <= target && count(calls[i].prompt) >= target * 0.995);
    assert.ok(requests.includes(calls[i].prompt));
  }
  assert.ok(calls.slice(7, 9).every(c => c.prompt === calls[2].prompt));
  assert.ok(calls.slice(3, 7).every(c => c.context === calls[3].context));
  assert.ok(calls[2].context.startsWith(calls[3].context));
  for (const i of [2, 3]) assert.equal(requests.filter(p => p === calls[i].prompt).length, 1);
});

test('calibration errors cause an explicit failure before any formal request', async () => {
  const env = { URL, TextDecoder, AbortController, setTimeout, clearTimeout };
  vm.runInNewContext(engine, env);
  const calls = [];
  const run = await env.LLMBench.run({
    endpoint: 'http://localhost/v1', model: 'mock', modes: ['prefill'], usageMode: 'off',
    lengthMode: 'tokenize', warmupMode: 'off',
  }, { fetchImpl: async url => {
    calls.push(url);
    return new Response('Unavailable', { status: 404 });
  } });
  assert.deepEqual(calls, ['http://localhost/tokenize']);
  assert.equal(run.status, 'failed');
  assert.match(run.error, /tokenize.*404/);
  assert.equal(run.records.length, 0);
});

test('Prefill warms the longest runnable level once and measures fresh prompts at C1', async () => {
  const { calls, run } = await capturePrompts({
    modes: ['prefill'], lengthsByMode: { prefill: [2048, 8192, 32768] },
    maxContextTokens: 10000, skipOverLimit: true, charsPerToken: 1,
  });
  assert.deepEqual(calls.map(c => c.prompt.length), [8192, 2048, 8192]);
  assert.equal(new Set(calls.map(c => c.prompt.slice(0, 64))).size, 3);
  assert.equal(run.records.length, 2);
  assert.ok(run.records.every(r => r.concurrency === 1));
  assert.equal(run.groups[2].status, 'skipped');
});
