# RouteShift migration review

**candidate ready for lab**

An editable candidate is available for isolated lab testing.

| Role | Operating system · hardware · release |
| --- | --- |
| Source | Arista EOS · 7020SR-24C2 · 4.x |
| Target | Cisco NX-OS · N9K-C93180YC-EX · 10.x |

The inventory reflects offline analysis only. Native syntax, forwarding, virtual devices and physical hardware remain unverified. Keep this detailed report private.

## Findings

Source lines count from 1 in the original file, including comments and blanks. For a group of related commands, start at the main line. Repeated identical notices share a row.

| Severity | Code | Source lines | Main line | Output lines | Object | Review or remedy |
| --- | --- | --- | --- | --- | --- | --- |
| info | NO\_DIRECT\_OUTPUT | 2 | — | — | — | No separate target command was generated. Check the effective setting and platform default. |

## Port assignments

Assignments confirmed for the lab.

| Source | Target | Reason |
| --- | --- | --- |
| Port-Channel7 | Port-Channel7 | Preserve the logical interface role in target syntax. |
| Ethernet1 | Ethernet1/1 | Explicit port selection. Confirm optics, cabling, speed and license in the lab. |
| Ethernet2 | Ethernet1/2 | Explicit port selection. Confirm optics, cabling, speed and license in the lab. |
| Vlan10 | Vlan10 | Preserve the logical interface role in target syntax. |
| Vlan20 | Vlan20 | Preserve the logical interface role in target syntax. |

## Inventory

| Metric | Source | Target preview |
| --- | --- | --- |
| interfaces | 5 | 5 |
| addressed | 2 | 2 |
| vlans | 2 | 2 |
| services | 0 | 0 |
| vrfs | 0 | 0 |
| static routes | 0 | 0 |
| bgp peers | 0 | 0 |
| ospf processes | 0 | 0 |
| prefix rules | 0 | 0 |
| policy terms | 0 | 0 |
| acl rules | 0 | 0 |

## Source coverage

| Disposition | Lines |
| --- | --- |
| preserved | 29 |
| transformed | 3 |
| needs input | 0 |
| unsupported | 0 |
| intentionally omitted | 6 |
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
- Compare VLAN membership, wire tags and gateway reachability in both directions. Verify disallowed and untagged traffic. Test bundle members individually and together.
- If any route, permission, tag or adjacency differs unexpectedly, stop the test. Restore the baseline and retain a sanitized reproducer.
