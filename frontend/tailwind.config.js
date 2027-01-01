/** @type {import('tailwindcss').Config} */
module.exports = {
  content: [
    "./app/**/*.{js,jsx,ts,tsx}",
    "./components/**/*.{js,jsx,ts,tsx}"
  ],
  darkMode: "class", // 👈 ADD THIS LINE
  presets: [require("nativewind/preset")],
  theme: {
    extend: {
      // Keep in step with PALETTE in context/AuthContext.tsx.
      colors: {
        brand: { DEFAULT: '#1D4DFF', dark: '#1638C2', light: '#8FABFF', soft: 'rgba(29,77,255,0.10)' },
        sky: { brand: '#1D4DFF' },
        navy: { DEFAULT: '#0A1430', light: '#182549', deep: '#0A1430' },
        canvas: '#FFFFFF',
        // The few stock colour classes in use follow the same rules: good news is cobalt,
        // waiting is slate, failed is one deep red.
        ...Object.fromEntries(['green', 'emerald', 'blue'].map((n) => [n, { 50: '#EEF2FB', 200: '#B9C8F7', 400: '#8FABFF', 500: '#1D4DFF', 600: '#1638C2', 950: '#182549' }])),
        ...Object.fromEntries(['amber', 'yellow'].map((n) => [n, { 50: '#EEF2FB', 400: '#A9B6D6', 500: '#4A5675', 600: '#33405F' }])),
        ...Object.fromEntries(['red', 'rose'].map((n) => [n, { 50: '#FBEDEC', 200: '#EFC2BF', 500: '#B3261E', 600: '#B3261E', 950: '#3A1513' }])),
        slate: { 50: '#F7F9FE', 100: '#EEF2FB', 200: '#DDE4F3', 300: '#B9C8F7', 400: '#5D6987', 500: '#4A5675', 600: '#4A5675', 700: '#25335C', 800: '#182549', 900: '#121D3D', 950: '#0A1430' },
      },
    },
  },
  plugins: [],
}