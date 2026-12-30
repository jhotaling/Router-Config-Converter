# RouteShift migration review

**candidate ready for lab**

An editable candidate is available for isolated lab testing.

| Role | Operating system · hardware · release |
| --- | --- |
| Source | Cisco IOS · IOSv · 15.2 |
| Target | Arista EOS · 7020SR-24C2 · 4.x |

The inventory reflects offline analysis only. Native syntax, forwarding, virtual devices and physical hardware remain unverified. Keep this detailed report private.

## Findings

Source lines count from 1 in the original file, including comments and blanks. For a group of related commands, start at the main line. Repeated identical notices share a row.

| Severity | Code | Source lines | Main line | Output lines | Object | Review or remedy |
| --- | --- | --- | --- | --- | --- | --- |
| info | BGP\_REACHABILITY | 33, 35 | — | — | — | Verify the route and return path to the non-connected neighbor in the lab. |

## Port assignments

Assignments confirmed for the lab.

| Source | Target | Reason |
| --- | --- | --- |
| Loopback0 | Loopback0 | Preserve the logical interface role in target syntax. |
| Ethernet0/0 | Ethernet4 | Explicit port selection. Confirm optics, cabling, speed and license in the lab. |
| GigabitEthernet0/0 | Ethernet1 | Explicit port selection. Confirm optics, cabling, speed and license in the lab. |
| GigabitEthernet1/0 | Ethernet2 | Explicit port selection. Confirm optics, cabling, speed and license in the lab. |
| GigabitEthernet2/0 | Ethernet3 | Explicit port selection. Confirm optics, cabling, speed and license in the lab. |

## Inventory

| Metric | Source | Target preview |
| --- | --- | --- |
| interfaces | 5 | 5 |
| addressed | 4 | 4 |
| vlans | 0 | 0 |
| services | 0 | 0 |
| vrfs | 0 | 0 |
| static routes | 0 | 0 |
| bgp peers | 2 | 2 |
| ospf processes | 1 | 1 |
| prefix rules | 0 | 0 |
| policy terms | 0 | 0 |
| acl rules | 6 | 6 |

## Source coverage

| Disposition | Lines |
| --- | --- |
| preserved | 10 |
| transformed | 29 |
| needs input | 0 |
| unsupported | 0 |
| intentionally omitted | 16 |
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
- For local AS 2, check remote AS, session state, prefixes accepted and rejected, communities and withdrawals against the same peers. Confirm the expected advertisements at each peer.

| Peer | AS | Import | Export | Admin |
| --- | --- | --- | --- | --- |
| 2.1.2.1 | 2 | — | — | enabled |
| 2.1.2.2 | 2 | — | — | enabled |

- Confirm OSPF neighbors in the expected areas. Passive LANs should advertise without forming an adjacency.
- Exercise a permitted and a denied flow on each ACL binding. Check ingress or egress counters, filter order and the implicit action.
- If any route, permission, tag or adjacency differs unexpectedly, stop the test. Restore the baseline and retain a sanitized reproducer.
