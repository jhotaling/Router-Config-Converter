# Public lab fixtures

These are edited excerpts from the [Batfish pybatfish project](https://github.com/batfish/pybatfish/tree/b289ed268bc6c6d82900912c50f30cb6c6e58e84/docs/networks) at revision `b289ed268bc6c6d82900912c50f30cb6c6e58e84`. The [upstream license](https://github.com/batfish/pybatfish/blob/b289ed268bc6c6d82900912c50f30cb6c6e58e84/LICENSE) is included as [LICENSE.txt](LICENSE.txt). Retain these notices with any redistributed copies.

| Local input | Original at the pinned revision | Changes for this test pack |
|---|---|---|
| [L01](L01-ios-static.cfg) | [BR1 show running-config](https://github.com/batfish/pybatfish/blob/b289ed268bc6c6d82900912c50f30cb6c6e58e84/docs/networks/ios_basic_vrrp/configs/BR1/show_running-config.txt) | Kept the IOS version, hostname, one interface and its address, and one static route. Removed VRRP, physical settings and unrelated blocks. |
| [L02](L02-ios-border.cfg) | [forwarding-change-validation border1](https://github.com/batfish/pybatfish/blob/b289ed268bc6c6d82900912c50f30cb6c6e58e84/docs/networks/forwarding-change-validation/base/configs/border1.cfg) | Kept the IOS version, hostname, interfaces, OSPF, BGP and both attached named ACLs. Removed device services, unrelated policy objects and management sections. |
| [L03](L03-veos-spine.cfg) | [hybrid-cloud Spine1](https://github.com/batfish/pybatfish/blob/b289ed268bc6c6d82900912c50f30cb6c6e58e84/docs/networks/hybrid-cloud/configs/Spine1.cfg) | Kept the vEOS device comment, hostname, addressed data interfaces, loopbacks, IP routing and BGP. Removed management, accounts, platform settings and unused ports. |

Each excerpt has a new provenance comment. Separators and whitespace have been normalized. These files describe public lab scenarios. They do not verify an ASR 920, a physical 7020SR, or any conversion. Some addresses come from public IP space. Use isolated offline fixtures with no external connectivity. For full topology tests, obtain the corresponding upstream peers from the same revision, review and sanitize them separately, and report every change.
