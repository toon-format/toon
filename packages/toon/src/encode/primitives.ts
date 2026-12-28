import type { FieldNode, JsonObject } from '../types.ts'
import type { EncodablePrimitive } from './raw-string.ts'
import { COMMA, DEFAULT_DELIMITER, DOUBLE_QUOTE, NULL_LITERAL } from '../constants.ts'
import { escapeString } from '../shared/string-utils.ts'
import { isSafeUnquoted, isValidUnquotedKey } from '../shared/validation.ts'
import { isRawString } from './raw-string.ts'

// #region Primitive encoding

export function encodePrimitive(value: EncodablePrimitive, delimiter?: string): string {
  if (typeof value === 'string') {
    return encodeStringLiteral(value, delimiter)
  }

  if (value === null) {
    return NULL_LITERAL
  }

  return isRawString(value) ? value.value : String(value)
}

export function encodeStringLiteral(value: string, delimiter: string = DEFAULT_DELIMITER): string {
  if (isSafeUnquoted(value, delimiter)) {
    return value
  }

  return `${DOUBLE_QUOTE}${escapeString(value)}${DOUBLE_QUOTE}`
}

// #endregion

// #region Key encoding

export function encodeKey(key: string): string {
  if (isValidUnquotedKey(key)) {
    return key
  }

  return `${DOUBLE_QUOTE}${escapeString(key)}${DOUBLE_QUOTE}`
}

// #endregion

// #region Value joining

export function encodeAndJoinPrimitives(
  values: readonly EncodablePrimitive[],
  delimiter: string = DEFAULT_DELIMITER,
): string {
  let joined = ''
  for (let index = 0; index < values.length; index++) {
    if (index > 0) joined += delimiter
    joined += encodePrimitive(values[index]!, delimiter)
  }
  return joined
}

/** Encodes one table row, reading its cells in the field order `extractTabularFields` produced. */
export function encodeRow(
  row: JsonObject,
  fields: readonly FieldNode[],
  delimiter: string,
): string {
  let encodedRow = ''
  for (let index = 0; index < fields.length; index++) {
    const field = fields[index]!
    const value = row[field.name]
    if (index > 0) encodedRow += delimiter
    encodedRow += field.children
      ? encodeRow(value as JsonObject, field.children, delimiter)
      : encodePrimitive(value as EncodablePrimitive, delimiter)
  }
  return encodedRow
}

// #endregion

// #region Header formatters

export function formatHeader(
  length: number,
  options?: {
    key?: string
    fields?: readonly FieldNode[]
    delimiter?: string
    /** Keyed tabular header: emit the colon marker after the length. */
    keyed?: boolean
  },
): string {
  const key = options?.key
  const fields = options?.fields
  const delimiter = options?.delimiter ?? COMMA

  let header = ''

  if (key != null) {
    header += encodeKey(key)
  }

  header += `[${length}${options?.keyed ? ':' : ''}${delimiter !== DEFAULT_DELIMITER ? delimiter : ''}]`

  if (fields) {
    header += `{${formatFieldSegment(fields, delimiter)}}`
  }

  header += ':'

  return header
}

function formatFieldSegment(fields: readonly FieldNode[], delimiter: string): string {
  return fields
    .map(
      (field) =>
        encodeKey(field.name) +
        (field.children ? `{${formatFieldSegment(field.children, delimiter)}}` : ''),
    )
    .join(delimiter)
}

// #endregion
