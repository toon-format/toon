import type { ConfigNames, TypedFlatConfigItem } from '@antfu/eslint-config'
import type { FlatConfigComposer } from 'eslint-flat-config-utils'
import antfu from '@antfu/eslint-config'

const config: FlatConfigComposer<TypedFlatConfigItem, ConfigNames> = antfu({
  stylistic: false,
  vue: true,
  rules: {
    // Ignore rules clashing with Oxfmt
    'unicorn/number-literal-case': 'off',
    'vue/html-closing-bracket-newline': 'off',
    'vue/html-indent': 'off',
    'vue/html-quotes': 'off',
    'vue/html-self-closing': 'off',
    'vue/multiline-html-element-content-newline': 'off',
    'vue/singleline-html-element-content-newline': 'off',

    'no-cond-assign': 'off',
    'jsdoc/multiline-blocks': [
      'error',
      {
        noMultilineBlocks: true,
        minimumLengthForMultiline: 100,
      },
    ],
  },
}).append({
  files: ['**/README.md', 'SPEC.md', '**/benchmarks/**/*', '**/docs/**/*'],
  rules: {
    'markdown/no-missing-link-fragments': 'off',
    'markdown/fenced-code-language': 'off',
    'markdown/heading-increment': 'off',
    'import/no-duplicates': 'off',
  },
})

export default config
