# Build RouteShift, an offline router and switch configuration translator

You are the lead engineer. Build, run, test, repair and package a working application in `C:\Dev\Software\RouteShift`. Start by reading this entire brief, [the acceptance cases](test-pack/CASES.md), [fixture provenance](test-pack/public-lab/SOURCES.md) and applicable workspace instructions. Preserve the inputs. Keep all project work here and leave FlowScribe and SoftwareStore untouched. Deliver working software and evidence for the conversions you claim.

Coordinate **10 implementation agents and 2 independent tester agents** in addition to yourself. Use the assignments below. If all 12 cannot run at once, schedule waves and keep both testers independent. Do not delegate recursively or claim agents ran if unavailable.

## The first migration

A network engineer has a Cisco ASR 920 running IOS XE and plans to replace it with an Arista 7020SR running EOS. They have the current configuration file and a destination port inventory. They need an editable EOS candidate, a clear account of what changed, and a short list of decisions before a maintenance window. Build this path first, including a successful complex conversion and a case that must be blocked.

1. **Import** a local running or startup configuration by file, drop or paste. Support plain text, including `.cfg`, `.conf`, `.txt` and Junos `.set`. Keep original line numbers. Identify likely OS and dialect from multiple clues. Explain ambiguity and allow correction. Distinguish a complete file from a fragment.
2. **Select hardware** and source and target OS releases. Start with a 7020SR-24C2 target profile and verify the exact ASR 920 variant, ports, speeds, media, licenses, defaults and feature support. Offer manual inventory entry. Treat missing facts as unknown. Never infer physical compatibility from port numbers.
3. **Map ports and services** in a table showing source, description, IPs, VLANs, bundle, speed, target, conflicts and rationale. Suggest matches but require confirmation. Catch duplicate, missing, reserved, incompatible and breakout assignments. Keep management ports separate. Allow editing and reloading a sanitized mapping file.
4. **Review the translation** side by side. Clicking a line highlights every related line on the other side and the reason for the change. Include searchable findings by severity, affected service and source location. Show a before/after inventory of routed links, VLANs, VRFs, routes, peers, policies and filters. Recalculate affected output and invalidate previous checks after edits.
5. **Export** a clean target-native candidate, a mapping file, a human-readable migration report, a JSON audit and pre/post-change checks with expected observations. Keep explanations out of executable syntax. State the assumed clean target baseline and warn about applying fragments to an existing device. Never connect to production equipment or push changes.

Use a desktop-friendly, keyboard-accessible layout with legible monospaced configuration panes, synchronized navigation, clear focus, line wrapping controls and status text independent of color. Keep the main decisions visible on smaller screens. Provide built-in sample imports for a first-time user.

## Conversion matrix

Implement these **11 directions**. Each arrow needs its own parser-to-renderer test, capability record and evidence. A reverse direction cannot inherit a passing result. Model names below are initial profiles to investigate. Record exact tested versions and narrow the published support claims to measured results.

| Source → target | Required scope beyond basic import |
|---|---|
| Cisco ASR 920 IOS XE → Arista 7020SR EOS | First priority. Routed ports, loopbacks, static routes, named ACLs, BGP policy, service instances, bridge domains and BDI analysis |
| Arista EOS → Cisco IOS XE | Routed interfaces, routing state, prefix lists, eBGP and explicit treatment of switch-only features. Select an exact ASR 920 or ISR 4000 profile. |
| Classic Cisco IOS → Arista EOS | IOS 15.x lab inputs, masks, shutdown state, static routes, OSPF and ordered ACLs |
| Juniper MX Junos ↔ Arista EOS | Logical units, dual stack, routing instances and import/export policy. Read Junos set and hierarchical syntax. |
| Cisco ISR 4000 IOS XE ↔ Juniper MX Junos | VRF separation, static routing, OSPF areas, passive interfaces and prefix control |
| Cisco Nexus 9000 NX-OS ↔ Arista EOS | Access and trunk VLANs, allowed lists, LACP port channels, SVIs and feature prerequisites |
| FRRouting on Linux ↔ Arista EOS | Routed addressing, static routes, BGP neighbors and route maps. Identify Linux link, VRF and forwarding prerequisites outside FRR. |

For every direction, implement at least hostname, descriptions, mapped routed interfaces, admin state, loopbacks, IPv4 and IPv6 prefixes and next-hop static routes wherever the profile can express them. Require a working simple and multi-feature example per direction. Document out-of-scope settings per feature. An adapter stub, a dropdown entry or an all-blocked direction does not count as implemented.

