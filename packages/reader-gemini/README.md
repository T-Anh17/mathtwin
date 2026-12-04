# Gemini reader — Lô 9.1

`GeminiVisionReader` implements `VisionReader`, returning the existing `ReadDraft`.
`GeminiTextReader` implements `TextReader` with `wholePage: true`; boxes use
`[left, top, right, bottom]` normalized to 0–1000. It transcribes only, including
incorrect student arithmetic. `OnlineFirstReader` routes each work page separately
and reports the actual engine in `usage.engine`; explicit cancellation does not
start offline inference. App integration belongs to Lô 9.2.

Inject `fetch`, `encodeJpeg` and `runtime` (clock, timer, abort controller). The
package imports no Node/DOM implementation and never reads an environment key.
The encoder receives RGBA already resized to `maxImageSide` (default 1600), never
upscaled; return JPEG base64 without a data URL prefix. The evaluator implements
this boundary with the existing `sharp` dependency. No SDK/server is introduced.

## Model and documentation checked 2026-12-04

Default: **`gemini-3.5-flash-lite`**, configurable via `model` / eval `--model`.
Google currently documents image input, structured outputs and free input/output
for this model. There has been no live API verification in this batch.

- [Model capabilities](https://aistudio.google.com/docs/models/gemini-3.5-flash-lite)
- [Free-tier pricing](https://aistudio.google.com/docs/pricing#gemini-3.5-flash-lite)
- [Structured output](https://aistudio.google.com/docs/structured-output)
- [generateContent, responseSchema, responseLogprobs, avgLogprobs, chosenCandidates](https://aistudio.google.com/api-reference/generate-content)
- [Rate limits: active project limits in AI Studio](https://aistudio.google.com/docs/rate-limits)

`responseLogprobs` exists in the REST generation config, but support is not
guaranteed for this model. It is **off by default**; use the one-image smoke
command below to check the selected API/model. No hidden retry probes support.
If returned, chosen token probabilities must reconstruct the exact visible JSON;
line confidence is the minimum probability over its literal text field. Region
confidence uses its own field, independently. Response-wide `avgLogprobs` is capped
at .84 because an average can hide a wrong digit. Otherwise, optional injected
`offlineH2` compares uniquely overlapping boxes (IoU ≥ .5); agreement is capped by
h2's measured confidence and any text disagreement is capped at .84. With neither
source, confidence is 0. Region confidence without logprobs is 0. Scores never
default to 1; model-authored confidence fields in a problem draft are overwritten.
Problem confidence uses exact JSON value spans for each vertex label, edge u/v/w
and name, question text/format/task, and option id/text/check. A low weight score
affects only that edge's `wConf`; edge existence confidence excludes its weight.
`usage.gemini.confidence` records the source per line (null for problem fields).

Errors expose only fixed Vietnamese messages and codes, never response bodies,
credentials, transport causes, image bytes, or URLs containing a key. The key is
sent only in `x-goog-api-key`, with redirects disabled. Aborts/timeouts race even
non-cooperative fetch/encoding functions and release listeners and timers.

## Measurement commands (Claude)

Set `GEMINI_API_KEY` in the environment without putting the secret in a command,
report, or repository file, then run from the repo root:

```powershell
# First check logprob support on ONE synthetic image (default model).
npm run eval:mvp -- --engine gemini --problem-read none --confirm --limit 1 --logprobs --tag logprobs-smoke

# Work OCR on synthetic-hw; manual confirmed problem, comparable to offline H.
npm run eval:mvp -- --engine gemini --problem-read none --confirm --limit 3 --tag smoke

# Problem OCR + work OCR; both enter the existing confirmation/review flow.
npm run eval:mvp -- --engine gemini --problem-read gemini --confirm --limit 3 --tag both

# AI-generated paired photos, not real student photos.
npm run eval:mvp -- --source generated --dir .ai/data/generated-dung --engine gemini --problem-read gemini --confirm --limit 3 --tag generated

# Isolate problem OCR with offline H on the work side.
npm run eval:mvp -- --engine h --problem-read gemini --confirm --limit 3 --tag problem
```

The smoke report's `config.responseLogprobs` must be true. Check
`summary.confidenceSources.token_logprobs` and the image checkpoint's
`usage.gemini.confidence`: `token_logprobs` confirms usable `logprobsResult`
whose chosen tokens reconstruct the JSON. `avg_logprobs` means only the response
average was usable; `offline_h2` / `unavailable` means no usable API logprob
evidence. A 200 response alone does not establish usable token logprobs. If HTTP
400 explicitly says logprobs are unsupported, the run stops and records
`logprobs_unsupported` in JSON failures, Markdown and the console, without the API
message/body. Generic 400s remain `bad_response`; support is never guessed and
the reader never retries without logprobs. Choose another `--model` and a new
`--tag` for another deliberate probe.

Optional `--h-model-dir` / `--h-detector-dir` use local H/H2 files (with engine
gemini they explicitly provide h2 corroboration; without them Gemini does not
initialize or download offline models). `--ids`, `--date`, `--max-image-side`,
`--model`, `--logprobs`, `--rpm`, `--daily-limit` are supported. Defaults are conservatively
**1 request/minute, 20 attempts/rolling 24 h**, not a claim about every project's
quota. Choose lower limits if AI Studio shows less. No other process using the
same project may rely on this local ledger; run one evaluator at a time. A 429 or
auth error stops the run, with prior image checkpoints retained. For a fresh
40-case synthetic-hw run, budget at least `--daily-limit 40` for work OCR only or
`--daily-limit 80` for Gemini problem + work OCR, plus any attempts already in the
rolling ledger and failed attempts. Raise this only within the project's quota.

Only canonical paths under `testdata/images-synthetic*` and
`.ai/data/generated-dung` can be uploaded. Preflight checks all selected files,
and the adapter checks again just before inference; symlink/junction escapes and
real-data paths are rejected. No `--source real` or real-image override exists.

Reports: `reports/mvp-gemini-*.json` / `.md`. Raw per-image results with confidence
audit, plus resumable sessions/rows, are under `reports/.debug/mvp-gemini-*`.
Run the identical command again to resume. Successful text/vision reads are cached
atomically by pixels, dimensions, model/configuration and source revision, before
later flow stages can fail. The graph draft shares the cached problem read, so it
does not consume a second API call. Failed reads are retried on the next run.
`--logprobs` is included in report config, revision fingerprint and image cache
identity; enabled/disabled runs cannot share OCR results. Changed fixtures or
completed-run configuration require a new `--tag` or date.
JSON `summary.confidenceSources` and the Markdown report count work lines by all
four sources (`token_logprobs`, `avg_logprobs`, `offline_h2`, `unavailable`),
including zeros. Counts cover unique successful image reads in selected cases,
including incomplete cases and resumed checkpoints/cache hits; repeated reads of
the same image are counted once. Problem field evidence is excluded from these
line counts and remains in its image checkpoint.
The shared `reports/.debug/gemini-request-ledger.json` counts attempts before
upload, including interrupted requests, and persists the free-tier budget.

`npm test` uses injected fake fetch exclusively. Live accuracy, model availability
and the rate at which Gemini changes intentional student errors remain for Lô 9.3.
