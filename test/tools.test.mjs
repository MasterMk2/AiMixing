// どの道具にも守らせる約束。道具を足すと、ここが自動で一緒に確かめる。
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { checkConversation, clean, keepLast, preamble } from "../src/conversation.mjs";
import { TOOLS, readable, writable } from "../src/tools/index.mjs";

const sample = {
  tool: "codex",
  id: "x",
  revision: "1",
  cwd: "/work",
  branch: "main",
  startedAt: "2026-12-31T00:00:00.000Z",
  events: [
    { kind: "user", text: "ひとつめ" },
    { kind: "assistant", text: "こたえ" },
    { kind: "tool", name: "shell", input: { command: "うごかす" }, output: "できあがり" },
    { kind: "user", text: "ふたつめ" },
  ],
  skipped: {},
  notes: ["伝えること"],
};

test("名前と役割がそろっている", () => {
  assert.ok(readable.length && writable.length);
  for (const [name, tool] of Object.entries(TOOLS)) {
    assert.match(name, /^[a-z][a-z0-9-]*$/);
    assert.ok(tool.label);
    assert.ok(tool.load || tool.render);
    if (tool.load) assert.equal(typeof tool.list, "function");
  }
});

for (const name of writable) {
  test(`${name}: 会話を全部、説明つきで書き出す`, () => {
    const before = structuredClone(sample);
    const made = TOOLS[name].render(sample, { cwd: "/work", from: "Codex" });
    assert.deepEqual(sample, before, "渡した会話を書き換えない");
    assert.ok(path.isAbsolute(made.file));
    assert.ok(made.resume.includes(made.id));
    for (const line of preamble(sample, "Codex").split("\n")) assert.ok(made.text.includes(line), line);
    const places = ["ひとつめ", "こたえ", "うごかす", "できあがり", "ふたつめ"].map((word) => made.text.indexOf(word));
    assert.ok(places.every((place, i) => place > (places[i - 1] ?? 0)), "順番どおり");
    assert.notEqual(TOOLS[name].render(sample, { cwd: "/work", from: "Codex" }).file, made.file, "毎回新しいファイル");
  });
}

test("約束と違う形は、書き出す前に止める", () => {
  assert.equal(checkConversation(sample), sample);
  for (const change of [
    { revision: undefined }, { notes: undefined }, { events: [{ kind: "user", text: " " }] }, { events: [{ kind: "system", text: "x" }] },
    { events: [{ kind: "tool", name: "x", input: "文字列" }] }, { events: [{ kind: "tool", name: "x", input: {}, output: null }] },
  ]) assert.throws(() => checkConversation({ ...sample, ...change }), TypeError);
});

test("最後の何回分かにする", () => {
  assert.deepEqual(keepLast(sample, 1).events.map((e) => e.text), ["ふたつめ"]);
  assert.equal(keepLast(sample, 1).notes.length, 2);
  assert.equal(keepLast(sample, 2), sample);
  assert.equal(keepLast(sample, 9), sample);
});

test("整えても、もとの会話は変えない", () => {
  const before = structuredClone(sample);
  clean(sample, { toolChars: 1 });
  assert.deepEqual(sample, before);
});
