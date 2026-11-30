import { defineConfig } from "vite";

export default defineConfig({
  // relative asset paths so the build works both at username.github.io root
  // and inside a project subfolder like /CyberpankEscaper/
  base: "./",
});
