# RouteShift migration review

**candidate ready for lab**

An editable candidate is available for isolated lab testing.

| Role | Operating system · hardware · release |
| --- | --- |
| Source | Cisco IOS XE · ISR 4331 · 17.x |
| Target | Juniper Junos · vMX · 22.x |

The inventory reflects offline analysis only. Native syntax, forwarding, virtual devices and physical hardware remain unverified. Keep this detailed report private.

## Findings

Source lines count from 1 in the original file, including comments and blanks. For a group of related commands, start at the main line. Repeated identical notices share a row.

| Severity | Code | Source lines | Main line | Output lines | Object | Review or remedy |
| --- | --- | --- | --- | --- | --- | --- |
| info | NO\_DIRECT\_OUTPUT | 12, 14 | — | — | — | No separate target command was generated. Check the effective setting and platform default. |

## Port assignments

Assignments confirmed for the lab.

| Source | Target | Reason |
| --- | --- | --- |
| GigabitEthernet0/0/1 | ge-0/0/0 | Explicit port selection. Confirm optics, cabling, speed and license in the lab. |
| GigabitEthernet0/0/2 | ge-0/0/1 | Explicit port selection. Confirm optics, cabling, speed and license in the lab. |

## Inventory

| Metric | Source | Target preview |
| --- | --- | --- |
| interfaces | 2 | 2 |
| addressed | 2 | 2 |
| vlans | 0 | 0 |
| services | 0 | 0 |
| vrfs | 0 | 0 |
| static routes | 0 | 0 |
| bgp peers | 0 | 0 |
| ospf processes | 1 | 1 |
| prefix rules | 0 | 0 |
| policy terms | 0 | 0 |
| acl rules | 0 | 0 |

## Source coverage

| Disposition | Lines |
| --- | --- |
| preserved | 0 |
| transformed | 12 |
| needs input | 0 |
| unsupported | 0 |
| intentionally omitted | 4 |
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
- Confirm OSPF neighbors in the expected areas. Passive LANs should advertise without forming an adjacency.
- If any route, permission, tag or adjacency differs unexpectedly, stop the test. Restore the baseline and retain a sanitized reproducer.
