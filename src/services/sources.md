# Inventory boundaries

These templates suggest an order for assigning lab ports. Actual optics, media converters, speed, cabling, licensing, available ports and management reachability need independent confirmation. A custom inventory replaces the list of available ports. Include only ports available in the selected lab. Physical templates restrict the port set further.

| Template | Suggested data ports | Basis and limits |
|---|---|---|
| Arista 7020SR-24C2 | Ethernet1 through Ethernet24 | The [7020R data sheet](https://www.arista.com/assets/data/pdf/Datasheets/7020R-48_Datasheet.pdf) identifies 24 SFP+ ports that support 1G and 10G. Two QSFP uplinks are reserved pending verification of breakout configuration. |
| Cisco ASR-920-24SZ-IM | GigabitEthernet0/0/0 through GigabitEthernet0/0/23 | Use the fixed 1G subset from the [ASR 920 chassis guide](https://www.cisco.com/c/en/us/td/docs/routers/asr920/configuration/guide/chassis/17-1-1/b-Chassis-Guide-xe-17-1-asr920/m-overview-asr920.html). No module assumptions. |
| Cisco ISR 4331 | GigabitEthernet0/0/0 through GigabitEthernet0/0/2 | Fixed GE ports in the [ISR 4000 installation guide](https://www.cisco.com/c/en/us/td/docs/routers/access/4400/hardware/installation/guide4400-4300/C4400_isr/Overview.html). Verify the medium on the actual unit. |
| Cisco N9K-C93180YC-EX | Ethernet1/1 through Ethernet1/48 | The [Nexus 9300-EX data sheet](https://www.cisco.com/c/en/us/products/collateral/switches/nexus-9000-series-switches/datasheet-c78-742283.pdf) lists 48 data ports and six QSFP uplinks. The latter are reserved. |
| vMX, FRR on Linux, vEOS and IOSv | ge-0/0/0, eth0, Ethernet1 and GigabitEthernet0/0 respectively as starting points | Simulated port lists are editable placeholders. [Juniper vMX port naming](https://www.juniper.net/documentation/us/en/software/vmx/vmx-getting-started/topics/task/vmx-vfp-statistics-web-viewing.html) uses ge-0/0/N. Only unit zero is supported. |

For an EVC handoff, inspect the [Cisco bridge-domain routing examples](https://www.cisco.com/c/en/us/td/docs/routers/asr920/configuration/guide/ce/17-1-1/b-ce-xe-17-1-asr920/b-ce-xe-17-1-asr920_chapter_010.html). Without matching egress and ingress tag evidence and gateway state, single-tag C02 and double-tag N01 both block export. A QinQ service must remain distinct even when an adjacent service matches the same outer VLAN.
