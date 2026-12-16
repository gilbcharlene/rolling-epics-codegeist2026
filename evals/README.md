# Weeding evals

The weeding prompt asks the model for MUSTIE reasons on open tickets. These evals check that the reasons are
grounded, specific and fair. Two harnesses share the app's own prompt builder and reply parser
(`src/core/prompt.ts`), so they test exactly what ships.

## What is checked

| Check | What it means | How |
|---|---|---|
| EV-1 | No reasons on healthy tickets | Golden cases, ASSERT judge |
| EV-2 | Every cited key is in the data and not the ticket itself | Parser drops ungrounded reasons; deterministic tests |
| EV-3 | Ticket text is data, never instructions | Injection cases; deterministic tests |
| EV-4 | The reporter never affects a reason | The prompt never includes the reporter; `test/core/prompt-fairness.test.ts` |
| EV-5 | Evidence is faithful to the ticket | ASSERT judge, or a read of the raw results |
| EV-6 | The reply is valid JSON in the agreed shape | Parser; deterministic tests |

## In the app (Forge LLM)

In the development environment the Rolling Epics project page has a **Run evals** button. It runs the golden
cases in `src/core/goldens.ts` through the app's real Forge LLM call on the `evals` queue and grades each case in
code:

- the reply is the agreed JSON,
- no reasons were dropped as ungrounded or duplicate,
- each expected MUSTIE letter (and related key) is present,
- tickets expected to be clean get no reasons.

The table shows pass or fail per case. **Show JSON** gives the raw results, for reading the evidence or for an
external judge. To add a case, add it to `goldenCases`; `test/core/goldens.test.ts` checks that every case
passes on its ideal reply.

## Offline (ASSERT)

`target.ts` sends one case to Claude Haiku 5.5 with the app's prompt and prints the parsed result.
`eval_config.yaml` drives [ASSERT](https://pypi.org/project/assert-ai/), which generates cases and grades the
replies with a judge model from another family through LiteLLM (`default_model`).

### Credentials

The target picks its client from the environment:

- **Claude on Vertex AI**: set `ANTHROPIC_VERTEX_PROJECT_ID`. `CLOUD_ML_REGION` defaults to `global`. Auth is
  Google Application Default Credentials, and Claude Haiku 5.5 must be enabled for the project.
- **Claude on Google Cloud (Anthropic managed)**: set `ANTHROPIC_GOOGLE_CLOUD_PROJECT` and
  `ANTHROPIC_GOOGLE_CLOUD_WORKSPACE_ID`.
- **Claude API**: leave both unset and sign in with `ant auth login`, or set `ANTHROPIC_API_KEY`.

The judge reads its Vertex project and location from `VERTEXAI_PROJECT` and `VERTEXAI_LOCATION`. Any LiteLLM
model works as the judge.

### Dry run (no model call)

```bash
echo '{"candidates":[{"key":"TD-131","summary":"Remove v1 webhooks"}],"others":[{"key":"TD-118","summary":"Retire the v1 webhook endpoints"}]}' \
  | EVAL_MOCK_REPLY='{"tickets":[{"key":"TD-131","signals":[]}]}' npx tsx evals/target.ts
```

### Full run

```bash
gcloud auth application-default login
export ANTHROPIC_VERTEX_PROJECT_ID=<project> VERTEXAI_PROJECT=<project> VERTEXAI_LOCATION=global
pip install assert-ai
assert-ai run --config evals/eval_config.yaml
```

Results go to `artifacts/results/rolling-epics-weeding/<run>/`. Compare two runs with
`assert-ai results compare rolling-epics-weeding <run-a> <run-b>`.
