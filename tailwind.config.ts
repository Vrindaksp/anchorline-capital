import type { Config } from "tailwindcss";
const config: Config = {
  darkMode: "class",
  content: ["./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        brand: "#6C5DD3",
        dbg: "#15192B",
        dcard: "#1E233A",
        lbg: "#F5F6FA",
      },
    },
  },
  plugins: [],
};
export default config;
