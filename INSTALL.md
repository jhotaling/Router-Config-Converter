# Install RouteShift

## Open the offline app on Windows

[Download the current RouteShift.html](https://github.com/jhotaling/Router-Config-Converter/raw/refs/heads/main/dist/RouteShift.html). Open the saved file in Edge or Chrome. In a repository checkout, open **dist\RouteShift.html**.

## Use the 0.2.0 package

This ZIP contains the offline app, CLI, guides and all eleven examples.

1. [Download the RouteShift 0.2.0 app ZIP](https://github.com/jhotaling/Router-Config-Converter/raw/refs/heads/main/release/RouteShift-0.2.0-9579f1b1bdf5-app.zip). If you already have the extracted app, skip to step 3.
2. In File Explorer, right-click the ZIP, choose **Extract All**, and open the extracted folder.
3. Double-click **RouteShift.html**. If Windows asks which app to use, choose Chrome or Microsoft Edge.
4. Check the preloaded **S01** example. The source should show Cisco IOS XE on an ASR-920-24SZ-IM. The target should show Arista EOS on a 7020SR-24C2. Select the WAN address to see its equivalent in the other pane.

The browser app runs locally. It needs no installer, Node.js, administrator account or web server. If you downloaded the entire GitHub repository using **Code → Download ZIP**, extract it and open **dist\RouteShift.html** instead. GitHub's file preview displays the HTML source.

For an optional integrity check, run the following in PowerShell from the folder containing the downloaded ZIP. Compare the result with the matching filename in the [published SHA-256 checksums](https://github.com/jhotaling/Router-Config-Converter/blob/main/release/RouteShift-0.2.0-9579f1b1bdf5-checksums.json).

```powershell
Get-FileHash -Algorithm SHA256 -LiteralPath .\RouteShift-0.2.0-9579f1b1bdf5-app.zip
```

## Verify a conversion

Select **Examples → Large configurations** to open X01 through X06. To check source detection, import a configuration from the extracted `examples` directory or paste its text. The **Confirm source profile** dialog identifies the source OS, model and release when possible. Review any suggested templates and confirm the source. A separate port review is required before export. Canceling keeps the previous session.

Choose **Examples → C01** to inspect BGP policies and an inbound ACL. Select **Export → Target configuration** and check that the downloaded file is named `candidate.cfg`. Next, load **N01**. The app should show **Blocked** and disable the configuration download because it cannot verify the two VLAN tag rewrites.

In **Translation**, select **Line 8** and then **Line 13**. Each button should highlight a different double-tag command in the original file. Open **Findings** and enter `line 13` to locate the second problem. If you only see a blank target preview, check that you opened the updated HTML file from the 0.2.0 ZIP.

Read the [quick start](QUICKSTART.md) before importing a sanitized configuration. Use an isolated lab to validate syntax and forwarding before deployment. See [supported features and limits](SUPPORT.md).

## Optional command line

Install [Node.js](https://nodejs.org/en/download) version 24 or later for the CLI. Open PowerShell in the extracted **app ZIP** folder and run these commands using the bundled sample.

```powershell
node --version
node .\routeshift.mjs --help
node .\routeshift.mjs --input .\examples\S01-asr920-static.cfg --source iosxe --target eos --out .\review
Get-Content .\review\mapping.json
```

The first conversion returns exit code **2** while waiting for you to review the port assignments. For this sample, check that the two GigabitEthernet ports map to Ethernet1 and Ethernet2. Then run the confirmed conversion.

```powershell
node .\routeshift.mjs --input .\examples\S01-asr920-static.cfg --source iosxe --target eos --map .\review\mapping.json --confirm --out .\lab
Get-Content .\lab\candidate.cfg
```

Exit code **0** indicates a candidate was written. Check the default route via `192.0.2.2` and confirm Ethernet2 remains shut down. Exit code **1** indicates a file or command error. Code **3** indicates a blocked conversion. Use a fresh output folder each time you change inputs.

The CLI prints a summary with source lines and reasons. For the complete list, open `report.md` in the output folder. The JSON audit also preserves source references and any attempted output line numbers.

## Optional developer setup

Install [Git for Windows](https://git-scm.com/downloads/win) and Node.js 24 or later with npm. From a parent folder in PowerShell, clone the repository and enter its root.

```powershell
git clone https://github.com/jhotaling/Router-Config-Converter.git
Set-Location .\Router-Config-Converter
```

If you use the [developer ZIP](https://github.com/jhotaling/Router-Config-Converter/raw/refs/heads/main/release/RouteShift-0.2.0-9579f1b1bdf5-developer.zip), extract it and open PowerShell in the folder containing `package.json` instead. Both setups use the same commands.

```powershell
node --version
npm.cmd --version
npm.cmd ci --ignore-scripts --no-audit --no-fund
npm.cmd run check
npm.cmd run build
npm.cmd test
node .\dist\routeshift.mjs --help
```

The initial dependency install needs access to the npm registry or a populated cache. The build creates `dist\RouteShift.html`, `dist\routeshift.mjs` and `dist\manifest.json`. Open the HTML file in your browser. For additional QA and packaging commands, see the [RouteShift README](https://github.com/jhotaling/Router-Config-Converter#readme).

## Troubleshooting and updates

| Symptom | What to do |
|---|---|
| The browser displays source code | Extract the ZIP and open the local HTML file. Verify the filename ends in `.html`. |
| PowerShell cannot find Node or npm | Reopen PowerShell after installation. Check `node --version` and `npm.cmd --version`. |
| The CLI cannot find the sample | In the app ZIP use `examples\` and `routeshift.mjs`. In a clone use `test-pack\examples\` and `dist\routeshift.mjs`. |
| Candidate export is disabled | Review **Findings**, select the correct profiles and confirm **Port mapping**. Partial inputs and unresolved errors prevent export. |
| The output folder contains edited files | Choose a new folder for `--out` to preserve your edits. |

To update, extract a new app ZIP into a separate folder and repeat the S01 check. Keep your configurations and reports in a private location outside the application and repository.
