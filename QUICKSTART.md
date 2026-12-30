# RouteShift 0.2.0 • Offline lab preview

Open **RouteShift.html** from the extracted app folder in Edge or Chrome. The source project puts this file in `dist`. There is no web server, sign-in or network connection to configure.

The Carbon theme follows your system appearance. Choose **Light** or **Dark** in the header to override it. RouteShift saves only the theme when browser storage is available. On small screens, switch between **Source** and **Target** to follow a selected line. Blocked translations show findings alongside the source.

## Try a migration

1. Start with the preloaded S01 Cisco ASR 920 example. Select an IP address in the left pane to see its EOS counterpart. Check that the spare port stays shut and the default route points to 192.0.2.2.
2. Open **Examples** and choose **C01**. Find CLIENT-IN on the LAN port, then inspect the order of the ACL rules. Check that each BGP policy is attached in the correct direction.
3. Choose **N01**. In **Translation**, select **Line 8** and **Line 13** to inspect the two services that use VLAN 310. Export the report. Candidate download is disabled because the selected template cannot verify double-tag handling.

4. Under **Examples → Large configurations**, try **X02** to see two separate routing tables with overlapping prefixes. **X03** shows equal-cost paths and floating backups. **X04** tests BGP and ordered access lists. **X05** includes LACP trunks and 96 dual-stack VLAN interfaces. **X06** combines BGP policies, OSPF and static routes.

Built-in examples use predefined lab assumptions. Importing a file starts a separate review.

## Read the diagnostics

- **Error** blocks the candidate. Start with the highlighted command. Select **Related** numbers to inspect dependencies. A line marked **withheld** was recognized but a different issue blocked export.
- **Warning** identifies settings that need review, including commands you must recreate separately. A candidate can still be available. **Information** can explain an indirect translation or a platform default.
- Source numbering starts at 1 and includes comments and blank lines. Search **Findings** for a number such as `line 38`. If a line is hidden, inspect the same number in your private source file. **Generated lines** refer to attempted target syntax. **File or settings** identifies a problem without a specific source line.
- A failed import leaves the previous configuration open. Check the error message before continuing. Correct the sanitized source in your editor and import it again to refresh all line numbers.

## Use your own file

- Work on a sanitized copy of a plain-text configuration. Use UTF-8, at most 4 MiB, 30,000 lines and 8,192 characters per line. Disable terminal pagination. Use **Import config**, drag a file onto the app, or choose **Paste**. Text is visible in the paste dialog.
- In **Confirm source profile**, check the OS, model and release. A line number tells you where a device or release marker appeared. A suggested template needs verification against your equipment. If markers conflict or the OS is unclear, choose the correct template. **Cancel** keeps the current configuration open. **Edit text** returns to the paste editor. You can also press **Ctrl+V** directly in the workspace.
- Select **Confirm source** to start translation. Choose the target OS, model and release. All six operating systems are available, including the same OS for equipment migrations. Mark excerpts as partial. Confirm physical capabilities against the exact devices and software before using a result.
- Open **Port mapping**. Edit the target inventory and review each assignment. Verify the port role, speed, optics, breakout, license and cabling. Use **Confirm mapping** once the assignments match the intended lab. A profile or mapping change requires a new review.
- Review **Findings** and **Summary**. Correct the source copy or assignments and rerun when blocked. Keep dependencies intact. Deleting an unsupported filter just to obtain a candidate can expose traffic.
- **Export** saves individual files locally. A successful candidate is plain text that you can edit in your usual editor. External edits invalidate the checks. Revalidate them independently.

| Status | What it means |
|---|---|
| Blocked | A dependency, profile, parse, or equivalence check failed. Use the findings and reports to plan a correction. |
| Needs review | Confirm the port map or supply a complete input. The preview is provisional. |
| Candidate ready for lab | Offline checks passed for the modeled subset. A network engineer must still verify hardware, vendor syntax and behavior in an isolated lab. |

Keep the configuration, detailed report, port map and JSON audit private. The sharing report contains aggregate counts. Review it before distribution. Close the browser tab to discard the in-memory session. Downloads, clipboard contents and browser-managed files are outside RouteShift's control.

## Optional command line

The console shows up to 16 notices and six ranges per location. Use `report.md` or `audit.json` in the output directory to review the full list.

Use Node.js 24 or later. From the extracted **app** directory run these two steps in PowerShell. The first command deliberately returns 2 while awaiting review. Review the proposed assignments before running the second.

```powershell
node .\routeshift.mjs --input .\examples\S01-asr920-static.cfg --source iosxe --target eos --out .\review
node .\routeshift.mjs --input .\examples\S01-asr920-static.cfg --source iosxe --target eos --map .\review\mapping.json --confirm --out .\lab
```

An explicit map is a JSON object such as `{"GigabitEthernet0/0/1":"Ethernet1","GigabitEthernet0/0/2":"Ethernet2"}`. Specify every physical source port. Without a map, `--confirm` accepts the suggested assignments for an isolated lab. Use `--fragment` for review only. Run `node .\routeshift.mjs --help` for template options.

Exit 0 writes a candidate. Exit 1 indicates a command or file error. Exit 2 requires review. Exit 3 records a blocked conversion. Use a new output directory and ignore prior candidates after any failure. The app package includes generated S01 and C01 files under `examples`.

## Before a maintenance window

Keep a rollback copy and use a clean, disconnected target. Check the vendor parser, interface and routing state, allowed and denied flows, tagged traffic, route filters, neighbor advertisements, failure recovery and management access with the same peers on both sides. Reprovision credentials separately. RouteShift never applies a configuration.
