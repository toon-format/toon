import type {
  Depth,
  FieldNode,
  JsonArray,
  JsonObject,
  JsonValue,
  ResolvedEncodeOptions,
} from '../types.ts'
import type { EncodablePrimitive } from './raw-string.ts'
import { BYTE_ORDER_MARK, DOUBLE_QUOTE, LIST_ITEM_MARKER, LIST_ITEM_PREFIX } from '../constants.ts'
import { escapeString } from '../shared/string-utils.ts'
import {
  isArrayOfObjects,
  isArrayOfPrimitives,
  isEncodablePrimitive,
  isJsonArray,
  isJsonObject,
} from './normalize.ts'
import {
  encodeAndJoinPrimitives,
  encodeKey,
  encodePrimitive,
  encodeRow,
  formatHeader,
} from './primitives.ts'
import { extractKeyedTabularFields, extractTabularFields } from './tabular.ts'

/**
 * One loop over the children of a container.
 *
 * Loops wait on a stack instead of nesting generators, so a line costs the same at
 * any depth, and lines can still be produced one step at a time.
 */
interface PendingLoop {
  index: number
  readonly count: number
  readonly encodeChild: (index: number) => void
}

interface EncodeState {
  readonly options: ResolvedEncodeOptions
  /** Lines produced so far and not taken yet. */
  readonly lines: string[]
  /** Unfinished loops, the innermost one last. */
  readonly pendingLoops: PendingLoop[]
  /** Indentation by depth. */
  readonly indentations: string[]
}

// #region Encode normalized JsonValue

export function encodeJsonValue(value: JsonValue, options: ResolvedEncodeOptions): string {
  const state = startEncoding(value, options)
  while (encodeNextChild(state));

  return state.lines.join('\n')
}

export function* encodeJsonValueLines(
  value: JsonValue,
  options: ResolvedEncodeOptions,
): Generator<string> {
  const state = startEncoding(value, options)
  const { lines } = state

  do {
    for (let index = 0; index < lines.length; index++) {
      yield lines[index]!
    }
    lines.length = 0
  } while (encodeNextChild(state))
}

function startEncoding(value: JsonValue, options: ResolvedEncodeOptions): EncodeState {
  const state: EncodeState = { options, lines: [], pendingLoops: [], indentations: [] }

  if (isEncodablePrimitive(value)) {
    // Unquoted, a leading U+FEFF would be read as the document's byte-order mark and stripped on decode.
    const encodedPrimitive =
      typeof value === 'string' && value.startsWith(BYTE_ORDER_MARK)
        ? `${DOUBLE_QUOTE}${escapeString(value)}${DOUBLE_QUOTE}`
        : encodePrimitive(value, options.delimiter)

    if (encodedPrimitive !== '') state.lines.push(encodedPrimitive)
  } else if (isJsonArray(value)) {
    encodeArray(undefined, value, 0, state)
  } else if (isJsonObject(value)) {
    const keyedFields = extractKeyedTabularFields(value)
    if (keyedFields) {
      encodeKeyedObject(undefined, value, keyedFields, 0, state)
    } else {
      encodeObjectEntries(value, 0, state)
    }
  }

  return state
}

/** Schedules a loop that runs before any loop scheduled earlier. */
function encodeChildren(
  count: number,
  state: EncodeState,
  encodeChild: (index: number) => void,
): void {
  if (count > 0) state.pendingLoops.push({ index: 0, count, encodeChild })
}

/** Runs one step of the innermost loop, or returns false when none is left. */
function encodeNextChild({ pendingLoops }: EncodeState): boolean {
  const loop = pendingLoops.at(-1)
  if (!loop) return false

  const index = loop.index++
  if (loop.index === loop.count) pendingLoops.pop()
  loop.encodeChild(index)

  return true
}

// #endregion

// #region Object encoding

function encodeObjectEntries(
  value: JsonObject,
  depth: Depth,
  state: EncodeState,
  firstEntry = 0,
): void {
  const keys = Object.keys(value)
  encodeChildren(keys.length - firstEntry, state, (index) => {
    const key = keys[firstEntry + index]!
    encodeKeyValuePair(key, value[key]!, depth, state)
  })
}

function encodeKeyValuePair(key: string, value: JsonValue, depth: Depth, state: EncodeState): void {
  if (isEncodablePrimitive(value)) {
    pushLine(depth, `${encodeKey(key)}: ${encodePrimitive(value, state.options.delimiter)}`, state)
  } else if (isJsonArray(value)) {
    encodeArray(key, value, depth, state)
  } else if (isJsonObject(value)) {
    const keyedFields = extractKeyedTabularFields(value)
    if (keyedFields) {
      encodeKeyedObject(key, value, keyedFields, depth, state)
      return
    }

    pushLine(depth, `${encodeKey(key)}:`, state)
    encodeObjectEntries(value, depth + 1, state)
  }
}

// #endregion

// #region Keyed tabular objects

function encodeKeyedObject(
  key: string | undefined,
  value: JsonObject,
  fields: readonly FieldNode[],
  depth: Depth,
  state: EncodeState,
): void {
  const entryKeys = Object.keys(value)
  const header = formatHeader(entryKeys.length, {
    key,
    fields,
    delimiter: state.options.delimiter,
    keyed: true,
  })
  pushLine(depth, header, state)
  encodeKeyedEntryRows(entryKeys, value, fields, depth + 1, state)
}

