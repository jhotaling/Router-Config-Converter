# Routing checks

Run `node --test src/routing/routing.test.ts` from the project root. The module checks parsed intent before mapping and compares the mapped model to a fresh parse of the rendered configuration. This catches many translation errors but cannot detect a shared misunderstanding in both vendor adapters. A passing result still needs independent lab tests.

## Assumptions and limits

| Check | Scope and review conditions |
|---|---|
| Addressing | Parse IPv4 and IPv6 exactly, including point-to-point /31 and /127. Reject invalid hosts, prefix lengths and overlapping connected prefixes within a VRF. Separate VRFs may reuse address space. Same-subnet aliases, shared anycast and unnumbered interfaces need separate review. |
| Forwarding | Require evidence of forwarding when addressed data links or routes would otherwise become routed implicitly. EOS VRF-specific forwarding is checked by the EOS adapter. Linux kernel forwarding and host link configuration must be verified independently. |
| Static routes | Require a directly reachable, same-family next hop on an enabled interface in the correct routing table. Unknown recursive and dynamic resolution, discard routes and unscoped IPv6 link-local next hops require review. Check relative preferences in the lab. A Junos conversion with competing next hops for the same prefix or simultaneous OSPF and BGP requires preference review. |
| ACLs and policy | Preserve effective first-match order, attachment direction, exact network bounds and policy actions. Resolve references from BGP neighbors through policies to prefix lists. Only the modeled IPv4 ACL and policy subset can be compared. |
| OSPF | Resolve active area membership in the default routing table. Dotted and numeric area IDs compare by value. A local process renumbering is allowed. Check passive state on participating interfaces, router ID and connected redistribution. Conflicting area selectors or unmatched networks require review. |
| BGP | Compare resolved IPv4 unicast peers, local and remote ASNs, import and export policies, update source, administrative state, configured community families, originated networks, router ID and path limit. Non-connected peers need independent reachability checks. Confirm protocol defaults, session state, installed paths and advertised routes separately. |

## Vendor references

- The [Arista EOS IPv4 manual](https://www.arista.com/en/um-eos/eos-ipv4) describes the default IPv4 forwarding state and static administrative distance. Check the selected EOS release and [IPv6 forwarding commands](https://www.arista.com/en/um-eos/eos-ipv6) on the target.
- The [Cisco IPv6 command reference](https://www.cisco.com/c/en/us/td/docs/ios/ipv6/command/reference/ipv6_book/ipv6_09.html) documents the global IPv6 forwarding prerequisite.
- [Juniper routing protocol preferences](https://www.juniper.net/documentation/us/en/software/junos/routing-overview/bgp/topics/concept/routing-protocols-default-route-preference-values.html) and the [Cisco administrative distance reference](https://www.cisco.com/c/en/us/td/docs/ios/iproute_pi/command/reference/iri_book.pdf#page=24) explain why protocol competition must be checked when changing platforms.
