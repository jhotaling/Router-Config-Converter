# RouteShift 0.1 • Offline lab preview

Open **RouteShift.html** from the extracted app folder in Edge or Chrome. The source project puts this file in `dist`. There is no web server, sign-in or network connection to configure.

## Try a migration

1. Start with the preloaded S01 Cisco ASR 920 example. Select an IP address in the left pane to see its EOS counterpart. Check that the spare port stays shut and the default route points to 192.0.2.2.
2. Open **Examples** and choose **C01**. Find CLIENT-IN on the LAN port, then inspect the order of the ACL rules. Check that each BGP policy is attached in the correct direction.
3. Choose **N01**. Inspect **Findings** for the two service instances that share VLAN 310. Export the report. Candidate download is disabled because the selected template cannot verify double-tag handling.

The examples use predefined lab assumptions. Importing a new file starts a separate review.

## Use your own file

- Work on a sanitized copy of a plain-text configuration. Use UTF-8, at most 4 MiB, 30,000 lines and 8,192 characters per line. Disable terminal pagination. Use **Import config**, drag a file onto the app, or choose **Paste**. Text is visible in the paste dialog.
- Check the detected OS, source and target models and release families. These templates describe an offline subset. Mark excerpts as partial. Confirm physical capabilities against the exact devices and software before using a result.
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

Use Node.js 24 or later. From the extracted **app** directory run these two steps in PowerShell. The first command deliberately returns 2 while awaiting review. Review the proposed assignments before running the second.

```powershell
node .\routeshift.mjs --input .\examples\S01-asr920-static.cfg --source iosxe --target eos --out .\review
node .\routeshift.mjs --input .\examples\S01-asr920-static.cfg --source iosxe --target eos --map .\review\mapping.json --confirm --out .\lab
```

An explicit map is a JSON object such as `{"GigabitEthernet0/0/1":"Ethernet1","GigabitEthernet0/0/2":"Ethernet2"}`. Specify every physical source port. Without a map, `--confirm` accepts the suggested assignments for an isolated lab. Use `--fragment` for review only. Run `node .\routeshift.mjs --help` for template options.

Exit 0 writes a candidate. Exit 1 indicates a command or file error. Exit 2 requires review. Exit 3 records a blocked conversion. Use a new output directory and ignore prior candidates after any failure. The app package includes generated S01 and C01 files under `examples`.

## Before a maintenance window

Keep a rollback copy and use a clean, disconnected target. Check the vendor parser, interface and routing state, allowed and denied flows, tagged traffic, route filters, neighbor advertisements, failure recovery and management access with the same peers on both sides. Reprovision credentials separately. RouteShift never applies a configuration.
