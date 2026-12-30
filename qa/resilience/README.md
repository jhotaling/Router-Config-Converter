# Large-file resilience checks

From the RouteShift root, run `node --test qa/resilience/distance.test.mjs` and `node qa/resilience/run.mjs` against an existing build. The runner verifies both shipped files against `dist/manifest.json` at the beginning and end. It executes the packaged CLI in a separate temporary directory for each scenario. Only compact JSON evidence remains under `qa/resilience/evidence/`. Match the full build ID inside that file to the release under review. Repeated attempts get different filenames.

These six workloads are **synthetic**. Their independent checks use native configuration text, a fixed port map, known peers and a small offline forwarding model. The suite reads no application source or generator answer file. It also uses the independent parser in [the smaller network suite](../behavior/network.mjs). The tests do not exercise device images, actual packet forwarding, optics, LACP negotiation, route convergence, hardware table capacity or native command acceptance.

## Score per input

A clean reference input must have at least 800 lines. Ten independent checks earn one point each. Missing output or five or more errors on that input force a zero score. Any unresolved error on the reference output prevents a perfect score. An expected rejection of a deliberate fault never counts as a successful conversion of that input.

1. Confirm a nonempty, parseable export and successful CLI status.
2. Reconcile source and target line references, omissions and route counts.
3. Compare the complete interface, administrative state, addressing, VRF and static path inventory.
4. Compare longest-match decisions and separately specified next-hop examples.
5. Compare individual and combined physical-link failures and VRF isolation.
6. Check workload-specific conditions in the table below.
7. Detect a semantic error and a dropped route in separate in-memory copies of the candidate.
8. Deny a port collision, remove stale output, then restore byte-identical output using a Windows line-ending and BOM variant.
9. Inject an unknown statement and a fake credential separately. Require refusal, correct original line numbers, no candidate and no disclosure in files or CLI output.
10. Make up to the final 540 next hops unreachable, require refusal and compare the exact set of affected source lines, including grouped diagnostics.

| Input | Independent checks |
|---|---|
| X01 · IOS XE to EOS | 827 dual-stack paths. Host and subnet exceptions override aggregates and defaults. The disabled spare cannot replace the live handoff. |
| X02 · Junos to IOS XE | 816 paths, equally divided between CLINIC and FREIGHT. Both reuse subnet addresses. Separate lookups in each tenant and the global table prevent a false match from overlapping addresses. |
| X03 · EOS to Junos | 840 paths. Compare equal-cost next hops, 280 floating backups, static forwarding-table export and loss of each uplink. The [Junos qualified next-hop reference](https://www.juniper.net/documentation/us/en/software/junos/cli-reference/topics/ref/statement/qualified-next-hop-edit-routing-options.html) describes the preference mechanism. Hash distribution remains a device test. |
| X04 · IOS XE to EOS | 160 branch routes and 960 ordered ingress-filter decisions. Verify the exact accepted and advertised /24 sets, rejection of /25s and opposite-direction prefixes, local preference and metric. |
| X05 · NX-OS to EOS | Four tenant uplinks, four active LACP bundles, eight trunk members, four access ports, 100 VLANs and 96 dual-stack gateways. Probe all 400 bundle/VLAN combinations and single and double member failures. Loss of the trunk does not assert an SVI is down if other live access links remain. |
| X06 · FRRouting to EOS | 256 service prefixes, four partners and separate policy terms. Check all peers and local preference values, metrics, two active OSPF links and six passive interfaces. Assume the Linux host supplies forwarding and the listed links. |

The forwarding model tests the first, last and midpoint addresses of each original prefix, plus adjacent addresses where valid. Duplicates are removed before matching in every table and failure state. Selection uses the longest matching prefix then the lowest preference. Equal-cost paths are treated as eligible alternatives. The table digest compares each selected prefix, mapped interface, next hop and normalized static priority. Paths with no explicit preference use the common baseline rank only within the static-only candidate set. No dynamic route competes for these static destinations.

## BGP administrative distance

The older [network probes](../behavior/probes.mjs) also compare the exact external, internal and local BGP distance values and inject a competing route to the same prefix at distance 110. Removing the generated override must change the external route winner. [Arista EOS](https://www.arista.com/en/um-eos/eos-border-gateway-protocol-bgp) defaults to 200 for all three. The tested [Cisco profiles](https://www.cisco.com/c/en/us/td/docs/ios-xml/ios/iproute_bgp/command/irg-cr-book/bgp-c1.html) use 20, 200 and 200. [FRR Zebra](https://docs.frrouting.org/en/stable-10.0/zebra.html) specifies external and internal priorities, and the [FRR 10 routing implementation](https://github.com/FRRouting/frr/blob/stable/10.0/bgpd/bgp_route.c#L15148-L15166) uses the internal default for locally originated routes. Tests cover malformed values, independent internal and local priorities, and an equal-distance tie without predicting the platform tie-breaker.
