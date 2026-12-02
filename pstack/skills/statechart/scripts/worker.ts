import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { inspect } from "node:util";
import { checkView } from "./frontends/view.ts";
import { checkLeanView } from "./lean/frontends/view.ts";
import { compileLean } from "./lean/pipeline.ts";
import { extractFacts } from "./lean/run.ts";
import { compile } from "./pipeline.ts";
import { check, messageOf } from "./run.ts";

const [mode, stage, ...rest] = process.argv.slice(2);

try {
  const draft = path.join(stage, "draft");
  let compiled: { exit: number; files: ReadonlyMap<string, string | Iterable<string | Uint8Array>> };

  if (mode === "lean") {
    const [leanFile, theorem, tacticsFlag, viewFile] = rest;
    const view = checkLeanView(
      viewFile ? await import(pathToFileURL(path.resolve(viewFile)).href) : {},
      inspect,
    );
    const facts = await extractFacts({ file: leanFile, theorem });
    compiled = compileLean(facts, { view, tactics: tacticsFlag === "1" });
  } else {
    const [specFile, configFile, viewFile] = rest;
    const view = checkView(
      viewFile ? await import(pathToFileURL(path.resolve(viewFile)).href) : {},
      inspect,
    );
    compiled = compile(await check(specFile, configFile), view);
  }

  fs.mkdirSync(draft);
  for (const [name, content] of compiled.files) {
    const fd = fs.openSync(path.join(draft, name), "wx");
    try {
      for (const part of typeof content === "string" ? [content] : content) fs.writeFileSync(fd, part);
      fs.writeFileSync(fd, "\n");
    } finally {
      fs.closeSync(fd);
    }
  }
  fs.renameSync(draft, path.join(stage, "done"));
  process.exit(compiled.exit);
} catch (error) {
  console.error(messageOf(error));
  process.exit(2);
}
