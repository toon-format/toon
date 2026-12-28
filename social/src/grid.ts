export const WIDTH = 1200
export const HEIGHT = 630
export const COLUMNS = 81

export const COLORS = {
  cream: '#fef3c0',
  navy: '#143464',
} as const

// Iosevka's advance is half an em and its box-drawing glyphs join at a line height of 1.25.
const FONT_SIZE = 28
const CELL_WIDTH = 14
const CELL_HEIGHT = 35
const MARGIN_X = (WIDTH - COLUMNS * CELL_WIDTH) / 2
// Equal space above the first cap height and below the last baseline.
const MARGIN_Y = 1
const BAND_TOP = 462

// The code points of the fonts in `fonts/`, cut from Iosevka Fixed 34.9.2 with
// `pyftsubset --unicodes='U+0020-007E,U+2010-2027,U+2190-21FF,U+2500-25FF' --layout-features='' --flavor=woff2`.
const SUBSET = /^[\u0020-\u007E\u2010-\u2027\u2190-\u21FF\u2500-\u25FF]*$/

export interface Span {
  text: string
  style: 'bold' | 'italic'
}

export type Row = string | Span | (string | Span)[]

export interface Motif {
  rows: Row[]
  logo?: { column: number; row: number }
}

export function bold(text: string): Span {
  return { text, style: 'bold' }
}

export function italic(text: string): Span {
  return { text, style: 'italic' }
}

export function toHtml(motif: Motif, logoSvg: string): string {
  const rows = motif.rows.map((row, index) => {
    const top = MARGIN_Y + index * CELL_HEIGHT
    const color = top >= BAND_TOP ? COLORS.cream : COLORS.navy
    const spans = [row].flat().map(toSpan).join('')
    return `<div style="position: absolute; left: ${MARGIN_X}px; top: ${top}px; color: ${color}">${spans}</div>`
  })

  return `
<div style="position: relative; width: ${WIDTH}px; height: ${HEIGHT}px; background: ${COLORS.cream}; font-family: 'Iosevka Fixed'; font-size: ${FONT_SIZE}px; line-height: ${CELL_HEIGHT}px; white-space: pre">
  <div style="position: absolute; left: 0; top: ${BAND_TOP}px; width: ${WIDTH}px; height: ${HEIGHT - BAND_TOP}px; background: ${COLORS.navy}"></div>
  ${motif.logo ? toLogo(motif.logo, logoSvg) : ''}
  ${rows.join('\n  ')}
</div>`
}

function toSpan(span: string | Span): string {
  const text = typeof span === 'string' ? span : span.text
  if (!SUBSET.test(text)) throw new Error(`The font subset lacks a character of "${text}"`)

  const html = text.replaceAll('&', '&amp;').replaceAll('<', '&lt;')
  if (typeof span === 'string') return html

  const style = span.style === 'bold' ? 'font-weight: 700' : 'font-style: italic'
  return `<span style="${style}">${html}</span>`
}

function toLogo(logo: NonNullable<Motif['logo']>, svg: string): string {
  // The logo's four tiles fill 140 of its 180 units.
  const size = ((5 * CELL_WIDTH) / 140) * 180
  const inset = (size - 5 * CELL_WIDTH) / 2
  const left = MARGIN_X + logo.column * CELL_WIDTH - inset
  const top = logo.row * CELL_HEIGHT - inset
  return `<div style="position: absolute; left: ${left}px; top: ${top}px; width: ${size}px; height: ${size}px">${svg}</div>`
}
