# Offline source-review checks

Run the following commands from the RouteShift root after a build. The tests use a temporary browser profile, the distributed HTML, seven existing inputs and local synthetic strings. They do not require a web server, access devices or read the operating system clipboard.

```powershell
node qa/intake/run.mjs
$env:ROUTESHIFT_BROWSER = 'msedge'
node qa/intake/run.mjs
Remove-Item Env:ROUTESHIFT_BROWSER
```

Set `ROUTESHIFT_DIST` to a directory with the HTML and matching manifest to test a separate package. Add `--record` to save a passing summary in `qa/intake/evidence` named by the build and browser. The script verifies the manifest and HTML before and after the run.

Twenty scenarios run at both 1440 × 960 and 320 × 640 in light and dark themes. They exercise all six source dialects, public L02 and L03, a text file picker, a file drop, the paste editor, page-level paste, conflicts, incomplete evidence, unknown releases and malformed input. The checks compare the visible workspace and selected fields before confirmation and after cancellation, including an edited port assignment. They inspect source hints, focus, accessible field labels, horizontal overflow and retained appearance preferences. A local synthetic paste event exercises the same listener as page-level clipboard input without modifying the user's clipboard. Browser contexts are offline and any HTTP request or page error fails the run.

These checks cover source confirmation. Conversion semantics and device-specific behavior require separate validation.
