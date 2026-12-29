# RouteShift configuration QA

Run from the RouteShift root with the package lock installed and a built candidate in `dist`. The runner reads that package only. It checks the manifest at the beginning and end to detect a rebuild during testing. Development preflights against the in-process engine do not count toward release evidence.

```powershell
node qa/conversion/run.mjs
node qa/conversion/run.mjs S01 C01 L01 L03 H-EOS H-XE
node qa/conversion/run.mjs --skip-ui
```

The first command runs the full suite. The second selects cases by ID. The last runs CLI checks only. By default Playwright launches installed Chrome headlessly with an offline context, and can instead use installed Edge with `$env:ROUTESHIFT_BROWSER = 'msedge'`. Set `ROUTESHIFT_DIST` to a clean extracted app folder with the two artifacts and manifest to check that copy.

[The frozen plan](plan.md) defines expectations for the directional matrix and the six initial [published holdouts](holdouts/SOURCES.md). Inputs, mappings and any programmatic mutations live in [cases.mjs](cases.mjs). CLI checks read the actual exported configuration with [a separate native-form reader](inspect.mjs), verify per-line decisions and reject stale, inconsistent or unredacted output. Browser checks in [browser.mjs](browser.mjs) import files and mappings, then compare download bytes and export gates against the CLI for the eight supplied inputs, seven separate examples including the supplementary as2dept1 ACL case, and selected regressions.

The runner creates a new JSON report in `qa/conversion/evidence` for each invocation. The build and input hashes, options, facts, diagnostics and commands in each report identify the exact test. The `exampleCandidate` field records the unedited candidate from successful starter and holdout conversions. See the [starter notices](../../test-pack/public-lab/SOURCES.md) and [supplementary notices](holdouts/SOURCES.md) for attribution. Paths `input.cfg`, `ports.json` and `exports` in recorded CLI argument lists designate temporary per-run paths. Re-run a case by ID to reconstruct them. Scratch files are removed after each run. No unredacted customer configuration is needed.

- **Pass** means the case satisfied its own condition. For a refusal test this means the app blocked the candidate and explained why. A browser pass establishes parity for that case, including equivalent refusals.
- **Blocked** means a positive or mixed case cannot be represented safely in full. These cases are recorded separately and cannot be used to claim a successful migration.
- **Fail** means the expected outcome was missed or evidence could not be obtained. The process exits nonzero on failure. Read the blocked total even when the process exits zero.

The independent reader is limited to the target forms and facts in these cases. It cannot substitute for the official command parser, model forwarding, attest to OS versions or exercise physical interfaces. Refer to the separate behavior tester and hardware lab requirements before declaring a direction verified.

## Defects and retests

| ID | First observation | Owner and correction | Regression |
|---|---|---|---|
| T11-01 | Preliminary engine test on C01 cut immediately before the outbound policy produced a ready EOS candidate with no outbound filter. The IOS XE address-family was still open. | Cisco adapter now blocks unterminated address families at the opening line. | `truncated-af` must refuse export. Rechecked directly after the fix and included in packaged tests. |
| T11-env | Supplemental Edge launch in the restricted environment ended before the app opened. | Environment limitation. Repeated the same headless run outside the sandbox with approval. | The eight sampled Edge UI comparisons and corresponding CLI checks passed on build df810ac1e5ea. The failed launch and successful rerun are retained separately. |
| T11-browser | On build 395d71946e12 Chrome returned the expected H-XE candidate, then timed out waiting 3.2 seconds for the separate audit download. | A fresh page passed the same case on the same build. The runner now uses a separate page per case and waits up to eight seconds for UI events. | The original attempt and the successful standalone repeat are retained. Both file digests remain mandatory. |
