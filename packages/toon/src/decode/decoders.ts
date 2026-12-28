import type {
  ArrayHeaderInfo,
  DecodeStreamOptions,
  Depth,
  FieldNode,
  JsonPrimitive,
  JsonStreamEvent,
  ParsedLine,
} from '../types.ts'
import type { LineEffect, LineReader, LineRule } from './line-reader.ts'
import type { ArrayHeaderParseResult } from './parser.ts'
import { COLON, DEFAULT_DELIMITER, LIST_ITEM_MARKER, LIST_ITEM_PREFIX } from '../constants.ts'
import { findUnquotedChar, trimSpaces } from '../shared/string-utils.ts'
import { assertValidIndentSize } from '../shared/validation.ts'
import { ToonDecodeError, withLine } from './errors.ts'
import { createLineReader, driveAsync, driveSync, emit, peekLine, readLine } from './line-reader.ts'
import {
  countLeafFields,
  isArrayHeaderContent,
  isKeyValueContent,
  mapRowValuesToPrimitives,
  parseArrayHeaderLine,
  parseDelimitedValues,
  parseKeyToken,
  parsePrimitiveToken,
} from './parser.ts'
import {
  assertExpectedCount,
  isDataRow,
  validateNoBlankLinesInRange,
  validateNoExtraListItems,
  validateNoExtraTabularRows,
} from './validation.ts'

interface DecoderContext {
  indentSize: number
  strict: boolean
}

function resolveContext(options?: DecodeStreamOptions): DecoderContext {
  const indentSize = options?.indentSize ?? options?.indent ?? 2
  assertValidIndentSize(indentSize)

  return {
    indentSize,
    strict: options?.strict ?? true,
  }
}

// #region Public entry points

export function decodeStreamSync(
  source: Iterable<string>,
  options?: DecodeStreamOptions,
): Generator<JsonStreamEvent> {
  const resolvedOptions = resolveContext(options)
  const reader = createLineReader(resolvedOptions)
  return driveSync(source, reader, decodeDocument(reader, resolvedOptions))
}

export function decodeStream(
  source: AsyncIterable<string> | Iterable<string>,
  options?: DecodeStreamOptions,
): AsyncGenerator<JsonStreamEvent> {
  const resolvedOptions = resolveContext(options)
  const reader = createLineReader(resolvedOptions)
  return driveAsync(source, reader, decodeDocument(reader, resolvedOptions))
}

// #endregion

// #region Document dispatch

function* decodeDocument(reader: LineReader, options: DecoderContext): LineRule {
  const first = yield* peekLine(reader)
  if (first && first.depth !== 0) {
    throw overIndentedLineError(first, 0)
  }

  if (!first) {
    emit(reader, { type: 'startObject' })
    emit(reader, { type: 'endObject' })
    return
  }

  if (trimSpaces(first.content) === '[]') {
    readLine(reader)
    emit(reader, { type: 'startArray', length: 0 })
    emit(reader, { type: 'endArray' })
    yield* assertFullyConsumed(reader)
    return
  }

  if (isArrayHeaderContent(first.content)) {
    const headerInfo = withLine(first, () =>
      resolveArrayHeader(parseArrayHeaderLine(first.content, DEFAULT_DELIMITER), options.strict),
    )
    if (headerInfo) {
      readLine(reader)
      yield* decodeArrayFromHeader(
        headerInfo.header,
        headerInfo.inlineValues,
        reader,
        0,
        options,
        first,
      )
      yield* assertFullyConsumed(reader)
      return
    }
  }

  readLine(reader)
  const following = yield* peekLine(reader)
  const hasMore = following !== undefined
  if (!hasMore && !isKeyValueContent(first.content)) {
    emit(reader, {
      type: 'primitive',
      value: withLine(first, () => parsePrimitiveToken(first.content)),
    })
    return
  }

  if (!isKeyValueContent(first.content) && following?.depth === 0) {
    throw new ToonDecodeError(
      'Top-level document must start with a key-value or array-header line',
      { line: first.lineNumber, source: first.raw },
    )
  }

  const rootSeenKeys = options.strict ? new Set<string>() : undefined
  emit(reader, { type: 'startObject' })
  yield* decodeKeyValue(first, reader, 0, options, rootSeenKeys)

  while (true) {
    const line = yield* peekLine(reader)
    if (!line) {
      break
    }

    if (line.depth !== 0) {
      throw overIndentedLineError(line, 0)
    }

    readLine(reader)
    yield* decodeKeyValue(line, reader, 0, options, rootSeenKeys)
  }

  emit(reader, { type: 'endObject' })
}

