import { describe, expect, it } from 'vitest'

import { parseFlags } from './lint'

describe('parseFlags', () => {
  it('splits spaces, newlines, and quoted arguments', () => {
    expect(parseFlags('--rule-concurrency 16\n--dirty\n--model "qwen/qwen4-35b-a3b"')).toEqual([
      '--rule-concurrency',
      '16',
      '--dirty',
      '--model',
      'qwen/qwen4-35b-a3b',
    ])
  })

  it('returns an empty array for blank input', () => {
    expect(parseFlags('   \n  ')).toEqual([])
  })
})
