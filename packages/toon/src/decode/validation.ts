import type { ArrayHeaderInfo, BlankLineInfo, Delimiter, Depth, ParsedLine } from '../types.ts'
import { COLON, LIST_ITEM_PREFIX } from '../constants.ts'
import { findUnquotedChar } from '../shared/string-utils.ts'
import { ToonDecodeError } from './errors.ts'

// #region Count and structure validation

export function assertExpectedCount(
  actual: number,
  expected: number,
  itemType: string,
  line: ParsedLine,
): void {
  if (actual !== expected) {
    throw new ToonDecodeError(`Expected ${expected} ${itemType}, but got ${actual}`, {
      line: line.lineNumber,
      source: line.raw,
    })
  }
}

export function validateNoExtraListItems(
  nextLine: ParsedLine | undefined,
  itemDepth: Depth,
  expectedCount: number,
): void {
  if (nextLine?.depth === itemDepth && nextLine.content.startsWith(LIST_ITEM_PREFIX)) {
    throw new ToonDecodeError(`Expected ${expectedCount} list-form items, but found more`, {
      line: nextLine.lineNumber,
      source: nextLine.raw,
    })
  }
}

export function validateNoExtraTabularRows(
  nextLine: ParsedLine | undefined,
  rowDepth: Depth,
  header: ArrayHeaderInfo,
): void {
  if (
    nextLine?.depth === rowDepth &&
    !nextLine.content.startsWith(LIST_ITEM_PREFIX) &&
    isDataRow(nextLine.content, header.delimiter)
  ) {
    throw new ToonDecodeError(`Expected ${header.length} tabular rows, but found more`, {
      line: nextLine.lineNumber,
      source: nextLine.raw,
    })
  }
}

export function validateNoBlankLinesInRange(
  startLine: number | undefined,
  endLine: number | undefined,
  blankLines: BlankLineInfo[],
  context: string,
): void {
  if (startLine === undefined || endLine === undefined) return

  // Searched from the end, because blank lines before the range would otherwise be rescanned for every array.
  let firstBlank: BlankLineInfo | undefined
  for (let i = blankLines.length - 1; i >= 0; i--) {
    const blank = blankLines[i]!
    if (blank.lineNumber <= startLine) break
    if (blank.lineNumber < endLine) firstBlank = blank
  }

  if (firstBlank) {
    throw new ToonDecodeError(`Blank lines inside ${context} are not allowed in strict mode`, {
      line: firstBlank.lineNumber,
    })
  }
}

// #endregion

// #region Row classification helpers

/** Checks if a line is a data row (vs a key-value pair) in a tabular array. */
export function isDataRow(content: string, delimiter: Delimiter): boolean {
  const colonPos = findUnquotedChar(content, COLON)
  const delimiterPos = findUnquotedChar(content, delimiter)

  if (colonPos === -1) {
    return true
  }

  if (delimiterPos !== -1 && delimiterPos < colonPos) {
    return true
  }

  return false
}

// #endregion
