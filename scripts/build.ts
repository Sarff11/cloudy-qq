import { build } from "esbuild";
import { copyFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export interface PluginManifest {
  id: string;
  name: string;
  version: string;
  main: string;
}

export async function readManifest(): Promise<PluginManifest> {
  return JSON.parse(await readFile(resolve(root, "plugin.json"), "utf8")) as PluginManifest;
}

export async function buildPlugin(): Promise<string> {
  const manifest = await readManifest();
  const outDir = resolve(root, "dist/plugin");
  await rm(outDir, { recursive: true, force: true });
  await mkdir(resolve(outDir, "locales"), { recursive: true });

  const result = await build({
    absWorkingDir: root,
    entryPoints: ["src/index.ts"],
    outfile: resolve(outDir, manifest.main),
    bundle: true,
    format: "esm",
    platform: "neutral",
    target: "es2022",
    mainFields: ["module", "main"],
    minify: false,
    splitting: false,
    sourcemap: false,
    metafile: true,
    legalComments: "inline",
  });

  const outputs = Object.values(result.metafile.outputs);
  if (outputs.length !== 1 || outputs[0].imports.length !== 0) {
    throw new Error(
      "Plugin build must produce a single self-contained ESM module without external imports",
    );
  }

  for (const rel of ["plugin.json", "locales/zh-CN.json", "README.md", "LICENSE"]) {
    await copyFile(resolve(root, rel), resolve(outDir, rel));
  }

  await writeFile(
    resolve(root, "dist/metafile.json"),
    JSON.stringify(result.metafile, null, 2) + "\n",
  );
  return outDir;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await buildPlugin();
}
