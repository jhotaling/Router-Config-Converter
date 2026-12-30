# RouteShift migration review

**candidate ready for lab**

An editable candidate is available for isolated lab testing.

| Role | Operating system · hardware · release |
| --- | --- |
| Source | Juniper Junos · vMX · 22.x |
| Target | Cisco IOS XE · ISR 4331 · 17.x |

The inventory reflects offline analysis only. Native syntax, forwarding, virtual devices and physical hardware remain unverified. Keep this detailed report private.

## Findings

No diagnostics were raised.

## Port assignments

Assignments confirmed for the lab.

| Source | Target | Reason |
| --- | --- | --- |
| ge-0/0/0 | GigabitEthernet0/0/1 | Explicit port selection. Confirm optics, cabling, speed and license in the lab. |

## Inventory

| Metric | Source | Target preview |
| --- | --- | --- |
| interfaces | 1 | 1 |
| addressed | 1 | 1 |
| vlans | 0 | 0 |
| services | 0 | 0 |
| vrfs | 0 | 0 |
| static routes | 2 | 2 |
| bgp peers | 0 | 0 |
| ospf processes | 0 | 0 |
| prefix rules | 0 | 0 |
| policy terms | 0 | 0 |
| acl rules | 0 | 0 |

## Source coverage

| Disposition | Lines |
| --- | --- |
| preserved | 0 |
| transformed | 6 |
| needs input | 0 |
| unsupported | 0 |
| intentionally omitted | 0 |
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
- Verify each static prefix and next hop in the expected routing table. With the next hop withdrawn, check that fallback behavior matches the baseline.

| VRF | Prefix | Next hop | Distance |
| --- | --- | --- | --- |
| default | 198.51.100.0/24 | 192.0.2.6 | profile default |
| default | 2001:db8:20::/64 | 2001:db8:10::2 | profile default |

- If any route, permission, tag or adjacency differs unexpectedly, stop the test. Restore the baseline and retain a sanitized reproducer.
