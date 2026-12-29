# Cisco Nexus 9000 migration profile

The selected N9K-C93180YC-EX inventory uses a conservative configuration subset based on NX-OS 10.4 documentation. The 9.x and 10.x choices are lab templates. No physical or virtual NX-OS image was exercised during adapter development.

| Capability | Treatment | Local checks |
|---|---|---|
| Routed Ethernet and loopbacks | Preserve host prefixes, interface description, shutdown state and next-hop static routes in each family. The EX template starts in routed mode. Without explicit administrative state, inspect the reported default against the source device. | Dual-stack test and VRF test |
| VRFs | Create tables before members. Put static routes inside the appropriate VRF context. Require indented child commands in running configurations. | Scoped VRF and EOS-to-NX-OS tests |
| VLANs, SVI, access and trunk ports | Require explicit bounded allowed lists and VLAN definitions for access, native and gateway bindings. Restrict VLANs to 1–3967 with this default reserved range. Emit feature interface-vlan before SVIs. | Trunk, negative and both directional tests |
| Port channels | Declare the logical port first. Mirror the bundle's mode and VLAN limits on members before attaching them. Enable LACP before active or passive groups. Check static and dynamic mode conflicts. | Two-link LACP test and both directional tests |
| Out of scope | Block vPC and its peer dependencies, overlays, unverified VLAN allocations, management migrations, dynamic routing, ACL/policy translation, and unrecognized statements. | Negative checks |

Run `node --test src/vendors/nxos/nxos.test.ts` from the project root. These are synthetic parser, renderer and integration checks. Before approval, test on the intended releases in isolation. Verify tagged and native traffic, exclusion of other VLANs, both SVI gateways, link loss on each member, and final bundle loss. Confirm hardware speeds, transceivers, any system-wide default changes, reserved VLAN allocation and unsupported services independently.

## Command references

- [Layer 2 interfaces](https://www.cisco.com/c/en/us/td/docs/dcn/nx-os/nexus9000/104x/configuration/interfaces/cisco-nexus-9000-series-nx-os-interfaces-configuration-guide-release-104x/m_configuring_layer_2_interfaces_9x.html) describes the 9300-EX port defaults, trunks and access mode.
- [Layer 3 interfaces](https://www.cisco.com/c/en/us/td/docs/dcn/nx-os/nexus9000/104x/configuration/interfaces/cisco-nexus-9000-series-nx-os-interfaces-configuration-guide-release-104x/m_configuring_layer_3_interfaces_9x.html) describes administrative state and the SVI feature.
- [Port channels](https://www.cisco.com/c/en/us/td/docs/dcn/nx-os/nexus9000/104x/configuration/interfaces/cisco-nexus-9000-series-nx-os-interfaces-configuration-guide-release-104x/m_configuring_port_channels_93x.html) details LACP prerequisites and matching member attributes.
- [Layer 2 switching guide](https://www.cisco.com/c/en/us/td/docs/dcn/nx-os/nexus9000/104x/configuration/layer-2-switching/cisco-nexus-9000-series-nx-os-layer-2-switching-configuration-guide-104x.pdf#page=55) covers reserved VLANs.
- [Static routing](https://www.cisco.com/c/en/us/td/docs/dcn/nx-os/nexus9000/104x/unicast-routing-configuration/cisco-nexus-9000-series-nx-os-unicast-routing-configuration-guide/m_configuring_static_routing.html) explains VRF-scoped next-hop configuration.
