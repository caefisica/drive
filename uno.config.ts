import {
  defineConfig,
  presetIcons,
  presetTypography,
  presetWind4,
  transformerVariantGroup,
} from "unocss";

export default defineConfig({
  presets: [
    // Dark is the default theme; `data-theme="light"` on the root turns it off (src/client/styles/app.css).
    presetWind4({
      dark: { dark: ':root:not([data-theme="light"])', light: ':root[data-theme="light"]' },
    }),
    presetIcons({
      extraProperties: {
        display: "inline-block",
        "forced-color-adjust": "preserve-parent-color",
      },
      warn: true,
      scale: 1.2,
    }),
    presetTypography(),
  ],
  transformers: [transformerVariantGroup()],
  theme: {
    font: {
      mono: "'IBM Plex Mono', ui-monospace, SFMono-Regular, Menlo, monospace",
      sans: "'IBM Plex Sans', 'Inter', 'Segoe UI', system-ui, sans-serif",
    },
    colors: {
      bg: {
        DEFAULT: "var(--bg)",
        subtle: "var(--bg-subtle)",
        muted: "var(--bg-muted)",
        elevated: "var(--bg-elevated)",
      },
      fg: {
        DEFAULT: "var(--fg)",
        muted: "var(--fg-muted)",
        subtle: "var(--fg-subtle)",
      },
      border: {
        DEFAULT: "var(--border)",
        hover: "var(--border-hover)",
      },
      accent: {
        DEFAULT: "var(--accent)",
      },
    },
  },
});
