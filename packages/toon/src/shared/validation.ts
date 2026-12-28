import type { Delimiter } from '../types.ts'
import { DEFAULT_DELIMITER, DELIMITERS } from '../constants.ts'
import { isBooleanOrNullLiteral } from './literal-utils.ts'

const NUMERIC_LIKE_PATTERN = /^[+-]?\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i
const UNQUOTED_KEY_PATTERN = /^[A-Z_][\w.]*$/i

// Matches an empty string, a structural or control character anywhere, a list or comment
// marker at the start, and a space at either end. Only space and tab force quoting there,
// unlike host `trim()`, which also strips other Unicode whitespace.
// eslint-disable-next-line no-control-regex
const UNSAFE_UNQUOTED_PATTERN = /[\u0000-\u001F":[\\\]{}]|^(?:[ #-]|$)| $/

/** Narrows an arbitrary delimiter option, shared by the library and the CLI so both report it alike. */
export function assertValidDelimiter(delimiter: string): asserts delimiter is Delimiter {
  if (!(Object.values(DELIMITERS) as string[]).includes(delimiter)) {
    throw new TypeError(
      `Invalid delimiter ${JSON.stringify(delimiter)}. Valid delimiters are: comma (,), tab (\\t), pipe (|)`,
    )
  }
}

export function assertValidIndentSize(indentSize: number): void {
  if (!Number.isInteger(indentSize) || indentSize < 1) {
    throw new RangeError(`Invalid indentSize ${indentSize}. It must be an integer of at least 1`)
  }
}

/**
 * Checks if a key can be used without quotes.
 *
 * @remarks
 * Valid unquoted keys must start with a letter or underscore,
 * followed by letters, digits, underscores, or dots.
 */
export function isValidUnquotedKey(key: string): boolean {
  return UNQUOTED_KEY_PATTERN.test(key)
}

/** Determines if a string value can be safely encoded without quotes. */
export function isSafeUnquoted(value: string, delimiter: string = DEFAULT_DELIMITER): boolean {
  return (
    !UNSAFE_UNQUOTED_PATTERN.test(value) &&
    !value.includes(delimiter) &&
    !isBooleanOrNullLiteral(value) &&
    !NUMERIC_LIKE_PATTERN.test(value)
  )
}
