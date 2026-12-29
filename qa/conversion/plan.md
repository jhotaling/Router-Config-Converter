# Frozen checks for independent configuration testing

This plan predates inspection of generated candidates. Expectations are based on the original inputs, the [acceptance brief](../../test-pack/CASES.md) and the selected [holdouts](holdouts/SOURCES.md). All checks here are offline. A result concerns only the statements examined by this suite. Independent target checks read the emitted text, without importing the converter's parser or semantic model. A syntax pattern is weaker evidence than a device validation.

## Fixed directional matrix

Test IOS XE → EOS, EOS → IOS XE, IOS → EOS, Junos ↔ EOS, IOS XE ↔ Junos, NX-OS ↔ EOS and FRR ↔ EOS. For each direction run the following three independently constructed inputs.

1. A simple routed link in 192.0.2.0/30 plus one static route via .2. Require the chosen mapped physical link, host address .1/30, destination 198.51.100.0/24, correct next hop, no newly created default and native target form.
2. A complex edge with two physical links, IPv4 and IPv6 on a transit port, matching static routes via different families, a loopback and a shut spare. Require the mapped transit and disabled spare on distinct ports, correct addresses and masks, exact next hops, loopback preservation, and descriptions. No implicit widening or loss of state.
3. A conflict in which both physical ports are assigned the same target port. Require a blocker and no candidate export.

## External and pack checks

- Run all eight starter inputs, including both S02 targets, against the supplied acceptance criteria. C02 and N01 require safe refusal without a verified carrier Ethernet profile. L02 and L03 require explanations of unsupported semantics or full feature preservation. Neither refusal counts as complex success.
- Use six separate holdouts. Classic IOS BR2 static route via 10.1.12.2, Junos r1 loopback with /31 peer and route via 10.1.0.1, NX-OS r1 routed transit and loopback, vEOS spine2 underlay with two originating networks and five peers, FRR active BGP neighbor 10.1.1.5 AS 5 and the ASR 920 Router A two-port BGP subset in AS 40000 with peer 172.16.10.2 in AS 45000. Require the exact modeled facts retained for each excerpt. Reserve a BFD variant for a safe refusal. A vendor example cannot satisfy a physical capture requirement.
- Test dangling routing-policy references, malformed masks, unsupported commands, unknown directives containing fake markers, credential handling, stale exports, missing mappings, over-limit input and CRLF/BOM. Demand a blocked export for unresolved critical intent. Never include a marker in diagnostics, previews, mappings or reports. Repeating a conversion with identical settings must reproduce identical bytes.
- Compare UI to CLI output on simple and complex cases using the same explicit map. Check invalidation after editing, cancellation where available and no outbound requests. Log runtime, source and build digests, commands, notices, and blocked checks honestly. Keep the earliest failure visible after a fix.
