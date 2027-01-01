import { createHash } from "node:crypto";
import { readdir, readFile, stat, writeFile } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { zipSync } from "fflate";
import { buildPlugin, readManifest, root } from "./build.ts";

async function collectFiles(dir: string, base: string, out: Record<string, Uint8Array>) {
  for (const entry of (await readdir(dir)).sort()) {
    const full = join(dir, entry);
    const info = await stat(full);
    if (info.isDirectory()) {
      await collectFiles(full, base, out);
    } else {
      const rel = relative(base, full).replace(/\\/g, "/");
      out[rel] = new Uint8Array(await readFile(full));
    }
  }
}

export async function packagePlugin(): Promise<{ zipPath: string; sha256: string }> {
  const manifest = await readManifest();
  const pluginDir = await buildPlugin();
  const files: Record<string, Uint8Array> = {};
  await collectFiles(pluginDir, pluginDir, files);
  const archive = zipSync(files, { level: 9, mtime: new Date("2027-01-01T00:00:00Z") });
  const zipName = `cloudy-qq-v${manifest.version}.zip`;
  const zipPath = resolve(root, "dist", zipName);
  await writeFile(zipPath, archive);
  const sha256 = createHash("sha256").update(archive).digest("hex");
  await writeFile(`${zipPath}.sha256`, `${sha256}  ${zipName}\n`);
  return { zipPath, sha256 };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const { zipPath, sha256 } = await packagePlugin();
  console.log(`Packaged ${zipPath} (sha256: ${sha256})`);
}
