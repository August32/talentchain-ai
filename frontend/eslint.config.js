import js from '@eslint/js';
import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';
import tseslint from 'typescript-eslint';

const HEX_COLOR_RE =
  /(?:^|[\s:;,('"[\]])#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})(?![0-9a-fA-F_-])/;
const FUNC_COLOR_RE = /\b(?:rgb|rgba|hsl|hsla|oklch)\s*\(/i;
const BANNED_AI_SLOP_CLASS_RE =
  /\b(?:bg|text|border|ring|from|to|via)-(?:indigo|purple|violet|fuchsia|pink)-\d{2,3}\b/;

/**
 * Norms-as-Code 硬校验插件 (对齐 DESIGN.md & 06 T-03):
 * 严禁在前端 TS/TSX 组件与页面中硬编码 Hex/RGB/HSL 色值或使用紫粉渐变 AI 模板类，
 * 所有色彩必须引用 frontend/src/styles/tokens.css 语义变量或语义类。
 */
const talentchainDesignPlugin = {
  rules: {
    'no-hardcoded-colors': {
      meta: {
        type: 'problem',
        docs: {
          description:
            '禁止在组件或页面中硬编码 Hex/RGB/HSL 色值或使用 AI 默认紫粉调色板，请改用 tokens.css 语义变量',
        },
        schema: [],
      },
      create(context) {
        function checkText(node, rawText) {
          if (typeof rawText !== 'string' || !rawText) {
            return;
          }
          if (HEX_COLOR_RE.test(rawText) || FUNC_COLOR_RE.test(rawText)) {
            context.report({
              node,
              message:
                '禁止硬编码色值 ({{value}})。请统一使用 tokens.css 语义变量（如 bg-canvas / bg-surface / text-primary / bg-accent 或 readCssToken）。',
              data: { value: rawText.slice(0, 48) },
            });
            return;
          }
          if (BANNED_AI_SLOP_CLASS_RE.test(rawText)) {
            context.report({
              node,
              message:
                '禁止使用 AI 模板默认紫粉调色板类 ({{value}})，请遵循 DESIGN.md 雅致暖灰深蓝风语义令牌。',
              data: { value: rawText.slice(0, 48) },
            });
          }
        }

        return {
          Literal(node) {
            if (typeof node.value === 'string') {
              checkText(node, node.value);
            }
          },
          TemplateElement(node) {
            if (node.value && typeof node.value.raw === 'string') {
              checkText(node, node.value.raw);
            }
          },
        };
      },
    },
  },
};

export default tseslint.config(
  { ignores: ['dist', 'node_modules'] },
  {
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    files: ['**/*.{ts,tsx}'],
    languageOptions: {
      ecmaVersion: 2022,
      globals: globals.browser,
    },
    plugins: {
      'react-hooks': reactHooks,
      'react-refresh': reactRefresh,
      talentchain: talentchainDesignPlugin,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      'react-refresh/only-export-components': [
        'warn',
        { allowConstantExport: true },
      ],
      'talentchain/no-hardcoded-colors': 'error',
    },
  },
);