// #endregion

// #region Error helpers

function assertNoDepthJump(firstNestedLine: ParsedLine, parentDepth: Depth, strict: boolean): void {
  if (strict && firstNestedLine.depth > parentDepth + 1) {
    throw new ToonDecodeError(
      `Indentation depth jump: expected depth ${parentDepth + 1}, but found ${firstNestedLine.depth}`,
      { line: firstNestedLine.lineNumber, source: firstNestedLine.raw },
    )
  }
}

function overIndentedLineError(line: ParsedLine, expectedDepth: Depth): ToonDecodeError {
  return new ToonDecodeError(
    `Over-indented line: expected depth ${expectedDepth}, but found ${line.depth}`,
    { line: line.lineNumber, source: line.raw },
  )
}

function keylessKeyedError(line: ParsedLine): ToonDecodeError {
  return new ToonDecodeError('Keyless keyed header is only valid at the document root', {
    line: line.lineNumber,
    source: line.raw,
  })
}

function keylessHeaderError(line: ParsedLine): ToonDecodeError {
  return new ToonDecodeError(
    'Keyless array header is only valid at the document root or as a list item',
    { line: line.lineNumber, source: line.raw },
  )
}

function keylessFieldsHeaderError(line: ParsedLine): ToonDecodeError {
  return new ToonDecodeError(
    'Keyless header with a field list is only valid at the document root',
    { line: line.lineNumber, source: line.raw },
  )
}

// Decoding never silently discards input, so a line after the root form is an error.
function* assertFullyConsumed(reader: LineReader): LineRule {
  const line = yield* peekLine(reader)
  if (line) {
    throw new ToonDecodeError('Unexpected content after the document root', {
      line: line.lineNumber,
      source: line.raw,
    })
  }
}

function assertNoDuplicateKey(
  key: string,
  line: ParsedLine,
  seenKeys: Set<string> | undefined,
): void {
  if (!seenKeys) return
  if (seenKeys.has(key)) {
    throw new ToonDecodeError(`Duplicate sibling key "${key}"`, {
      line: line.lineNumber,
      source: line.raw,
    })
  }
  seenKeys.add(key)
}

// #endregion

// #region Decode rules

function* decodeKeyValue(
  line: ParsedLine,
  reader: LineReader,
  baseDepth: Depth,
  options: DecoderContext,
  seenKeys?: Set<string>,
): LineRule {
  const content = line.content

  const arrayHeader = withLine(line, () =>
    resolveArrayHeader(parseArrayHeaderLine(content, DEFAULT_DELIMITER), options.strict),
  )
  if (arrayHeader && arrayHeader.header.key !== undefined) {
    assertNoDuplicateKey(arrayHeader.header.key, line, seenKeys)
    emit(reader, { type: 'key', key: arrayHeader.header.key })
    yield* decodeArrayFromHeader(
      arrayHeader.header,
      arrayHeader.inlineValues,
      reader,
      baseDepth,
      options,
      line,
    )
    return
  }

  if (arrayHeader && arrayHeader.header.key === undefined) {
    throw arrayHeader.header.keyed ? keylessKeyedError(line) : keylessHeaderError(line)
  }

  const { key, end } = withLine(line, () => parseKeyToken(content, 0))
  const rest = trimSpaces(content.slice(end))

  assertNoDuplicateKey(key, line, seenKeys)
  emit(reader, { type: 'key', key })

  if (!rest) {
    const nextLine = yield* peekLine(reader)
    if (nextLine && nextLine.depth > baseDepth) {
      assertNoDepthJump(nextLine, baseDepth, options.strict)
      emit(reader, { type: 'startObject' })
      yield* decodeObjectFields(reader, baseDepth + 1, options)
      emit(reader, { type: 'endObject' })
      return
    }

    emit(reader, { type: 'startObject' })
    emit(reader, { type: 'endObject' })
    return
  }

  if (rest === '[]') {
    emit(reader, { type: 'startArray', length: 0 })
    emit(reader, { type: 'endArray' })
    return
  }

  emit(reader, { type: 'primitive', value: withLine(line, () => parsePrimitiveToken(rest)) })
}

