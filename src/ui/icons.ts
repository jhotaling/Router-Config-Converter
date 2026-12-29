const paths = {
  guide:'M12 6v15m0-15C9 4 6 3 2 4v15c4-1 7 0 10 2 3-2 6-3 10-2V4c-4-1-7 0-10 2Z',
  lock:'M12 2 3.5 5v6c0 5 4.3 9 8.5 11 4.2-2 8.5-6 8.5-11V5L12 2Zm-4 9 3 3 5-5',
  copy:'M8 8h12v13H8zM16 5V3H3v13h2',
  plus:'M5 12h14M12 5v14',
  close:'M5 5l14 14M5 19 19 5',
  select:'M6 9l6 6 6-6',
  examples:'m12 3 10 5-10 5L2 8l10-5Zm-10 9 10 5 10-5M2 16l10 5 10-5',
  paste:'M8 5H5a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1V6a1 1 0 0 0-1-1h-3M8 3h8v4H8zM8 12h8m-8 4h6',
  download:'M4 15v5h16v-5M12 3v12m-5-5 5 5 5-5',
  upload:'M4 15v5h16v-5M12 16V3M7 8l5-5 5 5',
  arrow:'M4 12h16m-6-6 6 6-6 6',
  arrowUp:'M12 20V4M6 10l6-6 6 6',
  warning:'M10.3 4 2 18a2 2 0 0 0 1.7 3h16.6a2 2 0 0 0 1.7-3L13.7 4a2 2 0 0 0-3.4 0ZM12 9v4m0 4h.01',
  file:'M5 2h9l5 5v15H5zM14 2v6h5M9 12h6m-6 4h4',
  compare:'m7 6-5 6 5 6m10-12 5 6-5 6m-3-14-4 16',
  mapping:'M3 6h15l-3-3m3 3-3 3M21 17H6l3 3m-3-3 3-3',
  inventory:'M3 4h18v6H3zM3 14h18v6H3zM7 7h.1M7 17h.1',
  summary:'M4 3v18h17M8 15V9m5 6V5m5 10v-4',
  success:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0Zm-13 0 3 3 5-6',
  error:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0Zm-12-3 6 6m-6 0 6-6',
  info:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM12 11v5m0-9v.1',
  wrap:'M3 5h18M3 10h14a4 4 0 1 1 0 8h-5m3-3-3 3 3 3M3 17h4',
  find:'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0Zm-2 5 6 6',
  linked:'M9 8 6 8a4 4 0 1 0 0 8h3m6 0h3a4 4 0 1 0 0-8h-3m-7 4h8',
  clock:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0Zm-9-5v6l4 2',
  undo:'M3 12h12a6 6 0 1 1 0 12M3 12l6-6m-6 6 6 6',
  clear:'M3 6h18M9 6V3h6v3m-10 0 1 15h12l1-15m-9 4v7m4-7v7',
  edit:'M4 16 16 4l4 4-12 12H4v-4Zm9-9 4 4'
}
export type Glyph = keyof typeof paths
export function icon(key:Glyph, size = 17) {
  return `<svg aria-hidden="true" class="icon" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8"><path d="${paths[key]}"/></svg>`
}

export const logo = `<svg width="34" height="34" viewBox="0 0 36 36" aria-hidden="true">
  <rect x="0" y="0" width="36" height="36" rx="10" fill="#4252db"/>
  <path d="M7 11h4c8 0 7 14 14 14h3m-4-4 4 4-4 4" fill="none" stroke="#9eeada" stroke-linecap="round" stroke-linejoin="round" stroke-width="3"/>
  <path d="M7 25h4c8 0 7-14 14-14h3m-4-4 4 4-4 4" fill="none" stroke="white" stroke-linecap="round" stroke-linejoin="round" stroke-width="3"/>
</svg>`

// Port diagrams identify the two sides of the workspace. Counts are illustrative.
export function chassis(target:boolean) {
  const face = target ? '#0d786b' : '#424dbe'
  const edge = target ? '#084e49' : '#283281'
  const light = target ? '#80dcc7' : '#adb6ff'
  const ports = (n:number,x:number,y:number)=>Array.from({length:n},(_,i)=>`<rect x="${x+i*5}" y="${y}" width="3.5" height="3.5" fill="${edge}"/><path d="M${x+i*5} ${y+3.5}h3.5" stroke="${light}" stroke-width=".7"/>`).join('')
  return `<svg class="chassis" viewBox="0 0 90 56" width="90" height="56" aria-hidden="true">
    <path d="M4 40h70l13-9v5l-13 9H4z" fill="${edge}" opacity=".12"/>
    <path d="M3 22 16 11h70L73 22Z" fill="${light}"/>
    <path d="M73 22 86 11v19L73 41Z" fill="${edge}"/>
    <rect x="3" y="22" width="70" height="19" fill="${face}" rx="1.5"/>
    <path d="M21 15h24m-28 3h24" stroke="${face}" opacity=".4" stroke-width="1.5"/>
    <circle cx="9" cy="29" r="1.5" fill="#aeffd4"/><circle cx="9" cy="34" r="1.5" fill="${light}"/>
    ${ports(target?10:6,16,27)}${ports(target?10:6,16,32)}
    ${target?'':`<path d="M50 27h18v9H50z" fill="${edge}"/><path d="M53 30h5m2 0h5m-12 3h5m2 0h5" stroke="${light}" stroke-width="1.6"/>`}
  </svg>`
}
