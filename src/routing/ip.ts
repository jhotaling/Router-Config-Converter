// Keep the representation exact at IPv6 widths. BigInts stay internal to the
// validator and are never serialized into the audit or shared model.
export type Address = { bits: 32 | 128; value: bigint }
export type Prefix = Address & { length: number; first: bigint; last: bigint }

function v4(s: string): bigint | undefined {
  const parts = s.split('.')
  if (parts.length !== 4 || parts.some(x => !/^(?:0|[1-9]\d{0,2})$/.test(x) || +x > 255)) return
  return parts.reduce((n, octet) => (n << 8n) + BigInt(octet), 0n)
}

export function address(s: string): Address | undefined {
  if (!s || s.length > 45) return
  if (!s.includes(':')) {
    const value = v4(s)
    if (value !== undefined) return { bits: 32, value }
    return
  }
  if (s.includes('.')) {
    const at = s.lastIndexOf(':') + 1
    const tail = v4(s.slice(at))
    if (tail === undefined) return
    s = s.slice(0, at) + (tail >> 16n).toString(16) + ':' + (tail & 65535n).toString(16)
  }
  const halves = s.split('::')
  if (halves.length > 2) return
  const left = halves[0] ? halves[0].split(':') : []
  const right = halves[1] ? halves[1].split(':') : []
  const missing = 8 - left.length - right.length
  if (halves.length === 2 ? missing < 1 : missing !== 0) return
  const parts: string[] = [...left, ...Array(missing).fill('0'), ...right]
  if (parts.some(x => !/^[0-9a-f]{1,4}$/i.test(x))) return
  return { bits: 128, value: parts.reduce((n, part) => (n << 16n) + BigInt('0x' + part), 0n) }
}

export function prefix(s: string): Prefix | undefined {
  if (!s || s.length > 49) return
  const parts = s.split('/')
  if (parts.length !== 2 || !/^(?:0|[1-9]\d{0,2})$/.test(parts[1])) return
  const ip = address(parts[0])
  const length = Number(parts[1])
  if (!ip || length > ip.bits) return
  const hostMask = (1n << BigInt(ip.bits - length)) - 1n
  return { ...ip, length, first: ip.value & ~hostMask, last: ip.value | hostMask }
}

export function usable(ip: Address): boolean {
  if (ip.value === 0n) return false
  if (ip.bits === 32) {
    const first = ip.value >> 24n
    return first !== 0n && first !== 127n && first < 224n
  }
  return ip.value !== 1n && ip.value >> 120n !== 255n
}

export function endpoint(ip: Address, subnet: Prefix): boolean {
  // Both endpoints of an IPv4 /31 can be used on a point-to-point link.
  return ip.bits !== 32 || subnet.length >= 31 || (ip.value !== subnet.first && ip.value !== subnet.last)
}

export function hostKey(s: string): string {
  const ip = address(s)
  return ip ? ip.bits + ':' + ip.value : s
}

export function prefixKey(s: string): string {
  const p = prefix(s)
  return p ? p.bits + ':' + p.value + '/' + p.length : s
}

export function areaNumber(s: string): number | undefined {
  if (/^(?:0|[1-9]\d{0,9})$/.test(s) && +s <= 4294967295) return Number(s)
  const value = v4(s)
  if (value !== undefined) return Number(value)
}
