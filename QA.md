# RouteShift 0.2.0 • Verification report

**Build 9579f1b1bdf5** · Windows · Node 26.10.0 · [Checksums](dist/manifest.json)

**Decision — offline lab preview.** All 36 OS pairs produced candidates for the three routed scenarios. Exact switch and router images, installed features and packet forwarding on live equipment remain unverified. Keep all hardware and release claims experimental.

## Large configuration results

Both testers required fewer than five errors, a usable export and passing independent checks for 10/10. All six original synthetic files produced **zero errors** on the scored conversions. The acceptance tester ran X01–X03 against all 20 targets and X04–X06 against EOS. The behavior tester checked the representative paths listed here. The scores describe those runs.

| File | Physical lines | Representative path | Acceptance | Behavior |
|---|---:|---|---:|---:|
| [X01 · Metro branches](test-pack/examples/X01-iosxe-edge.cfg) | 849 | IOS XE → EOS | 10/10 | 10/10 |
| [X02 · Overlapping VRFs](test-pack/examples/X02-junos-regional.set) | 830 | Junos → IOS XE | 10/10 | 10/10 |
| [X03 · ECMP and floating backups](test-pack/examples/X03-eos-core.cfg) | 864 | EOS → Junos | 10/10 | 10/10 |
| [X04 · BGP policy and ACLs](test-pack/examples/X04-iosxe-policy.cfg) | 1,161 | IOS XE → EOS | 10/10 | 10/10 |
| [X05 · VLANs, SVIs and LACP](test-pack/examples/X05-nxos-campus.cfg) | 936 | NX-OS → EOS | 10/10 | 10/10 |
| [X06 · BGP and OSPF fabric](test-pack/examples/X06-frr-fabric.cfg) | 1,172 | FRR → EOS | 10/10 | 10/10 |

The [acceptance tester](qa/acceptance/README.md) checked 63 CLI exports and 12 browser runs and detected all 183 injected changes in [the acceptance evidence](qa/acceptance/evidence/9579f1b1bdf5-20261230T151207215Z.json). The [second tester](qa/resilience/README.md) compared 73,462 modeled forwarding probes and identified 2,044 deliberately damaged next hops by line. See [resilience results](qa/resilience/evidence/9579f1b1bdf5.json). Each X03 conversion to Junos warns that actual equal-cost forwarding requires a lab check.

## Every selectable profile

The [full matrix](qa/matrix/results.json) includes every ordered pairing of 20 source and 20 destination profiles. All 3,600 expected outcomes passed. The totals include 800 simple and dual-stack translations, 1,600 checks that invalid or unconfirmed inputs withhold export, and 1,200 large routing conversions. Of the large cases, 240 used the original X01–X03 input files. The remaining 960 used verified translations as new source files for the other operating systems. All 1,200 produced candidates with zero errors. See the [method](qa/matrix/README.md) for how the independent reader verifies addresses, VRFs, next hops and preferences.

The [advanced matrix](qa/matrix/advanced.json) deliberately crosses platform boundaries. Across the original X04–X06 configurations and every matching source and target profile, **85 of 180** produced candidates. The 95 remaining conversions withheld export. X04 produced 52 of 80, X05 produced 12 of 40 and X06 produced 21 of 60. Common blockers include unrepresentable BGP attributes, switch-only functions on routed targets and insufficient physical ports. An unresolved issue still blocks export even if there are fewer than five findings.

The [browser profile test](scripts/profile-ui.mjs) exercised all 400 selector combinations in Chrome and Edge, including confirmation, port approval and a target next hop. Source review passed 80 scenarios each in [Chrome](qa/intake/evidence/9579f1b1bdf5-chrome.json) and [Edge](qa/intake/evidence/9579f1b1bdf5-msedge.json), covering both themes, 320px and desktop sizes, direct paste, file import, drag and drop, cancellation, manual correction and conflicting metadata.

## Regression checks

