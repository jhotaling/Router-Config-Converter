const paths = {
  system:'M3 4h18v12H3zM12 16v4m-4 0h8',
  light:'M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0ZM12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5',
  dark:'M20.8 14A9 9 0 0 1 10 3.2 9 9 0 1 0 20.8 14Z',
  previous:'M15 5l-7 7 7 7',
  next:'M9 5l7 7-7 7',
  terminal:'M4 6l6 6-6 6m9 0h7',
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

export const logo = `<svg width="31" height="31" viewBox="0 0 32 32" aria-hidden="true">
  <path fill="currentColor" d="M1 8h18V3l12 8-12 8v-5H1zm30 16H13v5L1 21l12-8v5h18z"/>
</svg>`
