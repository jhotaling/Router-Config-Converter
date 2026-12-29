# RouteShift migration review

**candidate ready for lab**

An editable candidate is available for isolated lab testing.

| Role | Operating system · hardware · release |
| --- | --- |
| Source | Arista EOS · 7020SR-24C2 · 4.x |
| Target | Juniper Junos · vMX · 22.x |

The inventory reflects offline analysis only. Native syntax, forwarding, virtual devices and physical hardware remain unverified. Keep this detailed report private.

## Findings

Source lines count from 1 in the original file, including comments and blanks. For a group of related commands, start at the main line. Repeated identical notices share a row.

| Severity | Code | Source lines | Main line | Output lines | Object | Review or remedy |
| --- | --- | --- | --- | --- | --- | --- |
| info | NO\_DIRECT\_OUTPUT | 2, 4, 14 | — | — | — | No separate target command was generated. Check the effective setting and platform default. |

## Port assignments

Assignments confirmed for the lab.

| Source | Target | Reason |
| --- | --- | --- |
| Ethernet1 | ge-0/0/0 | Explicit port selection. Confirm optics, cabling, speed and license in the lab. |
| Ethernet2 | ge-0/0/1 | Explicit port selection. Confirm optics, cabling, speed and license in the lab. |

## Inventory

| Metric | Source | Target preview |
| --- | --- | --- |
| interfaces | 2 | 2 |
| addressed | 2 | 2 |
| vlans | 0 | 0 |
| services | 0 | 0 |
| vrfs | 2 | 2 |
| static routes | 3 | 3 |
| bgp peers | 0 | 0 |
| ospf processes | 0 | 0 |
| prefix rules | 0 | 0 |
| policy terms | 0 | 0 |
| acl rules | 0 | 0 |

## Source coverage

| Disposition | Lines |
| --- | --- |
| preserved | 0 |
| transformed | 19 |
| needs input | 0 |
| unsupported | 0 |
| intentionally omitted | 3 |
| unparsed | 0 |
| withheld | 0 |

The JSON audit records source and target line links. A missing target line can indicate an omission, a blocker or a setting expressed by the target default.

## Before testing
1. Isolate the lab. Record the source configuration, startup state, peer routes, filter counters and a rollback snapshot.
2. Verify the exact target image, licenses, defaults, port speeds, optics and cabling. Start with a clean target. Merging a fragment with an existing configuration can change the outcome.
3. Resolve all errors, confirm mappings and provision credentials separately. Keep authentication material out of reports.
4. Test only a new candidate from a successful conversion. Save native validation diagnostics before enabling any lab link.

## Expected lab observations
- Match interface addresses, shutdown state and routing tables to the source. Check return paths as well as forward paths. A disabled spare must carry no traffic.
- Compare routes in each VRF. Shared address ranges must remain isolated during normal operation and link failures.
- Verify each static prefix and next hop in the expected routing table. With the next hop withdrawn, check that fallback behavior matches the baseline.

| VRF | Prefix | Next hop | Distance |
| --- | --- | --- | --- |
| BLUE | 203.0.113.0/24 | 192.0.2.2 | profile default |
| BLUE | 198.51.100.0/24 | 192.0.2.2 | profile default |
| GREEN | 203.0.113.0/24 | 192.0.2.3 | profile default |

- If any route, permission, tag or adjacency differs unexpectedly, stop the test. Restore the baseline and retain a sanitized reproducer.
