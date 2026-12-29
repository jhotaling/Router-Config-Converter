# Cisco IOS and IOS XE adapter

The classic IOS 15.x profile is a source for EOS. IOS XE router profiles support input and output. The initial ASR-920-24SZ-IM and ISR 4331 templates cover a subset of the 16.x and 17.x CLI. They do not certify an installed image, license, module, optic, feature or throughput. Use a clean, isolated lab target and verify inventory first.

## Supported interpretation

| Input or output | Behavior | Checks |
|---|---|---|
| Routed interfaces and loopbacks | IPv4 address and mask, secondary addresses, IPv6 prefixes, descriptions, administrative state and MTU. The parser accepts common abbreviated interface names. It models an omitted shutdown in a running configuration as enabled. The renderer makes state explicit. | S01, L01, S02 |
| Static routes | Global or named VRF, directly connected next hop, optional administrative distance and IPv4 or IPv6 destination. VRF forwarding precedes addresses. | L01, S02, dual-stack VRF unit test |
| IPv4 named extended ACL | Keep sequence, source, destination, single destination port, implicit deny and interface direction. Require contiguous wildcards. No substitution for an unrecognized rule. | C01, L02 |
| OSPFv2 | Single default-table process, router ID, area selectors, passive defaults and exceptions, connected subnet redistribution. Ambiguous overlaps require review. | L02, OSPF passive unit test |
| IPv4 unicast BGP | Local and peer AS, router ID, one level of peer-group inheritance, activated peers, originating networks with masks, update interfaces, send-community mode, simple prefix and route-map policy. A missing explicit address-family close blocks conversion. | C01, L02, L03, T11-01 |
| Carrier Ethernet | Parse service ID, one or two tags, ingress pop count, symmetry, bridge and BDI independently. Service validation blocks unverified translations. | C02, N01 |

Routing-enabled IOS routers are the assumed IPv4 baseline. An explicit disable remains significant. Include the IPv6 unicast routing setting when translating IPv6 forwarding. RouteShift accepts only IPv4 unicast for BGP. The destination explicitly activates each modeled neighbor. The eBGP path count is a requested limit. AS-path eligibility and installed path counts must be tested independently. Check return traffic, failed links, advertisements, route withdrawal and denied flows in the target lab.

Advanced features including additional paths, aggregation suppression, dampening, BFD, VPN import/export, unresolved switch features and platform-specific policies require review. Physical settings such as fixed duplex cannot be inferred from the target port name. The L02 excerpt intentionally exercises unsupported settings. Do not delete them to force an export.

Run `node --test src/vendors/cisco-ios/cisco.test.ts` from the project directory. These tests exercise parsing, rendering, comparison and safe failures. Independent network tests and device observations have separate evidence requirements.

## Command references

- [ASR 920 BGP guide](https://www.cisco.com/c/en/us/td/docs/routers/asr920/configuration/guide/iproute/17-1-1/b-irg-xe-17-1-asr920.pdf) covers prefix controls and peer configuration. The [ASR 920 BFD examples](https://www.cisco.com/c/en/us/td/docs/routers/asr920/configuration/guide/iproute/17-1-1/b-irb-xe-17-1-asr920.pdf#page=31) show legacy BGP settings and a separate liveness dependency.
- [ASR 920 Ethernet virtual connections](https://www.cisco.com/c/en/us/td/docs/routers/asr920/configuration/guide/ce/17-1-1/b-ce-xe-17-1-asr920/b-ce-xe-17-1-asr920_chapter_010.html) describes service instances, tag rewrite and bridge domain routing.
- [IOS XE passive interfaces](https://www.cisco.com/c/en/us/td/docs/routers/ios/config/17-x/ip-routing/b-ip-routing/m_iri-default-passive-interface.html) and [VRF-aware routing](https://www.cisco.com/c/en/us/td/docs/routers/ios/config/17-x/ip-routing/b-ip-routing/m_ir-vrf-tunnels.html) inform the area and VRF tests.
- [IOS XE 17.x routing guide](https://www.cisco.com/c/en/us/td/docs/routers/ios/config/17-x/ip-routing/b-ip-routing.pdf) describes explicit peer activation and BGP path selection. Confirm feature availability on the actual target release.
