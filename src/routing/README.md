# Routing checks

Run `node --test src/routing/*.test.ts` from the project root. The module checks parsed intent before mapping and compares the mapped model to a fresh parse of the rendered configuration. This catches many translation errors but cannot detect a shared misunderstanding in both vendor adapters. A passing result still needs independent lab tests.

## Assumptions and limits

| Check | Scope and review conditions |
|---|---|
| Addressing | Parse IPv4 and IPv6 exactly, including point-to-point /31 and /127. Reject invalid hosts, prefix lengths and overlapping connected prefixes within a VRF. Separate VRFs may reuse address space. Same-subnet aliases, shared anycast and unnumbered interfaces need separate review. |
| Forwarding | Require evidence of forwarding when addressed data links or routes would otherwise become routed implicitly. EOS VRF-specific forwarding is checked by the EOS adapter. Linux kernel forwarding and host link configuration must be verified independently. |
| Static routes | Require a directly reachable, same-family gateway on an enabled interface in the correct routing table. An explicit egress must match that link. Interface-only routes and discard routes are distinct from routes with a gateway. Recursive resolution requires review. An IPv6 link-local gateway requires an explicit IPv6 egress and independent neighbor verification. |
| Multipath and backups | Preserve every gateway, egress, distance, tag and descriptive name through reordering. FRR and Junos may omit a route name only with an explicit warning. Check equal-cost tiers including backups. EOS requires matching tags. Junos needs an explicit forwarding policy to share traffic between equal paths. |
| ACLs and policy | Preserve effective first-match order, attachment direction, exact network bounds and policy actions. Resolve references from BGP neighbors through policies to prefix lists. Only the modeled IPv4 ACL and policy subset can be compared. |
| OSPF | Resolve active area membership in the default routing table. Dotted and numeric area IDs compare by value. A local process renumbering is allowed. Check passive state on participating interfaces, router ID and connected redistribution. Conflicting area selectors or unmatched networks require review. |
| BGP | Compare resolved IPv4 unicast peers, local and remote ASNs, import and export policies, update source, administrative state, configured community families, originated networks, router ID and path limits. An interface can stand in for its local address only if exactly one IPv4 address is present. Non-connected peers need independent reachability checks. Confirm protocol defaults, session state, installed paths and advertised routes separately. |

## Route selection

The routing checks use these defaults. BGP values are listed in external, internal and local order. OSPF values are internal and external.

| Platform | Static | OSPF | BGP |
| --- | --- | --- | --- |
| Cisco IOS, IOS XE and FRR | 1 | 110 / 110 | 20 / 200 / 200 |
| NX-OS | 1 | 110 / 110 | 20 / 200 / 220 |
| EOS | 1 | 110 / 110 | 200 / 200 / 200 |
| Junos | 5 | 10 / 150 | 170 / 170 / 170 |

Implicit static preferences follow the destination default. Explicit preferences retain their numeric value. Crossing the Junos boundary with one default path and a second path of preference 1 through 5 for the same prefix in the same VRF changes the winner or creates or removes a tie. Set explicit preferences on both paths and verify the results. A backup at 180 retains its rank against a default static path.

Adapters that support BGP administrative distances must preserve the effective tuple across different defaults. For Junos conversions the checks also compare the relative order of competing static, BGP and OSPF routes. Only IPv4 routes in the default table can compete with the current dynamic protocol model. A shutdown peer cannot import routes. When a static prefix could change rank, the checker evaluates inbound policy terms and prefix-list length ranges in sequence. If the evaluation limit is reached, it assumes the route could be imported and requires review. Verify live advertisements, installed paths and failover separately.

## Vendor references

- The [Arista EOS IPv4 manual](https://www.arista.com/en/um-eos/eos-ipv4) describes the default IPv4 forwarding state, static administrative distance and shared ECMP tags. See also the [IPv6 forwarding commands](https://www.arista.com/en/um-eos/eos-ipv6), [EOS OSPF commands](https://www.arista.com/en/um-eos/eos-open-shortest-path-first-version-2) and [EOS BGP distances](https://www.arista.com/en/um-eos/eos-border-gateway-protocol-bgp).
- The [Cisco IPv6 command reference](https://www.cisco.com/c/en/us/td/docs/ios/ipv6/command/reference/ipv6_book/ipv6_09.html) documents the global IPv6 forwarding prerequisite.
- [RFC 4291 section 2.5.6](https://www.rfc-editor.org/rfc/rfc4291.html#section-2.5.6) defines the IPv6 link-local address format. The [Cisco IPv6 unicast routing guide](https://www.cisco.com/c/en/us/td/docs/switches/lan/catalyst9500/software/release/17-13/configuration_guide/rtng/b_1713_rtng_9500_cg/configuring_ipv6_unicast_routing.html) requires an interface and an adjacent neighbor for a link-local next hop.
- [Juniper routing protocol preferences](https://www.juniper.net/documentation/us/en/software/junos/routing-overview/bgp/topics/concept/routing-protocols-default-route-preference-values.html) and the [Cisco administrative distance reference](https://www.cisco.com/c/en/us/td/docs/ios/iproute_pi/command/reference/iri_book.pdf#page=24) explain why protocol competition must be checked when changing platforms.
- The [IOS BGP command reference](https://www.cisco.com/c/en/us/td/docs/ios/iproute_bgp/command/reference/irg_book/irg_bgp2.html) and the [Nexus 9000 NX-OS unicast routing guide, table 22](https://www.cisco.com/c/en/us/td/docs/dcn/nx-os/nexus9000/105x/unicast-routing-configuration/cisco-nexus-9000-series-nx-os-unicast-routing-configuration-guide.pdf#page=322) specify different local BGP defaults.
- See [FRR Zebra route selection](https://docs.frrouting.org/en/stable-10.5/zebra.html) and the [FRR distance definitions](https://github.com/FRRouting/frr/blob/336678aa1b83cd2b5ab4a39e1aa131c2c76d7095/lib/frrdistance.h) for the routing daemon's defaults.
- The Junos [OSPF overview](https://www.juniper.net/documentation/us/en/software/junos/ospf/topics/topic-map/ospf-overview.html) and [load balancing reference](https://www.juniper.net/documentation/us/en/software/junos/cli-reference/topics/ref/statement/load-balance-edit-forwarding-options.html) cover preference classes and forwarding path selection.
