// Codex の会話の記録を読む。書かない。
//
// 形は公開の約束ではないので、openai/codex のソースで確かめて合わせている（docs/tools.md）。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { parseJsonLines, plainPath, samePlace, UserError, UUID } from "../common.mjs";

export const label = "Codex";

const FILE_NAME = new RegExp(`^rollout-.{19}-(${UUID})(?:_(${UUID}))?\\.jsonl(\\.zst)?$`);
const MAX_BYTES = 400 * 1024 * 1024;

const home = () => process.env.CODEX_HOME || path.join(os.homedir(), ".codex");

// ---------------------------------------------------------------- ファイル

/**
 * 記録のファイルを新しい順に並べる。
 * 名前には会話の ID が入っていて、巻き戻した会話では、その後ろに記録そのものの ID が付く。
 * 古い記録は .zst に圧縮される。両方あるときは、圧縮前のほうが新しい。
 */
function findFiles() {
  const found = new Map();
  const walk = (dir) => {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(file);
      const match = entry.isFile() && FILE_NAME.exec(entry.name);
      if (!match) continue;
      const [, id, own = id, zst] = match;
      const known = found.get(own);
      if (known && (zst || !known.zst)) continue;
      found.set(own, { file, id, own, zst: Boolean(zst), time: fs.statSync(file).mtimeMs });
    }
  };
  walk(path.join(home(), "sessions"));
  walk(path.join(home(), "archived_sessions"));
  return [...found.values()].sort((a, b) => b.time - a.time);
}

function readText({ file, zst }) {
  if (fs.statSync(file).size > MAX_BYTES) throw new UserError(`記録が大きすぎます: ${file}`);
  const raw = fs.readFileSync(file);
  return (zst ? zlib.zstdDecompressSync(raw, { maxOutputLength: MAX_BYTES }) : raw).toString("utf8");
}

function headerOf(record, file) {
  if (record?.type !== "session_meta" || !record.payload) throw new UserError(`Codex の会話の記録として読めません: ${file}`);
  return record.payload;
}

/** 先頭の行だけを読む。一覧では何百もの記録を見るので、全部は読まない。 */
function readHeader(source) {
  if (source.zst) return headerOf(JSON.parse(readText(source).split("\n", 1)[0]), source.file);
  const handle = fs.openSync(source.file, "r");
  try {
    const parts = [];
    const buffer = Buffer.alloc(64 * 1024);
    for (let size; (size = fs.readSync(handle, buffer)) > 0; ) {
      const end = buffer.subarray(0, size).indexOf(10);
      parts.push(Buffer.from(buffer.subarray(0, end < 0 ? size : end)));
      if (end >= 0) break;
    }
    return headerOf(JSON.parse(Buffer.concat(parts).toString("utf8")), source.file);
  } finally {
    fs.closeSync(handle);
  }
}

/**
 * 記録を全部読む。巻き戻しや枝分かれをした会話は、手前の部分が別のファイルにあり、
 * 先頭の history_base がその場所を指している。何段でもさかのぼってつなぐ。
 */
function readRecords(source, files) {
  const text = readText(source);
  let { records, broken } = parseJsonLines(text);
  const header = headerOf(records.find((r) => r.type === "session_meta"), source.file);
  const notes = [];
  const seen = new Set([source.own]);
  for (let base = header.history_base; base; ) {
    const previous = files.find((f) => f.own === base.thread_id);
    if (!previous || seen.has(previous.own)) {
      notes.push("この会話の前半は別の記録にありますが、見つかりませんでした。取り込めたのは後半だけです。");
      break;
    }
    seen.add(previous.own);
    const before = parseJsonLines(readText(previous));
    broken += before.broken;
    const end = base.end_ordinal_exclusive;
    records = [...before.records.filter((r) => Number.isInteger(r.ordinal) && r.ordinal < end), ...records];
    base = before.records.find((r) => r.type === "session_meta")?.payload?.history_base;
  }
  if (broken) notes.push(`読めない行が ${broken} 行あり、飛ばしました。`);
  return { header, records, notes, revision: `${source.own}:${Buffer.byteLength(text)}` };
}

// ---------------------------------------------------------------- 発言

// Codex は、環境の説明や AGENTS.md などを「利用者の発言」の形で差し込む。そのまま渡すと、
// Codex 向けの指示を、続きの AI が本人の言葉として受け取ってしまう。
// 見分け方は Codex 自身と同じで、始まりと終わりの両方の目印を見る。
const INSERTED = [
  ["# agents.md instructions", "</instructions>"],
  ["<user_instructions>", "</user_instructions>"],
  ["<environment_context>", "</environment_context>"],
  ["<external_", ">"],
  ["<skill>", "</skill>"],
  ["<user_shell_command>", "</user_shell_command>"],
  ["<turn_aborted>", "</turn_aborted>"],
  ["<subagent_notification>", "</subagent_notification>"],
  ["<agent_message_board_notification>", "</agent_message_board_notification>"],
  ["<codex_internal_context", "</codex_internal_context>"],
  ["<goal_context>", "</goal_context>"],
  ["<recommended_plugins>", "</recommended_plugins>"],
  ["<hook_prompt", "</hook_prompt>"],
];

/** 新しい記録には部分ごとの種類が書いてあるので、それを先に見る。本人の入力は user. で始まる。 */
function isInserted(text, kind) {
  if (kind && kind !== "unknown" && !kind.startsWith("user.")) return true;
  const plain = text.trim().toLowerCase();
  return INSERTED.some(([start, end]) => plain.startsWith(start) && plain.endsWith(end));
}

