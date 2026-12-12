#!/usr/bin/env node
/**
 * 依次执行关键命令，把「命令 + 原始输出 + 退出码」写入 evidence/*.log。
 * 输出会去掉 ANSI 颜色码，并把当前工程绝对路径替换为相对路径，避免泄漏本机路径。
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(fileURLToPath(new URL(".", import.meta.url)));
const evidenceDir = join(root, "evidence");
mkdirSync(evidenceDir, { recursive: true });

const ANSI = /\u001B\[[0-9;?]*[ -/]*[@-~]/g;

function sanitize(text) {
  const cwd = process.cwd();
  const variants = new Set([cwd, cwd.replaceAll("\\", "/"), cwd.replaceAll("/", "\\")]);
  let output = text.replace(ANSI, "");
  for (const variant of variants) output = output.split(variant).join(".");
  return output.replace(/\r\n/g, "\n");
}

const steps = [
  { name: "typecheck", command: "pnpm run typecheck" },
  { name: "test", command: "pnpm test" },
  { name: "coverage", command: "pnpm run test:coverage" },
  { name: "build", command: "pnpm run build" },
];

let failed = false;
for (const step of steps) {
  const started = Date.now();
  const result = spawnSync(step.command, {
    cwd: root,
    shell: true,
    encoding: "utf8",
    env: { ...process.env, CI: "1", FORCE_COLOR: "0" },
  });
  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  const header = [
    "$ " + step.command,
    "# cwd: .",
    "# started: " + new Date(started).toISOString() + " (" + seconds + "s)",
    "# exit code: " + result.status,
    "",
  ].join("\n");
  const body = header + sanitize((result.stdout ?? "") + (result.stderr ?? "")).trimEnd() + "\n";
  writeFileSync(join(evidenceDir, step.name + ".log"), body, "utf8");
  process.stdout.write(step.command + " -> exit " + result.status + " (" + seconds + "s)\n");
  if (result.status !== 0) failed = true;
}

process.exit(failed ? 1 : 0);