## Translation rules

Prefer a local TypeScript application with an offline browser UI, shared conversion library, command-line runner and reproducible locked build. Keep external analysis tools in the QA environment. No cloud service, runtime CDN, telemetry or model calls. Provide one documented command each for setup, development, build, automated tests and release packaging on Windows.

- **Parse structure.** Use vendor-specific parsers with modes, hierarchy, ordered statements, negations, overrides, defaults and source spans. Handle comments, banners, repeated blocks, continuation lines and command output wrappers. Treat input as inert text. Reject corrupt, oversized or ambiguous imports safely with recovery instructions. Never execute embedded scripts or follow URLs.
- **Model intent.** Use a versioned, vendor-neutral representation with stable IDs, references, administrative state, interface family and units, L2 membership, tag transformations, per-VRF addressing and routing, protocol neighbors, ordered policy and source evidence. Resolve references before emitting. Separate explicit settings, vendor defaults, user choices and unknown values. Preserve meaningful order and vendor-specific details.
- **Check capabilities.** Key rules to source and destination platform, release and feature. Record the vendor reference, assumptions, target prerequisites, transformation and associated test IDs. Flag name collisions, reserved ranges, overlapping subnets in the same routing context, missing next hops, unsupported address families and links to unresolved policies.
- **Account for every statement.** Assign each source statement one of preserved, transformed, needs input, unsupported, intentionally omitted or unparsed. Record the reason, severity, affected objects and output spans. Account separately for comments and wrappers. Trace generated prerequisites back to rules. Show counts and affected services, never a single confidence percentage.
- **Protect behavior.** Preserve filter direction, first-match order, implicit actions, wildcard semantics, address families, routing preferences, redistribution, neighbor inheritance and import/export defaults. Never turn an unresolved filter into permit-all, detach it from an active interface, leak a VRF or advertise a broader prefix. Block the affected dependency chain on uncertainty.
- **Handle carrier Ethernet explicitly.** A service instance ID, wire VLAN and bridge domain may all differ. Model ingress classification, tag pop/push in each direction, BDI addressing, split horizon and MTU. Propose an EOS VLAN/SVI or routed subinterface only with evidence of equivalent behavior. Flag unverified QinQ, pseudowires, MPLS, QoS, timing, NAT, multicast, redundancy or platform-specific behavior individually. Never silently flatten them.
- **Protect private inputs.** Keep raw files in memory by default. Mask credentials and key material in previews. Exclude credentials, private keys and authentication strings from exports, logs, screenshots, diagnostics and test reports. Identify required reprovisioning separately and block dependent services. Treat unrecognized text as sensitive. Provide a separate redacted sharing report. Keep customer material out of repositories and packages.
- **Render deterministically.** Emit dependencies before consumers in native syntax. Reparse and compare the result to the intended model. Map target lines to source lines and generated rules. Same input, profiles, mappings and build must produce identical candidate bytes. Use the same engine for UI and CLI.

If a critical dependency is unresolved, disable clean configuration download and copying of the full candidate. Offer a clearly marked, non-executable review report with exact blockers, remedies and safe excerpts. Distinguish **blocked**, **needs review** and **candidate ready for lab**. Show syntax, modeled behavior, virtual lab and physical-device evidence separately. Never label output safe for unattended production deployment.

## Delegate these 12 assignments

You own the integration entry points, shared contracts, dependency lockfile, packaging, release matrix and issue ledger. Agree on types, file boundaries and small runnable examples before concurrent edits. Each agent owns its path and tests. Shared changes go through the owner. Give every agent this brief, the fixture pack and its consumers' requirements.

