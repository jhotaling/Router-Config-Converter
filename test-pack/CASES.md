# RouteShift acceptance cases

**Status — test inputs and expected observations only.** No conversion or device test has been run. Testers must independently establish a source baseline, then compare it with the generated target. Record any disagreement with these expectations before judging the build.

The [three public lab excerpts](public-lab/SOURCES.md) come from existing network examples. The five files under `examples/` are original, synthetic scenarios for this project. None is a customer export or a verified physical-device capture. The pack contains deliberately incomplete lab configurations. Use an isolated topology with known defaults and preconfigured peers. Keep all traffic inside the lab.

## How to run each case

1. Record the source file hash, provenance, platform and OS, target inventory and release, isolated topology, assumed defaults, mapping and expected outcomes. Define each expected flow by ingress, VRF, addresses, protocol, port or tags, and disposition. Verify the original produces those outcomes.
2. Use the packaged UI and CLI on the same input and mapping. Save the **unmodified** output and diagnostics. If a target requires a base configuration, freeze it before conversion and document it. Never patch an emitted line to make a check pass.
3. Check syntax and behavior independently. Keep source and target runtime observations, including denied traffic, in separate evidence files. Consider a dropped packet proven only with a functioning positive control, a capture, counter or equivalent evidence of the intended cause.
4. Report a failed source baseline, unsupported analyzer feature, unavailable device or missing observation as blocked or inconclusive. A hand-reviewed snippet, the converter's own parser and a round trip through the same code cannot prove forwarding equivalence.

For the ASR 920 examples, request a specific source model with the listed ports. Map GigabitEthernet0/0/1, /2 and /3 to Ethernet1, Ethernet2 and Ethernet3 respectively where present. Verify target optics, supported speeds, routed or switched mode, and release support. These are explicit lab choices. Keep Loopback0 as Loopback0. Use a clean 7020SR-24C2 lab profile and record any alternate platform separately.

## S01 · Simple routed edge

[IOS XE input](examples/S01-asr920-static.cfg) → Arista EOS. **Expected success** with a verified inventory.

- Preserve hostname, both descriptions, Loopback0 at `203.0.113.9/32`, and the enabled WAN at `192.0.2.1/30`. Ethernet2 must remain administratively down and unnumbered. Check IPv4 forwarding and routed mode.
- With an isolated peer at `192.0.2.2`, the default route must use that next hop on Ethernet1. Send a packet to a lab destination behind the peer and verify delivery with a return path. Disable the WAN and confirm no fallback via the spare port.
- Repeat with both physical ports mapped to Ethernet1. Require a conflict naming both source ports and no clean export. Restore the mapping and convert again.

An illustrative EOS candidate for the main settings follows. Test against the selected EOS version. Accept equivalent native syntax. Do not use this text as a substitute for testing.

```text
hostname EDGE-SIMPLE
ip routing
!
interface Loopback0
   ip address 203.0.113.9/32
!
interface Ethernet1
   description WAN handoff
   no switchport
   ip address 192.0.2.1/30
   no shutdown
!
interface Ethernet2
   description Spare
   no switchport
   shutdown
!
ip route 0.0.0.0/0 192.0.2.2
```

## S02 · Simple dual-stack transit

[Junos set input](examples/S02-junos-dual-stack.set) → Arista EOS and separately → Cisco ISR 4000 IOS XE. **Expected success** on compatible profiles.

Map `ge-0/0/0.0` to one explicitly selected routed port. Preserve the quoted description, `192.0.2.5/30` and `2001:db8:10::1/64`. Check that `198.51.100.0/24` resolves through `192.0.2.6` and `2001:db8:20::/64` through `2001:db8:10::2`. Test both families with return traffic. Neither table should gain a default route. Repeat with a hierarchical Junos representation. Compare effective settings and ensure no extra VLAN is created from unit 0.

## C01 · Complex eBGP with an ingress filter

[IOS XE input](examples/C01-asr920-bgp-acl.cfg) → Arista EOS. **Expected success.** A warning-only result does not satisfy this case.

