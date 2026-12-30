# FRRouting on Linux

The FRR adapter uses integrated configuration syntax when migrating to or from IOS, IOS XE, EOS, NX-OS, Junos or FRR. Use a fresh isolated Linux lab profile. Separate daemon files, host network-manager settings, firewall policies and dataplane details are outside this parser. Profile templates cover 8.x through 10.x. The design references FRR 10.2. No FRR image or vendor appliance was available for native execution in this environment.

## Host checklist

1. Confirm physical link names, loopback and dummy-device inventory, VRF devices, Linux routing table assignments and interface membership. Confirm MTU, carrier, speed and administrative state on the host.
2. Confirm Linux IPv4 and IPv6 forwarding, reverse-path filtering, packet firewall policy, each gateway and return path. FRR can learn externally configured state which is absent from its saved configuration. Import relevant host intent separately before relying on the result.
3. Verify integrated FRR service configuration and enable the daemons needed in the isolated lab. The report lists zebra and applicable staticd, bgpd and ospfd requirements. The candidate contains only FRR commands.
4. Compare interface and route state for each family and VRF, then BGP advertisements, received prefixes, community types and withdrawal behavior. Recreate the source's protocol timers if needed. Test drops alongside intended forwarding.

## Conversion boundaries

- The parser accepts Linux routed links and loopbacks, dual-stack addressing, static routes, limited OSPFv2 and IPv4 unicast BGP. Peer-group inheritance resolves onto individual peers. IPv4 and IPv6 prefix lists retain their address families. Route-map terms may match one IPv4 prefix list and set numeric local preference or metric.
- Static paths retain VRF, IP next hop, administrative distance, optional outgoing link and numeric tag where both platforms support them. IPv4 accepts CIDR or dotted masks. The adapter emits each ECMP member and each floating backup separately. Verify installed next hops, Linux path selection and failover in the lab. Route names have no equivalent FRR metadata field. The report warns when one is omitted. FRR’s `label` option is for MPLS forwarding.
- The `Null0` and `blackhole` actions both drop traffic silently. A `reject` action produces an ICMP response and blocks conversion. Cross-VRF next hops, source-specific routing, BFD-tracked routes and explicit routing table numbers also block export.
- Traditional FRR defaults require eBGP filters. The translator generates explicit deny terms for each unfiltered direction where this requirement is active. A missing reference still blocks export. A same-platform conversion retains an explicit datacenter profile. When peers have no attached policy in one or both directions, the FRR candidate may include an explicit global policy requirement override. Review that setting before expanding the lab. The adapter carries BGP distance tuples across differing EOS, NX-OS and FRR defaults. Unsupported combinations of community propagation require review.
- Validate target release and defaults. Unrecognized commands, incomplete address families, nonnumeric external peer AS definitions, unresolved references, unsupported community combinations, packet ACLs, switch ports, Linux link-specific tuning and VPN policy do not produce clean candidates. Linux forwarding conditions require independent verification in both directions.
- For OSPF, source selectors, passive defaults and exceptions resolve to the imported interfaces. FRR generation uses interface areas because FRR disallows mixed network and interface commands. Review membership and passive state whenever a link is added later.

## Reproduction

From the project root use `node --test src/vendors/frr/frr.test.ts`. The integration tests use the shared engine and synthetic examples. A two-way matrix checks 880 IPv4 and IPv6 paths across the default table and a separate VRF, including equal-cost next hops and floating backups on all six OS families. A second test checks source links for 1,000 BGP origins. The suite checks modeled settings, native text and deliberate refusals. Live forwarding requires an independent lab.

The developer smoke check also used the published [FRR bgp_bmp R2 topology](https://github.com/FRRouting/frr/blob/9ce142a780f87281ab5076beb39ec44125f76194/tests/topotests/bgp_bmp/r2/frr.conf). This is separate from independent tester holdouts. The full source was correctly blocked for unsupported VPN and address-family settings. For a focused positive check the selected lines were 1–9, 11–15, 19–21 and 24, one-based, LF terminated. These preserve two dual-stack links and one active IPv4 peer. They deliberately exclude timers, redistribution, other address families and VPN settings. This reduced input is a scope test only. The source names r2-eth0 and r2-eth1 were mapped to Ethernet1 and Ethernet2. Confirmed conversion from frr to eos produced both IPv4 and IPv6 host addresses on each intended port, local AS 65502, router ID 192.168.0.2 and remote AS 65501 on neighbor 192.168.0.1.

| Developer check | SHA-256 |
|---|---|
| Original lab input | `1f33dcac45b4ded61c7f8f27959e2e1363e1b44fce99cf93baf3889335e7ac5c` |
| Reduced input | `71392d93aa32dc72da87c7c9ec30b500804064ddea40fb50773e23aabf71b0a1` |
| Reduced EOS output at developer test time | `0a8926c594f20f64556edd19bb70785c49baf11f305200f69da83573b8e3a3c9` |

## Implementation references

- [FRR profile defaults](https://docs.frrouting.org/en/stable-10.2/basic.html) and [BGP policy, community and address-family behavior](https://docs.frrouting.org/en/stable-10.2/bgp.html)
- [Zebra and operating-system state](https://docs.frrouting.org/en/stable-10.2/zebra.html), [static route syntax](https://docs.frrouting.org/en/stable-10.2/static.html) and [OSPF interface membership](https://docs.frrouting.org/en/stable-10.2/ospfd.html)
- [FRR 10.2 static command grammar](https://github.com/FRRouting/frr/blob/frr-10.2/staticd/static_vty.c) covers the dotted IPv4 mask, egress and tag forms.
- [FRR route maps](https://docs.frrouting.org/en/stable-10.2/routemap.html) and [prefix lists](https://docs.frrouting.org/en/stable-10.2/filter.html)