function* decodeObjectFields(
  reader: LineReader,
  baseDepth: Depth,
  options: DecoderContext,
): LineRule {
  let computedDepth: Depth | undefined
  const seenKeys = options.strict ? new Set<string>() : undefined

  while (true) {
    const line = yield* peekLine(reader)
    if (!line || line.depth < baseDepth) {
      break
    }

    computedDepth ??= line.depth

    if (line.depth !== computedDepth) {
      throw overIndentedLineError(line, computedDepth)
    }

    readLine(reader)
    yield* decodeKeyValue(line, reader, computedDepth, options, seenKeys)
  }
}

function* scopeContentDepth(
  reader: LineReader,
  baseDepth: Depth,
  strict: boolean,
): LineEffect<Depth> {
  const first = yield* peekLine(reader)
  if (!first || first.depth <= baseDepth + 1) {
    return baseDepth + 1
  }
  assertNoDepthJump(first, baseDepth, strict)
  return first.depth
}

function* decodeArrayFromHeader(
  header: ArrayHeaderInfo,
  inlineValues: string | undefined,
  reader: LineReader,
  baseDepth: Depth,
  options: DecoderContext,
  headerLine: ParsedLine,
): LineRule {
  if (header.keyed) {
    yield* decodeKeyedObject(header, reader, baseDepth, options, headerLine)
    return
  }

  emit(reader, { type: 'startArray', length: header.length })

  if (inlineValues) {
    decodeInlinePrimitiveArray(header, inlineValues, reader, options, headerLine)
    emit(reader, { type: 'endArray' })
    return
  }

  if (header.fields && header.fields.length > 0) {
    yield* decodeTabularArray(header, reader, baseDepth, options, headerLine)
    emit(reader, { type: 'endArray' })
    return
  }

  yield* decodeListArray(header, reader, baseDepth, options, headerLine)
  emit(reader, { type: 'endArray' })
}

function decodeInlinePrimitiveArray(
  header: ArrayHeaderInfo,
  inlineValues: string,
  reader: LineReader,
  options: DecoderContext,
  headerLine: ParsedLine,
): void {
  const values = withLine(headerLine, () => parseDelimitedValues(inlineValues, header.delimiter))
  const primitives = withLine(headerLine, () => mapRowValuesToPrimitives(values))

  if (options.strict)
    assertExpectedCount(primitives.length, header.length, 'inline-form values', headerLine)

  for (const primitive of primitives) {
    emit(reader, { type: 'primitive', value: primitive })
  }
}

function* decodeKeyedObject(
  header: ArrayHeaderInfo,
  reader: LineReader,
  baseDepth: Depth,
  options: DecoderContext,
  headerLine: ParsedLine,
): LineRule {
  const entryDepth = yield* scopeContentDepth(reader, baseDepth, options.strict)
  const leafFieldCount = countLeafFields(header.fields!)
  const seenEntryKeys = options.strict ? new Set<string>() : undefined
  let entryCount = 0
  let startLine: number | undefined
  let endLine: number | undefined
  let lastEntryLine: ParsedLine = headerLine

  emit(reader, { type: 'startObject' })

  // A keyed scope ends only by dedent or end of input, so every line at entry depth
  // carrying an unquoted colon is an entry row.
  while (true) {
    const line = yield* peekLine(reader)
    if (!line || line.depth <= baseDepth) {
      break
    }

    if (line.depth !== entryDepth) {
      throw overIndentedLineError(line, entryDepth)
    }

    if (findUnquotedChar(line.content, COLON) === -1) {
      throw new ToonDecodeError('Expected entry row inside keyed tabular object', {
        line: line.lineNumber,
        source: line.raw,
      })
    }

    readLine(reader)
    if (startLine === undefined) {
      startLine = line.lineNumber
    }
    endLine = line.lineNumber
    lastEntryLine = line

    const { key, end } = withLine(line, () => parseKeyToken(line.content, 0))
    assertNoDuplicateKey(key, line, seenEntryKeys)
    emit(reader, { type: 'key', key })

    const cellsContent = trimSpaces(line.content.slice(end))
    const values =
      cellsContent === ''
        ? []
        : withLine(line, () => parseDelimitedValues(cellsContent, header.delimiter))
    assertExpectedCount(values.length, leafFieldCount, 'keyed entry cells', line)

    const primitives = withLine(line, () => mapRowValuesToPrimitives(values))
    emitObjectFromFields(reader, header.fields!, primitives)

    entryCount++
  }

  if (options.strict) {
    assertExpectedCount(entryCount, header.length, 'keyed entries', lastEntryLine)
    validateNoBlankLinesInRange(
      startLine,
      endLine,
      reader.scanState.blankLines,
      'keyed tabular object',
    )
  }

  emit(reader, { type: 'endObject' })
}

