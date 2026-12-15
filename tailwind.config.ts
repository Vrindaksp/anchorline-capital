import type { Config } from "tailwindcss";
const config: Config = {
  darkMode: "class",
  content: ["./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        brand: "#6C5DD3",
        dbg: "#070816",
        dcard: "#12142B",
        lbg: "#F4F1FF",
      },
    },
  },
  plugins: [],
};
export default config;
