# RouteShift

RouteShift translates a local router or switch configuration into a **lab candidate** for another network OS. It includes a browser app and a command line that share the same TypeScript engine. A failed critical check withholds the candidate. No device login, deployment or cloud processing is part of the application.

**[Download the offline app](https://github.com/jhotaling/Router-Config-Converter/raw/refs/heads/main/release/RouteShift-0.1.1-a0522298244b-app.zip)** · [Installation guide](INSTALL.md) · [Quick start](QUICKSTART.md) · [Coverage and limitations](SUPPORT.md) · [Test report](QA.md) · [Issue ledger](ISSUES.md)

Extract the app ZIP and open **RouteShift.html** in Edge or Chrome. If you already have the repository, open **dist/RouteShift.html** directly. The browser app runs offline without Node.js or a server.

![RouteShift showing a Cisco ASR 920 configuration and its Arista 7020SR translation side by side](docs/translation.png)

## Find a conversion problem

Select **Examples → N01**. RouteShift blocks export and explains why the two VLAN tag rewrites need review. Select **Line 8** or **Line 13** to jump directly to the source command. Smaller **Related** numbers show the surrounding service or dependencies. Use **Findings** to search by original line number, severity or diagnostic code.

Warnings also appear when a candidate is available. Review each omitted setting before lab testing. RouteShift counts blank lines and comments, masks protected and unrecognized text, and labels issues affecting the entire file or profile separately. The CLI prints locations and keeps the full list in `report.md` and `audit.json`.

![Two unsupported service instances highlighted at their original source lines](docs/conversion-issues.png)

## Windows development

Use Node.js 24 or later, npm, and an installed Chrome or Edge browser for the browser tests. Setup needs the locked packages or a populated npm cache. Runtime conversion requires no network. Work from the project root.

| Task | PowerShell command |
|---|---|
| Install pinned development tools | `npm.cmd ci --ignore-scripts --no-audit --no-fund` |
| Build and watch changes | `npm.cmd run dev` |
| Create both distributable files | `npm.cmd run build` |
| Type-check the application | `npm.cmd run check` |
| Build and run all unit and integration regressions | `npm.cmd test` |
| Check the shipped CLI, browser downloads and independent target forms | `node qa/conversion/run.mjs` |
| Verify source locations, navigation, redaction and corrected imports | `node qa/conversion/line-checks.mjs` |
| Compare modeled outcomes and inject faults on temporary copies | `node qa/behavior/run.mjs` |
| Check the browser layout and capture synthetic examples locally | `node scripts/preview.mjs` |
| Build the Windows ZIPs and check clean extraction | `npm.cmd run package` |

Open `dist\RouteShift.html` directly and refresh it after a rebuild. For Edge, set `$env:ROUTESHIFT_BROWSER = 'msedge'` before browser checks. Do not rebuild during independent QA. Both suites verify hashes in [the build manifest](dist/manifest.json). The [configuration plan](qa/conversion/plan.md) and [behavior baselines](qa/behavior/baseline.mjs) are independent from the production code.

### CLI example

```powershell
node .\dist\routeshift.mjs --input .\test-pack\examples\C01-asr920-bgp-acl.cfg --source iosxe --target eos --out .\scratch\review
node .\dist\routeshift.mjs --input .\test-pack\examples\C01-asr920-bgp-acl.cfg --source iosxe --target eos --map .\scratch\review\mapping.json --confirm --out .\scratch\candidate
```

The first command deliberately returns 2. Inspect the mapping before proceeding. Review the candidate alongside the JSON audit, port assignments and migration report. See [the schema](src/reports/audit.schema.json) and [options](src/types.ts). A fragment or an unconfirmed mapping cannot export a candidate.

## How the conversion works

1. [Import](src/import/index.ts) validates UTF-8 text and file limits, detects the dialect, and masks known credentials, comments and banners. The input is inert.
2. Vendor parsers build a shared [model](src/types.ts) using one-based source spans. Every physical line has a disposition. Unrecognized statements are hidden and block clean output.
3. [Routing checks](src/routing/README.md) validate dependencies and resolve protocol membership. [Service checks](src/services/sources.md) map a cloned model to a destination inventory. The original identities remain available to the reviewer.
4. [The engine](src/engine.ts) renders target commands, reparses them with the destination adapter and compares modeled objects. [Line links](src/trace.ts) keep command context while narrowing matches for addresses, descriptions, neighbors and filters.
5. The browser and CLI use the same [reporting and export checks](src/reports/index.ts). Per-file hashes protect managed CLI outputs against accidental replacement of user edits. Keep private material outside the project.

See adapter notes for [IOS and IOS XE](src/vendors/cisco-ios/README.md), [EOS](src/vendors/eos/README.md), [Junos](src/vendors/junos/README.md), [NX-OS](src/vendors/nxos/README.md) and [FRRouting](src/vendors/frr/README.md). The [original brief](RouteShift-12-agent-prompt.md) is the requested scope. Current results and limitations are recorded separately.

## Release contents

The `release` directory receives a customer app ZIP with an offline HTML file, bundled CLI, quick start, schema and synthetic examples with generated outputs. The developer ZIP contains source, lockfile, docs, unit tests, test inputs and independent evidence for the packaged build. Review [notices](NOTICES.md) before redistribution. Use only public or synthetic data under test paths. Keep personal and customer configurations outside this project and its release process.
