# RouteShift migration review

**blocked**

Configuration export withheld. Correct the issues below and run the conversion again.

| Role | Operating system · hardware · release |
| --- | --- |
| Source | Cisco IOS XE · ASR-920-24SZ-IM · 17.x |
| Target | Arista EOS · 7020SR-24C2 · 4.x |

The inventory reflects offline analysis only. Native syntax, forwarding, virtual devices and physical hardware remain unverified. Keep this detailed report private.

## Findings

Source lines count from 1 in the original file, including comments and blanks. For a group of related commands, start at the main line. Repeated identical notices share a row.

| Severity | Code | Source lines | Main line | Output lines | Object | Review or remedy |
| --- | --- | --- | --- | --- | --- | --- |
| error | QINQ\_UNVERIFIED | 3, 7-10, 18-20 | 8 | — | GigabitEthernet0/0/3 | GigabitEthernet0/0/3 service 17 matches 310/41 → BD77 / BDI77 198.51.100.1/24 (ingress pop 2, egress restore 2). QinQ classification, isolation and two-way tag rewrite are unverified. Preserve both tags independently. Never merge services by outer VLAN. |
| error | QINQ\_UNVERIFIED | 3, 12-15, 22-24 | 13 | — | GigabitEthernet0/0/3 | GigabitEthernet0/0/3 service 18 matches 310/42 → BD78 / BDI78 203.0.113.1/24 (ingress pop 2, egress restore 2). QinQ classification, isolation and two-way tag rewrite are unverified. Preserve both tags independently. Never merge services by outer VLAN. |

## Port assignments

Assignments confirmed for the lab.

| Source | Target | Reason |
| --- | --- | --- |
| GigabitEthernet0/0/3 | Ethernet3 | Explicit port selection. Confirm optics, cabling, speed and license in the lab. |
| BDI77 | Unassigned | No verified encapsulation mapping. Review the service findings. |
| BDI78 | Unassigned | No verified encapsulation mapping. Review the service findings. |

## Inventory

| Metric | Source | Target preview |
| --- | --- | --- |
| interfaces | 3 | 0 |
| addressed | 2 | 0 |
| vlans | 0 | 0 |
| services | 2 | 0 |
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
| preserved | 0 |
| transformed | 0 |
| needs input | 2 |
| unsupported | 0 |
| intentionally omitted | 6 |
| unparsed | 0 |
| withheld | 17 |

Withheld lines were recognized, but another issue blocked export. Start with unsupported settings, unparsed commands and lines that need input.

The JSON audit records source and target line links. A missing target line can indicate an omission, a blocker or a setting expressed by the target default.

## Source service dependencies

| Port | Service | Wire tags | Pop count | Symmetric | Bridge domain |
| --- | --- | --- | --- | --- | --- |
| GigabitEthernet0/0/3 | 17 | 310/41 | 2 | yes | 77 |
| GigabitEthernet0/0/3 | 18 | 310/42 | 2 | yes | 78 |

## Before testing
1. Isolate the lab. Record the source configuration, startup state, peer routes, filter counters and a rollback snapshot.
2. Verify the exact target image, licenses, defaults, port speeds, optics and cabling. Start with a clean target. Merging a fragment with an existing configuration can change the outcome.
3. Resolve all errors, confirm mappings and provision credentials separately. Keep authentication material out of reports.
4. Test only a new candidate from a successful conversion. Save native validation diagnostics before enabling any lab link.

## Expected lab observations
- Match interface addresses, shutdown state and routing tables to the source. Check return paths as well as forward paths. A disabled spare must carry no traffic.
- Compare VLAN membership, wire tags and gateway reachability in both directions. Verify disallowed and untagged traffic. Test bundle members individually and together.
- If any route, permission, tag or adjacency differs unexpectedly, stop the test. Restore the baseline and retain a sanitized reproducer.
