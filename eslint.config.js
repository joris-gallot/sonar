import antfu from '@antfu/eslint-config'

export default antfu(
  {
    vue: true,
    typescript: true,
    ignores: ['**/dist/**', '**/node_modules/**'],
  },
  {
    rules: {
      // v10 default: splits every non-trivial ternary and inline list item over several lines.
      'antfu/reasonable-newline': 'off',
    },
  },
)
