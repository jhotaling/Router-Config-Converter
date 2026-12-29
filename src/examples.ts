// Generated from the synthetic examples by build.mjs
import type { OS } from './types.ts'
export const examples:{id:string;name:string;source:OS;target:OS;text:string}[] = [
  {
    "id": "S01",
    "name": "Routed edge",
    "source": "iosxe",
    "target": "eos",
    "text": "hostname EDGE-SIMPLE\n!\ninterface Loopback0\n ip address 203.0.113.9 255.255.255.255\n!\ninterface GigabitEthernet0/0/1\n description WAN handoff\n ip address 192.0.2.1 255.255.255.252\n no shutdown\n!\ninterface GigabitEthernet0/0/2\n description Spare\n no ip address\n shutdown\n!\nip route 0.0.0.0 0.0.0.0 192.0.2.2\nend\n"
  },
  {
    "id": "C01",
    "name": "BGP and client ACL",
    "source": "iosxe",
    "target": "eos",
    "text": "hostname EDGE-POLICY\n!\ninterface Loopback0\n ip address 10.20.0.1 255.255.255.255\n!\ninterface GigabitEthernet0/0/1\n description Transit to AS65020\n ip address 192.0.2.1 255.255.255.252\n no shutdown\n!\ninterface GigabitEthernet0/0/2\n description Client LAN\n ip address 198.51.100.1 255.255.255.0\n ip access-group CLIENT-IN in\n no shutdown\n!\nip access-list extended CLIENT-IN\n 10 permit tcp 198.51.100.0 0.0.0.255 host 203.0.113.10 eq 443\n 20 deny ip 198.51.100.0 0.0.0.255 203.0.113.0 0.0.0.255\n 30 permit ip any any\n!\nip prefix-list FROM-TRANSIT seq 10 permit 203.0.113.0/24\nip prefix-list TO-TRANSIT seq 10 permit 198.51.100.0/24\n!\nroute-map TRANSIT-IN permit 10\n match ip address prefix-list FROM-TRANSIT\n!\nroute-map TRANSIT-OUT permit 10\n match ip address prefix-list TO-TRANSIT\n!\nrouter bgp 65010\n bgp router-id 10.20.0.1\n neighbor 192.0.2.2 remote-as 65020\n address-family ipv4\n  network 198.51.100.0 mask 255.255.255.0\n  network 10.20.0.1 mask 255.255.255.255\n  neighbor 192.0.2.2 activate\n  neighbor 192.0.2.2 route-map TRANSIT-IN in\n  neighbor 192.0.2.2 route-map TRANSIT-OUT out\n exit-address-family\nend\n"
  },
  {
    "id": "S02",
    "name": "Dual-stack transit",
    "source": "junos",
    "target": "eos",
    "text": "set system host-name mx-branch\nset interfaces ge-0/0/0 description \"Transit to lab\"\nset interfaces ge-0/0/0 unit 0 family inet address 192.0.2.5/30\nset interfaces ge-0/0/0 unit 0 family inet6 address 2001:db8:10::1/64\nset routing-options static route 198.51.100.0/24 next-hop 192.0.2.6\nset routing-options rib inet6.0 static route 2001:db8:20::/64 next-hop 2001:db8:10::2\n"
  },
  {
    "id": "C02",
    "name": "Tagged handoff",
    "source": "iosxe",
    "target": "eos",
    "text": "hostname EDGE-EVC\n!\ninterface GigabitEthernet0/0/3\n description Tagged handoff\n no ip address\n no shutdown\n service instance 17 ethernet\n  encapsulation dot1q 310\n  rewrite ingress tag pop 1 symmetric\n  bridge-domain 77\n !\n!\ninterface BDI77\n ip address 198.51.100.1 255.255.255.0\n no shutdown\nend\n"
  },
  {
    "id": "N01",
    "name": "Double-tag isolation",
    "source": "iosxe",
    "target": "eos",
    "text": "hostname EDGE-TWO-SERVICES\n!\ninterface GigabitEthernet0/0/3\n description Two services on one handoff\n no ip address\n no shutdown\n service instance 17 ethernet\n  encapsulation dot1q 310 second-dot1q 41\n  rewrite ingress tag pop 2 symmetric\n  bridge-domain 77\n !\n service instance 18 ethernet\n  encapsulation dot1q 310 second-dot1q 42\n  rewrite ingress tag pop 2 symmetric\n  bridge-domain 78\n !\n!\ninterface BDI77\n ip address 198.51.100.1 255.255.255.0\n no shutdown\n!\ninterface BDI78\n ip address 203.0.113.1 255.255.255.0\n no shutdown\nend\n"
  }
]