function messageText({ role, content, internal_chat_message_metadata_passthrough: extra }) {
  if (!Array.isArray(content)) return "";
  const kinds = extra?.content_item_kinds?.length === content.length ? extra.content_item_kinds : [];
  return content
    .map((part, i) => {
      if (typeof part?.text === "string") return role === "user" && isInserted(part.text, kinds[i]) ? "" : part.text;
      return `[${/image/.test(part?.type) ? "画像" : part?.type} は取り込んでいません]`;
    })
    .filter((text) => text.trim())
    .join("\n");
}

function toolInput({ arguments: args, input, action }) {
  const raw = args ?? input ?? action ?? {};
  const isObject = (value) => value && typeof value === "object" && !Array.isArray(value);
  if (isObject(raw)) return raw;
  try {
    const parsed = JSON.parse(raw);
    if (isObject(parsed)) return parsed;
  } catch {
    // パッチの本文のように、JSON ではない入力もある
  }
  return { input: raw };
}

function toolOutput(output) {
  if (typeof output === "string") return output;
  if (!Array.isArray(output)) return output == null ? "" : JSON.stringify(output);
  return output
    .map((part) => (typeof part?.text === "string" ? part.text : `[${/image/.test(part?.type) ? "画像" : part?.type} は取り込んでいません]`))
    .join("\n");
}

function toEvents(records) {
  const events = [];
  const skipped = {};
  const calls = new Map();
  const skip = (kind) => (skipped[kind] = (skipped[kind] ?? 0) + 1);

  for (const { type, payload, timestamp } of records) {
    if (type === "event_msg" && payload?.type === "thread_rolled_back") {
      // 本人が取り消したやりとりを、後ろから数えて除く
      for (let left = payload.num_turns ?? 0; left > 0; left -= 1) {
        const at = events.findLastIndex((event) => event.kind === "user");
        if (at < 0) break;
        events.length = at;
      }
    }
    if (type !== "response_item" || !payload) continue;

    switch (payload.type) {
      case "message": {
        if (payload.role !== "user" && payload.role !== "assistant") {
          skip(`${payload.role} の指示`);
          break;
        }
        const text = messageText(payload);
        if (text) events.push({ kind: payload.role, text, timestamp });
        else skip("差し込まれた説明");
        break;
      }
      case "function_call":
      case "custom_tool_call":
      case "local_shell_call": {
        const event = { kind: "tool", name: payload.name ?? "shell", input: toolInput(payload), timestamp };
        calls.set(payload.call_id ?? payload.id, event);
        events.push(event);
        break;
      }
      case "function_call_output":
      case "custom_tool_call_output": {
        const event = calls.get(payload.call_id);
        if (event) event.output = toolOutput(payload.output);
        else skip("呼び出しのない結果");
        break;
      }
      default:
        skip(String(payload.type)); // 知らない種類は、黙って捨てずに知らせる
    }
  }
  return { events, skipped };
}

/**
 * Codex には、Claude Code などの会話を取り込む機能がある。取り込まれた会話は、道具の動きも
 * assistant の発言の文章になっているので、Codex で行った会話と見分けて伝える。
 */
function importedFrom(id, events) {
  let source;
  try {
    const { records } = JSON.parse(fs.readFileSync(path.join(home(), "external_agent_session_imports.json"), "utf8"));
    source = records.find((record) => record.imported_thread_id === id)?.source_path;
  } catch {
    // 取り込みをしたことがなければ、この控えはない
  }
  const marked = events.some((event) => event.kind === "assistant" && /^\[external_agent_tool_(call|result)\b/m.test(event.text));
  if (!source && !marked) return [];
  const session = new RegExp(`[\\\\/]\\.claude[\\\\/].*[\\\\/](${UUID})\\.jsonl$`).exec(source ?? "")?.[1];
  if (!session) return ["この会話は、もともと別の道具で行われ、あとから Codex に取り込まれたものです。"];
  return [
    "この会話は、もともと Claude Code で行われ、あとから Codex に取り込まれたものです。" +
      (fs.existsSync(plainPath(source)) ? `元の会話も残っていて、claude --resume ${session} で開けます。` : "元の会話のファイルは、もうありません。"),
  ];
}

// ---------------------------------------------------------------- 外から使うもの

/** 本人が始めた会話か。Codex が裏で動かした下請けや見張りの会話は、一覧に出さない。 */
function isOwn({ source, thread_source }) {
  if (source && typeof source === "object" && ("subagent" in source || "internal" in source)) return false;
  return !/subagent|guardian|memory/i.test(thread_source ?? "");
}

/** 本人が行った会話の ID を、新しい順に1つずつ返す。cwd を渡すと、そのフォルダのものだけ。 */
export function* list({ cwd } = {}) {
  const seen = new Set();
  for (const source of findFiles()) {
    if (seen.has(source.id)) continue; // 巻き戻した会話は、いちばん新しい記録だけを見る
    seen.add(source.id);
    let header;
    try {
      header = readHeader(source);
    } catch {
      continue; // 読めない記録は、一覧に出さない
    }
    if (isOwn(header) && (!cwd || samePlace(header.cwd, cwd))) yield { id: source.id, updatedAt: new Date(source.time) };
  }
}

/** 会話を1つ、共通の形で返す。 */
export function load(id) {
  const files = findFiles();
  const source = files.find((f) => f.id === id || f.own === id);
  if (!source) throw new UserError(`Codex の会話が見つかりません: ${id}`);
  const { header, records, notes, revision } = readRecords(source, files);
  const { events, skipped } = toEvents(records);
  return {
    tool: "codex",
    id: source.id,
    revision,
    cwd: plainPath(header.cwd),
    branch: typeof header.git?.branch === "string" ? header.git.branch : "",
    startedAt: String(header.timestamp ?? ""),
    events,
    skipped,
    notes: [...notes, ...importedFrom(source.id, events)],
  };
}
