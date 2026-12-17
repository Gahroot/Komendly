import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Separate packages with their own tooling.
    "engine/**",
    "kly/**",
    "blog-engine/**",
    "ops-coder/**",
    "packages/**",
    // Generated browser bundle.
    "public/ozzy/sdf-worker.js",
  ]),
  {
    rules: {
      // Allow intentionally unused bindings prefixed with "_" (e.g. omitting fields via destructuring).
      "@typescript-eslint/no-unused-vars": [
        "warn",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_", ignoreRestSiblings: true },
      ],
    },
  },
]);

export default eslintConfig;
