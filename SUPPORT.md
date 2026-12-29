# Conversion coverage and limits

All directions are **experimental**. An offline candidate is an engineering draft. No physical ASR 920, 7020SR or other switch or router image is bundled or certified. A release family is a lab assumption. Check the exact command reference and run a vendor-native validation on the intended version.

The common scope is a hostname, mapped routed interfaces, descriptions, shutdown state, loopbacks, IPv4 and IPv6 prefixes, and static routes with explicit IP next hops. The table identifies additional features to test. Each direction has its own tests. Supported common cases can still block on a specific command, attachment or dependency.

| Input | Output | Additional scope and boundaries |
|---|---|---|
| ASR 920 IOS XE | 7020SR EOS | Ordered extended IPv4 ACLs, eBGP neighbors, prefix lists, route maps. Service instances and BDIs are analyzed. Unverified EVC and QinQ transformations are blocked. |
| EOS | IOS XE | Routed interfaces, selected OSPF and BGP settings, community propagation. Recheck ECMP eligibility. Switched ports require a separate design. |
| Classic IOS | EOS | Dotted masks, static routes, named ACLs and OSPF. Advanced BGP and physical settings may block a complete device export. |
| Junos | EOS | Hierarchical and set input, unit zero, dual stack, virtual routers and limited explicit policy terms. |
| EOS | Junos | Native set commands, routed links, supported VRFs and explicit policies. Platform-specific switching is outside scope. |
| IOS XE | Junos | Mapped links, virtual routers, selected OSPF areas and passive interfaces, constrained policy forms. |
| Junos | IOS XE | Dual stack, VRF-aware routes, supported OSPF and policy forms. Verify ISR 4331 port capacity. |
| Nexus NX-OS | EOS | Named VLANs, explicit bounded trunks, LACP, SVIs and VRF routes. No vPC translation. |
| EOS | Nexus NX-OS | VLAN and LACP prerequisites, member port consistency, SVIs and scoped routes. Dynamic routing and interface ACLs are outside the Nexus profile. |
| FRRouting | EOS | Routed links, IPv4 BGP and supported policy forms. Confirm the FRR defaults and Linux host context. |
| EOS | FRRouting | Native FRR directives and selected BGP policies. Provision host links, VRFs, forwarding, firewall and routing daemons separately. |

### What the checks cover

- Source lines are accounted for as preserved, transformed, needing input, unsupported, omitted or unparsed. Port and policy relationships can be many-to-many. Generated prerequisites and target defaults may have no direct counterpart.
- A target parser reads the rendered configuration and compares modeled facts. The checks do not simulate an ASIC, measure convergence or prove that any OS accepts every line. The independent developer QA suite models selected packet and route outcomes separately.
- Unknown settings, scoped services with no equivalent, policy ambiguity, missing references, incompatible mappings and secrets can prevent export. Review each omission even if a candidate exists. Rebuild AAA, security, logging and management settings with a qualified engineer.
- Use a clean target. The converter does not calculate a safe merge, validate license entitlement, diagnose a live port, reserve an address or build rollback commands.

### Documentation for review

Consult [Cisco ASR 920 Ethernet services](https://www.cisco.com/c/en/us/td/docs/routers/asr920/configuration/guide/ce/17-1-1/b-ce-xe-17-1-asr920/b-ce-xe-17-1-asr920_chapter_010.html), [Arista 7020R hardware](https://www.arista.com/assets/data/pdf/Datasheets/7020R-48_Datasheet.pdf), [EOS ACLs and route maps](https://www.arista.com/en/um-eos/eos-acls-and-route-maps), [Junos static routing](https://www.juniper.net/documentation/us/en/software/junos/static-routing/topics/topic-map/config_static-routes.html), [Nexus 93180YC-EX hardware](https://www.cisco.com/c/en/us/td/docs/switches/datacenter/nexus9000/hw/n93180ycex_hig/guide/b_n93180ycex_nxos_mode_hardware_install_guide/b_n93180ycex_nxos_mode_hardware_install_guide_chapter_01.html) and [FRR route maps](https://docs.frrouting.org/en/stable-10.0/routemap.html). These external links are optional reading. The app performs no lookups.
