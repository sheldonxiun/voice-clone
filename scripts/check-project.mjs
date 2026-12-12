import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import ts from "typescript";

const root = fileURLToPath(new URL("../", import.meta.url));
const ignored = new Set(["node_modules", ".next", ".vinext", ".wrangler", "dist", "temp", "data", "res", ".git", ".openidea", ".vscode"]);
const failures = [];
// These paths belong to the retired single-application layout.
const retiredPaths = [
  "src", "migrations", "screenshot", ".next", ".vinext",
  "next.config.mjs", "next-env.d.ts", "postcss.config.mjs", "components.json",
  "vite.cloud.config.ts", "tsconfig.cloudflare.json", "DESIGN.md",
  "docs/cloudflare-deployment-plan.md", "temp/root-cleanup", "temp/pre-workspace-dist",
];
for (const relative of retiredPaths) {
  const target = path.join(root, relative);
  if (ts.sys.fileExists(target) || ts.sys.directoryExists(target)) {
    failures.push(`${relative}: retired layout path must not be recreated`);
  }
}
async function walk(directory) {
  const files = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (ignored.has(entry.name)) continue;
    const target = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await walk(target));
    else files.push(target);
  }
  return files;
}
const files = await walk(root);
const manifests = new Map();
for (const folder of [".", "apps/local", "apps/cloudflare", "packages/shared", "packages/studio"]) {
  manifests.set(folder, JSON.parse(await readFile(path.join(root, folder, "package.json"), "utf8")));
}
const lock = JSON.parse(await readFile(path.join(root, "package-lock.json"), "utf8"));
for (const [folder, manifest] of manifests) {
  assert.equal(manifest.private, true, `${folder} must remain private`);
  const locked = lock.packages[folder === "." ? "" : folder];
  for (const field of ["dependencies", "devDependencies"]) {
    assert.deepEqual(locked?.[field] ?? {}, manifest[field] ?? {}, `${folder}: lockfile ${field} drift`);
  }
}
const workspaceNames = new Set([...manifests.values()].map(value => value.name));
const configs = new Map();
for (const folder of manifests.keys()) {
  const configPath = ts.findConfigFile(path.join(root, folder), ts.sys.fileExists);
  if (!configPath) continue;
  const config = ts.readConfigFile(configPath, ts.sys.readFile);
  configs.set(folder, ts.parseJsonConfigFileContent(config.config, ts.sys, path.dirname(configPath)).options);
}
let importsChecked = 0;
let linksChecked = 0;
for (const file of files) {
  const relative = path.relative(root, file).replaceAll("\\", "/");
  if (!/\.(?:[cm]?js|tsx?|css|json|jsonc|md|ya?ml)$/.test(file)) continue;
  const contents = await readFile(file, "utf8");
  const code = /\.(?:[cm]?js|tsx?|css|json|jsonc)$/.test(file);
  if (code && !relative.startsWith("docs/fish-audio/official/")) {
    if (contents.startsWith("\uFEFF")) failures.push(`${relative}: unexpected UTF-8 BOM`);
    if (contents.includes("\r")) failures.push(`${relative}: expected LF line endings`);
    if (!contents.endsWith("\n")) failures.push(`${relative}: missing final newline`);
  }
  if (file.endsWith(".mjs")) {
    const result = spawnSync(process.execPath, ["--check", file], { encoding: "utf8" });
    if (result.status !== 0) failures.push(`${relative}: invalid JavaScript syntax`);
  }
  if (/\.(?:tsx?|mjs)$/.test(file) && !file.endsWith(".d.ts")) {
    const owner = [...manifests.keys()].filter(folder => folder !== "." && relative.startsWith(`${folder}/`))[0] ?? ".";
    const manifest = manifests.get(owner);
    const dependencies = { ...manifest.dependencies, ...manifest.devDependencies, ...manifest.peerDependencies };
    const source = ts.createSourceFile(file, contents, ts.ScriptTarget.Latest, true);
    const testFile = /\.test\.[cm]?[jt]sx?$/.test(file) || relative.startsWith("tests/");
    const visit = node => {
      let specifier;
      if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) specifier = node.moduleSpecifier.text;
      if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword && ts.isStringLiteral(node.arguments[0])) specifier = node.arguments[0].text;
      if (specifier) {
        importsChecked++;
        if (!testFile && owner !== "." && specifier.startsWith("node:") && owner.startsWith("packages/")) failures.push(`${relative}: shared package imports Node runtime`);
        if (!testFile && !specifier.startsWith(".") && !specifier.startsWith("node:") && !specifier.startsWith("@/")) {
          const name = specifier.startsWith("@") ? specifier.split("/").slice(0, 2).join("/") : specifier.split("/")[0];
          if (name !== manifest.name && !dependencies[name]) failures.push(`${relative}: undeclared dependency ${name}`);
          if (workspaceNames.has(name) && /@voice-clone\/(local|cloudflare)/.test(name)) failures.push(`${relative}: application dependency is forbidden`);
        }
        const resolved = ts.resolveModuleName(specifier, file, configs.get(owner) ?? configs.get("."), ts.sys).resolvedModule?.resolvedFileName;
        if (!resolved && !specifier.startsWith("node:") && !specifier.endsWith(".css")) failures.push(`${relative}: unresolved import ${specifier}`);
        if (resolved && !testFile) {
          const target = path.relative(root, resolved).replaceAll("\\", "/");
          if (owner.startsWith("packages/") && target.startsWith("apps/")) failures.push(`${relative}: shared code imports application`);
          if (owner === "packages/shared" && target.startsWith("packages/studio/")) failures.push(`${relative}: shared rules import UI`);
          if (owner === "apps/cloudflare" && target.startsWith("apps/local/")) failures.push(`${relative}: cloud imports local runtime`);
          if (owner === "apps/local" && target.startsWith("apps/cloudflare/")) failures.push(`${relative}: local imports cloud runtime`);
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  if (file.endsWith(".md") && !relative.startsWith("docs/fish-audio/official/")) {
    for (const match of contents.matchAll(/!?\[[^\]]*\]\(([^)]+)\)/g)) {
      const target = match[1].split("#")[0].replace(/^<|>$/g, "");
      if (!target || /^(?:[a-z]+:|\/)/i.test(target)) continue;
      linksChecked++;
      if (!ts.sys.fileExists(path.resolve(path.dirname(file), decodeURIComponent(target)))) failures.push(`${relative}: broken link ${target}`);
    }
  }
}
if (failures.length) {
  console.error(failures.join("\n"));
  process.exitCode = 1;
} else console.log(`Project checks passed: ${manifests.size - 1} workspaces, ${importsChecked} imports, ${linksChecked} documentation links; lockfile and script syntax valid.`);
