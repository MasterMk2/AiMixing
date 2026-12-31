// 作り物の Codex の記録を作る。本物の会話はここに入れない。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { NAME } from "../src/common.mjs";

export const CLI = fileURLToPath(new URL("../bin/cli.mjs", import.meta.url));
export const ID = (n) => `019f0000-0000-7000-8000-${String(n).padStart(12, "0")}`;

export function sandbox(t) {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), `${NAME}-`)));
  t?.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const codex = path.join(root, "codex");
  const claude = path.join(root, "claude");
  const own = path.join(root, "own");
  const work = path.join(root, "work");
  for (const dir of [codex, claude, own, work]) fs.mkdirSync(dir);
  return { root, codex, claude, own, work };
}

export const item = (payload) => ({ type: "response_item", payload });
export const user = (...texts) => item({ type: "message", role: "user", content: texts.map((text) => ({ type: "input_text", text })) });
export const reply = (text) => item({ type: "message", role: "assistant", content: [{ type: "output_text", text, annotations: [], logprobs: [] }] });
export const call = (call_id, name, args) => item({ type: "function_call", call_id, name, arguments: JSON.stringify(args) });
export const result = (call_id, output) => item({ type: "function_call_output", call_id, output });

export function rollout(box, { n = 1, revert, cwd = box.work, meta = {}, start = 0, records, tail = "", dir = "sessions/2026/12/31", minute = n }) {
  const id = ID(n);
  const rows = [{ type: "session_meta", payload: { id, session_id: id, timestamp: "2026-12-31T00:00:00.000Z", cwd, source: "cli", cli_version: "0.0.0", ...meta } }, ...records];
  const text = rows.map((row, i) => JSON.stringify({ timestamp: new Date(Date.UTC(2026, 11, 31, 0, 0, i)).toISOString(), ordinal: start + i, ...row })).join("\n") + "\n" + tail;
  const folder = path.join(box.codex, dir);
  fs.mkdirSync(folder, { recursive: true });
  const file = path.join(folder, `rollout-2026-12-31T00-00-00-${id}${revert ? `_${ID(revert)}` : ""}.jsonl`);
  fs.writeFileSync(file, text);
  fs.utimesSync(file, new Date(), new Date(Date.UTC(2026, 11, 31, 1, minute)));
  return { file, id, text };
}

export function run(box, args, { cwd = box.work, node = [] } = {}) {
  const env = { ...process.env, CODEX_HOME: box.codex, CLAUDE_CONFIG_DIR: box.claude, [`${NAME.toUpperCase()}_HOME`]: box.own };
  const done = spawnSync(process.execPath, [...node, CLI, ...args], { cwd, env, encoding: "utf8" });
  return { code: done.status, out: done.stdout, err: done.stderr };
}

/** Codex の会話を Claude Code に写して、できた会話の行を返す。 */
export function imported(box, args, options) {
  const { code, out, err } = run(box, ["copy", "codex", "claude", ...args], options);
  if (code !== 0) throw new Error(err || out);
  const session = /続ける: claude --resume (\S+)/.exec(out)[1];
  const projects = path.join(box.claude, "projects");
  const project = fs.readdirSync(projects).find((dir) => fs.existsSync(path.join(projects, dir, `${session}.jsonl`)));
  const file = path.join(projects, project, `${session}.jsonl`);
  const raw = fs.readFileSync(file, "utf8");
  return { out, session, project, file, raw, lines: raw.trim().split("\n").map((line) => JSON.parse(line)) };
}

export function snapshot(dir) {
  const files = {};
  for (const entry of fs.readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const file = path.join(entry.parentPath, entry.name);
    files[path.relative(dir, file)] = fs.readFileSync(file, "base64");
  }
  return files;
}

export const contents = (lines) => lines.map((line) => line.message.content);