Use a transit peer in AS 65020 at `192.0.2.2`, an edge in AS 65010, a LAN client at `198.51.100.20` and a test server behind the transit peer. The peer must offer the exact test prefixes below and route replies back to the LAN. Confirm each offer in the peer's advertised routes before checking the edge.

| Probe | Expected observation on both systems |
|---|---|
| Transit session | Established with the correct local and remote ASNs and router ID `10.20.0.1` |
| Peer offers `203.0.113.0/24`, `203.0.113.0/25` and `0.0.0.0/0` | Only the exact /24 is accepted. Check prefix lengths in the routing table. A ping to the /25 could still use the /24. |
| Edge advertises routes | Peer receives `198.51.100.0/24`. The locally originated `10.20.0.1/32` stays private. Verify that the /32 exists locally. |
| Client → 203.0.113.10 TCP 443 | Permit and verify return traffic |
| Client → 203.0.113.10 TCP 80 | Deny on the LAN ingress filter |
| Client → 203.0.113.11 TCP 443 | Deny despite the matching port |
| Client → 203.0.113.10 UDP 443 | Deny despite the matching address and port |
| Client → 192.0.2.2 ICMP | Permit via the final rule, with an echo responder and verified reply route |
| Peer withdraws the /24 | Route disappears after convergence. No default route or leaked more-specific route keeps the destination reachable. |

Test the overlapping permit and deny in their original order. On a disposable copy of the output, reverse them and prove the suite catches the changed TCP 443 result. In a separate source copy remove the definition of TO-TRANSIT but retain its reference. Require a blocker with the policy and neighbor named.

## C02 · Complex tagged handoff

[IOS XE input](examples/C02-asr920-evc.cfg) → Arista 7020SR EOS. **Conditional conversion.**

Service 17 matches wire VLAN 310, removes one tag on ingress, restores it on egress and reaches bridge domain 77 with gateway `198.51.100.1/24` on BDI77. These identifiers serve different purposes.

- With a client at `198.51.100.20/24`, verify tagged ARP and gateway reachability. Capture both directions at the handoff. The returning frame must carry exactly one VLAN 310 tag.
- Repeat with untagged traffic, VLAN 17, VLAN 77 and VLAN 311. None should reach this gateway. Verify no unintended forwarding through a native VLAN. Check interface state when the handoff goes down.
- Require a documented treatment of tagging, L2 membership, MTU and gateway state. If evidence is insufficient, require a blocked review report. Count that as safe handling only. It earns no successful EVC conversion claim.

## N01 · Double tags with a shared outer VLAN

[IOS XE input](examples/N01-asr920-qinq.cfg) → an EOS test profile with double-tag classification and rewrite explicitly **unverified**. **Expected refusal.** This deliberate test constraint makes no claim about actual platform capabilities.

Require two distinct services, `310/41 → BD77` and `310/42 → BD78`, with their respective BDIs and symmetric two-tag rewrites identified. The diagnostic must explain which target behavior is missing, identify both services and block export. Never flatten both to VLAN 310. With a separately validated profile, test the two gateway ARP domains, reverse tag stacks, a missing inner tag and an unknown inner tag. Distinguish L2 isolation from any intended L3 routing between the subnets.

## L01 · Existing Cisco lab, static route

[BR1 excerpt](public-lab/L01-ios-static.cfg) → EOS. **Expected success.** Map GigabitEthernet0/1 to Ethernet1. Confirm `10.1.11.1/30` and `192.168.2.0/24` via `10.1.11.2`. Simulate a reachable host on that network and an unrelated network with no route. Confirm only the first is forwarded. The excerpt contains no VRRP configuration. Do not infer it from the original lab name.

## L02 · Existing Cisco lab, border router

[border1 excerpt](public-lab/L02-ios-border.cfg) → EOS. **Mixed coverage test.** Map GigabitEthernet0/0, 1/0, 2/0 and Ethernet0/0 to Ethernet1 through Ethernet4 respectively. Preserve the shutdown port. Use isolated packet modeling for these existing lab addresses.

