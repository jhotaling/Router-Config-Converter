# Independent acceptance of large configurations

Run `node qa/acceptance/run.mjs` in the RouteShift development folder after building. Use `ROUTESHIFT_BROWSER=msedge` to select Edge instead of Chrome. Only the contents of `dist`, the fixed source inputs and documented profile names are consumed. No RouteShift parser, mapping logic, fixture generator, or in-memory conversion model is imported.

## Criteria fixed before reading any generated output

Run each of the three distinct X01, X02 and X03 inputs against all 20 combinations of destination OS, model and release. Include same-OS migrations. Use only the original file, an explicitly requested target and confirmation of lab mappings. Keep failed attempts. For each input run an additional offline browser check against a different destination, with the same settings and the original file. Exercise X04 separately as a routing-policy stress test. Do not substitute an easier example for a failing case.

The three scored inputs must each contain at least 800 active source lines, substantial routing intent and distinct networks. Count nonempty commands only, excluding comments, empty separators, version headers and mode exits. The score is the number of criteria below met across **every** required target for that input. A score of 10 requires all ten criteria. The requirement for fewer than five errors applies to each conversion. Any missing output, silent loss, or incomplete run prevents a perfect score.

1. Original input has at least 800 active lines and substantive routing intent.
2. The CLI ran every requested target profile and produced a readable audit with fewer than five errors per conversion.
3. The CLI returned success, the export gate opened, and a nonempty candidate was written for that exact target.
4. The audit accounts for source rows in order with no withheld, unsupported, unparsed or silently skipped settings.
5. An independent reader recognizes the target form, complete hostname and routing prerequisites.
6. All interfaces resolve one-to-one through the export map, including loopback handling. Addresses, prefixes, descriptions and administrative states are preserved.
7. All VRF definitions and interface-to-VRF assignments agree with the original.
8. Every IPv4 and IPv6 static route has the correct prefix, next hop and routing table. No new route appears.
9. Other substantive statements retain their meaning and traceability. No unexplained command may pass simply because the component under test accepts it. Mutations of successful candidates must be detected.
10. Offline browser file import, port confirmation and candidate download produce the same bytes and outcomes as the corresponding CLI run.

## Added coverage

Apply the same rubric to X04, X05 and X06 with Arista 7020SR-24C2 4.x as their destination. These extra cases target policy, campus switching and dynamic routing. X01 through X03 retain the full 20-profile matrix. X01 targets EOS, X02 targets IOS XE and X03 targets Junos in the browser.

Every case runs offline in Chrome twice. Test a file import in light mode at 1440 × 960 and paste the same input in dark mode at 320 × 768. Confirm suggested values, detection evidence, editable OS, model and release, unchanged source until confirmation, interface mappings, theme switching, and byte-for-byte parity with both CLI downloads. Check additional in-memory profile samples after exporting X01. These exercise explicit ISR and vEOS identifiers, forced selection for unclear syntax, cancellation and manual overrides.

The inputs are generated lab configurations. A score measures preservation of the specific source settings covered by this independent reader. A tag such as 17.x identifies a software profile. No vendor image, live packet forwarding, device commit, capacity or failover was tested here. FRRouting depends on Linux link and forwarding state. Validate Junos ECMP installation in the lab. The full release gates are separate.

## Reading evidence

Each JSON report under evidence carries a build ID and SHA-256 digests of the package and inputs. A complete run has six results with 63 CLI profiles in total and two successful browser results per input. Missing criteria are numbered as listed above. Partial runs may select specific input IDs. CLI-only runs omit criterion 10 and can score at most 9.

Early CLI attempts are retained for traceability. The independent reader initially rejected Junos ECMP installation and EOS BGP distance commands. It now checks the static routing policy, its forwarding-table attachment, and the three BGP distances explicitly. Negative controls remove or alter successful candidate lines in memory to check that the comparisons catch loss.
