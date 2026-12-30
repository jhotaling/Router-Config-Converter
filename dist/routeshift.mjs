var __defProp = Object.defineProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};

// src/common.ts
function emptyModel(os) {
  return { os, hostnameLines: [], ports: [], routes: [], vrfs: [], vlans: [], acls: [], prefixes: [], policies: [] };
}
function getPort(m, name, line, kind2) {
  let port = m.ports.find((p) => p.name === name);
  if (!port) {
    kind2 ??= /^(loopback|lo)\d*$/i.test(name) ? "loopback" : /^vlan\d+$/i.test(name) ? "svi" : /^(port-?channel|po|ae|bond)\d+$/i.test(name) ? "bundle" : /^bdi\d+$/i.test(name) ? "bdi" : /^(mgmt|management|fxp|em0)/i.test(name) ? "management" : /\.\d+$/.test(name) ? "subinterface" : "physical";
    port = { name, kind: kind2, lines: [], shutdown: false, addresses: [], services: [] };
    m.ports.push(port);
  }
  if (!port.lines.includes(line)) port.lines.push(line);
  return port;
}
function maskBits(s, inverse) {
  const parts = s.split(".");
  if (parts.length !== 4 || parts.some((v) => !/^(0|[1-9]\d{0,2})$/.test(v) || +v > 255)) return -1;
  const bits3 = parts.map((v) => (inverse ? 255 - Number(v) : Number(v)).toString(2).padStart(8, "0")).join("");
  return /^1*0*$/.test(bits3) ? bits3.lastIndexOf("1") + 1 : -1;
}
var maskToLength = (s) => maskBits(s, false);
var wildcardToLength = (s) => maskBits(s, true);
function lengthToMask(n) {
  if (!Number.isInteger(n) || n < 0 || n > 32) throw new RangeError("Invalid IPv4 prefix length");
  return [0, 8, 16, 24].map((i) => 256 - 2 ** (8 - Math.min(8, Math.max(0, n - i)))).join(".");
}
var lengthToWildcard = (n) => lengthToMask(n).split(".").map((v) => 255 - Number(v)).join(".");
function expandVlans(s) {
  const result = /* @__PURE__ */ new Set();
  for (const token of s.split(",")) {
    const match = /^(\d{1,4})(?:-(\d{1,4}))?$/.exec(token.trim());
    if (!match) return [];
    const a = Number(match[1]), b = Number(match[2] ?? a);
    if (a < 1 || a > b || b > 4094) return [];
    for (let v = a; v <= b; v++) result.add(v);
  }
  return [...result].sort((a, b) => a - b);
}
function compressVlans(ids) {
  const values = [...new Set(ids)].sort((a, b) => a - b), parts = [];
  for (let i = 0; i < values.length; i++) {
    const a = values[i];
    while (values[i + 1] === values[i] + 1) i++;
    parts.push(a === values[i] ? String(a) : a + "-" + values[i]);
  }
  return parts.join(",");
}

// src/profiles.ts
var profiles = {
  iosxe: { label: "Cisco IOS XE", models: ["ASR-920-24SZ-IM", "ISR 4331"], versions: ["17.x", "16.x"] },
  eos: { label: "Arista EOS", models: ["7020SR-24C2", "vEOS"], versions: ["4.x", "4.21.1.1F"] },
  ios: { label: "Cisco IOS", models: ["IOSv"], versions: ["15.x", "15.7", "15.2"] },
  junos: { label: "Juniper Junos", models: ["vMX"], versions: ["22.x", "21.x", "23.x", "24.x"] },
  nxos: { label: "Cisco NX-OS", models: ["N9K-C93180YC-EX"], versions: ["10.x", "9.x"] },
  frr: { label: "FRRouting", models: ["Linux"], versions: ["10.x", "9.x", "8.x"] }
};
var platforms = Object.keys(profiles);
var directions = Object.fromEntries(platforms.map((source) => {
  const first = source === "eos" ? "iosxe" : "eos";
  return [source, [first, ...platforms.filter((os) => os !== first)]];
}));

// src/import/hints.ts
var products = [
  ["iosxe", "ASR-920-24SZ-IM", /\bASR[- ]?920[- ]24SZ[- ]IM\b/i],
  ["iosxe", "ISR 4331", /\bISR[- ]?4331(?:\/K9)?\b/i],
  ["ios", "IOSv", /\bIOSv\b/i],
  ["eos", "7020SR-24C2", /\b(?:DCS-)?7020SR-24C2\b/i],
  ["eos", "vEOS", /\bvEOS(?:-lab)?\b/i],
  ["junos", "vMX", /\bvMX\b/i],
  ["nxos", "N9K-C93180YC-EX", /\bN9K-C93180YC-EX\b/i],
  ["frr", "Linux", /\bLinux\b/i]
];
var releases = [
  ["iosxe", /^(?:version\s+|(?:Cisco\s+)?IOS[ -]?XE(?: Software)?,?\s+(?:Version\s+)?)(1[67]\.(?!\d+[RX])\d[\w.()-]*)/i],
  ["ios", /^(?:version\s+|Cisco IOS Software,.*?\bVersion\s+)(1[1-5]\.(?!\d+[RX])\d[\w.()-]*)/i],
  ["eos", /\b(?:EOS[- ](?:version )?|software image version:\s*)(4\.\d[\w.-]*)/i],
  ["junos", /^(?:(?:set )?version\s+|Junos(?: OS)?[: ]+\s*)(\d{2}\.\d+[RX][\w.-]*)/i],
  ["nxos", /^(?:version |NXOS:\s*version |NX-OS(?: version)?[: ]+\s*)((?:[5-9]|10)\.\d(?!\d*[RX])[\w.()-]*)/i],
  ["frr", /^frr version\s+(\d+\.\d[\w.-]*)/i]
];
var ProfileHints = class {
  models = /* @__PURE__ */ new Map();
  versions = /* @__PURE__ */ new Map();
  observed = /* @__PURE__ */ new Map();
  record(table2, os, s, n) {
    const seen = table2.get(os) ?? /* @__PURE__ */ new Map();
    if (!seen.has(s) && seen.size < 2) seen.set(s, n);
    table2.set(os, seen);
  }
  inspect(text, n) {
    const t = text.replace(/^[!#]+\s*/, "").slice(0, 300);
    const metadata2 = /^(?:license udi pid |boot system |hardware\b|model\b|platform\b|device:|chassis\b|Cisco\b|Arista\b|(?:ASR|ISR)[- ]?\d|N9K-|DCS-|vEOS\b|vMX\b|IOSv\b)/i.test(t);
    if (metadata2) {
      for (const [os, name, pattern] of products)
        if (pattern.test(t)) this.record(this.models, os, name, n);
    }
    if (!metadata2 && !/^(?:(?:set )?version |frr version |NX-?OS\b|Junos\b|IOS[- ]?XE\b|EOS[- ]|software image version:)/i.test(t)) return;
    for (const [os, pattern] of releases) {
      const release = t.match(pattern)?.[1];
      if (!release) continue;
      if (/^\d{1,2}(?:\.\d{1,3}){1,3}(?:\(\d{1,3}[a-z]?\))?(?:[A-Z]\d{0,3})?(?:-S\d+(?:\.\d+)?)?$/i.test(release) && release.length <= 28)
        this.observed.set(n, release);
      const values = profiles[os].versions;
      const exact = values.find((v) => !v.endsWith(".x") && (release.toLowerCase() === v.toLowerCase() || os === "ios" && release.startsWith(v + "(")));
      const family = release.split(".")[0] + ".x";
      this.record(this.versions, os, exact ?? (values.includes(family) ? family : ""), n);
    }
  }
  resolve(initial) {
    const platforms2 = /* @__PURE__ */ new Set([...this.models.keys(), ...this.versions.keys()]);
    if (!platforms2.size) return initial;
    const [os] = platforms2;
    if (platforms2.size > 1 || initial.os !== "unknown" && initial.os !== os)
      return { os: "unknown", ambiguous: true, reasons: ["Conflicting operating system and device markers. Select the source manually."] };
    const result = { os, ambiguous: false, reasons: initial.os === os ? [...initial.reasons] : ["Recognized device or release header"] };
    const models = this.models.get(os), versions = this.versions.get(os);
    if (models?.size === 1) {
      const [[name, line]] = models;
      result.model = name;
      result.modelLine = line;
    } else if (models?.size) result.modelConflict = true;
    if (versions?.size === 1) {
      const [[release, line]] = versions;
      if (this.observed.has(line)) result.observedRelease = this.observed.get(line);
      if (release) {
        result.version = release;
        result.versionLine = line;
      } else result.unknownRelease = true;
    } else if (versions?.size) result.versionConflict = true;
    return result;
  }
};

// src/import/index.ts
var MAX_BYTES = 4 * 1024 * 1024;
var MAX_LINES = 3e4;
var MAX_WIDTH = 8192;
var sizeHelp = "Use a UTF-8 text export of at most 4 MiB, 30,000 lines and 8,192 characters per line.";
var decodeHelp = "Re-export the file as UTF-8 plain text without terminal control codes.";
function invalidTextLine(raw) {
  const at = raw.search(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u2028\u2029\u202a-\u202e\u2066-\u2069\ufffd]/);
  return at < 0 ? 0 : 1 + (raw.slice(0, at).match(/\r\n?|\n/g)?.length ?? 0);
}
var clues = [
  ["junos", 8, /^(?:set|deactivate|activate|delete)\s+(?:interfaces|system|protocols|routing-options|routing-instances|policy-options|firewall|vlans|chassis|groups)\b/i, "Junos configuration paths"],
  ["junos", 7, /^(?:interfaces|system|protocols|routing-options|routing-instances|policy-options|firewall|chassis)\s*\{/i, "Junos hierarchy"],
  ["junos", 3, /^(?:unit \d+|family inet6?|(?:ge|xe|et)-\d+\/\d+\/\d+)\s*\{/i, "Logical interface blocks"],
  ["frr", 10, /^frr (?:version|defaults)\b/i, "FRRouting version or defaults"],
  ["frr", 4, /^(?:service integrated-vtysh-config|log syslog\b)/i, "vtysh service settings"],
  ["frr", 4, /^interface (?:eth\d+|en[opsx]\w+|swp\d+|lo)\b/i, "Linux interface names"],
  ["nxos", 9, /^(?:!.*\bNX-OS\b|boot nxos |version (?:[5-9]|10)\.\d+\([^)]+\)|feature \S+|vpc domain \d+)/i, "NX-OS release or feature configuration"],
  ["nxos", 4, /^(?:vrf context |vrf member |interface mgmt\d+|switchname )/i, "Nexus context or management syntax"],
  ["nxos", 3, /^interface Ethernet\d+\/\d+$/i, "Slot and port Ethernet numbering"],
  ["eos", 10, /^!\s*(?:device:.*\b(?:v?EOS|DCS-)|.*\bArista\b)/i, "Arista device header"],
  ["eos", 7, /^(?:service routing protocols model |management api |daemon TerminAttr|mlag configuration|vrf instance )/i, "EOS service or VRF syntax"],
  ["eos", 3, /^interface (?:Ethernet\d+|Management\d+)$/i, "Single-number Ethernet or management port"],
  ["eos", 2, /^ip routing$/i, "Explicit IP routing"],
  ["eos", 1, /^ip address \d+\.\d+\.\d+\.\d+\/\d+/i, "IPv4 address in prefix form"],
  ["iosxe", 10, /^(?:version 1[67]\.(?!\d+[RX])|!\s*.*\b(?:IOS[ -]XE|ASR[- ]?920)\b|platform |license udi pid )/i, "IOS XE version or platform"],
  ["iosxe", 7, /^(?:service instance \d+ ethernet|interface BDI\d+|rewrite ingress tag )/i, "Service instance or bridge domain"],
  ["iosxe", 4, /^interface (?:TenGigabitEthernet|GigabitEthernet|Gi|Te)\s*\d+\/\d+\/\d+/i, "Three-part GigabitEthernet name"],
  ["ios", 9, /^version 1[1-5]\.(?!\d+[RX])\d+/i, "Classic IOS release"],
  ["ios", 3, /^interface (?:(?:Fast|Gigabit)Ethernet|Gi|Fa)\s*\d+\/\d+$/i, "Two-part Cisco interface name"],
  ["ios", 1, /^ip address [\d.]+ 255\./i, "Dotted IPv4 netmask"]
];
function detect(evidence, hints) {
  const scores = /* @__PURE__ */ new Map();
  for (const [os2, weight] of evidence) scores.set(os2, (scores.get(os2) ?? 0) + weight);
  const [[os, score], [, second]] = [...scores].sort((a, b) => b[1] - a[1]).concat([["ios", 0], ["ios", 0]]);
  const ambiguous = score < 4 || score - second < 2 || second >= 7;
  const reasons2 = [...evidence].filter((c) => ambiguous || c[0] === os).map((c) => c[3]);
  if (second >= 7) reasons2.unshift("Conflicting dialect markers.");
  if (ambiguous) reasons2.push("The syntax is shared or inconclusive. Choose the source OS manually.");
  const detected = { os: ambiguous ? "unknown" : os, reasons: reasons2, ambiguous };
  return hints && second < 7 ? hints.resolve(detected) : detected;
}
var privateCommand = /(?:^|[\s{"'])(?:username|passwd|secret|(?:encrypted-|plain-text-)?password|authentication(?:-key|-string|-key-chain)?|message-digest-key|key(?:-chain|-string|-hash)?|pre-shared-key|preshared-key|psk|private-key|public-key|ssh-(?:rsa|dss|ed25519)|snmp(?:-server)?|tacacs(?:-server)?|radius(?:-server)?|token|api[-_]?key|access[-_]?key|auth[-_]?token|keyring|isakmp|wpa-psk|md5-key|shared-secret|certificate)(?=$|[\s=:;{"'])|\$(?:[0156789]|[A-Za-z]+)\$[^\s]+|:\/\/[^/\s]+:[^/\s]+@/i;
var wrapper = /^(?:(?:[^\s#>]+[>#]\s*)?(?:show (?:run(?:ning-config)?|startup-config|configuration(?: \| display set)?)|sh run)|Building configuration\.{0,3}|Current configuration\s*:\s*\d+ bytes|[a-z\d_.@-]+[>#])$/i;
function invalid(code, message, line) {
  return { lines: [], detection: detect(/* @__PURE__ */ new Set()), findings: [{ code, severity: "error", message, lines: line ? [line] : [] }] };
}
function prepare(raw) {
  if (typeof raw !== "string" || !raw) return invalid("EMPTY_INPUT", "Choose a configuration file or paste a configuration.");
  if (raw.length > MAX_BYTES || new TextEncoder().encode(raw).length > MAX_BYTES) return invalid("INPUT_LIMIT", sizeHelp);
  const invalidLine = invalidTextLine(raw);
  if (invalidLine) return invalid("INVALID_TEXT", decodeHelp, invalidLine);
  const rows = raw.replace(/^\uFEFF/, "").split(/\r\n?|\n/, MAX_LINES + 2);
  if (rows.at(-1) === "") rows.pop();
  if (rows.length > MAX_LINES) return invalid("INPUT_LIMIT", sizeHelp, MAX_LINES + 1);
  const lines = [];
  const findings = [];
  const evidence = /* @__PURE__ */ new Set();
  const hints = new ProfileHints();
  const sensitive = [];
  let block;
  function issue(code, message, n, severity = "error") {
    findings.push({ code, message, severity, lines: [n] });
  }
  for (let i = 0; i < rows.length; i++) {
    const n = i + 1, row = rows[i];
    if (row.length > MAX_WIDTH) return invalid("INPUT_LIMIT", sizeHelp, n);
    const line = { n, text: row.trim(), indent: row.length - row.trimStart().length };
    lines.push(line);
    const skip = (text2) => {
      line.text = text2;
      line.skip = true;
    };
    if (block) {
      skip("[" + block.kind + " hidden]");
      if (row.includes(block.end)) block = void 0;
      continue;
    }
    let text = line.text;
    if (!text) {
      skip("");
      continue;
    }
    if (/^[!#]/.test(text)) {
      if (!privateCommand.test(text)) {
        hints.inspect(text, n);
        if (text.startsWith("!")) {
          for (const clue of clues) if (clue[2].test(text)) evidence.add(clue);
        }
      }
      skip("[comment]");
      continue;
    }
    if (wrapper.test(text)) {
      skip("[wrapper]");
      continue;
    }
    if (text.includes("--More--")) return invalid("PAGED_INPUT", "Disable pagination and export the complete configuration again.", n);
    const banner = text.match(/^banner\s+\S+(?:\s+(.*))?$/i);
    if (banner) {
      const body = banner[1] || "";
      const end = !body || body === "EOF" ? "EOF" : /^\^./.exec(body)?.[0] ?? body[0];
      if (!body.slice(end.length).includes(end)) block = { kind: "banner", end, start: n };
      issue("BANNER_OMITTED", "Banner hidden. Review and restore the approved banner separately.", n, "warning");
      skip("[banner hidden]");
      continue;
    }
    while (text.endsWith("\\")) {
      if (++i >= rows.length || !rows[i].trim()) return invalid("TRUNCATED_LINE", "A continuation is unfinished. Supply its remaining line.", n);
      if (text.length + rows[i].length > MAX_WIDTH) return invalid("INPUT_LIMIT", sizeHelp, n);
      text = text.slice(0, -1).trimEnd() + " " + rows[i].trim();
      lines.push({ n: i + 1, indent: 0, text: "[continued]", skip: true });
    }
    line.text = text;
    const pem = /-----BEGIN ([\w -]+)-----/.exec(text);
    if (pem || privateCommand.test(text)) {
      if (pem) {
        const end = "-----END " + pem[1] + "-----";
        if (!text.includes(end)) block = { kind: "credential", end, start: n };
      }
      sensitive.push(n);
      skip("[credential hidden]");
      continue;
    }
    hints.inspect(text, n);
    for (const clue of clues) if (clue[2].test(text)) evidence.add(clue);
  }
  if (sensitive.length) findings.push({
    code: "CREDENTIAL",
    severity: "error",
    lines: sensitive,
    message: "Sensitive settings were withheld. Remove them from a sanitized copy and plan separate credential provisioning for dependent services."
  });
  if (block) issue("TRUNCATED_BLOCK", "A protected block has no closing delimiter. Export the complete configuration.", block.start);
  if (!lines.some((l) => !l.skip)) findings.push({ code: "EMPTY_INPUT", severity: "error", lines: [], message: "No usable configuration statements. Choose a complete, sanitized export." });
  return { lines, detection: detect(evidence, hints), findings };
}

// src/services/inventory.ts
function inventoryFor(target, model, before) {
  const range = (prefix3, start, count, fields3 = {}) => Array.from({ length: count }, (_, i) => ({ name: prefix3 + (i + start), ...fields3 }));
  const mgmt = (name) => ({ name, management: true });
  function virtual(defaults2) {
    if (!before || before.os !== target) return defaults2;
    const ports = new Map(defaults2.map((p) => [physicalId(target, p.name), p]));
    for (const p of before.ports) {
      if (p.kind !== "physical" || !validName(target, p.name) || /^(mgmt|management|fxp)/i.test(p.name)) continue;
      const id = physicalId(target, p.name);
      if (ports.get(id)?.name !== p.name && ports.size < 4096) ports.set(id, { name: p.name });
    }
    return [...ports.values()];
  }
  switch (target) {
    case "eos":
      if (model === "vEOS") return virtual([...range("Ethernet", 1, 32), mgmt("Management1")]);
      return [
        ...range("Ethernet", 1, 24, { speed: "1/10G", media: "SFP+" }),
        ...range("Ethernet", 25, 2, { speed: "100G", media: "QSFP100", reserved: true, breakout: true }),
        mgmt("Management1")
      ];
    case "iosxe":
      return [...range(
        "GigabitEthernet0/0/",
        0,
        model === "ISR 4331" ? 3 : 24,
        model === "ISR 4331" ? { speed: "10M/100M/1G" } : { speed: "1G", media: "SFP" }
      ), mgmt("GigabitEthernet0")];
    case "nxos":
      return [
        ...range("Ethernet1/", 1, 48, { speed: "1/10/25G", media: "SFP28" }),
        ...range("Ethernet1/", 49, 6, { speed: "40/100G", media: "QSFP28", reserved: true, breakout: true }),
        mgmt("mgmt0")
      ];
    case "junos":
      return virtual([...range("ge-0/0/", 0, 10), mgmt("fxp0")]);
    case "frr":
      return virtual(range("eth", 0, 32));
    case "ios":
      return range("GigabitEthernet0/", 0, 16, { speed: "1G" });
  }
}
function key(os, name) {
  if (os === "frr") return name;
  const lower = name.toLowerCase();
  if (os === "junos") return lower.replace(/\.0$/, "");
  return lower.replace(/^gi(?=\d)/, "gigabitethernet").replace(/^lo(?=\d)/, "loopback").replace(/^eth?(?=\d)/, "ethernet").replace(/^po(?=\d)/, "port-channel");
}
function physicalId(os, name) {
  const canonical = key(os, name);
  return os === "junos" ? canonical.replace(/^(ge|xe|et)-/, "") : canonical;
}
function validName(os, name) {
  if (typeof name !== "string" || name.length > 64 || !/^[A-Za-z][A-Za-z0-9._/-]*$/.test(name)) return false;
  if (os === "frr") return name.length <= 15 && !name.includes("/") && !/^lo\d*$/.test(name);
  if (os === "eos") return /^(?:Ethernet[1-9]\d*|Management\d+)$/.test(name);
  if (os === "nxos") return /^(?:Ethernet\d+\/\d+(?:\/\d+)?|mgmt\d+)$/.test(name);
  if (os === "junos") return /^(?:(?:ge|xe|et)-0\/0\/(?:[0-9]|[1-8]\d|9[0-5])|fxp0)$/.test(name);
  if (os === "ios") return /^GigabitEthernet0\/(?:[0-9]|1[0-5])$/.test(name);
  return /^GigabitEthernet(?:0|0\/0\/\d+)$/.test(name);
}
function rates(raw) {
  if (!raw || /^(?:auto|unknown|unspecified|default)$/i.test(raw.trim())) return;
  const value = raw.trim().toUpperCase().replace(/^(FORCED|AUTO)\s+/, "").replace(/FULL$/, "").replace(/(?<=[0-9GMT])B(?:IT)?(?:\/?S|PS)?/g, "").replace(/\s+/g, "");
  const unit = value.match(/[GMT]$/)?.[0];
  const tokens = value.split(/[,/|]/);
  if (tokens.some((t) => !/^\d+(?:\.\d+)?[GMT]?$/.test(t))) return [];
  const result = tokens.map((t) => {
    const suffix = t.match(/[GMT]$/)?.[0] ?? unit;
    return parseFloat(t) * (suffix === "T" ? 1e6 : suffix === "G" ? 1e3 : 1);
  });
  return result.every((n) => n > 0 && Number.isFinite(n)) ? result : [];
}
function rateConflict(required, available) {
  const wanted = rates(required), offered = rates(available);
  if (wanted?.length === 0 || offered?.length === 0) return true;
  return !!(wanted && offered && !wanted.some((speed) => offered.includes(speed)));
}
function canOffer(rate, profile) {
  const offered = rates(rate), supported2 = rates(profile);
  return !offered || offered.length > 0 && (!supported2 || offered.every((r) => supported2.includes(r)));
}
function effectiveSpeed(speed, profile) {
  return rates(speed) ? speed : profile;
}
function mediaConflict(required, available) {
  const normal = (s) => s?.toLowerCase().replace(/[-\s]/g, "").replace(/^(?:copper|rj45|1000baset)$/, "rj45").replace(/^fib(?:re|er)$/, "fiber").replace(/^(?:auto|autoselect|unknown|unspecified|default)$/, "");
  const a = normal(required), b = normal(available);
  return !!(a && b && a !== b);
}

// src/services/location.ts
function origin(scope, source, command) {
  const valid = scope.lines.filter((n) => Number.isInteger(n) && n > 0);
  if (!valid.length) return { lines: [] };
  const text = (n) => source[n - 1]?.text.trim() ?? "";
  const header = source.length ? valid.find((n) => /^(?:interface\s|set\s+interfaces\s|(?:ge|xe|et|fe)-\d+\/\d+\/\d+\s*\{|lo0\s*\{)/i.test(text(n))) : void 0;
  const match = command && source.length ? valid.findLast((n) => command.test(text(n))) : void 0;
  const primaryLine = match ?? header ?? valid[0];
  return { primaryLine, lines: header && header !== primaryLine ? [primaryLine, header] : [primaryLine] };
}

// src/services/layer2.ts
var validVlan = (id) => Number.isInteger(id) && id >= 1 && id <= 4094;
var idOf = (port) => Number(port.name.match(/\d+$/)?.[0]);
var bundlesOf = (model) => new Map(model.ports.filter((p) => p.kind === "bundle").map((p) => [idOf(p), p]));
var sorted = (ids) => Array.from(new Set(ids)).sort((a, b) => a - b).join(",");
function checkHandoffs(model, findings, input) {
  const gateways = new Map(model.ports.filter((p) => p.kind === "bdi").map((p) => [idOf(p), p]));
  const referenced = /* @__PURE__ */ new Set();
  for (const p of model.ports) for (const svc of p.services) {
    const tags = [svc.outer ?? "unknown", svc.inner].filter((v) => v !== void 0).join("/");
    const gateway = svc.bridge === void 0 ? void 0 : gateways.get(svc.bridge);
    if (svc.bridge !== void 0) referenced.add(svc.bridge);
    const operation = svc.pop === void 0 ? "ingress rewrite unspecified" : "ingress pop " + svc.pop + (svc.symmetric ? ", egress restore " + svc.pop : ", egress rewrite unverified");
    const binding = svc.bridge === void 0 ? "no confirmed bridge domain" : "BD" + svc.bridge + (gateway ? " / " + gateway.name + " " + gateway.addresses.join(", ") : " without a confirmed BDI");
    const double = svc.inner !== void 0 || svc.pop === 2;
    const action = double ? "QinQ classification, isolation and two-way tag rewrite are unverified. Preserve both tags independently. Never merge services by outer VLAN." : "No verified EVC mapping. Test exact tag acceptance, egress tagging, MTU, L2 membership and gateway link state before replacing the BDI.";
    const { primaryLine } = origin(svc, input, /^encapsulation\s+dot1q\s/i);
    const related = [...svc.lines, p.lines[0], ...gateway?.lines ?? []];
    findings.push({
      severity: "error",
      code: double ? "QINQ_UNVERIFIED" : "EVC_UNVERIFIED",
      object: p.name,
      primaryLine,
      lines: [...new Set([primaryLine, ...related].filter((n) => n !== void 0 && n > 0))],
      message: p.name + " service " + svc.id + " matches " + tags + " → " + binding + " (" + operation + "). " + action
    });
  }
  for (const [id, p] of gateways) if (!referenced.has(id)) findings.push({
    severity: "error",
    code: "BDI_UNRESOLVED",
    ...origin(p, input),
    object: p.name,
    message: p.name + " has no verified service binding. Supply the bridge domain and ingress and egress tag operations."
  });
}
var channel = /^channel-group\s/i;
var mode = /^(?:no\s+)?switchport(?:\s+mode\s|$)/i;
var access = /^switchport\s+access\s+vlan\s/i;
var native = /^switchport\s+trunk\s+native\s+vlan\s/i;
var allowedList = /^switchport\s+trunk\s+allowed\s+vlan\s/i;
function checkServices(model, opts, findings, input = []) {
  checkHandoffs(model, findings, input);
  const canSwitch = opts.target === "eos" || opts.target === "nxos";
  const vlans = /* @__PURE__ */ new Set();
  for (const v of model.vlans) {
    if (!validVlan(v.id) || vlans.has(v.id)) findings.push({
      severity: "error",
      code: "VLAN_INVALID",
      ...origin(v, input, /^vlan\s/i),
      message: "VLAN " + v.id + " has an invalid or duplicate definition."
    });
    vlans.add(v.id);
  }
  if (!canSwitch && vlans.size) {
    const lines = [...new Set(model.vlans.flatMap((v) => origin(v, input, /^vlan\s/i).lines))];
    findings.push({
      severity: "error",
      code: "VLAN_UNSUPPORTED",
      lines,
      primaryLine: lines[0],
      message: "The target profile cannot establish the source VLAN database. Supply a separate switching design."
    });
  }
  const bundles = bundlesOf(model);
  const modes = /* @__PURE__ */ new Map();
  for (const p of model.ports) {
    const fail = (code, msg, command, related) => {
      const loc = origin(p, input, command);
      if (related) loc.lines = [.../* @__PURE__ */ new Set([...loc.lines, ...origin(related, input, command).lines])];
      findings.push({ severity: "error", code, ...loc, object: p.name, message: p.name + " " + msg });
    };
    const switched = p.mode === "trunk" || p.mode === "access";
    if (!canSwitch && (switched || p.kind === "svi" || p.kind === "bundle" || p.bundle !== void 0))
      fail("SWITCHING_UNSUPPORTED", "requires a VLAN or aggregation service outside this target profile.", p.bundle !== void 0 ? channel : mode);
    if (p.kind === "svi" && !validVlan(idOf(p))) fail("SVI_INVALID", "requires a valid VLAN identifier.");
    if (switched && p.addresses.length) fail("L2_ADDRESS", "has a routed address on a switched port. Resolve the port mode.", /^(ip|ipv6)\s+address\s/i);
    if ([p.native, p.access, ...p.allowed ?? []].some((id) => id !== void 0 && !validVlan(id)))
      fail(
        "VLAN_RANGE",
        "has a VLAN outside the supported range 1–4094.",
        p.native !== void 0 && !validVlan(p.native) ? native : p.access !== void 0 && !validVlan(p.access) ? access : allowedList
      );
    if (p.mode === "trunk" && p.allowed?.length === 0)
      fail("EMPTY_TRUNK", "has an empty allowed list. Do not replace an empty list with the default.", allowedList);
    if (p.lacp && p.bundle === void 0) fail("BUNDLE_MISSING", "has a channel mode without a valid bundle number.", channel);
    if (p.bundle === void 0) continue;
    const b = bundles.get(p.bundle);
    if (!b || p.kind !== "physical" || p.bundle < 1) {
      fail("BUNDLE_MISSING", "has no valid Port-Channel" + p.bundle + " definition.", channel);
      continue;
    }
    if (p.addresses.length || p.aclIn || p.aclOut) fail("BUNDLE_ROUTING", "has independent routing or a filter on a bundle member.", /^(ip|ipv6)\s+(address|access-group)\s/i);
    if (!p.lacp) fail("BUNDLE_MODE", "requires an explicit aggregation mode.", channel);
    if (modes.has(p.bundle) && modes.get(p.bundle) !== (p.lacp === "on"))
      fail("BUNDLE_MODE", "mixes static aggregation and LACP on " + b.name + ".", channel);
    modes.set(p.bundle, p.lacp === "on");
    const mismatch = (setting, command) => fail("BUNDLE_MISMATCH", "does not match " + b.name + " " + setting + ".", command, b);
    if (p.mode && b.mode && p.mode !== b.mode) mismatch("port mode", mode);
    if (p.access !== void 0 && p.access !== (b.access ?? 1)) mismatch("access VLAN", access);
    if (p.native !== void 0 && p.native !== (b.native ?? 1)) mismatch("native VLAN", native);
    if (p.allowed !== void 0 && (!b.allowed || sorted(p.allowed) !== sorted(b.allowed))) mismatch("allowed VLAN list", allowedList);
    if (p.mtu && b.mtu && p.mtu !== b.mtu) mismatch("MTU", /^mtu\s/i);
  }
}
function signature(p, bundles) {
  const b = p.bundle !== void 0 ? bundles.get(p.bundle) : void 0;
  const mode2 = p.mode ?? b?.mode ?? "routed";
  const allowed = p.allowed ?? b?.allowed;
  return {
    mode: mode2,
    bundle: p.bundle,
    lacp: p.lacp,
    access: mode2 === "access" ? p.access ?? b?.access ?? 1 : void 0,
    native: mode2 === "trunk" ? p.native ?? b?.native ?? 1 : void 0,
    allowed: mode2 === "trunk" ? allowed ? sorted(allowed) : "all" : void 0
  };
}
function compareServices(mapped, reparsed, findings, input = []) {
  const before = bundlesOf(mapped), after = bundlesOf(reparsed);
  const ports = new Map(reparsed.ports.map((p) => [p.name, p]));
  for (const p of mapped.ports) {
    const candidate = ports.get(p.name);
    if (!candidate) continue;
    const expected = signature(p, before), actual = signature(candidate, after);
    const parent = p.bundle === void 0 ? void 0 : before.get(p.bundle);
    const fields3 = { mode, bundle: channel, lacp: channel, access, native, allowed: allowedList };
    for (const field2 of Object.keys(fields3)) {
      if (expected[field2] === actual[field2]) continue;
      const inherited = parent && p[field2] === void 0 && parent[field2] !== void 0;
      const loc = origin(inherited ? parent : p, input, fields3[field2]);
      if (inherited) loc.lines = [.../* @__PURE__ */ new Set([...loc.lines, ...origin(p, input, channel).lines])];
      findings.push({
        severity: "error",
        code: "SERVICE_DRIFT",
        object: p.name,
        ...loc,
        message: p.name + " changed the " + field2 + " setting on reparse."
      });
    }
  }
  const wanted = new Map(mapped.vlans.map((v) => [v.id, v]));
  const got = new Map(reparsed.vlans.map((v) => [v.id, v]));
  for (const id of /* @__PURE__ */ new Set([...wanted.keys(), ...got.keys()])) {
    const original = wanted.get(id), candidate = got.get(id);
    if (!original || !candidate || original.name !== candidate.name) findings.push({
      severity: "error",
      code: "VLAN_DRIFT",
      ...origin(original ?? { lines: [] }, input, candidate ? /^name\s/i : /^vlan\s/i),
      targetLines: candidate?.lines,
      message: "VLAN " + id + " changed identity or name on reparse."
    });
  }
}

// src/services/index.ts
function inventoryIndex(model, opts, findings) {
  const os = opts.target;
  const templates = inventoryFor(os, opts.targetModel, model);
  const builtIn = new Map(templates.map((p) => [key(os, p.name), p]));
  const ports = /* @__PURE__ */ new Map();
  const occupied = /* @__PURE__ */ new Set();
  const reject = (message) => findings.push({ code: "INVENTORY_INVALID", severity: "error", message, lines: [] });
  if (opts.inventory !== void 0 && !Array.isArray(opts.inventory)) {
    reject("Supply an array of destination port records.");
    return ports;
  }
  for (const row of opts.inventory ?? templates) {
    if (!row || !validName(os, row.name) || [row.media, row.speed].some((v) => v !== void 0 && typeof v !== "string") || [row.reserved, row.management, row.breakout].some((v) => v !== void 0 && typeof v !== "boolean")) {
      reject("Invalid target inventory record. Use native physical port names, text media and speeds, and boolean flags.");
      continue;
    }
    const id = key(os, row.name), spec = builtIn.get(id), physical2 = physicalId(os, row.name);
    if (occupied.has(physical2)) {
      reject("Duplicate destination inventory port " + row.name + ".");
      continue;
    }
    const constrained = os === "nxos" || os === "iosxe" || os === "ios" || os === "eos" && opts.targetModel !== "vEOS";
    if (constrained && !spec) {
      reject(row.name + " is outside the supported port set for this hardware template.");
      continue;
    }
    if (!canOffer(row.speed, spec?.speed)) {
      reject(row.name + " has a speed outside the target profile.");
      continue;
    }
    occupied.add(physical2);
    ports.set(id, {
      ...row,
      speed: effectiveSpeed(row.speed, spec?.speed),
      media: row.media || spec?.media,
      management: spec?.management || row.management || /^(?:management|mgmt|fxp)\d+$/i.test(row.name),
      breakout: spec?.breakout || row.breakout
    });
  }
  return ports;
}
function logicalName(p, os) {
  const n = Number(p.name.match(/\d+$/)?.[0] ?? 0);
  switch (p.kind) {
    case "loopback":
      if (os === "junos") return "lo0";
      if (os === "frr") return n ? "lo" + n : "lo";
      return "Loopback" + n;
    case "svi":
      return "Vlan" + n;
    case "bundle":
      return "Port-Channel" + n;
    default:
      return p.name;
  }
}
function compatible(p, slot) {
  return !slot.reserved && !slot.breakout && !slot.management && !rateConflict(p.speed, slot.speed) && !mediaConflict(p.media, slot.media);
}
function suggest(model, target, inventory2) {
  const slots = [...inventory2.values()].filter((v) => !v.management && !v.reserved && !v.breakout);
  const free = new Set(slots);
  const assigned = /* @__PURE__ */ new Map();
  const owner = /* @__PURE__ */ new Map();
  const ports = model.ports.filter((p) => p.kind === "physical" && !(model.os === "iosxe" && /^GigabitEthernet0$/i.test(p.name)));
  function assign(port, slot) {
    assigned.set(port, slot);
    free.delete(slot);
    owner.set(slot, port);
  }
  for (const p of ports) {
    const suffix = p.services.length && p.name.match(/\/(\d+)$/)?.[1];
    const desired = model.os === target ? p.name : suffix && target === "eos" ? "Ethernet" + suffix : void 0;
    const slot = desired ? inventory2.get(key(target, desired)) : void 0;
    if (slot && free.has(slot) && compatible(p, slot)) assign(p, slot);
  }
  for (const p of ports) {
    if (!free.size) break;
    if (assigned.has(p)) continue;
    const queue = [p], via = /* @__PURE__ */ new Map();
    const tried = /* @__PURE__ */ new Set();
    search: for (const current of queue) {
      const constraint = (current.speed ?? "") + "|" + (current.media ?? "");
      if (tried.has(constraint)) continue;
      tried.add(constraint);
      for (const available of free) if (compatible(current, available)) {
        let move = current, dest = available;
        while (via.has(move)) {
          const old = assigned.get(move);
          assign(move, dest);
          move = via.get(move);
          dest = old;
        }
        assign(move, dest);
        break search;
      }
      for (const [slot, holder] of owner) if (!via.has(holder) && compatible(current, slot)) {
        via.set(holder, current);
        queue.push(holder);
      }
    }
  }
  for (const p of ports) {
    if (!free.size) break;
    if (!assigned.has(p)) assign(p, free.values().next().value);
  }
  return assigned;
}
function reviewSource(model, opts, findings, input) {
  if (!opts.sourceModel || !["ASR-920-24SZ-IM", "ISR 4331", "7020SR-24C2", "N9K-C93180YC-EX"].includes(opts.sourceModel)) return;
  const specs = new Map(inventoryFor(model.os, opts.sourceModel).map((v) => [key(model.os, v.name), v]));
  for (const p of model.ports) if (p.kind === "physical") {
    const slot = specs.get(key(model.os, p.name));
    if (!slot || slot.breakout) findings.push({
      severity: "warning",
      code: "SOURCE_INVENTORY",
      object: p.name,
      ...origin(p, input),
      message: p.name + " is outside the fixed data port template for " + opts.sourceModel + ". Verify the source variant, modules and lane layout."
    });
    else if (rateConflict(p.speed, slot.speed)) findings.push({
      severity: "error",
      code: "SOURCE_SPEED",
      object: p.name,
      ...origin(p, input, /^speed\s/i),
      message: p.name + " specifies a speed outside the selected source profile. Verify the interface and hardware model."
    });
  }
}
function mapPorts(model, opts, findings, input = []) {
  reviewSource(model, opts, findings, input);
  checkServices(model, opts, findings, input);
  const source = model.os, target = opts.target;
  const inventory2 = inventoryIndex(model, opts, findings);
  const explicit = opts.mapping !== void 0;
  const suggested = explicit ? void 0 : suggest(model, target, inventory2);
  const custom = /* @__PURE__ */ new Map();
  const ports = new Map(model.ports.map((p) => [key(source, p.name), p]));
  const report2 = (code, message, lines = [], object, primaryLine = lines[0]) => findings.push({ severity: "error", code, message, lines, object, primaryLine });
  if (explicit) {
    if (!opts.mapping || typeof opts.mapping !== "object" || Array.isArray(opts.mapping))
      report2("MAP_INVALID", "Supply a mapping object with source and target port names.");
    else for (const [from, to] of Object.entries(opts.mapping)) {
      const id = key(source, from);
      const port = ports.get(id);
      if (!port) {
        report2("MAP_STALE", "A mapped source port is absent. Reload the mapping for this input.");
        continue;
      }
      if (custom.has(id)) {
        report2("MAP_AMBIGUOUS", "Multiple entries refer to the same source interface.", origin(port, input).lines);
        continue;
      }
      if (to === "") continue;
      if (typeof to !== "string" || !/^[A-Za-z][A-Za-z0-9._/-]{0,63}$/.test(to)) {
        report2("MAP_INVALID", "Specify a valid destination interface name.", origin(port, input).lines);
        continue;
      }
      custom.set(id, to);
    }
  }
  const mappings = [];
  const used = /* @__PURE__ */ new Map();
  const renamed = /* @__PURE__ */ new Map();
  const speedCheck = "Confirm optics, cabling, speed and license in the lab.";
  for (const p of model.ports) {
    const original = p.name;
    const sourceId = key(source, original);
    const request = custom.get(sourceId);
    const fail = (code, msg, command) => report2(code, original + " " + msg, origin(p, input, command).lines, original);
    if (renamed.has(sourceId)) fail("SOURCE_DUPLICATE", "is ambiguous. Resolve duplicate source names before mapping.");
    if (p.unit !== void 0 && p.unit !== 0) fail("UNIT_UNSUPPORTED", "has a nonzero unit. Supply explicit encapsulation and unit support.");
    let proposed = "", reason = "";
    if (p.kind === "management" || source === "iosxe" && /^GigabitEthernet0$/i.test(original)) {
      reason = "Management path requires a dedicated out-of-band design.";
      fail("MANAGEMENT_ISOLATION", "is a management interface. Validate management routing and access separately.");
    } else if (p.kind === "physical") {
      const slot = request ? inventory2.get(key(target, request)) : suggested?.get(p);
      if (!explicit) {
        const identity = slot && source === target && key(target, slot.name) === sourceId;
        reason = (identity ? "Preserve the original interface name. " : "Suggested from available data ports. ") + speedCheck;
      } else reason = "Explicit port selection. " + speedCheck;
      if (!slot) {
        reason = request ? "Destination absent from selected inventory." : explicit ? "Mapping is incomplete. Choose a physical destination." : "No unused data port. Extend the inventory or change profiles.";
        fail("MAP_MISSING", reason);
      } else {
        proposed = slot.name;
        if (slot.management) fail("MANAGEMENT_ISOLATION", "cannot use management destination " + proposed + ".");
        if (slot.breakout) fail("BREAKOUT_UNVERIFIED", "cannot use " + proposed + " without an independently verified lane layout.");
        if (slot.reserved) fail("PORT_RESERVED", "uses reserved destination " + proposed + ".");
        if (rateConflict(p.speed, slot.speed)) fail("SPEED_MISMATCH", "has an incompatible or unrecognized speed for " + proposed + ".", /^speed\s/i);
        if (mediaConflict(p.media, slot.media)) fail("MEDIA_MISMATCH", "requires different media from " + proposed + ". Verify the actual installed optics and cabling.", /^media-type\s/i);
      }
    } else if (p.kind === "bdi" || p.kind === "subinterface") {
      reason = "No verified encapsulation mapping. Review the service findings.";
      if (p.kind === "subinterface") fail("SUBINTERFACE_UNVERIFIED", "needs a verified subinterface and tag mapping.");
    } else {
      proposed = source === target && p.kind === "loopback" ? original : logicalName(p, target);
      reason = "Preserve the logical interface role in target syntax.";
      if (request && key(target, request) !== key(target, proposed))
        fail("LOGICAL_MISMATCH", "cannot be reassigned independently of its interface references.");
    }
    if (proposed) {
      const id = key(target, proposed);
      const other = used.get(id);
      const here = origin(p, input);
      if (other) report2(
        "MAP_DUPLICATE",
        other.source + " and " + original + " both map to " + proposed + ". Choose distinct targets.",
        [...other.lines, ...here.lines],
        original,
        here.primaryLine
      );
      else used.set(id, { source: original, lines: here.lines });
      p.name = proposed;
      if (target === "junos") p.unit = 0;
      else delete p.unit;
    }
    renamed.set(sourceId, proposed);
    mappings.push({ source: original, target: proposed, reason });
  }
  for (const peer of model.bgp?.peers ?? []) {
    const name = peer.updateSource;
    if (!name) continue;
    const destination2 = renamed.get(key(source, name));
    if (destination2) peer.updateSource = destination2;
    else if (!/^(?:[0-9.]+|[0-9a-f]*:[0-9a-f:.]*)$/i.test(name))
      report2("UPDATE_SOURCE_MISSING", "BGP update source has no resolved target interface.", origin(peer, input, /^neighbor\s+\S+\s+update-source\s/i).lines);
  }
  for (const route of model.routes) {
    if (!route.egress) continue;
    if (/^Null0$/i.test(route.egress)) {
      if (route.nextHop || renamed.has(key(source, route.egress)) || used.has(key(target, "Null0")))
        report2("DISCARD_CONFLICT", "A discard route must not have a forwarding next hop or a physical Null0 binding.", route.lines);
      route.egress = "Null0";
      continue;
    }
    const destination2 = renamed.get(key(source, route.egress));
    if (destination2) route.egress = destination2;
    else report2(
      "EGRESS_UNRESOLVED",
      "The static route references an interface with no resolved target. Check its source interface and mapping.",
      origin(route, input, /^(?:ip|ipv6)\s+route\s/i).lines
    );
  }
  return mappings;
}

// src/routing/ip.ts
function v4(s) {
  const parts = s.split(".");
  if (parts.length !== 4 || parts.some((x) => !/^(?:0|[1-9]\d{0,2})$/.test(x) || +x > 255)) return;
  return parts.reduce((n, octet) => (n << 8n) + BigInt(octet), 0n);
}
function address(s) {
  if (!s || s.length > 45) return;
  if (!s.includes(":")) {
    const value = v4(s);
    if (value !== void 0) return { bits: 32, value };
    return;
  }
  if (s.includes(".")) {
    const at = s.lastIndexOf(":") + 1;
    const tail = v4(s.slice(at));
    if (tail === void 0) return;
    s = s.slice(0, at) + (tail >> 16n).toString(16) + ":" + (tail & 65535n).toString(16);
  }
  const halves = s.split("::");
  if (halves.length > 2) return;
  const left = halves[0] ? halves[0].split(":") : [];
  const right = halves[1] ? halves[1].split(":") : [];
  const missing = 8 - left.length - right.length;
  if (halves.length === 2 ? missing < 1 : missing !== 0) return;
  const parts = [...left, ...Array(missing).fill("0"), ...right];
  if (parts.some((x) => !/^[0-9a-f]{1,4}$/i.test(x))) return;
  return { bits: 128, value: parts.reduce((n, part) => (n << 16n) + BigInt("0x" + part), 0n) };
}
function prefix(s) {
  if (!s || s.length > 49) return;
  const parts = s.split("/");
  if (parts.length !== 2 || !/^(?:0|[1-9]\d{0,2})$/.test(parts[1])) return;
  const ip = address(parts[0]);
  const length = Number(parts[1]);
  if (!ip || length > ip.bits) return;
  const hostMask = (1n << BigInt(ip.bits - length)) - 1n;
  return { ...ip, length, first: ip.value & ~hostMask, last: ip.value | hostMask };
}
function usable(ip) {
  if (ip.value === 0n) return false;
  if (ip.bits === 32) {
    const first = ip.value >> 24n;
    return first !== 0n && first !== 127n && first < 224n;
  }
  return ip.value !== 1n && ip.value >> 120n !== 255n;
}
function endpoint(ip, subnet) {
  return ip.bits !== 32 || subnet.length >= 31 || ip.value !== subnet.first && ip.value !== subnet.last;
}
function hostKey(s) {
  const ip = address(s);
  return ip ? ip.bits + ":" + ip.value : s;
}
function prefixKey(s) {
  const p = prefix(s);
  return p ? p.bits + ":" + p.value + "/" + p.length : s;
}
function areaNumber(s) {
  if (/^(?:0|[1-9]\d{0,9})$/.test(s) && +s <= 4294967295) return Number(s);
  const value = v4(s);
  if (value !== void 0) return Number(value);
}

// src/routing/locations.ts
function locator(rows) {
  const commands = rows.map((r) => r.text.slice(0, 512).trim().toLowerCase().replace(/\s+/g, " "));
  const disabled = {
    IP_FORWARDING: commands.findLastIndex((t) => /^no ip (?:routing|forwarding)$/.test(t)) + 1,
    IPV6_FORWARDING: commands.findLastIndex((t) => /^no ipv6 (?:unicast-routing|forwarding)$/.test(t)) + 1
  };
  let remaining = 75e4;
  return (code, ref, hint = {}) => {
    const scope = ref.lines;
    const value = hint.value?.toLowerCase();
    const ip = value?.split("/")[0];
    const fallback = [...new Set(scope.slice(0, 128))].filter((n) => n > 0);
    const hits = [];
    const related = [];
    const trimmed = code.replace(/^COMPARE_/, "");
    const off = code === "IP_FORWARDING" || code === "IPV6_FORWARDING" ? disabled[code] : 0;
    if (off) hits.push(off);
    if (commands.length && remaining > 0) {
      for (const n of scope) {
        if (--remaining < 0) break;
        const t = commands[n - 1];
        if (!t) continue;
        const matchAddress = () => /\baddress /.test(t) && (ip === void 0 || t.split(/[ /;]/).includes(ip));
        switch (trimmed) {
          case "INTERFACE_ADDRESS":
          case "ADDRESS_OVERLAP":
            if (matchAddress()) hits.push(n);
            else if (hint.related && /\baddress /.test(t) && t.split(/[ /;]/).includes(hint.related.split("/")[0].toLowerCase())) related.push(n);
            break;
          case "IP_FORWARDING":
          case "IPV6_FORWARDING": {
            const addr = /\baddress ([\da-f.:]+)/.exec(t);
            if (addr && addr[1].includes(":") === (trimmed === "IPV6_FORWARDING") || /^(?:ip|ipv6) route |^router (?:ospf|bgp) |\bstatic route /.test(t)) related.push(n);
            break;
          }
          case "VRF_UNDEFINED":
          case "VRF_BINDING":
            if (/\bvrf |\brouting-instances /.test(t)) hits.push(n);
            break;
          case "ACL_UNDEFINED":
          case "ACL_BINDING":
            if (/^ip access-group /.test(t) && (!value || t.endsWith(" " + value))) hits.push(n);
            break;
          case "ACL":
          case "ACL_ADDRESS":
          case "ACL_PORT":
          case "PREFIX_LIST":
          case "PREFIX_RANGE":
            if (/\b(?:permit|deny)\b/.test(t)) hits.push(n);
            break;
          case "RULE_ID":
            if (/^route-map |\b(?:permit|deny)\b/.test(t)) hits.push(n);
            break;
          case "PREFIX_LIST_UNDEFINED":
          case "POLICY_AF":
            if (/\b(?:match ip address|from) prefix-list /.test(t)) hits.push(n);
            break;
          case "POLICY":
            if (value === "action" ? /^route-map |\bthen (?:accept|reject)\b/.test(t) : value && t.includes(" " + value + " ")) hits.push(n);
            break;
          case "POLICY_ACTION":
            if (/\b(?:metric|local-preference) /.test(t) && (!value || t.includes(" " + value))) hits.push(n);
            break;
          case "PEER_POLICY_UNRESOLVED":
            if (/\b(?:match ip address|from) prefix-list /.test(t)) related.push(n);
            if (/\broute-map /.test(t) && t.endsWith(" " + value) || (value === "in" ? /\bimport / : /\bexport /).test(t)) hits.push(n);
            break;
          case "BGP_REMOTE_AS":
            if (/\b(?:remote-as|peer-as) /.test(t)) hits.push(n);
            break;
          case "BGP_UPDATE_SOURCE":
            if (/\b(?:update-source|local-address) /.test(t)) hits.push(n);
            break;
          case "BGP_LINK":
          case "BGP_DUPLICATE":
          case "BGP_REACHABILITY":
          case "BGP_PEER":
            if (value === "in" || value === "out") {
              if (/\broute-map /.test(t) && t.endsWith(" " + value) || (value === "in" ? /\bimport / : /\bexport /).test(t)) hits.push(n);
            } else if (value) {
              if (t.split(" ").includes(value)) hits.push(n);
            } else {
              const member = /\bneighbor ([^\s;{]+)(?:\s+(?:remote-as|peer-as|peer[ -]group)\b|\s*[;{]?\s*$)/.exec(t);
              if (member && "ip" in ref && typeof ref.ip === "string" && member[1] === ref.ip.toLowerCase()) hits.push(n);
            }
            break;
          case "BGP":
          case "OSPF":
            if (value === "asn" ? /^router bgp |\bautonomous-system /.test(t) : value && t.split(" ").includes(value)) hits.push(n);
            break;
          case "OSPF_ID":
          case "BGP_ID":
            if (/\brouter-id /.test(t)) hits.push(n);
            break;
          case "BGP_PATHS":
            if (/\bmaximum-paths /.test(t)) hits.push(n);
            break;
          case "BGP_DISTANCE":
            if (/^distance (?:bgp |\d)/.test(t)) hits.push(n);
            else if (/^router bgp /.test(t)) related.push(n);
            break;
          case "BGP_ASN":
            if (/^router bgp |\bautonomous-system /.test(t)) hits.push(n);
            break;
          case "BGP_NETWORK":
          case "OSPF_NETWORK":
          case "OSPF_NO_MATCH":
          case "OSPF_CONFLICT":
            if (/^network /.test(t) && (!ip || t.split(/[ /]/)[1] === ip)) hits.push(n);
            break;
          case "OSPF_PROCESS":
          case "OSPF_INTERFACE":
            if (value === "passive" ? /\bpassive\b/.test(t) : /\bospf |\bpassive-interface /.test(t)) hits.push(n);
            break;
          case "ROUTE_PREFERENCE":
            if (/^router (?:ospf|bgp) /.test(t)) hits.push(n);
            break;
          case "STATIC_ROUTE":
          case "ROUTE_PREFIX":
          case "ROUTE_DISTANCE":
          case "ROUTE_TAG":
          case "ROUTE_EGRESS":
          case "STATIC_ECMP_TAG":
          case "STATIC_ECMP_MODE":
          case "STATIC_PROTOCOL_PREFERENCE":
          case "NEXT_HOP_FAMILY":
          case "NEXT_HOP_SCOPE":
          case "NEXT_HOP_LINK_LOCAL":
          case "NEXT_HOP_LOCAL":
          case "NEXT_HOP_UNRESOLVED":
          case "MULTIPATH_PREFERENCE":
            if (/^(?:ip|ipv6) route |\b(?:static route|next-hop) /.test(t)) hits.push(n);
            break;
        }
      }
    }
    if (!hits.length && !related.length) return fallback.length === 1 ? { lines: fallback, primaryLine: fallback[0] } : { lines: fallback };
    const primaryLine = hits.at(-1) ?? related[0];
    const lines = [.../* @__PURE__ */ new Set([primaryLine, ...hits.slice(-64), ...related.slice(0, 63)])].sort((a, b) => a - b);
    return { lines, primaryLine };
  };
}

// src/routing/preferences.ts
var supportsDistance = (os) => os !== "junos";
function defaults(os) {
  if (os === "junos") return [170, 170, 170];
  if (os === "eos") return [200, 200, 200];
  if (os === "nxos") return [20, 200, 220];
  return [20, 200, 200];
}
var bgpDistance = (m) => m.bgp?.distance ?? defaults(m.os);
var ospf = (os) => os === "junos" ? [10, 150] : [110, 110];
function ordered(rules) {
  const groups2 = /* @__PURE__ */ new Map();
  for (const r of rules.toSorted((a, b) => a.seq - b.seq)) {
    const group = groups2.get(r.name) ?? [];
    group.push(r);
    groups2.set(r.name, group);
  }
  return groups2;
}
function imports(model) {
  const policies = ordered(model.policies);
  const prefixes = ordered(model.prefixes);
  const peers = [/* @__PURE__ */ new Set(), /* @__PURE__ */ new Set()];
  const bgp = model.bgp;
  for (const peer of bgp?.peers ?? []) {
    if (!peer.shutdown) peers[peer.remoteAs === bgp.asn ? 1 : 0].add(peer.in);
  }
  let budget = 2e5;
  function permits(name, p) {
    const list = prefixes.get(name);
    if (!list) return true;
    for (const rule of list) {
      if (--budget < 0) return true;
      const base2 = prefix(rule.prefix);
      if (!base2 || base2.bits !== 32) return true;
      const min = rule.ge ?? base2.length;
      const max = rule.le ?? (rule.ge === void 0 ? base2.length : base2.bits);
      if (base2.first <= p.first && p.last <= base2.last && p.length >= min && p.length <= max) return rule.action === "permit";
    }
    return false;
  }
  return (kind2, p) => {
    for (const name of peers[kind2]) {
      if (!name || --budget < 0) return true;
      const terms = policies.get(name);
      if (!terms) return true;
      for (const term of terms) {
        if (--budget < 0) return true;
        if (term.prefixList) {
          if (!p) {
            if (term.action === "permit") return true;
            continue;
          }
          const matches = permits(term.prefixList, p);
          if (budget < 0) return true;
          if (!matches) continue;
        }
        if (term.action === "permit") return true;
        break;
      }
    }
    return false;
  };
}
function validatePreferences(model, target, issue) {
  const b = model.bgp, o = model.ospf;
  if (b?.distance?.some((d) => !Number.isInteger(d) || d < 1 || d > 255)) {
    issue("BGP_DISTANCE", "BGP administrative distances must be whole numbers from 1 to 255.", b);
  }
  if (model.os === target || !b && !o) return;
  const sourceBgp = bgpDistance(model);
  const destBgp = supportsDistance(model.os) && supportsDistance(target) ? sourceBgp : defaults(target);
  if (b?.distance && b.distance.some((d, i) => d !== destBgp[i])) {
    issue("BGP_DISTANCE", "The target profile cannot reproduce the explicit BGP route preferences. Verify the protocol distances before migration.", b);
  }
  const sourceOspf = ospf(model.os), destOspf = ospf(target);
  if (sourceBgp.every((d, i) => d === destBgp[i]) && sourceOspf[0] === destOspf[0]) return;
  const mayImport = imports(model);
  const changed = (a, b2, c, d) => Math.sign(a - b2) !== Math.sign(c - d);
  if (o && b && [0, 1].some((k) => sourceOspf.some((d, i) => changed(d, sourceBgp[k], destOspf[i], destBgp[k])) && mayImport(k))) {
    issue(
      "ROUTE_PREFERENCE",
      "The relative order of OSPF and imported BGP routes can change. Resolve protocol preferences before migration.",
      { lines: [...o.lines.slice(0, 16), ...b.lines.slice(0, 16)] }
    );
  }
  for (const route of model.routes) {
    if (route.vrf || route.distance === void 0 || route.prefix.includes(":")) continue;
    const p = prefix(route.prefix);
    if (!p) continue;
    const distance = route.distance;
    const conflict = (a, d) => changed(distance, a, distance, d);
    if (o && sourceOspf.some((d, i) => conflict(d, destOspf[i])) || b && [0, 1].some((k) => conflict(sourceBgp[k], destBgp[k]) && mayImport(k, p))) {
      issue("STATIC_PROTOCOL_PREFERENCE", "An explicit static distance changes rank against a possible dynamic route. Verify the primary and backup paths.", route);
    }
  }
}

// src/routing/index.ts
var integer = (n, lo, hi) => Number.isInteger(n) && n >= lo && n <= hi;
var validName2 = (s) => /^[A-Za-z0-9_.:@-]{1,128}$/.test(s);
var label = (s) => validName2(s) ? s : "[invalid identifier]";
var defaultVrf = (name) => name ?? "";
var mergeLines = (...refs) => ({ lines: [...new Set(refs.flatMap((r) => r.lines.slice(0, 32)))].sort((a, b) => a - b) });
var asn = (s) => /^\d{1,10}$/.test(s) && integer(+s, 1, 4294967294);
var validRouterId = (s) => {
  const id = address(s);
  return id?.bits === 32 && id.value !== 0n;
};
function network(s) {
  const p = prefix(s);
  return p && p.first === p.value ? p : void 0;
}
var linkLocal = (ip) => ip.bits === 128 && ip.value >> 118n === 0x3fan;
function connected(model, issue) {
  const tables = /* @__PURE__ */ new Map();
  const locals = /* @__PURE__ */ new Set();
  const families = /* @__PURE__ */ new Map();
  const key2 = (p, vrf, scope) => defaultVrf(vrf) + "/" + p.bits + (linkLocal(p) ? "/" + scope : "");
  for (const port of model.ports) {
    for (const cidr of port.addresses) {
      const p = prefix(cidr);
      if (!p || !usable(p) || !endpoint(p, p)) {
        issue("INTERFACE_ADDRESS", "Check the interface address, prefix length and host bits.", port, "error", { value: cidr });
        continue;
      }
      const table2 = key2(p, port.vrf, port.name);
      const family = families.get(port) ?? /* @__PURE__ */ new Set();
      family.add(p.bits);
      families.set(port, family);
      const links = tables.get(table2) ?? [];
      links.push({ subnet: p, port, cidr });
      tables.set(table2, links);
      locals.add(table2 + "/" + p.value);
    }
  }
  for (const links of tables.values()) {
    links.sort((a, b) => a.subnet.first < b.subnet.first ? -1 : a.subnet.first > b.subnet.first ? 1 : 0);
    let active;
    for (const link of links) {
      if (active && link.subnet.first <= active.subnet.last) {
        issue("ADDRESS_OVERLAP", "Overlapping interface prefixes in one routing table. Verify the prefix lengths and VRF membership.", mergeLines(active.port, link.port), "error", { value: link.cidr, related: active.cidr });
      }
      if (!active || link.subnet.last > active.subnet.last) active = link;
    }
  }
  function lookup(ip, vrf) {
    const links = tables.get(key2(ip, vrf)) ?? [];
    let start = 0, end = links.length;
    while (start < end) {
      const middle = Math.floor((start + end) / 2);
      if (links[middle].subnet.first <= ip.value) start = middle + 1;
      else end = middle;
    }
    const link = links[start - 1];
    if (link && ip.value <= link.subnet.last) return link;
  }
  return {
    lookup,
    isLocal: (ip, vrf, scope) => locals.has(key2(ip, vrf, scope) + "/" + ip.value),
    supports: (port, bits3) => !!families.get(port)?.has(bits3)
  };
}
function validateTables(model, options2, links, issue) {
  const vrfs = /* @__PURE__ */ new Set();
  for (const vrf of model.vrfs) {
    if (!validName2(vrf.name) || vrfs.has(vrf.name)) issue("VRF_NAME", "VRF name is invalid or duplicated. Resolve the routing-table identity.", vrf);
    vrfs.add(vrf.name);
  }
  for (const ref of [...model.ports, ...model.routes]) {
    if (ref.vrf !== void 0 && !vrfs.has(ref.vrf)) issue("VRF_UNDEFINED", "Define VRF " + label(ref.vrf) + " before using it. Global fallback is disabled.", ref);
  }
  const global = (entry) => model.os !== "eos" || !entry.vrf;
  const transit = (p) => global(p) && !["management", "loopback"].includes(p.kind);
  const v4Intent = model.routes.find((r) => global(r) && !r.prefix.includes(":")) ?? model.bgp ?? model.ospf ?? model.ports.find((p) => transit(p) && p.addresses.some((a) => !a.includes(":")));
  const v6Intent = model.routes.find((r) => global(r) && r.prefix.includes(":")) ?? model.ports.find((p) => transit(p) && p.addresses.some((a) => a.includes(":")));
  if (v4Intent && (model.ipRouting === false || model.os === "eos" && !model.ipRouting)) {
    issue("IP_FORWARDING", "IPv4 routing is disabled or missing on the source. Verify the forwarding state before conversion.", v4Intent);
  }
  if (v6Intent && (model.ipv6Routing === false || ["eos", "ios", "iosxe"].includes(model.os) && !model.ipv6Routing)) {
    issue("IPV6_FORWARDING", "IPv6 forwarding is disabled or missing on the source. Verify the forwarding state before conversion.", v6Intent);
  }
  const crossesJunos = model.os === "junos" !== (options2.target === "junos");
  validatePreferences(model, options2.target, issue);
  const destinations = /* @__PURE__ */ new Map();
  const eosPaths = /* @__PURE__ */ new Map();
  const exits = new Map(model.ports.map((p) => [p.name, p]));
  for (const route of model.routes) {
    const p = network(route.prefix);
    const hop = address(route.nextHop);
    if (!p) issue("ROUTE_PREFIX", "Static route destination must be an aligned IPv4 or IPv6 network prefix.", route);
    if (route.distance !== void 0 && !integer(route.distance, 1, 254)) issue("ROUTE_DISTANCE", "Static route preference is outside the portable range 1–254.", route);
    if (route.tag !== void 0 && !integer(route.tag, 0, 4294967295)) issue("ROUTE_TAG", "Check the unsigned 32-bit static route tag.", route);
    const key2 = defaultVrf(route.vrf) + "|" + prefixKey(route.prefix);
    if (model.os === "eos" || options2.target === "eos") {
      const tier = key2 + "|" + (route.distance ?? 1);
      const other = eosPaths.get(tier);
      if (!other) eosPaths.set(tier, route);
      else if ((other.tag ?? 0) !== (route.tag ?? 0)) {
        issue("STATIC_ECMP_TAG", "EOS uses a shared tag for all equal-cost paths. Resolve conflicting route tags before conversion.", mergeLines(other, route));
      }
    }
    if (crossesJunos && p && (route.distance === void 0 || route.distance <= 5)) {
      const group = destinations.get(key2) ?? {};
      const other = route.distance === void 0 ? group.nearDefault : group.implicit;
      if (other) issue("MULTIPATH_PREFERENCE", "The static default changes between 1 and 5. Set explicit preferences to preserve the order and ties of these paths.", mergeLines(other, route));
      if (route.distance === void 0) group.implicit ??= route;
      else group.nearDefault ??= route;
      destinations.set(key2, group);
    }
    if (route.egress !== void 0) {
      const port = exits.get(route.egress);
      const discard = /^null0$/i.test(route.egress);
      if (discard ? !!route.nextHop : !port || port.shutdown || port.vrf !== route.vrf || port.kind === "loopback" || port.kind === "management" || !p || !links.supports(port, p.bits)) {
        issue("ROUTE_EGRESS", "Select an enabled egress in this VRF and address family. A discard route cannot also have a gateway.", route);
        continue;
      }
      if (route.nextHop === "") continue;
    }
    if (!hop || !usable(hop) || p && p.bits !== hop.bits) {
      issue("NEXT_HOP_FAMILY", "Supply a unicast next hop in the destination address family.", route);
      continue;
    }
    if (linkLocal(hop)) {
      if (!route.egress || hop.value >> 64n !== 0xfe80000000000000n) {
        issue("NEXT_HOP_SCOPE", "An IPv6 link-local gateway must be in fe80::/64 and have an explicit outgoing interface.", route);
      } else if (links.isLocal(hop, route.vrf, route.egress)) {
        issue("NEXT_HOP_LOCAL", "The gateway is the local link-local address on this egress. Specify the peer address.", route);
      } else {
        issue("NEXT_HOP_LINK_LOCAL", "Verify the IPv6 neighbor and its link-local address on the mapped outgoing interface.", route, "info");
      }
      continue;
    }
    const link = links.lookup(hop, route.vrf);
    if (links.isLocal(hop, route.vrf)) {
      issue("NEXT_HOP_LOCAL", "Next hop is a local address in this VRF. Specify the peer address.", route);
    } else if (!link || link.port.shutdown || !endpoint(hop, link.subnet) || link.port.kind === "loopback" || route.egress !== void 0 && route.egress !== link.port.name) {
      issue("NEXT_HOP_UNRESOLVED", "No active directly connected peer resolves this next hop in its VRF. Supply the link or verify recursive routing separately.", route);
    }
  }
  if (model.os === "junos" && options2.target !== "junos" && model.staticEcmp !== "per-flow") {
    const ecmp = equalCostPaths(model);
    if (ecmp) issue("STATIC_ECMP_MODE", "Junos selects a single forwarding path by default. Verify the installed paths and supply an equivalent static forwarding policy before translating to load sharing.", ecmp);
  }
}
function equalCostPaths(model) {
  const groups2 = /* @__PURE__ */ new Map();
  for (const route of model.routes) {
    const distance = route.distance ?? (model.os === "junos" ? 5 : 1);
    const key2 = [defaultVrf(route.vrf), prefixKey(route.prefix), distance].join("|");
    const first = groups2.get(key2);
    if (!first) groups2.set(key2, route);
    else if (hostKey(first.nextHop) !== hostKey(route.nextHop) || first.egress !== route.egress) return mergeLines(first, route);
  }
}
function validateFilters(model, issue) {
  for (const rules of [model.prefixes, model.policies, model.acls]) {
    const seen = /* @__PURE__ */ new Set();
    for (const rule of rules) {
      const key2 = rule.name + "/" + rule.seq;
      if (!validName2(rule.name) || !integer(rule.seq, 0, 4294967295) || seen.has(key2)) {
        issue("RULE_ID", "Invalid filter identifier or repeated rule sequence. Resolve the effective order before conversion.", rule);
      }
      seen.add(key2);
    }
  }
  const acls = new Set(model.acls.map((a) => a.name));
  for (const port of model.ports) {
    for (const [direction, name] of [["ingress", port.aclIn], ["egress", port.aclOut]]) {
      if (name !== void 0 && !acls.has(name)) issue("ACL_UNDEFINED", "Missing " + direction + " ACL " + label(name) + ". Restore its ordered rules before activating the interface.", port, "error", { value: direction === "ingress" ? "in" : "out" });
    }
  }
  for (const rule of model.acls) {
    const protocol = rule.protocol.toLowerCase();
    if ([rule.src, rule.dst].some((s) => s !== "any" && network(s)?.bits !== 32)) {
      issue("ACL_ADDRESS", "ACL endpoint needs an aligned IPv4 prefix or any. Non-contiguous wildcards require manual review.", rule);
    }
    if (rule.port !== void 0 && (!["tcp", "udp"].includes(protocol) || !/^\d{1,5}$/.test(rule.port) || !integer(+rule.port, 0, 65535))) {
      issue("ACL_PORT", "Match a numeric destination port with TCP or UDP. Resolve service aliases before translation.", rule);
    }
  }
  const lists = /* @__PURE__ */ new Set();
  const ipv6 = /* @__PURE__ */ new Set();
  for (const rule of model.prefixes) {
    lists.add(rule.name);
    const p = network(rule.prefix);
    if (p?.bits === 128) ipv6.add(rule.name);
    if (!p || rule.ge !== void 0 && !integer(rule.ge, p.length + 1, p.bits) || rule.le !== void 0 && !integer(rule.le, rule.ge ?? p.length + 1, p.bits)) {
      issue("PREFIX_RANGE", "Check network alignment and the ge/le length bounds of prefix list " + label(rule.name) + ".", rule);
    }
  }
  const policies = /* @__PURE__ */ new Set();
  const missing = /* @__PURE__ */ new Map();
  for (const rule of model.policies) {
    policies.add(rule.name);
    if (rule.prefixList !== void 0 && !lists.has(rule.prefixList)) {
      missing.set(rule.name, { name: rule.prefixList, ref: rule });
      issue("PREFIX_LIST_UNDEFINED", "Policy " + label(rule.name) + " references missing prefix list " + label(rule.prefixList) + ". Restore the list or remove the entire dependency.", rule);
    }
    if (rule.prefixList !== void 0 && ipv6.has(rule.prefixList)) {
      issue("POLICY_AF", "An IPv4 route policy cannot reference an IPv6 prefix list. Review the address family and policy binding.", rule);
    }
    for (const n of [rule.metric, rule.localPref]) {
      if (n !== void 0 && !integer(n, 0, 4294967295))
        issue("POLICY_ACTION", "Route policy metric or local preference is outside the supported range.", rule, "error", { value: String(n) });
    }
  }
  for (const peer of model.bgp?.peers ?? []) {
    for (const dir of ["in", "out"]) {
      const name = peer[dir];
      if (name === void 0) continue;
      const absent = missing.get(name);
      if (!policies.has(name) || absent) {
        const suffix = absent ? " depends on missing prefix list " + label(absent.name) : " is undefined";
        issue("PEER_POLICY_UNRESOLVED", "Neighbor " + label(peer.ip) + " " + dir + " policy " + label(name) + suffix + ". Restore the complete policy before export.", absent ? mergeLines(absent.ref, peer) : peer, "error", { value: dir });
      }
    }
  }
}
function validateBgp(model, links, issue) {
  const bgp = model.bgp;
  if (!bgp) return;
  if (!asn(bgp.asn)) issue("BGP_ASN", "Local BGP AS must be a valid decimal AS number.", bgp);
  if (bgp.routerId !== void 0 && !validRouterId(bgp.routerId)) issue("BGP_ID", "BGP router ID must be a nonzero IPv4 identifier.", bgp);
  if (bgp.maximumPaths !== void 0 && !integer(bgp.maximumPaths, 1, 65535) || bgp.ecmpLimit !== void 0 && !integer(bgp.ecmpLimit, bgp.maximumPaths ?? 1, 65535)) {
    issue("BGP_PATHS", "Invalid BGP path or ECMP limit.", bgp);
  }
  for (const value of bgp.networks) if (network(value)?.bits !== 32)
    issue("BGP_NETWORK", "Only aligned IPv4 unicast BGP network statements are modeled.", bgp, "error", { value });
  const peers = /* @__PURE__ */ new Set();
  const ports = new Map(model.ports.map((p) => [p.name, p]));
  for (const peer of bgp.peers) {
    const remote = address(peer.ip);
    if (!remote || remote.bits !== 32 || !usable(remote) || links.isLocal(remote)) {
      issue("BGP_PEER", "Specify a distinct IPv4 unicast neighbor. Other address families require manual policy review.", peer);
    } else {
      const link = links.lookup(remote);
      if (link && (!endpoint(remote, link.subnet) || link.port.shutdown) && !peer.shutdown) {
        issue("BGP_LINK", "Active neighbor has an unusable endpoint or disabled connected link.", peer);
      } else if (!link && !peer.shutdown) {
        issue("BGP_REACHABILITY", "Verify the route and return path to the non-connected neighbor in the lab.", peer, "info");
      }
    }
    if (!asn(peer.remoteAs)) issue("BGP_REMOTE_AS", "Resolve the remote AS, including any peer group inheritance.", peer);
    if (peers.has(peer.ip)) issue("BGP_DUPLICATE", "Multiple definitions of one peer remain unresolved.", peer);
    peers.add(peer.ip);
    if (peer.updateSource !== void 0) {
      const local = address(peer.updateSource);
      const port = ports.get(peer.updateSource);
      if (local ? local.bits !== 32 || !links.isLocal(local) || links.lookup(local)?.port.shutdown : !port || port.vrf !== void 0 || port.shutdown || !links.supports(port, 32)) {
        issue("BGP_UPDATE_SOURCE", "Resolve the BGP update source to an active local IPv4 interface in the default routing table.", peer);
      }
    }
  }
}
function ospfMembership(model, issue) {
  const result = /* @__PURE__ */ new Map();
  const selectors = /* @__PURE__ */ new Map();
  const ospf2 = model.ospf;
  if (ospf2) {
    if (ospf2.routerId !== void 0 && !validRouterId(ospf2.routerId)) issue?.("OSPF_ID", "OSPF router ID must be a nonzero IPv4 identifier.", ospf2);
    for (const net of ospf2.networks) {
      const p = prefix(net.prefix);
      const area = areaNumber(net.area);
      if (!p || p.bits !== 32 || area === void 0) {
        issue?.("OSPF_NETWORK", "Check the IPv4 network selector and 32-bit OSPF area ID.", ospf2, "error", { value: net.prefix });
        continue;
      }
      const key2 = p.first + "/" + p.length;
      if (selectors.has(key2) && selectors.get(key2)?.area !== area) issue?.("OSPF_CONFLICT", "One OSPF network selector maps to conflicting areas.", ospf2, "error", { value: net.prefix });
      selectors.set(key2, { area, matched: false, prefix: net.prefix });
    }
  }
  for (const port of model.ports) {
    const areas = /* @__PURE__ */ new Set();
    if (port.ospfArea !== void 0) {
      const id = areaNumber(port.ospfArea);
      if (id === void 0 || port.vrf !== void 0 || !port.addresses.some((a) => prefix(a)?.bits === 32)) {
        issue?.("OSPF_INTERFACE", "OSPF requires a valid area and an IPv4 address in the modeled default routing table.", port);
      } else areas.add(id);
    }
    if (selectors.size && port.vrf === void 0) {
      for (const cidr of port.addresses) {
        const p = prefix(cidr);
        if (p?.bits !== 32) continue;
        for (let len = 32; len >= 0; len--) {
          const shift = BigInt(32 - len);
          const selector = selectors.get((p.value >> shift << shift) + "/" + len);
          if (selector) {
            selector.matched = true;
            areas.add(selector.area);
          }
        }
      }
    }
    if (areas.size > 1) issue?.("OSPF_CONFLICT", "Conflicting OSPF areas match an interface. Resolve the effective area explicitly.", port);
    if (areas.size && !ospf2) issue?.("OSPF_PROCESS", "An interface belongs to an OSPF area without a defined routing process.", port);
    if (areas.size === 1) result.set(port.name, [...areas][0]);
  }
  if (ospf2) {
    for (const selector of selectors.values()) if (!selector.matched)
      issue?.("OSPF_NO_MATCH", "An OSPF selector matches no imported link. Supply the missing interface or resolve the inactive selector.", ospf2, "error", { value: selector.prefix });
  }
  return result;
}
function validateRouting(model, options2, findings, statements2 = []) {
  const locate = locator(statements2);
  let count = 0;
  const overflow = /* @__PURE__ */ new Map();
  const issue = (code, message, ref, severity = "error", hint) => {
    const position = locate(code, ref, hint);
    if (++count <= 500) {
      findings.push({ code, message, ...position, severity });
      return;
    }
    const key2 = severity + " " + code;
    const group = overflow.get(key2) ?? { message, severity, lines: /* @__PURE__ */ new Set() };
    if (group.message !== message) group.message = "Additional " + code + " findings. Review the affected settings and dependencies.";
    for (const line of position.lines) group.lines.add(line);
    overflow.set(key2, group);
  };
  const links = connected(model, issue);
  validateTables(model, options2, links, issue);
  validateFilters(model, issue);
  validateBgp(model, links, issue);
  const members = ospfMembership(model, issue);
  for (const port of model.ports) {
    const area = members.get(port.name);
    if (area !== void 0 && port.ospfArea === void 0) port.ospfArea = String(area);
  }
  if (overflow.size) {
    const severity = [...overflow.values()].some((g) => g.severity === "error") ? "error" : "info";
    findings.push({
      code: "ROUTING_LIMIT",
      severity,
      lines: [],
      message: "More than 500 routing findings. Additional findings are grouped by type and source line. Review the groups and rerun the checks."
    });
    for (const [key2, group] of overflow) {
      const lines = [...group.lines].sort((a, b) => a - b);
      for (let i = 0; i < Math.max(1, lines.length); i += 128)
        findings.push({ code: key2.split(" ")[1], message: group.message, severity: group.severity, lines: lines.slice(i, i + 128) });
    }
  }
}
function facts(model, target, omittedLabels, issue) {
  const all = /* @__PURE__ */ new Map();
  function record2(kind2, key2, ref, value) {
    const id = kind2 + "|" + key2;
    let fact = all.get(id);
    if (!fact) {
      fact = { kind: kind2, entries: [] };
      all.set(id, fact);
    }
    fact.entries.push({ ref, value: JSON.stringify(value) });
  }
  const areas = ospfMembership(model, issue);
  for (const vrf of model.vrfs) record2("VRF", vrf.name, vrf, vrf.name);
  for (const p of model.ports) {
    if (p.vrf !== void 0) record2("VRF_BINDING", p.name, p, p.vrf);
    if (p.aclIn || p.aclOut) record2("ACL_BINDING", p.name, p, [p.aclIn, p.aclOut]);
    if (areas.has(p.name)) record2("OSPF_INTERFACE", p.name, p, [areas.get(p.name), !!p.passive]);
  }
  for (const r of model.routes) {
    const key2 = [defaultVrf(r.vrf), prefixKey(r.prefix), hostKey(r.nextHop)].join("|");
    const label2 = r.lines.some((n) => omittedLabels.has(n)) ? void 0 : r.label;
    record2("STATIC_ROUTE", key2, r, [r.distance ?? (target === "junos" ? 5 : 1), r.egress, r.tag, label2]);
  }
  for (const rule of model.acls.toSorted((a, b) => a.seq - b.seq)) {
    const selector = (s) => s === "any" ? "32:0/0" : prefixKey(s);
    record2("ACL", rule.name, rule, [rule.action, rule.protocol.toLowerCase(), selector(rule.src), selector(rule.dst), rule.port]);
  }
  for (const rule of model.prefixes.toSorted((a, b) => a.seq - b.seq)) {
    record2("PREFIX_LIST", rule.name, rule, [rule.action, prefixKey(rule.prefix), rule.ge, rule.le]);
  }
  for (const rule of model.policies.toSorted((a, b) => a.seq - b.seq)) {
    record2("POLICY", rule.name, rule, [rule.action, rule.prefixList, rule.localPref, rule.metric]);
  }
  if (model.ospf) {
    record2("OSPF", "global", model.ospf, [model.ospf.routerId, !!model.ospf.redistributeConnected]);
  }
  if (model.bgp) {
    const b = model.bgp;
    record2("BGP", "global", b, [b.asn, b.routerId, b.maximumPaths, b.networks.map(prefixKey).sort(), b.ecmpLimit ?? b.maximumPaths]);
    const sources = /* @__PURE__ */ new Map();
    for (const port of model.ports) {
      if (port.vrf !== void 0 || port.shutdown) continue;
      const v43 = port.addresses.filter((s) => prefix(s)?.bits === 32);
      if (v43.length === 1) sources.set(port.name, v43[0].split("/")[0]);
    }
    for (const peer of b.peers) {
      const local = peer.updateSource;
      record2("BGP_PEER", hostKey(peer.ip), peer, [peer.remoteAs, peer.in, peer.out, local && (sources.get(local) ?? local), peer.community, !!peer.shutdown]);
    }
  }
  for (const fact of all.values()) if (fact.kind === "STATIC_ROUTE") {
    fact.entries.sort((a, b) => a.value < b.value ? -1 : a.value > b.value ? 1 : 0);
  }
  return all;
}
var guidance = {
  VRF: "Check the set of defined routing tables.",
  VRF_BINDING: "An interface changed routing tables. Restore VRF isolation.",
  STATIC_ROUTE: "Check the routing table, destination, next hop, egress, distance, tag and route name.",
  ACL_BINDING: "Restore the correct ingress and egress filters on the mapped port.",
  ACL: "Review ordered ACL actions, protocols, source and destination ranges and ports.",
  PREFIX_LIST: "Review the prefix list order, exact networks and accepted length bounds.",
  POLICY: "Check action order, prefix-list dependencies and changed BGP attributes.",
  OSPF: "Check the OSPF router ID and connected redistribution.",
  OSPF_INTERFACE: "Review OSPF area and passive state on the mapped port.",
  BGP: "Review the local AS, router ID, path limit and originated networks.",
  BGP_PEER: "Verify the peer, remote AS, import and export policies, community propagation, update source and admin state."
};
var fields = {
  ACL_BINDING: ["in", "out"],
  OSPF_INTERFACE: ["area", "passive"],
  POLICY: ["action", "prefix-list", "local-preference", "metric"],
  OSPF: ["router-id", "redistribute"],
  BGP: ["asn", "router-id", "maximum-paths", "network", "maximum-paths"],
  BGP_PEER: ["remote-as", "in", "out", "update-source", "send-community", "shutdown"]
};
function changedField(kind2, before, after) {
  if (!fields[kind2] || !before || !after) return;
  const a = JSON.parse(before), b = JSON.parse(after);
  const field2 = fields[kind2].find((_, i) => JSON.stringify(a[i]) !== JSON.stringify(b[i]));
  return { value: field2 };
}
function compareRouting(mapped, reparsed, findings, output = [], statements2 = []) {
  const locateSource = locator(statements2);
  const locateTarget = locator(output);
  function origin2(code, targetLines, hint) {
    const lines = /* @__PURE__ */ new Set();
    for (const n of targetLines) {
      for (const source2 of output[n - 1]?.lines.slice(0, 128) ?? []) {
        if (source2 > 0 && (!statements2.length || source2 <= statements2.length)) lines.add(source2);
      }
      if (lines.size >= 128) break;
    }
    return locateSource(code, { lines: [...lines] }, hint);
  }
  const targetIssue = (code, message, ref, _severity, hint) => {
    const target2 = locateTarget(code, ref, hint);
    const line = target2.primaryLine ?? target2.lines[0];
    const suffix = line ? " at output line " + line : "";
    findings.push({
      code: "TARGET_" + code,
      severity: "error",
      ...origin2(code, target2.lines, hint),
      targetLines: target2.lines,
      message: "Invalid target" + suffix + ". " + message
    });
  };
  validateFilters(reparsed, targetIssue);
  const omitted = new Set(findings.filter((f) => f.code === "ROUTE_LABEL_OMITTED" && f.severity === "warning" && mapped.os !== reparsed.os && ["frr", "junos"].includes(reparsed.os)).flatMap((f) => f.lines));
  const source = facts(mapped, reparsed.os, omitted);
  const target = facts(reparsed, reparsed.os, /* @__PURE__ */ new Set(), targetIssue);
  if (mapped.os === "eos" && reparsed.os === "eos") {
    const tables = new Map(reparsed.vrfs.map((v) => [v.name, v]));
    for (const v of mapped.vrfs) {
      const out = tables.get(v.name);
      if (out && (v.ipRouting !== out.ipRouting || v.ipv6Routing !== out.ipv6Routing)) {
        findings.push({
          severity: "error",
          code: "COMPARE_VRF_FORWARDING",
          lines: v.lines,
          message: "Check changes to IPv4 or IPv6 forwarding in the named routing table."
        });
      }
    }
  }
  if (mapped.os === "junos" || reparsed.os === "junos") {
    const ecmp = equalCostPaths(mapped);
    const mode2 = (m) => m.os === "junos" ? m.staticEcmp ?? "single" : "per-flow";
    if ((ecmp || mapped.staticEcmp === "per-flow") && mode2(mapped) !== mode2(reparsed)) {
      findings.push({
        severity: "error",
        code: "COMPARE_STATIC_ECMP",
        lines: mapped.staticEcmpLines ?? ecmp?.lines ?? [],
        message: "The installed static path selection would change. Check the forwarding-table load balancing policy."
      });
    }
  }
  if (mapped.bgp && reparsed.bgp && (mapped.bgp.distance || reparsed.bgp.distance || supportsDistance(mapped.os) && supportsDistance(reparsed.os))) {
    const actual = bgpDistance(reparsed);
    if (bgpDistance(mapped).some((d, i) => d !== actual[i])) {
      findings.push({
        severity: "error",
        code: "COMPARE_BGP_DISTANCE",
        ...locateSource("BGP_DISTANCE", mapped.bgp),
        message: "BGP route preferences changed. Preserve the external, internal and local administrative distances."
      });
    }
  }
  for (const key2 of /* @__PURE__ */ new Set([...source.keys(), ...target.keys()])) {
    const before = source.get(key2);
    const after = target.get(key2);
    const a = before?.entries ?? [], b = after?.entries ?? [];
    let i = 0;
    while (i < a.length && i < b.length && a[i].value === b[i].value) i++;
    if (i === a.length && i === b.length) continue;
    const kind2 = (before ?? after).kind;
    const message = !before ? "Unexpected target configuration." : !after ? "Target configuration missing." : "Target behavior changed.";
    const hint = changedField(kind2, a[i]?.value, b[i]?.value);
    const targetLines = b[i] ? locateTarget(kind2, b[i].ref, hint).lines : [];
    const refs = a[i] ? locateSource(kind2, a[i].ref, hint) : origin2(kind2, targetLines, hint);
    findings.push({
      code: "COMPARE_" + kind2,
      severity: "error",
      message: message + " " + guidance[kind2],
      ...refs,
      ...targetLines.length ? { targetLines } : {}
    });
  }
}

// src/trace.ts
function field(text) {
  const t = text.trim().toLowerCase();
  const ip = /^(?:ip|ipv6) address ([\da-f:.]+)(?:\/|\s|$)/.exec(t);
  if (ip) return "address " + ip[1];
  if (/^description /.test(t)) return "description";
  if (/^(no )?shut(?:down)?$/.test(t)) return "shutdown";
  if (/^ip access-group /.test(t)) return "filter " + t.split(" ").at(-1);
  if (/^(bgp |ospf )?router-id /.test(t)) return "router-id";
  const bgp = /^neighbor (\S+) (remote-as|route-map|send-community|update-source|shutdown|activate)\b/.exec(t);
  if (bgp) return bgp[1] + " " + bgp[2] + (bgp[2] === "route-map" ? " " + t.split(" ").at(-1) : "");
  const net = /^network ([\d.]+)(?:\/|\s|$)/.exec(t);
  if (net) return "network " + net[1];
}
function indexTrace(statements2, output, mappings) {
  const ports = new Map(mappings.map((p) => [p.source, p.target]));
  const byField = /* @__PURE__ */ new Set();
  const fields3 = statements2.map((s) => field(s.text));
  const reverse = output.map((o) => field(o.text));
  for (const [i, o] of output.entries()) {
    if (!reverse[i]) continue;
    for (const n of o.lines) if (fields3[n - 1] === reverse[i]) byField.add(n);
  }
  for (const [i, o] of output.entries()) {
    const relevant = o.lines.filter((n) => !byField.has(n) || fields3[n - 1] === reverse[i]);
    if (relevant.length) o.lines = relevant;
    for (const n of o.lines) {
      const s = statements2[n - 1];
      s.targets.push(i + 1);
      if (s.status === "transformed" && s.text.trim() === o.text.trim()) s.status = "preserved";
    }
  }
  for (const s of statements2) {
    if (s.status !== "preserved" && s.status !== "transformed") continue;
    const dst = s.object && ports.get(s.object);
    if (dst && /^interface\s/i.test(s.text.trim())) {
      s.reason = dst === s.object ? "Keep the logical interface " + dst + "." : "Map " + s.object + " to " + dst + " and carry over its settings.";
    } else if (fields3[s.line - 1]?.startsWith("address ") && s.targets.length) {
      s.reason = "Keep the host address and network prefix in the target notation.";
    } else if (!s.targets.length) {
      s.reason += " No separate target command. Check the effective value and platform default.";
    }
  }
}

// src/vendors/cisco-ios/index.ts
var cisco_ios_exports = {};
__export(cisco_ios_exports, {
  parse: () => parse,
  render: () => render
});

// src/vendors/cisco-ios/parse.ts
var address4 = /^(?:[0-9]{1,3}\.){3}[0-9]{1,3}$/;
var validV4 = (s) => address4.test(s) && s.split(".").every((n) => +n <= 255 && String(+n) === n);
var bits = (s) => s.split(".").reduce((n, b) => n << 8 | +b, 0);
var networkKey = (ip, length) => length === 0 ? 0 : ip >>> 32 - length;
var names = {
  gi: "GigabitEthernet",
  gig: "GigabitEthernet",
  gigabitethernet: "GigabitEthernet",
  te: "TenGigabitEthernet",
  tengigabitethernet: "TenGigabitEthernet",
  fa: "FastEthernet",
  fastethernet: "FastEthernet",
  ethernet: "Ethernet",
  et: "Ethernet",
  eth: "Ethernet",
  loopback: "Loopback",
  lo: "Loopback",
  bdi: "BDI",
  "port-channel": "Port-Channel",
  po: "Port-Channel",
  vlan: "Vlan",
  management: "Management",
  twentyfivegige: "TwentyFiveGigE",
  fortygigabitethernet: "FortyGigabitEthernet",
  hundredgige: "HundredGigE"
};
function portName(name) {
  const m = name.match(/^([a-z-]+)\s*(\d+(?:\/\d+)*(?:\.\d+)?)$/i);
  const base2 = m && Object.hasOwn(names, m[1].toLowerCase()) && names[m[1].toLowerCase()];
  return base2 && m ? base2 + m[2] : void 0;
}
function kind(name) {
  if (name.startsWith("Loopback")) return "loopback";
  if (name.startsWith("BDI")) return "bdi";
  if (name.startsWith("Vlan")) return "svi";
  if (name.startsWith("Management") || name === "GigabitEthernet0") return "management";
  if (name.includes(".")) return "subinterface";
  return name.startsWith("Port-Channel") ? "bundle" : "physical";
}
var services = new Map(Object.entries({
  ssh: "22",
  www: "80",
  https: "443",
  telnet: "23",
  domain: "53",
  smtp: "25",
  ntp: "123",
  bgp: "179",
  ftp: "21",
  "ftp-data": "20",
  snmp: "161",
  syslog: "514",
  pop3: "110",
  bootps: "67",
  bootpc: "68",
  tftp: "69",
  imap: "143",
  "snmptrap": "162",
  tacacs: "49",
  time: "37",
  echo: "7",
  daytime: "13",
  discard: "9",
  "netbios-ns": "137",
  "netbios-dgm": "138",
  "netbios-ss": "139",
  "isakmp": "500",
  "ldap": "389"
}));
function expandAlias(text) {
  return text.replace(/^int\s+/i, "interface ").replace(/^desc\s+/i, "description ").replace(/^(no )?(ip|ipv6)\s+add(?:r)?(?=\s|$)/i, "$1$2 address").replace(/^no sh$/i, "no shutdown");
}
function staticRoute(ctx, n, t) {
  const invalid2 = (reason) => ctx.issue(n, "IOS_STATIC_ROUTE", reason);
  const tokens = t.split(/\s+/);
  const v6 = tokens[0].toLowerCase() === "ipv6";
  let at = 2;
  const vrf = tokens[at]?.toLowerCase() === "vrf" ? tokens[++at] : void 0;
  if (vrf !== void 0) {
    if (!/^[\w.:-]+$/.test(vrf)) return invalid2("Check the static route VRF name.");
    at++;
  }
  const dest = tokens[at++];
  const prefix3 = v6 ? dest : dest + "/" + maskToLength(tokens[at++] ?? "");
  if (prefix(prefix3)?.bits !== (v6 ? 128 : 32)) return invalid2("Invalid route destination, address family or non-contiguous subnet mask.");
  const route = { prefix: prefix3, vrf, nextHop: "", lines: [n] };
  if (!address(tokens[at])) {
    let port = tokens[at++] ?? "";
    if (/^[a-z-]+$/i.test(port) && /^\d/.test(tokens[at])) port += tokens[at++];
    const name = /^null0$/i.test(port) ? "Null0" : portName(port);
    if (!name) return invalid2("Supply a numeric next hop or a supported outgoing interface.");
    route.egress = name;
  }
  const hop = address(tokens[at]);
  if (hop) {
    if (hop.bits !== (v6 ? 128 : 32) || route.egress === "Null0") return invalid2("The next-hop family or discard interface conflicts with this destination.");
    route.nextHop = tokens[at++];
  }
  if (/^\d+$/.test(tokens[at])) route.distance = Number(tokens[at++]);
  while (at < tokens.length) {
    const key2 = tokens[at++].toLowerCase(), value = tokens[at++];
    if (key2 === "name" && route.label === void 0 && value && /^[\w.:-]{1,32}$/.test(value)) route.label = value;
    else if (key2 === "tag" && route.tag === void 0 && /^\d+$/.test(value) && +value > 0 && +value <= 4294967295) route.tag = Number(value);
    else return invalid2("Review unsupported static route options. Object tracking, permanent routes and cross-VRF resolution cannot be dropped.");
  }
  if (route.egress && route.egress !== "Null0" && !route.nextHop)
    ctx.issue(n, "IOS_ON_LINK", "An interface-only static route relies on link-level neighbor resolution. Confirm the destination is reachable on the mapped segment.", "warning");
  ctx.model.routes.push(route);
  ctx.mark(n, "route " + prefix3);
}
function standardRule(body, name, header, n, next) {
  const match = body.match(/^(?:(\d+)\s+)?(permit|deny)\s+(any|host\s+[\d.]+|[\d.]+(?:\s+[\d.]+)?)$/i);
  if (!match) return;
  const [, seq, action, source] = match;
  const address3 = validV4(source) ? "host " + source : source;
  return aclRule((seq ?? next) + " " + action + " ip " + address3 + " any", name, header, n, next);
}
function aclRule(body, name, header, n, next) {
  const tokens = body.toLowerCase().split(/\s+/);
  let cursor = 0;
  const seq = /^\d+$/.test(tokens[0]) ? Number(tokens[cursor++]) : next;
  const action = tokens[cursor++], protocol = tokens[cursor++];
  if (!["permit", "deny"].includes(action) || !["ip", "tcp", "udp", "icmp", "gre", "ospf"].includes(protocol)) return;
  const endpoint5 = () => {
    let t = tokens[cursor++];
    if (t === "any") return t;
    if (t === "host") {
      t = tokens[cursor++];
      return validV4(t) ? t + "/32" : void 0;
    }
    if (!validV4(t)) return;
    const w = tokens[cursor++];
    if (!validV4(w)) return;
    const len = wildcardToLength(w);
    if (len < 0) return;
    const wildcard = w.split(".");
    const network2 = t.split(".").map((b, i) => Number(b) & ~Number(wildcard[i])).join(".");
    return network2 + "/" + len;
  };
  const src = endpoint5(), dst = endpoint5();
  if (!src || !dst) return;
  let port;
  if (tokens[cursor] === "eq" && ["tcp", "udp"].includes(protocol)) {
    const val = tokens[++cursor];
    port = services.get(val) ?? val;
    if (!/^\d+$/.test(port) || Number(port) > 65535) return;
    cursor++;
  }
  if (cursor !== tokens.length) return;
  return { name, seq, action, protocol, src, dst, port, lines: header === n ? [n] : [header, n] };
}
function attachOspf(ctx, ospf2, passiveAll, passive) {
  const selectors = /* @__PURE__ */ new Map();
  for (const net of ospf2.networks) {
    const [base2, len] = net.prefix.split("/");
    const bucket = selectors.get(+len) ?? /* @__PURE__ */ new Map();
    bucket.set(networkKey(bits(base2), +len), net.area);
    selectors.set(+len, bucket);
  }
  const participating = /* @__PURE__ */ new Set();
  for (const p of ctx.model.ports) {
    const ip = p.addresses.find((a) => !a.includes(":"))?.split("/")[0];
    if (ip && !p.vrf && !p.ospfArea) {
      const address3 = bits(ip);
      const matches = /* @__PURE__ */ new Set();
      for (const [len, bucket] of selectors) {
        const match = bucket.get(networkKey(address3, len));
        if (match !== void 0) matches.add(match);
      }
      if (matches.size > 1)
        ctx.issue(ospf2.lines[0], "IOS_OSPF_MATCH", "Overlapping OSPF network statements select different areas. Resolve the interface area explicitly.");
      if (matches.size) p.ospfArea = matches.values().next().value;
    }
    if (p.ospfArea) {
      participating.add(p.name);
      p.passive = passive.get(p.name)?.enabled ?? passiveAll;
      if (p.vrf) ctx.issue(p.lines[0], "IOS_OSPF_VRF", "This OSPF interface requires a separate routing context.");
    }
  }
  for (const [name, row] of passive) {
    if (!participating.has(name))
      ctx.issue(row.n, "IOS_OSPF_PORT", "The OSPF passive setting has no matching active OSPF interface.");
  }
}
function resolvePeers(ctx, bgp, drafts, groups2, defaultActive) {
  const used = new Set(ctx.model.policies.map((p) => p.name));
  const attached = /* @__PURE__ */ new Set();
  for (const p of drafts.values()) {
    if (p.in) used.add(p.in);
    if (p.out) used.add(p.out);
    if (p.group) attached.add(p.group);
  }
  const generated = /* @__PURE__ */ new Map();
  let counter = 0;
  function filtered(d, direction) {
    const filter = direction === "in" ? d.prefixIn : d.prefixOut;
    if (!filter) return d[direction];
    if (d[direction]) {
      ctx.issue(filter.line, "IOS_POLICY_CHAIN", "A neighbor has both a prefix filter and a route map in one direction. Preserve both conditions in a reviewed policy.");
      return d[direction];
    }
    let policy = generated.get(filter.name);
    if (!policy) {
      let name;
      do {
        name = "RS_PREFIX_" + ++counter;
      } while (used.has(name));
      policy = { name, action: "permit", seq: 10, prefixList: filter.name, lines: [] };
      generated.set(filter.name, policy);
      ctx.model.policies.push(policy);
    }
    if (policy.lines.at(-1) !== filter.line) policy.lines.push(filter.line);
    return policy.name;
  }
  for (const [ip, d] of drafts) {
    if (groups2.has(ip)) {
      if (validV4(ip) || d.group) ctx.issue(d.lines[0], "IOS_BGP_GROUP", "Nested or IPv4-named peer groups require explicit review.");
      if (!attached.has(ip)) ctx.issue(d.lines[0], "IOS_BGP_GROUP_EMPTY", "The peer group has no attached neighbors. Confirm the missing bindings.");
      continue;
    }
    const g = d.group && groups2.has(d.group) ? drafts.get(d.group) : void 0;
    const merged = { ...g, ...d };
    if (!validV4(ip) || !merged.remoteAs || d.group && !g) {
      ctx.issue(d.lines[0], "IOS_BGP_PEER", "BGP requires an IPv4 peer, resolved peer group and remote AS.");
      continue;
    }
    if (!(merged.active ?? defaultActive))
      ctx.issue(d.lines[0], "IOS_BGP_INACTIVE", "An inactive IPv4 address family cannot be converted to an enabled peer.");
    const { active, prefixIn, prefixOut, ...fields3 } = merged;
    bgp.peers.push({
      ...fields3,
      ip,
      remoteAs: merged.remoteAs,
      in: filtered(merged, "in"),
      out: filtered(merged, "out"),
      lines: [...g?.lines ?? [], ...d.lines]
    });
  }
}
function parse(ctx) {
  const model = ctx.model;
  let mode2 = "global";
  let port, service, policy, vrf;
  let acl = "", aclHeader = 0, standard = false, serviceIndent = 0, baseIndent = 0, defaultActive = true, passiveAll = false;
  const drafts = /* @__PURE__ */ new Map(), groups2 = /* @__PURE__ */ new Set();
  const passive = /* @__PURE__ */ new Map();
  const nextSeq = /* @__PURE__ */ new Map();
  const seenSeq = /* @__PURE__ */ new Set();
  const attempted = /* @__PURE__ */ new Set();
  const aclTypes = /* @__PURE__ */ new Map();
  const binding = /* @__PURE__ */ new Map();
  const primaryAddress = /* @__PURE__ */ new Map();
  let family = 0, ended = false;
  function requireClosedFamily() {
    if (family) ctx.issue(family, "IOS_TRUNCATED_AF", "Unclosed address-family. Supply the complete configuration including policy bindings and exit-address-family.");
    family = 0;
  }
  model.ipRouting = true;
  function addRule(r) {
    const key2 = r.name + "/" + r.seq;
    if (seenSeq.has(key2)) ctx.issue(r.lines.at(-1), "IOS_ACL_SEQUENCE", "ACL sequence collision. Resolve rule order before migration.");
    seenSeq.add(key2);
    nextSeq.set(r.name, Math.max(nextSeq.get(r.name) ?? 10, r.seq + 10));
    model.acls.push(r);
  }
  for (const { n, text, indent, skip } of ctx.lines) {
    if (skip || !text || /^[!#]/.test(text)) continue;
    const t = expandAlias(text);
    let m;
    const mark = (key2, why) => ctx.mark(n, key2, why);
    const tracked = (obj, key2) => {
      if (obj.lines.at(-1) !== n) obj.lines.push(n);
      mark(key2);
    };
    const block = (code, reason) => ctx.issue(n, "IOS_" + code, reason);
    if (ended) {
      block("TRAILING", "Additional commands after end may belong to a different configuration. Select one export.");
      continue;
    }
    if (/^end$/i.test(t)) {
      requireClosedFamily();
      ctx.omit(n, "End of Cisco configuration");
      mode2 = "global";
      ended = true;
      continue;
    }
    if (/^exit$/i.test(t)) {
      if (service) service = void 0;
      else if (family) family = 0;
      else mode2 = "global";
      ctx.omit(n, "Configuration mode boundary");
      continue;
    }
    const globalCommand = /^(?:hostname|version|license udi|boot-start-marker|boot-end-marker|boot system|service timestamps|interface|vrf definition|ip vrf (?!forwarding\b)|ip access-list|(?:ip|ipv6) (?:route|prefix-list|cef)|(?:no )?(?:ipv6 unicast-routing|ip routing)|access-list|route-map|router|mpls|l2vpn|pseudowire|class-map|policy-map|ptp|network-clock)\b/i;
    if (indent <= baseIndent && globalCommand.test(t)) {
      requireClosedFamily();
      mode2 = "global";
      service = void 0;
    }
    if (mode2 === "global") {
      baseIndent = indent;
      if (/^version\s+\d[\w.()-]*$/i.test(t)) ctx.omit(n, "Source release marker. Confirm the exact platform and version in the profile.");
      else if (/^license\s+udi\s+pid\s+[\w.+/-]+(?:\s+sn\s+[\w.-]+)?$/i.test(t))
        ctx.omit(n, "Source hardware identity withheld. Verify the target device and provision its licenses separately.", "setting");
      else if (/^(?:boot-(?:start|end)-marker|conf(?:igure)? t(?:erminal)?)$/i.test(t))
        ctx.omit(n, "Cisco configuration boundary");
      else if (/^boot system (?:flash|bootflash)(?::|\s+)[\w./:+-]+$/i.test(t))
        ctx.omit(n, "Source boot image omitted. Keep the verified boot image and boot order of the target.", "setting");
      else if (/^service timestamps (?:debug|log) (?:uptime|datetime(?: (?:msec|localtime|show-timezone|year))*)$/i.test(t))
        ctx.omit(n, "Source log timestamp format omitted. Verify time zone and log timestamps on the target.", "setting");
      else if (/^(?:ip|ipv6) cef$/i.test(t))
        ctx.omit(n, "Cisco Express Forwarding is platform-specific. Confirm forwarding and load sharing on the target.", "setting");
      else if (m = t.match(/^hostname\s+([\w.-]+)$/i)) {
        model.hostname = m[1];
        model.hostnameLines.push(n);
        mark("hostname");
      } else if (/^(no\s+)?ip routing$/i.test(t)) {
        model.ipRouting = !/^no/i.test(t);
        mark("IPv4 forwarding");
      } else if (/^(no\s+)?ipv6 unicast-routing$/i.test(t)) {
        model.ipv6Routing = !/^no/i.test(t);
        mark("IPv6 forwarding");
      } else if (m = t.match(/^interface\s+(.+)$/i)) {
        const name = portName(m[1]);
        if (!name) {
          block("PORT_NAME", "Unsupported Cisco interface type or range. Expand and map individual interfaces.");
          continue;
        }
        mode2 = "interface";
        port = getPort(model, name, n, kind(name));
        port.mode = "routed";
        mark(name);
      } else if (m = t.match(/^(?:vrf definition|ip vrf)\s+([\w.:-]+)$/i)) {
        mode2 = "vrf";
        vrf = model.vrfs.find((v) => v.name === m[1]) ?? { name: m[1], lines: [] };
        if (!model.vrfs.includes(vrf)) model.vrfs.push(vrf);
        tracked(vrf, "VRF " + vrf.name);
      } else if (/^(ip|ipv6)\s+route\b/i.test(t)) {
        staticRoute(ctx, n, t);
      } else if (m = t.match(/^ip access-list (extended|standard)\s+([\w.:-]+)$/i)) {
        mode2 = "acl";
        standard = m[1].toLowerCase() === "standard";
        acl = m[2];
        aclHeader = n;
        const prior = aclTypes.get(acl);
        if (prior && prior.standard !== standard) {
          block("ACL_TYPE", "Conflicting standard and extended ACL definitions share one identifier.");
          continue;
        }
        aclTypes.set(acl, { standard, line: n });
        mark("ACL " + acl, standard ? "Equivalent source-only IPv4 filter." : "Ordered IPv4 packet filter.");
      } else if (m = t.match(/^access-list\s+(\d+)\s+(.+)$/i)) {
        const number = +m[1];
        const isStandard = number >= 1 && number <= 99 || number >= 1300 && number <= 1999;
        if (!isStandard && !(number >= 100 && number <= 199 || number >= 2e3 && number <= 2699)) {
          block("ACL_TYPE", "This numbered ACL is outside the supported IPv4 standard and extended ranges.");
          continue;
        }
        if (/^remark\b/i.test(m[2])) {
          ctx.omit(n, "Non-executable ACL remark");
          continue;
        }
        const rule = (isStandard ? standardRule : aclRule)(m[2], m[1], n, n, nextSeq.get(m[1]) ?? 10);
        if (rule) {
          addRule(rule);
          mark("ACL " + rule.name);
        } else block("ACL", "Unsupported numbered ACL expression. Preserve its original filtering behavior in a reviewed policy.");
      } else if (m = t.match(/^(?:ip|ipv6) prefix-list\s+([\w.:-]+)\s+(?:seq\s+(\d+)\s+)?(permit|deny)\s+([0-9a-f:.]+\/\d+)(?:\s+ge\s+(\d+))?(?:\s+le\s+(\d+))?$/i)) {
        if (/^ipv6 /i.test(t) !== m[4].includes(":")) {
          block("PREFIX_FAMILY", "The prefix-list family does not match the configured network.");
          continue;
        }
        const name = m[1], key2 = "prefix " + name;
        const seq = m[2] ? Number(m[2]) : nextSeq.get(key2) ?? 5;
        nextSeq.set(key2, Math.max(nextSeq.get(key2) ?? 5, seq + 5));
        model.prefixes.push({ name, seq, action: m[3].toLowerCase(), prefix: m[4], ge: m[5] ? +m[5] : void 0, le: m[6] ? +m[6] : void 0, lines: [n] });
        mark(key2);
      } else if (m = t.match(/^route-map\s+([\w.:-]+)\s+(permit|deny)(?:\s+(\d+))?$/i)) {
        mode2 = "policy";
        policy = { name: m[1], seq: Number(m[3] ?? 10), action: m[2].toLowerCase(), lines: [n] };
        model.policies.push(policy);
        mark("policy " + policy.name);
      } else if (m = t.match(/^router ospf\s+(\d+)$/i)) {
        if (model.ospf && model.ospf.process !== m[1]) {
          block("OSPF_PROCESSES", "Multiple OSPF processes require separate topology review.");
          continue;
        }
        model.ospf ??= { process: m[1], lines: [], networks: [] };
        mode2 = "ospf";
        tracked(model.ospf, "OSPF");
      } else if (m = t.match(/^router bgp\s+(\d+)$/i)) {
        if (model.bgp && model.bgp.asn !== m[1]) {
          block("BGP_PROCESSES", "Conflicting local BGP AS numbers.");
          continue;
        }
        model.bgp ??= { asn: m[1], peers: [], networks: [], lines: [] };
        mode2 = "bgp";
        tracked(model.bgp, "BGP");
      } else if (/^(?:mpls|l2vpn|pseudowire|xconnect|class-map|policy-map|ip nat|ip multicast-routing|ptp|network-clock)\b/i.test(t))
        block("PLATFORM", "Platform-specific transport, translation, timing or policy requires manual design.");
      continue;
    }
    if (mode2 === "vrf" && vrf) {
      if (/^address-family ipv[46](?: unicast)?$/i.test(t)) {
        requireClosedFamily();
        family = n;
        tracked(vrf, "VRF " + vrf.name);
      } else if (/^exit-address-family$/i.test(t) && family) {
        family = 0;
        tracked(vrf, "VRF " + vrf.name);
      } else if (/^(?:rd|route-target)\s+/i.test(t)) block("VPN", "VPN route distinguishers and import/export targets require a separate isolation design.");
      continue;
    }
    if (mode2 === "acl") {
      if (/^(?:\d+\s+)?remark\b/i.test(t)) {
        ctx.omit(n, "Non-executable ACL remark");
        continue;
      }
      attempted.add(acl);
      const rule = (standard ? standardRule : aclRule)(t, acl, aclHeader, n, nextSeq.get(acl) ?? 10);
      if (rule) {
        addRule(rule);
        mark("ACL " + acl);
      } else block("ACL_RULE", "Unsupported access-list syntax or wildcard. Do not detach or widen the filter.");
      continue;
    }
    if (mode2 === "policy" && policy) {
      if (m = t.match(/^match ip address prefix-list\s+([\w.:-]+)$/i)) {
        if (policy.prefixList && policy.prefixList !== m[1]) {
          block("MULTI_MATCH", "Multiple prefix-list conditions need explicit policy review.");
          continue;
        }
        policy.prefixList = m[1];
      } else if (m = t.match(/^set local-preference\s+(\d+)$/i)) policy.localPref = Number(m[1]);
      else if (m = t.match(/^set metric\s+(\d+)$/i)) policy.metric = Number(m[1]);
      else {
        block("POLICY", "Unsupported route-map condition or action. Suppressing this action could change route selection.");
        continue;
      }
      tracked(policy, "policy " + policy.name);
      continue;
    }
    if (mode2 === "interface" && port) {
      const p = port;
      if (indent <= serviceIndent && !/^(encapsulation|rewrite|bridge-domain)\b/i.test(t)) service = void 0;
      if (m = t.match(/^service instance\s+(\d+)\s+ethernet$/i)) {
        serviceIndent = indent;
        service = { id: +m[1], lines: [n] };
        p.services.push(service);
        if (ctx.os === "ios") block("EVC_PROFILE", "Select a verified IOS XE carrier Ethernet profile for service instances.");
      } else if (service) {
        const s = service;
        if (m = t.match(/^encapsulation dot1q\s+(\d+)(?:\s+second-dot1q\s+(\d+))?$/i)) {
          s.outer = +m[1];
          s.inner = m[2] ? +m[2] : void 0;
        } else if (m = t.match(/^rewrite ingress tag pop\s+([12])(?:\s+(symmetric))?$/i)) {
          s.pop = +m[1];
          s.symmetric = !!m[2];
        } else if (m = t.match(/^bridge-domain\s+(\d+)$/i)) s.bridge = +m[1];
        else {
          block("EVC", "Unsupported service classifier, rewrite or bridge attachment. Keep the service isolated.");
          continue;
        }
        s.lines.push(n);
      } else if (m = t.match(/^description\s+(.+)$/i)) p.description = m[1];
      else if (/^no description$/i.test(t)) delete p.description;
      else if (/^(no )?shut(?:down)?$/i.test(t)) p.shutdown = !/^no/i.test(t);
      else if (/^no ip address$/i.test(t)) {
        p.addresses = p.addresses.filter((a) => a.includes(":"));
        primaryAddress.delete(p.name);
      } else if (/^no ipv6 address$/i.test(t)) p.addresses = p.addresses.filter((a) => !a.includes(":"));
      else if (m = t.match(/^ip address\s+([0-9.]+)\s+([0-9.]+)(?:\s+(secondary))?$/i)) {
        const len = maskToLength(m[2]);
        if (len < 0 || !validV4(m[1])) {
          block("MASK", "Invalid IPv4 address or noncontiguous subnet mask.");
          continue;
        }
        const value = m[1] + "/" + len;
        const primary = p.addresses.findIndex((a) => !a.includes(":"));
        if (m[3] && primary === -1) {
          block("SECONDARY", "A secondary address needs an IPv4 primary.");
          continue;
        }
        if (!m[3] && primary !== -1) {
          const prior = primaryAddress.get(p.name);
          if (prior) {
            ctx.omit(prior, "A later command replaces this primary IPv4 address. Verify the final value.", "setting");
            p.lines = p.lines.filter((line) => line !== prior);
          }
          p.addresses[primary] = value;
          ctx.issue(n, "IOS_OVERRIDE", "Repeated IPv4 primary address. The final setting is effective.", "warning");
        } else p.addresses.push(value);
        if (!m[3]) primaryAddress.set(p.name, n);
      } else if (m = t.match(/^ipv6 address\s+([0-9a-f:]+\/\d+)$/i)) p.addresses.push(m[1]);
      else if (m = t.match(/^(?:ip )?vrf forwarding\s+([\w.:-]+)$/i)) {
        if (p.addresses.length && p.vrf !== m[1]) {
          block("VRF_ORDER", "Changing the forwarding VRF after addressing may remove interface IPs. Confirm the running state.");
          continue;
        }
        p.vrf = m[1];
      } else if (m = t.match(/^ip access-group\s+([\w.:-]+)\s+(in|out)$/i)) {
        if (m[2].toLowerCase() === "in") p.aclIn = m[1];
        else p.aclOut = m[1];
      } else if (m = t.match(/^ip ospf\s+(\d+)\s+area\s+([0-9.]+)$/i)) {
        p.ospfArea = m[2];
        binding.set(p.name, { process: m[1], line: n });
      } else if (m = t.match(/^mtu\s+(\d+)$/i)) p.mtu = +m[1];
      else if (m = t.match(/^speed\s+(auto|\d+)$/i)) p.speed = m[1];
      else if (m = t.match(/^media-type\s+(gbic|sfp|rj45|auto-select)$/i)) p.media = m[1];
      else if (/^(duplex auto|negotiation auto)$/i.test(t)) {
        ctx.omit(n, "Automatic link negotiation was not copied. Verify the speed and duplex settings on both ends.", "setting");
        continue;
      } else if (/^duplex\b/i.test(t)) {
        block("DUPLEX", "Explicit link duplex requires matching media and peer settings.");
        continue;
      } else if (/^no switchport$/i.test(t)) p.mode = "routed";
      else if (/^(?:switchport|channel-group|service-policy|xconnect|mpls|ip nat|standby|vrrp|bfd)\b/i.test(t)) {
        block("ATTACHMENT", "Unsupported port service or protocol attachment. Do not enable the interface without a reviewed replacement.");
        continue;
      } else continue;
      tracked(p, service ? p.name + " service " + service.id : p.name);
      continue;
    }
    if (mode2 === "ospf" && model.ospf) {
      const o = model.ospf;
      if (m = t.match(/^router-id\s+([0-9.]+)$/i)) o.routerId = m[1];
      else if (m = t.match(/^network\s+([0-9.]+)\s+([0-9.]+)\s+area\s+([0-9.]+)$/i)) {
        const len = wildcardToLength(m[2]);
        if (len < 0 || !validV4(m[1])) {
          block("OSPF_WILDCARD", "Invalid or non-contiguous OSPF wildcard.");
          continue;
        }
        o.networks.push({ prefix: m[1] + "/" + len, area: m[3] });
      } else if (m = t.match(/^(no )?passive-interface\s+(.+)$/i)) {
        const name = portName(m[2]);
        if (/^default$/i.test(m[2])) {
          passiveAll = !m[1];
          passive.clear();
        } else if (name) passive.set(name, { enabled: !m[1], n });
        else {
          block("OSPF_INTERFACE", "Invalid passive-interface reference.");
          continue;
        }
      } else if (/^redistribute connected subnets$/i.test(t)) o.redistributeConnected = true;
      else continue;
      tracked(o, "OSPF");
      continue;
    }
    if (mode2 === "bgp" && model.bgp) {
      const b = model.bgp;
      if (m = t.match(/^bgp router-id\s+([0-9.]+)$/i)) b.routerId = m[1];
      else if (m = t.match(/^distance bgp\s+(\d+)\s+(\d+)\s+(\d+)$/i)) {
        if (m.slice(1).some((v) => Number(v) < 1 || Number(v) > 255)) {
          block("BGP_DISTANCE", "BGP distances must be between 1 and 255.");
          continue;
        }
        b.distance = [Number(m[1]), Number(m[2]), Number(m[3])];
      } else if (/^bgp log-neighbor-changes$/i.test(t)) {
        ctx.omit(n, "BGP neighbor change logging was not copied. Review logging on the target.", "setting");
        continue;
      } else if (/^no (?:auto-summary|synchronization)$/i.test(t)) {
        ctx.omit(n, "Legacy BGP compatibility setting omitted. Check automatic aggregation and IGP synchronization on the target.", "setting");
        continue;
      } else if (/^address-family ipv4(?: unicast)?$/i.test(t)) {
        requireClosedFamily();
        family = n;
      } else if (/^exit-address-family$/i.test(t) && family) family = 0;
      else if (/^address-family\b/i.test(t)) {
        block("BGP_AF", "Only global IPv4 unicast BGP is represented.");
        mode2 = "global";
        continue;
      } else if (/^(?:no )?bgp default ipv4-unicast$/i.test(t)) defaultActive = !/^no/i.test(t);
      else if (m = t.match(/^network\s+([0-9.]+)\s+mask\s+([0-9.]+)$/i)) {
        const len = maskToLength(m[2]);
        if (len < 0 || !validV4(m[1])) {
          block("BGP_MASK", "Invalid BGP network mask.");
          continue;
        }
        b.networks.push(m[1] + "/" + len);
      } else if (m = t.match(/^maximum-paths\s+(\d+)$/i)) b.maximumPaths = +m[1];
      else if (/^bgp dampening\b/i.test(t)) {
        block("BGP_DAMPENING", "BGP flap dampening parameters and defaults require manual validation.");
        continue;
      } else if (/^(?:bgp additional-paths|neighbor \S+ advertise additional-paths)\b/i.test(t)) {
        block("BGP_ADDPATH", "Additional-paths send, receive and selection capabilities require explicit target support.");
        continue;
      } else if (/^aggregate-address\b/i.test(t)) {
        block("BGP_AGGREGATION", "Aggregate route generation and more-specific suppression require a reviewed target policy.");
        continue;
      } else if (m = t.match(/^(no )?neighbor\s+([\w.:-]+)\s+(.+)$/i)) {
        const [, neg, ip, cmd] = m;
        const d = drafts.get(ip) ?? { lines: [] };
        if (neg && !/^(activate|shutdown)$/i.test(cmd)) {
          block("BGP_NEGATION", "Unsupported neighbor negation. Supply effective BGP settings.");
          continue;
        }
        if (/^peer-group$/i.test(cmd)) groups2.add(ip);
        else if (m = cmd.match(/^peer-group\s+([\w.:-]+)$/i)) d.group = m[1];
        else if (m = cmd.match(/^remote-as\s+(\d+)$/i)) d.remoteAs = m[1];
        else if (m = cmd.match(/^route-map\s+([\w.:-]+)\s+(in|out)$/i)) d[m[2].toLowerCase() === "in" ? "in" : "out"] = m[1];
        else if (m = cmd.match(/^prefix-list\s+([\w.:-]+)\s+(in|out)$/i)) d[m[2].toLowerCase() === "in" ? "prefixIn" : "prefixOut"] = { name: m[1], line: n };
        else if (/^description\s+.+$/i.test(cmd)) {
          ctx.omit(n, "Neighbor label omitted. Recreate the peer description separately.", "setting");
          continue;
        } else if (m = cmd.match(/^update-source\s+(.+)$/i)) {
          d.updateSource = portName(m[1]);
          if (!d.updateSource) {
            block("BGP_SOURCE", "BGP update source is not a supported interface name.");
            continue;
          }
        } else if (m = cmd.match(/^send-community(?:\s+(extended|both|standard))?$/i)) d.community = m[1]?.toLowerCase() ?? "standard";
        else if (/^activate$/i.test(cmd)) d.active = !neg;
        else if (/^shutdown$/i.test(cmd)) d.shutdown = !neg;
        else {
          block("BGP_NEIGHBOR", "Unsupported BGP neighbor behavior. Check activation, security, BFD and policy before translating.");
          continue;
        }
        drafts.set(ip, d);
        d.lines.push(n);
      } else continue;
      tracked(b, "BGP" + (family ? " IPv4" : ""));
    }
  }
  requireClosedFamily();
  for (const [name, definition] of aclTypes) if (!attempted.has(name))
    ctx.issue(definition.line, "IOS_EMPTY_FILTER", "The declared access list is empty. Confirm its intended rules before conversion.");
  if (model.bgp) resolvePeers(ctx, model.bgp, drafts, groups2, defaultActive);
  for (const p of model.ports) {
    const attached = binding.get(p.name);
    if (attached && model.ospf?.process !== attached.process)
      ctx.issue(attached.line, "IOS_OSPF_BINDING", "An interface references an absent or conflicting OSPF process.");
  }
  if (model.ospf) attachOspf(ctx, model.ospf, passiveAll, passive);
  model.acls.sort((a, b) => a.name === b.name ? a.seq - b.seq : a.name < b.name ? -1 : 1);
  model.prefixes.sort((a, b) => a.name === b.name ? a.seq - b.seq : a.name < b.name ? -1 : 1);
  model.policies.sort((a, b) => a.name === b.name ? a.seq - b.seq : a.name < b.name ? -1 : 1);
}

// src/vendors/cisco-ios/index.ts
function ipv4(prefix3) {
  const [address3, length] = prefix3.split("/");
  if (!/^\d+$/.test(length) || Number(length) > 32 || address3.includes(":")) return void 0;
  return { address: address3, length: Number(length), mask: lengthToMask(Number(length)) };
}
function endpoint2(addr) {
  if (addr === "any") return "any";
  const p = ipv4(addr);
  if (!p) return;
  return p.length === 32 ? "host " + p.address : p.address + " " + lengthToWildcard(p.length);
}
function networkLines(ref, input) {
  const byPrefix = /* @__PURE__ */ new Map();
  const context = [];
  for (const n of ref.lines) {
    const m = input?.[n - 1]?.text.match(/^network\s+([0-9.]+)(?:\/|\s|$)/i);
    if (!m) {
      context.push(n);
      continue;
    }
    const list = byPrefix.get(m[1]) ?? [];
    list.push(n);
    byPrefix.set(m[1], list);
  }
  return (address3) => byPrefix.get(address3) ?? context.slice(0, 1);
}
function render(m, emit, options2, findings, input) {
  const classic = options2.target === "ios";
  const platform = classic ? "IOSv" : "IOS XE";
  const matching = (ref, command) => ref.lines.filter((n) => {
    const line = input?.[n - 1];
    return line && !line.skip && command.test(line.text);
  });
  const error2 = (ref, code, message, command) => {
    const primaryLine = command && matching(ref, command).at(-1) || (ref.lines.length === 1 ? ref.lines[0] : void 0);
    findings.push({ severity: "error", code: "IOS_" + code, message, lines: ref.lines, primaryLine });
  };
  const separator = () => emit("!", [], "Cisco configuration section boundary");
  if (m.hostname) emit("hostname " + m.hostname, m.hostnameLines);
  for (const ipv6 of [false, true]) {
    const command = ipv6 ? "ipv6 unicast-routing" : "ip routing";
    const family = ipv6 ? "IPv6" : "IPv4";
    const state = ipv6 ? m.ipv6Routing : m.ipRouting;
    const affected = [
      ...m.ports.filter((p) => p.addresses.some((a) => a.includes(":") === ipv6)),
      ...m.routes.filter((r) => r.prefix.includes(":") === ipv6)
    ];
    const inVrf = affected.filter((entry) => entry.vrf);
    if (m.os === "eos" && state !== true && inVrf.length) {
      const activeDefault = affected.some((entry) => !entry.vrf) || !ipv6 && !!(m.bgp || m.ospf);
      const global = input?.findLast((l) => !l.skip && l.text.toLowerCase() === "no " + command)?.n;
      const lines = [...global ? [global] : [], ...m.vrfs.flatMap((v) => v.lines), ...inVrf[0].lines];
      if (activeDefault) {
        error2({ lines }, "VRF_FORWARDING", "Cannot enable " + family + " forwarding for a VRF while the source default table has disabled forwarding and configured addresses or routes.");
      } else {
        const message = platform + " needs global " + family + " forwarding for these VRFs. Keep the default table isolated and verify it contains no " + family + " interfaces or routes on the clean target.";
        findings.push({ severity: "warning", code: "IOS_VRF_FORWARDING", lines, primaryLine: global, message });
        emit(command, lines, message);
      }
    } else if (state === false) emit("no " + command, [], "Keep " + family + " forwarding disabled");
    else if (!ipv6 || state || affected.length) emit(command, [], "Enable " + family + " forwarding for routed ports and routes");
  }
  for (const v of m.vrfs) {
    separator();
    emit("vrf definition " + v.name, v.lines);
    const ports = m.ports.filter((p) => p.vrf === v.name);
    const addresses = [...ports.flatMap((p) => p.addresses), ...m.routes.filter((r) => r.vrf === v.name).map((r) => r.prefix)];
    for (const ipv6 of [false, true]) {
      if (!addresses.some((a) => a.includes(":") === ipv6) && (addresses.length || ipv6)) continue;
      emit(" address-family " + (ipv6 ? "ipv6" : "ipv4"), v.lines, "Create the forwarding table before binding an interface");
      emit(" exit-address-family", v.lines);
    }
    emit("exit", v.lines);
  }
  for (const v of m.vlans) error2(v, "VLAN", "Switch VLANs require an explicit bridge-domain design for this router profile.", /^vlan\s+/i);
  const acls = /* @__PURE__ */ new Map();
  for (const r of m.acls) {
    if (!acls.has(r.name)) acls.set(r.name, []);
    acls.get(r.name).push(r);
  }
  for (const [name, entries] of acls) {
    const standard = /^\d+$/.test(name) && (+name >= 1 && +name <= 99 || +name >= 1300 && +name <= 1999);
    if (standard && entries.some((r) => r.protocol !== "ip" || r.dst !== "any" || r.port !== void 0)) {
      error2(entries[0], "ACL_NUMBER", "Use an extended ACL number or name for protocol and destination matches. A standard list cannot preserve those conditions.");
      continue;
    }
    if (!standard && /^\d+$/.test(name) && !(+name >= 100 && +name <= 199 || +name >= 2e3 && +name <= 2699)) {
      error2(entries[0], "ACL_NUMBER", "Use a supported IPv4 ACL number or a non-numeric name on the Cisco target.");
      continue;
    }
    separator();
    emit("ip access-list " + (standard ? "standard " : "extended ") + name, entries[0].lines, "Build the ordered filter before attaching it");
    for (const r of entries.slice().sort((a, b) => a.seq - b.seq)) {
      const src = endpoint2(r.src), dst = endpoint2(r.dst);
      if (!src || !dst || r.port !== void 0 && !/^\d+$/.test(r.port)) {
        error2(r, "ACL_ENDPOINT", "The ACL cannot be expressed with an IPv4 wildcard or a single numeric destination port.", /^(?:\d+\s+)?(?:permit|deny)\s/i);
        continue;
      }
      const match = standard ? src : r.protocol + " " + src + " " + dst + (r.port ? " eq " + r.port : "");
      emit(" " + r.seq + " " + r.action + " " + match, r.lines, "Preserve first-match order and convert CIDRs to Cisco wildcards");
    }
    emit("exit", entries.at(-1).lines);
  }
  for (const p of m.prefixes) {
    emit((p.prefix.includes(":") ? "ipv6" : "ip") + " prefix-list " + p.name + " seq " + p.seq + " " + p.action + " " + p.prefix + (p.ge !== void 0 ? " ge " + p.ge : "") + (p.le !== void 0 ? " le " + p.le : ""), p.lines);
  }
  for (const p of m.policies) {
    separator();
    emit("route-map " + p.name + " " + p.action + " " + p.seq, p.lines);
    if (p.prefixList) emit(" match ip address prefix-list " + p.prefixList, p.lines);
    if (p.localPref !== void 0) emit(" set local-preference " + p.localPref, p.lines);
    if (p.metric !== void 0) emit(" set metric " + p.metric, p.lines);
    emit("exit", p.lines);
  }
  const ospfHeader = m.ospf?.lines.slice(0, 1) ?? [];
  const sourceInterfaces = /* @__PURE__ */ new Map();
  for (const p of m.ports) {
    const primary = p.addresses.find((a) => !a.includes(":"));
    if (primary && !p.shutdown && !p.vrf) sourceInterfaces.set(primary.split("/")[0], p.name);
    if (p.mode === "access" || p.mode === "trunk" || p.kind === "bundle" || p.bundle !== void 0 || p.kind === "svi" || p.kind === "bdi" || p.services.length) {
      error2(p, "LAYER2", "Switching, bundling or bridging needs a validated " + platform + " service design. No routed fallback was generated.", /^(?:switchport|channel-group|service instance|interface (?:port-channel|vlan|bdi))/i);
      continue;
    }
    if (p.kind === "physical" && classic && !/^GigabitEthernet0\/(?:[0-9]|1[0-5])$/.test(p.name)) {
      error2(p, "PORT_NAME", "Map this routed interface to an available IOSv port from GigabitEthernet0/0 through GigabitEthernet0/15.", /^(?:interface |int |set interfaces )/i);
      continue;
    }
    if (p.kind === "subinterface" && p.unit !== 0) {
      error2(p, "SUBINTERFACE", "A routed subinterface requires a validated encapsulation and parent binding.", /^(?:interface\s+|set interfaces \S+ unit )/i);
      continue;
    }
    if (p.kind === "management") {
      error2(p, "MANAGEMENT", "Map management separately from the data plane, including its dedicated VRF.", /^(?:interface\s+|set interfaces )/i);
      continue;
    }
    const omitted = /* @__PURE__ */ new Set();
    for (const [field2, pattern] of [
      ["speed", /^(?:set interfaces \S+ )?speed\s+/i],
      ["media", /^(?:set interfaces \S+ )?(?:media(?:-type)?|transceiver)\s+/i]
    ]) {
      if (p[field2] === void 0) continue;
      const commands = matching(p, pattern);
      const message = "Interface " + field2 + " was omitted. Verify the " + platform + " port and negotiation with the peer before enabling this link.";
      if (!commands.length) findings.push({ severity: "warning", code: "OMITTED_SETTING", lines: p.lines, message });
      for (const n of commands) {
        omitted.add(n);
        findings.push({ severity: "warning", code: "OMITTED_SETTING", lines: [n], primaryLine: n, message });
      }
    }
    const lines = p.lines.filter((n) => !omitted.has(n));
    separator();
    emit("interface " + p.name, lines, "Use the confirmed destination interface");
    if (p.description) emit(" description " + p.description, lines);
    if (p.vrf) emit(" vrf forwarding " + p.vrf, lines, "Bind the VRF before setting addresses");
    if (p.mtu !== void 0) emit(" mtu " + p.mtu, lines);
    let primarySet = false;
    for (const a of p.addresses) {
      if (a.includes(":")) {
        emit(" ipv6 address " + a, lines);
        continue;
      }
      const parts = ipv4(a);
      if (!parts) {
        error2(p, "ADDRESS", "Unrepresentable IPv4 prefix length.", /^(?:ip address |set interfaces .* family inet address )/i);
        continue;
      }
      emit(" ip address " + parts.address + " " + parts.mask + (primarySet ? " secondary" : ""), lines, "Convert prefix length to a contiguous mask");
      primarySet = true;
    }
    if (!primarySet && p.kind === "physical") emit(" no ip address", lines, "Keep the physical port unnumbered for IPv4");
    if (p.aclIn) emit(" ip access-group " + p.aclIn + " in", lines);
    if (p.aclOut) emit(" ip access-group " + p.aclOut + " out", lines);
    if (p.ospfArea && m.ospf) emit(" ip ospf " + m.ospf.process + " area " + p.ospfArea, [...lines, ...ospfHeader]);
    emit(p.shutdown ? " shutdown" : " no shutdown", lines, "Preserve administrative state on a clean target");
    emit("exit", lines);
  }
  for (const r of m.routes) {
    const vrf = r.vrf ? "vrf " + r.vrf + " " : "";
    if (!r.egress && !r.nextHop || r.egress === "Null0" && r.nextHop) {
      error2(r, "STATIC_NEXT_HOP", "Supply an outgoing interface or a next hop. Discard routes cannot forward to a peer.");
      continue;
    }
    if (r.label !== void 0 && !/^[\w.:-]{1,32}$/.test(r.label)) {
      error2(r, "STATIC_LABEL", "Use a Cisco route name of at most 32 letters, numbers or supported punctuation.");
      continue;
    }
    const label2 = r.label ? " name " + r.label : "";
    const tag = r.tag !== void 0 ? " tag " + r.tag : "";
    const suffix = (r.egress ? " " + r.egress : "") + (r.nextHop ? " " + r.nextHop : "") + (r.distance !== void 0 ? " " + r.distance : "");
    if (r.prefix.includes(":")) emit("ipv6 route " + vrf + r.prefix + suffix + tag + label2, r.lines);
    else {
      const parts = ipv4(r.prefix);
      if (!parts) {
        error2(r, "STATIC_MASK", "Invalid IPv4 route mask.");
        continue;
      }
      emit("ip route " + vrf + parts.address + " " + parts.mask + suffix + label2 + tag, r.lines);
    }
  }
  if (m.ospf) {
    const o = m.ospf;
    const networks = networkLines(o, input);
    separator();
    if (!/^\d+$/.test(o.process) || +o.process < 1 || +o.process > 65535)
      error2(o, "OSPF_ID", "Choose a valid numeric " + platform + " OSPF process ID.", /^router ospf /i);
    emit("router ospf " + o.process, o.lines);
    if (o.routerId) emit(" router-id " + o.routerId, o.lines);
    for (const net of o.networks) {
      const p = ipv4(net.prefix);
      if (!p) {
        error2(o, "OSPF_MASK", "OSPFv2 network statements require IPv4 prefixes.", /^network /i);
        continue;
      }
      emit(" network " + p.address + " " + lengthToWildcard(p.length) + " area " + net.area, networks(p.address));
    }
    for (const p of m.ports.filter((p2) => p2.passive && p2.ospfArea))
      emit(" passive-interface " + p.name, [...p.lines, ...ospfHeader]);
    if (o.redistributeConnected) emit(" redistribute connected subnets", o.lines);
    emit("exit", o.lines);
  }
  if (m.bgp) {
    const b = m.bgp;
    const networks = networkLines(b, input);
    const distance = b.distance ?? (m.os === "eos" ? [200, 200, 200] : m.os === "nxos" ? [20, 200, 220] : void 0);
    separator();
    emit("router bgp " + b.asn, b.lines);
    if (b.routerId) emit(" bgp router-id " + b.routerId, b.lines);
    emit(" no bgp default ipv4-unicast", b.lines, "Activate only modeled IPv4 unicast peers");
    for (const p of b.peers) {
      if (p.ip.includes(":")) {
        error2(p, "BGP_IPV6", "IPv6 peers require a separate BGP address-family review.", /^neighbor \S+ remote-as /i);
        continue;
      }
      emit(" neighbor " + p.ip + " remote-as " + p.remoteAs, p.lines);
      if (p.updateSource) {
        const source = /^[\d.]+$/.test(p.updateSource) ? sourceInterfaces.get(p.updateSource) : p.updateSource;
        if (!source) error2(p, "BGP_SOURCE", "Map the BGP update source to an enabled primary IPv4 interface in the global table.", /update-source/i);
        else emit(" neighbor " + p.ip + " update-source " + source, p.lines);
      }
      if (p.shutdown) emit(" neighbor " + p.ip + " shutdown", p.lines);
    }
    emit(" address-family ipv4", b.lines);
    if (distance) {
      if (distance.length !== 3 || distance.some((n) => !Number.isInteger(n) || n < 1 || n > 255))
        error2(b, "BGP_DISTANCE", "Require external, internal and local BGP distances in the range 1–255.", /^distance bgp /i);
      else emit("  distance bgp " + distance.join(" "), b.lines, "Preserve external, internal and local route preference across Cisco and source defaults");
    }
    for (const network2 of b.networks) {
      const parts = ipv4(network2);
      if (!parts) {
        error2(b, "BGP_NETWORK", "Only IPv4 unicast network statements are supported.", /^network \S*:/i);
        continue;
      }
      emit("  network " + parts.address + " mask " + parts.mask, networks(parts.address));
    }
    for (const p of b.peers) {
      if (p.ip.includes(":")) continue;
      const neighbor = "  neighbor " + p.ip + " ";
      emit(neighbor + "activate", p.lines);
      if (p.in) emit(neighbor + "route-map " + p.in + " in", p.lines);
      if (p.out) emit(neighbor + "route-map " + p.out + " out", p.lines);
      if (p.community === "all") error2(p, "COMMUNITY", "Confirm supported BGP community families. Do not drop large communities.", /^neighbor \S+ send-community\b/i);
      else if (p.community) emit(neighbor + "send-community " + p.community, p.lines);
    }
    if (b.ecmpLimit !== void 0 && b.ecmpLimit !== b.maximumPaths)
      error2(b, "ECMP_LIMIT", "Independent control-plane and forwarding path counts need a separate Cisco forwarding design.", /^maximum-paths /i);
    if (b.maximumPaths !== void 0) {
      if (m.os !== "ios" && m.os !== "iosxe" && b.peers.some((p) => p.remoteAs === b.asn)) error2(b, "IBGP_MULTIPATH", "Mixed or iBGP multipath needs separate platform-specific path selection settings.", /^maximum-paths /i);
      else if (!Number.isInteger(b.maximumPaths) || b.maximumPaths < 1 || b.maximumPaths > 32) error2(b, "EBGP_PATH_COUNT", "Confirm the supported eBGP ECMP scale on this model.", /^maximum-paths /i);
      else {
        emit("  maximum-paths " + b.maximumPaths, b.lines, "Preserve the eBGP path count. Confirm ECMP eligibility and hardware limits in the lab.");
        findings.push({ severity: "info", code: "IOS_ECMP_LAB", message: "Test equal-cost path eligibility, AS-path rules and installed next-hop count on the selected " + platform + " platform.", lines: b.lines, primaryLine: matching(b, /^maximum-paths /i).at(-1) });
      }
    }
    emit(" exit-address-family", b.lines);
    emit("exit", b.lines);
  }
  emit("end", [], "End Cisco configuration mode");
}

// src/vendors/eos/index.ts
var eos_exports = {};
__export(eos_exports, {
  parse: () => parse2,
  render: () => render2
});

// src/vendors/eos/locations.ts
function matchingLines(ref, input, field2) {
  return ref.lines.filter((n) => {
    const line = input[n - 1];
    return line && !line.skip && field2.test(line.text.trim());
  });
}
function settingLine(ref, input, field2) {
  return matchingLines(ref, input, field2).at(-1) ?? ref.lines[0];
}
function prefixRefs(ref, input, scope) {
  const context = [];
  const locations2 = /* @__PURE__ */ new Map();
  for (const n of ref.lines) {
    const row = input[n - 1];
    if (row?.skip) continue;
    const text = row?.text.trim() ?? "";
    let key2;
    if (scope === "interface") {
      const match = /^(?:(?:ip|ipv6)|set interfaces .+? family inet6?)\s+address\s+([\da-f:.]+)(?:\/\d+|\s|$)/i.exec(text);
      if (match) key2 = match[1].toLowerCase();
    } else {
      const match = /^network\s+([\d.]+)(?:\/(\d+)|\s+(?:mask\s+)?([\d.]+))(?:\s|$)/i.exec(text);
      if (match) {
        const length = match[2] ?? (scope === "ospf" ? wildcardToLength(match[3]) : maskToLength(match[3]));
        key2 = match[1] + "/" + length;
      }
    }
    if (!key2) {
      context.push(n);
      continue;
    }
    const previous = locations2.get(key2);
    if (previous) previous.push(n);
    else locations2.set(key2, [n]);
  }
  const header = context.length ? context : ref.lines.slice(0, 1);
  return {
    header,
    at: (prefix3) => locations2.get(scope === "interface" ? prefix3.split("/")[0].toLowerCase() : prefix3) ?? header
  };
}

// src/vendors/eos/render.ts
function orderedGroups(rules) {
  const groups2 = /* @__PURE__ */ new Map();
  for (const r of rules) {
    const group = groups2.get(r.name);
    if (group) group.push(r);
    else groups2.set(r.name, [r]);
  }
  for (const g of groups2.values()) g.sort((a, b) => a.seq - b.seq);
  return groups2;
}
function endpoint3(s) {
  return s.endsWith("/32") ? "host " + s.slice(0, -3) : s;
}
function eosName(p) {
  return p.kind === "physical" ? /^Ethernet\d+(?:\/\d+)*$/i.test(p.name) : p.kind === "management" ? /^Management\d+$/i.test(p.name) : p.kind === "loopback" ? /^Loopback\d+$/i.test(p.name) : p.kind === "svi" ? /^Vlan\d+$/i.test(p.name) : p.kind === "bundle" ? /^Port-Channel\d+$/i.test(p.name) : false;
}
function render2(m, emit, options2, findings, input = []) {
  function fail(ref, code, message, field2) {
    const known = field2 ? matchingLines(ref, input, field2) : [];
    const lines = known.length ? known : ref.lines.slice();
    findings.push({ severity: "error", code: "EOS_" + code, message, lines, primaryLine: known.at(-1) ?? (lines.length === 1 ? lines[0] : void 0) });
  }
  if (m.hostname) emit("hostname " + m.hostname, m.hostnameLines, "Preserve system name");
  for (const v of m.vrfs) emit("vrf instance " + v.name, v.lines, "Create an isolated routing table");
  for (const v of m.vlans) {
    emit("vlan " + v.id, v.lines, "Create VLAN before attaching members");
    if (v.name) emit("   name " + v.name, v.lines);
  }
  const enabledTables = /* @__PURE__ */ new Set();
  const key2 = (v6, vrf) => (v6 ? "6:" : "4:") + (vrf ?? "");
  for (const p of m.ports) for (const a of p.addresses) enabledTables.add(key2(a.includes(":"), p.vrf));
  for (const r of m.routes) enabledTables.add(key2(r.prefix.includes(":"), r.vrf));
  if (m.bgp || m.ospf) enabledTables.add(key2(false));
  for (const v6 of [false, true]) {
    const enabled = v6 ? m.ipv6Routing : m.ipRouting;
    const mode2 = v6 ? "ipv6 unicast-routing" : "ip routing";
    if (enabled === false) emit("no " + mode2, [], "Preserve disabled forwarding");
    else if (enabled || enabledTables.has(key2(v6))) emit(mode2, [], "Enable EOS forwarding in the default table");
    for (const v of m.vrfs) {
      const explicit = v6 ? v.ipv6Routing : v.ipRouting;
      if (explicit === void 0 && !enabledTables.has(key2(v6, v.name))) continue;
      const refs = matchingLines(v, input, v6 ? /^(?:no\s+)?ipv6\s+unicast-routing\s+vrf\s+/i : /^(?:no\s+)?ip\s+routing\s+vrf\s+/i);
      emit((explicit === false ? "no " : "") + mode2 + " vrf " + v.name, refs.length ? refs : v.lines, "Set EOS forwarding independently inside this VRF");
    }
  }
  for (const [name, rules] of orderedGroups(m.acls)) {
    emit("ip access-list " + name, rules[0].lines, "Create an ordered IPv4 access list");
    for (const r of rules) {
      if (r.src.includes(":") || r.dst.includes(":") || !/^(ip|tcp|udp|icmp)$/.test(r.protocol) || r.port && (!/^\d+$/.test(r.port) || !/^(tcp|udp)$/.test(r.protocol))) {
        fail(r, "ACL_FORM", "This filter term cannot be expressed by the supported IPv4 ACL profile.", /^(?:\d+\s+)?(?:permit|deny)\s/i);
        continue;
      }
      const fields3 = [String(r.seq), r.action, r.protocol, endpoint3(r.src), endpoint3(r.dst)];
      if (r.port) fields3.push("eq", r.port);
      emit("   " + fields3.join(" "), r.lines, "Preserve first-match order, address set and destination service");
    }
  }
  const ipv6Lists = /* @__PURE__ */ new Set();
  for (const [name, rules] of orderedGroups(m.prefixes)) {
    const ipv6 = rules[0].prefix.includes(":");
    if (ipv6) ipv6Lists.add(name);
    emit((ipv6 ? "ipv6" : "ip") + " prefix-list " + name, rules[0].lines, "Create a route prefix filter");
    for (const r of rules) {
      if (r.prefix.includes(":") !== ipv6) {
        fail(r, "PREFIX_FAMILY", "Separate IPv4 and IPv6 prefix-list names.", /\b(?:permit|deny)\s/i);
        continue;
      }
      if (r.seq > 65535) {
        fail(r, "PREFIX_SEQ", "Prefix sequence number exceeds the supported EOS range.", /\bseq\s+\d+/i);
        continue;
      }
      const fields3 = ["seq", String(r.seq), r.action, r.prefix];
      if (r.ge !== void 0) fields3.push("ge", String(r.ge));
      if (r.le !== void 0) fields3.push("le", String(r.le));
      emit("   " + fields3.join(" "), r.lines, "Preserve exact prefix and length constraints");
    }
  }
  for (const [name, rules] of orderedGroups(m.policies)) for (const p of rules) {
    if (p.seq < 1 || p.seq > 16777215) {
      fail(p, "POLICY_SEQ", "This policy sequence exceeds the EOS route-map range of 1 to 16777215.", /^route-map /i);
      continue;
    }
    emit("route-map " + name + " " + p.action + " " + p.seq, p.lines, "Preserve policy evaluation order");
    if (p.prefixList) {
      if (ipv6Lists.has(p.prefixList)) {
        fail(p, "POLICY_FAMILY", "IPv6 policy binding needs a verified address-family profile.", /^match\s+/i);
      }
      emit("   match ip address prefix-list " + p.prefixList, p.lines, "Bind the original IPv4 prefix filter");
    }
    if (p.localPref !== void 0) emit("   set local-preference " + p.localPref, p.lines);
    if (p.metric !== void 0) emit("   set metric " + p.metric, p.lines);
  }
  const interfaces = m.ports.slice().sort((a, b) => Number(b.kind === "bundle") - Number(a.kind === "bundle"));
  const portRefs = /* @__PURE__ */ new Map();
  for (const p of interfaces) {
    if (p.kind === "bdi" || p.services.length) {
      if (!findings.some((f) => f.severity === "error" && f.lines.some((n) => p.lines.includes(n)))) {
        fail(p, "SERVICE", "A carrier Ethernet service needs proof of classification, tag rewrite and BDI parity before conversion.");
      }
      continue;
    }
    if (!eosName(p)) {
      fail(p, "PORT_NAME", "Map this interface to a valid EOS port of the same kind.", /^interface\s+/i);
      continue;
    }
    const omitted = /* @__PURE__ */ new Set();
    const nativeSpeed = m.os === "eos" && p.speed;
    for (const [field2, code, description] of [
      ["media", "EOS_MEDIA", "Media selection"],
      ["speed", "EOS_SPEED", "Speed selection"]
    ]) {
      if (!p[field2] || field2 === "speed" && nativeSpeed) continue;
      const refs2 = matchingLines(p, input, field2 === "media" ? /^media-type\s+/i : /^speed\s+/i);
      for (const n of refs2) omitted.add(n);
      const kind2 = options2.targetModel === "vEOS" ? "virtual link" : "EOS port";
      findings.push({
        severity: "warning",
        code,
        object: p.name,
        lines: refs2.length ? refs2 : p.lines.slice(),
        primaryLine: refs2.at(-1),
        message: description + " was not copied to " + p.name + ". Verify speed, optics and negotiation on the mapped " + kind2 + "."
      });
    }
    const addresses = prefixRefs({ lines: p.lines.filter((n) => !omitted.has(n)) }, input, "interface");
    const refs = addresses.header;
    portRefs.set(p, refs);
    const line = (s, why) => emit("   " + s, refs, why);
    emit("interface " + p.name, refs, "Use the selected EOS port or logical interface");
    if (p.description) line("description " + p.description);
    if (nativeSpeed) line("speed " + nativeSpeed, "Keep EOS speed selection after port compatibility checks");
    if (p.shutdown) line("shutdown", "Keep this interface administratively disabled");
    if (p.mode === "access" || p.mode === "trunk") {
      line("switchport mode " + p.mode);
      if (p.mode === "access") {
        if (p.access !== void 0) line("switchport access vlan " + p.access);
      } else {
        if (p.native !== void 0) line("switchport trunk native vlan " + p.native);
        if (p.allowed?.length) line("switchport trunk allowed vlan " + compressVlans(p.allowed), "Keep the exact allowed VLAN set");
        else fail(p, "TRUNK_SCOPE", "Specify all permitted VLANs before creating the trunk.", /^switchport\s+(?:mode\s+trunk|trunk\s+allowed)/i);
      }
      if (p.addresses.length || p.vrf) fail(p, "SWITCHED_IP", "A switched port cannot also carry routed interface settings.", /^(?:(?:ip|ipv6)\s+address|vrf)\s+/i);
    } else if ((p.kind === "physical" || p.kind === "bundle") && p.bundle === void 0) {
      line("no switchport", "Make the EOS port routed before applying IP settings");
    }
    if (p.bundle !== void 0) {
      if (!p.lacp) fail(p, "LACP_MODE", "Select a verified channel mode for this member.", /^channel-group\s+/i);
      else line("channel-group " + p.bundle + " mode " + p.lacp, "Preserve channel membership and negotiation");
    }
    if (p.mtu !== void 0) line("mtu " + p.mtu);
    if (p.vrf) line("vrf " + p.vrf, "Assign VRF before configuring addresses");
    let ipv44 = 0;
    for (const a of p.addresses) {
      if (a.includes(":")) emit("   ipv6 address " + a, addresses.at(a), "Keep the IPv6 host address and prefix");
      else emit("   ip address " + a + (ipv44++ > 0 ? " secondary" : ""), addresses.at(a), "Keep the host address and CIDR prefix length");
    }
    if (p.aclIn) line("ip access-group " + p.aclIn + " in", "Apply inbound traffic filter");
    if (p.aclOut) line("ip access-group " + p.aclOut + " out", "Apply outbound traffic filter");
    if (p.ospfArea !== void 0) line("ip ospf area " + p.ospfArea);
    if (!p.shutdown && p.kind !== "loopback") line("no shutdown", "Enable the configured interface on the clean target");
  }
  for (const r of m.routes) {
    if (r.label !== void 0 && !/^[\w.:-]+$/.test(r.label)) {
      fail(r, "ROUTE_LABEL", "A static route name must be one supported EOS token. Review it before conversion.");
      continue;
    }
    const fields3 = [r.prefix.includes(":") ? "ipv6" : "ip", "route"];
    if (r.vrf) fields3.push("vrf", r.vrf);
    fields3.push(r.prefix);
    if (r.egress) fields3.push(r.egress);
    if (r.nextHop) fields3.push(r.nextHop);
    if (r.distance !== void 0) fields3.push(String(r.distance));
    if (r.tag !== void 0) fields3.push("tag", String(r.tag));
    if (r.label) fields3.push("name", r.label);
    emit(fields3.join(" "), r.lines, "Preserve routing table, prefix, next hop, interface, preference and route attributes");
  }
  if (m.ospf) {
    const o = m.ospf;
    const refs = prefixRefs(o, input, "ospf");
    emit("router ospf " + o.process, refs.header);
    if (o.routerId) emit("   router-id " + o.routerId, refs.header);
    for (const net of o.networks) emit("   network " + net.prefix + " area " + net.area, refs.at(net.prefix), "Preserve network selection and area");
    for (const p of m.ports) if (p.passive) emit("   passive-interface " + p.name, portRefs.get(p) ?? p.lines, "Suppress OSPF adjacencies on the passive link");
    if (o.redistributeConnected) emit("   redistribute connected", refs.header);
  }
  if (m.bgp) {
    const b = m.bgp;
    const refs = prefixRefs(b, input, "bgp");
    emit("router bgp " + b.asn, refs.header);
    const activation = matchingLines(b, input, /^(?:no\s+)?bgp\s+default\s+ipv4-unicast$/i).at(-1);
    const explicit = activation !== void 0 && /^no\s+/i.test(input[activation - 1].text.trim());
    if (explicit) emit("   no bgp default ipv4-unicast", [activation], "Require explicit activation of the modeled peers");
    if (b.routerId) emit("   router-id " + b.routerId, refs.header);
    const distance = b.distance ?? (supportsDistance(m.os) && m.os !== "eos" ? bgpDistance(m) : void 0);
    if (distance) emit("   distance bgp " + distance.join(" "), refs.header, "Preserve external, internal and local BGP administrative distances");
    if (b.maximumPaths !== void 0) {
      const ecmp = b.ecmpLimit ?? (m.os === "eos" ? void 0 : b.maximumPaths);
      emit("   maximum-paths " + b.maximumPaths + (ecmp === void 0 ? "" : " ecmp " + ecmp), refs.header, "Preserve parallel routes and the configured forwarding path limit");
    }
    const byAddress = /* @__PURE__ */ new Map();
    for (const port of m.ports) {
      if (port.vrf || port.shutdown || port.kind === "management") continue;
      const ipv44 = port.addresses.filter((a) => !a.includes(":"));
      if (ipv44.length === 1) byAddress.set(ipv44[0].split("/")[0], port.name);
    }
    for (const p of b.peers) {
      if (p.ip.includes(":")) {
        fail(p, "BGP_IPV6", "The supported EOS peer profile is IPv4 unicast only.");
        continue;
      }
      const neighbor = (cmd) => emit("   neighbor " + p.ip + " " + cmd, p.lines, "Preserve effective BGP neighbor settings");
      neighbor("remote-as " + p.remoteAs);
      if (p.shutdown) neighbor("shutdown");
      if (p.updateSource) {
        const name = /^[\d.]+$/.test(p.updateSource) ? byAddress.get(p.updateSource) : p.updateSource;
        if (!name) fail(p, "BGP_SOURCE", "Resolve the local BGP address to one active interface with exactly one IPv4 address.", /\b(?:update-source|local-address)\s/i);
        else neighbor("update-source " + name);
      }
      if (p.community) neighbor("send-community" + (p.community === "all" ? "" : p.community === "both" ? " standard extended" : " " + p.community));
      if (p.in) neighbor("route-map " + p.in + " in");
      if (p.out) neighbor("route-map " + p.out + " out");
    }
    for (const prefix3 of b.networks) {
      if (prefix3.includes(":")) fail(b, "BGP_IPV6", "IPv6 BGP origination requires a verified address-family profile.");
      else emit("   network " + prefix3, refs.at(prefix3), "Originate the exact IPv4 network");
    }
    if (explicit && b.peers.length) {
      emit("   address-family ipv4", [activation], "Enable only verified IPv4 neighbors");
      for (const p of b.peers) emit("      neighbor " + p.ip + " activate", p.lines, "Activate the IPv4 session");
    }
  }
}

// src/vendors/eos/index.ts
function interfaceName(raw) {
  return raw.replace(/\s/g, "").replace(/^(?:et|eth|ethernet)(?=\d)/i, "Ethernet").replace(/^(?:po|port-channel)(?=\d)/i, "Port-Channel").replace(/^(?:lo|loopback)(?=\d)/i, "Loopback").replace(/^vlan(?=\d)/i, "Vlan").replace(/^(?:ma|management)(?=\d)/i, "Management");
}
function portKind(name) {
  if (name.includes(".")) return "subinterface";
  if (name.startsWith("Loopback")) return "loopback";
  if (name.startsWith("Port-Channel")) return "bundle";
  if (name.startsWith("Management")) return "management";
  if (name.startsWith("Vlan")) return "svi";
  return "physical";
}
function staticRoute2(t, n, ctx) {
  const head = /^(ip|ipv6) route (?:vrf ([\w.-]+) )?([\da-f:.]+)(?:\/(\d+)| ([\d.]+)) (.+)$/i.exec(t);
  if (!head) return;
  const [, family, vrf, network2, cidr, mask, path] = head;
  const ipv6 = family.toLowerCase() === "ipv6";
  if (ipv6 !== network2.includes(":") || ipv6 && mask) return;
  const length = mask ? maskToLength(mask) : Number(cidr);
  if (length < 0 || length > (ipv6 ? 128 : 32)) {
    ctx.issue(n, "EOS_ROUTE_MASK", "Supply a contiguous route mask or valid prefix length.");
    return;
  }
  const route = { prefix: network2 + "/" + length, nextHop: "", vrf, lines: [n] };
  const parts = path.split(" ");
  if (/^(?:ethernet|et|eth|port-channel|po|vlan|null)$/i.test(parts[0]) && /^\d+(?:\/\d+)*$/.test(parts[1])) {
    parts.splice(0, 2, parts[0] + parts[1]);
  }
  if (/^null0$/i.test(parts[0])) {
    route.egress = "Null0";
    parts.shift();
  } else if (/^(?:ethernet|et|eth|port-channel|po|vlan)\d+(?:\/\d+)*$/i.test(parts[0])) {
    route.egress = interfaceName(parts.shift());
  }
  if (parts[0] && /^[\da-f:.]+$/i.test(parts[0]) && /[.:]/.test(parts[0])) {
    if (ipv6 !== parts[0].includes(":") || route.egress === "Null0") return;
    route.nextHop = parts.shift();
  }
  if (!route.egress && !route.nextHop) return;
  if (/^\d+$/.test(parts[0])) route.distance = Number(parts.shift());
  if (/^tag$/i.test(parts[0]) && /^\d+$/.test(parts[1])) {
    route.tag = Number(parts[1]);
    parts.splice(0, 2);
  }
  if (parts.length === 2 && /^name$/i.test(parts[0]) && /^[\w.:-]+$/.test(parts[1])) {
    route.label = parts[1];
    parts.splice(0, 2);
  }
  if (parts.length) return;
  ctx.model.routes.push(route);
  ctx.mark(n, route.prefix);
}
function parseInterface(p, t, n, ctx) {
  let x;
  if (x = /^description\s+(.+)$/i.exec(t)) p.description = x[1];
  else if (/^no description$/i.test(t)) delete p.description;
  else if (/^(no )?shutdown$/i.test(t)) p.shutdown = !/^no /i.test(t);
  else if (/^no switchport$/i.test(t)) p.mode = "routed";
  else if (/^switchport(?: mode access)?$/i.test(t)) p.mode = "access";
  else if (/^switchport mode trunk$/i.test(t)) p.mode = "trunk";
  else if (x = /^switchport access vlan (\d+)$/i.exec(t)) {
    p.access = Number(x[1]);
    p.mode ??= "access";
  } else if (x = /^switchport trunk native vlan (\d+)$/i.exec(t)) p.native = Number(x[1]);
  else if (x = /^switchport trunk allowed vlan (?:(add|remove) )?([\d,-]+)$/i.exec(t)) {
    const ids = expandVlans(x[2]);
    if (!ids.length) return false;
    if (x[1] && !p.allowed) {
      ctx.issue(n, "EOS_TRUNK_BASE", "A VLAN delta needs the initial allowed list.");
    } else if (x[1]?.toLowerCase() === "add") p.allowed = [.../* @__PURE__ */ new Set([...p.allowed, ...ids])].sort((a, b) => a - b);
    else if (x[1]) {
      const removed = new Set(ids);
      p.allowed = p.allowed.filter((id) => !removed.has(id));
    } else p.allowed = ids;
  } else if (x = /^channel-group (\d+) mode (active|passive|on)$/i.exec(t)) {
    p.bundle = Number(x[1]);
    p.lacp = x[2].toLowerCase();
  } else if (x = /^vrf (?:forwarding )?([\w.-]+)$/i.exec(t)) {
    if (p.addresses.length && p.vrf !== x[1]) ctx.issue(n, "EOS_VRF_ORDER", "Changing an interface VRF can clear its addressing. Verify effective addresses.");
    p.vrf = x[1];
  } else if (x = /^(ip|ipv6) address ([\da-f:.]+\/\d+)( secondary)?$/i.exec(t)) {
    const v6 = x[1].toLowerCase() === "ipv6";
    if (v6 !== x[2].includes(":")) return false;
    if (!v6 && !x[3]) {
      const primary = p.addresses.findIndex((a) => !a.includes(":"));
      if (primary !== -1) {
        const previous = settingLine(p, ctx.lines, /^ip\s+address\s+[\d.]+\/\d+$/i);
        if (previous !== p.lines[0]) {
          ctx.omit(previous, "A later command replaces this primary IPv4 address. Verify the final value.", "setting");
          p.lines = p.lines.filter((line) => line !== previous);
        }
        p.addresses[primary] = x[2];
      }
    }
    if (x[3] && !p.addresses.some((a) => !a.includes(":"))) ctx.issue(n, "EOS_SECONDARY", "A secondary address has no primary IPv4 address.");
    if (!p.addresses.includes(x[2])) p.addresses.push(x[2]);
  } else if (x = /^no (ip|ipv6) address$/i.exec(t)) {
    p.addresses = p.addresses.filter((a) => a.includes(":") !== (x[1].toLowerCase() === "ipv6"));
  } else if (x = /^ip access-group ([\w.-]+) (in|out)$/i.exec(t)) p[x[2].toLowerCase() === "in" ? "aclIn" : "aclOut"] = x[1];
  else if (x = /^ip ospf area ([\d.]+)$/i.exec(t)) p.ospfArea = x[1];
  else if (x = /^mtu (\d+)$/i.exec(t)) p.mtu = Number(x[1]);
  else if (x = /^speed ((?:forced |auto )?(?:\d+[gm]?(?:full|half)?|auto))$/i.exec(t)) p.speed = x[1];
  else return false;
  p.lines.push(n);
  ctx.mark(n, p.name);
  return true;
}
function parseAcl(t, name, seq, lines) {
  const m = /^(?:(\d+) )?(permit|deny) (tcp|udp|icmp|ip) (any|host [\d.]+|[\d.]+\/\d+) (any|host [\d.]+|[\d.]+\/\d+)(?: eq (\d+|ssh|www|https|domain))?$/i.exec(t);
  if (!m || m[6] && !/^(tcp|udp)$/i.test(m[3])) return;
  const endpoint5 = (s) => s.toLowerCase().replace(/^host (.+)$/, "$1/32");
  const wellKnown = { ssh: "22", www: "80", https: "443", domain: "53" };
  return {
    lines,
    name,
    seq: m[1] ? Number(m[1]) : seq,
    action: m[2].toLowerCase(),
    protocol: m[3].toLowerCase(),
    src: endpoint5(m[4]),
    dst: endpoint5(m[5]),
    port: wellKnown[m[6]?.toLowerCase()] ?? m[6]
  };
}
function parsePrefix(t, name, seq, lines, v6) {
  const m = /^(?:seq (\d+) )?(permit|deny) ([\da-f:.]+\/\d+)(?: ge (\d+))?(?: le (\d+))?$/i.exec(t);
  if (!m || v6 !== m[3].includes(":")) return;
  return {
    name,
    seq: m[1] ? Number(m[1]) : seq,
    action: m[2].toLowerCase(),
    prefix: m[3],
    lines,
    ge: m[4] ? Number(m[4]) : void 0,
    le: m[5] ? Number(m[5]) : void 0
  };
}
function parseBgp(ctx, t, n, state) {
  const { neighbors, groups: groups2, origins } = state;
  const bgp = ctx.model.bgp;
  let x;
  if (x = /^router-id ([\d.]+)$/i.exec(t)) bgp.routerId = x[1];
  else if (/^(?:no )?bgp default ipv4-unicast$/i.test(t)) state.defaultActive = !/^no /i.test(t);
  else if (x = /^network ([\d.]+\/\d+)$/i.exec(t)) {
    if (!origins.has(x[1])) {
      origins.add(x[1]);
      bgp.networks.push(x[1]);
    }
  } else if (x = /^distance bgp (\d+)(?: (\d+) (\d+))?$/i.exec(t)) {
    bgp.distance = [Number(x[1]), Number(x[2] ?? x[1]), Number(x[3] ?? x[1])];
    if (bgp.distance.some((d) => d < 1 || d > 255)) ctx.issue(n, "EOS_BGP_DISTANCE", "Use a BGP administrative distance from 1 to 255 for each route class.");
  } else if (/^(?:no|default) distance bgp$/i.test(t)) {
    delete bgp.distance;
  } else if (x = /^maximum-paths (\d+)(?: ecmp (\d+))?$/i.exec(t)) {
    bgp.maximumPaths = Number(x[1]);
    bgp.ecmpLimit = x[2] ? Number(x[2]) : void 0;
    if (bgp.ecmpLimit !== void 0 && (bgp.ecmpLimit < bgp.maximumPaths || bgp.ecmpLimit > 65535)) {
      ctx.issue(n, "EOS_ECMP", "The forwarding limit must be at least the BGP parallel path count and fit the target ECMP group.");
    } else if (ctx.target !== "eos" && bgp.ecmpLimit !== void 0 && bgp.ecmpLimit !== bgp.maximumPaths) {
      ctx.issue(n, "EOS_ECMP", "The selected profile cannot represent distinct BGP and forwarding path limits.");
    }
  } else if (/^(?:no|default) maximum-paths$/i.test(t)) {
    delete bgp.maximumPaths;
    delete bgp.ecmpLimit;
  } else if (x = /^(no )?neighbor ([\w.-]+) (.+)$/i.exec(t)) {
    const [, negated, id, command] = x;
    if (negated && !/^(?:activate|shutdown)$/i.test(command)) return false;
    const isGroup = !/^\d+\.\d+\.\d+\.\d+$/.test(id);
    const store = isGroup ? groups2 : neighbors;
    const peer = store.get(id) ?? { ip: id, remoteAs: "", lines: [] };
    if (x = /^remote-as (\d+)$/i.exec(command)) peer.remoteAs = x[1];
    else if (x = /^route-map ([\w.-]+) (in|out)$/i.exec(command)) peer[x[2].toLowerCase() === "in" ? "in" : "out"] = x[1];
    else if (x = /^update-source ([a-z-]+ ?[\d/.]+)$/i.exec(command)) peer.updateSource = interfaceName(x[1]);
    else if (x = /^send-community (extended|standard|extended standard|standard extended)$/i.exec(command)) {
      peer.community = x[1].includes(" ") ? "both" : x[1].toLowerCase();
    } else if (/^send-community$/i.test(command)) peer.community = "all";
    else if (/^send-community .*large.*$/i.test(command)) {
      ctx.issue(n, "EOS_LARGE_COMMUNITY", "An explicit subset with large communities needs a verified representation on the target.");
    } else if (/^shutdown$/i.test(command)) peer.shutdown = !negated;
    else if (/^activate$/i.test(command)) state.activation.set(id, { active: !negated, line: n });
    else if ((x = /^peer[ -]group ([\w.-]+)$/i.exec(command)) && !isGroup) peer.group = x[1];
    else if (!(isGroup && /^peer[ -]group$/i.test(command))) return false;
    peer.lines.push(n);
    store.set(id, peer);
    ctx.mark(n, "BGP " + id);
    return true;
  } else if (!/^(?:address-family ipv4(?: unicast)?|exit-address-family)$/i.test(t)) return false;
  bgp.lines.push(n);
  ctx.mark(n, "BGP");
  return true;
}
function parse2(ctx) {
  const m = ctx.model;
  let scope = { type: "global" };
  const peers = /* @__PURE__ */ new Map(), groups2 = /* @__PURE__ */ new Map();
  const passive = /* @__PURE__ */ new Map();
  const seq = /* @__PURE__ */ new Map();
  const bgpState = { neighbors: peers, groups: groups2, origins: /* @__PURE__ */ new Set(), defaultActive: true, activation: /* @__PURE__ */ new Map() };
  const vrfByName = /* @__PURE__ */ new Map();
  const forwarding = /* @__PURE__ */ new Map();
  const definedFilters = /* @__PURE__ */ new Map();
  const vlanMap = /* @__PURE__ */ new Map();
  let vlanWork = 0;
  let routedDefault = false;
  let ended = false;
  function addPrefix(text, name, n, header, ipv6) {
    const key2 = "p:" + name;
    const r = parsePrefix(text, name, (seq.get(key2) ?? 0) + 10, header === n ? [n] : [header, n], ipv6);
    if (r) {
      if (r.seq > 65535) ctx.issue(n, "EOS_PREFIX_SEQ", "EOS prefix-list sequence numbers must be in the range 0–65535.");
      seq.set(key2, Math.max(r.seq, seq.get(key2) ?? 0));
      m.prefixes.push(r);
      ctx.mark(n, name);
    }
  }
  for (const { n, text, indent, skip } of ctx.lines) {
    if (skip) continue;
    const t = text.trim().replace(/\s+/g, " ");
    if (!t || t.startsWith("!")) {
      ctx.omit(n, "Formatting or comment");
      continue;
    }
    if (ended) {
      ctx.issue(n, "EOS_TRAILING", "Commands after end may be a second configuration. Supply one complete export.");
      continue;
    }
    if (/^(exit|end|configure terminal)$/i.test(t)) {
      ended = /^end$/i.test(t);
      ctx.omit(n, "EOS mode delimiter");
      scope = { type: "global" };
      continue;
    }
    let x;
    if (indent > 0 && scope.type !== "global") {
      switch (scope.type) {
        case "port":
          parseInterface(scope.port, /^description /i.test(t) ? text.trim() : t, n, ctx);
          break;
        case "vlan":
          if ((x = /^name ([\w.-]+)$/i.exec(t)) && scope.vlans.length === 1) {
            const v = scope.vlans[0];
            v.name = x[1];
            v.lines.push(n);
            ctx.mark(n, "VLAN " + v.id);
          }
          break;
        case "acl": {
          if (/^(?:\d+ )?remark(?: |$)/i.test(t)) {
            ctx.omit(n, "Non-executable ACL remark");
            break;
          }
          const key2 = "a:" + scope.name;
          const rule = parseAcl(t, scope.name, (seq.get(key2) ?? 0) + 10, [scope.line, n]);
          if (rule) {
            seq.set(key2, Math.max(rule.seq, seq.get(key2) ?? 0));
            m.acls.push(rule);
            ctx.mark(n, scope.name);
          }
          break;
        }
        case "prefix":
          addPrefix(t, scope.name, n, scope.line, !!scope.ipv6);
          break;
        case "policy": {
          const p = scope.policy;
          if (x = /^match ip address prefix-list ([\w.-]+)$/i.exec(t)) {
            if (p.prefixList && p.prefixList !== x[1]) ctx.issue(n, "EOS_MULTIPLE_MATCH", "Multiple prefix-list matches cannot be collapsed into one term.");
            p.prefixList = x[1];
          } else if (x = /^set local-preference (\d+)$/i.exec(t)) p.localPref = Number(x[1]);
          else if (x = /^set metric (\d+)$/i.exec(t)) p.metric = Number(x[1]);
          else break;
          p.lines.push(n);
          ctx.mark(n, p.name);
          break;
        }
        case "bgp":
          parseBgp(ctx, t, n, bgpState);
          break;
        case "ospf": {
          const o = m.ospf;
          if (x = /^router-id ([\d.]+)$/i.exec(t)) o.routerId = x[1];
          else if (x = /^network ([\d.]+\/\d+) area ([\d.]+)$/i.exec(t)) o.networks.push({ prefix: x[1], area: x[2] });
          else if (x = /^network ([\d.]+) ([\d.]+) area ([\d.]+)$/i.exec(t)) {
            const length = wildcardToLength(x[2]);
            if (length < 0) {
              ctx.issue(n, "EOS_OSPF_MASK", "OSPF wildcard does not form a CIDR prefix.");
              break;
            }
            o.networks.push({ prefix: x[1] + "/" + length, area: x[3] });
          } else if (/^redistribute connected$/i.test(t)) o.redistributeConnected = true;
          else if (x = /^(no )?passive-interface (default|[a-z-]+ ?[\d/.]+)$/i.exec(t)) {
            passive.set(/^default$/i.test(x[2]) ? "default" : interfaceName(x[2]), { value: !x[1], line: n });
          } else break;
          o.lines.push(n);
          ctx.mark(n, "OSPF");
          break;
        }
      }
      continue;
    }
    scope = { type: "global" };
    if (x = /^hostname ([\w.-]+)$/i.exec(t)) {
      m.hostname = x[1];
      m.hostnameLines.push(n);
      ctx.mark(n, "Hostname");
    } else if (x = /^interface ((?:ethernet|eth|et|port-channel|po|loopback|lo|management|ma|vlan) ?\d+(?:\/\d+)*(?:\.\d+)?)$/i.exec(t)) {
      const name = interfaceName(x[1]), kind2 = portKind(name);
      const port = getPort(m, name, n, kind2);
      scope = { type: "port", port };
      ctx.mark(n, name);
      if (kind2 === "subinterface") ctx.issue(n, "EOS_SUBINTERFACE", "Tag encapsulation on an EOS subinterface requires a verified target profile.");
    } else if (x = /^switchport default mode (access|routed)$/i.exec(t)) {
      routedDefault = x[1].toLowerCase() === "routed";
      ctx.omit(n, "The default port mode is used for the listed interfaces only. Verify unlisted ports independently.", "setting");
    } else if (x = /^(no )?(ip routing|ipv6 unicast-routing)(?: vrf ([\w.-]+))?$/i.exec(t)) {
      const ipv6 = x[2].toLowerCase().startsWith("ipv6");
      if (x[3]) {
        const key2 = (ipv6 ? "6:" : "4:") + x[3];
        forwarding.set(key2, { enabled: !x[1], line: n });
      } else m[ipv6 ? "ipv6Routing" : "ipRouting"] = !x[1];
      ctx.mark(n, ipv6 ? "IPv6 forwarding" : "IPv4 forwarding");
    } else if (x = /^vrf (?:instance|definition) ([\w.-]+)$/i.exec(t)) {
      scope = { type: "vrf" };
      const v = vrfByName.get(x[1]) ?? { name: x[1], lines: [] };
      if (!vrfByName.has(x[1])) {
        m.vrfs.push(v);
        vrfByName.set(x[1], v);
      }
      v.lines.push(n);
      ctx.mark(n, x[1]);
    } else if (x = /^vlan ([\d,-]+)$/i.exec(t)) {
      const ids = expandVlans(x[1]);
      if (!ids.length || (vlanWork += ids.length) > 16384) {
        ctx.issue(n, "EOS_VLAN_RANGE", "Supply bounded, valid VLAN ranges and reduce repeated definitions.");
        continue;
      }
      const vlans = ids.map((id) => {
        const existing = vlanMap.get(id);
        if (existing) {
          existing.lines.push(n);
          return existing;
        }
        const v = { id, lines: [n] };
        m.vlans.push(v);
        vlanMap.set(id, v);
        return v;
      });
      scope = { type: "vlan", vlans };
      ctx.mark(n, "VLAN " + x[1]);
    } else if (/^ip(?:v6)? route /i.test(t)) {
      staticRoute2(t, n, ctx);
    } else if (x = /^ip access-list ([\w.-]+)$/i.exec(t)) {
      definedFilters.set("a:" + x[1], n);
      scope = { type: "acl", name: x[1], line: n };
      ctx.mark(n, x[1]);
    } else if (x = /^(ip|ipv6) prefix-list ([\w.-]+)(?: (.+))?$/i.exec(t)) {
      const ipv6 = x[1].toLowerCase() === "ipv6";
      if (x[3]) addPrefix(x[3], x[2], n, n, ipv6);
      else {
        definedFilters.set("p:" + x[2], n);
        scope = { type: "prefix", name: x[2], line: n, ipv6 };
        ctx.mark(n, x[2]);
      }
    } else if (x = /^route-map ([\w.-]+)(?: (permit|deny))?(?: (\d+))?$/i.exec(t)) {
      const policy = { name: x[1], action: (x[2] ?? "permit").toLowerCase(), seq: Number(x[3] ?? 10), lines: [n] };
      if (policy.seq < 1 || policy.seq > 16777215) ctx.issue(n, "EOS_POLICY_SEQ", "An EOS route-map term needs a sequence number from 1 to 16777215.");
      m.policies.push(policy);
      scope = { type: "policy", policy };
      ctx.mark(n, policy.name);
    } else if (x = /^router bgp (\d+)$/i.exec(t)) {
      if (m.bgp && m.bgp.asn !== x[1]) {
        ctx.issue(n, "EOS_BGP_AS", "Multiple BGP instances need independent translation.");
        continue;
      }
      m.bgp ??= { asn: x[1], networks: [], peers: [], lines: [] };
      m.bgp.lines.push(n);
      scope = { type: "bgp" };
      ctx.mark(n, "BGP");
    } else if (x = /^router ospf (\d+)$/i.exec(t)) {
      if (m.ospf && m.ospf.process !== x[1]) {
        ctx.issue(n, "EOS_OSPF_PROCESS", "Multiple OSPF processes cannot be combined.");
        continue;
      }
      m.ospf ??= { process: x[1], networks: [], lines: [] };
      m.ospf.lines.push(n);
      scope = { type: "ospf" };
      ctx.mark(n, "OSPF");
    }
  }
  for (const [key2, n] of definedFilters) {
    if (!seq.has(key2)) ctx.issue(n, "EOS_EMPTY_FILTER", "Supply the missing filter entries. Empty or truncated filters cannot be migrated safely.");
  }
  for (const [key2, state] of forwarding) {
    const v = vrfByName.get(key2.slice(2));
    if (!v) {
      ctx.issue(state.line, "EOS_VRF_UNDEFINED", "The routing directive needs a defined VRF instance.");
      continue;
    }
    v[key2.startsWith("6:") ? "ipv6Routing" : "ipRouting"] = state.enabled;
    v.lines.push(state.line);
  }
  for (const p of m.ports) {
    if ((p.kind === "physical" || p.kind === "bundle") && p.bundle === void 0) p.mode ??= routedDefault ? "routed" : "access";
    const at = (pattern) => settingLine(p, ctx.lines, pattern);
    if (p.mode && p.mode !== "routed" && p.addresses.length) ctx.issue(at(/^(?:ip|ipv6)\s+address\s/i), "EOS_SWITCHED_IP", "A switched interface has an IP address. Verify the routed-mode prerequisite.");
    if (p.mode === "trunk" && !p.allowed?.length && p.bundle === void 0) ctx.issue(at(/^switchport\s+(?:mode\s+trunk|trunk\s+allowed)/i), "EOS_OPEN_TRUNK", "Supply an explicit nonempty list of VLANs for this trunk.");
    if (p.bundle === void 0 && (p.mode !== "trunk" && (p.native !== void 0 || p.allowed) || p.mode !== "access" && p.access !== void 0)) {
      const field2 = p.mode !== "access" && p.access !== void 0 ? /^switchport\s+access\s+vlan/i : /^switchport\s+trunk\s+(?:native|allowed)/i;
      ctx.issue(at(field2), "EOS_PORT_MODE", "Review inactive VLAN settings and explicitly select the intended switchport mode.");
    }
    if (p.vrf) for (const v6 of new Set(p.addresses.map((ip) => ip.includes(":")))) {
      if (!forwarding.get((v6 ? "6:" : "4:") + p.vrf)?.enabled)
        ctx.issue(at(v6 ? /^ipv6\s+address\s/i : /^ip\s+address\s/i), "EOS_VRF_ROUTING", "Confirm forwarding for this VRF and address family before migration.");
    }
    const state = passive.get(p.name) ?? passive.get("default");
    if (state) {
      p.passive = state.value;
      if (!p.lines.includes(state.line)) p.lines.push(state.line);
    }
  }
  for (const r of m.routes) {
    if (r.vrf && !forwarding.get((r.prefix.includes(":") ? "6:" : "4:") + r.vrf)?.enabled) {
      ctx.issue(r.lines[0], "EOS_VRF_ROUTING", "Confirm forwarding for this VRF and address family before migrating a route.");
    }
  }
  for (const [name, state] of passive) {
    if (name !== "default" && !m.ports.some((p) => p.name === name)) ctx.issue(state.line, "EOS_PASSIVE_PORT", "OSPF passive-interface refers to an undefined interface.");
  }
  const usedGroups = /* @__PURE__ */ new Set();
  for (const p of peers.values()) {
    const base2 = p.group ? groups2.get(p.group) : void 0;
    if (p.group) usedGroups.add(p.group);
    if (p.group && !base2) ctx.issue(settingLine(p, ctx.lines, /^neighbor\s+\S+\s+peer[ -]group\s+/i), "EOS_PEER_GROUP", "Define the referenced peer group before translation.");
    const af = bgpState.activation.get(p.ip) ?? (p.group ? bgpState.activation.get(p.group) : void 0);
    if (!(af?.active ?? bgpState.defaultActive)) {
      ctx.issue(af?.line ?? p.lines[0], "EOS_BGP_INACTIVE", "An inactive IPv4 neighbor cannot be migrated as an active session. Review address-family activation.");
    }
    m.bgp.peers.push(base2 ? { ...base2, ...p, remoteAs: p.remoteAs || base2.remoteAs, lines: [...base2.lines, ...p.lines] } : p);
  }
  for (const group of groups2.values()) {
    if (!usedGroups.has(group.ip)) ctx.issue(group.lines[0], "EOS_UNUSED_GROUP", "Unattached BGP peer-group settings need separate review.");
  }
}

// src/vendors/junos/index.ts
var junos_exports = {};
__export(junos_exports, {
  parse: () => parse3,
  render: () => render3
});

// src/vendors/junos/syntax.ts
function statements(ctx) {
  const leaves = [];
  const frames = [];
  const disabled = /* @__PURE__ */ new Set();
  let pending = [];
  let spans = [];
  let comment = 0;
  let limit = false;
  let mode2;
  const fail = (n, reason) => ctx.issue(n, "JUNOS_SYNTAX", reason);
  function add(leaf) {
    const { n, words } = leaf;
    if (limit) return;
    if (leaves.length >= 3e4) {
      fail(n, "Expanded Junos statements exceed the supported 30,000-line limit.");
      limit = true;
      return;
    }
    const open = words.indexOf("[");
    if (open === -1 && !words.includes("]")) {
      leaves.push(leaf);
      return;
    }
    const hops = words.slice(open + 1, -1);
    if (open < 1 || words[open - 1] !== "next-hop" || words.at(-1) !== "]" || !hops.length || !hops.every((h) => /^[a-fA-F0-9.:]+$/.test(h)) || words.indexOf("]") !== words.length - 1) {
      fail(n, "Only complete static next-hop address lists are supported. Review the list and its order.");
      return;
    }
    const path = words.slice(0, open);
    if (leaves.length + hops.length > 3e4) {
      fail(n, "Expanded Junos statements exceed the supported 30,000-line limit.");
      limit = true;
      return;
    }
    for (const hop of hops) leaves.push({ ...leaf, words: [...path, hop] });
  }
  for (const line of ctx.lines) {
    const { n, text, skip } = line;
    if (skip) continue;
    const tokens = [];
    let hadComment = !!comment;
    for (let i = 0; i < text.length; ) {
      if (comment) {
        const close = text.indexOf("*/", i);
        if (close < 0) break;
        comment = 0;
        i = close + 2;
      } else if (/\s/.test(text[i])) i++;
      else if (text.startsWith("/*", i)) {
        hadComment = true;
        comment = n;
        i += 2;
      } else if (text[i] === "#") {
        hadComment = true;
        break;
      } else if ("{};[]".includes(text[i])) tokens.push({ value: text[i++] });
      else if (text[i] === '"') {
        let word = "";
        i++;
        while (i < text.length && text[i] !== '"') {
          if (text[i] === "\\" && i + 1 < text.length) {
            i++;
            if (!['"', "\\"].includes(text[i])) fail(n, "Unsupported escape in a quoted value.");
          }
          word += text[i++];
        }
        if (i === text.length) fail(n, "Close the quoted value before the end of the line.");
        else i++;
        tokens.push({ value: word, quoted: true });
      } else {
        const start = i++;
        while (i < text.length && !/[\s{};[\]"#]/.test(text[i]) && !text.startsWith("/*", i)) i++;
        tokens.push({ value: text.slice(start, i) });
      }
    }
    if (!tokens.length) {
      ctx.omit(n, "Junos comment");
      continue;
    }
    if (hadComment) line.text = tokens.map((t) => t.quoted ? JSON.stringify(t.value) : t.value).join(" ");
    const first = tokens[0].value;
    if (first === "set" || first === "deactivate") {
      if (mode2 === "tree" || tokens.length < 3 || tokens.length > 128 || tokens.some((t) => !t.quoted && /^[{};]$/.test(t.value))) {
        fail(n, "Expected one complete set statement per line. Check lists and mixed input formats.");
        continue;
      }
      mode2 = "set";
      const words = tokens.slice(1).map((t) => t.value);
      if (first === "deactivate") {
        if (words.includes("[") || words.includes("]")) {
          fail(n, "Expand deactivation lists to individual paths before conversion.");
          continue;
        }
        disabled.add(JSON.stringify(words));
        ctx.omit(n, "Deactivated Junos configuration path");
      } else add({ n, words, lines: [n] });
      continue;
    }
    if (mode2 === "set" || ["delete", "replace:", "activate", "insert", "rename"].includes(first)) {
      fail(n, "Import a complete Junos configuration instead of edits or mixed syntax.");
      continue;
    }
    mode2 = "tree";
    for (const token of tokens) {
      const word = token.value;
      if (token.quoted || !["{", "}", ";"].includes(word)) {
        if (pending.length >= 128) {
          fail(n, "Statement too long. Check missing semicolons.");
          return [];
        }
        pending.push(word);
        if (spans.at(-1) !== n) spans.push(n);
        continue;
      }
      if (word === "}") {
        if (pending.length) fail(n, "Missing semicolon before closing brace.");
        const frame = frames.pop();
        if (!frame) fail(n, "Unmatched closing brace.");
        else if (!frame.hasContent && !frame.inactive) fail(frame.n, "Empty block. Verify that all settings were exported.");
        ctx.omit(n, "End of Junos block");
      } else {
        const parent = frames.at(-1);
        if (parent) parent.hasContent = true;
        const inactive = pending[0] === "inactive:" || !!parent?.inactive;
        if (pending[0] === "inactive:") pending.shift();
        if (!pending.length) fail(n, "Missing Junos statement or block name.");
        if (word === "{") {
          if (frames.length >= 32) {
            fail(n, "Junos hierarchy exceeds the nesting limit.");
            return [];
          }
          const lines = [.../* @__PURE__ */ new Set([...spans, n])];
          frames.push({ n, words: pending, lines, inactive, hasContent: false });
          for (const row of lines) ctx.omit(row, inactive ? "Inactive Junos configuration" : "Junos block context");
        } else if (inactive) {
          for (const line2 of spans) ctx.omit(line2, "Inactive Junos configuration");
          ctx.omit(n, "Inactive Junos configuration");
        } else {
          const lines = [.../* @__PURE__ */ new Set([...frames.flatMap((f) => f.lines), ...spans, n])];
          for (const line2 of spans) if (line2 !== n) ctx.omit(line2, "Continued Junos statement");
          add({ n, words: frames.flatMap((f) => f.words).concat(pending), lines });
        }
      }
      pending = [];
      spans = [];
    }
  }
  if (comment) fail(comment, "Unclosed block comment.");
  if (pending.length) fail(spans[0], "Incomplete Junos statement. Check the semicolon.");
  if (frames.length) fail(frames[0].n, "Truncated Junos hierarchy. Close all blocks.");
  if (!disabled.size) return leaves;
  return leaves.filter((leaf) => {
    for (let i = 1; i <= Math.min(leaf.words.length, 128); i++) {
      if (disabled.has(JSON.stringify(leaf.words.slice(0, i)))) {
        ctx.omit(leaf.n, "Inactive Junos configuration");
        return false;
      }
    }
    return true;
  });
}

// src/vendors/junos/policy.ts
var identifier = (value) => typeof value === "string" && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,62}$/.test(value);
var asn2 = (value) => /^\d{1,10}$/.test(value) && Number(value) > 0 && Number(value) < 4294967295;
var v42 = /^(?:\d{1,3}\.){3}\d{1,3}$/;
var prefix2 = /^(?:\d{1,3}\.){3}\d{1,3}\/\d{1,2}$/;
function parseBgp2(ctx, leaves, routerId, routerLines = []) {
  const m = ctx.model;
  const groups2 = /* @__PURE__ */ new Map();
  const terms = /* @__PURE__ */ new Map();
  const seq = /* @__PURE__ */ new Map();
  const block = (n, msg) => ctx.issue(n, "JUNOS_POLICY", msg);
  let local;
  const bgpLines = [];
  for (const { words: w, lines, n } of leaves) {
    if (w[0] === "routing-options" && w.length === 3 && asn2(w[2])) {
      if (local && local !== w[2]) block(n, "Conflicting local autonomous systems.");
      local = w[2];
      bgpLines.push(...lines);
      ctx.mark(n, "Autonomous system");
    } else if (w[0] === "protocols" && w[2] === "group" && identifier(w[3])) {
      const group = groups2.get(w[3]) ?? { lines: [], neighbors: /* @__PURE__ */ new Map() };
      groups2.set(w[3], group);
      const neighbor = w[4] === "neighbor";
      const [key2, value, ...extra] = w.slice(neighbor ? 6 : 4);
      let settings = group;
      if (neighbor) {
        if (!v42.test(w[5])) {
          block(n, "Only IPv4 unicast BGP peer addresses are supported.");
          continue;
        }
        settings = group.neighbors.get(w[5]) ?? { lines: [] };
        group.neighbors.set(w[5], settings);
      }
      if (extra.length) {
        block(n, "Multiple policies or additional peer settings require explicit validation.");
        continue;
      }
      if (key2 === "type" && !neighbor && (value === "internal" || value === "external")) {
        if (group.type && group.type !== value) block(n, "Conflicting BGP group types.");
        group.type = value;
      } else if (key2 === "peer-as" && asn2(value)) {
        if (settings.as && settings.as !== value) block(n, "Conflicting peer AS declarations.");
        settings.as = value;
      } else if ((key2 === "import" || key2 === "export") && identifier(value)) {
        const direction = key2 === "import" ? "in" : "out";
        if (settings[direction] && settings[direction] !== value) block(n, "A BGP policy chain needs manual evaluation.");
        settings[direction] = value;
      } else if (!neighbor || key2 != null) {
        block(n, "Unsupported Junos BGP option. Resolve before enabling the session.");
        continue;
      }
      settings.lines.push(...lines);
      bgpLines.push(...lines);
      ctx.mark(n, "BGP group");
    } else if (w[0] === "policy-options" && w[1] === "prefix-list" && w.length === 4 && identifier(w[2]) && prefix2.test(w[3])) {
      const next = (seq.get(w[2]) ?? 0) + 5;
      seq.set(w[2], next);
      m.prefixes.push({ name: w[2], seq: next, prefix: w[3], action: "permit", lines });
      ctx.mark(n, w[2]);
    } else if (w[0] === "policy-options" && w[1] === "policy-statement" && identifier(w[2]) && w[3] === "term" && identifier(w[4])) {
      const byName = terms.get(w[2]) ?? /* @__PURE__ */ new Map();
      terms.set(w[2], byName);
      const term = byName.get(w[4]) ?? { lines: [] };
      byName.set(w[4], term);
      const [section, key2, value, modifier, ...more] = w.slice(5);
      if (!more.length && section === "from" && identifier(value) && (key2 === "prefix-list" && !modifier || key2 === "prefix-list-filter" && modifier === "exact")) {
        if (term.list && term.list !== value) block(n, "Multiple prefix matches in one policy term are unsupported.");
        term.list = value;
      } else if (w.length === 8 && section === "from" && key2 === "protocol" && value === "bgp") {
        term.bgp = true;
      } else if (w.length === 7 && section === "then" && (key2 === "accept" || key2 === "reject")) {
        if (term.action) block(n, "A term has multiple final actions.");
        term.action = key2 === "accept" ? "permit" : "deny";
      } else if (w.length === 8 && section === "then" && key2 === "local-preference" && /^\d+$/.test(value)) {
        term.localPref = Number(value);
      } else {
        block(n, "Translate only exact prefix-list matches, local preference and terminal accept or reject actions.");
        continue;
      }
      term.lines.push(...lines);
      ctx.mark(n, w[2]);
    } else block(n, "Unsupported policy or BGP option. Review group inheritance and routing defaults.");
  }
  if (groups2.size) {
    if (!local) block(bgpLines[0], "Specify a global autonomous system for Junos BGP.");
    const bgp = m.bgp = { asn: local ?? "", routerId, lines: [.../* @__PURE__ */ new Set([...bgpLines, ...routerLines])], peers: [], networks: [] };
    for (const group of groups2.values()) {
      if (!group.neighbors.size) block(group.lines[0], "BGP group has no peer.");
      for (const [ip, peer] of group.neighbors) {
        const remoteAs = peer.as ?? group.as ?? (group.type === "internal" ? local : void 0);
        if (!remoteAs || group.type && group.type === "internal" !== (remoteAs === local)) {
          block(peer.lines.at(-1), "Specify the peer AS and resolve the BGP group type.");
          continue;
        }
        bgp.peers.push({
          ip,
          remoteAs,
          in: peer.in ?? group.in,
          out: peer.out ?? group.out,
          community: "both",
          lines: [.../* @__PURE__ */ new Set([...group.lines, ...peer.lines])]
        });
      }
    }
  } else if (local) block(bgpLines[0], "An autonomous system without a BGP group needs manual review.");
  const out = new Set(m.bgp?.peers.map((p) => p.out));
  for (const [name, ordered2] of terms) {
    let seq2 = 0;
    const last = [...ordered2.values()].at(-1);
    if (!last.action || last.list || last.bgp && !out.has(name)) {
      block(last.lines.at(-1) ?? 1, "Add an explicit terminal action. Junos policy fall-through may differ from a route map.");
    }
    for (const [termName, t] of ordered2) {
      if (!t.action) {
        block(t.lines.at(-1) ?? 1, "Each active policy term must terminate.");
        continue;
      }
      if (out.has(name) && t.action === "permit" && !t.bgp) {
        block(t.lines.at(-1), "This export can originate non-BGP routes. Verify eligible local prefixes before converting.");
      }
      if (t === last && termName === "RS-DEFAULT" && t.action === "deny" && !t.list && !t.bgp && !t.localPref) continue;
      seq2 += 10;
      m.policies.push({ name, seq: seq2, action: t.action, prefixList: t.list, localPref: t.localPref, lines: t.lines });
    }
  }
}
function renderBgp(m, emit, block) {
  const bgp = m.bgp;
  const outbound = new Set(bgp?.peers.map((p) => p.out));
  for (const p of m.prefixes) {
    if (p.action !== "permit" || p.ge != null || p.le != null || !identifier(p.name) || !prefix2.test(p.prefix)) {
      block(p.lines, "Junos prefix-list translation supports exact IPv4 permits. Ranges and deny sequences need ordered route filters.");
      continue;
    }
    emit("set policy-options prefix-list " + p.name + " " + p.prefix, p.lines);
  }
  const grouped = /* @__PURE__ */ new Map();
  for (const p of m.policies) {
    if (p.metric != null) {
      block(p.lines, "An explicit route-map metric needs a verified Junos policy action in the attached protocol.", /^set\s+metric\b/i);
      continue;
    }
    if (!identifier(p.name) || p.prefixList && !identifier(p.prefixList)) {
      block(p.lines, "Review the policy name or referenced prefix list.", /^(?:route-map|match)\b/i);
      continue;
    }
    const rules = grouped.get(p.name) ?? [];
    rules.push(p);
    grouped.set(p.name, rules);
  }
  for (const [name, rules] of grouped) {
    const stem = "set policy-options policy-statement " + name + " term ";
    for (const p of rules.sort((a, b) => a.seq - b.seq)) {
      const term = stem + "T" + p.seq + " ";
      if (outbound.has(name) && p.action === "permit") emit(term + "from protocol bgp", p.lines, "Prevent unrequested local origination on export");
      if (p.prefixList) emit(term + "from prefix-list " + p.prefixList, p.lines);
      if (p.localPref != null) emit(term + "then local-preference " + p.localPref, p.lines);
      emit(term + "then " + (p.action === "permit" ? "accept" : "reject"), p.lines);
    }
    const last = rules.at(-1);
    if (last.prefixList || outbound.has(name) && last.action === "permit") {
      emit(stem + "RS-DEFAULT then reject", last.lines, "Make the route map implicit deny explicit");
    }
  }
  if (!bgp) return;
  if (!asn2(bgp.asn)) {
    block(bgp.lines, "Check the local BGP AS number.", /^router\s+bgp\b/i);
    return;
  }
  if (bgp.networks.length) block(bgp.lines, "Network origination requires a separately verified Junos export policy.", /^network\s+/i);
  if (bgp.maximumPaths != null) block(bgp.lines, "Multipath requires a separately verified Junos path-selection policy.", /^maximum-paths\s+/i);
  emit("set routing-options autonomous-system " + bgp.asn, bgp.lines);
  for (const [i, p] of bgp.peers.entries()) {
    if (p.community !== "both" && p.community !== "all") {
      block(
        p.lines,
        "Junos can propagate communities that this source peer does not send. Verify an explicit community policy before migration.",
        /^neighbor\s+\S+\s+(?:send-community|remote-as)\b/i
      );
    }
    if (!v42.test(p.ip) || !asn2(p.remoteAs) || p.in && !identifier(p.in) || p.out && !identifier(p.out) || p.shutdown || p.updateSource) {
      block(
        p.lines,
        "Verify the BGP peer family, policy identifiers, update source and shutdown state.",
        /^neighbor\s+\S+\s+(?:update-source|shutdown|remote-as)\b/i
      );
      continue;
    }
    const group = "set protocols bgp group PEER-" + (i + 1) + " ";
    emit(group + "type " + (p.remoteAs === bgp.asn ? "internal" : "external"), p.lines);
    if (p.remoteAs !== bgp.asn) emit(group + "peer-as " + p.remoteAs, p.lines);
    if (p.in) emit(group + "import " + p.in, p.lines);
    if (p.out) emit(group + "export " + p.out, p.lines);
    emit(group + "neighbor " + p.ip, p.lines);
  }
}

// src/vendors/junos/static.ts
var destination = (r) => (r.vrf ?? "") + "|" + prefixKey(r.prefix);
var validPreference = (value) => /^[1-9]\d{0,2}$/.test(value) && Number(value) <= 254;
var validTag = (value) => /^\d{1,10}$/.test(value) && Number(value) <= 4294967295;
function parseStatic(ctx, leaves) {
  const groups2 = /* @__PURE__ */ new Map();
  const issue = (n, message) => ctx.issue(n, "JUNOS_STATIC", message);
  for (const { n, lines, words } of leaves) {
    const vrf = words[0] === "routing-instances" ? words[1] : void 0;
    const start = vrf ? 3 : 1;
    const rib = words[start] === "rib" ? words[start + 1] : void 0;
    const [key2, route, cidr, option, value, ...extra] = words.slice(start + (rib ? 2 : 0));
    const network2 = prefix(cidr);
    const v6 = network2?.bits === 128;
    const expected = (vrf ? vrf + "." : "") + (v6 ? "inet6.0" : "inet.0");
    if (key2 !== "static" || route !== "route" || !network2 || (rib !== void 0 || v6) && rib !== expected) {
      issue(n, "Check the static destination and the IPv4 or IPv6 table for this routing instance.");
      continue;
    }
    const id = destination({ prefix: cidr, vrf });
    const group = groups2.get(id) ?? { paths: /* @__PURE__ */ new Map() };
    groups2.set(id, group);
    const qualified = option === "qualified-next-hop";
    const discard = option === "discard";
    const fieldOnly = option === "preference" || option === "tag";
    const attributes = fieldOnly ? [option, value, ...extra] : discard && value !== void 0 ? [value, ...extra] : extra;
    if (qualified && attributes.length && !(attributes.length === 2 && attributes[0] === "preference" && validPreference(attributes[1])) || !fieldOnly && !discard && (!qualified && option !== "next-hop" || address(value)?.bits !== network2.bits)) {
      issue(n, "Use a next hop in the destination family or a qualified next hop with a portable preference. Other qualifiers need separate review.");
      continue;
    }
    if (!qualified) {
      for (let i = 0; i < attributes.length; i += 2) {
        const attr = attributes[i], raw = attributes[i + 1];
        if (!(attr === "tag" && validTag(raw) || attr === "preference" && validPreference(raw))) {
          issue(n, "Use a numeric tag or a route preference between 1 and 254. Review any additional modifiers.");
          break;
        }
        if (group[attr] && group[attr].value !== Number(raw)) {
          issue(n, "Route tags or preferences conflict. Supply the effective destination configuration.");
          break;
        }
        group[attr] = { value: Number(raw), lines };
      }
      if (fieldOnly) {
        ctx.mark(n, "Static route attributes");
        continue;
      }
    }
    const nextHop = discard ? "discard" : hostKey(value);
    const distance = qualified && extra.length ? Number(extra[1]) : void 0;
    if (group.paths.size && group.paths.has("discard") !== discard) {
      issue(n, "A discard route and a forwarding route cannot share the same Junos destination.");
      continue;
    }
    const existing = group.paths.get(nextHop);
    if (existing) {
      if (existing.qualified !== qualified || existing.route.distance !== distance) {
        issue(n, "The same next hop has conflicting qualifications or preferences in this routing table.");
        continue;
      }
      existing.route.lines.push(...lines);
    } else {
      const route2 = { prefix: cidr, nextHop: discard ? "" : value, vrf, distance, lines: [...lines] };
      if (discard) route2.egress = "Null0";
      group.paths.set(nextHop, { route: route2, qualified });
    }
    ctx.mark(n, discard ? "Discard route" : qualified ? "Qualified static next hop" : "Static route");
    if (v6) ctx.model.ipv6Routing = true;
  }
  for (const { paths, preference, tag } of groups2.values()) {
    const attr = preference ?? tag;
    if (!paths.size && attr) issue(attr.lines.at(-1), "A static route attribute has no active next hop.");
    for (const { route } of paths.values()) {
      if (preference && route.distance == null) {
        route.distance = preference.value;
        route.lines.push(...preference.lines);
      }
      if (tag) {
        route.tag = tag.value;
        route.lines.push(...tag.lines);
      }
      route.lines = [...new Set(route.lines)].sort((a, b) => a - b);
      ctx.model.routes.push(route);
    }
  }
}
function parseForwarding(ctx, policies) {
  ctx.model.staticEcmp = "single";
  const declarations = policies.filter(({ words }) => words[0] === "routing-options" && words[1] === "forwarding-table");
  if (!declarations.length) return policies;
  const [bind] = declarations;
  const name = bind.words[3];
  const rest = policies.filter((p) => p.words[0] !== "routing-options" || p.words[1] !== "forwarding-table");
  if (declarations.length !== 1 || bind.words.length !== 4 || bind.words[2] !== "export" || !identifier(name)) {
    for (const item of declarations) ctx.issue(item.n, "JUNOS_FIB", "Review the forwarding-table policy chain. A single static-only ECMP export policy is supported.");
    return rest;
  }
  const attached = ({ words: w }) => w[0] === "policy-options" && w[1] === "policy-statement" && w[2] === name;
  const rules = rest.filter(attached);
  let term;
  let staticMatch = false, loadBalance = false, valid = true;
  for (const { words: w, n } of rules) {
    const current = w[3] === "term" ? w[4] : "";
    const body = w.slice(current ? 5 : 3);
    if (term !== void 0 && current !== term || current && !identifier(current)) valid = false;
    term = current;
    if (body.length === 3 && body[0] === "from" && body[1] === "protocol" && body[2] === "static") staticMatch = true;
    else if (body.length === 3 && body[0] === "then" && body[1] === "load-balance" && ["per-flow", "per-packet"].includes(body[2])) loadBalance = true;
    else {
      ctx.issue(n, "JUNOS_FIB", "Cannot preserve this forwarding-table action or match. Review its impact on all routing tables.");
      valid = false;
    }
  }
  if (!valid || !staticMatch || !loadBalance) {
    ctx.issue(bind.n, "JUNOS_FIB", "Only a single forwarding term matching protocol static with per-flow load balancing is modeled.");
  } else {
    ctx.model.staticEcmp = "per-flow";
    ctx.model.staticEcmpLines = [.../* @__PURE__ */ new Set([...rules.flatMap((r) => r.lines), ...bind.lines])];
    for (const item of [...rules, bind]) ctx.mark(item.n, "Static ECMP forwarding");
  }
  return rest.filter((p) => !attached(p));
}
function renderStatic(m, emit, findings) {
  const groups2 = /* @__PURE__ */ new Map();
  const vrfs = new Set(m.vrfs.map((v) => v.name));
  for (const route of m.routes) {
    const { lines, vrf, distance, nextHop, egress, tag } = route;
    const network2 = prefix(route.prefix);
    if (route.label) findings.push({
      severity: "warning",
      code: "ROUTE_LABEL_OMITTED",
      lines,
      message: "The source route name has no verified Junos equivalent. Retain it in the migration documentation."
    });
    if (egress && (egress !== "Null0" || nextHop)) {
      findings.push({
        severity: "error",
        code: "JUNOS_TARGET",
        lines,
        message: "An interface-constrained next hop requires a verified Junos link type and resolver. Do not remove the interface constraint."
      });
      continue;
    }
    if (!network2 || !egress && network2.bits !== address(nextHop)?.bits || tag != null && !validTag(String(tag)) || distance != null && !validPreference(String(distance)) || vrf && (!identifier(vrf) || !vrfs.has(vrf))) {
      findings.push({ severity: "error", code: "JUNOS_TARGET", lines, message: "Review static route preference, next-hop family or missing routing instance." });
      continue;
    }
    const id = destination(route);
    const group = groups2.get(id) ?? [];
    group.push(route);
    groups2.set(id, group);
  }
  const multipath = [];
  for (const group of groups2.values()) {
    const costs = /* @__PURE__ */ new Map();
    for (const r of group) {
      const key2 = r.distance ?? 5;
      const paths = costs.get(key2) ?? [];
      paths.push(r);
      costs.set(key2, paths);
    }
    for (const paths of costs.values()) if (paths.length > 1) {
      for (const path of paths) multipath.push(...path.lines);
    }
  }
  if (m.staticEcmp === "per-flow" || m.os !== "junos" && multipath.length) {
    const used = new Set(m.policies.map((p) => p.name));
    let name = "RS-STATIC-ECMP";
    for (let i = 1; used.has(name); i++) name = "RS-STATIC-ECMP-" + i;
    const lines = [.../* @__PURE__ */ new Set([...m.staticEcmpLines ?? [], ...multipath])];
    const term = "set policy-options policy-statement " + name + " term STATIC ";
    emit(term + "from protocol static", lines, "Limit forwarding-table load balancing to static paths");
    emit(term + "then load-balance per-packet", lines, "Install equal-cost static next hops for flow-based forwarding on MX");
    emit("set routing-options forwarding-table export " + name, lines, "Enable the static forwarding-table policy on the clean target");
    findings.push({
      code: "JUNOS_ECMP_LAB",
      severity: "warning",
      lines,
      message: "Verify the forwarding-table export policy, active paths and hash behavior on the chosen Junos release before migration."
    });
  }
  for (const group of groups2.values()) {
    const { vrf, prefix: cidr } = group[0];
    const scope = vrf ? "routing-instances " + vrf + " " : "";
    const table2 = cidr.includes(":") ? "rib " + (vrf ? vrf + "." : "") + "inet6.0 " : "";
    const command = "set " + scope + "routing-options " + table2 + "static route " + cidr + " ";
    if (group.some((r) => r.tag !== group[0].tag) || group.length > 1 && group.some((r) => r.egress)) {
      findings.push({
        severity: "error",
        code: "JUNOS_TARGET",
        lines: group.flatMap((r) => r.lines),
        message: "This destination combines incompatible tags or a discard action with other paths. Junos requires a single destination-level decision."
      });
      continue;
    }
    const base2 = group.some((r) => r.distance == null) ? void 0 : Math.min(...group.map((r) => r.distance));
    const plain = group.filter((r) => r.distance === base2);
    for (const r of plain) emit(command + (r.egress === "Null0" ? "discard" : "next-hop " + r.nextHop), r.lines);
    if (base2 !== void 0) emit(command + "preference " + base2, plain.flatMap((r) => r.lines), "Set the preference on the base static route");
    if (group[0].tag != null) emit(command + "tag " + group[0].tag, group.flatMap((r) => r.lines), "Retain the numeric redistribution tag on the destination");
    for (const r of group) if (r.distance !== base2) {
      emit(command + "qualified-next-hop " + r.nextHop + " preference " + r.distance, r.lines, "Keep the preference specific to this alternate next hop");
    }
  }
}

// src/vendors/junos/filters.ts
var protocols = /* @__PURE__ */ new Set(["tcp", "udp", "icmp"]);
function ipv4Network(value) {
  const p = prefix(value);
  return p?.bits === 32 && p.value === p.first;
}
function parseFilters(ctx, leaves) {
  const filters = /* @__PURE__ */ new Map();
  const fail = (n, message) => ctx.issue(n, "JUNOS_FILTER", message);
  for (const { n, lines, words: w } of leaves) {
    const [, family, inet, filter, name, term, id, section, key2, value] = w;
    if (family !== "family" || inet !== "inet" || filter !== "filter" || term !== "term" || !identifier(name) || !identifier(id)) {
      fail(n, "Only named, ordered IPv4 filter terms are supported. Verify the address family, term and filter name.");
      continue;
    }
    const terms = filters.get(name) ?? /* @__PURE__ */ new Map();
    filters.set(name, terms);
    const item = terms.get(id) ?? { name, seq: (terms.size + 1) * 10, lines: [] };
    terms.set(id, item);
    item.lines.push(...lines);
    if (section === "then" && w.length === 9 && (key2 === "accept" || key2 === "discard")) {
      const action = key2 === "accept" ? "permit" : "deny";
      if (item.action && item.action !== action) {
        fail(n, "A firewall term has conflicting final actions.");
        continue;
      }
      item.action = action;
    } else if (section === "from" && w.length === 10) {
      let field2;
      if (key2 === "source-address" && ipv4Network(value)) field2 = "src";
      else if (key2 === "destination-address" && ipv4Network(value)) field2 = "dst";
      else if (key2 === "protocol" && protocols.has(value)) field2 = "protocol";
      else if (key2 === "destination-port" && /^\d{1,5}$/.test(value) && +value <= 65535) field2 = "port";
      else {
        fail(n, "Unsupported firewall match. Supply one IPv4 prefix per side, a supported protocol and an optional numeric destination port.");
        continue;
      }
      if (item[field2] != null && item[field2] !== value) {
        fail(n, "Multiple conditions on one firewall field require an explicit ordered expansion.");
        continue;
      }
      item[field2] = value;
    } else {
      fail(n, "Only terminal accept and discard actions are modeled. Review reject responses, logging, counters and other actions separately.");
      continue;
    }
    ctx.mark(n, name, "Preserve IPv4 filter term order and first-match behavior.");
  }
  for (const terms of filters.values()) for (const t of terms.values()) {
    if (!t.action || t.port != null && t.protocol !== "tcp" && t.protocol !== "udp") {
      fail(t.lines.at(-1), "Specify an explicit accept or discard action. Port conditions require TCP or UDP.");
      continue;
    }
    ctx.model.acls.push({ ...t, action: t.action, protocol: t.protocol ?? "ip", src: t.src ?? "any", dst: t.dst ?? "any", lines: [...new Set(t.lines)] });
  }
}
function renderFilters(m, emit, block) {
  const filters = /* @__PURE__ */ new Map();
  for (const rule of m.acls) {
    const rules = filters.get(rule.name) ?? [];
    rules.push(rule);
    filters.set(rule.name, rules);
  }
  for (const [name, rules] of filters) {
    if (!identifier(name)) {
      block(rules.flatMap((rule) => rule.lines), "Choose a portable Junos IPv4 filter name.");
      continue;
    }
    for (const r of rules.sort((a, b) => a.seq - b.seq)) {
      if (r.protocol !== "ip" && !protocols.has(r.protocol) || [r.src, r.dst].some((s) => s !== "any" && !ipv4Network(s)) || r.port != null && (!["tcp", "udp"].includes(r.protocol) || !/^\d{1,5}$/.test(r.port) || +r.port > 65535)) {
        block(r.lines, "Unsupported IPv4 filter predicate. Review protocols, address prefixes and destination ports.");
        continue;
      }
      const term = "set firewall family inet filter " + name + " term T" + r.seq + " ";
      if (r.src !== "any") emit(term + "from source-address " + r.src, r.lines);
      if (r.dst !== "any") emit(term + "from destination-address " + r.dst, r.lines);
      if (r.protocol !== "ip") emit(term + "from protocol " + r.protocol, r.lines);
      if (r.port != null) emit(term + "from destination-port " + r.port, r.lines);
      emit(term + "then " + (r.action === "permit" ? "accept" : "discard"), r.lines, "Preserve first-match order and the implicit final discard");
    }
  }
}

// src/vendors/junos/index.ts
var physical = /^(?:ge|xe|et|fe)-\d+\/\d+\/\d+(?::\d+)?$/;
var management = /^(?:em|fxp|me)\d+$/;
var address2 = /^[\da-fA-F.:]+\/\d{1,3}$/;
var ipv42 = /^(?:\d{1,3}\.){3}\d{1,3}$/;
var base = (name) => name.replace(/\.0$/, "");
function areaId(value) {
  if (/^\d+$/.test(value) && Number(value) <= 4294967295) return Number(value);
  if (ipv42.test(value) && value.split(".").every((v) => Number(v) < 256)) {
    return value.split(".").reduce((a, v) => a * 256 + Number(v), 0);
  }
  return -1;
}
function parse3(input) {
  const leaves = statements(input);
  const parents = /* @__PURE__ */ new Map();
  for (const leaf of leaves) if (leaf.lines.length > 1) parents.set(leaf.n, leaf.lines);
  const ctx = { ...input, mark(n, object, reason) {
    for (const row of parents.get(n) ?? []) {
      if (row !== n && !input.lines[row - 1].text.includes(";")) input.mark(row, "Junos hierarchy", "Block context");
    }
    input.mark(n, object, reason);
  } };
  const model = ctx.model;
  const portsByName = /* @__PURE__ */ new Map();
  const instances = /* @__PURE__ */ new Map();
  const bindings = [];
  const policies = [];
  const routes = [];
  const filters = [];
  let routerId;
  const routerLines = [];
  const unsupported = (n, why) => ctx.issue(n, "JUNOS_UNSUPPORTED", why);
  model.ipRouting = true;
  for (const leaf of leaves) {
    const { n, lines, words } = leaf;
    const [top, a, b] = words;
    if (top === "version" && words.length === 2 && /^[0-9][0-9A-Za-z.\-]+$/.test(a)) {
      ctx.omit(n, "Source release marker");
    } else if (top === "system" && a === "host-name" && identifier(b) && words.length === 3) {
      if (model.hostname && model.hostname !== b) ctx.issue(n, "JUNOS_OVERRIDE", "Conflicting hostnames. Export the resolved configuration.");
      model.hostname = b;
      model.hostnameLines.push(...lines);
      ctx.mark(n, "Hostname");
    } else if (top === "interfaces" && (physical.test(a) || a === "lo0" || management.test(a))) {
      const unit = b === "unit";
      if (unit && words[3] !== "0") {
        unsupported(n, "Only unit 0 is mapped. Additional logical units require an explicit encapsulation and port plan.");
        continue;
      }
      const rest = words.slice(unit ? 4 : 2);
      const [key2, value, detail, prefix3] = rest;
      const port = portsByName.get(a) ?? getPort(model, a, n, a === "lo0" ? "loopback" : management.test(a) ? "management" : "physical");
      portsByName.set(a, port);
      port.lines.push(...lines);
      port.unit = 0;
      port.mode = "routed";
      if (key2 === "description" && rest.length === 2 && value.length > 0) {
        if (port.description && port.description !== value) ctx.issue(n, "JUNOS_OVERRIDE", "Physical and unit descriptions differ. Choose which to preserve.");
        port.description = value;
      } else if (key2 === "disable" && rest.length === 1) {
        port.shutdown = true;
      } else if (unit && key2 === "family" && (value === "inet" || value === "inet6")) {
        if (value === "inet6") model.ipv6Routing = true;
        if (detail === "address" && rest.length === 4 && address2.test(prefix3) && prefix3.includes(":") === (value === "inet6")) {
          if (!port.addresses.includes(prefix3)) port.addresses.push(prefix3);
        } else if (value === "inet" && detail === "filter" && rest.length === 5 && (prefix3 === "input" || prefix3 === "output") && identifier(rest[4])) {
          if (port.kind !== "physical") {
            unsupported(n, "A Junos control-plane or management filter needs a separately verified attachment point.");
            continue;
          }
          const direction = prefix3 === "input" ? "aclIn" : "aclOut";
          if (port[direction] && port[direction] !== rest[4]) ctx.issue(n, "JUNOS_FILTER", "Conflicting filters are bound in the same direction.");
          port[direction] = rest[4];
        } else if (rest.length !== 2) {
          unsupported(n, "Verify interface address family, filter, MTU or address modifiers before converting this unit.");
          continue;
        }
      } else {
        unsupported(n, "Review the interface setting. Tagged units, link-layer attributes and service filters need an explicit translation.");
        continue;
      }
      ctx.mark(n, a);
    } else if (top === "firewall") {
      filters.push(leaf);
    } else if (top === "routing-options" && a === "router-id" && words.length === 3 && ipv42.test(b)) {
      if (routerId && routerId !== b) ctx.issue(n, "JUNOS_OVERRIDE", "Conflicting router IDs.");
      routerId = b;
      routerLines.push(...lines);
      ctx.mark(n, "Router ID");
    } else if (top === "routing-options" && (a === "autonomous-system" || a === "forwarding-table") || top === "policy-options" || top === "protocols" && a === "bgp") {
      policies.push(leaf);
    } else if (top === "protocols" && a === "ospf" && b === "area" && words[4] === "interface" && (words.length === 6 || words.length === 7 && words[6] === "passive") && areaId(words[3]) >= 0) {
      const ospf2 = model.ospf ??= { process: "1", networks: [], lines: [] };
      ospf2.lines.push(...lines);
      bindings.push({ name: base(words[5]), area: String(areaId(words[3])), passive: words[6] === "passive", leaf });
      ctx.mark(n, "OSPF interface");
    } else if (top === "routing-options" || top === "routing-instances" && identifier(a)) {
      const vrf = top === "routing-instances" ? a : void 0;
      if (vrf) {
        let instance = instances.get(vrf);
        if (!instance) {
          instance = { declared: false, lines: [] };
          instances.set(vrf, instance);
          model.vrfs.push({ name: vrf, lines: instance.lines });
        }
        if (!instance.lines.length) instance.lines.push(...lines);
        if (b === "instance-type" && words.length === 4 && words[3] === "virtual-router") {
          instance.declared = true;
          instance.lines.splice(0, instance.lines.length, ...lines);
          ctx.mark(n, vrf);
          continue;
        }
        if (b === "interface" && words.length === 4) {
          bindings.push({ name: base(words[3]), vrf, leaf });
          ctx.mark(n, vrf);
          continue;
        }
        if (b !== "routing-options") {
          unsupported(n, "Only isolated virtual-router instances are modeled. Do not merge VPNs, route targets or protocols into global routing.");
          continue;
        }
      }
      routes.push(leaf);
    } else {
      unsupported(n, "Unrecognized Junos configuration path. Review this statement before export.");
    }
  }
  for (const instance of instances.values()) if (!instance.declared) {
    ctx.issue(instance.lines.at(-1), "JUNOS_INSTANCE", "Each routing instance must explicitly specify instance-type virtual-router.");
  }
  for (const { name, leaf, vrf, area, passive } of bindings) {
    const port = portsByName.get(name);
    if (!port) {
      ctx.issue(leaf.n, "JUNOS_BINDING", "A referenced interface or logical unit is missing or unsupported.");
      continue;
    }
    port.lines.push(...leaf.lines);
    if (vrf) {
      if (port.vrf && port.vrf !== vrf) ctx.issue(leaf.n, "JUNOS_BINDING", "The interface has conflicting routing instances.");
      if (port.ospfArea != null) ctx.issue(leaf.n, "JUNOS_BINDING", "A global OSPF interface cannot belong to a separate routing instance.");
      port.vrf = vrf;
    } else {
      if (port.ospfArea && port.ospfArea !== area) ctx.issue(leaf.n, "JUNOS_BINDING", "The interface has conflicting OSPF areas.");
      if (port.vrf) ctx.issue(leaf.n, "JUNOS_BINDING", "A global OSPF interface cannot belong to a separate routing instance.");
      port.ospfArea = area;
      port.passive = port.passive || passive;
    }
  }
  for (const port of model.ports) {
    port.lines = [...new Set(port.lines)].sort((a, b) => a - b);
  }
  if (model.ospf && routerId) {
    model.ospf.routerId = routerId;
    model.ospf.lines.push(...routerLines);
  }
  parseStatic(ctx, routes);
  parseFilters(ctx, filters);
  parseBgp2(ctx, parseForwarding(ctx, policies), routerId, routerLines);
  if (routerId && !model.ospf && !model.bgp) {
    ctx.issue(routerLines.at(-1), "JUNOS_ROUTER_ID", "A standalone router ID has no supported routing process. Review it before migrating.", "warning");
  }
}
function render3(m, emit, _options, findings, input = []) {
  const match = (lines, pattern) => lines.filter((n) => pattern.test(input[n - 1]?.text ?? ""));
  const refs = (lines, pattern) => {
    const exact = match(lines, pattern);
    return exact.length ? exact : lines;
  };
  const blockers = /* @__PURE__ */ new Map();
  const block = (scope, message, pattern) => {
    const related = blockers.get(message) ?? /* @__PURE__ */ new Set();
    for (const n of pattern ? refs(scope, pattern) : scope) related.add(n);
    blockers.set(message, related);
  };
  if (m.hostname && identifier(m.hostname)) emit("set system host-name " + m.hostname, m.hostnameLines);
  else if (m.hostname) block(m.hostnameLines, "Rename the hostname for Junos.");
  for (const family of ["IPv4", "IPv6"]) {
    const v6 = family === "IPv6";
    if ((v6 ? m.ipv6Routing : m.ipRouting) !== false) continue;
    const disabled = v6 ? /^no\s+ipv6\s+unicast-routing$/i : /^no\s+ip\s+routing$/i;
    const setting = input.findLast((l) => !l.skip && disabled.test(l.text));
    const affected = (item) => m.os !== "eos" || !item.vrf;
    const related = m.ports.filter((p) => affected(p) && p.addresses.some((a) => a.includes(":") === v6)).flatMap((p) => p.lines);
    if (!related.length && !m.routes.some((r) => affected(r) && r.prefix.includes(":") === v6) && (v6 || !m.ospf && !m.bgp)) {
      if (setting) findings.push({
        code: "OMITTED_SETTING",
        severity: "warning",
        lines: [setting.n],
        primaryLine: setting.n,
        message: "The global " + family + " forwarding disable command has no direct Junos equivalent. Keep this address family out of the default table until isolation is verified."
      });
      continue;
    }
    const fallback = refs(related, v6 ? /^ipv6\s+address\b/i : /^ip\s+address\b/i);
    block(setting ? [setting.n] : fallback, "Disabled " + family + " forwarding needs an explicit Junos isolation plan.");
  }
  renderFilters(m, emit, block);
  for (const vlan of m.vlans) block(vlan.lines, "VLANs require a separate bridge-domain design on this MX profile.");
  for (const vrf of m.vrfs) {
    for (const v6 of [false, true]) {
      if ((v6 ? vrf.ipv6Routing : vrf.ipRouting) !== false) continue;
      const disabled = refs(vrf.lines, v6 ? /^no\s+ipv6\s+unicast-routing\s+vrf\b/i : /^no\s+ip\s+routing\s+vrf\b/i);
      if (m.ports.some((p) => p.vrf === vrf.name && p.addresses.some((a) => a.includes(":") === v6)) || m.routes.some((r) => r.vrf === vrf.name && r.prefix.includes(":") === v6)) {
        block(disabled, "Do not enable forwarding on a disabled source routing table. Verify the affected instance and address family.");
      } else findings.push({
        code: "OMITTED_SETTING",
        severity: "warning",
        lines: disabled,
        message: "This disabled VRF address family is unused. Keep it unconfigured on the Junos target."
      });
    }
    if (!identifier(vrf.name)) block(vrf.lines, "Routing instance name is invalid on the target.");
    else emit("set routing-instances " + vrf.name + " instance-type virtual-router", vrf.lines, "Isolate this VRF without MPLS VPN import or export");
  }
  const ospfCommands = [];
  for (const p of m.ports) {
    const { name } = p;
    const omitted = /* @__PURE__ */ new Set();
    for (const [setting, value, pattern] of [
      ["speed", p.speed, /^speed\s+/i],
      ["media-type", p.media, /^media(?:-type)?\s+/i]
    ]) {
      if (value == null) continue;
      const exact = match(p.lines, pattern);
      for (const n of exact) omitted.add(n);
      const message = "The " + setting + " command was omitted. Verify link speed, optics and negotiation on the mapped Junos port.";
      if (!exact.length) findings.push({ code: "OMITTED_SETTING", severity: "warning", object: name, lines: p.lines, message });
      for (const n of exact) findings.push({ code: "OMITTED_SETTING", severity: "warning", object: name, lines: [n], primaryLine: n, message });
    }
    const lines = p.lines.filter((n) => !omitted.has(n));
    if (!(physical.test(name) || name === "lo0") || !["physical", "loopback"].includes(p.kind) || p.unit && p.unit !== 0 || p.bundle != null || p.lacp || p.mode && p.mode !== "routed" || p.services.length) {
      block(
        lines,
        "Only routed physical interfaces and lo0 unit 0 can be emitted for this Junos target.",
        /^(?:channel-group|switchport|service\s+instance)\b/i
      );
      continue;
    }
    if (p.mtu != null) block(lines, "Compare link and protocol MTU before migrating an explicit MTU setting.", /^mtu\s+/i);
    const root = "set interfaces " + name + " ";
    const headers = match(lines, /^interface\s+/i);
    const bySetting = (pattern) => {
      const exact = match(lines, pattern);
      return exact.length ? [...headers, ...exact] : lines;
    };
    if (p.description) {
      if (/[\x00-\x1f\x7f]/.test(p.description)) block(lines, "Remove control characters from the interface description.", /^description\s+/i);
      else emit(root + "description " + JSON.stringify(p.description), bySetting(/^description\s+/i));
    }
    if (p.shutdown) emit(root + "disable", bySetting(/^shut(?:down)?$/i));
    if (!p.addresses.length && !p.shutdown) emit(root + "unit 0 family inet", lines, "Routed interface without an assigned address");
    const modeRefs = match(lines, /^no\s+(?:shut(?:down)?|switchport)$/i);
    const addresses = /* @__PURE__ */ new Map();
    for (const n of lines) {
      const addr = /^(?:ip|ipv6)\s+address\s+([\da-f:.]+)/i.exec(input[n - 1]?.text ?? "")?.[1]?.toLowerCase();
      if (!addr) continue;
      const origin2 = addresses.get(addr) ?? [];
      origin2.push(n);
      addresses.set(addr, origin2);
    }
    for (const a of p.addresses) {
      const exact = addresses.get(a.split("/")[0].toLowerCase());
      if (!address2.test(a)) block(exact ?? lines, "Check the interface prefix before emitting Junos syntax.");
      else emit(root + "unit 0 family " + (a.includes(":") ? "inet6" : "inet") + " address " + a, exact ? [...headers, ...modeRefs, ...exact] : lines);
    }
    for (const [direction, filter] of [["input", p.aclIn], ["output", p.aclOut]]) {
      if (!filter) continue;
      const source = bySetting(direction === "input" ? /^ip\s+access-group\s+\S+\s+in$/i : /^ip\s+access-group\s+\S+\s+out$/i);
      if (!identifier(filter) || p.kind !== "physical" || !p.addresses.some((a) => !a.includes(":"))) {
        block(source, "Bind a named IPv4 filter to a routed IPv4 data link. Loopback control-plane filters require a separate design.");
      } else emit(root + "unit 0 family inet filter " + direction + " " + filter, source, "Keep the IPv4 filter on the same traffic direction");
    }
    if (p.vrf) {
      if (!identifier(p.vrf) || !m.vrfs.some((v) => v.name === p.vrf)) block(lines, "Define a valid routing instance before assigning its interface.", /^(?:ip\s+)?vrf\s+/i);
      else if (p.shutdown) block(lines, "Review disabled routing-instance members and their dependencies on the target release.", /^shut(?:down)?$/i);
      else emit("set routing-instances " + p.vrf + " interface " + name + ".0", bySetting(/^(?:ip\s+)?vrf\s+/i));
    }
    if (p.ospfArea != null) {
      const id = areaId(p.ospfArea);
      if (id < 0 || p.vrf) block(lines, "Verify the area ID and instance scope of this OSPF interface.", /^ip\s+ospf\s+/i);
      else {
        const dotted = [24, 16, 8, 0].map((n) => id >>> n & 255).join(".");
        ospfCommands.push({ command: "set protocols ospf area " + dotted + " interface " + name + ".0" + (p.passive ? " passive" : ""), lines });
      }
    }
  }
  renderStatic(m, emit, findings);
  const rid = m.ospf?.routerId ?? m.bgp?.routerId;
  if (rid) {
    const lines = [...m.ospf?.lines ?? [], ...m.bgp?.lines ?? []];
    if (!ipv42.test(rid) || m.bgp?.routerId && m.ospf?.routerId && m.bgp.routerId !== m.ospf.routerId) {
      block(lines, "Junos needs a consistent router ID across BGP and OSPF.", /^(?:bgp\s+)?router-id\s+/i);
    } else emit("set routing-options router-id " + rid, refs(lines, /^(?:bgp\s+)?router-id\s+/i));
  }
  if (m.ospf?.redistributeConnected) block(m.ospf.lines, "Redistribution needs an explicit Junos OSPF export policy.", /^redistribute\s+connected\b/i);
  if (m.ospf && !ospfCommands.length) block(m.ospf.lines, "Resolve the OSPF network statements to at least one interface.", /^network\s+/i);
  for (const { command, lines } of ospfCommands) emit(command, lines);
  renderBgp(m, emit, block);
  for (const [message, related] of blockers) {
    const lines = [...related];
    findings.push({ lines, message, severity: "error", code: "JUNOS_TARGET", primaryLine: lines.length === 1 ? lines[0] : void 0 });
  }
}

// src/vendors/nxos/index.ts
var nxos_exports = {};
__export(nxos_exports, {
  parse: () => parse4,
  render: () => render4
});

// src/vendors/nxos/acl.ts
var validName3 = (name) => /^[\w.-]{1,64}$/.test(name);
var validSequence = (seq) => Number.isInteger(seq) && seq >= 1 && seq <= 4294967295;
var validProtocol = (p) => /^(ip|icmp|tcp|udp)$/.test(p);
var aliases = /* @__PURE__ */ new Map([["www", "80"], ["ssh", "22"], ["https", "443"], ["domain", "53"]]);
function endpoint4(tokens) {
  const first = tokens.shift();
  if (!first) return;
  if (first === "any") return first;
  if (first === "host") return tokens.length ? tokens.shift() + "/32" : void 0;
  if (first.includes("/")) return first;
  const mask = tokens.shift();
  const length = mask && wildcardToLength(mask);
  if (typeof length === "number" && length >= 0) return first + "/" + length;
}
function portable(rule) {
  if (!validName3(rule.name) || !validSequence(rule.seq) || !validProtocol(rule.protocol)) return false;
  if (rule.port !== void 0 && (!/^(?:tcp|udp)$/.test(rule.protocol) || !/^\d{1,5}$/.test(rule.port) || +rule.port > 65535)) return false;
  return [rule.src, rule.dst].every((text) => {
    if (text === "any") return true;
    const p = prefix(text);
    return p?.bits === 32 && p.value === p.first;
  });
}
function aclEntry(name, header, n, text, previous) {
  const parts = text.toLowerCase().split(" ");
  const seq = /^\d+$/.test(parts[0]) ? Number(parts.shift()) : previous + 10;
  const action = parts.shift(), protocol = parts.shift();
  if (action !== "permit" && action !== "deny" || !protocol || !validProtocol(protocol)) return;
  const src = endpoint4(parts), dst = endpoint4(parts);
  if (!src || !dst) return;
  const rule = { name, seq, action, protocol, src, dst, lines: [header, n] };
  if (parts.length) {
    if (parts.length !== 2 || parts[0] !== "eq") return;
    rule.port = aliases.get(parts[1]) ?? parts[1];
  }
  return portable(rule) ? rule : void 0;
}
function bindAcl(ctx, port, n, text) {
  const match = /^(no )?ip access-group ([\w.-]+) (in|out)$/i.exec(text);
  if (!match) return false;
  const field2 = match[3].toLowerCase() === "in" ? "aclIn" : "aclOut";
  if (!validName3(match[2])) ctx.issue(n, "NX_ACL_NAME", "Use a valid IPv4 access-list name up to 64 characters.");
  else if (match[1]) {
    if (port[field2] !== match[2]) ctx.issue(n, "NX_ACL_REMOVE", "The removed filter does not match the configured attachment. Verify the source state.");
    else delete port[field2];
  } else if (port[field2] && port[field2] !== match[2]) ctx.issue(n, "NX_ACL_CONFLICT", "Resolve conflicting access lists in the same direction before conversion.");
  else port[field2] = match[2];
  return true;
}
function routerPort(p) {
  return p.kind === "svi" || (p.kind === "physical" || p.kind === "bundle") && p.bundle === void 0 && (p.mode === "routed" || !p.mode && p.addresses.length > 0);
}
function formatAddress(s) {
  return s.endsWith("/32") ? "host " + s.slice(0, -3) : s;
}
function emitAcls(m, emit, findings) {
  const lists = /* @__PURE__ */ new Map();
  for (const rule of m.acls) {
    const rules = lists.get(rule.name) ?? [];
    rules.push(rule);
    lists.set(rule.name, rules);
  }
  const valid = /* @__PURE__ */ new Set();
  for (const [name, rules] of lists) {
    rules.sort((a, b) => a.seq - b.seq);
    const bad = rules.filter((r, i) => !portable(r) || rules[i - 1]?.seq === r.seq);
    if (bad.length) {
      findings.push({
        severity: "error",
        code: "NX_ACL",
        lines: [...new Set(bad.flatMap((r) => r.lines))],
        message: "The ordered IPv4 access list contains an invalid name, sequence or match. Resolve it before attaching the filter."
      });
      continue;
    }
    const header = rules[0].lines[0];
    emit("ip access-list " + name, [header], "Create the complete IPv4 ACL before binding it.");
    for (const rule of rules) {
      const term = [String(rule.seq), rule.action, rule.protocol, formatAddress(rule.src), formatAddress(rule.dst)];
      if (rule.port !== void 0) term.push("eq", rule.port);
      emit("  " + term.join(" "), rule.lines, "Keep the first-match order and exact IPv4 endpoints.");
    }
    emit("exit", [header]);
    valid.add(name);
  }
  return valid;
}

// src/vendors/nxos/bgp.ts
var nameOk = (s) => /^[\w.-]{1,63}$/.test(s);
var validPrefix = (r) => nameOk(r.name) && !r.prefix.includes(":") && r.seq >= 1 && r.seq <= 4294967294;
var validPolicy = (r) => nameOk(r.name) && r.seq >= 1 && r.seq <= 65535 && (!r.prefixList || nameOk(r.prefixList));
var unique = (lines) => [...new Set(lines)].sort((a, b) => a - b);
function routingReader(ctx, normalize) {
  const { model: m, issue, mark, omit } = ctx;
  let policy;
  let router, af;
  let neighbor;
  const activated = /* @__PURE__ */ new Set();
  const networks = /* @__PURE__ */ new Set();
  let feature;
  function consume(line, n, indent) {
    let a;
    if (policy && indent <= policy.indent) policy = void 0;
    if (router !== void 0 && indent <= router) {
      router = void 0;
      neighbor = void 0;
      af = void 0;
    }
    if (neighbor && indent <= neighbor.indent) neighbor = void 0;
    if (af !== void 0 && indent <= af) af = void 0;
    if (policy) {
      const p = policy.rule;
      if (/^exit$/i.test(line)) {
        policy = void 0;
        omit(n, "Route-map boundary");
        return true;
      }
      if ((a = /^match ip address prefix-list ([\w.-]+)$/i.exec(line)) && !p.prefixList) p.prefixList = a[1];
      else if ((a = /^set local-preference (\d+)$/i.exec(line)) && p.localPref === void 0) p.localPref = +a[1];
      else if ((a = /^set metric (\d+)$/i.exec(line)) && p.metric === void 0) p.metric = +a[1];
      else {
        issue(n, "NX_ROUTING_POLICY", "Review the route map. Only one prefix-list match, local preference and metric per term are modeled.");
        return true;
      }
      p.lines.push(n);
      mark(n, p.name);
      return true;
    }
    if (router !== void 0 && m.bgp) {
      const b = m.bgp;
      const p = neighbor?.peer;
      if (/^exit(?:-address-family)?$/i.test(line)) {
        omit(n, "BGP mode boundary");
        return true;
      }
      if (af !== void 0) {
        if (p) {
          if (a = /^route-map ([\w.-]{1,63}) (in|out)$/i.exec(line)) {
            const direction = a[2].toLowerCase();
            if (p[direction] && p[direction] !== a[1]) issue(n, "NX_BGP_POLICY", "Conflicting route maps for one neighbor direction require review.");
            else p[direction] = a[1];
          } else if (a = /^send-community(?: (both|standard|extended))?$/i.exec(line)) {
            const mode2 = a[1]?.toLowerCase() ?? "standard";
            p.community = p.community && p.community !== mode2 ? "both" : mode2;
          } else {
            issue(n, "NX_BGP_NEIGHBOR_AF", "Unsupported neighbor address-family setting. Check filtering, path attributes and community propagation.");
            return true;
          }
        } else if (a = /^network ([\d.]+\/\d+)$/i.exec(line)) {
          if (!networks.has(a[1])) {
            networks.add(a[1]);
            b.networks.push(a[1]);
          }
        } else if ((a = /^distance (\d+) (\d+) (\d+)$/i.exec(line)) && !b.distance) b.distance = [+a[1], +a[2], +a[3]];
        else if ((a = /^maximum-paths (\d+)$/i.exec(line)) && b.maximumPaths === void 0) b.maximumPaths = +a[1];
        else {
          issue(n, "NX_BGP_AF", "Only IPv4 unicast network origination, distances and compatible eBGP path limits are modeled.");
          return true;
        }
      } else if (/^address-family ipv4 unicast$/i.test(line)) {
        af = indent;
        if (p) activated.add(p);
      } else if (p) {
        if ((a = /^remote-as (\d+)$/i.exec(line)) && !p.remoteAs) p.remoteAs = a[1];
        else if ((a = /^update-source (.+)$/i.exec(line)) && normalize(a[1])) p.updateSource = normalize(a[1]);
        else if (/^(no )?shutdown$/i.test(line)) p.shutdown = !/^no /i.test(line);
        else {
          issue(n, "NX_BGP_NEIGHBOR", "Review the BGP neighbor scope. A concrete remote AS and supported IPv4 unicast settings are required.");
          return true;
        }
      } else if (a = /^neighbor ([\d.]+)(?: remote-as (\d+))?$/i.exec(line)) {
        const peer = { ip: a[1], remoteAs: a[2] ?? "", lines: [n] };
        b.peers.push(peer);
        neighbor = { peer, indent };
        mark(n, "BGP neighbor " + peer.ip);
        return true;
      } else if (a = /^router-id ([\d.]+)$/i.exec(line)) b.routerId = a[1];
      else if (/^(?:no )?log-neighbor-changes$/i.test(line)) {
        omit(n, "BGP neighbor change logging omitted. Review logging on the target.", "setting");
        return true;
      } else {
        issue(n, "NX_BGP", "Only the default routing table with IPv4 unicast and explicit neighbor settings is supported.");
        return true;
      }
      const scope = p ?? b;
      scope.lines.push(n);
      mark(n, p ? "BGP neighbor " + p.ip : "BGP");
      return true;
    }
    if (/^feature bgp$/i.test(line)) {
      if (feature) omit(feature, "Duplicate BGP feature enable command.");
      feature = n;
      mark(n, "BGP");
      return true;
    }
    if (a = /^router bgp (\d+)$/i.exec(line)) {
      if (m.bgp && m.bgp.asn !== a[1]) {
        issue(n, "NX_BGP", "Multiple BGP processes cannot be combined.");
        return true;
      }
      m.bgp ??= { asn: a[1], lines: [], networks: [], peers: [] };
      m.bgp.lines.push(n);
      router = indent;
      mark(n, "BGP");
      return true;
    }
    if (a = /^ip prefix-list ([\w.-]+) seq (\d+) (permit|deny) ([\d.]+\/\d+)(?: ge (\d+))?(?: le (\d+))?$/i.exec(line)) {
      const rule = { name: a[1], seq: +a[2], action: a[3].toLowerCase(), prefix: a[4], lines: [n] };
      if (a[5]) rule.ge = +a[5];
      if (a[6]) rule.le = +a[6];
      if (!validPrefix(rule)) issue(n, "NX_PREFIX", "Review the IPv4 prefix-list name and sequence number.");
      else {
        m.prefixes.push(rule);
        mark(n, rule.name);
      }
      return true;
    }
    if (a = /^route-map ([\w.-]+) (permit|deny)(?: (\d+))?$/i.exec(line)) {
      const rule = { name: a[1], action: a[2].toLowerCase(), seq: a[3] ? +a[3] : 10, lines: [n] };
      if (!validPolicy(rule)) issue(n, "NX_ROUTING_POLICY", "Review the route-map name and sequence number.");
      else {
        m.policies.push(rule);
        policy = { rule, indent };
        mark(n, rule.name);
      }
      return true;
    }
    return false;
  }
  function finish() {
    if (!m.bgp) {
      if (feature) omit(feature, "The BGP feature has no associated routing process. Verify feature enablement separately.", "setting");
      return;
    }
    if (!feature) issue(m.bgp.lines[0], "NX_BGP_FEATURE", "Confirm the source BGP feature is enabled.");
    else m.bgp.lines.push(feature);
    for (const peer of m.bgp.peers) if (!activated.has(peer)) {
      issue(peer.lines[0], "NX_BGP_ACTIVATION", "A neighbor without an explicit IPv4 unicast address family cannot be activated implicitly.");
    }
    if (m.bgp.maximumPaths !== void 0 && (m.bgp.maximumPaths > 64 || m.bgp.peers.some((p) => p.remoteAs === m.bgp.asn))) {
      issue(m.bgp.lines[0], "NX_BGP_PATHS", "Separate iBGP and eBGP path limits or more than 64 paths require a verified profile.");
    }
  }
  return { consume, finish };
}
function groups(rules) {
  const result = /* @__PURE__ */ new Map();
  for (const r of rules.toSorted((a, b) => a.seq - b.seq)) {
    const entries = result.get(r.name) ?? [];
    entries.push(r);
    result.set(r.name, entries);
  }
  return result;
}
function emitPolicies(m, emit, findings) {
  const seen = /* @__PURE__ */ new Map();
  for (const [name, rules] of groups(m.prefixes)) {
    const key2 = name.toLowerCase();
    if (rules.some((r) => !validPrefix(r)) || seen.has(key2)) {
      findings.push({
        severity: "error",
        code: "NX_PREFIX",
        object: name,
        lines: unique(rules.flatMap((r) => r.lines)),
        message: "Verify unique case-insensitive names, IPv4 address family and supported prefix-list sequences."
      });
      continue;
    }
    seen.set(key2, name);
    for (const r of rules) {
      const fields3 = ["ip prefix-list", name, "seq", String(r.seq), r.action, r.prefix];
      if (r.ge !== void 0) fields3.push("ge", String(r.ge));
      if (r.le !== void 0) fields3.push("le", String(r.le));
      emit(fields3.join(" "), r.lines, "Preserve prefix order and exact permitted length bounds.");
    }
  }
  for (const [name, rules] of groups(m.policies)) {
    if (rules.some((r) => !validPolicy(r) || r.prefixList && seen.get(r.prefixList.toLowerCase()) !== r.prefixList)) {
      findings.push({
        severity: "error",
        code: "NX_ROUTING_POLICY",
        object: name,
        lines: unique(rules.flatMap((r) => r.lines)),
        message: "Verify the route-map sequence, identifier and each referenced IPv4 prefix list."
      });
      continue;
    }
    for (const r of rules) {
      emit("route-map " + name + " " + r.action + " " + r.seq, r.lines);
      if (r.prefixList) emit("  match ip address prefix-list " + r.prefixList, r.lines);
      if (r.localPref !== void 0) emit("  set local-preference " + r.localPref, r.lines);
      if (r.metric !== void 0) emit("  set metric " + r.metric, r.lines);
      emit("exit", r.lines);
    }
  }
}
function emitBgp(m, emit, findings, input) {
  const b = m.bgp;
  if (!b) return;
  const lines = unique([...b.lines, ...b.peers.flatMap((p) => p.lines)]);
  if (b.maximumPaths !== void 0 && (b.maximumPaths > 64 || b.peers.some((p) => p.remoteAs === b.asn)) || b.ecmpLimit !== void 0 && b.ecmpLimit !== b.maximumPaths) {
    findings.push({
      severity: "error",
      code: "NX_BGP",
      lines,
      message: "Separate iBGP and eBGP path limits, unequal ECMP limits or more than 64 paths require a verified profile."
    });
    return;
  }
  const refs = (pattern) => b.lines.filter((n) => pattern.test(input[n - 1]?.text.trim() ?? ""));
  const headers = refs(/^(?:feature bgp|router bgp\s)/i);
  if (!headers.length) headers.push(b.lines[0]);
  const origin2 = (pattern) => {
    const matches = refs(pattern);
    return matches.length ? matches : headers;
  };
  const networks = /* @__PURE__ */ new Map();
  for (const line of b.lines) {
    const addr = /^network\s+([\d.]+)/i.exec(input[line - 1]?.text.trim() ?? "")?.[1];
    if (addr) {
      const group = networks.get(addr) ?? [];
      group.push(line);
      networks.set(addr, group);
    }
  }
  emit("router bgp " + b.asn, headers);
  if (b.routerId) emit("  router-id " + b.routerId, origin2(/^(?:bgp )?router-id\s/i));
  emit("  address-family ipv4 unicast", origin2(/^address-family ipv4/i));
  if (b.distance || supportsDistance(m.os) && m.os !== "nxos") {
    emit("    distance " + bgpDistance(m).join(" "), origin2(/^distance\s/i), "Keep BGP route preferences across OS defaults.");
  }
  if (b.maximumPaths !== void 0) emit("    maximum-paths " + b.maximumPaths, origin2(/^maximum-paths\s/i));
  for (const prefix3 of b.networks) emit("    network " + prefix3, networks.get(prefix3.split("/")[0]) ?? headers);
  emit("  exit", headers);
  for (const p of b.peers) {
    if (p.community === "all" || p.updateSource && !/^(?:Ethernet\d+\/\d+|Loopback\d+|Vlan\d+|Port-Channel\d+)$/i.test(p.updateSource)) {
      findings.push({
        severity: "error",
        code: "NX_BGP_NEIGHBOR",
        lines: unique(p.lines),
        object: p.ip,
        message: p.community === "all" ? "Large-community propagation is unverified. Standard and extended communities alone are insufficient." : "A BGP update source must map to a supported interface."
      });
      continue;
    }
    emit("  neighbor " + p.ip + " remote-as " + p.remoteAs, p.lines);
    if (p.shutdown) emit("    shutdown", p.lines);
    if (p.updateSource) emit("    update-source " + p.updateSource, p.lines);
    emit("    address-family ipv4 unicast", p.lines);
    if (p.community) emit("      send-community " + p.community, p.lines);
    if (p.in) emit("      route-map " + p.in + " in", p.lines);
    if (p.out) emit("      route-map " + p.out + " out", p.lines);
    emit("    exit", p.lines);
    emit("  exit", p.lines);
  }
  emit("exit", headers);
}

// src/vendors/nxos/index.ts
function portName2(s) {
  const m = /^(ethernet|eth|port-channel|po|vlan|loopback|lo|mgmt)\s*(\d+(?:\/\d+){0,2})$/i.exec(s);
  if (!m) return;
  const id = m[2];
  if (/^eth/i.test(m[1])) {
    if (/^[1-9]\d*\/[1-9]\d*(?:\/[1-9]\d*)?$/.test(id)) return ["Ethernet" + id, "physical"];
    return;
  }
  if (id.includes("/")) return;
  if (/^lo/i.test(m[1])) return ["Loopback" + id, "loopback"];
  if (/^po/i.test(m[1])) return ["Port-Channel" + id, "bundle"];
  if (/^vlan/i.test(m[1])) return ["Vlan" + id, "svi"];
  return ["mgmt" + id, "management"];
}
function vlanList(s) {
  if (/^none$/i.test(s)) return [];
  if (s.length > 8192 || !/^\d{1,4}(?:-\d{1,4})?(?:,\d{1,4}(?:-\d{1,4})?)*$/.test(s)) return;
  let count = 0;
  for (const item of s.split(",")) {
    const [lo, hi = lo] = item.split("-").map(Number);
    if (lo < 1 || hi > 4094 || lo > hi || (count += hi - lo + 1) > 4094) return;
  }
  return expandVlans(s);
}
function parseStatic2(line, n, vrf, m, issue) {
  const a = /^(ip|ipv6) route ([\da-f:.]+)(?:\/(\d{1,3})| ([\d.]+)) (.+)$/i.exec(line);
  if (!a) return false;
  const v6 = a[1].toLowerCase() === "ipv6";
  const len = a[3] ? Number(a[3]) : maskToLength(a[4]);
  const invalid2 = () => {
    issue(n, "NX_ROUTE", "Check the static route family, network, next hop, outgoing interface, name, tag and preference.");
    return true;
  };
  if (len < 0 || len > (v6 ? 128 : 32) || a[2].includes(":") !== v6 || v6 && a[4]) return invalid2();
  const route = { prefix: a[2] + "/" + len, nextHop: "", lines: [n] };
  if (vrf) route.vrf = vrf.name;
  const fields3 = a[5].split(" ");
  function takeEgress() {
    const token = fields3[0];
    if (!token) return;
    const separated = /^(?:eth(?:ernet)?|po(?:rt-channel)?|vlan|null)$/i.test(token);
    const name = separated ? token + fields3[1] : token;
    const port = portName2(name);
    if (/^null0$/i.test(name)) route.egress = "Null0";
    else if (port && ["physical", "svi", "bundle"].includes(port[1])) route.egress = port[0];
    else return;
    fields3.splice(0, separated ? 2 : 1);
  }
  takeEgress();
  if (/^[\da-f:.]+$/i.test(fields3[0] ?? "") && /[.:]/.test(fields3[0])) {
    route.nextHop = fields3.shift();
    if (route.nextHop.includes(":") !== v6 || route.egress === "Null0") return invalid2();
    if (!route.egress && v6) takeEgress();
  }
  if (!route.nextHop && !route.egress) return invalid2();
  while (fields3.length) {
    const option = fields3.shift().toLowerCase();
    if (option === "name" && !route.label && /^[\w.-]{1,32}$/.test(fields3[0] ?? "")) route.label = fields3.shift();
    else if (option === "tag" && route.tag === void 0 && /^\d{1,10}$/.test(fields3[0] ?? "") && +fields3[0] <= 4294967295) route.tag = Number(fields3.shift());
    else if (/^\d{1,3}$/.test(option) && +option >= 1 && +option <= 255 && route.distance === void 0) route.distance = +option;
    else return invalid2();
  }
  m.routes.push(route);
  return true;
}
function portSetting(line, port, n, issue) {
  const lower = line.toLowerCase();
  let a;
  if (/^(no )?shut(?:down)?$/i.test(line)) port.shutdown = !lower.startsWith("no ");
  else if (a = /^description (.+)$/i.exec(line)) port.description = a[1];
  else if (lower === "no description") delete port.description;
  else if (a = /^vrf member ([\w.-]{1,32})$/i.exec(line)) {
    if (port.addresses.length && a[1] !== port.vrf) issue(n, "NX_VRF_ORDER", "Selecting a VRF after addressing may clear the addresses. Place VRF membership first.");
    port.vrf = a[1];
  } else if (a = /^(ip|ipv6) address ([\da-f:.]+)(?:\/(\d{1,3})| ([\d.]+))( secondary)?$/i.exec(line)) {
    const v6 = a[1].toLowerCase() === "ipv6";
    const len = a[3] ? Number(a[3]) : maskToLength(a[4]);
    if (len < 0 || len > (v6 ? 128 : 32) || a[2].includes(":") !== v6) issue(n, "NX_ADDRESS", "Verify address family and subnet mask.");
    else {
      const addr = a[2] + "/" + len;
      const primary = port.addresses.find((x) => !x.includes(":"));
      if (a[5] && (v6 || !primary || primary === addr)) issue(n, "NX_SECONDARY", "A secondary address requires a distinct primary IPv4 address first.");
      else if (!a[5] && !v6 && primary && primary !== addr) issue(n, "NX_SECONDARY", "An additional IPv4 address requires explicit secondary semantics.");
      else if (!port.addresses.includes(addr)) port.addresses.push(addr);
    }
  } else if (/^no (?:ip|ipv6) address$/i.test(line)) port.addresses = port.addresses.filter((x) => x.includes(":") !== (lower === "no ipv6 address"));
  else if (lower === "no switchport") {
    port.mode = "routed";
    delete port.access;
    delete port.allowed;
    delete port.native;
  } else if (lower === "switchport") port.mode = port.mode === "trunk" ? "trunk" : "access";
  else if (lower === "switchport mode access") port.mode = "access";
  else if (lower === "switchport mode trunk") port.mode = "trunk";
  else if (a = /^switchport access vlan (\d+)$/i.exec(line)) port.access = +a[1];
  else if (a = /^switchport trunk native vlan (\d+)$/i.exec(line)) port.native = +a[1];
  else if (a = /^switchport trunk allowed vlan (?:(add|remove) )?(\S+)$/i.exec(line)) {
    const list = vlanList(a[2]);
    if (!list) issue(n, "NX_VLAN_LIST", "Supply an explicit, valid allowed VLAN list.");
    else if (!a[1]) port.allowed = list;
    else if (!port.allowed) issue(n, "NX_VLAN_BASE", "A relative VLAN change requires an earlier explicit allowed list.");
    else if (a[1].toLowerCase() === "add") port.allowed = [.../* @__PURE__ */ new Set([...port.allowed, ...list])].sort((x, y) => x - y);
    else {
      const removed = new Set(list);
      port.allowed = port.allowed.filter((x) => !removed.has(x));
    }
  } else if (a = /^channel-group (\d+)(?: mode (active|passive|on))?$/i.exec(line)) {
    port.bundle = +a[1];
    port.lacp = a[2]?.toLowerCase() ?? "on";
  } else if (lower === "no channel-group") {
    delete port.bundle;
    delete port.lacp;
  } else if (a = /^mtu (\d+)$/i.exec(line)) port.mtu = +a[1];
  else if (a = /^speed (auto|\d+)$/i.exec(line)) port.speed = a[1];
  else return false;
  return true;
}
function validate(m, issue, input) {
  const vlans = /* @__PURE__ */ new Set([1, ...m.vlans.map((v) => v.id)]);
  const vrfs = new Set(m.vrfs.map((v) => v.name));
  const bundles = new Map(m.ports.filter((p) => p.kind === "bundle").map((p) => [Number(p.name.match(/\d+$/)?.[0]), p]));
  const checkVlan = (v, n, needDefinition = true) => {
    if (!Number.isInteger(v) || v < 1 || v > 3967) issue(n, "NX_RESERVED_VLAN", "Use VLAN 1–3967 or supply a verified reserved VLAN profile.");
    else if (needDefinition && !vlans.has(v)) issue(n, "NX_MISSING_VLAN", "Define the referenced VLAN before using it.");
  };
  for (const vlan of m.vlans) checkVlan(vlan.id, vlan.lines[0]);
  for (const r of m.routes) if (r.vrf && !vrfs.has(r.vrf)) issue(r.lines[0], "NX_VRF", "The static route references an undefined VRF.");
  for (const p of m.ports) {
    const n = p.lines[0];
    const at = (command) => origin(p, input, command).primaryLine ?? n;
    const mode2 = at(/^(?:no\s+)?switchport(?:\s+mode\s|$)/i);
    const access2 = at(/^switchport\s+access\s+vlan\s/i);
    const native2 = at(/^switchport\s+trunk\s+native\s+vlan\s/i);
    const allowed = at(/^switchport\s+trunk\s+allowed\s+vlan\s/i);
    const channel2 = at(/^channel-group\s/i);
    const parent = p.bundle === void 0 ? void 0 : bundles.get(p.bundle);
    if (p.kind === "svi") checkVlan(Number(p.name.slice(4)), n);
    if (p.vrf && !vrfs.has(p.vrf)) issue(at(/^vrf\s/i), "NX_VRF", "Declare the interface VRF and review its routes.");
    if (p.kind === "management") issue(n, "NX_MANAGEMENT", "Plan out-of-band management independently of data ports.");
    if (p.bundle !== void 0) {
      if (!parent || p.kind !== "physical" || !p.lacp || p.addresses.length || p.vrf) issue(channel2, "NX_BUNDLE", "A channel member requires a defined port channel, compatible mode, and no local L3 settings.");
      else {
        const conflict = (line, field2) => issue(line, "NX_CONFLICT", "Align the member " + field2 + " with its port channel.");
        if (p.mode && p.mode !== parent.mode) conflict(mode2, "mode");
        if (p.access !== void 0 && p.access !== (parent.access ?? 1)) conflict(access2, "access VLAN");
        if (p.native !== void 0 && p.native !== (parent.native ?? 1)) conflict(native2, "native VLAN");
        if (p.allowed !== void 0 && compressVlans(p.allowed) !== compressVlans(parent.allowed ?? [])) conflict(allowed, "allowed VLAN list");
      }
    }
    if (p.kind === "bundle" && (!/^Port-Channel[1-9]\d*$/i.test(p.name) || Number(p.name.slice(12)) > 4096)) {
      issue(n, "NX_GROUP_ID", "Use a Nexus port-channel ID between 1 and 4096.");
    }
    if (p.access !== void 0) checkVlan(p.access, access2);
    if (p.native !== void 0) checkVlan(p.native, native2);
    const reserved = new Set(p.allowed?.filter((v) => !Number.isInteger(v) || v < 1 || v > 3967));
    if (reserved.size) {
      const locations2 = /* @__PURE__ */ new Set();
      for (let i = p.lines.length - 1; i >= 0 && reserved.size; i--) {
        const line = p.lines[i];
        const item = /^switchport\s+trunk\s+allowed\s+vlan\s+(?:add\s+)?([\d,-]+)$/i.exec(input[line - 1]?.text.trim() ?? "");
        if (!item) continue;
        for (const id of vlanList(item[1]) ?? []) if (reserved.delete(id)) locations2.add(line);
      }
      if (reserved.size) locations2.add(allowed);
      for (const line of locations2) issue(line, "NX_RESERVED_VLAN", "A trunk permits a reserved VLAN. Review the target allocation.");
    }
    if (p.mode === "trunk" && !p.allowed && !parent) issue(mode2, "NX_OPEN_TRUNK", "Specify an explicit trunk allow list to preserve the VLAN boundary.");
    if (p.allowed && !p.allowed.length) issue(allowed, "NX_EMPTY_TRUNK", "A trunk allowing no VLANs cannot be translated as an unrestricted trunk.");
    if ((p.mode === "access" || p.mode === "trunk") && (p.addresses.length || p.vrf)) issue(at(/^(?:(?:ip|ipv6)\s+address|vrf)\s/i), "NX_L2_L3", "An L2 switchport cannot carry a routed address or VRF directly.");
    if (p.mode !== "trunk" && (p.native !== void 0 || p.allowed !== void 0) || p.mode !== "access" && p.access !== void 0) {
      issue(mode2, "NX_MODE", "Resolve contradictory active and inactive switchport settings.");
    }
  }
}
function parse4(ctx) {
  const { model: m, mark, omit, issue } = ctx;
  const features = /* @__PURE__ */ new Map();
  const explicitState = /* @__PURE__ */ new Set();
  const bareSwitchports = /* @__PURE__ */ new Set();
  const vlanMap = /* @__PURE__ */ new Map();
  const vrfMap = /* @__PURE__ */ new Map();
  const aclSequences = /* @__PURE__ */ new Map();
  const aclSlots = /* @__PURE__ */ new Set();
  const aclHeaders = /* @__PURE__ */ new Map();
  const ospfPorts = /* @__PURE__ */ new Map();
  const routing = routingReader(ctx, (s) => portName2(s)?.[0]);
  let passiveDefault = false;
  let scope = {};
  let defaultMode = "routed";
  let defaultShut = false;
  let vlanWork = 0;
  m.ipRouting = true;
  for (const { n, text, indent, skip } of ctx.lines) {
    if (skip) continue;
    const line = /^description\s/i.test(text) ? text.trim() : text.trim().replace(/\s+/g, " ");
    const lower = line.toLowerCase();
    let a;
    if (routing.consume(line, n, indent)) {
      scope = {};
      continue;
    }
    if (/^(?:!.*|end|exit|configure terminal)$/i.test(line)) {
      scope = {};
      omit(n, "CLI mode boundary");
      continue;
    }
    if (/^version [\dA-Za-z.()_-]+(?: bios: ?[\dA-Za-z.()_-]+)?$/i.test(line)) {
      omit(n, "Source software version belongs to the inventory.");
      continue;
    }
    if (/^(?:feature vpc|vpc|peer-keepalive|peer-gateway|peer-switch)(?: |$)/i.test(line)) {
      issue(n, "NX_VPC", "vPC needs a separate two-switch design including peer link, keepalive and failover. Automatic conversion is blocked.");
      scope = {};
      continue;
    }
    if (scope.acl && (indent > (scope.indent ?? 0) || /^(?:\d+ )?(?:permit|deny|remark) /i.test(line))) {
      const { name, header } = scope.acl;
      const previous = aclSequences.get(name) ?? 0;
      const remark = /^(?:(\d+) )?remark /i.exec(line);
      const term = remark ? void 0 : aclEntry(name, header, n, line, previous);
      if (!term && !remark) {
        issue(n, "NX_ACL_TERM", "Only complete IPv4 permit or deny terms with supported address and destination-port matches can be translated.");
        continue;
      }
      const seq = term?.seq ?? (remark?.[1] ? +remark[1] : previous + 10);
      const slot = name + ":" + seq;
      if (seq < 1 || seq > 4294967295 || aclSlots.has(slot)) {
        issue(n, "NX_ACL_SEQUENCE", "Each ACL entry, including a remark, needs a unique sequence number from 1 to 4294967295.");
        continue;
      }
      aclSlots.add(slot);
      aclSequences.set(name, Math.max(previous, seq));
      if (!term) {
        omit(n, "ACL remark omitted. Review its documentation separately.", "setting");
        continue;
      }
      m.acls.push(term);
      aclHeaders.delete(header);
      mark(n, name);
      continue;
    }
    if (a = /^ip access-list ([\w.-]{1,64})$/i.exec(line)) {
      scope = { acl: { name: a[1], header: n }, indent };
      aclHeaders.set(n, a[1]);
      mark(n, a[1]);
      continue;
    }
    if (a = /^router ospf ([1-9]\d{0,4})$/i.exec(line)) {
      if (+a[1] > 65535 || m.ospf && m.ospf.process !== a[1]) {
        scope = {};
        issue(n, "NX_OSPF_PROCESS", "Use a single numeric OSPFv2 process ID from 1 to 65535.");
        continue;
      }
      m.ospf ??= { process: a[1], networks: [], lines: [] };
      m.ospf.lines.push(n);
      scope = { ospf: true, indent };
      mark(n, "OSPF");
      continue;
    }
    if (scope.ospf && m.ospf && (indent > (scope.indent ?? 0) || /^(?:router-id |(?:no )?passive-interface )/i.test(line))) {
      if (a = /^router-id ([\d.]+)$/i.exec(line)) m.ospf.routerId = a[1];
      else if (/^(no )?passive-interface default$/i.test(line)) passiveDefault = !lower.startsWith("no ");
      else {
        issue(n, "NX_OSPF_SCOPE", "This OSPFv2 command requires separate validation. Check the routing table, redistribution and process defaults.");
        continue;
      }
      m.ospf.lines.push(n);
      mark(n, "OSPF");
      continue;
    }
    if (a = /^interface (.+)$/i.exec(line)) {
      const ref = portName2(a[1]);
      scope = {};
      if (!ref) {
        issue(n, "NX_INTERFACE", "Use one supported Nexus interface per block. Review ranges, subinterfaces and overlays separately.");
        continue;
      }
      const port = getPort(m, ref[0], n, ref[1]);
      scope = { port, indent };
      mark(n, port.name);
      continue;
    }
    if (a = /^vlan ([\d,-]+)$/i.exec(line)) {
      scope = {};
      const ids = vlanList(a[1]);
      if (!ids || (vlanWork += ids.length) > 16384) {
        issue(n, "NX_VLAN_RANGE", "Verify VLAN bounds and reduce overlapping ranges.");
        continue;
      }
      const vlans = ids.map((id) => {
        const v = vlanMap.get(id) ?? { id, lines: [] };
        if (!vlanMap.has(id)) {
          vlanMap.set(id, v);
          m.vlans.push(v);
        }
        v.lines.push(n);
        return v;
      });
      scope = { vlans, indent };
      mark(n, "VLAN database");
      continue;
    }
    if (a = /^vrf context ([\w.-]{1,32})$/i.exec(line)) {
      const vrf = vrfMap.get(a[1]) ?? { name: a[1], lines: [] };
      if (!vrfMap.has(vrf.name)) {
        vrfMap.set(vrf.name, vrf);
        m.vrfs.push(vrf);
      }
      vrf.lines.push(n);
      scope = { vrf, indent };
      mark(n, vrf.name);
      continue;
    }
    if (a = /^(?:hostname|switchname) ([\w.-]+)$/i.exec(line)) {
      scope = {};
      m.hostname = a[1];
      m.hostnameLines.push(n);
      mark(n, "hostname");
      continue;
    }
    if (a = /^feature (lacp|interface-vlan|ospf)$/i.exec(line)) {
      scope = {};
      const id = a[1].toLowerCase();
      const previous = features.get(id);
      if (previous) omit(previous, "Duplicate feature enable command.");
      features.set(id, n);
      mark(n, "NX-OS feature", "The target expresses this feature on interfaces.");
      continue;
    }
    if (a = /^(no )?system default switchport( shutdown)?$/i.exec(line)) {
      scope = {};
      if (a[2]) {
        defaultShut = !a[1];
        if (!a[1]) defaultMode = "access";
      } else defaultMode = a[1] ? "routed" : "access";
      omit(n, "Global switchport default omitted. Only the effective mode and state of imported ports are translated. Review remaining ports separately.", "setting");
      continue;
    }
    if (lower === "ip routing" || lower === "ipv6 unicast-routing") {
      scope = {};
      if (lower === "ip routing") m.ipRouting = true;
      else m.ipv6Routing = true;
      mark(n, "IP forwarding");
      continue;
    }
    const nested = scope.vrf && indent > (scope.indent ?? 0) ? scope.vrf : void 0;
    if (parseStatic2(line, n, nested, m, issue)) {
      if (!nested) scope = {};
      mark(n, nested?.name ?? "Static routes");
      continue;
    }
    if (scope.port && (a = /^ip router ospf ([1-9]\d{0,4}) area ([\d.]+)$/i.exec(line))) {
      const p = scope.port;
      if (areaNumber(a[2]) === void 0 || p.ospfArea !== void 0 && (areaNumber(p.ospfArea) !== areaNumber(a[2]) || ospfPorts.get(p)?.process !== a[1])) {
        issue(n, "NX_OSPF_AREA", "Check the OSPF area and resolve conflicting area or process assignments.");
        continue;
      }
      p.ospfArea = a[2];
      ospfPorts.set(p, { process: a[1], line: n });
      p.lines.push(n);
      mark(n, p.name);
      continue;
    }
    if (scope.port && /^(no )?ip ospf passive-interface$/i.test(line)) {
      scope.port.passive = !lower.startsWith("no ");
      scope.port.lines.push(n);
      mark(n, scope.port.name);
      continue;
    }
    if (scope.port && (bindAcl(ctx, scope.port, n, line) || portSetting(line, scope.port, n, issue))) {
      if (/^(no )?shut(?:down)?$/i.test(line)) explicitState.add(scope.port);
      if (lower === "switchport") bareSwitchports.add(scope.port);
      else if (/^(?:no switchport|switchport mode )/.test(lower)) bareSwitchports.delete(scope.port);
      scope.port.lines.push(n);
      mark(n, scope.port.name);
      continue;
    }
    if (scope.vlans) {
      if ((a = /^name ([\w.:-]{1,32})$/i.exec(line)) && scope.vlans.length === 1) {
        const v = scope.vlans[0];
        v.name = a[1];
        v.lines.push(n);
        mark(n, "VLAN " + v.id);
        continue;
      }
      if (/^(?:state active|no shutdown)$/i.test(line)) {
        if ((vlanWork += scope.vlans.length) > 16384) {
          issue(n, "NX_VLAN_RANGE", "Reduce overlapping VLAN commands.");
          continue;
        }
        for (const v of scope.vlans) v.lines.push(n);
        mark(n, "VLAN database", "The VLAN remains active on the clean target.");
        continue;
      }
    }
    if (indent === 0) scope = {};
  }
  const bundles = new Map(m.ports.filter((p) => p.kind === "bundle").map((p) => [Number(p.name.slice(12)), p]));
  const usedFeatures = /* @__PURE__ */ new Set();
  routing.finish();
  for (const n of aclHeaders.keys()) issue(n, "NX_ACL_EMPTY", "An empty access list cannot be safely activated or omitted.");
  if (m.ospf) {
    const feature = features.get("ospf");
    if (feature) {
      usedFeatures.add("ospf");
      m.ospf.lines.push(feature);
    } else issue(m.ospf.lines[0], "NX_OSPF_FEATURE", "Confirm feature ospf is enabled before translating OSPFv2.");
    if (!ospfPorts.size) issue(m.ospf.lines[0], "NX_OSPF_EMPTY", "No interface participates in the selected OSPFv2 process.");
  }
  for (const p of m.ports) {
    const parent = p.bundle !== void 0 ? bundles.get(p.bundle) : void 0;
    if (parent?.mode === "trunk" && bareSwitchports.has(p) && p.access === void 0) delete p.mode;
    if (p.kind === "physical" || p.kind === "bundle") {
      p.mode ??= p.bundle ? void 0 : defaultMode;
    }
    if (!explicitState.has(p) && (p.kind === "physical" || p.kind === "svi")) {
      p.shutdown = p.kind === "svi" || (p.mode ?? parent?.mode ?? defaultMode) === "routed" || defaultShut;
      issue(p.lines[0], "NX_DEFAULT_STATE", "No explicit admin state. Check the Nexus system defaults before lab testing.", "info");
    }
    const membership = ospfPorts.get(p);
    if (membership) {
      if (membership.process !== m.ospf?.process || p.vrf || !routerPort(p) && p.kind !== "loopback") {
        issue(membership.line, "NX_OSPF_INTERFACE", "OSPFv2 requires the declared process and a default-table routed interface.");
      }
      p.passive ??= passiveDefault;
    } else if (p.passive !== void 0) {
      issue(
        origin(p, ctx.lines, /^(no )?ip ospf passive-interface$/i).primaryLine ?? p.lines[0],
        "NX_OSPF_PASSIVE",
        "Confirm the associated OSPF area before translating this passive state."
      );
    }
    if ((p.aclIn || p.aclOut) && !routerPort(p)) {
      for (const binding of scopedLines(p, ctx.lines, /^ip\s+access-group\s/i)) issue(binding, "NX_ACL_PORT", "Preserve IPv4 router filters only on supported routed interfaces. Check port ACL semantics separately.");
    }
    const required = p.kind === "svi" ? "interface-vlan" : p.lacp && p.lacp !== "on" ? "lacp" : void 0;
    if (required) {
      const enabled = features.get(required);
      if (enabled) {
        usedFeatures.add(required);
        p.lines.push(enabled);
      } else if (required === "interface-vlan") issue(p.lines[0], "NX_SVI_FEATURE", "Confirm feature interface-vlan on the source before migrating an SVI.");
      else issue(origin(p, ctx.lines, /^channel-group\s/i).primaryLine ?? p.lines[0], "NX_LACP_FEATURE", "Confirm feature lacp on the source before migrating active or passive members.");
    }
  }
  for (const [feature, n] of features) if (!usedFeatures.has(feature)) {
    omit(n, "The " + feature + " feature has no configured dependent interface. Review the unused feature on the target.", "setting");
  }
  validate(m, issue, ctx.lines);
}
function scopedLines(ref, input, field2) {
  const matching = ref.lines.filter((n) => field2.test(input[n - 1]?.text.trim() ?? ""));
  return matching.length ? matching : ref.lines;
}
function render4(m, emit, _options, findings, input = []) {
  const fail = (n, code, message) => findings.push({ severity: "error", lines: n ? [n] : [], code, message });
  const block = (lines, code, message, object) => {
    const refs = [...new Set(lines)].sort((a, b) => a - b);
    findings.push({ severity: "error", lines: refs, code, message, object });
  };
  validate(m, fail, input);
  const ospf2 = m.ospf;
  const ospfPorts = m.ports.filter((p) => p.ospfArea !== void 0);
  const supportedOspf = ospf2 && !ospf2.redistributeConnected && /^[1-9]\d{0,4}$/.test(ospf2.process) && +ospf2.process <= 65535 && ospfPorts.length > 0;
  if (ospf2 && !supportedOspf) block(
    ospf2.lines,
    "NX_OSPF",
    "This NX-OS profile requires a single numeric OSPFv2 process with active area assignments and no redistribution.",
    "OSPF"
  );
  for (const ipv6 of [false, true]) {
    if ((ipv6 ? m.ipv6Routing : m.ipRouting) !== false) continue;
    const routes = m.routes.filter((r) => !r.vrf && r.prefix.includes(":") === ipv6);
    const links = m.ports.filter((p) => !p.vrf && p.addresses.some((a) => a.includes(":") === ipv6));
    if (!routes.length && !links.length) continue;
    const disabled = ipv6 ? /^no\s+ipv6\s+unicast-routing$/i : /^no\s+ip\s+routing$/i;
    const command = input.findLast((l) => !l.skip && disabled.test(l.text.trim()));
    const addresses = ipv6 ? /^ipv6\s+address\s/i : /^ip\s+address\s/i;
    const refs = [...command ? [command.n] : [], ...routes.flatMap((r) => r.lines), ...links.flatMap((p) => scopedLines(p, input, addresses))];
    block(refs, "NX_FORWARDING", "Verify " + (ipv6 ? "IPv6" : "IPv4") + " forwarding on the source. The destination must not enable unintended routing.");
  }
  if (m.hostname) emit("hostname " + m.hostname, m.hostnameLines);
  if (m.bgp) emit("feature bgp", [m.bgp.lines[0]], "Enable BGP before configuring the routing process.");
  emitPolicies(m, emit, findings);
  const acls = emitAcls(m, emit, findings);
  if (ospf2 && supportedOspf) {
    const process2 = scopedLines(ospf2, input, /^(?:feature ospf|router ospf\s)/i);
    emit("feature ospf", process2, "Enable OSPFv2 before declaring the routing process.");
    emit("router ospf " + ospf2.process, process2);
    if (ospf2.routerId) emit("  router-id " + ospf2.routerId, scopedLines(ospf2, input, /^router-id\s/i));
    emit("exit", process2);
    if (m.os !== "nxos") findings.push({
      code: "NX_OSPF_COST",
      severity: "warning",
      lines: process2,
      message: "Verify OSPF reference bandwidth, link costs, router ID and designated-router election against the original lab before relying on path selection."
    });
  }
  const lacp = m.ports.filter((p) => p.lacp && p.lacp !== "on");
  if (lacp.length) emit("feature lacp", lacp.flatMap((p) => scopedLines(p, input, /^channel-group\s/i)), "Enable LACP before adding members.");
  const svis = m.ports.filter((p) => p.kind === "svi");
  if (svis.length) emit("feature interface-vlan", svis.map((p) => p.lines[0]), "Enable VLAN interfaces before addressing them.");
  for (const v of m.vrfs) {
    if (!/^[\w.-]{1,32}$/.test(v.name)) fail(v.lines[0], "NX_VRF_NAME", "Use a valid NX-OS VRF name.");
    emit("vrf context " + v.name, v.lines);
    emit("exit", v.lines);
  }
  for (const v of m.vlans) {
    if (v.name && !/^[\w.:-]{1,32}$/.test(v.name)) block(scopedLines(v, input, /^name\s/i), "NX_VLAN_NAME", "Use a compatible VLAN name before exporting.");
    emit("vlan " + v.id, v.lines);
    if (v.name) emit("  name " + v.name, v.lines);
    emit("exit", v.lines);
  }
  const bundles = new Map(m.ports.filter((p) => p.kind === "bundle").map((p) => [Number(p.name.match(/\d+$/)?.[0]), p]));
  const ordered2 = [...m.ports].sort((a, b) => Number(b.kind === "bundle") - Number(a.kind === "bundle"));
  for (const p of ordered2) {
    const parent = p.bundle !== void 0 ? bundles.get(p.bundle) : void 0;
    const n = p.lines[0];
    const incompatible = portName2(p.name)?.[1] !== p.kind;
    if (incompatible) block(p.lines, "NX_INTERFACE", "Map this unsupported interface type to a compatible target.", p.name);
    for (const service of p.services) block(
      service.lines.length ? service.lines : p.lines,
      "NX_INTERFACE",
      "This Ethernet service needs separate verification on the NX-OS target.",
      p.name
    );
    let incomplete = false;
    for (const [binding, re] of [[p.aclIn, /^ip\s+access-group\s+\S+\s+in$/i], [p.aclOut, /^ip\s+access-group\s+\S+\s+out$/i]]) {
      if (binding && (!routerPort(p) || !acls.has(binding))) {
        incomplete = true;
        block(scopedLines(p, input, re), "NX_INTERFACE", "This IPv4 filter needs a fully translated access list and a compatible routed interface.", p.name);
      }
    }
    const areaRefs = scopedLines(p, input, /^ip\s+(?:router\s+)?ospf\s+(?:\S+\s+)?area\s/i);
    if (p.ospfArea !== void 0 && (!supportedOspf || p.vrf || !routerPort(p) && p.kind !== "loopback")) {
      incomplete = true;
      block(areaRefs, "NX_INTERFACE", "The interface OSPF area requires a supported process in the default routing table.", p.name);
    }
    const badSpeed = !!p.speed && !/^(?:auto|\d+)$/i.test(p.speed);
    if (badSpeed) block(scopedLines(p, input, /^speed\s/i), "NX_SPEED", "Verify this vendor-specific speed setting and negotiate a compatible link.", p.name);
    const secondary = p.addresses.filter((a) => !a.includes(":")).length > 1 && !["ios", "iosxe", "nxos", "eos"].includes(m.os);
    if (secondary) block(scopedLines(p, input, /^ip\s+address\s/i), "NX_SECONDARY", "Verify primary and secondary address selection before exporting to NX-OS.", p.name);
    if (incompatible || p.services.length || incomplete || badSpeed || secondary) continue;
    emit("interface " + p.name, p.lines);
    if (p.description) emit("  description " + p.description, p.lines);
    if (p.kind === "physical" || p.kind === "bundle") {
      const sw = parent ?? p;
      const ref = parent ? [...p.lines, ...parent.lines] : p.lines;
      if (sw.mode === "access" || sw.mode === "trunk") {
        emit("  switchport", ref);
        emit("  switchport mode " + sw.mode, ref);
        if (sw.mode === "trunk") {
          if (sw.native !== void 0) emit("  switchport trunk native vlan " + sw.native, ref);
          if (sw.allowed?.length) emit("  switchport trunk allowed vlan " + compressVlans(sw.allowed), ref);
        } else if (sw.access !== void 0) emit("  switchport access vlan " + sw.access, ref);
      } else if (sw.mode === "routed" || sw.addresses.length) emit("  no switchport", ref);
      else fail(n, "NX_PORT_MODE", "Specify a physical or port-channel interface mode.");
    }
    if (p.speed) emit("  speed " + p.speed, p.lines);
    if (p.mtu !== void 0) emit("  mtu " + p.mtu, p.lines);
    if (p.vrf) emit("  vrf member " + p.vrf, p.lines);
    let v43 = 0;
    for (const addr of p.addresses) {
      const ipv6 = addr.includes(":");
      emit("  " + (ipv6 ? "ipv6" : "ip") + " address " + addr + (!ipv6 && v43++ ? " secondary" : ""), p.lines);
    }
    if (p.aclIn) emit("  ip access-group " + p.aclIn + " in", scopedLines(p, input, /^ip\s+access-group\s+\S+\s+in$/i));
    if (p.aclOut) emit("  ip access-group " + p.aclOut + " out", scopedLines(p, input, /^ip\s+access-group\s+\S+\s+out$/i));
    if (ospf2 && p.ospfArea !== void 0) {
      const selectors = ospf2.networks.length ? scopedLines(ospf2, input, /^network\s/i) : [];
      emit(
        "  ip router ospf " + ospf2.process + " area " + p.ospfArea,
        [...areaRefs, ...selectors],
        "Set the effective OSPFv2 area explicitly on this routed interface."
      );
      if (p.passive) emit("  ip ospf passive-interface", scopedLines(p, input, /^(?:ip ospf passive-interface|passive-interface\s)/i));
    }
    if (p.bundle !== void 0) emit("  channel-group " + p.bundle + " mode " + (p.lacp ?? "on"), p.lines);
    emit("  " + (p.shutdown ? "shutdown" : "no shutdown"), p.lines);
    emit("exit", p.lines);
  }
  for (const r of m.routes) {
    const ipv6 = r.prefix.includes(":");
    if (r.egress && r.egress !== "Null0" && !["physical", "bundle", "svi"].includes(portName2(r.egress)?.[1] ?? "") || !r.nextHop && !r.egress || r.nextHop && r.egress === "Null0" || r.label !== void 0 && !/^[\w.-]{1,32}$/.test(r.label) || r.tag !== void 0 && (!Number.isInteger(r.tag) || r.tag < 0 || r.tag > 4294967295)) {
      block(r.lines, "NX_ROUTE", "Review the NX-OS egress, next hop, label or route tag before exporting.");
      continue;
    }
    const fields3 = [ipv6 ? "ipv6" : "ip", "route", r.prefix];
    if (r.egress && !ipv6) fields3.push(r.egress);
    if (r.nextHop) fields3.push(r.nextHop);
    if (r.egress && ipv6) fields3.push(r.egress);
    if (r.label) fields3.push("name", r.label);
    if (r.tag !== void 0) fields3.push("tag", String(r.tag));
    if (r.distance !== void 0) fields3.push(String(r.distance));
    if (r.vrf) emit("vrf context " + r.vrf, r.lines);
    emit((r.vrf ? "  " : "") + fields3.join(" "), r.lines);
    if (r.vrf) emit("exit", r.lines);
  }
  emitBgp(m, emit, findings, input);
}

// src/vendors/frr/index.ts
var frr_exports = {};
__export(frr_exports, {
  parse: () => parse5,
  render: () => render5
});

// src/vendors/frr/bgp.ts
var bits2 = { standard: 1, extended: 2, both: 3, large: 4, all: 7 };
var propagation = {
  1: "standard",
  2: "extended",
  3: "both",
  7: "all"
};
function ipv43(value) {
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(value) && value.split(".").every((part) => Number(part) <= 255);
}
var BgpReader = class {
  peers = /* @__PURE__ */ new Map();
  defaultIpv4 = true;
  requirePolicy = true;
  family = "none";
  importCheck = true;
  // Return false for anything outside the supported subset. The engine masks
  // unidentified statements and prevents the entire candidate from exporting.
  read(ctx, b, n, s) {
    let m;
    const mark = () => {
      b.lines.push(n);
      ctx.mark(n, "BGP " + b.asn);
      return true;
    };
    if (/^address-family /.test(s)) {
      if (this.family !== "none") ctx.issue(n, "FRR_AF_NESTING", "Close the previous BGP address family before entering another.");
      if (/^address-family ipv4(?: unicast)?$/.test(s)) {
        this.family = "ipv4";
        return mark();
      }
      this.family = "unsupported";
      ctx.issue(n, "FRR_AF", "Only BGP IPv4 unicast is modeled. Review all neighbors and policies in this address family.");
      return true;
    }
    if (s === "exit-address-family") {
      if (this.family === "none") ctx.issue(n, "FRR_AF_EXIT", "An address family terminator has no matching block.");
      this.family = "none";
      return mark();
    }
    if (this.family === "unsupported") return false;
    if (m = /^bgp router-id ([\d.]+)$/.exec(s)) b.routerId = m[1];
    else if (/^(no )?bgp default ipv4-unicast$/.test(s)) this.defaultIpv4 = !s.startsWith("no ");
    else if (/^(no )?bgp ebgp-requires-policy$/.test(s)) this.requirePolicy = !s.startsWith("no ");
    else if (/^(no )?bgp network import-check$/.test(s)) this.importCheck = !s.startsWith("no ");
    else if (m = /^network ([\d.]+\/\d+)$/.exec(s)) {
      if (!b.networks.includes(m[1])) b.networks.push(m[1]);
    } else if (m = /^distance bgp (\d+) (\d+) (\d+)$/.exec(s)) {
      b.distance = [Number(m[1]), Number(m[2]), Number(m[3])];
      if (b.distance.some((v) => v < 1 || v > 255)) ctx.issue(n, "FRR_BGP_DISTANCE", "BGP distances must be in the range 1 through 255.");
    } else if (m = /^maximum-paths (\d+)$/.exec(s)) b.maximumPaths = Number(m[1]);
    else if (m = /^(no )?neighbor ([\w.-]+) (.+)$/.exec(s)) {
      const [, no, name, statement] = m;
      const p = this.peers.get(name) ?? { lines: [] };
      if (!no && statement === "peer-group") p.isGroup = true;
      else if (!no && (m = /^peer-group ([\w.-]+)$/.exec(statement))) p.group = m[1];
      else if (!no && (m = /^remote-as (\d+)$/.exec(statement))) p.remoteAs = m[1];
      else if (!no && (m = /^update-source ([\w.-]+)$/.exec(statement))) p.updateSource = m[1];
      else if (!no && (m = /^route-map ([\w.-]+) (in|out)$/.exec(statement))) {
        p[m[2]] = m[1];
      } else if (m = /^send-community(?: (all|both|extended|standard|large))?$/.exec(statement)) {
        const mask = bits2[m[1] ?? "standard"];
        p.changedBits = (p.changedBits ?? 0) | mask;
        p.communityBits = no ? (p.communityBits ?? 7) & ~mask : (p.communityBits ?? 7) | mask;
      } else if (statement === "activate") p.active = !no;
      else if (statement === "shutdown") p.shutdown = !no;
      else if (!no && /^description .+/.test(statement)) {
        ctx.omit(n, "BGP neighbor description omitted. Recreate the label separately.", "setting");
        return true;
      } else return false;
      p.lines.push(n);
      this.peers.set(name, p);
      ctx.mark(n, "BGP neighbor " + name, "Resolve neighbor inheritance and route policy");
      return true;
    } else if (/^(no )?bgp log-neighbor-changes$/.test(s)) {
      ctx.omit(n, "BGP neighbor change logging was not copied. Review logging on the target.", "setting");
      return true;
    } else return false;
    return mark();
  }
  finish(ctx, b) {
    if (!this.importCheck && b.networks.length) {
      ctx.issue(b.lines[0], "FRR_IMPORT_CHECK", "BGP can originate networks absent from the routing table. Verify the equivalent origin behavior before conversion.");
    }
    if (this.family !== "none") ctx.issue(b.lines[0], "FRR_AF_OPEN", "BGP address family is incomplete. Export a complete integrated configuration.");
    let denyName = "RS_FRR_DENY";
    const used = new Set(ctx.model.policies.map((p) => p.name));
    const attached = /* @__PURE__ */ new Set();
    for (const p of this.peers.values()) {
      if (p.in) used.add(p.in);
      if (p.out) used.add(p.out);
      if (p.group) attached.add(p.group);
    }
    for (let i = 1; used.has(denyName); i++) denyName = "RS_FRR_DENY_" + i;
    let created = false;
    for (const [name, p] of this.peers) {
      const n = p.lines[0];
      if (p.isGroup) {
        if (p.group || ipv43(name)) ctx.issue(n, "FRR_GROUP", "Nested or IP-named peer groups require manual verification.");
        if (!attached.has(name)) ctx.issue(n, "FRR_GROUP_UNUSED", "An unbound peer group would be lost. Remove it or supply its members before translation.");
        continue;
      }
      const base2 = p.group ? this.peers.get(p.group) : void 0;
      const remoteAs = p.remoteAs ?? base2?.remoteAs;
      if (!ipv43(name) || !remoteAs || p.group && !base2?.isGroup) {
        ctx.issue(n, "FRR_PEER", "Each IPv4 neighbor needs a concrete remote AS and a defined peer group if referenced.");
        continue;
      }
      if (!(p.active ?? base2?.active ?? this.defaultIpv4)) {
        ctx.issue(n, "FRR_PEER_INACTIVE", "An inactive IPv4 unicast neighbor must not be activated implicitly on the target.");
      }
      const state = { ...base2, ...p };
      const peer = {
        ip: name,
        remoteAs,
        lines: [...base2?.lines ?? [], ...p.lines]
      };
      if (state.in) peer.in = state.in;
      if (state.out) peer.out = state.out;
      if (state.updateSource) peer.updateSource = state.updateSource;
      if (state.shutdown) peer.shutdown = true;
      const mask = p.changedBits ?? 0;
      const community = (base2?.communityBits ?? 7) & ~mask | (p.communityBits ?? 7) & mask;
      if (community && !propagation[community]) ctx.issue(n, "FRR_COMMUNITY", "This combination of BGP community types cannot be represented on the destination.");
      if (community) peer.community = propagation[community];
      if (this.requirePolicy && remoteAs !== b.asn && (!state.in || !state.out)) {
        if (!created) {
          ctx.model.policies.push({ name: denyName, seq: 10, action: "deny", lines: [n] });
          created = true;
        }
        peer.in ??= denyName;
        peer.out ??= denyName;
        ctx.issue(n, "FRR_POLICY_DEFAULT", "FRR requires an eBGP policy. Directions missing a policy are mapped to an explicit deny rule.", "info");
      }
      b.peers.push(peer);
    }
  }
};
function networkIndex(b, input) {
  const origins = /* @__PURE__ */ new Map();
  const process2 = [];
  for (const line of b.lines) {
    const value = input?.[line - 1]?.text ?? "";
    const m = /^network\s+([\d.]+)(?:\/(\d+)|\s+mask\s+([\d.]+))?$/i.exec(value);
    if (!m) {
      process2.push(line);
      continue;
    }
    const prefix3 = m[1] + (m[2] ? "/" + m[2] : m[3] ? "/" + maskToLength(m[3]) : "");
    if (!origins.has(prefix3)) origins.set(prefix3, []);
    origins.get(prefix3).push(line);
  }
  const fallback = process2.length ? process2 : b.lines.slice(0, 1);
  return { process: fallback, network: (prefix3) => origins.get(prefix3) ?? origins.get(prefix3.split("/")[0]) ?? fallback.slice(0, 1) };
}
function renderBgp2(b, emit, findings, source, input) {
  const refs = networkIndex(b, input);
  const add = (s) => emit(s, refs.process, "IPv4 unicast BGP process");
  const unfiltered = b.peers.filter((p) => p.remoteAs !== b.asn && (!p.in || !p.out));
  add("router bgp " + b.asn);
  if (b.routerId) add(" bgp router-id " + b.routerId);
  add(" no bgp default ipv4-unicast");
  add(" bgp network import-check");
  if (unfiltered.length) {
    add(" no bgp ebgp-requires-policy");
    findings.push({
      severity: "info",
      code: "FRR_POLICY_EXPLICIT",
      lines: unfiltered.flatMap((p) => p.lines),
      message: "Some source eBGP directions have no filter. FRR’s global policy requirement is disabled to preserve that behavior. Verify all directions before adding neighbors."
    });
  } else add(" bgp ebgp-requires-policy");
  for (const p of b.peers) {
    if (!ipv43(p.ip) || !/^\d+$/.test(p.remoteAs)) {
      findings.push({ severity: "error", code: "FRR_PEER_FAMILY", lines: p.lines, message: "This FRR profile expects IPv4 peers with a numeric remote AS." });
      continue;
    }
    const cmd = " neighbor " + p.ip + " ";
    emit(cmd + "remote-as " + p.remoteAs, p.lines);
    if (p.updateSource) emit(cmd + "update-source " + p.updateSource, p.lines);
    if (p.shutdown) emit(cmd + "shutdown", p.lines);
  }
  add(" address-family ipv4 unicast");
  const distance = b.distance ?? (source === "eos" ? [200, 200, 200] : source === "nxos" ? [20, 200, 220] : void 0);
  if (distance) {
    if (distance.some((v) => !Number.isInteger(v) || v < 1 || v > 255)) findings.push({ severity: "error", code: "FRR_BGP_DISTANCE", lines: refs.process, message: "FRR BGP distances must be in the range 1 through 255." });
    else add("  distance bgp " + distance.join(" "));
  }
  for (const network2 of b.networks) {
    if (network2.includes(":")) findings.push({ severity: "error", code: "FRR_BGP_V6", lines: refs.network(network2), message: "IPv6 BGP origination requires a separate verified address family." });
    else emit("  network " + network2, refs.network(network2), "Originate this IPv4 unicast prefix.");
  }
  if (b.ecmpLimit !== void 0 && b.ecmpLimit !== b.maximumPaths) {
    findings.push({ severity: "error", code: "FRR_BGP_ECMP", lines: refs.process, message: "A distinct forwarding path limit needs an independently checked Linux forwarding configuration." });
  }
  if (b.maximumPaths !== void 0) add("  maximum-paths " + b.maximumPaths);
  for (const p of b.peers) {
    const cmd = "neighbor " + p.ip + " ";
    emit("  " + cmd + "activate", p.lines);
    if (p.in) emit("  " + cmd + "route-map " + p.in + " in", p.lines);
    if (p.out) emit("  " + cmd + "route-map " + p.out + " out", p.lines);
    if (p.community !== "all") {
      if (!p.community) emit("  no " + cmd + "send-community all", p.lines);
      else {
        emit("  no " + cmd + "send-community large", p.lines);
        if (p.community !== "both") emit("  no " + cmd + "send-community " + (p.community === "standard" ? "extended" : "standard"), p.lines);
      }
    }
  }
  add(" exit-address-family");
  add("exit");
}

// src/vendors/frr/index.ts
var hostChecks = "Linux must provide the intended links, VRF devices, table IDs, link membership, loopback devices, MTUs and administrative states. Verify IPv4 and IPv6 kernel forwarding, host firewall rules and reverse paths separately.";
function interfaceLine(ctx, p, n, s) {
  let m;
  if (m = /^description (.+)$/.exec(s)) p.description = m[1];
  else if (s === "no description") delete p.description;
  else if (/^(no )?shutdown$/.test(s)) p.shutdown = s === "shutdown";
  else if (m = /^(no )?(ip|ipv6) address ([\dA-Fa-f.:]+\/\d+)$/.exec(s)) {
    if (m[2] === "ipv6" !== m[3].includes(":")) {
      ctx.issue(n, "FRR_ADDRESS_FAMILY", "The address does not match the address family on this interface.");
      return;
    }
    if (m[1]) p.addresses = p.addresses.filter((a) => a !== m[3]);
    else if (!p.addresses.includes(m[3])) p.addresses.push(m[3]);
  } else if (m = /^ip ospf area ([\d.]+)$/.exec(s)) p.ospfArea = m[1];
  else if (/^(no )?ip ospf passive$/.test(s)) p.passive = !s.startsWith("no ");
  else return;
  p.lines.push(n);
  ctx.mark(n, p.name);
}
function policyLine(ctx, p, n, s) {
  let m;
  if (m = /^match ip address prefix-list ([\w.-]+)$/.exec(s)) {
    if (p.prefixList && p.prefixList !== m[1]) {
      ctx.issue(n, "FRR_MULTI_MATCH", "Multiple prefix matches in one route-map sequence require manual review.");
      return;
    }
    p.prefixList = m[1];
  } else if (m = /^set local-preference (\d+)$/.exec(s)) p.localPref = Number(m[1]);
  else if (m = /^set metric (\d+)$/.exec(s)) p.metric = Number(m[1]);
  else return;
  p.lines.push(n);
  ctx.mark(n, p.name);
}
function staticRoute3(ctx, n, s, indent, links, inherited) {
  const m = /^(ip|ipv6) route ([\da-fA-F:.]+\/\d+|[\d.]+ [\d.]+) ([\da-fA-F:.]+|Null0|blackhole)(?: (.+))?$/.exec(s);
  if (!m) return false;
  const [, family, destination2, hop, tail] = m;
  const discard = hop === "Null0" || hop === "blackhole";
  const nextHop = discard ? "" : hop;
  const extra = tail ? tail.split(" ") : [];
  let egress = discard ? "Null0" : void 0, explicitVrf, tag, distance;
  if (!discard && extra.length && /^[A-Za-z_][\w.-]{0,14}$/.test(extra[0]) && !/^(?:tag|vrf|nexthop-vrf|label|table|onlink|bfd|color|segments|Null0|blackhole|reject)$/.test(extra[0])) {
    if (!links.has(extra[0])) {
      ctx.issue(n, "FRR_ROUTE_EGRESS", "The static route specifies an unknown link or unsupported attribute. Check its egress and route options.");
      return true;
    }
    egress = extra.shift();
  }
  for (let i = 0; i < extra.length; i++) {
    const item = extra[i];
    if (/^\d+$/.test(item)) {
      if (distance !== void 0) {
        ctx.issue(n, "FRR_ROUTE_DISTANCE", "Use one administrative distance per static next hop.");
        return true;
      }
      distance = Number(item);
    } else if (item === "vrf" && !explicitVrf && /^[\w.-]+$/.test(extra[i + 1] ?? "")) {
      explicitVrf = extra[++i];
    } else if (item === "tag" && tag === void 0 && /^\d+$/.test(extra[i + 1] ?? "")) {
      tag = Number(extra[++i]);
      if (tag < 1 || tag > 4294967295) {
        ctx.issue(n, "FRR_ROUTE_TAG", "A static route tag must be in the range 1 through 4294967295.");
        return true;
      }
    } else return false;
  }
  const [address3, mask] = destination2.split(" ");
  const length = mask ? maskToLength(mask) : void 0;
  if (length === -1) {
    ctx.issue(n, "FRR_ROUTE_MASK", "The static route needs a contiguous IPv4 mask. Check the original prefix.");
  } else if (family === "ipv6" !== address3.includes(":") || !discard && address3.includes(":") !== nextHop.includes(":")) {
    ctx.issue(n, "FRR_ROUTE_FAMILY", "Static route and next hop must use the declared IP family.");
  } else if (inherited && (explicitVrf || !indent)) {
    ctx.issue(n, "FRR_ROUTE_SCOPE", "Close the preceding VRF or express its static routes as an indented VRF block.");
  } else {
    const prefix3 = mask ? address3 + "/" + length : address3;
    ctx.model.routes.push({ prefix: prefix3, nextHop, vrf: explicitVrf ?? inherited, distance, egress, tag, lines: [n] });
    ctx.mark(n, prefix3, discard ? "Retain the explicit silent discard action." : "Preserve the prefix, next hop, distance and routing table.");
  }
  return true;
}
function parse5(ctx) {
  const model = ctx.model;
  let scope;
  const bgp = new BgpReader();
  const sequences = /* @__PURE__ */ new Map();
  const passive = /* @__PURE__ */ new Map();
  const links = /* @__PURE__ */ new Set();
  for (const line of ctx.lines) {
    const match = !line.skip && /^(?:interface|int)\s+([\w.-]+)(?:\s+vrf\s+[\w.-]+)?$/.exec(line.text);
    if (match) links.add(match[1]);
  }
  const first = ctx.lines.find((l) => !l.skip);
  if (first) ctx.issue(first.n, "FRR_HOST_STATE", hostChecks, "info");
  for (const { n, text, indent, skip } of ctx.lines) {
    if (skip) continue;
    const s = text.startsWith("description ") ? text : text.replace(/\s+/g, " ");
    let m;
    if (s === "exit" || s === "exit-vrf" || s === "end") {
      ctx.omit(n, "End of configuration scope.");
      scope = void 0;
      continue;
    }
    if (m = /^frr version (\d+)(?:\.\d+)*(?:[-+~_][\w.~+-]+)?$/.exec(s)) {
      if (+m[1] < 8 || +m[1] > 10) ctx.issue(n, "FRR_VERSION", "This FRR version is outside the 8.x–10.x profiles. Verify defaults and syntax before translation.");
      else ctx.omit(n, "FRR version header. Profile syntax and original release are recorded separately.");
      continue;
    }
    if (m = /^frr defaults (traditional|datacenter)$/.exec(s)) {
      if (model.bgp) ctx.issue(n, "FRR_DEFAULT_ORDER", "The FRR default profile must precede BGP initialization.");
      else {
        bgp.requirePolicy = m[1] === "traditional";
        ctx.mark(n, "FRR profile", "Resolve the eBGP policy requirement using the FRR defaults profile.");
        if (m[1] === "datacenter") ctx.issue(n, "FRR_TIMERS", "The datacenter profile changes protocol timers. Compare convergence timers on the target.", "info");
      }
      continue;
    }
    if (/^(?:service integrated-vtysh-config|service password-encryption|line vty|log (?:syslog|stdout)(?: [a-z]+)?)$/.test(s)) {
      ctx.omit(n, "Local FRR service setting omitted. Review persistence, terminal and logging preferences on the target.", "setting");
      continue;
    }
    if (m = /^hostname ([\w.-]+)$/.exec(s)) {
      model.hostname = m[1];
      model.hostnameLines.push(n);
      ctx.mark(n, "Hostname");
      scope = void 0;
      continue;
    }
    if (m = /^(no )?(ip|ipv6) forwarding$/.exec(s)) {
      if (m[2] === "ip") model.ipRouting = !m[1];
      else model.ipv6Routing = !m[1];
      if (m[1]) ctx.issue(n, "FRR_FORWARDING_OFF", "Kernel forwarding is explicitly disabled. Verify the intended host role before enabling routing on a switch.");
      else ctx.mark(n, "Kernel forwarding");
      scope = void 0;
      continue;
    }
    if (m = /^vrf ([\w.-]+)$/.exec(s)) {
      const name = m[1];
      const vrf = model.vrfs.find((v) => v.name === name);
      if (vrf) vrf.lines.push(n);
      else model.vrfs.push({ name, lines: [n] });
      scope = { vrf: name };
      ctx.mark(n, name, "Map the Linux routing table to a dedicated VRF.");
      continue;
    }
    if (m = /^(?:interface|int) ([\w.-]+)(?: vrf ([\w.-]+))?$/.exec(s)) {
      const port = getPort(model, m[1], n);
      if (port.lines.length > 1 && port.vrf !== m[2]) ctx.issue(n, "FRR_LINK_VRF", "This Linux link appears in conflicting routing contexts.");
      port.mode = "routed";
      if (m[2]) {
        port.vrf = m[2];
        if (!model.vrfs.some((v) => v.name === port.vrf)) model.vrfs.push({ name: port.vrf, lines: [n] });
      }
      scope = { port };
      ctx.mark(n, port.name, "Map a Linux link or loopback to the selected interface.");
      continue;
    }
    if (/^(?:ip|ipv6) route /.test(s)) {
      const inherited = scope && typeof scope === "object" && "vrf" in scope ? scope.vrf : void 0;
      if (!staticRoute3(ctx, n, s, indent, links, inherited) && / (?:nexthop-vrf|onlink|blackhole|reject|Null0|table|from|bfd)(?: |$)/.test(s)) {
        ctx.issue(n, "FRR_ROUTE_ATTRIBUTES", "Review the original route action, table, next-hop scope or tracking. A bare IP next hop cannot preserve these settings.");
      }
      if (!inherited) scope = void 0;
      continue;
    }
    if (m = /^(ip|ipv6) prefix-list ([\w.-]+)(?: seq (\d+))? (permit|deny) ([\da-fA-F:.]+\/\d+|any)(?: ge (\d+))?(?: le (\d+)(?: ge (\d+))?)?$/.exec(s)) {
      const [, family, name, seqText, action, prefix3, firstGe, le, lastGe] = m;
      const ipv6 = family === "ipv6", ge = firstGe ?? lastGe;
      if (firstGe && lastGe) {
        ctx.issue(n, "FRR_PREFIX_RANGE", "Remove duplicate lower bounds on this prefix-list entry.");
        continue;
      }
      if (prefix3 !== "any" && ipv6 !== prefix3.includes(":")) {
        ctx.issue(n, "FRR_PREFIX_FAMILY", "The prefix must match its configured address family.");
        continue;
      }
      const key2 = family + " " + name;
      const max = sequences.get(key2) ?? 0;
      const seq = seqText ? Number(seqText) : (Math.floor(max / 5) + 1) * 5;
      sequences.set(key2, Math.max(max, seq));
      if (prefix3 === "any" && (ge || le)) {
        ctx.issue(n, "FRR_PREFIX_ANY", "Prefix length bounds are invalid on an any entry.");
        continue;
      }
      const rule = { name, seq, action, prefix: prefix3 === "any" ? ipv6 ? "::/0" : "0.0.0.0/0" : prefix3, lines: [n] };
      if (ge) rule.ge = Number(ge);
      if (le || prefix3 === "any") rule.le = Number(le ?? (ipv6 ? 128 : 32));
      model.prefixes.push(rule);
      ctx.mark(n, name, "Preserve ordered prefix-list matching.");
      scope = void 0;
      continue;
    }
    if (/^(?:ip|ipv6) prefix-list [\w.-]+ description .+/.test(s)) {
      ctx.omit(n, "Prefix list annotation omitted. Restore the description separately.", "setting");
      scope = void 0;
      continue;
    }
    if (m = /^route-map ([\w.-]+) (permit|deny) (\d+)$/.exec(s)) {
      const policy = { name: m[1], action: m[2], seq: Number(m[3]), lines: [n] };
      model.policies.push(policy);
      scope = { policy };
      ctx.mark(n, policy.name, "Preserve route-map sequence and verdict.");
      continue;
    }
    if (m = /^router bgp (\d+)$/.exec(s)) {
      if (model.bgp && model.bgp.asn !== m[1]) ctx.issue(n, "FRR_MULTI_AS", "Multiple BGP instances require a separate routing context.");
      model.bgp ??= { asn: m[1], lines: [], peers: [], networks: [] };
      model.bgp.lines.push(n);
      scope = "bgp";
      ctx.mark(n, "BGP " + m[1]);
      continue;
    }
    if (s === "router ospf") {
      model.ospf ??= { process: "1", lines: [], networks: [] };
      model.ospf.lines.push(n);
      scope = "ospf";
      ctx.mark(n, "OSPF");
      continue;
    }
    if (scope === "bgp" && model.bgp) bgp.read(ctx, model.bgp, n, s);
    else if (scope === "ospf" && model.ospf) {
      if (m = /^ospf router-id ([\d.]+)$/.exec(s)) model.ospf.routerId = m[1];
      else if (m = /^network ([\d.]+\/\d+) area ([\d.]+)$/.exec(s)) model.ospf.networks.push({ prefix: m[1], area: m[2] });
      else if (m = /^(no )?passive-interface ([\w.-]+)$/.exec(s)) passive.set(m[2], { line: n, value: !m[1] });
      else if (s === "redistribute connected") model.ospf.redistributeConnected = true;
      else continue;
      model.ospf.lines.push(n);
      ctx.mark(n, "OSPF");
    } else if (scope && typeof scope === "object" && "port" in scope) interfaceLine(ctx, scope.port, n, s);
    else if (scope && typeof scope === "object" && "policy" in scope) policyLine(ctx, scope.policy, n, s);
  }
  if (model.bgp) bgp.finish(ctx, model.bgp);
  for (const port of model.ports) {
    const setting = passive.get(port.name) ?? (port.vrf ? void 0 : passive.get("default"));
    if (!setting) continue;
    if (passive.has(port.name) && (port.vrf || port.passive !== void 0 && setting.value !== port.passive)) {
      ctx.issue(setting.line, "FRR_OSPF_PASSIVE", "Resolve conflicting or VRF-scoped passive-interface settings.");
    } else if (port.passive === void 0) {
      port.passive = setting.value;
      port.lines.push(setting.line);
    }
  }
  for (const [name, setting] of passive) {
    if (name !== "default" && !model.ports.some((p) => p.name === name)) ctx.issue(setting.line, "FRR_OSPF_PASSIVE", "This passive-interface entry references a missing Linux link.");
  }
  if (model.ospf?.networks.length && model.ports.some((p) => p.ospfArea !== void 0)) {
    ctx.issue(model.ospf.lines[0], "FRR_OSPF_MIX", "Use either FRR network selectors or interface areas in a single OSPF process.");
  }
}
function render5(model, emit, options2, findings, input) {
  const error2 = (code, message, refs, field2) => {
    const matches = field2 && input ? refs.filter((n) => field2.test(input[n - 1]?.text ?? "")) : [];
    const lines = matches.length ? matches : refs;
    findings.push({ severity: "error", code, message, lines, primaryLine: lines.length === 1 ? lines[0] : void 0 });
  };
  const daemons = ["zebra", model.routes.length ? "staticd" : "", model.bgp ? "bgpd" : "", model.ospf ? "ospfd" : ""].filter(Boolean);
  findings.push({ severity: "info", code: "FRR_HOST_PREREQUISITES", message: hostChecks + " Confirm FRR " + (options2.targetVersion ?? "10.x") + " integrated configuration and daemons " + daemons.join(", ") + ".", lines: [] });
  const profile = model.os === "frr" ? input?.findLast((l) => !l.skip && /^frr\s+defaults\s+(?:traditional|datacenter)$/.test(l.text)) : void 0;
  emit("frr defaults " + (profile?.text.endsWith("datacenter") ? "datacenter" : "traditional"), profile ? [profile.n] : [], "Use an explicit FRR default profile.");
  if (model.hostname) emit("hostname " + model.hostname, model.hostnameLines);
  if (model.acls.length) error2("FRR_PACKET_FILTER", "FRR route filters do not enforce transit ACLs. Translate and validate the Linux firewall separately.", [...new Set(model.acls.flatMap((a) => a.lines))], /^ip\s+access-list\s/i);
  if (model.vlans.length) error2("FRR_VLANS", "Linux bridge and VLAN membership require an independent host configuration.", model.vlans.flatMap((v) => v.lines), /^vlan\s/i);
  for (const v of model.vrfs) {
    emit("vrf " + v.name, v.lines);
    emit("exit-vrf", v.lines);
  }
  for (const p of model.ports) {
    if (!/^[A-Za-z0-9_][\w.-]{0,14}$/.test(p.name)) error2("FRR_LINK_NAME", "Select a Linux link name of at most 15 ASCII characters.", p.lines, /^interface\s/i);
    if (p.aclIn || p.aclOut) error2("FRR_ACL_BINDING", "A Linux packet filter must replace this interface ACL before forwarding.", p.lines, /^ip\s+access-group\s/i);
    if (p.mtu || p.media || p.speed) error2("FRR_PHYSICAL", "Verify link speed, media and MTU independently on the Linux host.", p.lines, /^(?:mtu|media-type|media|speed)\s/i);
    if (!["physical", "loopback"].includes(p.kind) || p.services.length || p.mode === "trunk" || p.mode === "access" || p.bundle != null) {
      const mode2 = /^(?:switchport(?:\s|$)|channel-group\s|service\s+instance\s)/i;
      const explicit = p.lines.some((n) => mode2.test(input?.[n - 1]?.text ?? ""));
      error2("FRR_LINK_MODE", "Switch ports, services and bundles require independent Linux link configuration.", p.lines, explicit ? mode2 : /^interface\s/i);
      continue;
    }
    const out = (s) => emit(s, p.lines, "Routed Linux interface. Verify link creation on the host.");
    out("interface " + p.name + (p.vrf ? " vrf " + p.vrf : ""));
    if (p.description) out(" description " + p.description);
    for (const addr of p.addresses) out((addr.includes(":") ? " ipv6" : " ip") + " address " + addr);
    if (p.ospfArea !== void 0) {
      const refs = [...p.lines, ...model.ospf?.lines ?? []];
      emit(" ip ospf area " + p.ospfArea, refs, "Preserve effective OSPF membership using interface areas.");
    }
    if (p.passive) out(" ip ospf passive");
    out(p.shutdown ? " shutdown" : " no shutdown");
    out("exit");
  }
  for (const r of model.routes) {
    const family = r.prefix.includes(":") ? "ipv6" : "ip";
    const discard = r.egress === "Null0" && !r.nextHop;
    if (!discard && !/^[\da-fA-F:.]+$/.test(r.nextHop)) {
      error2("FRR_NEXT_HOP", "This FRR profile only supports static routes via explicit IP next hops.", r.lines);
      continue;
    }
    if (r.tag !== void 0 && (!Number.isInteger(r.tag) || r.tag < 1 || r.tag > 4294967295)) {
      error2("FRR_ROUTE_TAG", "FRR requires numeric static route tags in the range 1 through 4294967295.", r.lines);
      continue;
    }
    if (r.label !== void 0) {
      findings.push({
        severity: "warning",
        code: "ROUTE_LABEL_OMITTED",
        lines: r.lines,
        message: "FRR has no equivalent static route name. The descriptive name is omitted. Keep it in the migration record."
      });
    }
    const via = discard ? "Null0" : r.nextHop + (r.egress ? " " + r.egress : "");
    const suffix = (r.tag !== void 0 ? " tag " + r.tag : "") + (r.distance != null ? " " + r.distance : "") + (r.vrf ? " vrf " + r.vrf : "");
    emit(family + " route " + r.prefix + " " + via + suffix, r.lines);
  }
  for (const r of model.prefixes) {
    const family = r.prefix.includes(":") ? "ipv6" : "ip";
    emit(family + " prefix-list " + r.name + " seq " + r.seq + " " + r.action + " " + r.prefix + (r.ge != null ? " ge " + r.ge : "") + (r.le != null ? " le " + r.le : ""), r.lines);
  }
  for (const p of model.policies) {
    emit("route-map " + p.name + " " + p.action + " " + p.seq, p.lines);
    if (p.prefixList) emit(" match ip address prefix-list " + p.prefixList, p.lines);
    if (p.localPref != null) emit(" set local-preference " + p.localPref, p.lines);
    if (p.metric != null) emit(" set metric " + p.metric, p.lines);
    emit("exit", p.lines);
  }
  if (model.ospf) {
    const o = model.ospf;
    const add = (s) => emit(s, o.lines, "OSPFv2 default routing instance");
    add("router ospf");
    if (o.routerId) add(" ospf router-id " + o.routerId);
    if (o.redistributeConnected) add(" redistribute connected");
    if (o.networks.length && !model.ports.some((p) => p.ospfArea !== void 0)) {
      error2("FRR_OSPF_SCOPE", "Resolve OSPF selectors onto the target interface inventory before translation.", o.lines, /^network\s/i);
    }
    add("exit");
  }
  if (model.bgp) renderBgp2(model.bgp, emit, findings, model.os, input);
}

// src/engine.ts
var adapters = { ios: cisco_ios_exports, iosxe: cisco_ios_exports, eos: eos_exports, junos: junos_exports, nxos: nxos_exports, frr: frr_exports };
var version = "0.2.0";
var supported = (value) => typeof value === "string" && Object.hasOwn(adapters, value);
var error = (code, message, lines = []) => ({ code, message, severity: "error", lines });
function parse6(os, input, target) {
  const model = emptyModel(os), findings = [...input.findings];
  const statements2 = input.lines.map((l) => ({
    line: l.n,
    text: l.skip ? l.text : "[unrecognized statement hidden]",
    status: l.skip ? "intentionally omitted" : "unparsed",
    targets: [],
    reason: l.skip ? "Non-configuration line or protected text" : "No rule matched this statement."
  }));
  const ctx = {
    os,
    target,
    model,
    lines: input.lines,
    mark(n, object, reason) {
      const row = statements2[n - 1], l = input.lines[n - 1];
      if (!row || l.skip || row.status === "unsupported") return;
      row.status = "transformed";
      row.text = " ".repeat(l.indent) + l.text;
      row.object = object;
      row.reason = reason ?? "Translate the effective setting for " + object + ".";
    },
    omit(n, reason, kind2) {
      const row = statements2[n - 1];
      if (!row || input.lines[n - 1].skip || row.status === "unsupported") return;
      row.status = "intentionally omitted";
      row.reason = reason;
      row.text = "[omitted]";
      if (kind2 === "setting") findings.push({ code: "OMITTED_SETTING", severity: "warning", message: reason, lines: [n] });
    },
    issue(n, code, message, severity = "error") {
      findings.push({ code, message, severity, lines: n > 0 ? [n] : [] });
      const row = statements2[n - 1];
      if (row && severity === "error") {
        row.status = "unsupported";
        row.reason = message;
        row.text = "[unsupported statement hidden]";
        delete row.object;
      }
    }
  };
  try {
    adapters[os].parse(ctx);
  } catch {
    findings.push(error("SOURCE_PARSE", "This input could not be parsed safely. Check the dialect, hierarchy and numeric values."));
  }
  const unknown = statements2.filter((s) => s.status === "unparsed").map((s) => s.line);
  if (unknown.length) findings.push(error("UNPARSED", "No translation rule matched. Check the selected source OS and inspect the original command. Unrecognized text is hidden for privacy.", unknown));
  for (const f of input.findings) if (f.severity === "error") for (const n of f.lines) {
    const row = statements2[n - 1];
    if (row) {
      row.status = "needs input";
      row.reason = f.message;
    }
  }
  return { model, findings, statements: statements2 };
}
function compareInterfaces(a, b, findings) {
  if (a.hostname !== b.hostname) findings.push(error("HOSTNAME_CHANGED", "The target hostname differs from the source.", a.hostnameLines));
  const byName = new Map(b.ports.map((p) => [p.name, p]));
  const keys = (list) => list.map(prefixKey).sort().join(",");
  for (const p of a.ports) {
    const q = byName.get(p.name);
    if (!q) {
      findings.push(error("PORT_LOSS", "Target interface " + p.name + " is missing.", p.lines));
      continue;
    }
    byName.delete(p.name);
    const differences = [];
    if (p.kind !== q.kind) differences.push("type");
    if (p.shutdown !== q.shutdown) differences.push("administrative state");
    if (keys(p.addresses) !== keys(q.addresses)) differences.push("addresses");
    if ((p.vrf ?? "default") !== (q.vrf ?? "default")) differences.push("VRF");
    if (p.description !== q.description) differences.push("description");
    if (p.mtu !== q.mtu) differences.push("MTU");
    if (differences.length) findings.push(error("PORT_DRIFT", "Re-reading " + p.name + " changed " + differences.join(", ") + ".", p.lines));
  }
  if (byName.size || b.ports.length !== a.ports.length) findings.push(error("PORT_SET", "Target interface count or identity changed. Review the port map.", a.ports.map((p) => p.lines[0])));
  const hasFamily = (os, v62) => a.routes.some((r) => (os !== "eos" || !r.vrf) && r.prefix.includes(":") === v62) || a.ports.some((p) => (os !== "eos" || !p.vrf) && p.addresses.some((ip) => ip.includes(":") === v62));
  const v6 = hasFamily(b.os, true), v43 = hasFamily(b.os, false);
  const refs = (ipv6) => [
    ...a.routes.filter((r) => r.prefix.includes(":") === ipv6).flatMap((r) => r.lines),
    ...a.ports.filter((p) => p.addresses.some((ip) => ip.includes(":") === ipv6)).flatMap((p) => p.lines),
    ...!ipv6 ? [...a.bgp?.lines ?? [], ...a.ospf?.lines ?? []] : []
  ];
  if (b.os === "eos" && (v43 || a.bgp || a.ospf) && b.ipRouting !== true) findings.push(error("FORWARDING_V4", "EOS IPv4 routing has not been enabled.", refs(false)));
  if ((b.os === "iosxe" || b.os === "ios") && b.ipRouting === false && (a.routes.some((r) => !r.prefix.includes(":")) || a.bgp || a.ospf || a.ports.some((p) => !p.shutdown && p.kind !== "loopback" && p.addresses.some((ip) => !ip.includes(":")))))
    findings.push(error("FORWARDING_V4", "Cisco IPv4 forwarding is disabled for a routed service.", refs(false)));
  if ((b.os === "eos" || b.os === "iosxe" || b.os === "ios") && v6 && b.ipv6Routing !== true) findings.push(error("FORWARDING_V6", "IPv6 routing has not been enabled.", refs(true)));
  if (a.ipRouting === false && b.ipRouting !== false && hasFamily(a.os, false)) findings.push(error("FORWARDING_CHANGED", "Source IPv4 routing was disabled.", refs(false)));
  if (a.ipv6Routing === false && b.ipv6Routing !== false && hasFamily(a.os, true)) findings.push(error("FORWARDING_CHANGED", "Source IPv6 routing was disabled.", refs(true)));
}
function resolveOptions(opt, detection, problems) {
  let source = opt.source === "auto" ? detection.os : opt.source;
  let target = opt.target;
  if (!supported(source)) {
    problems.push(error("DIALECT", "Choose a source OS. The input does not identify one unambiguously."));
    source = "iosxe";
  }
  if (!supported(target)) {
    problems.push(error("BAD_TARGET", "Choose a supported target OS."));
    target = "eos";
  }
  if (!directions[source].includes(target)) problems.push(error("DIRECTION", "This conversion direction is unavailable. Choose another target."));
  const result = { source, target, fragment: opt.fragment === true, confirmed: opt.confirmed === true };
  for (const side of ["source", "target"]) {
    const profile = profiles[side === "source" ? source : target];
    const detected = side === "source" && detection.os === source ? detection : void 0;
    const model = opt[`${side}Model`] || detected?.model || profile.models[0];
    const release = opt[`${side}Version`] || detected?.version || profile.versions[0];
    if (!profile.models.includes(model) || !profile.versions.includes(release)) {
      problems.push(error("UNSUPPORTED_PROFILE", "Select a supported " + side + " model and release template."));
    } else {
      result[`${side}Model`] = model;
      result[`${side}Version`] = release;
    }
  }
  const port = (s) => typeof s === "string" && /^[A-Za-z][\w./-]{0,63}$/.test(s);
  if (opt.mapping !== void 0) {
    if (!opt.mapping || typeof opt.mapping !== "object" || Array.isArray(opt.mapping) || Object.entries(opt.mapping).some(([k, v]) => !port(k) || !port(v) && v !== "")) {
      problems.push(error("BAD_MAP", "Use a map of valid source and target interface names."));
    } else result.mapping = { ...opt.mapping };
  }
  if (opt.inventory !== void 0) {
    const field2 = (v) => v === void 0 || typeof v === "string" && /^[\w ,.+/-]{0,40}$/.test(v);
    if (!Array.isArray(opt.inventory) || opt.inventory.length > 4096 || opt.inventory.some((i) => !i || !port(i.name) || !field2(i.speed) || !field2(i.media))) {
      problems.push(error("BAD_INVENTORY", "Review the target inventory names, media and speeds."));
    } else result.inventory = opt.inventory.map(({ name, speed, media, reserved, breakout, management: management2 }) => ({ name, speed, media, reserved: !!reserved, breakout: !!breakout, management: !!management2 }));
  }
  return result;
}
function convert(raw, opt) {
  const input = prepare(raw), detection = input.detection;
  const problems = [];
  const options2 = resolveOptions(opt, detection, problems);
  const { source, target } = options2;
  const { model: before, findings, statements: statements2 } = parse6(source, input, target);
  if (!input.lines.length) {
    return { version, status: "blocked", options: options2, detection, before, after: emptyModel(target), mappings: [], statements: statements2, output: [], findings, candidate: null };
  }
  findings.unshift(...problems);
  let mappings = [], after = emptyModel(target);
  const output = [];
  const failed = () => findings.some((f) => f.severity === "error");
  try {
    if (!before.ports.length && !before.routes.length && !before.bgp && !before.ospf && !before.vlans.length) {
      findings.push(error("NO_NETWORK", "No usable network objects were found. Check the file and source OS."));
    }
    validateRouting(before, options2, findings, input.lines);
    const mapped = structuredClone(before);
    mappings = mapPorts(mapped, options2, findings, input.lines);
    if (!options2.confirmed) findings.push({ severity: "warning", code: "UNCONFIRMED", message: "Review and confirm the port assignments and lab inventory before export.", lines: [] });
    if (options2.fragment) findings.push({ severity: "warning", code: "FRAGMENT", message: "A partial input can hide required policies and defaults. Use a complete configuration to export.", lines: [] });
    if (!problems.length && !findings.some((f) => f.code === "SOURCE_PARSE")) {
      let linkCount = 0;
      const globalRefs = /* @__PURE__ */ new Map();
      for (const s of statements2) {
        const normalized = s.text.trim().toLowerCase();
        if (/^(no )?(ip routing|ipv6 unicast-routing)$/.test(normalized)) globalRefs.set(normalized, [s.line]);
      }
      adapters[target].render(mapped, (text, lines, reason) => {
        if (!lines.length) lines = globalRefs.get(text.trim().toLowerCase()) ?? [];
        linkCount += lines.length;
        if (linkCount > 75e4 || /[\r\n\0]/.test(text) || output.length >= 3e4) {
          findings.push(error("OUTPUT_LIMIT", "The generated configuration exceeds the safe output limits. Review the size and structure of the affected scope.", lines));
          throw new RangeError("Output outside supported bounds");
        }
        output.push({ text, lines: [...new Set(lines.filter((n) => n > 0 && n <= statements2.length))], reason: reason ?? (lines.length ? "Native " + profiles[target].label + " syntax" : "Generated target prerequisite") });
      }, options2, findings, input.lines);
    }
    if (!failed()) {
      indexTrace(statements2, output, mappings);
      const native2 = output.map((o) => o.text).join("\n") + "\n";
      const check = parse6(target, prepare(native2), target);
      after = check.model;
      for (const f of check.findings.filter((f2) => f2.severity === "error")) {
        const lines = [...new Set(f.lines.flatMap((n) => output[n - 1]?.lines ?? []))];
        findings.push({ ...error("TARGET_" + f.code, "Generated configuration check failed. " + f.message, lines), targetLines: f.lines });
      }
      compareInterfaces(mapped, after, findings);
      compareServices(mapped, after, findings, input.lines);
      compareRouting(mapped, after, findings, output, statements2);
    }
  } catch {
    if (findings.at(-1)?.code !== "OUTPUT_LIMIT")
      findings.push(error("TRANSLATION_STOPPED", "A conversion rule stopped without identifying a single source command. Review the source profile, values and mapping."));
  }
  const flagged = /* @__PURE__ */ new Set();
  const continuations = /* @__PURE__ */ new Map();
  let start = 0;
  for (const s of statements2) {
    if (s.text !== "[continued]") {
      start = s.line;
      continue;
    }
    if (!continuations.has(start)) continuations.set(start, []);
    continuations.get(start).push(s.line);
  }
  for (const f of findings) {
    if (continuations.size) {
      const extra = f.lines.flatMap((n) => continuations.get(n) ?? []);
      if (extra.length) {
        if (f.lines.length === 1) f.primaryLine ??= f.lines[0];
        f.lines.push(...extra);
      }
    }
    f.lines = [...new Set(f.lines.filter((n) => Number.isSafeInteger(n) && n > 0 && n <= statements2.length))].sort((a, b) => a - b);
    if (f.primaryLine && !f.lines.includes(f.primaryLine)) delete f.primaryLine;
    if (f.severity !== "info") for (const n of f.lines) flagged.add(n);
    if (f.severity === "warning" && ["OMITTED_SETTING", "EOS_MEDIA", "EOS_SPEED"].includes(f.code)) {
      for (const n of f.lines) {
        const s = statements2[n - 1];
        if (!s.targets.length && s.status === "transformed" && (f.code === "OMITTED_SETTING" || /^(media-type|speed)\s/i.test(s.text.trim()))) {
          s.status = "intentionally omitted";
          s.reason = f.message;
        }
      }
    }
  }
  if (failed()) {
    for (const f of findings) if (f.severity === "error") for (const n of f.lines) {
      const row = statements2[n - 1];
      if (f.primaryLine && n !== f.primaryLine) continue;
      if (row?.status === "transformed" || row?.status === "preserved") {
        row.status = "needs input";
        row.reason = f.message;
      }
    }
    for (const s of statements2) {
      if (s.status === "transformed" || s.status === "preserved") {
        s.status = "withheld";
        s.reason = "Recognized. Another issue prevented export of the configuration.";
      }
      s.targets = [];
    }
    output.length = 0;
    after = emptyModel(target);
  } else {
    const implicit = statements2.filter((s) => s.status === "transformed" && !s.targets.length && !flagged.has(s.line)).map((s) => s.line);
    if (implicit.length) findings.push({
      code: "NO_DIRECT_OUTPUT",
      severity: "info",
      lines: implicit,
      message: "No separate target command was generated. Check the effective setting and platform default."
    });
  }
  const status = failed() ? "blocked" : !options2.confirmed || options2.fragment ? "needs review" : "candidate ready for lab";
  const candidate = status === "candidate ready for lab" ? output.map((o) => o.text).join("\n") + "\n" : null;
  return { version, status, options: options2, detection, before, after, mappings, statements: statements2, output, findings, candidate };
}

// src/reports/locations.ts
function lineRanges(lines, limit = Infinity) {
  const ordered2 = [...new Set(lines.filter((n) => Number.isSafeInteger(n) && n > 0))].sort((a, b) => a - b);
  const ranges = [];
  for (let i = 0; i < ordered2.length; i++) {
    if (ranges.length === limit) {
      ranges.push("+" + (ordered2.length - i) + " more");
      break;
    }
    const first = ordered2[i];
    while (ordered2[i + 1] === ordered2[i] + 1) i++;
    ranges.push(first === ordered2[i] ? String(first) : first + "-" + ordered2[i]);
  }
  return ranges.join(", ");
}
function locations(finding, limit = Infinity) {
  const primary = finding.primaryLine;
  const main2 = primary && Number.isSafeInteger(primary) && primary > 0 ? primary : void 0;
  const source = lineRanges(main2 ? [main2, ...finding.lines] : finding.lines, limit);
  const target = lineRanges(finding.targetLines ?? [], limit);
  return {
    source: source || (target ? "Generated output" : "File or settings"),
    main: main2 && source !== String(main2) ? main2 : void 0,
    target
  };
}

// src/reports/index.ts
var serialize = (data) => JSON.stringify(data, null, 2) + "\n";
function metadata({ source, target, sourceModel, targetModel, sourceVersion, targetVersion, confirmed, fragment }) {
  return { source, target, sourceModel, targetModel, sourceVersion, targetVersion, confirmed: !!confirmed, fragment: !!fragment };
}
function canExport(result) {
  return result.status === "candidate ready for lab" && !!result.candidate?.trim() && !result.findings.some((f) => f.severity === "error");
}
var portToken = (s) => /^[a-zA-Z][a-zA-Z0-9_./-]{0,63}$/.test(s) && !["constructor", "prototype", "__proto__"].includes(s);
function mapping(result) {
  const selectable = new Set(result.before.ports.filter((p) => p.kind === "physical").map((p) => p.name));
  return serialize(Object.fromEntries(result.mappings.filter((m) => selectable.has(m.source) && portToken(m.source) && portToken(m.target)).map((m) => [m.source, m.target])));
}
function inventory(model) {
  return {
    interfaces: model.ports.length,
    addressed: model.ports.filter((p) => p.addresses.length).length,
    vlans: model.vlans.length,
    services: model.ports.reduce((n, p) => n + p.services.length, 0),
    vrfs: model.vrfs.length,
    staticRoutes: model.routes.length,
    bgpPeers: model.bgp?.peers.length ?? 0,
    ospfProcesses: model.ospf ? 1 : 0,
    prefixRules: model.prefixes.length,
    policyTerms: model.policies.length,
    aclRules: model.acls.length
  };
}
function counts(result) {
  const severity = { error: 0, warning: 0, info: 0 };
  const disposition = { "preserved": 0, "transformed": 0, "needs input": 0, "unsupported": 0, "intentionally omitted": 0, "unparsed": 0, "withheld": 0 };
  for (const f of result.findings) severity[f.severity]++;
  for (const s of result.statements) disposition[s.status]++;
  return { severity, disposition };
}
function audit(result) {
  const { version: version2, status, options: options2, detection, before, after, mappings, findings, output, statements: statements2 } = result;
  return serialize({
    schemaVersion: 1,
    version: version2,
    status,
    candidateAvailable: canExport(result),
    options: metadata(options2),
    detection,
    counts: counts(result),
    inventory: { before: inventory(before), after: inventory(after) },
    mappings,
    findings,
    statements: statements2.map(({ line, status: status2, reason, object, targets }) => ({ line, status: status2, reason, object, targets })),
    output: output.map(({ lines, reason }, i) => ({ line: i + 1, lines, reason })),
    evidence: { source: "offline translation", nativeSyntax: "unverified", forwarding: "unverified", virtualLab: "unrun", physicalDevice: "unrun" }
  });
}
function md(s) {
  return String(s ?? "—").replace(/[\r\n\t]+/g, " ").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replace(/[\\`*_[\]{}|!]/g, "\\$&");
}
function table(title, rows) {
  const row = (values) => "| " + values.map(md).join(" | ") + " |";
  return [row(title), row(title.map(() => "---")), ...rows.map(row)].join("\n");
}
function reviewRows(findings) {
  const rows = [];
  const seen = /* @__PURE__ */ new Map();
  for (const f of findings) {
    if (f.lines.length !== 1 || f.targetLines?.length || f.primaryLine && f.primaryLine !== f.lines[0]) {
      rows.push(f);
      continue;
    }
    const key2 = JSON.stringify([f.severity, f.code, f.object, f.message]);
    let item = seen.get(key2);
    if (!item) {
      item = { ...f, lines: [], primaryLine: void 0 };
      seen.set(key2, item);
      rows.push(item);
    }
    item.lines.push(f.lines[0]);
  }
  return rows.map((f) => {
    const { source, main: main2, target } = locations(f);
    return [f.severity, f.code, source, main2, target || void 0, f.object, f.message];
  });
}
function preflight(result) {
  const m = result.before;
  const checklist = [
    "## Before testing",
    "1. Isolate the lab. Record the source configuration, startup state, peer routes, filter counters and a rollback snapshot.",
    "2. Verify the exact target image, licenses, defaults, port speeds, optics and cabling. Start with a clean target. Merging a fragment with an existing configuration can change the outcome.",
    "3. Resolve all errors, confirm mappings and provision credentials separately. Keep authentication material out of reports.",
    "4. Test only a new candidate from a successful conversion. Save native validation diagnostics before enabling any lab link.",
    "",
    "## Expected lab observations",
    "- Match interface addresses, shutdown state and routing tables to the source. Check return paths as well as forward paths. A disabled spare must carry no traffic."
  ];
  if (m.vrfs.length) checklist.push("- Compare routes in each VRF. Shared address ranges must remain isolated during normal operation and link failures.");
  if (m.routes.length) {
    checklist.push(
      "- Verify each static prefix and next hop in the expected routing table. With the next hop withdrawn, check that fallback behavior matches the baseline.",
      "",
      table(["VRF", "Prefix", "Next hop", "Distance"], m.routes.map((r) => [r.vrf ?? "default", r.prefix, r.nextHop, r.distance ?? "profile default"])),
      ""
    );
  }
  if (m.bgp) {
    checklist.push(
      "- For local AS " + md(m.bgp.asn) + ", check remote AS, session state, prefixes accepted and rejected, communities and withdrawals against the same peers. Confirm the expected advertisements at each peer.",
      "",
      table(["Peer", "AS", "Import", "Export", "Admin"], m.bgp.peers.map((p) => [p.ip, p.remoteAs, p.in, p.out, p.shutdown ? "down" : "enabled"])),
      ""
    );
  }
  if (m.ospf) checklist.push("- Confirm OSPF neighbors in the expected areas. Passive LANs should advertise without forming an adjacency.");
  if (m.acls.length) checklist.push("- Exercise a permitted and a denied flow on each ACL binding. Check ingress or egress counters, filter order and the implicit action.");
  if (m.vlans.length || m.ports.some((p) => p.services.length || p.bundle || p.mode === "trunk"))
    checklist.push("- Compare VLAN membership, wire tags and gateway reachability in both directions. Verify disallowed and untagged traffic. Test bundle members individually and together.");
  if (m.os === "frr" || result.options.target === "frr") checklist.push("- Compare Linux addresses, link state, VRF assignments and IPv4 and IPv6 forwarding with the routing daemon. Validate host prerequisites separately.");
  checklist.push("- If any route, permission, tag or adjacency differs unexpectedly, stop the test. Restore the baseline and retain a sanitized reproducer.");
  return checklist;
}
function report(result) {
  const { status, options: o, before, after, mappings, findings, statements: statements2 } = result;
  const a = inventory(before), b = inventory(after);
  const display = (os, model, version2) => [os === "auto" ? "Auto detect" : profiles[os]?.label, model, version2].filter(Boolean).join(" · ");
  const summary = [
    "# RouteShift migration review",
    "",
    "**" + md(status) + "**",
    "",
    canExport(result) ? "An editable candidate is available for isolated lab testing." : "Configuration export withheld. Correct the issues below and run the conversion again.",
    "",
    table(["Role", "Operating system · hardware · release"], [
      ["Source", display(o.source === "auto" ? result.detection.os === "unknown" ? "auto" : result.detection.os : o.source, o.sourceModel, o.sourceVersion)],
      ["Target", display(o.target, o.targetModel, o.targetVersion)]
    ]),
    "",
    "The inventory reflects offline analysis only. Native syntax, forwarding, virtual devices and physical hardware remain unverified. Keep this detailed report private.",
    "",
    "## Findings",
    "",
    ...findings.length ? [
      "Source lines count from 1 in the original file, including comments and blanks. For a group of related commands, start at the main line. Repeated identical notices share a row.",
      "",
      ...findings.some((f) => f.targetLines?.length) ? [
        "Output lines refer to attempted target syntax. A blocked conversion withholds that configuration.",
        ""
      ] : [],
      table(["Severity", "Code", "Source lines", "Main line", "Output lines", "Object", "Review or remedy"], reviewRows(findings))
    ] : ["No diagnostics were raised."],
    "",
    "## Port assignments",
    "",
    o.confirmed ? "Assignments confirmed for the lab." : "Review assignments before confirming.",
    "",
    mappings.length ? table(["Source", "Target", "Reason"], mappings.map((m) => [m.source, m.target || "Unassigned", m.reason])) : "No assignments available.",
    "",
    "## Inventory",
    "",
    table(["Metric", "Source", "Target preview"], Object.keys(a).map((k) => [k.replace(/([A-Z])/g, " $1").toLowerCase(), a[k], b[k]])),
    "",
    "## Source coverage",
    "",
    table(["Disposition", "Lines"], Object.entries(counts(result).disposition)),
    "",
    ...counts(result).disposition.withheld ? [
      "Withheld lines were recognized, but another issue blocked export. Start with unsupported settings, unparsed commands and lines that need input.",
      ""
    ] : [],
    "The JSON audit records source and target line links. A missing target line can indicate an omission, a blocker or a setting expressed by the target default.",
    ""
  ];
  const services2 = before.ports.flatMap((p) => p.services.map((s) => [p.name, s.id, [s.outer, s.inner].filter((n) => n !== void 0).join("/"), s.pop, s.symmetric ? "yes" : "unconfirmed", s.bridge]));
  if (services2.length) summary.push(
    "## Source service dependencies",
    "",
    table(["Port", "Service", "Wire tags", "Pop count", "Symmetric", "Bridge domain"], services2),
    ""
  );
  if (statements2.length === 0) summary.push("No source lines were available for review. Check the import diagnostics.", "");
  return [...summary, ...preflight(result), ""].join("\n");
}
function share(result) {
  const { severity, disposition } = counts(result);
  return [
    "# RouteShift review summary",
    "",
    "**" + result.status + "**",
    "",
    table(["Severity", "Count"], Object.entries(severity)),
    "",
    table(["Disposition", "Count"], Object.entries(disposition)),
    "",
    "Offline analysis only. No target device or forwarding test has been verified by this report.",
    "Review the detailed findings privately before planning a lab exercise.",
    ""
  ].join("\n");
}

// src/cli/io.ts
import {
  closeSync,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  statSync,
  unlinkSync,
  writeFileSync,
  renameSync,
  readSync,
  fstatSync
} from "node:fs";
import { join, resolve } from "node:path";
import { createHash, randomUUID } from "node:crypto";
var UsageError = class extends Error {
};
function readBounded(file, limit) {
  if (!statSync(file).isFile()) throw new UsageError("Choose a regular, local file.");
  const fd = openSync(file, "r");
  try {
    const info = fstatSync(fd);
    if (!info.isFile()) throw new UsageError("Choose a regular, local file.");
    if (info.size > limit) return null;
    const bytes = Buffer.alloc(info.size + 1);
    let read = 0;
    while (read < bytes.length) {
      const n = readSync(fd, bytes, read, bytes.length - read, null);
      if (!n) break;
      read += n;
    }
    if (read !== info.size) throw new UsageError("An input changed while reading it. Retry with a stable copy.");
    return bytes.subarray(0, read);
  } finally {
    closeSync(fd);
  }
}
function readSource(file) {
  const input = readBounded(file, MAX_BYTES);
  if (!input) return " ".repeat(MAX_BYTES + 1);
  return new TextDecoder("utf8", { ignoreBOM: true }).decode(input);
}
function readJSON(file) {
  const bytes = readBounded(file, 1024 * 1024);
  if (!bytes) throw new UsageError("Options and port maps must each fit in 1 MiB.");
  try {
    return JSON.parse(new TextDecoder("utf8", { fatal: true }).decode(bytes));
  } catch {
    throw new UsageError("Use valid UTF-8 JSON for options and port maps.");
  }
}
var manifest = ".routeshift.json";
var outputs = ["candidate.cfg", "mapping.json", "report.md", "share.md", "audit.json"];
var digest = (data) => createHash("sha256").update(data).digest("hex");
var clash = "Output contains edited or unrelated files with matching names. Choose a new output folder. No existing candidate belongs to this run.";
function publish(dir, name, contents) {
  const temporary = join(dir, ".routeshift-" + randomUUID() + ".tmp");
  try {
    writeFileSync(temporary, contents, { flag: "wx", mode: 384 });
    renameSync(temporary, join(dir, name));
  } finally {
    if (existsSync(temporary)) unlinkSync(temporary);
  }
}
function validateDestination(dir, inputs) {
  const marker = join(dir, manifest);
  const canonical = (s) => process.platform === "win32" ? s.toLowerCase() : s;
  const paths = inputs.filter(existsSync).map((p) => canonical(realpathSync(p)));
  const previous = [];
  let hashes = {};
  if (existsSync(marker)) {
    if (!lstatSync(marker).isFile() || paths.includes(canonical(realpathSync(marker)))) throw new UsageError(clash);
    const saved = readJSON(marker);
    if (saved?.generator !== "RouteShift" || !saved.hashes) throw new UsageError(clash);
    hashes = saved.hashes;
  }
  for (const name of outputs) {
    const file = join(dir, name);
    const stats = lstatSync(file, { throwIfNoEntry: false });
    if (!stats) continue;
    if (!stats.isFile() || stats.nlink > 1 || paths.includes(canonical(realpathSync(file))) || !hashes[name] || stats.size > 128 * 1024 * 1024 || hashes[name] !== digest(readFileSync(file))) throw new UsageError(clash);
    previous.push(name);
  }
  return previous;
}
function withOutput(folder, inputs, generate) {
  const dir = resolve(folder);
  mkdirSync(dir, { recursive: true, mode: 448 });
  if (!lstatSync(dir).isDirectory()) throw new UsageError("Choose a local directory for output.");
  const lock = join(dir, ".routeshift.lock");
  try {
    writeFileSync(lock, "RouteShift\n", { flag: "wx", mode: 384 });
  } catch {
    throw new UsageError("Output is locked or read-only. Choose another folder.");
  }
  try {
    const previous = validateDestination(dir, inputs);
    if (previous.includes("candidate.cfg")) unlinkSync(join(dir, "candidate.cfg"));
    const artifacts = generate();
    const hashes = Object.fromEntries(Object.entries(artifacts).map(([name, data]) => [name, digest(data)]));
    for (const name of outputs) {
      const content = artifacts[name];
      if (name !== "candidate.cfg" && content !== void 0) publish(dir, name, content);
    }
    publish(dir, manifest, JSON.stringify({ generator: "RouteShift", hashes }, null, 2) + "\n");
    if (artifacts["candidate.cfg"] !== void 0) publish(dir, "candidate.cfg", artifacts["candidate.cfg"]);
  } finally {
    unlinkSync(lock);
  }
}

// src/cli/diagnostics.ts
var reasons = {
  UNPARSED: "Unrecognized command. Verify the source dialect and translate this setting manually.",
  OMITTED_SETTING: "Setting omitted. Review its target equivalent separately.",
  NO_DIRECT_OUTPUT: "No direct output line. Check the effective target setting in the report.",
  CREDENTIAL: "Credentials withheld. Provision them separately on the target.",
  BANNER_OMITTED: "Banner omitted. Review and restore approved banner text separately.",
  TRUNCATED_BLOCK: "Protected block has no closing delimiter. Re-export the complete file.",
  TRUNCATED_LINE: "Continuation has no following command. Re-export the complete file.",
  INPUT_LIMIT: "Input exceeds the supported size, line count or width.",
  OUTPUT_LIMIT: "Translation exceeds the supported output size.",
  INVALID_TEXT: "Use plain UTF-8 text without terminal control characters.",
  PAGED_INPUT: "Pagination detected. Export the complete configuration.",
  EMPTY_INPUT: "No usable configuration statements found.",
  NO_NETWORK: "No network objects found. Check the file and source OS.",
  DIALECT: "The source OS is ambiguous. Specify --source.",
  UNCONFIRMED: "Review the port map and inventory before using --confirm.",
  FRAGMENT: "A partial configuration cannot be exported. Supply the complete file.",
  DIRECTION: "Choose a supported conversion direction.",
  BAD_TARGET: "Select a supported target OS.",
  UNSUPPORTED_PROFILE: "Check the selected model and release against --help.",
  SOURCE_PARSE: "Check command structure, numeric values and the selected source OS.",
  TRANSLATION_STOPPED: "Conversion stopped. Check the profile, values and port map.",
  SOURCE_INVENTORY: "Verify the source port against the installed hardware.",
  MAP_DUPLICATE: "Multiple interfaces use the same target. Assign separate ports.",
  MAP_AMBIGUOUS: "Multiple assignments reference the same source port.",
  MAP_MISSING: "Supply an eligible target port for this interface.",
  MAP_STALE: "The mapping references a missing source port.",
  MEDIA_MISMATCH: "The media differ. Verify installed optics and cabling.",
  SPEED_MISMATCH: "The assigned port does not match the required speed.",
  PORT_RESERVED: "Choose an available target port.",
  MANAGEMENT_ISOLATION: "Keep management interfaces separate from data ports.",
  QINQ_UNVERIFIED: "Double-tag classification and rewrite are unverified. Keep services isolated.",
  EVC_UNVERIFIED: "Wire tags, bridge membership and gateway behavior need separate verification.",
  BDI_UNRESOLVED: "Resolve the bridge domain and gateway mapping.",
  ACL_UNDEFINED: "Restore the missing filter and its ordered rules.",
  VRF_UNDEFINED: "Define the referenced routing instance.",
  PREFIX_LIST_UNDEFINED: "Restore the missing prefix list before using this policy.",
  PEER_POLICY_UNRESOLVED: "Restore the neighbor policy and every referenced prefix list.",
  ADDRESS_OVERLAP: "Interface networks overlap in the same routing table.",
  NEXT_HOP_UNRESOLVED: "No active link resolves the next hop in its routing table.",
  BGP_REACHABILITY: "Verify neighbor reachability and the update source.",
  IOS_MASK: "Check the IPv4 subnet mask.",
  IOS_TRUNCATED_AF: "Close the address-family block.",
  IOS_DUPLEX: "Check the required duplex setting against both ends of the link.",
  EOS_MEDIA: "Media selection omitted. Check the optics and cabling on the target.",
  EOS_SPEED: "Port speed omitted. Check link speed and negotiation on the target.",
  IOS_BGP_DAMPENING: "Validate BGP flap dampening parameters and defaults manually.",
  IOS_BGP_ADDPATH: "Verify additional-path selection, sending and receiving on the target.",
  IOS_BGP_AGGREGATION: "Review route aggregation and suppression of more-specific routes.",
  IOS_OVERRIDE: "A later setting replaced an earlier value. Check the effective configuration.",
  JUNOS_OVERRIDE: "A later setting replaced an earlier value. Check the effective configuration.",
  JUNOS_SYNTAX: "Check Junos statement boundaries and nesting.",
  IOS_ECMP_LAB: "Verify equal-cost path behavior in the lab.",
  FRR_HOST_PREREQUISITES: "Verify Linux links, forwarding, routing tables and FRR daemons."
};
function explanation(code, message) {
  if (code === "OMITTED_SETTING") {
    if (/speed|media/i.test(message) && !/link negotiation/i.test(message)) return "Physical link setting omitted. Check the target speed and media separately.";
    if (/neighbor change logging/i.test(message)) return "BGP neighbor logging omitted. Review target logging separately.";
    if (/link negotiation/i.test(message)) return "Link negotiation omitted. Verify speed and duplex at both ends.";
    if (/legacy BGP/i.test(message)) return "Legacy BGP setting omitted. Check aggregation and synchronization.";
    if (/logging/i.test(message)) return "Logging setting omitted. Review logging on the target.";
  }
  if (Object.hasOwn(reasons, code)) return reasons[code];
  if (code.startsWith("TARGET_")) return "Generated syntax failed target validation. Check the output lines.";
  if (code.startsWith("COMPARE_") || code.endsWith("_DRIFT")) return "Generated behavior differs from the source. Check the mapping and dependencies.";
  if (/MAP|INVENTORY|PORT|MEDIA|SPEED/.test(code)) return "Check port assignments, mode and hardware compatibility.";
  if (/ACL|FILTER/.test(code)) return "Review filter syntax, rule order and interface bindings.";
  if (/POLICY|PREFIX/.test(code)) return "Check routing policy terms, prefix lengths and referenced lists.";
  if (/BGP|PEER/.test(code)) return "Check BGP settings and target support for this address family.";
  if (/OSPF/.test(code)) return "Check OSPF areas, interfaces and process settings.";
  if (/ROUTE|MASK|ADDRESS|NEXT_HOP/.test(code)) return "Check address, mask, next hop and routing table.";
  if (/VLAN|TRUNK|BUNDLE|LACP/.test(code)) return "Check VLAN membership, tagging and bundle settings.";
  return "Review this setting in report.md before continuing.";
}
var maxRows = 16;
var maxRanges = 6;
var labels = ["error", "warning", "info"];
function diagnostics(findings) {
  if (!findings.length) return "";
  const ordered2 = labels.flatMap((severity) => findings.filter((f) => f.severity === severity));
  const shown = ordered2.slice(0, maxRows);
  const rows = shown.map((f) => {
    const code = /^[A-Z][A-Z0-9_]{0,63}$/.test(f.code) ? f.code : "REVIEW";
    const { source, main: main2, target } = locations(f, maxRanges);
    const describe = (name, ranges) => name + " " + (/^\d+$/.test(ranges) ? "line " : "lines ") + ranges;
    const sourceText = /^\d/.test(source) ? describe("Source", source) + (main2 ? " (main " + main2 + ")" : "") : source;
    return [f.severity.toUpperCase() + " " + code, sourceText, ...target ? [describe("Output", target)] : [], explanation(code, f.message)].join(" | ");
  });
  const hidden = ordered2.length - shown.length;
  if (hidden) rows.push(hidden + " more " + (hidden === 1 ? "finding" : "findings") + " omitted from the terminal.");
  rows.push("See report.md and audit.json in the output folder for all findings and line numbers.");
  return rows.join("\n");
}

// src/cli/index.ts
var help = [
  "RouteShift | Offline configuration translator",
  "",
  "node routeshift.mjs --input edge.cfg --source iosxe --target eos --out review",
  "node routeshift.mjs --input edge.cfg --options lab.json --map review/mapping.json --confirm --out lab",
  "",
  "--input FILE     Local UTF-8 configuration, up to 4 MiB.",
  "--out FOLDER     New folder or unchanged RouteShift output. Use separate paths for inputs.",
  "--source OS      auto (default), iosxe, ios, eos, junos, nxos or frr.",
  "--target OS      Target OS. Required here or in the options file.",
  "--options FILE   JSON conversion options. Explicit CLI flags override matching fields.",
  "--map FILE       JSON object of physical source port names to target port names.",
  "--confirm        Approve explicit or suggested assignments for an isolated lab.",
  "--fragment       Review a partial input. Configuration export is withheld.",
  "--source-model NAME  --source-version RELEASE  --target-model NAME  --target-version RELEASE",
  "",
  "Lab profiles",
  ...Object.entries(profiles).map(([os, p]) => "  " + os + "   " + p.models.join(", ") + "   " + p.versions.join(", ")),
  "",
  "Writes audit.json, mapping.json, report.md, share.md, and a local digest manifest.",
  "Only exit 0 writes candidate.cfg. Exit 1 means invocation or file error, 2 needs review, 3 blocked.",
  "On a file error disregard all prior output. A previous candidate may remain if its folder is protected."
].join("\n");
var fields2 = ["input", "out", "map", "options", "source", "target", "source-model", "target-model", "source-version", "target-version"];
var flags = ["fragment", "confirm"];
function parseArgs(argv) {
  const args = /* @__PURE__ */ new Map();
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    const key2 = token.slice(2);
    if (!token.startsWith("--") || args.has(key2) || ![...fields2, ...flags].includes(key2))
      throw new UsageError("Unknown or repeated flag. Run with --help for usage.");
    if (flags.includes(key2)) {
      args.set(key2, "true");
      continue;
    }
    const value = argv[++i];
    if (!value || value.startsWith("--")) throw new UsageError("A flag is missing its value. Run with --help for usage.");
    args.set(key2, value);
  }
  return args;
}
function record(v) {
  return !!v && typeof v === "object" && !Array.isArray(v);
}
function options(args) {
  const supplied = args.has("options") ? readJSON(args.get("options")) : {};
  if (!record(supplied)) throw new UsageError("Options must be a JSON object.");
  const config = { source: "auto", ...supplied };
  const names2 = ["source", "target", "sourceModel", "targetModel", "sourceVersion", "targetVersion"];
  const keys = [...names2, "mapping", "inventory", "confirmed", "fragment"];
  if (Object.keys(config).some((k) => !keys.includes(k))) throw new UsageError("Unexpected field in options. Check spelling and capitalization.");
  for (const name of names2) {
    const arg = name.replace(/[A-Z]/g, (c) => "-" + c.toLowerCase());
    if (args.has(arg)) config[name] = args.get(arg);
    if (config[name] !== void 0 && typeof config[name] !== "string") throw new UsageError("Use strings for profile names and versions.");
  }
  if (!config.target) throw new UsageError("Choose --target or set target in --options.");
  if (args.has("confirm")) config.confirmed = true;
  if (args.has("fragment")) config.fragment = true;
  for (const name of ["confirmed", "fragment"]) {
    if (config[name] !== void 0 && typeof config[name] !== "boolean") throw new UsageError("Use true or false for confirmed and fragment.");
  }
  if (args.has("map")) config.mapping = readJSON(args.get("map"));
  if (config.mapping !== void 0 && (!record(config.mapping) || Object.values(config.mapping).some((v) => typeof v !== "string")))
    throw new UsageError("A port map must be a JSON object of source names to target names.");
  if (config.inventory !== void 0 && (!Array.isArray(config.inventory) || config.inventory.some((item) => !record(item) || typeof item.name !== "string" || Object.entries(item).some(([key2, value]) => ["name", "speed", "media"].includes(key2) ? typeof value !== "string" : ["reserved", "breakout", "management"].includes(key2) ? typeof value !== "boolean" : true))))
    throw new UsageError("Check the inventory. Supply port names, optional speed and media strings and boolean status flags.");
  return config;
}
function main(argv) {
  if (argv.length === 1 && ["--help", "-h"].includes(argv[0])) {
    console.log(help);
    return 0;
  }
  const args = parseArgs(argv);
  const input = args.get("input"), out = args.get("out");
  if (!input || !out) throw new UsageError("Supply --input and --out. Run with --help for usage.");
  const inputs = [input, args.get("options"), args.get("map")].filter((v) => !!v);
  let code = 1, summary = "", notices = "";
  withOutput(out, inputs, () => {
    const result = convert(readSource(input), options(args));
    const ready = canExport(result);
    code = ready ? 0 : result.status === "needs review" ? 2 : 3;
    const count = result.findings.length;
    summary = "RouteShift | " + result.status + " | " + count + (count === 1 ? " finding" : " findings") + " | " + (ready ? "candidate.cfg written" : "candidate withheld");
    notices = diagnostics(result.findings);
    return {
      "audit.json": audit(result),
      "mapping.json": mapping(result),
      "report.md": report(result),
      "share.md": share(result),
      ...ready ? { "candidate.cfg": result.candidate } : {}
    };
  });
  console.log(summary);
  if (notices) console.error(notices);
  return code;
}
try {
  process.exitCode = main(process.argv.slice(2));
} catch (error2) {
  console.error("RouteShift | " + (error2 instanceof UsageError ? error2.message : "Could not read, convert or write the requested files. Check local paths and permissions. Disregard prior output."));
  process.exitCode = 1;
}
