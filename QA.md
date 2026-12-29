# RouteShift 0.1.1 • Verification report

**Build a0522298244b** · Windows · Node 26.10.0 · [Checksums](dist/manifest.json)

**Decision — offline lab preview.** All eleven directions produced candidates in the tested subsets. Exact switch and router images, installed features and packet forwarding on live equipment remain unverified. Keep all hardware and release claims experimental.

## What ran

| Check | Final result | Evidence |
|---|---|---|
| Strict TypeScript and automated regressions | Type check passed. 119 tests passed, zero failed. | `npm.cmd run check` and `npm.cmd test` |
| Line diagnostics | Six scenarios passed. Chrome followed 34 source links from Translation and 34 from Findings. All six browser audits matched the CLI. | [Checks](qa/conversion/line-checks.mjs) and [results](qa/conversion/evidence/a0522298244b-lines.json) |
| Independent configuration checks | 87 passed, zero failed, one blocked. Includes all 33 planned directional scenarios. All 38 successful CLI cases produced deterministic output. | [CLI and Chrome evidence](qa/conversion/evidence/a0522298244b-20261229T232824176Z.json) |
| Browser parity | Chrome 159 matched the CLI in 19 cases. Edge 159 matched in eight sampled cases. No external requests or page errors were observed. | [Browser method](qa/conversion/browser.mjs) and [Edge evidence](qa/conversion/evidence/a0522298244b-20261229T232844233Z.json) |
| Independent behavior model | 28 source and target comparisons matched. Four cases yielded no candidate. Detected all 30 deliberate faults in disposable output copies. | [Observations](qa/behavior/README.md) and [machine-readable results](qa/behavior/evidence/a0522298244b/summary.json) |
| Offline layout | Translation, mapping, findings and summary exercised at 1440, 1024, 390 and 320 CSS pixels. No page overflow. A blocked case disabled candidate download. | `node scripts/preview.mjs` |

The suites overlap. A correct refusal counts toward its negative test only. The browser total is a subset of the configuration checks. The 28 comparisons are modeled observations, not device runs.

The line tests cover a Windows file with a byte order mark, comments, blank lines and masked failures on lines 7, 214, 266 and 286. They also cover both N01 classifiers, full L02, a C01 logging omission on line 32 and two corrected imports. The public L02 report identifies the media mismatch on line 18 and the omitted BGP logging setting on line 38. The independent behavior tester checked all 16 L02 diagnostics against the original excerpt.

[Browser layout checks](scripts/preview.mjs) also exercised invalid UTF-8, a paginated paste, 1,001 unknown commands across two issue pages and a numeric search for line 1004. [Engine regressions](tests/diagnostics.test.ts) checked 540 unresolved static routes and multiple invalid network selectors.

## Inspect the actual conversions

| Input | Output or report | What was checked |
|---|---|---|
| [L01 · public IOS BR1 static route](test-pack/public-lab/L01-ios-static.cfg) | [EOS candidate](qa/behavior/evidence/a0522298244b/L01/out/candidate.cfg) | Routed /30, remote /24 next hop, absence of a fallback route and simulated link failure. |
| [L03 · public Arista vEOS spine](test-pack/public-lab/L03-veos-spine.cfg) | [IOS XE candidate](qa/behavior/evidence/a0522298244b/L03/out/candidate.cfg) | Five peers, two originated loopbacks, extended communities, four-path limit and loss of a link. Live multipath selection requires a vendor lab. |
| [Cisco ASR 920 vendor example](qa/conversion/holdouts/iosxe-router-a.cfg) | [EOS candidate](qa/behavior/evidence/a0522298244b/PUB-XE/out/candidate.cfg) | Two addressed links, local and remote AS, neighbor eligibility and simulated link loss. The documented subset excludes BFD. |
| [C01 · synthetic ASR 920 edge](test-pack/examples/C01-asr920-bgp-acl.cfg) | [EOS candidate](qa/behavior/evidence/a0522298244b/C01/out/candidate.cfg) | Exact-prefix acceptance, rejected more-specific and default, hidden local loopback, two permits, three denials and route withdrawal. |
| [L02 · public IOS border router](test-pack/public-lab/L02-ios-border.cfg) | [Blocked report](qa/behavior/evidence/a0522298244b/L02/out/report.md) | Duplex, media, route dampening, additional paths and aggregation prevented a full translation. |
| [L02-CORE · reduced border input](qa/behavior/evidence/a0522298244b/L02-CORE/source.cfg) | [EOS candidate](qa/behavior/evidence/a0522298244b/L02-CORE/out/candidate.cfg) | Tested separately after excluding unsupported source features. Preserved ACL decisions, area 1, redistribution, two iBGP peers and loopback update sources. |

The starter pack contains five synthetic files and three [edited public lab excerpts](test-pack/public-lab/SOURCES.md). Seven [additional lab and vendor excerpts](qa/conversion/holdouts/SOURCES.md) cover all source dialects. The ASR example comes from Cisco documentation. No private or physical ASR 920 capture was available.

## Directional evidence

Each row also has a simple static-route success, a dual-stack multi-interface success and a duplicate-port refusal in the CLI matrix. The following are independent behavior model case IDs.

| Direction | Behavior cases |
|---|---|
| IOS XE → EOS | S01, C01, PUB-XE. C02 withheld, N01 refused. |
| EOS → IOS XE | L03, L03-BGP, L03-BASE, L03-EQUAL, PUB-EOS |
| IOS → EOS | L01, PUB-IOS, PUB-ACL, L02-ACL, L02-CORE. Full L02 blocked. |
| Junos → EOS | S02, VRF-JE, PUB-J |
| EOS → Junos | VRF-EJ |
| IOS XE → Junos | VRF-XJ, OSPF-XJ |
| Junos → IOS XE | S02-XE, VRF-JX, OSPF-JX |
| NX-OS → EOS | LAG-NE, PUB-NX |
| EOS → NX-OS | LAG-EN |
| FRR → EOS | BGP-FE-LINUX, PUB-FRR. BGP-FE with a foreign directive was blocked. |
| EOS → FRR | BGP-EF |

## Remaining validation

Use an isolated ASR-920-24SZ-IM and 7020SR-24C2 with the intended IOS XE and EOS releases, matching optics and verified licenses. Collect an authorized, sanitized ASR export. Record native parser results, S01 route and link loss, C01 BGP advertisements and denied-flow counters, and tagged frame captures for C02 and N01. Keep tagged conversions blocked until a supported mapping is proven. Repeat equivalent checks for each additional profile before deployment. Review [limits](SUPPORT.md), [open issues](ISSUES.md) and [lab instructions](test-pack/CASES.md).
