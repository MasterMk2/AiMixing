// 命令を受け取って、読む、整える、書く、をつなぐ。ファイルに書くのはここだけ。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import { NAME, parseJsonLines, printable, UserError, UUID, writeNewFile } from "./common.mjs";
import { checkConversation, clean, count, keepLast, roughTokens } from "./conversation.mjs";
import { redact } from "./secrets.mjs";
import { readable, TOOLS, writable } from "./tools/index.mjs";

export { UserError };

/** 貼ればそのまま動く形の、この道具の呼び出し方。 */
const self = () => `node "${process.argv[1]}"`;

const help = () => `AI の道具で行った会話を、別の道具で続けられるようにします。

  ${self()} list codex --all
      Codex の会話を、全部のフォルダから並べる（--all がなければ、今いるフォルダだけ）
  ${self()} copy codex claude latest --dry-run
      今いるフォルダのいちばん新しい会話を、書かずに確かめる
  ${self()} copy codex claude latest
      その会話を、Claude Code で続けられるようにする

latest の代わりに、list に出た会話の ID も使えます。

読める道具: ${readable.join("、")}
書ける道具: ${writable.join("、")}

copy の指定
  --dry-run          書かずに、何が取り込まれるかだけを見る
  --last 回数        最後の何回分のやりとりだけにする
  --cwd フォルダ     別のフォルダの会話として置く
  --tool-chars 数    道具の入力と結果を、1つ何字までにするか（既定 4000）

list の指定
  --all              全部のフォルダの会話を並べる
  --limit 数         何件まで出すか（既定 10）`;

// ---------------------------------------------------------------- 取り込みの控え

const home = () => process.env[`${NAME.toUpperCase()}_HOME`] || path.join(os.homedir(), `.${NAME}`);
const ledgerFile = () => path.join(home(), "copies.jsonl");

function readLedger() {
  try {
    return parseJsonLines(fs.readFileSync(ledgerFile(), "utf8")).records;
  } catch {
    return [];
  }
}

function addToLedger(entry) {
  fs.mkdirSync(path.dirname(ledgerFile()), { recursive: true, mode: 0o700 });
  fs.appendFileSync(ledgerFile(), JSON.stringify(entry) + "\n", { mode: 0o600 });
}

// ---------------------------------------------------------------- 命令

const load = (tool, id) => checkConversation(TOOLS[tool].load(id));

function list(tool, { all, limit }) {
  const here = process.cwd();
  const rows = [];
  for (const { id, updatedAt } of TOOLS[tool].list({ cwd: all ? undefined : here })) {
    const { events, cwd, notes } = load(tool, id);
    const first = events.find((event) => event.kind === "user");
    if (!first) continue;
    rows.push([
      id,
      `  ${updatedAt.toLocaleString("ja-JP")}  発言 ${count(events, "user")}`,
      ...(all ? [`  ${printable(cwd)}`] : []),
      `  ${printable(redact(first.text)).slice(0, 70)}`,
      ...notes.map((note) => `  ※ ${printable(note)}`),
    ].join("\n"));
    if (rows.length >= limit) break;
  }
  if (rows.length) return rows.join("\n\n");
  const { label } = TOOLS[tool];
  return all ? `${label} の会話が見つかりません。` : `${here} で行った ${label} の会話が見つかりません。--all を付けると、ほかのフォルダの会話も出ます。`;
}

function copy(from, to, target, { cwd: place, last, toolChars, dryRun }) {
  let id = target;
  if (target === "latest") {
    const newest = TOOLS[from].list({ cwd: process.cwd() }).next();
    if (newest.done) throw new UserError(`${process.cwd()} で行った ${TOOLS[from].label} の会話が見つかりません。`);
    id = newest.value.id;
  } else if (!new RegExp(`^${UUID}$`).test(target)) {
    throw new UserError("会話の ID か latest を指定してください。ID は list で見られます。");
  }

  const original = load(from, id);
  if (!original.events.length) throw new UserError("取り込める発言がありません。");
  const cwd = place ? path.resolve(place) : original.cwd;
  if (!cwd) throw new UserError("作業フォルダの記録がありません。--cwd で指定してください。");

  const key = JSON.stringify([from, original.id, original.revision, to, cwd, last ?? 0, toolChars]);
  const done = readLedger().findLast((entry) => entry.key === key && fs.existsSync(entry.file));
  if (done) return `この会話は取り込み済みで、そのあと進んでいません。\n\n続ける: ${printable(done.resume)}`;

  const { conversation, secrets } = clean(last ? keepLast(original, last) : original, { toolChars });
  const { events, skipped, notes } = conversation;
  const { file, text, resume } = TOOLS[to].render(conversation, { cwd, from: TOOLS[from].label });

  const show = (counts) => Object.entries(counts).map(([name, n]) => `${printable(name)} ${n}`).join("、");
  const tokens = Math.ceil(roughTokens(events) / 1000);
  const report = [
    `発言 ${count(events, "user")}、返事 ${count(events, "assistant")}、道具 ${count(events, "tool")}`,
    `続けたときに読み込む量の目安: 約 ${tokens} 千トークン${tokens > 100 ? "（多いので --last 20 などで減らせます）" : ""}`,
    ...(Object.keys(secrets).length ? [`伏せた文字列: ${show(secrets)}`] : []),
    ...(Object.keys(skipped).length ? [`取り込まなかったもの: ${show(skipped)}`] : []),
    ...notes,
  ];
  if (dryRun) return ["確認だけで、まだ書いていません。", ...report, `書く場所: ${printable(file)}`].join("\n");

  writeNewFile(file, text);
  addToLedger({ key, file, resume });
  return ["取り込みました。", ...report, "", `続ける: ${resume}`].join("\n");
}

// ---------------------------------------------------------------- 引数

function positive(values, name, fallback) {
  const value = values[name];
  if (value === undefined) return fallback;
  if (!/^[1-9]\d{0,8}$/.test(value)) throw new UserError(`--${name} には 1 以上の数を入れてください。`);
  return Number(value);
}

function known(name, names, what) {
  if (!names.includes(name)) throw new UserError(`${what}道具は ${names.join("、")} です。`);
  return name;
}

export function main(argv) {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        all: { type: "boolean" },
        limit: { type: "string" },
        cwd: { type: "string" },
        last: { type: "string" },
        "tool-chars": { type: "string" },
        "dry-run": { type: "boolean" },
        help: { type: "boolean", short: "h" },
      },
    });
  } catch (error) {
    throw new UserError(`${error.message}\n\n${help()}`);
  }
  const { values, positionals: [command, ...names] } = parsed;
  if (values.help || !command) return help();
  if (command === "list" && names.length === 1) {
    return list(known(names[0], readable, "読める"), { all: values.all, limit: positive(values, "limit", 10) });
  }
  if (command === "copy" && names.length === 3) {
    return copy(known(names[0], readable, "読める"), known(names[1], writable, "書ける"), names[2], {
      cwd: values.cwd,
      last: positive(values, "last"),
      toolChars: positive(values, "tool-chars", 4000),
      dryRun: values["dry-run"],
    });
  }
  throw new UserError(help());
}
