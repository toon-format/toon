import type { JsonStreamEvent, ParsedLine } from '../types.ts'
import type { StreamingScanState } from './scanner.ts'
import { createScanState, parseLineIncremental } from './scanner.ts'

// #region Fetch-line effect

// Rules yield this instead of touching a source directly, so one rule tree serves
// both sync and async sources.
export const FETCH_LINE: unique symbol = Symbol('fetch-line')

export type LineEffect<TReturn> = Generator<typeof FETCH_LINE, TReturn, string | undefined>

export type LineRule = LineEffect<void>

// #endregion

// #region Line reader

export interface LineReader {
  nextLine: ParsedLine | undefined
  /** Events decoded since the last fetch, which the driver hands out before it pulls another line. */
  pendingEvents: JsonStreamEvent[]
  done: boolean
  lastLine: ParsedLine | undefined
  scanState: StreamingScanState
  indentSize: number
  strict: boolean
}

export function createLineReader(context: { indentSize: number; strict: boolean }): LineReader {
  return {
    nextLine: undefined,
    pendingEvents: [],
    done: false,
    lastLine: undefined,
    scanState: createScanState(),
    indentSize: context.indentSize,
    strict: context.strict,
  }
}

// At most one line of lookahead, so scanner throws and blank accounting keep
// their original ordering.
export function* peekLine(reader: LineReader): LineEffect<ParsedLine | undefined> {
  while (reader.nextLine === undefined && !reader.done) {
    const raw = yield FETCH_LINE
    if (raw === undefined) {
      reader.done = true
      break
    }

    reader.nextLine = parseLineIncremental(raw, reader.scanState, reader.indentSize, reader.strict)
  }

  return reader.nextLine
}

/** Consumes the line that the preceding `peekLine` returned. */
export function readLine(reader: LineReader): ParsedLine | undefined {
  const line = reader.nextLine
  if (line !== undefined) {
    reader.nextLine = undefined
    reader.lastLine = line
  }

  return line
}

// Queued rather than yielded, because a yielded event would resume every enclosing rule on its way out.
export function emit(reader: LineReader, event: JsonStreamEvent): void {
  reader.pendingEvents.push(event)
}

function takePendingEvents(reader: LineReader): JsonStreamEvent[] {
  const events = reader.pendingEvents
  reader.pendingEvents = []
  return events
}

// #endregion

// #region Drivers

export function* driveSync(
  rawSource: Iterable<string>,
  reader: LineReader,
  rule: LineRule,
): Generator<JsonStreamEvent> {
  const iterator = rawSource[Symbol.iterator]()
  let fetched: string | undefined
  let isDone = false

  while (!isDone) {
    try {
      isDone = rule.next(fetched).done!
    } finally {
      // Events decoded before an error still reach the consumer first.
      yield* takePendingEvents(reader)
    }

    if (!isDone) {
      const result = iterator.next()
      fetched = result.done ? undefined : result.value
    }
  }
}

// Accepts a sync source too, and pulls exactly one raw line per request so a
// chunk-by-chunk reader still delivers incrementally.
export async function* driveAsync(
  rawSource: AsyncIterable<string> | Iterable<string>,
  reader: LineReader,
  rule: LineRule,
): AsyncGenerator<JsonStreamEvent> {
  const iterator: Iterator<string> | AsyncIterator<string> =
    Symbol.asyncIterator in rawSource
      ? rawSource[Symbol.asyncIterator]()
      : rawSource[Symbol.iterator]()
  let fetched: string | undefined
  let isDone = false

  while (!isDone) {
    try {
      isDone = rule.next(fetched).done!
    } finally {
      // Events decoded before an error still reach the consumer first.
      yield* takePendingEvents(reader)
    }

    if (!isDone) {
      const result = await iterator.next()
      fetched = result.done ? undefined : result.value
    }
  }
}

// #endregion
