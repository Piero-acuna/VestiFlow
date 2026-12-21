import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import { defineConfig, globalIgnores } from 'eslint/config'

export default defineConfig([
  globalIgnores(['dist']),
  {
    files: ['**/*.{js,jsx}'],
    extends: [
      js.configs.recommended,
      reactHooks.configs.flat.recommended,
      reactRefresh.configs.vite,
    ],
    languageOptions: {
      ecmaVersion: 2020,
      globals: globals.browser,
      parserOptions: {
        ecmaVersion: 'latest',
        ecmaFeatures: { jsx: true },
        sourceType: 'module',
      },
    },
    plugins: {
      local: {
        rules: {
          // JSX usa el componente por nombre, incluso en <Menu.Item />.
          'jsx-uses-vars': {
            create(context) {
              return {
                JSXOpeningElement(node) {
                  let tag = node.name
                  const member = tag.type === 'JSXMemberExpression'
                  while (tag.object) tag = tag.object
                  if (tag.type === 'JSXIdentifier' && (member || !/^[a-z]/.test(tag.name))) {
                    context.sourceCode.markVariableAsUsed(tag.name, node)
                  }
                },
              }
            },
          },
        },
      },
    },
    rules: {
      'local/jsx-uses-vars': 'error',
      'no-unused-vars': ['error', {
        varsIgnorePattern: '^(React$|_)',
        // convención ya usada en el código: nombre con "_" al inicio =
        // parámetro/callback intencionalmente ignorado (ej. callbacks de
        // terceros con firma fija, o el binding de un catch que no se usa).
        argsIgnorePattern: '^_',
        caughtErrorsIgnorePattern: '^_',
      }],
      // catch (_) {} vacío es intencional en un par de puntos (ignorar un
      // error de limpieza que no afecta el flujo) — no un olvido.
      'no-empty': ['error', { allowEmptyCatch: true }],
    },
  },
  {
    // api/ (funciones serverless de Vercel) y scripts/ (migraciones que se
    // corren con `node`) son código Node.js, no de navegador — usan
    // globals como `process` y `Buffer` que no existen en el browser.
    files: ['api/**/*.{js,jsx}', 'scripts/**/*.{js,jsx}'],
    languageOptions: {
      globals: globals.node,
    },
  },
])