function encodeKeyedEntryRows(
  entryKeys: readonly string[],
  value: JsonObject,
  fields: readonly FieldNode[],
  depth: Depth,
  state: EncodeState,
): void {
  encodeChildren(entryKeys.length, state, (index) => {
    const entryKey = entryKeys[index]!
    const row = encodeRow(value[entryKey] as JsonObject, fields, state.options.delimiter)
    pushLine(depth, `${encodeKey(entryKey)}: ${row}`, state)
  })
}

// #endregion

// #region Array encoding

function encodeArray(
  key: string | undefined,
  value: JsonArray,
  depth: Depth,
  state: EncodeState,
): void {
  if (value.length === 0) {
    pushLine(depth, key != null ? `${encodeKey(key)}: []` : '[]', state)
    return
  }

  const { delimiter } = state.options

  if (isArrayOfPrimitives(value)) {
    pushLine(depth, encodeInlineArray(value, delimiter, key), state)
    return
  }

  if (isArrayOfObjects(value)) {
    const fields = extractTabularFields(value)
    if (fields) {
      pushLine(depth, formatHeader(value.length, { key, fields, delimiter }), state)
      encodeTabularRows(value, fields, depth + 1, state)
      return
    }
  }

  pushLine(depth, formatHeader(value.length, { key, delimiter }), state)
  encodeListItems(value, depth + 1, state)
}

function encodeInlineArray(
  values: readonly EncodablePrimitive[],
  delimiter: string,
  prefix?: string,
): string {
  const header = formatHeader(values.length, { key: prefix, delimiter })
  if (values.length === 0) return header

  return `${header} ${encodeAndJoinPrimitives(values, delimiter)}`
}

function encodeTabularRows(
  rows: readonly JsonObject[],
  fields: readonly FieldNode[],
  depth: Depth,
  state: EncodeState,
): void {
  encodeChildren(rows.length, state, (index) => {
    pushLine(depth, encodeRow(rows[index]!, fields, state.options.delimiter), state)
  })
}

// #endregion

// #region List items

function encodeListItems(items: readonly JsonValue[], depth: Depth, state: EncodeState): void {
  encodeChildren(items.length, state, (index) => encodeListItem(items[index]!, depth, state))
}

function encodeListItem(value: JsonValue, depth: Depth, state: EncodeState): void {
  const { delimiter } = state.options

  if (isEncodablePrimitive(value)) {
    pushListItem(depth, encodePrimitive(value, delimiter), state)
  } else if (isJsonArray(value)) {
    if (isArrayOfPrimitives(value)) {
      pushListItem(depth, encodeInlineArray(value, delimiter), state)
    } else {
      pushListItem(depth, formatHeader(value.length, { delimiter }), state)
      encodeListItems(value, depth + 1, state)
    }
  } else if (isJsonObject(value)) {
    encodeObjectAsListItem(value, depth, state)
  }
}

function encodeObjectAsListItem(obj: JsonObject, depth: Depth, state: EncodeState): void {
  const firstKey = Object.keys(obj)[0]
  if (firstKey === undefined) {
    pushLine(depth, LIST_ITEM_MARKER, state)
    return
  }

  const firstValue = obj[firstKey]!
  const { delimiter } = state.options

  // Scheduled first, so that it runs after the first value's own children.
  encodeObjectEntries(obj, depth + 1, state, 1)

  if (isEncodablePrimitive(firstValue)) {
    pushListItem(depth, `${encodeKey(firstKey)}: ${encodePrimitive(firstValue, delimiter)}`, state)
  } else if (isJsonArray(firstValue)) {
    encodeArrayAsFirstField(firstKey, firstValue, depth, state)
  } else if (isJsonObject(firstValue)) {
    const fields = extractKeyedTabularFields(firstValue)
    if (fields) {
      const entryKeys = Object.keys(firstValue)
      const header = formatHeader(entryKeys.length, {
        key: firstKey,
        fields,
        delimiter,
        keyed: true,
      })
      pushListItem(depth, header, state)
      encodeKeyedEntryRows(entryKeys, firstValue, fields, depth + 2, state)
      return
    }

    pushListItem(depth, `${encodeKey(firstKey)}:`, state)
    encodeObjectEntries(firstValue, depth + 2, state)
  }
}

function encodeArrayAsFirstField(
  key: string,
  value: JsonArray,
  depth: Depth,
  state: EncodeState,
): void {
  const { delimiter } = state.options

  if (value.length === 0) {
    pushListItem(depth, `${encodeKey(key)}: []`, state)
    return
  }

  if (isArrayOfPrimitives(value)) {
    pushListItem(depth, encodeInlineArray(value, delimiter, key), state)
    return
  }

  if (isArrayOfObjects(value)) {
    const fields = extractTabularFields(value)
    if (fields) {
      pushListItem(depth, formatHeader(value.length, { key, fields, delimiter }), state)
      encodeTabularRows(value, fields, depth + 2, state)
      return
    }
  }

  pushListItem(depth, formatHeader(value.length, { key, delimiter }), state)
  encodeListItems(value, depth + 2, state)
}

// #endregion

// #region Line output

function pushLine(depth: Depth, content: string, state: EncodeState): void {
  const indentation = (state.indentations[depth] ??= ' '.repeat(state.options.indentSize * depth))
  state.lines.push(indentation + content)
}

function pushListItem(depth: Depth, content: string, state: EncodeState): void {
  pushLine(depth, LIST_ITEM_PREFIX + content, state)
}

// #endregion
