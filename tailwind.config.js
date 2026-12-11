/** @type {import('tailwindcss').Config} */
module.exports = {
  darkMode: ["class"],
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      borderRadius: { lg: "var(--radius)" },
    },
  },
  plugins: [require("tailwindcss-animate")],
}
