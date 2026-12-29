# RouteShift migration review

**candidate ready for lab**

An editable candidate is available for isolated lab testing.

| Role | Operating system · hardware · release |
| --- | --- |
| Source | Arista EOS · vEOS · 4.21.1.1F |
| Target | Cisco IOS XE · ASR-920-24SZ-IM · 17.x |

The inventory reflects offline analysis only. Native syntax, forwarding, virtual devices and physical hardware remain unverified. Keep this detailed report private.

## Findings

Source lines count from 1 in the original file, including comments and blanks. For a group of related commands, start at the main line. Repeated identical notices share a row.

| Severity | Code | Source lines | Main line | Output lines | Object | Review or remedy |
| --- | --- | --- | --- | --- | --- | --- |
| info | IOS\_ECMP\_LAB | 35-37, 48-49 | 37 | — | — | Test equal-cost path eligibility, AS-path rules and installed next-hop count on the selected IOS XE platform. |

## Port assignments

Assignments confirmed for the lab.

| Source | Target | Reason |
| --- | --- | --- |
| Ethernet1 | GigabitEthernet0/0/1 | Explicit port selection. Confirm optics, cabling, speed and license in the lab. |
| Ethernet2 | GigabitEthernet0/0/2 | Explicit port selection. Confirm optics, cabling, speed and license in the lab. |
| Ethernet3 | GigabitEthernet0/0/3 | Explicit port selection. Confirm optics, cabling, speed and license in the lab. |
| Ethernet4 | GigabitEthernet0/0/4 | Explicit port selection. Confirm optics, cabling, speed and license in the lab. |
| Ethernet10 | GigabitEthernet0/0/5 | Explicit port selection. Confirm optics, cabling, speed and license in the lab. |
| Loopback0 | Loopback0 | Preserve the logical interface role in target syntax. |
| Loopback123 | Loopback123 | Preserve the logical interface role in target syntax. |

## Inventory

| Metric | Source | Target preview |
| --- | --- | --- |
| interfaces | 7 | 7 |
| addressed | 7 | 7 |
| vlans | 0 | 0 |
| services | 0 | 0 |
| vrfs | 0 | 0 |
| static routes | 0 | 0 |
| bgp peers | 5 | 5 |
| ospf processes | 0 | 0 |
| prefix rules | 0 | 0 |
| policy terms | 0 | 0 |
| acl rules | 0 | 0 |

## Source coverage

| Disposition | Lines |
| --- | --- |
| preserved | 15 |
| transformed | 21 |
| needs input | 0 |
| unsupported | 0 |
| intentionally omitted | 15 |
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
- For local AS 65000, check remote AS, session state, prefixes accepted and rejected, communities and withdrawals against the same peers. Confirm the expected advertisements at each peer.

| Peer | AS | Import | Export | Admin |
| --- | --- | --- | --- | --- |
| 10.10.11.2 | 65001 | — | — | enabled |
| 10.10.12.2 | 65001 | — | — | enabled |
| 10.10.13.2 | 65001 | — | — | enabled |
| 10.10.14.2 | 65001 | — | — | enabled |
| 10.10.100.2 | 65001 | — | — | enabled |

- If any route, permission, tag or adjacency differs unexpectedly, stop the test. Restore the baseline and retain a sanitized reproducer.
