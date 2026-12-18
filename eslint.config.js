import eslint from '@eslint/js';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: [
      '**/dist/**',
      '**/.next/**',
      '**/.astro/**',
      '**/coverage/**',
      '**/target/**',
      '**/release-bundles/**',
      '**/src-tauri/gen/**',
      'crates/studio-core/assets/live-preview-bridge.ts',
      '**/node_modules/**',
      '.srijika/**',
      'playwright-report/**',
      'test-results/**',
      'tests/e2e/**/*.mjs',
      'packages/mcp-server/scripts/**',
      'plugins/srijika-studio/mcp-server/**',
      'plugins/srijika-studio/scripts/**',
      'eslint.config.js',
    ],
  },
  eslint.configs.recommended,
  ...tseslint.configs.recommendedTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        projectService: {
          allowDefaultProject: [
            'apps/payload-next-reference/scripts/*.mjs',
            'apps/payload-next-reference/src/srijika/*.cjs',
            'apps/studio/scripts/*.mjs',
            'packages/create-srijika/bin/*.mjs',
            'packages/create-srijika/test/*.mjs',
          ],
        },
        tsconfigRootDir: import.meta.dirname,
      },
    },
    plugins: {
      'react-hooks': reactHooks,
      'react-refresh': reactRefresh,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      'react-refresh/only-export-components': 'off',
      '@typescript-eslint/consistent-type-imports': 'error',
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-floating-promises': 'error',
    },
  },
  {
    files: [
      'examples/node-http/*.ts',
      'examples/file-provider/*.ts',
      'examples/job-queue/*.ts',
      'examples/python-gateway/**/*.ts',
      'examples/restaurant-pilot/**/*.{ts,mts}',
      'examples/backend-bench/*.ts',
      'examples/rust-postgres/release/*.ts',
      'examples/go-postgres/release/*.ts',
    ],
    languageOptions: {
      parserOptions: {
        projectService: false,
        project: './packages/developer-engine/tsconfig.json',
      },
    },
  },
  { files: ['**/*.config.{ts,mts}'], rules: { '@typescript-eslint/no-unsafe-assignment': 'off' } },
  {
    files: ['tests/e2e/**/*.ts'],
    rules: {
      '@typescript-eslint/no-unsafe-call': 'off',
      '@typescript-eslint/no-unsafe-member-access': 'off',
    },
  },
  {
    files: [
      'apps/payload-next-reference/deploy/*.mjs',
      'apps/payload-next-reference/scripts/*.mjs',
      'apps/payload-next-reference/test/*.mjs',
      'apps/studio/scripts/*.mjs',
      'packages/create-srijika/**/*.mjs',
      'scripts/*.mjs',
    ],
    languageOptions: {
      globals: {
        clearTimeout: 'readonly',
        console: 'readonly',
        fetch: 'readonly',
        process: 'readonly',
        setTimeout: 'readonly',
      },
    },
    rules: {
      '@typescript-eslint/no-floating-promises': 'off',
      '@typescript-eslint/no-unsafe-argument': 'off',
      '@typescript-eslint/no-unsafe-assignment': 'off',
      '@typescript-eslint/no-unsafe-call': 'off',
      '@typescript-eslint/no-unsafe-member-access': 'off',
      '@typescript-eslint/no-unsafe-return': 'off',
    },
  },
  {
    files: ['apps/payload-next-reference/src/srijika/*.cjs'],
    languageOptions: {
      globals: {
        module: 'readonly',
        process: 'readonly',
        require: 'readonly',
      },
    },
    rules: {
      '@typescript-eslint/no-require-imports': 'off',
      '@typescript-eslint/no-unsafe-argument': 'off',
      '@typescript-eslint/no-unsafe-assignment': 'off',
      '@typescript-eslint/no-unsafe-call': 'off',
      '@typescript-eslint/no-unsafe-member-access': 'off',
      '@typescript-eslint/no-unsafe-return': 'off',
    },
  },
);
