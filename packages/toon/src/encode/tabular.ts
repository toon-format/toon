import type { FieldNode, JsonObject } from '../types.ts'
import { isEmptyObject, isEncodablePrimitive, isJsonObject } from './normalize.ts'

/** Classifies rows into a tabular field list, or undefined when they are not uniformly tabular. */
export function extractTabularFields(rows: readonly JsonObject[]): FieldNode[] | undefined {
  if (rows.length === 0) return

  const firstKeys = Object.keys(rows[0]!)
  if (firstKeys.length === 0) return

  // All objects must have the same set of keys (order per object may vary).
  for (const row of rows) {
    const keys = Object.keys(row)
    if (keys.length !== firstKeys.length) {
      return
    }

    for (let index = 0; index < firstKeys.length; index++) {
      const key = firstKeys[index]!
      if (keys[index] !== key && !Object.hasOwn(row, key)) {
        return
      }
    }
  }

  const fieldNodes: FieldNode[] = []
  for (const key of firstKeys) {
    const fieldNode = classifyColumn(key, rows)
    if (!fieldNode) {
      return
    }
    fieldNodes.push(fieldNode)
  }

  return fieldNodes
}

/** Classifies an object's values as a keyed tabular field list (>=2 uniform non-empty object entries), or undefined. */
export function extractKeyedTabularFields(value: JsonObject): FieldNode[] | undefined {
  const entryValues = Object.values(value)

  if (entryValues.length < 2) {
    return
  }

  if (!entryValues.every((entryValue) => isJsonObject(entryValue) && !isEmptyObject(entryValue))) {
    return
  }

  return extractTabularFields(entryValues as JsonObject[])
}

function classifyColumn(name: string, rows: readonly JsonObject[]): FieldNode | undefined {
  if (rows.every((row) => isEncodablePrimitive(row[name]))) {
    return { name }
  }

  const values: JsonObject[] = []
  for (const row of rows) {
    const value = row[name]
    if (!isJsonObject(value) || isEmptyObject(value)) {
      return
    }
    values.push(value)
  }

  const children = extractTabularFields(values)
  if (!children) {
    return
  }

  return { name, children }
}
