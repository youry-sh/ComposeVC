/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  theme: {
    extend: {
      colors: {
        // Unified warm-gray theme (#161615): cool/accent Tailwind palettes remapped to gray.
        zinc: { 50: "#eeeeed", 100: "#e9e9e8", 200: "#dddddc", 300: "#d1d1d0", 400: "#a2a2a1", 500: "#727271", 600: "#525251", 700: "#393938", 800: "#232322", 900: "#161615", 950: "#131312" },
        gray: { 50: "#eeeeed", 100: "#e9e9e8", 200: "#dddddc", 300: "#d1d1d0", 400: "#a2a2a1", 500: "#727271", 600: "#525251", 700: "#393938", 800: "#232322", 900: "#161615", 950: "#131312" },
        slate: { 50: "#eeeeed", 100: "#e9e9e8", 200: "#dddddc", 300: "#d1d1d0", 400: "#a2a2a1", 500: "#727271", 600: "#525251", 700: "#393938", 800: "#232322", 900: "#161615", 950: "#131312" },
        neutral: { 50: "#eeeeed", 100: "#e9e9e8", 200: "#dddddc", 300: "#d1d1d0", 400: "#a2a2a1", 500: "#727271", 600: "#525251", 700: "#393938", 800: "#232322", 900: "#161615", 950: "#131312" },
        sky: { 50: "#ececeb", 100: "#e6e6e5", 200: "#dbdbda", 300: "#cccccb", 400: "#b9b9b8", 500: "#a0a09f", 600: "#828281", 700: "#646463", 800: "#464645", 900: "#282827", 950: "#1b1b1a" },
        blue: { 50: "#ececeb", 100: "#e6e6e5", 200: "#dbdbda", 300: "#cccccb", 400: "#b9b9b8", 500: "#a0a09f", 600: "#828281", 700: "#646463", 800: "#464645", 900: "#282827", 950: "#1b1b1a" },
        emerald: { 50: "#ececeb", 100: "#e6e6e5", 200: "#dbdbda", 300: "#cccccb", 400: "#b9b9b8", 500: "#a0a09f", 600: "#828281", 700: "#646463", 800: "#464645", 900: "#282827", 950: "#1b1b1a" },
        green: { 50: "#ececeb", 100: "#e6e6e5", 200: "#dbdbda", 300: "#cccccb", 400: "#b9b9b8", 500: "#a0a09f", 600: "#828281", 700: "#646463", 800: "#464645", 900: "#282827", 950: "#1b1b1a" },
        indigo: { 50: "#ececeb", 100: "#e6e6e5", 200: "#dbdbda", 300: "#cccccb", 400: "#b9b9b8", 500: "#a0a09f", 600: "#828281", 700: "#646463", 800: "#464645", 900: "#282827", 950: "#1b1b1a" },
        violet: { 50: "#ececeb", 100: "#e6e6e5", 200: "#dbdbda", 300: "#cccccb", 400: "#b9b9b8", 500: "#a0a09f", 600: "#828281", 700: "#646463", 800: "#464645", 900: "#282827", 950: "#1b1b1a" },
        purple: { 50: "#ececeb", 100: "#e6e6e5", 200: "#dbdbda", 300: "#cccccb", 400: "#b9b9b8", 500: "#a0a09f", 600: "#828281", 700: "#646463", 800: "#464645", 900: "#282827", 950: "#1b1b1a" },
        ink: {
          0: "var(--ink-0)",
          50: "var(--ink-50)",
          100: "var(--ink-100)",
          150: "var(--ink-150)",
          200: "var(--ink-200)",
          250: "var(--ink-250)",
          300: "var(--ink-300)",
          400: "var(--ink-400)",
          500: "var(--ink-500)",
          600: "var(--ink-600)",
          700: "var(--ink-700)",
          800: "var(--ink-800)",
          900: "var(--ink-900)",
          950: "var(--ink-950)",
        },
        accent: {
          DEFAULT: "var(--accent)",
          // Soft link/focus only — not a brand fill. Prefer ink primaries for CTAs.
          blue: "var(--accent-soft)",
          fg: "var(--accent-fg)",
          hover: "var(--accent-hover)",
          muted: "var(--accent-muted)",
        },
        panel: {
          DEFAULT: "var(--panel-bg)",
          border: "var(--panel-border)",
          header: "var(--panel-header-bg)",
        },
        // Muted semantic status — themeable
        status: {
          ok: "var(--ok)",
          "ok-bg": "var(--ok-bg)",
          "ok-border": "var(--ok-border)",
          warn: "var(--warn)",
          "warn-bg": "var(--warn-bg)",
          "warn-border": "var(--warn-border)",
          err: "var(--danger)",
          "err-bg": "var(--danger-bg)",
          "err-border": "var(--danger-border)",
        },
      },
      boxShadow: {
        modal: "var(--shadow-modal)",
        menu: "var(--shadow-menu)",
      },
      fontFamily: {
        sans: ["Inter", "system-ui", "sans-serif"],
        mono: ["JetBrains Mono", "Fira Code", "monospace"],
      },
      animation: {
        "fade-in": "fadeIn 0.15s ease-out",
        "slide-in-left": "slideInLeft 0.18s ease-out",
        "logo-pop": "logoPop 0.6s cubic-bezier(0.34, 1.56, 0.64, 1)",
        "logo-glow": "logoGlow 1.3s ease-out",
        "logo-rays": "logoRays 1.3s ease-out",
      },
      keyframes: {
        fadeIn: {
          "0%": { opacity: "0" },
          "100%": { opacity: "1" },
        },
        slideInLeft: {
          "0%": { opacity: "0", transform: "translateX(-12px)" },
          "100%": { opacity: "1", transform: "translateX(0)" },
        },
        logoPop: {
          "0%": { transform: "scale(1)" },
          "35%": { transform: "scale(1.22)" },
          "60%": { transform: "scale(0.94)" },
          "100%": { transform: "scale(1)" },
        },
        logoGlow: {
          "0%": { opacity: "0", transform: "scale(0.5)" },
          "35%": { opacity: "0.9", transform: "scale(1.15)" },
          "100%": { opacity: "0", transform: "scale(1.9)" },
        },
        logoRays: {
          "0%": { opacity: "0", transform: "scale(0.4) rotate(0deg)" },
          "25%": { opacity: "1" },
          "100%": { opacity: "0", transform: "scale(1.7) rotate(50deg)" },
        },
      },
    },
  },
  plugins: [],
};
