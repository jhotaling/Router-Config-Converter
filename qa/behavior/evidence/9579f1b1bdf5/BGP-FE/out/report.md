# RouteShift migration review

**blocked**

Configuration export withheld. Correct the issues below and run the conversion again.

| Role | Operating system · hardware · release |
| --- | --- |
| Source | FRRouting · Linux · 10.x |
| Target | Arista EOS · 7020SR-24C2 · 4.x |

The inventory reflects offline analysis only. Native syntax, forwarding, virtual devices and physical hardware remain unverified. Keep this detailed report private.

## Findings

Source lines count from 1 in the original file, including comments and blanks. For a group of related commands, start at the main line. Repeated identical notices share a row.

| Severity | Code | Source lines | Main line | Output lines | Object | Review or remedy |
| --- | --- | --- | --- | --- | --- | --- |
| info | FRR\_HOST\_STATE | 1 | — | — | — | Linux must provide the intended links, VRF devices, table IDs, link membership, loopback devices, MTUs and administrative states. Verify IPv4 and IPv6 kernel forwarding, host firewall rules and reverse paths separately. |
| error | UNPARSED | 4 | — | — | — | No translation rule matched. Check the selected source OS and inspect the original command. Unrecognized text is hidden for privacy. |

## Port assignments

Assignments confirmed for the lab.

| Source | Target | Reason |
| --- | --- | --- |
| eth1 | Ethernet1 | Explicit port selection. Confirm optics, cabling, speed and license in the lab. |
| eth2 | Ethernet2 | Explicit port selection. Confirm optics, cabling, speed and license in the lab. |

## Inventory

| Metric | Source | Target preview |
| --- | --- | --- |
| interfaces | 2 | 0 |
| addressed | 2 | 0 |
| vlans | 0 | 0 |
| services | 0 | 0 |
| vrfs | 0 | 0 |
| static routes | 0 | 0 |
| bgp peers | 1 | 0 |
| ospf processes | 0 | 0 |
| prefix rules | 3 | 0 |
| policy terms | 2 | 0 |
| acl rules | 0 | 0 |

## Source coverage

| Disposition | Lines |
| --- | --- |
| preserved | 0 |
| transformed | 0 |
| needs input | 0 |
| unsupported | 0 |
| intentionally omitted | 6 |
| unparsed | 1 |
| withheld | 23 |

Withheld lines were recognized, but another issue blocked export. Start with unsupported settings, unparsed commands and lines that need input.

The JSON audit records source and target line links. A missing target line can indicate an omission, a blocker or a setting expressed by the target default.

## Before testing
1. Isolate the lab. Record the source configuration, startup state, peer routes, filter counters and a rollback snapshot.
2. Verify the exact target image, licenses, defaults, port speeds, optics and cabling. Start with a clean target. Merging a fragment with an existing configuration can change the outcome.
3. Resolve all errors, confirm mappings and provision credentials separately. Keep authentication material out of reports.
4. Test only a new candidate from a successful conversion. Save native validation diagnostics before enabling any lab link.

## Expected lab observations
- Match interface addresses, shutdown state and routing tables to the source. Check return paths as well as forward paths. A disabled spare must carry no traffic.
- For local AS 65010, check remote AS, session state, prefixes accepted and rejected, communities and withdrawals against the same peers. Confirm the expected advertisements at each peer.

| Peer | AS | Import | Export | Admin |
| --- | --- | --- | --- | --- |
| 192.0.2.2 | 65020 | IMPORT | EXPORT | enabled |

- Compare Linux addresses, link state, VRF assignments and IPv4 and IPv6 forwarding with the routing daemon. Validate host prerequisites separately.
- If any route, permission, tag or adjacency differs unexpectedly, stop the test. Restore the baseline and retain a sanitized reproducer.
