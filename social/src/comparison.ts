import type { Motif } from './grid.ts'
import { createProgressBar, tokenize } from '../../benchmarks/src/utils.ts'
import { encode } from '../../packages/toon/src/index.ts'
import { comparisonData } from './data.ts'
import { bold, COLUMNS } from './grid.ts'

const PANE_GAP = 3
const BAR_COLUMNS = 60

export function comparison(): Motif {
  // The benchmarks' JSON baseline is indented by two spaces.
  const json = JSON.stringify(comparisonData.example, undefined, 2)
  const toon = encode(comparisonData.example)
  const jsonTokens = tokenize(json)
  const toonTokens = tokenize(toon)

  const toonLines = toon.split('\n')
  const toonColumns = Math.max(...toonLines.map((line) => line.length))
  const jsonColumns = COLUMNS - toonColumns - PANE_GAP
  const jsonLines = json.split('\n')
  const paneRows = toonLines.length
  const scrollbar = createProgressBar(paneRows, jsonLines.length, paneRows)
  const gap = ' '.repeat(PANE_GAP)
  const codeRows = jsonLines
    .slice(0, paneRows)
    .map((line, index) => line.padEnd(jsonColumns - 1) + scrollbar[index] + gap + toonLines[index])

  const barRows = [
    { name: 'JSON', tokens: jsonTokens },
    { name: 'TOON', tokens: toonTokens },
  ].map(({ name, tokens }) => {
    const bar = createProgressBar(tokens, jsonTokens, BAR_COLUMNS)
    return `${name}  →    │ ${bar}  ${String(tokens).padStart(3)}  │`
  })

  return {
    rows: [
      '',
      [bold('JSON'), ' '.repeat(jsonColumns - 4), gap, bold('TOON')],
      '─'.repeat(jsonColumns) + gap + '─'.repeat(toonColumns),
      ...codeRows,
      '',
      '',
      `           ┌─ tokens ${'─'.repeat(BAR_COLUMNS - 1)}┐`,
      ...barRows,
    ],
  }
}
