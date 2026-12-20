// Adds files or whole folders to a running app, then prints a link that opens them.
//   npm run load -- data
//   npm run load -- "data/one.pdf" "data/two.docx"
// BASE_URL picks the app (default http://localhost:3000). WORKSPACE adds to an existing workspace.
import { createHash, randomUUID } from "node:crypto";
import { readFile, readdir, stat } from "node:fs/promises";
import { basename, join } from "node:path";

const base = (process.env.BASE_URL || "http://localhost:3000").replace(/\/$/, "");
const workspace = process.env.WORKSPACE || randomUUID();
const args = process.argv.slice(2);
if (!args.length) {
  console.error("Name at least one file or folder, for example: npm run load -- data");
  process.exit(1);
}

const paths = [];
for (const arg of args) {
  if ((await stat(arg)).isDirectory()) {
    for (const entry of await readdir(arg, { withFileTypes: true })) if (entry.isFile()) paths.push(join(arg, entry.name));
  } else paths.push(arg);
}

const seen = new Map();
let added = 0;
let failed = 0;
for (const path of paths) {
  const name = basename(path);
  const bytes = await readFile(path);
  const hash = createHash("sha256").update(bytes).digest("hex");
  if (seen.has(hash)) {
    console.log(`SKIP  ${name}: same file as ${seen.get(hash)}`);
    continue;
  }
  seen.set(hash, name);

  for (let attempt = 0; ; attempt++) {
    const form = new FormData();
    form.set("workspace", workspace);
    form.set("file", new Blob([bytes]), name);
    const res = await fetch(`${base}/api/ingest`, { method: "POST", body: form });
    const body = await res.json().catch(() => ({}));
    if (res.status === 429 && attempt < 3) {
      console.log("Rate limited, waiting 60 seconds");
      await new Promise((r) => setTimeout(r, 60_000));
      continue;
    }
    if (res.ok) {
      added++;
      console.log(`OK    ${name}: ${body.chunks} chunks${body.searchable ? "" : " (not searchable yet)"}`);
    } else {
      failed++;
      console.log(`FAIL  ${name}: ${body.error ?? res.status}`);
    }
    break;
  }
}

console.log(`\nAdded ${added}, failed ${failed}.`);
if (added) {
  console.log(`Open ${base}/#workspace=${workspace}`);
  console.log(`To search these files for every visitor, set DEFAULT_WORKSPACE=${workspace} on the server.`);
}
if (failed) process.exitCode = 1;
