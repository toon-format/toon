import { describe, expect, it } from 'vitest'
import { encode, encodeLines } from '../src/index'

describe('encodeLines', () => {
  it('yields lines without newline characters', () => {
    const value = { name: 'Alice', age: 30, city: 'Paris' }
    const lines = Array.from(encodeLines(value))

    for (const line of lines) {
      expect(line).not.toContain('\n')
    }
  })

  it('yields the same lines as encode for nested containers', () => {
    const value = {
      first: { deep: { deeper: [{ list: [{ id: 1 }, { id: 2 }], after: [[1], [{ x: 'y' }]] }] } },
      keyed: { a: { n: 1 }, b: { n: 2 } },
      last: true,
    }

    expect(Array.from(encodeLines(value))).toEqual([
      'first:',
      '  deep:',
      '    deeper[1]:',
      '      - list[2]{id}:',
      '          1',
      '          2',
      '        after[2]:',
      '          - [1]: 1',
      '          - [1]:',
      '            - x: y',
      'keyed[2:]{n}:',
      '  a: 1',
      '  b: 2',
      'last: true',
    ])
    expect(Array.from(encodeLines(value)).join('\n')).toBe(encode(value))
  })

  it('yields zero lines for empty object', () => {
    const lines = Array.from(encodeLines({}))

    expect(lines.length).toBe(0)
  })

  it('yields lines without trailing spaces', () => {
    const value = {
      user: {
        name: 'Alice',
        tags: ['a', 'b'],
        nested: {
          deep: 'value',
        },
      },
    }
    const lines = Array.from(encodeLines(value))

    for (const line of lines) {
      expect(line).not.toMatch(/\s$/)
    }
  })
})
