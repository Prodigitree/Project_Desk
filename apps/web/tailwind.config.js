/** @type {import('tailwindcss').Config} */
export default {
  darkMode: "class",
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        desk: {
          bg: "rgb(var(--desk-bg) / <alpha-value>)",
          surface: "rgb(var(--desk-surface) / <alpha-value>)",
          surfaceMuted: "rgb(var(--desk-surface-muted) / <alpha-value>)",
          border: "rgb(var(--desk-border) / <alpha-value>)",
          ink: "rgb(var(--desk-ink) / <alpha-value>)",
          muted: "rgb(var(--desk-muted) / <alpha-value>)",
          accent: "rgb(var(--desk-accent) / <alpha-value>)",
          accentFg: "rgb(var(--desk-accent-fg) / <alpha-value>)",
        },
      },
      fontFamily: {
        sans: [
          "Inter",
          "-apple-system",
          "BlinkMacSystemFont",
          "PingFang SC",
          "Hiragino Sans GB",
          "Microsoft YaHei",
          "sans-serif",
        ],
      },
    },
  },
  plugins: [],
};