function* decodeTabularArray(
  header: ArrayHeaderInfo,
  reader: LineReader,
  baseDepth: Depth,
  options: DecoderContext,
  headerLine: ParsedLine,
): LineRule {
  const rowDepth = yield* scopeContentDepth(reader, baseDepth, options.strict)
  let rowCount = 0
  let startLine: number | undefined
  let endLine: number | undefined
  let lastRowLine: ParsedLine = headerLine

  // Only strict stops at N, leaving the surplus to `validateNoExtraTabularRows`; non-strict reads on so [N] never truncates.
  while (!options.strict || rowCount < header.length) {
    const line = yield* peekLine(reader)
    if (!line || line.depth <= baseDepth) {
      break
    }

    if (line.depth !== rowDepth) {
      throw overIndentedLineError(line, rowDepth)
    }

    if (!isDataRow(line.content, header.delimiter)) {
      break
    }

    if (startLine === undefined) {
      startLine = line.lineNumber
    }
    endLine = line.lineNumber
    lastRowLine = line

    readLine(reader)
    const values = withLine(line, () => parseDelimitedValues(line.content, header.delimiter))
    assertExpectedCount(values.length, countLeafFields(header.fields!), 'tabular row values', line)

    const primitives = withLine(line, () => mapRowValuesToPrimitives(values))
    emitObjectFromFields(reader, header.fields!, primitives)

    rowCount++
  }

  if (options.strict) {
    assertExpectedCount(rowCount, header.length, 'tabular rows', lastRowLine)
    validateNoBlankLinesInRange(startLine, endLine, reader.scanState.blankLines, 'tabular array')
    validateNoExtraTabularRows(yield* peekLine(reader), rowDepth, header)
  }
}

function* decodeListArray(
  header: ArrayHeaderInfo,
  reader: LineReader,
  baseDepth: Depth,
  options: DecoderContext,
  headerLine: ParsedLine,
): LineRule {
  const itemDepth = yield* scopeContentDepth(reader, baseDepth, options.strict)
  let itemCount = 0
  let startLine: number | undefined
  let endLine: number | undefined
  let lastItemLine: ParsedLine = headerLine

  // Only strict stops at N, leaving the surplus to `validateNoExtraListItems`; non-strict reads on so [N] never truncates.
  while (!options.strict || itemCount < header.length) {
    const line = yield* peekLine(reader)
    if (!line || line.depth <= baseDepth) {
      break
    }

    if (line.depth !== itemDepth) {
      throw overIndentedLineError(line, itemDepth)
    }

    const isListItem =
      line.content.startsWith(LIST_ITEM_PREFIX) || line.content === LIST_ITEM_MARKER
    if (!isListItem) {
      break
    }

    if (startLine === undefined) {
      startLine = line.lineNumber
    }
    endLine = line.lineNumber
    lastItemLine = line

    yield* decodeListItem(reader, itemDepth, options)

    const lastConsumedLine = reader.lastLine
    if (lastConsumedLine) {
      endLine = lastConsumedLine.lineNumber
      lastItemLine = lastConsumedLine
    }

    itemCount++
  }

  if (options.strict) {
    assertExpectedCount(itemCount, header.length, 'list-form items', lastItemLine)
    validateNoBlankLinesInRange(startLine, endLine, reader.scanState.blankLines, 'list-form array')
    validateNoExtraListItems(yield* peekLine(reader), itemDepth, header.length)
  }
}

