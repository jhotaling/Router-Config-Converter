# RouteShift issue ledger

Final retests refer to build `9579f1b1bdf5`. Earlier runs are retained separately in the working QA directories. The developer package contains the final build's evidence.

| ID | Severity and owner | Observation | Disposition |
|---|---|---|---|
| MAT-08 | Conversion coverage | The old direction list blocked 252 of 400 profile pairs on the common fixtures. | All 400 pairs now support the tested routed cases. More specialized features have [separate limits](qa/matrix/advanced.json). |
| UX-09 | Source review | An ambiguous file could replace the previous session before the user verified the source. | File import, drop and paste now require confirmation. Unsupported releases and conflicting model markers require an explicit choice. |
| QA-10 | Test interpreter | Newly generated BGP administrative distances exceeded the original reader's syntax. | The reader now checks explicit distances and route selection. Removing an override is covered by the mutation tests. |
| T11-01 | Critical · Cisco | A C01 configuration truncated before the outbound filter could yield an unfiltered candidate. | Fixed. Require an address-family terminator. The independent truncated-af case and three parser variants block export. |
| RT-02 | Critical · Routing | Source forwarding defaults could change on translation between platforms. | Fixed for modeled cases. Verify default-table routing prerequisites independently of VRF-only state. Regression tests cover both address families. |
| MAP-03 | Major · Services | A link inherited its port-channel settings on one platform and needed explicit member configuration on another. | Effective member comparison and NX-OS emission verified by LAG-EN and LAG-NE. |
| UX-04 | Major · Interface | A pending file read could replace a newer session. Narrow mapping tables needed more room. | Cancel obsolete reads on session changes, discard pasted text when dismissed and reflow mapping rows at phone widths. Layout and browser tests passed. |
| QA-05 | Test infrastructure · Configuration tester | A long Chrome session timed out on a second download for H-XE. A separate Edge launch in the sandbox failed. | Individual Chrome rerun succeeded. Isolated final Chrome cases and an authorized headless Edge run matched CLI exports. No application failure reproduced. |
| QA-06 | Test input · Network tester | Original BGP-FE included a Cisco-style forwarding command in FRR. | Original preserved as a blocked case. The explicitly separate Linux-host scenario passed the same route assertions. |
| UX-07 | Major · Diagnostics | Grouped errors linked only the first source row. Some omitted settings and rejected imports lacked visible line details. | Fixed in 0.2.0. Translation and Findings expose source links, main commands and related lines. Browser, CLI and report checks cover blocked, corrected and warning-only inputs. |
| OPEN-01 | Release blocker · Carrier Ethernet | The profile cannot establish equivalent bidirectional rewrite and isolation for C02 and N01. | Keep export blocked. Requires independent profile-specific tag and failure captures. |
| OPEN-02 | Release blocker · IOS to EOS | Full L02 needs additional-paths, aggregation, dampening and physical handoff behavior. | Keep export blocked. The narrower L02-CORE and L02-ACL passes do not resolve this issue. |
| OPEN-03 | Release blocker · Lab validation | Vendor-native syntax, topology convergence, traffic and ASIC behavior were not exercised on licensed images or equipment. | All directions remain experimental. See [remaining checks](QA.md#remaining-validation). |
