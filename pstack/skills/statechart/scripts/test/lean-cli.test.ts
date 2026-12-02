import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { parseFacts } from "../lean/frontends/facts.ts";
import { compileLean } from "../lean/pipeline.ts";
import { extractFacts, findPackageRoot } from "../lean/run.ts";

const corpus = path.join(import.meta.dirname, "lean-corpus");
const cli = path.join(import.meta.dirname, "../statechart.ts");
const launcher = path.join(import.meta.dirname, "../statechart");
const read = (file: string) => fs.readFileSync(file, "utf8");
const live = { skip: !process.env.LEAN_SYSROOT };
function scratch(t: TestContext) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "statechart-lean-"));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  return tmp;
}
function run(args: string[], env: NodeJS.ProcessEnv = {}) {
  return spawnSync(process.execPath, [cli, ...args], {
    encoding: "utf8",
    env: { ...process.env, ...env },
  });
}

for (const name of fs.readdirSync(corpus).sort()) {
  const dir = path.join(corpus, name);
  if (!fs.statSync(dir).isDirectory()) continue;
  test(`recorded Lean facts: ${name} matches the golden artifacts and verdict`, () => {
    const output = compileLean(parseFacts(read(path.join(dir, "facts.json"))));
    assert.equal(output.exit, Number(read(path.join(dir, "expected.exit")).trim()));
    const artifacts = fs
      .readdirSync(dir)
      .filter((f) => /^(facts\.json|report\.md|.+\.mmd)$/.test(f));
    assert.deepEqual([...output.files.keys()].sort(), artifacts.sort());
    for (const file of artifacts)
      assert.equal(output.files.get(file) + "\n", read(path.join(dir, file)));
  });
}

test(
  "launcher elaborates the actual file despite stale test environment and uses the default output",
  live,
  (t) => {
    const tmp = scratch(t),
      file = path.join(tmp, "Clean.lean");
    fs.writeFileSync(file, "namespace Clean\ntheorem main : True := by sorry\nend Clean\n");
    const r = spawnSync(launcher, [file, "Clean.main"], {
      encoding: "utf8",
      env: {
        ...process.env,
        STATECHART_LEAN_REPLAY: path.join(corpus, "Clean"),
        STATECHART_LEAN_EXTRACT_CMD: path.join(tmp, "missing.mjs"),
      },
    });
    assert.equal(r.status, 1, r.stderr);
    assert.match(read(path.join(tmp, "main-proof", "report.md")), /unproven/i);
    assert.equal(run([file, "Other.main", "--out", path.join(tmp, "wrong")]).status, 2);
    assert.ok(!fs.existsSync(path.join(tmp, "wrong")));
  },
);

test("lean CLI rejects bad arguments and unsafe or unsupported toolchain pins", (t) => {
  const tmp = scratch(t),
    file = path.join(tmp, "Bad.lean"),
    out = path.join(tmp, "out");
  fs.writeFileSync(file, "theorem t : True := trivial\n");
  for (const [args, error] of [
    [[file], /Give FILE\.lean and THEOREM/],
    [[file, "x", "y"], /Give FILE\.lean and THEOREM/],
    [[file, "t", "--config", "x.cfg"], /--config applies only/],
    [[file, "t", "--view", path.join(tmp, "missing")], /Cannot find the view/],
    [["Spec.tla", "--tactics"], /--tactics applies only/],
    [[path.join(tmp, "Missing.lean"), "t"], /Cannot find Lean file/],
  ] as [string[], RegExp][]) {
    const r = run(args, { STATECHART_LEAN_REPLAY: path.join(corpus, "Clean") });
    assert.equal(r.status, 2);
    assert.match(r.stderr, error);
  }
  const pin = path.join(tmp, "lean-toolchain");
  fs.symlinkSync(file, pin);
  for (const [content, error] of [
    [null, /regular lean-toolchain/],
    ["x".repeat(4097), /exceeds 4096/],
    ["leanprover/lean4:v4.32.2", /Unsupported Lean toolchain/],
  ] as const) {
    if (content !== null) fs.writeFileSync(pin, content);
    const r = run([file, "t", "--out", out]);
    assert.equal(r.status, 2);
    assert.match(r.stderr, error);
    assert.ok(!fs.existsSync(out));
    fs.unlinkSync(pin);
  }
});

test("nested Lake package inherits the nearest pin, and a local pin takes precedence", (t) => {
  const tmp = scratch(t),
    pkg = path.join(tmp, "child"),
    src = path.join(pkg, "src"),
    file = path.join(src, "Example.lean");
  fs.mkdirSync(src, { recursive: true });
  fs.writeFileSync(file, "theorem ok : True := trivial\n");
  fs.writeFileSync(path.join(pkg, "lakefile.toml"), 'name = "child"\n');
  fs.writeFileSync(path.join(tmp, "lean-toolchain"), "leanprover/lean4:v4.32.2\n");
  const r = run([file, "ok", "--out", path.join(tmp, "out")], {
    LEAN_SYSROOT: path.join(tmp, "not-a-toolchain"),
  });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /Unsupported Lean toolchain v4\.32\.2/);
  fs.writeFileSync(path.join(src, "lean-toolchain"), "leanprover/lean4:v4.34.1\n");
  assert.deepEqual(findPackageRoot(file), {
    dir: pkg,
    hasLakefile: true,
    pinnedVersion: "v4.34.1",
  });
});

