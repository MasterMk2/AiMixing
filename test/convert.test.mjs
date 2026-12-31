import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { plainPath } from "../src/common.mjs";
import { folderName } from "../src/tools/claude.mjs";
import { CLI, ID, call, contents, imported, item, reply, result, rollout, run, sandbox, user } from "./helpers.mjs";

/** Claude の API が受け付ける並びになっているか。 */
function assertAcceptable(lines) {
  let parent = null;
  let time = "";
  for (const line of lines) {
    assert.equal(line.parentUuid, parent);
    parent = line.uuid;
    assert.ok(line.timestamp >= time);
    time = line.timestamp;
    assert.equal(line.message.role, line.type);
    if (typeof line.message.content === "string") assert.ok(line.message.content);
  }
  assert.equal(lines[0].type, "user");
  lines.forEach((line, i) => {
    const block = line.message.content[0];
    if (block?.type === "text") assert.deepEqual(Object.keys(block), ["type", "text"]);
    if (block?.type === "tool_use") {
      assert.match(block.name, /^codex_[\w-]{1,58}$/);
      assert.equal(Object.prototype.toString.call(block.input), "[object Object]");
      const next = lines[i + 1].message.content[0];
      assert.equal(next.type, "tool_result");
      assert.equal(next.tool_use_id, block.id);
      assert.ok(next.content);
    }
    if (block?.type === "tool_result") assert.equal(lines[i - 1].message.content[0].type, "tool_use");
  });
}

test("発言、返事、道具の順に取り込む", (t) => {
  const box = sandbox(t);
  rollout(box, { meta: { git: { branch: "main" } }, records: [user("こんにちは"), reply("はい"), call("c1", "shell", { command: "ls" }), result("c1", "a.txt")] });
  const { lines, out } = imported(box, ["latest"]);
  assertAcceptable(lines);
  assert.equal(lines.length, 5);
  assert.equal(lines[1].message.content, "こんにちは");
  assert.equal(lines[2].message.content[0].text, "はい");
  assert.deepEqual(lines[3].message.content[0].input, { command: "ls" });
  assert.equal(lines[4].message.content[0].content, "a.txt");
  assert.equal(lines[1].gitBranch, "main");
  assert.match(out, /発言 1、返事 1、道具 1/);
});

test("並べて動かした道具も、欠けた結果も、必ず組にする", (t) => {
  const box = sandbox(t);
  rollout(box, {
    records: [
      user("頼む"),
      call("c1", "a", {}), call("c2", "b.c/d", {}), reply("途中"), result("c2", "2"), result("c1", ""),
      call("c3", "x".repeat(200), {}), result("gone", "持ち主のいない結果"),
      item({ type: "custom_tool_call", call_id: "c4", name: "apply_patch", input: "*** Begin Patch" }),
      item({ type: "custom_tool_call_output", call_id: "c4", output: [{ type: "input_text", text: "done" }, { type: "input_image", image_url: "data:image/png;base64,AAAA" }] }),
      item({ type: "local_shell_call", call_id: "c5", action: { type: "exec", command: ["ls"] } }),
    ],
  });
  const { lines, raw } = imported(box, ["latest"]);
  assertAcceptable(lines);
  const results = lines.map((l) => l.message.content[0]).filter((b) => b.type === "tool_result").map((b) => b.content);
  assert.deepEqual(results, ["[出力なし]", "2", "[結果の記録がありません]", "done\n[画像 は取り込んでいません]", "[結果の記録がありません]"]);
  assert.ok(!raw.includes("持ち主のいない結果"));
  assert.ok(!raw.includes("AAAA"));
});

test("Codex 向けの指示は、どこにあっても本人の発言として渡さない", (t) => {
  const box = sandbox(t);
  rollout(box, {
    records: [
      item({ type: "message", role: "developer", content: [{ type: "input_text", text: "DEV-RULE" }] }),
      user("# AGENTS.md instructions for /x\n<INSTRUCTIONS>AGENTS-RULE</INSTRUCTIONS>", "<environment_context>ENV</environment_context>"),
      { ...user("KIND-RULE"), payload: { ...user("KIND-RULE").payload, internal_chat_message_metadata_passthrough: { content_item_kinds: ["hooks.additional_context"] } } },
      user("本題"),
      reply("はい"),
      item({ type: "message", role: "developer", content: [{ type: "input_text", text: "DEV-LATER" }] }),
      user("<environment_context>ENV2</environment_context>", "続き"),
      item({ type: "reasoning", summary: [{ type: "summary_text", text: "THINKING" }], encrypted_content: "x" }),
      item({ type: "brand_new_kind", text: "NEW" }),
    ],
  });
  const { lines, raw, out } = imported(box, ["latest"]);
  assertAcceptable(lines);
  assert.deepEqual(contents(lines).slice(1).map((c) => (typeof c === "string" ? c : c[0].text)), ["本題", "はい", "続き"]);
  for (const word of ["DEV-", "AGENTS-RULE", "KIND-RULE", "ENV", "THINKING", "NEW"]) assert.ok(!raw.includes(word), word);
  assert.match(out, /取り込まなかったもの: developer の指示 2、差し込まれた説明 2、reasoning 1、brand_new_kind 1/);
});

