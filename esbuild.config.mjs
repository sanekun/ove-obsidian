import esbuild from "esbuild";
import { readFileSync, writeFileSync } from "fs";

const prod = process.argv[2] === "production";

if (prod) {
  const pkg = JSON.parse(readFileSync("package.json", "utf8"));
  const explicit = process.argv[3];
  let next;
  if (explicit) {
    next = explicit;
  } else {
    const [major, minor, patch] = pkg.version.split(".").map(Number);
    next = `${major}.${minor}.${patch + 1}`;
  }
  pkg.version = next;
  writeFileSync("package.json", JSON.stringify(pkg, null, 2) + "\n");

  const manifest = JSON.parse(readFileSync("manifest.json", "utf8"));
  manifest.version = next;
  writeFileSync("manifest.json", JSON.stringify(manifest, null, 2) + "\n");

  console.log(`Version bumped to ${next}`);
}

const context = await esbuild.context({
  entryPoints: ["src/main.ts"],
  bundle: true,
  external: [
    "obsidian",
    "electron",
    "@codemirror/*",
    "@lezer/*",
  ],
  format: "cjs",
  target: "chrome114",
  logLevel: "info",
  sourcemap: prod ? false : "inline",
  treeShaking: true,
  outfile: "main.js",
});

if (prod) {
  await context.rebuild();
  await context.dispose();
} else {
  await context.watch();
}