test("lean CLI preserves nonempty directories, files and broken links", (t) => {
  const tmp = scratch(t),
    file = path.join(corpus, "Clean", "Clean.lean");
  const dir = path.join(tmp, "dir"),
    plain = path.join(tmp, "file"),
    link = path.join(tmp, "link");
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, "keep"), "safe");
  fs.writeFileSync(plain, "safe");
  fs.symlinkSync(path.join(tmp, "missing"), link);
  for (const [out, error] of [
    [dir, /is not empty/],
    [plain, /cannot be the output folder/],
    [link, /broken link/],
  ] as const) {
    const r = run([file, "main", "--out", out]);
    assert.equal(r.status, 2);
    assert.match(r.stderr, error);
  }
  assert.equal(read(plain), "safe");
  assert.equal(read(path.join(dir, "keep")), "safe");
  assert.ok(fs.lstatSync(link).isSymbolicLink());
});

function fakeSysroot(tmp: string, version: string) {
  const bin = path.join(tmp, "bin"),
    marker = path.join(tmp, "started.pid");
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, "lake"), "#!/bin/sh\nexit 2\n", { mode: 0o755 });
  fs.writeFileSync(
    path.join(bin, "lean"),
    `#!/bin/sh\nif [ "$1" = --version ]; then echo 'Lean (version ${version})'; exit 0; fi\necho $$ > "${marker}"\nexec sleep 60\n`,
    { mode: 0o755 },
  );
  return marker;
}
async function started(marker: string) {
  for (let i = 0; i < 200 && !fs.existsSync(marker); i++) await sleep(25);
  return Number(read(marker).trim());
}
for (const [sig, expected] of [
  ["SIGINT", 130],
  ["SIGTERM", 143],
] as const) {
  test(`lean CLI stops elaboration on ${sig} and writes nothing`, async (t) => {
    const tmp = scratch(t),
      marker = fakeSysroot(tmp, "4.34.1"),
      out = path.join(tmp, "out");
    const child = spawn(
      process.execPath,
      [cli, path.join(corpus, "Clean", "Clean.lean"), "main", "--out", out],
      { env: { ...process.env, LEAN_SYSROOT: tmp }, stdio: "ignore" },
    );
    t.after(() => child.kill());
    const exit = once(child, "exit"),
      pid = await started(marker);
    child.kill(sig);
    assert.equal((await exit)[0], expected);
    assert.ok(!fs.existsSync(out));
    assert.deepEqual(
      fs.readdirSync(tmp).filter((f) => f.includes(".statechart-")),
      [],
    );
    assert.throws(() => process.kill(pid, 0), { code: "ESRCH" });
  });
}

test("LEAN_SYSROOT verifies the tool version before extraction", (t) => {
  const tmp = scratch(t),
    marker = fakeSysroot(tmp, "4.32.2");
  const r = run(
    [path.join(corpus, "Clean", "Clean.lean"), "main", "--out", path.join(tmp, "out")],
    { LEAN_SYSROOT: tmp },
  );
  assert.equal(r.status, 2);
  assert.match(r.stderr, /is Lean v4\.32\.2/);
  assert.ok(!fs.existsSync(marker));
});

test("extractFacts aborts the toolchain process", async (t) => {
  const tmp = scratch(t),
    marker = fakeSysroot(tmp, "4.34.1"),
    previous = process.env.LEAN_SYSROOT;
  t.after(() => {
    if (previous === undefined) delete process.env.LEAN_SYSROOT;
    else process.env.LEAN_SYSROOT = previous;
  });
  process.env.LEAN_SYSROOT = tmp;
  const controller = new AbortController();
  const pending = extractFacts({
    file: path.join(corpus, "Clean", "Clean.lean"),
    theorem: "main",
    signal: controller.signal,
  });
  const rejected = assert.rejects(pending),
    pid = await started(marker);
  controller.abort();
  await rejected;
  assert.throws(() => process.kill(pid, 0), { code: "ESRCH" });
});

test("live CLI applies tactics and view labels but refuses to hide a gap", live, (t) => {
  const tmp = scratch(t),
    out = path.join(tmp, "out"),
    view = path.join(tmp, "view.mjs");
  fs.mkdirSync(out);
  fs.writeFileSync(
    view,
    'export const title = "Plain proof"; export const lemma = i => i.shortName === "bad_helper" ? null : undefined;',
  );
  const args = (name: string, dest: string) => [
    path.join(corpus, name, `${name}.lean`),
    "main",
    "--tactics",
    "--view",
    view,
    "--out",
    dest,
  ];
  const r = run(args("Clean", out));
  assert.equal(r.status, 0, r.stderr);
  assert.match(read(path.join(out, "proof.mmd")), /induction n with/);
  assert.match(read(path.join(out, "lemmas.mmd")), /Plain proof/);
  const bad = path.join(tmp, "bad"),
    gap = run(args("WithSorry", bad));
  assert.equal(gap.status, 2);
  assert.match(gap.stderr, /tried to hide .*bad_helper.*unproven gap/);
  assert.ok(!fs.existsSync(bad));
});
