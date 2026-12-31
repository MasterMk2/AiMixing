// 取り込んだ会話を、入っている Claude Code が本当に読めるかを確かめる。
//
// 作り物の会話を一時フォルダに取り込み、このパソコンの中だけの偽の API につないだ Claude Code で
// 開いて、Claude に送られる中身を調べる。本物の API は呼ばないので、利用枠は減らない。
// ふだんの ~/.claude と ~/.codex には触らない。Claude Code を更新したあとに動かす。
import fs from "node:fs";
import http from "node:http";
import { spawn } from "node:child_process";
import { sandbox, rollout, user, reply, call, result, imported } from "../test/helpers.mjs";

const box = sandbox();
const requests = [];
const server = http.createServer((req, res) => {
  let body = "";
  req.on("data", (chunk) => (body += chunk));
  req.on("end", () => {
    if (!req.url.includes("/v1/messages") || req.url.includes("count_tokens")) {
      res.writeHead(404, { "content-type": "application/json" }).end("{}");
      return;
    }
    const sent = JSON.parse(body);
    requests.push(sent);
    const message = { id: "msg_check", type: "message", role: "assistant", model: sent.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } };
    if (!sent.stream) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ...message, content: [{ type: "text", text: "OK" }], stop_reason: "end_turn" }));
      return;
    }
    res.writeHead(200, { "content-type": "text/event-stream" });
    const event = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
    event("message_start", { message });
    event("content_block_start", { index: 0, content_block: { type: "text", text: "" } });
    event("content_block_delta", { index: 0, delta: { type: "text_delta", text: "OK" } });
    event("content_block_stop", { index: 0 });
    event("message_delta", { delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 1 } });
    event("message_stop", {});
    res.end();
  });
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));

let failed = true;
try {
  rollout(box, {
    records: [
      user("合言葉は、あさがお、です"),
      reply("覚えました"),
      call("c1", "shell", { command: ["echo", "hi"] }),
      result("c1", "hi-from-tool"),
      reply("動かしました"),
    ],
  });
  const { session } = imported(box, ["latest"]);
  const keep = ["PATH", "Path", "PATHEXT", "SystemRoot", "SYSTEMROOT", "TEMP", "TMP", "ComSpec", "COMSPEC", "APPDATA", "LOCALAPPDATA", "ProgramFiles", "CLAUDE_CODE_GIT_BASH_PATH"];
  const env = {
    ...Object.fromEntries(keep.filter((key) => process.env[key]).map((key) => [key, process.env[key]])),
    HOME: box.root,
    USERPROFILE: box.root,
    CLAUDE_CONFIG_DIR: box.claude,
    ANTHROPIC_BASE_URL: `http://127.0.0.1:${server.address().port}`,
    ANTHROPIC_API_KEY: "dummy-not-a-real-key",
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
    DISABLE_AUTOUPDATER: "1",
  };
  const windows = process.platform === "win32";
  const run = (args) =>
    new Promise((done, reject) => {
      const child = spawn("claude", args, { cwd: box.work, env, shell: windows, timeout: 60_000 });
      let out = "";
      child.stdout.on("data", (chunk) => (out += chunk));
      child.stderr.on("data", (chunk) => (out += chunk));
      child.stdin.end();
      child.on("error", reject);
      child.on("close", (code) => done({ code, out: out.trim() }));
    });

  const version = await run(["--version"]);
  console.log(`Claude Code: ${version.out}`);
  const resumed = await run(["-p", "--resume", session, "NEXT-PROMPT"]);
  const main = requests.find((r) => JSON.stringify(r.messages).includes("NEXT-PROMPT"));
  if (process.argv.includes("--show")) console.log(JSON.stringify(main?.messages, null, 1), resumed);

  const sent = JSON.stringify(main?.messages ?? []);
  const checks = {
    "会話を開ける": resumed.code === 0 && Boolean(main),
    "Codex の会話だという説明が届く": sent.includes("Codex で行われた会話を取り込んだ記録"),
    "利用者の発言が届く": sent.includes("あさがお"),
    "Codex の返事が届く": sent.includes("覚えました") && sent.includes("動かしました"),
    "道具の呼び出しと結果が組になって届く": (main?.messages ?? []).some((m, i, all) => {
      const use = Array.isArray(m.content) && m.content.find((c) => c.type === "tool_use" && c.name === "codex_shell");
      const next = all[i + 1]?.content;
      return use && Array.isArray(next) && next.some((c) => c.type === "tool_result" && c.tool_use_id === use.id && JSON.stringify(c).includes("hi-from-tool"));
    }),
    "モデルが取り込みの影響を受けない": Boolean(main) && main.model.startsWith("claude-"),
  };
  for (const [name, ok] of Object.entries(checks)) console.log(`${ok ? "OK" : "NG"}  ${name}`);
  failed = Object.values(checks).includes(false);
  if (failed) console.log(`\n${resumed.out}\n\n読めなくなっています。docs/tools.md の「Claude Code」を見てください。`);
} finally {
  server.close();
  server.closeAllConnections();
  fs.rmSync(box.root, { recursive: true, force: true });
}
process.exitCode = failed ? 1 : 0;
