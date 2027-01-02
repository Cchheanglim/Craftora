// The licence texts of the npm packages and Rust crates inside Craftora, in one file that ships with it
// (src-tauri/bin/PACKAGE-LICENSES.txt). Run by fetch-sidecars.ps1, or by hand after changing packages: node scripts/licences.mjs
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const json = (file) => JSON.parse(readFileSync(file, "utf8"));
/** { name, version, licence, dir, from } of everything that ships. */
const packages = [];

// npm: what package.json's dependencies need, and what those need. Node looks in the package's own node_modules first.
const found = new Set();
const walk = (names, from, optional = {}) => {
  for (const name of names) {
    let dir = from;
    while (!existsSync(join(dir, "node_modules", name, "package.json")) && dirname(dir) !== dir) dir = dirname(dir);
    dir = join(dir, "node_modules", name);
    if (!existsSync(join(dir, "package.json"))) {
      if (name in optional) continue;
      throw new Error(`${name} isn't installed: run bun install first.`);
    }
    if (found.has(dir)) continue;
    found.add(dir);
    const p = json(join(dir, "package.json"));
    packages.push({ name: p.name, version: p.version, licence: p.license ?? "", dir, from: p.repository?.url ?? p.repository ?? `https://www.npmjs.com/package/${p.name}` });
    walk(Object.keys({ ...p.dependencies, ...p.optionalDependencies }), dir, p.optionalDependencies);
  }
};
walk(Object.keys(json(join(root, "package.json")).dependencies), root);

// Rust: the crates built into the Windows app, not those that only build or test it.
const cargo = ["metadata", "--format-version", "1", "--locked", "--filter-platform", "x86_64-pc-windows-msvc", "--manifest-path", join(root, "src-tauri", "Cargo.toml")];
const meta = JSON.parse(execFileSync("cargo", cargo, { encoding: "utf8", maxBuffer: 1 << 28 }));
const nodes = new Map(meta.resolve.nodes.map((n) => [n.id, n]));
const crates = new Set();
const visit = (id) => {
  if (crates.has(id)) return;
  crates.add(id);
  for (const d of nodes.get(id).deps) if (d.dep_kinds.some((k) => k.kind === null)) visit(d.pkg);
};
visit(meta.resolve.root);
for (const c of meta.packages)
  if (crates.has(c.id) && c.id !== meta.resolve.root)
    packages.push({ name: c.name, version: c.version, licence: c.license ?? "", dir: dirname(c.manifest_path), from: c.repository ?? `https://crates.io/crates/${c.name}` });

/** A package's own licence files; only MIT's where there's a choice, as it's the shortest. */
function texts({ dir, licence }) {
  const files = readdirSync(dir, { withFileTypes: true }).filter((f) => f.isFile() && /^(licen[cs]e|copying|notice|unlicense)/i.test(f.name) && !/\.(json|js|ts|toml|html|spdx)$/i.test(f.name)).map((f) => f.name);
  const mit = /\bMIT\b/.test(licence) && /\bOR\b|\//i.test(licence) ? files.filter((f) => /mit/i.test(f)) : [];
  return (mit.length ? mit : files).map((f) => readFileSync(join(dir, f), "utf8").replace(/\r\n/g, "\n").trim()).filter(Boolean);
}
const by = new Map();
const without = [];
for (const p of packages) {
  const own = texts(p);
  if (!own.length) without.push(p);
  for (const text of own) {
    const key = text.replace(/\s+/g, " ");
    by.set(key, { text, names: [...(by.get(key)?.names ?? []), `${p.name} ${p.version}`] });
  }
}
const line = "=".repeat(100);
const order = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const out = [
  "Craftora is built with the open-source packages below. Each keeps its own licence, printed here as its authors wrote it.",
  "FFmpeg, yt-dlp, the AI models and the fonts are in THIRD_PARTY_NOTICES.md.",
  ...[...by.values()].map(({ text, names }) => `${line}\n${[...new Set(names)].sort(order).join(", ")}\n${line}\n\n${text}`).sort(order),
  `${line}\nThese name their licence but have no text of their own in their package\n${line}\n\n${[...new Set(without.map((p) => `${p.name} ${p.version}: ${p.licence || "see its page"}, ${p.from}`))].sort(order).join("\n")}`,
].join("\n\n");
const nameless = without.filter((p) => !p.licence);
if (nameless.length) throw new Error(`No licence known for ${nameless.map((p) => p.name).join(", ")}`);
writeFileSync(join(root, "src-tauri", "bin", "PACKAGE-LICENSES.txt"), `${out}\n`);
console.log(`${packages.length} packages, ${by.size} different texts, ${without.length} without one, ${Math.round(out.length / 1024)} KB`);