| Check | Final result | Evidence |
|---|---|---|
| Strict TypeScript and automated regressions | Type check passed. 185 tests passed, zero failed. | `npm.cmd run check` and `npm.cmd test` |
| Line diagnostics | Six scenarios passed. Chrome followed 34 source links from Translation and 34 from Findings. All six browser audits matched the CLI. | [Checks](qa/conversion/line-checks.mjs) and [results](qa/conversion/evidence/9579f1b1bdf5-lines.json) |
| Independent configuration checks | 87 passed, zero failed, one blocked. Includes all 33 planned directional scenarios. All 38 successful CLI cases produced deterministic output. | [CLI and Chrome evidence](qa/conversion/evidence/9579f1b1bdf5-20261230T151223303Z.json) |
| Browser parity | Chrome 159 matched the CLI in 19 cases. Edge 159 matched in eight sampled cases. No external requests or page errors were observed. | [Browser method](qa/conversion/browser.mjs) and [Edge evidence](qa/conversion/evidence/9579f1b1bdf5-20261230T151309402Z.json) |
| Independent behavior model | 28 source and target comparisons matched. Four cases yielded no candidate. Detected all 41 deliberate faults in disposable output copies. | [Observations](qa/behavior/README.md) and [machine-readable results](qa/behavior/evidence/9579f1b1bdf5/summary.json) |
| Offline layout | Translation, mapping, findings and summary exercised at 1440, 1024, 390 and 320 CSS pixels. No page overflow. A blocked case disabled candidate download. | `node scripts/preview.mjs` |

The suites overlap. A correct refusal counts toward its negative test only. The 19 Chrome comparisons are a subset of the configuration checks. Edge initially closed during sandbox startup. A separate headless Edge session completed all eight sampled comparisons. The 28 comparisons use an offline model.

The line tests cover a Windows file with a byte order mark, comments, blank lines and masked failures on lines 7, 214, 266 and 286. They also cover both N01 classifiers, full L02, a C01 logging omission on line 32 and two corrected imports. The public L02 report identifies the media mismatch on line 18 and the omitted BGP logging setting on line 38. The full L02 audit contains seven errors, seven warnings and two informational notices.

[Browser layout checks](scripts/preview.mjs) also exercised invalid UTF-8, a paginated paste, 1,001 unknown commands across two issue pages and a numeric search for line 1004. [Engine regressions](tests/diagnostics.test.ts) checked 540 unresolved static routes and multiple invalid network selectors.

## Inspect the actual conversions

| Input | Output or report | What was checked |
|---|---|---|
| [L01 · public IOS BR1 static route](test-pack/public-lab/L01-ios-static.cfg) | [EOS candidate](qa/behavior/evidence/9579f1b1bdf5/L01/out/candidate.cfg) | Routed /30, remote /24 next hop, absence of a fallback route and simulated link failure. |
| [L03 · public Arista vEOS spine](test-pack/public-lab/L03-veos-spine.cfg) | [IOS XE candidate](qa/behavior/evidence/9579f1b1bdf5/L03/out/candidate.cfg) | Five peers, two originated loopbacks, extended communities, four-path limit and loss of a link. Live multipath selection requires a vendor lab. |
| [Cisco ASR 920 vendor example](qa/conversion/holdouts/iosxe-router-a.cfg) | [EOS candidate](qa/behavior/evidence/9579f1b1bdf5/PUB-XE/out/candidate.cfg) | Two addressed links, local and remote AS, neighbor eligibility and simulated link loss. The documented subset excludes BFD. |
| [C01 · synthetic ASR 920 edge](test-pack/examples/C01-asr920-bgp-acl.cfg) | [EOS candidate](qa/behavior/evidence/9579f1b1bdf5/C01/out/candidate.cfg) | Exact-prefix acceptance, rejected more-specific and default, hidden local loopback, two permits, three denials and route withdrawal. |
| [L02 · public IOS border router](test-pack/public-lab/L02-ios-border.cfg) | [Blocked report](qa/behavior/evidence/9579f1b1bdf5/L02/out/report.md) | Duplex, media, route dampening, additional paths and aggregation prevented a full translation. |
| [L02-CORE · reduced border input](qa/behavior/evidence/9579f1b1bdf5/L02-CORE/source.cfg) | [EOS candidate](qa/behavior/evidence/9579f1b1bdf5/L02-CORE/out/candidate.cfg) | Tested separately after excluding unsupported source features. Preserved ACL decisions, area 1, redistribution, two iBGP peers and loopback update sources. |

The examples include six large synthetic configurations plus five starter files and three [edited public lab excerpts](test-pack/public-lab/SOURCES.md). Seven [additional lab and vendor excerpts](qa/conversion/holdouts/SOURCES.md) cover all source dialects. The ASR example comes from Cisco documentation. No private or physical ASR 920 capture was available.

## Original behavior suite by direction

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
