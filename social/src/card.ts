import type { Motif } from './grid.ts'
import { createProgressBar } from '../../benchmarks/src/utils.ts'
import { encode } from '../../packages/toon/src/index.ts'
import { cardData } from './data.ts'
import { bold, italic } from './grid.ts'

export function card(): Motif {
  const exampleLines = encode(cardData.example).split('\n')
  const exampleRows = exampleLines.map((line, index) => {
    const label = index === 0 ? 'Example:' : ''
    return `${label.padEnd(12)}${line.padEnd(43)}▪ ${cardData.notes[index]}`
  })

  const flowGap = ' '.repeat(cardData.command.length + 10)
  const mostTokens = Math.max(...cardData.formats.map((format) => format.tokens))
  const bestScore = Math.max(...cardData.formats.map((format) => format.accuracyPer1kTokens))
  const formatRows = cardData.formats.map((format) => {
    const bar = createProgressBar(format.tokens, mostTokens, 12)
    const score = format.accuracyPer1kTokens
    const arrow = `◆${'━'.repeat(Math.round((score / bestScore) * 10))}▶`
    const bestFor = format.bestFor.join(' • ')
    return `${format.name}  →    │ ${bar} │  ${arrow.padEnd(12)}  ${score.toFixed(1)}  │ ${bestFor.padEnd(28)} │`
  })

  return {
    logo: { column: 76, row: 1 },
    rows: [
      '',
      bold(cardData.title),
      `${'─'.repeat(74)}┐`,
      `${cardData.tagline.padEnd(74)}└──────`,
      '',
      `           ┌────────────┐${flowGap}┌──────┆┄┄┄┄┄┐`,
      [
        'Workflow:  │    JSON    │ ──→ ',
        italic(cardData.command),
        ' ──→ │ TOON ┆     │ ─────→ LLM █',
      ],
      `           └────────────┘${flowGap}└──────┆┄┄┄┄┄┘        ▀▀▀▀▀`,
      '',
      ...exampleRows,
      '',
      '',
      `           ┌─ avg tokens ─┬─ acc. per 1K tokens ─┬─ best for ${'─'.repeat(19)}┐`,
      ...formatRows,
    ],
  }
}
