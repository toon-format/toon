import type { Motif } from '../src/grid.ts'
import * as fsp from 'node:fs/promises'
import * as path from 'node:path'
import process from 'node:process'
import { render } from 'takumi-js'
import { card } from '../src/card.ts'
import { comparison } from '../src/comparison.ts'
import { COLORS, HEIGHT, toHtml, WIDTH } from '../src/grid.ts'

const ROOT_DIR = path.resolve(import.meta.dirname, '../..')

const MOTIFS: Record<string, { draw: () => Motif; outputs: { file: string; scale: number }[] }> = {
  card: {
    draw: card,
    outputs: [
      { file: 'docs/public/og_v4.png', scale: 2 },
      { file: 'docs/public/twitter_v4.png', scale: 1 },
    ],
  },
  comparison: {
    draw: comparison,
    outputs: [{ file: 'social/dist/comparison.png', scale: 2 }],
  },
}

const motifNames = process.argv.length > 2 ? process.argv.slice(2) : Object.keys(MOTIFS)

const fonts = await Promise.all(
  [
    { file: 'IosevkaFixed-Regular.woff2', weight: 400, style: 'normal' },
    { file: 'IosevkaFixed-Italic.woff2', weight: 400, style: 'italic' },
    { file: 'IosevkaFixed-Bold.woff2', weight: 700, style: 'normal' },
  ].map(async ({ file, ...font }) => ({
    ...font,
    name: 'Iosevka Fixed',
    data: await fsp.readFile(path.join(ROOT_DIR, 'social/fonts', file)),
  })),
)

const logoSvg = await fsp.readFile(path.join(ROOT_DIR, 'docs/public/logo.svg'), 'utf8')

for (const motifName of motifNames) {
  const motif = MOTIFS[motifName]
  if (!motif)
    throw new Error(`Unknown motif "${motifName}", expected ${Object.keys(MOTIFS).join(' or ')}`)

  const { draw, outputs } = motif
  const html = toHtml(draw(), logoSvg.replaceAll('#1b1b1f', COLORS.navy))

  for (const { file, scale } of outputs) {
    const png = await render(html, {
      width: WIDTH * scale,
      height: HEIGHT * scale,
      devicePixelRatio: scale,
      fonts,
    })
    const outputPath = path.join(ROOT_DIR, file)
    await fsp.mkdir(path.dirname(outputPath), { recursive: true })
    await fsp.writeFile(outputPath, png)
    console.log(file)
  }
}
