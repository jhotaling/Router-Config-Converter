# RouteShift profile matrix

The [acceptance results](results.json) cover all 400 ordered pairs of the 20 OS, model and release combinations currently offered in [profiles.ts](../../src/profiles.ts). That includes 20 identical pairs and migrations between models or releases of the same OS. The runner enumerates the Cartesian product directly. A missing direction cannot disappear from the tests just because the UI omits it.

## Reproduce from the repository root

Use Node.js 24 or later. The checks use the local engine source, require no network access and do not operate a device.

| Command | What it checks |
| --- | --- |
| `node qa/matrix/run.mjs --standard-only` | Fast sweep of all 400 pairs using the simple, dual-stack and four control inputs. Leaves the evidence unchanged. |
| `node qa/matrix/run.mjs` | Full 3,600-case sweep and regeneration of `results.json` after all checks succeed. |
| `node qa/matrix/advanced.mjs` | Separate 180-case boundary sweep and regeneration of `advanced.json`. |
| `node qa/matrix/run.mjs --verify` | Repeats the full acceptance suite and checks its evidence byte for byte after normalizing line endings. |
| `node qa/matrix/advanced.mjs --verify` | Repeats the boundary sweep and compares it to its recorded evidence. |
| `node --test qa/matrix/checks.test.mjs` | Tests the assertions against altered candidates, a detached ECMP policy and an invalid model-specific port. |

Run against a stable checkout. Each report records the engine version, a digest of source and checker files, fixture digests and SHA-256 digests of generated candidates. The last passing report stays on disk if a new run fails. Check the exit code or use `--verify` to detect stale evidence.

## Acceptance cases

Each row in `pairs` identifies a source and target index in `axis`. The remaining fields are zero-based indices into `outcomes`. Each conversion runs even when several releases yield identical outcomes. Results include raw error, warning and information counts by code. A grouped finding may reference several source lines.

| Cases per pair | Checks |
| --- | --- |
| Simple and dual-stack | Two [native examples](../conversion/cases.mjs) for each input OS. Verify a hostname, interface address, description, static next hop and, on the dual-stack path, a loopback, IPv6 and a disabled spare. The [reference reader](../conversion/inspect.mjs) checks the target text. |
| X01 | Dual-stack metro edge with 827 static paths, two default routes and a disabled spare. |
| X02 | Regional router with 816 paths in two isolated tables that reuse the same address space. |
| X03 | Dual-uplink core with 840 paths, including equal-cost choices and 280 backup paths at distance 180. For Junos, check that a forwarding-table policy actually selects static routes and applies load balancing. |
| Four export controls | Verify the unconfirmed and partial cases only show previews. A duplicate destination and an unknown statement must each block export with a diagnostic. These 800 expected error cases are reported separately from conversion outcomes. |

For each large case, the four source profiles matching the original dialect use the original file directly, yielding 80 direct checks across 20 targets. The other 16 source profiles use checked candidates from the fixture's nominated source profile. Their 320 additional checks per case are labelled `Reimport` in `totals`. Each record in `reimports` identifies the direct conversion by its origin and new source profile and records the input hash. Thus the 1,200 scale checks comprise 240 direct and 960 derived conversions from three distinct synthetic topologies.

Every positive case requires an exportable candidate and zero errors. The [scale facts](../../test-pack/scale/expected.json) specify the expected host, ports, addresses, administrative states, tables and static paths. For reimports only the mapped port names change. [Separate checks](native.mjs) read actual candidate text, including IOS masks, scoped NX-OS routes, qualified Junos next hops and FRR table suffixes. Every prefix, next hop, VRF and explicit distance must match the expected multiset. A recognized limitation, such as the Junos ECMP lab warning, remains visible.

## Advanced boundaries

The [advanced report](advanced.json) uses only the original files, with every source template matching their OS and all 20 targets. `pairs` contains the fixture ID, source and target indices and an index into `outcomes`. The runner records candidate availability, diagnostic counts and codes, and compares modeled fields against expected values from the generator. A blocked conversion stays a refusal even when the error count is below five.

| Fixture | Native source profiles | Target checks | Additional features |
| --- | ---: | ---: | --- |
| X04 | 4 | 80 | Ordered interface ACL, BGP peer, prefix filters, route policies and network advertisements. |
| X05 | 2 | 40 | VLAN database, trunks, LACP, switched virtual interfaces and isolated tables. |
| X06 | 3 | 60 | BGP community handling, partner policies, OSPF and static routes. |

This is an offline check of selected syntax templates. Different release selections can share an adapter and produce identical output. The tests cannot establish behavior on vendor images, licensed feature sets, installed hardware or live traffic. The advanced fixtures intentionally include conditions that a target may be unable to represent, such as transit ACLs on a routing-only Linux daemon, hardware port shortages and unsupported BGP community families.
