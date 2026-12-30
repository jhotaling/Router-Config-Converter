# Large RouteShift examples

These six synthetic lab configurations use private or documentation address ranges. They contain no customer exports or credentials. The first three exercise routed features shared across target profiles. The other three exercise specific dependencies, including packet filters, switching and dynamic routing. A hardware or software profile that lacks an equivalent capability should still block export.

## What each case exercises

| Input | Original profile | Lines | Commands | Suggested target |
|---|---|---:|---:|---|
| [X01 · Branch edge](../examples/X01-iosxe-edge.cfg) | IOS XE, ASR-920-24SZ-IM, 17.x | 849 | 843 | EOS, 7020SR-24C2, 4.x |
| [X02 · Regional services](../examples/X02-junos-regional.set) | Junos, vMX, 22.x | 830 | 830 | IOS XE, ISR 4331, 17.x |
| [X03 · Dual backbone](../examples/X03-eos-core.cfg) | EOS, 7020SR-24C2, 4.x | 864 | 859 | Junos, vMX, 22.x |
| [X04 · Policy exchange](../examples/X04-iosxe-policy.cfg) | IOS XE, ASR-920-24SZ-IM, 17.x | 1,161 | 1,149 | EOS, 7020SR-24C2, 4.x |
| [X05 · Campus distribution](../examples/X05-nxos-campus.cfg) | NX-OS, N9K-C93180YC-EX, 10.x | 936 | 935 | EOS, 7020SR-24C2, 4.x |
| [X06 · Partner fabric](../examples/X06-frr-fabric.cfg) | FRRouting, Linux, 10.x | 1,172 | 1,138 | EOS, 7020SR-24C2, 4.x |

The command count excludes blank lines, comments, version banners, `end` and `exit` family delimiters. Every route in each source has a distinct table, prefix, next-hop and distance combination.

## Checks for a migration review

1. **X01** connects 165 branch routers, eight voice gateways and two probe collectors on one dual-stack Ethernet handoff. The second port stays shut. Out of 827 routes, the branch aggregate sends `10.16.2.37` to `192.0.2.2`. The voice subnet sends `10.16.12.3` to `192.0.2.173` and the probe host `10.16.15.251` to `192.0.2.190`. Check both default routes and the equivalent IPv6 voice exceptions.
2. **X02** isolates 102 dual-stack sites per tenant with 816 total routes. CLINIC and FREIGHT intentionally reuse interface and destination addresses. A lookup for `172.16.3.193` selects `198.51.100.230` in CLINIC and `198.51.100.240` in FREIGHT. The default table has neither path.
3. **X03** defines 840 paths for 420 prefixes. Seventy dual-stack cache pools have two equal-cost paths. Another 140 dual-stack service pools alternate their preferred uplink, with a floating route at distance 180. Withdraw the primary next hop for `10.80.70.0/24` and check that `192.0.2.6` becomes eligible. Equal preference represents candidate paths only. Actual load sharing and link convergence need platform tests.
4. **X04** uses one eBGP upstream and 160 branches behind a concentrator. Check that all 160 locally announced networks have static backing, that the inbound policy selects 160 exact service prefixes with local preference 220 and that exports carry metric 30. The ordered 481-entry ingress ACL allows each branch to reach its own HTTPS portal and time server before denying other service-block access. For `10.100.7.17`, TCP port 443 at `10.120.7.10` should pass and the same request to `10.120.8.10` should fail.
5. **X05** uses four tenant VRFs, 100 named VLANs, 96 dual-stack gateways, four two-member LACP trunks, four access ports and four routed uplinks. Each trunk carries its own 24 tenant VLANs and one native parking VLAN. Port-channel 10 should admit VLANs 100–124 only. VLAN 100 has no gateway. Each tenant has separate IPv4 and IPv6 default routes.
6. **X06** separates four eBGP partners with 512 exact prefix matches and 16 route-map clauses. There are 256 backed service advertisements split into four disjoint export sets of 64. Verify that a partner receives only its own set. Two active OSPF backbone links and six passive LANs use area zero. The FRR host link and forwarding prerequisites must be checked independently.

## Reproduce the inputs

From the RouteShift project root, use `node test-pack/scale/generate.mjs --check` to compare all six files to the authored plan without changing them. Running the same command without `--check` rewrites the six example files and [expected.json](expected.json). The generator uses only Node built-ins, with no converter imports.

The expectation file records each source profile, filename, SHA-256, original interface names, addresses, shutdown states, routes and applicable policy, switching and protocol settings. Lookup probes use `ip` as the destination and optional `vrf` and `failedHop` fields. The expected `nextHop` is a single address, an unordered set of equal-cost paths or `null` for no static path. The generator verifies these probes, subnet alignment, next-hop adjacency, static backing for advertisements and policy references. These fixture checks cover the authored plan only. Use independent conversion and behavior tests to evaluate the generated target configuration.