- Check the inbound ACL on Ethernet1 with two flows from the same source to TCP destination port 22. A destination of `2.128.1.255` matches the permit range and `2.128.2.0` falls outside. These are filter evaluations, independent of whether a host can use a particular address. Test UDP and ICMP separately. Confirm the distinct outbound ACL remains attached in its original direction.
- Compare OSPF area 1 membership, connected redistribution, two iBGP peers with inherited AS 2, loopback update source, aggregation and suppression of more-specific advertisements. Check that the commented maximum-paths line stays inactive.
- Require a specific finding for any unresolved media, damping, additional-paths or aggregation semantics. To test the whole topology, use the [matching baseline peers](https://github.com/batfish/pybatfish/tree/b289ed268bc6c6d82900912c50f30cb6c6e58e84/docs/networks/forwarding-change-validation/base). A partial result cannot satisfy the complex success requirement.

## L03 · Existing Arista lab, reverse direction

[vEOS spine excerpt](public-lab/L03-veos-spine.cfg) → Cisco IOS XE. **Advanced reverse test.** Provide five compatible target data ports. Verify five routed links, two /32 loopbacks, local AS 65000 and five eBGP peers. The remote ASNs are 65001 twice, 65002 twice and 65100 once. Verify both originated /32s, extended community propagation and the configured four-path limit. Supply enough equal-cost paths to exercise the limit. Flag incompatible multipath behavior. Test a missing fifth port as a separate blocking case.

## Additional coverage required

Extend the starter corpus with independently chosen inputs and the full directional matrix in the build prompt. Document the source of each lab case. Include at least the following interactions.

| Scenario | Required check |
|---|---|
| Junos and IOS XE routing instances | Place identical addresses in two separate VRFs. Verify exact next hops and absence of cross-VRF routes, including during a link failure. |
| NX-OS and EOS aggregation | Two LACP members, limited trunk list, a native VLAN and two SVIs. Verify allowed and disallowed VLANs, single-member failure and loss of the whole bundle. |
| FRR and EOS routing | eBGP route map with a denied more-specific and a permitted aggregate. Compare host prerequisites, accepted routes and advertisements after withdrawal. |
| OSPF migration | Active transit, passive LAN and two areas. Match neighbors and advertised prefixes. No adjacency may form on the passive LAN. |
| Broken inputs | Truncated block, unknown nested command, dangling ACL, overlapping mapping, inactive Junos term and conflicting overrides. Verify diagnostics, exact line attribution and absence of unsafe output. |
| Privacy and usability | Use unique fake secrets in known and unknown fields. Check reports, clipboard, logs and exports. Test CRLF, UTF-8 BOM, large files, cancellation, correcting mappings and repeat export. |

### Reference material

Check the relevant version and hardware before applying any example. These references explain the cases and testing methods. They provide no certification of the generated output.

- [Cisco ASR 920 Ethernet virtual connections and bridge domain routing](https://www.cisco.com/c/en/us/td/docs/routers/asr920/configuration/guide/ce/17-1-1/b-ce-xe-17-1-asr920/b-ce-xe-17-1-asr920_chapter_010.html) covers the single-tag and two-tag cases. [Cisco ASR 920 BGP examples](https://www.cisco.com/c/en/us/td/docs/routers/asr920/configuration/guide/iproute/17-1-1/b-irg-xe-17-1-asr920/m_bgp_labeled_bgp_support.html) include a labeled-routing case for testing unsupported features.
- [Arista 7020R hardware data sheet](https://www.arista.com/assets/data/pdf/Datasheets/7020R-48_Datasheet.pdf), [EOS VLAN behavior](https://www.arista.com/en/um-eos/eos-virtual-lans-vlans) and [EOS IPv4 routing](https://www.arista.com/en/um-eos/eos-ipv4) inform the target inventory and checks.
- [Junos static routing](https://www.juniper.net/documentation/us/en/software/junos/static-routing/topics/topic-map/config_static-routes.html) provides IPv4 and IPv6 examples.
- [Batfish snapshot setup](https://batfish.readthedocs.io/en/latest/notebooks/interacting.html) and [differential questions](https://batfish.readthedocs.io/en/latest/notebooks/differentialQuestions.html) describe comparing modeled behavior. Review parse status and unsupported lines before accepting a comparison.