| Agent | Ownership | Required handoff |
|---|---|---|
| 1. Import and source tracking | `src/import/` | File handling, dialect detection, safe parsing helpers, masking, line accounting and malformed input tests |
| 2. Cisco IOS and IOS XE | `src/vendors/cisco-ios/` | Separate IOS and IOS XE profiles, ASR 920 service parsing, ISR support, native emission and documented defaults |
| 3. Arista EOS | `src/vendors/eos/` | 7020SR inventory and release profiles, EOS parser, renderer, routing prerequisites, unsupported-feature records and command references |
| 4. Juniper Junos | `src/vendors/junos/` | Hierarchical and set parsers, units, inactive settings, policy terms, routing instances and a native set renderer |
| 5. Cisco NX-OS | `src/vendors/nxos/` | Nexus interface modes, feature dependencies, bundles, trunk semantics, VRFs, SVIs and vPC boundary checks |
| 6. FRRouting | `src/vendors/frr/` | FRR parser and emitter, version defaults, peer groups, route policies and separate host prerequisites |
| 7. Interfaces and L2 services | `src/services/` | Port matching, speed and media checks, VLANs, LACP, EVC/BDI mapping, collision detection and two-way tag analysis |
| 8. Routing and policy | `src/routing/` | Shared route, VRF, ACL, prefix-list, OSPF and BGP semantics, dependency validation and behavior comparisons |
| 9. User experience | `src/ui/` | Import through export, accessible mapping editor, linked source and target panes, decision history, correction and retest flows |
| 10. CLI and reporting | `src/cli/`, `src/reports/` | Repeatable headless conversion, exit codes, JSON schema, safe reports, redaction tests and export gates shared with the UI |
| 11. Independent configuration tester | `qa/conversion/` | Real-input corpus, independent expectations, target syntax checks, failure tests, UI-to-CLI parity and reproducible defect reports |
| 12. Independent network tester | `qa/behavior/` | Matched source/target topologies, control-plane and forwarding assertions, isolated lab runs, negative controls and independent evidence |

**Sequence.** Start testers 11 and 12 during contract design. Have them freeze expected results before seeing generated output. First integrate S01 end to end. Next pass C01 and demonstrate correct handling of C02 and N01. Then complete the other directions. In a constrained environment run agents 1–8 and 11–12 first, then 9–10 with the testers retained or resumed. Use separate output directories. The lead integrates and distributes a single versioned candidate with a recorded build hash.

## What the testers must actually do

Read [test-pack/CASES.md](test-pack/CASES.md). Run all eight supplied inputs and extend the suite. These are starting materials, not results. For each direction require a simple success, a complex success with three interacting features, and an intentional refusal or actionable partial conversion. That is a minimum of **33 distinct directional scenarios**. Count supplied cases toward that floor only where applicable.

**Tester 11** must source authentic, authorized examples for each source OS, including an ASR 920 configuration from an authorized lab or export. Use sanitized captures, public lab snapshots or reproducible vendor examples with provenance. Keep at least one previously unseen real input per source OS out of developer fixtures. Do not present invented examples as captures. Freeze expected facts independently of the converter. Run the packaged UI and CLI, compare actual exports, use a separate target parser or native validator where available, and investigate every warning and missing line. Test unsupported syntax, duplicate mappings, redaction, huge files, cancellation, stale results and deterministic reruns.

**Tester 12** must run the original and translated configurations in matched, isolated environments. Keep the peers, links and traffic demands constant. Verify the source first, then replace only the migrating device with the unedited generated candidate and recorded mappings. Check forwarding and denial in both directions, route tables per VRF, next hops, adjacencies, advertised and rejected prefixes, ACL bindings, VLAN tags and link-failure behavior. Use independent modeling such as Batfish for supported features and licensed virtual or physical labs for live behavior. Record unsupported or ignored semantics. An empty comparison with missing routes or peers is inconclusive. Prove the tests catch seeded faults on disposable copies.

No live network access, external traffic, paid resources, or acquisition of restricted images without separate authorization. When exact hardware or images are unavailable, run every feasible local check and report the exact remaining device, version, topology and observation needed. A virtual EOS test provides virtual evidence only. Do not let missing hardware stop implementation or offline QA.

## Release and handoff

1. Each tester reports case ID, build hash, profile versions, fixture provenance and checksum, mappings, tool versions, commands, expected and observed facts, redacted evidence, status and limitations. Use pass, fail, blocked or unrun. Keep failed attempts. A correct refusal passes only its negative test.
2. Give every defect an owner and reproducer. The owner fixes it, adds a regression and returns it to the reporting tester. Both testers rerun the final identical build. Keep an independent holdout set. Never relax expectations to fit the implementation.
3. Block release of an affected direction for any unexplained source loss, invalid target syntax, exposed secret, unauthorized reachability, lost required reachability, tag mismatch, route leak or unresolved critical defect. Require all mandatory cases to pass before claiming that direction is verified. Report evidence separately per direction, version and feature. Label incomplete directions experimental or unavailable.
4. Deliver source, lockfile, Windows quick start, offline application, CLI, example inputs and mappings, actual generated outputs, customer documentation, reproducible test commands, test evidence, issue ledger, component licenses and a limitations table. Package the app separately from developer and lab materials. Verify a clean extraction and a complete offline conversion.
5. Finish with a concise summary of conversions demonstrated, blocked cases, exact models exercised, defects fixed, and what still needs lab confirmation. Never fabricate a pass, screenshot, transcript or hardware test.
