// What somebody gets who installs Quiet Bill as a package: plain JavaScript in lib/, built from src/. Node runs no TypeScript inside node_modules.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const here = join(import.meta.dirname, "..");

test("lib/ is built from this src/", () => {
  const out = mkdtempSync(join(tmpdir(), "quietbill-lib-")), tsc = join(here, "node_modules/typescript/bin/tsc");
  try {
    execFileSync(process.execPath, [tsc, "-p", join(here, "tsconfig.build.json"), "--outDir", out]);
    assert.deepEqual(readdirSync(join(here, "lib")).sort(), readdirSync(out).sort());
    for (const f of readdirSync(out)) assert.equal(readFileSync(join(here, "lib", f), "utf8"), readFileSync(join(out, f), "utf8"), `${f} is old: npm run lib`);
  } finally {
    rmSync(out, { recursive: true });
  }
});
test("inside node_modules the command runs and the x402 scheme can be imported", () => {
  const project = mkdtempSync(join(tmpdir(), "quietbill-user-")), at = join(project, "node_modules"), mine = join(at, "quietbill");
  try {
    mkdirSync(mine, { recursive: true });
    for (const f of ["lib", "package.json"]) cpSync(join(here, f), join(mine, f), { recursive: true });
    for (const f of ["viem", "poseidon-lite", "@0xbow"]) symlinkSync(join(here, "node_modules", f), join(at, f));
    const { bin } = JSON.parse(readFileSync(join(mine, "package.json"), "utf8")), env = { PATH: process.env.PATH, QUIETBILL_HOME: join(project, "home") };
    const help = execFileSync(process.execPath, [join(mine, bin.quietbill), "--help"], { env, encoding: "utf8" });
    assert.match(help, /^Quiet Bill: agents buy/);
    assert.match(help, /seller sees the deposit label and can often match it to the wallet/);
    assert.match(help, /--send with pay or --max with buy/);
    writeFileSync(join(project, "a.mjs"), 'import { quietbill } from "quietbill/x402"; console.log(quietbill({ max: "0.002 BNB" }).scheme); process.exit();');
    assert.equal(execFileSync(process.execPath, [join(project, "a.mjs")], { env, encoding: "utf8" }).trim(), "quietbill");
  } finally {
    rmSync(project, { recursive: true });
  }
});