function* decodeListItem(reader: LineReader, baseDepth: Depth, options: DecoderContext): LineRule {
  const line = readLine(reader)
  if (!line) {
    throw new ReferenceError('Expected list item')
  }

  let afterHyphen: string

  if (line.content === LIST_ITEM_MARKER) {
    emit(reader, { type: 'startObject' })
    emit(reader, { type: 'endObject' })
    return
  } else if (line.content.startsWith(LIST_ITEM_PREFIX)) {
    // "-" may be followed by several spaces, so `-   [2]: x` reads like `-   a: 1`.
    afterHyphen = line.content.slice(LIST_ITEM_PREFIX.length).replace(/^ +/, '')
  } else {
    throw new ToonDecodeError(`Expected list item to start with "${LIST_ITEM_PREFIX}"`, {
      line: line.lineNumber,
      source: line.raw,
    })
  }

  if (!trimSpaces(afterHyphen)) {
    emit(reader, { type: 'startObject' })
    emit(reader, { type: 'endObject' })
    return
  }

  if (trimSpaces(afterHyphen) === '[]') {
    emit(reader, { type: 'startArray', length: 0 })
    emit(reader, { type: 'endArray' })
    return
  }

  const itemLine: ParsedLine = { ...line, content: afterHyphen }

  if (isArrayHeaderContent(afterHyphen)) {
    const arrayHeader = withLine(itemLine, () =>
      resolveArrayHeader(parseArrayHeaderLine(afterHyphen, DEFAULT_DELIMITER), options.strict),
    )
    if (arrayHeader) {
      // There is no keyless keyed or fields-bearing list-item form.
      if (arrayHeader.header.keyed || arrayHeader.header.fields !== undefined) {
        throw arrayHeader.header.keyed
          ? keylessKeyedError(itemLine)
          : keylessFieldsHeaderError(itemLine)
      }
      yield* decodeArrayFromHeader(
        arrayHeader.header,
        arrayHeader.inlineValues,
        reader,
        baseDepth,
        options,
        itemLine,
      )
      return
    }
  }

  const headerInfo = withLine(itemLine, () =>
    resolveArrayHeader(parseArrayHeaderLine(afterHyphen, DEFAULT_DELIMITER), options.strict),
  )
  if (headerInfo && headerInfo.header.key !== undefined && headerInfo.header.fields !== undefined) {
    const header = headerInfo.header
    const seenKeys = options.strict ? new Set<string>([header.key!]) : undefined
    emit(reader, { type: 'startObject' })
    emit(reader, { type: 'key', key: header.key! })

    // Use `baseDepth + 1` for the array so rows are at `baseDepth + 2`.
    yield* decodeArrayFromHeader(
      header,
      headerInfo.inlineValues,
      reader,
      baseDepth + 1,
      options,
      itemLine,
    )

    yield* followSiblingFields(reader, baseDepth + 1, options, seenKeys)

    emit(reader, { type: 'endObject' })
    return
  }

  if (isKeyValueContent(afterHyphen)) {
    const seenKeys = options.strict ? new Set<string>() : undefined
    emit(reader, { type: 'startObject' })
    yield* decodeKeyValue(itemLine, reader, baseDepth + 1, options, seenKeys)

    yield* followSiblingFields(reader, baseDepth + 1, options, seenKeys)

    emit(reader, { type: 'endObject' })
    return
  }

  emit(reader, {
    type: 'primitive',
    value: withLine(itemLine, () => parsePrimitiveToken(afterHyphen)),
  })
}

function* followSiblingFields(
  reader: LineReader,
  followDepth: Depth,
  options: DecoderContext,
  seenKeys?: Set<string>,
): LineRule {
  while (true) {
    const nextLine = yield* peekLine(reader)
    if (!nextLine || nextLine.depth < followDepth) {
      break
    }

    if (nextLine.depth !== followDepth) {
      throw overIndentedLineError(nextLine, followDepth)
    }

    // A hyphen marks a list item only at item depth, so a `- ` line here is a further field.
    readLine(reader)
    yield* decodeKeyValue(nextLine, reader, followDepth, options, seenKeys)
  }
}

// #endregion

// #region Shared decoder helpers

// Keeps the detection/parse split free of error decisions. The bare
// SyntaxError is deliberate: the caller's `withLine` wrapper enriches it into a
// `ToonDecodeError` with a `cause`, matching the direct-throw path.
function resolveArrayHeader(
  result: ArrayHeaderParseResult,
  strict: boolean,
): { header: ArrayHeaderInfo; inlineValues?: string } | undefined {
  if (result.kind === 'notHeader') {
    return undefined
  }

  if (result.kind === 'invalid') {
    throw new SyntaxError(result.reason)
  }

  // A valid header may still carry a strict-only violation that non-strict resolves via LWW.
  if (strict && result.strictError !== undefined) {
    throw new SyntaxError(result.strictError)
  }

  return { header: result.header, inlineValues: result.inlineValues }
}

function emitObjectFromFields(
  reader: LineReader,
  fields: readonly FieldNode[],
  primitives: readonly JsonPrimitive[],
): void {
  let cellIndex = 0

  function emitFieldGroup(nodes: readonly FieldNode[]): void {
    emit(reader, { type: 'startObject' })
    for (const node of nodes) {
      emit(reader, { type: 'key', key: node.name })
      if (node.children) {
        emitFieldGroup(node.children)
      } else {
        emit(reader, { type: 'primitive', value: primitives[cellIndex++]! })
      }
    }

    emit(reader, { type: 'endObject' })
  }

  emitFieldGroup(fields)
}

// #endregion