test("Codex で取り消したやりとりは入れない", (t) => {
  const box = sandbox(t);
  rollout(box, {
    records: [user("1"), reply("一"), user("2"), reply("二"), user("3"), reply("三"), { type: "event_msg", payload: { type: "thread_rolled_back", num_turns: 2 } }, user("4")],
  });
  assert.deepEqual(contents(imported(box, ["latest"]).lines).slice(1).map((c) => (typeof c === "string" ? c : c[0].text)), ["1", "一", "4"]);
});

test("巻き戻しや枝分かれで別のファイルにある前半をつなぐ", (t) => {
  const box = sandbox(t);
  rollout(box, { n: 1, records: [user("A"), reply("a"), user("消した")] });
  rollout(box, { n: 1, revert: 8, start: 3, minute: 5, meta: { history_base: { thread_id: ID(1), end_ordinal_exclusive: 3, end_byte_offset: 0 } }, records: [user("B"), reply("b")] });
  rollout(box, { n: 2, start: 5, minute: 9, meta: { history_base: { thread_id: ID(8), end_ordinal_exclusive: 5, end_byte_offset: 0 } }, records: [user("C")] });
  const texts = (args) => contents(imported(box, args).lines).slice(1).map((c) => (typeof c === "string" ? c : c[0].text));
  assert.deepEqual(texts([ID(2)]), ["A", "a", "B", "C"]);
  assert.deepEqual(texts([ID(1)]), ["A", "a", "B", "b"]);
  assert.equal(run(box, ["list", "codex"]).out.match(new RegExp(ID(1), "g")).length, 1);
});

test("前半が見つからなければ、そう書く", (t) => {
  const box = sandbox(t);
  rollout(box, { start: 9, meta: { history_base: { thread_id: ID(77), end_ordinal_exclusive: 9, end_byte_offset: 0 } }, records: [user("後半")] });
  const { out, lines } = imported(box, ["latest"]);
  assert.match(out, /取り込めたのは後半だけです/);
  assert.match(lines[0].message.content, /取り込めたのは後半だけです/);
});

test("互いを指す壊れた記録でも止まる", (t) => {
  const box = sandbox(t);
  rollout(box, { n: 1, meta: { history_base: { thread_id: ID(2), end_ordinal_exclusive: 9 } }, records: [user("x")] });
  rollout(box, { n: 2, meta: { history_base: { thread_id: ID(1), end_ordinal_exclusive: 9 } }, records: [user("y")] });
  assert.match(imported(box, [ID(1)]).out, /後半だけ/);
});

test("書きかけの行は飛ばして知らせる", (t) => {
  const box = sandbox(t);
  rollout(box, { records: [user("x")], tail: 'null\n{"timestamp":"2026' });
  assert.match(imported(box, ["latest"]).out, /読めない行が 2 行/);
});

test("圧縮された記録も読む", (t) => {
  const box = sandbox(t);
  const { file, text } = rollout(box, { dir: "archived_sessions", records: [user("圧縮")] });
  fs.writeFileSync(`${file}.zst`, zlib.zstdCompressSync(Buffer.from(text)));
  fs.rmSync(file);
  assert.equal(imported(box, ["latest"]).lines[1].message.content, "圧縮");
});

test("同じ会話は二重に取り込まず、進んだ会話は取り込み直す", (t) => {
  const box = sandbox(t);
  const { file } = rollout(box, { records: [user("x")] });
  const first = imported(box, ["latest"]);
  assert.match(imported(box, ["latest"]).out, new RegExp(`取り込み済み[\\s\\S]*${first.session}`));
  fs.appendFileSync(file, JSON.stringify({ ordinal: 2, ...user("y") }) + "\n");
  const second = imported(box, ["latest"]);
  assert.notEqual(second.session, first.session);
  assert.equal(second.lines.length, 3);
  assert.equal(fs.readFileSync(first.file, "utf8"), first.raw);
  fs.rmSync(second.file);
  assert.notEqual(imported(box, ["latest"]).session, second.session);
});

test("--last と --tool-chars で減らせる", (t) => {
  const box = sandbox(t);
  rollout(box, { records: [user("1"), user("2"), call("c", "t", { text: "i".repeat(500) }), result("c", "o".repeat(500)), user("3")] });
  const { lines, out } = imported(box, ["latest", "--last", "2", "--tool-chars", "100"]);
  assertAcceptable(lines);
  assert.equal(lines[1].message.content, "2");
  assert.match(lines[2].message.content[0].input.text, /400 字を省略/);
  assert.match(lines[3].message.content[0].content, /400 字を省略/);
  assert.match(out, /最後の 2 回分/);
});

