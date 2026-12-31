// Claude Code の会話として書き出す形を作る。ここでは書かない。
//
// 形は公開の約束ではなく、更新で変わることがある。合わせて確かめた版を TESTED に書く。
// 確かめ方: npm run check-claude
import { createHash, randomUUID } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { preamble } from "../conversation.mjs";

export const label = "Claude Code";
export const TESTED = "2.1.358";

const home = () => process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude");
const id32 = () => randomUUID().replaceAll("-", "");

/**
 * 会話を置くフォルダの名前。英数字以外を `-` にしたもので、200字を超える分は切られる。
 * https://code.claude.com/docs/en/sessions#where-transcripts-are-stored
 * 切ったあとに付く値の作り方は公開されていない。長い場所では一覧に出ないかもしれないが、
 * `claude --resume <ID>` はほかのフォルダも探すので、ID を渡せば開ける。
 */
export function folderName(cwd) {
  const name = cwd.replace(/[^a-zA-Z0-9]/g, "-");
  return name.length <= 200 ? name : `${name.slice(0, 200)}-${createHash("sha256").update(cwd).digest("hex").slice(0, 12)}`;
}

/** 書くファイルと中身と、続け方を返す。 */
export function render(conversation, { cwd, from }) {
  const session = randomUUID();
  const rows = [];
  let clock = Date.parse(conversation.startedAt) || Date.now();

  const add = (type, message, timestamp, extra) => {
    clock = Math.max(clock, Date.parse(timestamp) || 0); // 時刻が前に戻らないようにする
    rows.push({
      parentUuid: rows.at(-1)?.uuid ?? null,
      isSidechain: false,
      userType: "external",
      entrypoint: "cli",
      cwd,
      sessionId: session,
      version: TESTED,
      gitBranch: conversation.branch,
      type,
      message: { role: type, ...message },
      uuid: randomUUID(),
      timestamp: new Date(clock).toISOString(),
      ...extra,
    });
  };
  const answer = (block, stop_reason, timestamp) =>
    add("assistant", {
      id: `msg_${id32()}`,
      type: "message",
      model: "<synthetic>", // Claude が答えたことにしない。続きのモデルの選び方にも影響させない
      content: [block],
      stop_reason,
      stop_sequence: null,
      usage: { input_tokens: 0, output_tokens: 0 },
    }, timestamp);

  add("user", { content: preamble(conversation, from) }, undefined, { isMeta: true });
  for (const event of conversation.events) {
    if (event.kind === "user") {
      add("user", { content: event.text }, event.timestamp);
    } else if (event.kind === "assistant") {
      answer({ type: "text", text: event.text }, "end_turn", event.timestamp);
    } else {
      // 呼び出しのすぐ後ろに結果を置く。組になっていないと、続けたときに断られる。
      const id = `toolu_${id32()}`;
      const name = `${conversation.tool}_${event.name.replace(/[^\w-]/g, "_")}`.slice(0, 64);
      answer({ type: "tool_use", id, name, input: event.input }, "tool_use", event.timestamp);
      const content = event.output === undefined ? "[結果の記録がありません]" : event.output.trim() ? event.output : "[出力なし]";
      add("user", { content: [{ type: "tool_result", tool_use_id: id, content }] }, event.timestamp);
    }
  }
  return {
    id: session,
    file: path.join(home(), "projects", folderName(cwd), `${session}.jsonl`),
    text: rows.map((row) => JSON.stringify(row)).join("\n") + "\n",
    resume: `claude --resume ${session}`,
  };
}
