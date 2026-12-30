# Cisco IOS and IOS XE adapter

The IOSv 15.x and IOS XE router profiles accept both input and output, including migration within an OS family. IOSv uses a routed lab inventory of GigabitEthernet0/0 through GigabitEthernet0/15. Confirm which adapters actually exist in your instance. ASR-920-24SZ-IM and ISR 4331 templates use three-part data port names and cover a subset of the 16.x and 17.x CLI. They do not certify an installed image, license, module, optic, feature or throughput. Use a clean, isolated lab target and verify inventory first.

## Supported interpretation

| Input or output | Behavior | Checks |
|---|---|---|
| Routed interfaces and loopbacks | IPv4 address and mask, secondary addresses, IPv6 prefixes, descriptions, administrative state and MTU. The parser accepts common abbreviated interface names. It models an omitted shutdown in a running configuration as enabled. The renderer makes state explicit. | S01, L01, S02 |
| Static routes | Global or named VRF, IPv4 or IPv6, directly connected next hops, explicit output port, discard routes, route name, tag and administrative distance. The remapped egress must be valid in the same VRF. VRF forwarding precedes addresses. | L01, S02, X01, X02, X03, dual-stack VRF tests |
| Standard and extended IPv4 ACLs | Keep sequence, source, destination, single destination port, implicit deny and interface direction. Expand standard filters to equivalent source-only rules. Require contiguous wildcards. No substitution for an unrecognized rule. | C01, L02, X04 |
| OSPFv2 | Single default-table process, router ID, area selectors, passive defaults and exceptions, connected subnet redistribution. Ambiguous overlaps require review. | L02, OSPF passive unit test |
| IPv4 unicast BGP | Local and peer AS, router ID, one level of peer-group inheritance, activated peers, originating networks with masks, update interfaces, send-community mode and explicit administrative distances. A direct neighbor prefix list becomes a single route-map term with implicit deny. A missing explicit address-family close blocks conversion. | C01, L02, L03, X04, T11-01 |
| Carrier Ethernet | Parse service ID, one or two tags, ingress pop count, symmetry, bridge and BDI independently. Service validation blocks unverified translations. | C02, N01 |

Routing-enabled IOS routers are the assumed IPv4 baseline. An explicit disable remains significant. Include the IPv6 unicast routing setting when translating IPv6 forwarding. RouteShift accepts only IPv4 unicast for BGP. The destination explicitly activates each modeled neighbor. The eBGP path count is a requested limit. AS-path eligibility and installed path counts must be tested independently. Check return traffic, failed links, advertisements, route withdrawal and denied flows in the target lab.

Advanced features including additional paths, aggregation suppression, dampening, BFD, VPN import/export, unresolved switch features and platform-specific policies require review. Physical settings such as fixed duplex cannot be inferred from the target port name. The L02 excerpt intentionally exercises unsupported settings. Do not delete them to force an export.

The Cisco target needs global forwarding for traffic in a VRF. If EOS only enabled forwarding inside named VRFs, check the isolation warning and keep the default table empty. RouteShift blocks the conversion when an addressed default table would be enabled against the original intent.

The source UDI and boot image are omitted from candidates and reviews. Check the target license and image independently. BGP large-community propagation requires a confirmed image. IOS XE introduced it in 17.4.1a and the general 17.x template cannot guarantee support. The converter blocks a request to send every community family when it cannot establish equivalent behavior.

Run `node --test src/vendors/cisco-ios/*.test.ts` from the project directory. These tests exercise parsing, rendering, comparison and safe failures, including X01 through X04 on both targets. Independent network tests and device observations have separate evidence requirements.

## Command references

- [Cisco Modeling Labs IOSv](https://developer.cisco.com/docs/modeling-labs/iosv/) describes the virtual router, its adapter limit and its supported feature set. [Cisco IOS routing commands](https://www.cisco.com/c/en/us/td/docs/ios/iproute_pi/command/reference/iri_book.pdf#page=41) and the [IPv6 command reference](https://www.cisco.com/c/en/us/td/docs/ios/ipv6/command/reference/ipv6_book/ipv6_08.pdf#page=66) cover route options and next-hop scope.
- [Cisco BGP distances](https://www.cisco.com/c/en/us/td/docs/ios-xml/ios/iproute_bgp/command/irg-cr-book/bgp-c1.html) and [large communities](https://www.cisco.com/c/en/us/td/docs/routers/ios/config/17-x/ip-routing/b-ip-routing/m_irg-large-comm.html) inform the route preference and compatibility checks.

- [ASR 920 BGP guide](https://www.cisco.com/c/en/us/td/docs/routers/asr920/configuration/guide/iproute/17-1-1/b-irg-xe-17-1-asr920.pdf) covers prefix controls and peer configuration. The [ASR 920 BFD examples](https://www.cisco.com/c/en/us/td/docs/routers/asr920/configuration/guide/iproute/17-1-1/b-irb-xe-17-1-asr920.pdf#page=31) show legacy BGP settings and a separate liveness dependency.
- [ASR 920 Ethernet virtual connections](https://www.cisco.com/c/en/us/td/docs/routers/asr920/configuration/guide/ce/17-1-1/b-ce-xe-17-1-asr920/b-ce-xe-17-1-asr920_chapter_010.html) describes service instances, tag rewrite and bridge domain routing.
- [IOS XE passive interfaces](https://www.cisco.com/c/en/us/td/docs/routers/ios/config/17-x/ip-routing/b-ip-routing/m_iri-default-passive-interface.html) and [VRF-aware routing](https://www.cisco.com/c/en/us/td/docs/routers/ios/config/17-x/ip-routing/b-ip-routing/m_ir-vrf-tunnels.html) inform the area and VRF tests.
- [IOS XE 17.x routing guide](https://www.cisco.com/c/en/us/td/docs/routers/ios/config/17-x/ip-routing/b-ip-routing.pdf) describes explicit peer activation and BGP path selection. Confirm feature availability on the actual target release.
