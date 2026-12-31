import { voidVue } from "@void/vue/plugin";
import { defineConfig, lazyPlugins } from "vite-plus";
import { configDefaults } from "vite-plus/test/config";
import { voidPlugin } from "void";
import UnoCSS from "unocss/vite";

// Vitest 5 cannot start with @cloudflare/vite-plugin. Miniflare provides D1 and
// KV to the tests.
const plugins = () =>
  process.env["VITEST"] ? [UnoCSS(), ...voidVue()] : [voidPlugin(), UnoCSS(), ...voidVue()];

// Tests under tests/bindings call D1 and KV. Files in this project share a worker without
// isolation, so the platform proxy boots once per worker instead of once per file.
// tests/support/platform.ts owns the shared boot.
const bindingTests = "tests/bindings/**/*.test.ts";

export default defineConfig({
  plugins: lazyPlugins(plugins),
  test: {
    projects: [
      {
        extends: true,
        test: {
          name: "unit",
          include: ["tests/**/*.test.ts"],
          exclude: [...configDefaults.exclude, bindingTests],
        },
      },
      {
        extends: true,
        test: {
          name: "bindings",
          include: [bindingTests],
          setupFiles: ["tests/support/platform-setup.ts"],
          isolate: false,
          // Each worker boots one workerd and serves every file it is given. The unit project
          // starts workerd too, so the two do not run at the same time.
          maxWorkers: 2,
          sequence: { groupOrder: 1 },
          // A D1 call through the proxy takes 70 to 140 ms, so the longest tests make a few hundred
          // round trips and run 5 to 10 s on a busy host. Their hooks make the same calls.
          testTimeout: 60_000,
          hookTimeout: 60_000,
        },
      },
    ],
  },
  staged: {
    "*": "vp check --fix",
  },
  fmt: {
    overrides: [{ files: ["**/*.md"], options: { printWidth: 80, proseWrap: "always" } }],
  },
  lint: {
    options: {
      typeAware: true,
      typeCheck: true,
    },
    plugins: ["unicorn", "typescript", "oxc", "vue"],
    rules: {
      "no-console": "warn",
      "typescript/consistent-type-imports": "error",
    },
    overrides: [
      {
        files: ["routes/**/*", "db/**/*", "src/**/*", "crons/**/*", "queues/**/*"],
        rules: {
          "no-console": "off",
        },
      },
      {
        files: ["pages/**/*", "routes/**/*", "crons/**/*", "queues/**/*", "src/**/*"],
        rules: {
          "no-restricted-imports": ["error", { paths: ["drizzle-orm", "drizzle-orm/sqlite-core"] }],
        },
      },
      // A later override replaces the same rule for a file, so each boundary override repeats
      // the Drizzle restriction instead of inheriting the one above.
      {
        files: ["src/client/**/*", "pages/**/*.vue"],
        rules: {
          "no-restricted-imports": [
            "error",
            {
              paths: ["drizzle-orm", "drizzle-orm/sqlite-core"],
              patterns: [
                "#src/server/**",
                "../src/server/**",
                "../../src/server/**",
                "../server/**",
                "../../server/**",
                "../../../server/**",
              ],
            },
          ],
        },
      },
      {
        files: ["src/shared/**/*"],
        rules: {
          "no-restricted-imports": [
            "error",
            {
              paths: ["drizzle-orm", "drizzle-orm/sqlite-core"],
              patterns: [
                "#src/client/**",
                "#src/server/**",
                "../server/**",
                "../client/**",
                "../../server/**",
                "../../client/**",
                "../../../server/**",
                "../../../client/**",
              ],
            },
          ],
        },
      },
      {
        files: ["src/server/**/*"],
        rules: {
          "no-restricted-imports": [
            "error",
            {
              paths: ["drizzle-orm", "drizzle-orm/sqlite-core"],
              patterns: ["#src/client/**", "../client/**", "../../client/**", "../../../client/**"],
            },
          ],
        },
      },
    ],
    ignorePatterns: [
      "scripts/**",
      ".output/**",
      ".data/**",
      ".void/**",
      ".cache/**",
      "dist/**",
      "node_modules/**",
    ],
  },
});