test("一覧は、このフォルダで本人が行った会話だけを出す", (t) => {
  const box = sandbox(t);
  rollout(box, { n: 1, records: [user("ここ\u001b[31mの\u202e会話")] });
  rollout(box, { n: 2, cwd: path.join(box.root, "other"), records: [user("よそ")] });
  rollout(box, { n: 3, meta: { source: { subagent: "review" } }, records: [user("下請け")] });
  rollout(box, { n: 4, meta: { thread_source: "guardian_review" }, records: [user("見張り")] });
  rollout(box, { n: 5, meta: { source: { custom: "ide" } }, records: [user("別の入口")] });
  const here = run(box, ["list", "codex"]).out;
  assert.match(here, /別の入口/);
  assert.match(here, /ここ \[31mの 会話/);
  assert.ok(!/よそ|下請け|見張り|\u001b|\u202e/.test(here));
  const all = run(box, ["list", "codex", "--all"]).out;
  assert.match(all, /よそ/);
  assert.ok(!/下請け|見張り/.test(all));
  assert.equal(run(box, ["list", "codex", "--all", "--limit", "1"]).out.match(/発言/g).length, 1);
});

test("Windows の場所を、Claude Code と同じ名前のフォルダに置く", (t) => {
  assert.equal(folderName("D:\\MyApp"), "D--MyApp");
  assert.equal(folderName("D:\\【x】日本語\\a b"), "D---x-----a-b");
  assert.equal(folderName("/home/user/x"), "-home-user-x");
  assert.equal(folderName(`/${"a".repeat(300)}`).length, 213);
  assert.equal(plainPath("\\\\?\\D:\\x"), "D:\\x");
  assert.equal(plainPath("\\\\?\\UNC\\nas\\x"), "\\\\nas\\x");
  const box = sandbox(t);
  const { id } = rollout(box, { cwd: "\\\\?\\D:\\MyApp", records: [user("x")] });
  const { project, lines } = imported(box, [id]);
  assert.equal(project, "D--MyApp");
  assert.equal(lines[1].cwd, "D:\\MyApp");
});

test("記録の中の場所で、置き場所の外に書かせない", (t) => {
  const box = sandbox(t);
  const { id } = rollout(box, { cwd: "/../../../../etc/../x", records: [user("x")] });
  const { file } = imported(box, [id]);
  assert.equal(path.dirname(path.dirname(file)), path.join(box.claude, "projects"));
});

test("間違った指定は、書かずに断る", (t) => {
  const box = sandbox(t);
  rollout(box, { records: [user("x")] });
  const copy = ["copy", "codex", "claude"];
  for (const args of [copy, [...copy, "../x"], [...copy, ID(99)], [...copy, "latest", "--last", "0"], [...copy, "latest", "extra"], ["copy", "claude", "codex", "latest"], ["copy", "codex", "nope", "latest"], ["list"], ["list", "constructor"], ["nope"], ["--nope"]]) {
    const { code, err } = run(box, args);
    assert.equal(code, 1, args.join(" "));
    assert.ok(err && !/at file:/.test(err), err);
  }
  assert.deepEqual([...fs.readdirSync(box.claude), ...fs.readdirSync(box.own)], []);
});

test("Claude Code から Codex に取り込まれた会話は、そう知らせる", (t) => {
  const box = sandbox(t);
  const original = path.join(box.root, ".claude", "projects", "x", `${ID(50)}.jsonl`);
  fs.mkdirSync(path.dirname(original), { recursive: true });
  fs.writeFileSync(original, "{}\n");
  rollout(box, { n: 1, records: [user("a"), reply("b")] });
  rollout(box, { n: 2, records: [user("a"), reply("[external_agent_tool_call: Bash]\ncommand: ls\n[/external_agent_tool_call]")] });
  rollout(box, { n: 3, records: [user("a"), reply("ふつうの会話")] });
  fs.writeFileSync(path.join(box.codex, "external_agent_session_imports.json"), JSON.stringify({ records: [{ source_path: original, imported_thread_id: ID(1) }] }));
  const { out, lines } = imported(box, [ID(1)]);
  assert.match(out, new RegExp(`もともと Claude Code で行われ.*claude --resume ${ID(50)} で開けます`));
  assert.match(lines[0].message.content, /もともと Claude Code で行われ/);
  assert.match(imported(box, [ID(2)]).out, /もともと別の道具で行われ/);
  assert.ok(!/もともと/.test(imported(box, [ID(3)]).out));
  assert.equal(run(box, ["list", "codex"]).out.match(/※ .*もともと/g).length, 2);
  fs.rmSync(original);
  assert.match(run(box, ["copy", "codex", "claude", ID(1), "--last", "1", "--dry-run"]).out, /元の会話のファイルは、もうありません/);
});

test("使い方は、書き換えずに貼れる形で出す", (t) => {
  const { out } = run(sandbox(t), []);
  assert.ok(out.includes(`node "${CLI}" list codex --all`));
  assert.ok(!/[<>]/.test(out));
});

test("本人が書いた、目印に似た文章は残す", (t) => {
  const box = sandbox(t);
  const texts = ["<skill> タグの使い方を教えて", "# AGENTS.md instructions を日本語にして", "<div>これを直して</div>"];
  rollout(box, { records: texts.map((text) => user(text)) });
  assert.deepEqual(contents(imported(box, ["latest"]).lines).slice(1), texts);
});
