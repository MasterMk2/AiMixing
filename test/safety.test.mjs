import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { NAME } from "../src/common.mjs";
import { redact } from "../src/secrets.mjs";
import { call, imported, reply, result, rollout, run, sandbox, snapshot, user } from "./helpers.mjs";

// 本物の鍵に見える文字列をファイルに残さないように、つなげて作る。
const x = (n, c = "a1B2") => c.repeat(Math.ceil(n / c.length)).slice(0, n);
const FAKE = {
  pem: ["-----BEGIN RSA PRIVATE", " KEY-----\n", x(64), "\n", x(40), "\n-----END RSA PRIVATE", " KEY-----"].join(""),
  pemCut: ["-----BEGIN PRIVATE", " KEY-----\n", x(64)].join(""),
  anthropic: `sk-${"ant"}-api03-${x(40)}`,
  openai: `sk-${"proj"}-${x(40)}`,
  github: `gh${"p"}_${x(36)}`,
  githubFine: `github_${"pat"}_${x(50)}`,
  aws: `AK${"IA"}${x(16, "A1B2")}`,
  google: `AI${"za"}${x(35)}`,
  slack: `xo${"xb"}-${x(30)}`,
  discord: `M${x(25)}.${x(6)}.${x(38)}`,
  jwt: `ey${"J"}${x(20)}.ey${"J"}${x(30)}.${x(30)}`,
};

test("よくある形の鍵を伏せる", () => {
  for (const [name, secret] of Object.entries(FAKE)) {
    const out = redact(`前 ${secret} 後`);
    assert.ok(!out.includes(secret.slice(-20)) && out.includes("[伏せ字"), name);
    assert.ok(out.startsWith("前 "), name);
  }
});

test("名前から分かるパスワードを伏せ、名前は残す", () => {
  const cases = [
    ['DB_PASSWORD=hunter2hunter2', "DB_PASSWORD="],
    ["export API_KEY=abcdef123456\r", "export API_KEY="],
    ['"client_secret": "abc def 123"', '"client_secret": "'],
    ["password: hunter22", "password: "],
    ['\\"password\\": \\"abc def\\"', '\\"password\\": \\"'],
    ["Authorization: Bearer abcdefghijklmnop1234", "Authorization: Bearer "],
    ["postgres://app:pa55word@db/x", "postgres://app:"],
  ];
  for (const [text, kept] of cases) assert.match(redact(text), new RegExp(`^${kept.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\[伏せ字`), text);
});

test("ふつうの文章やコードは変えない", () => {
  for (const text of [
    "パスワードを忘れたときの画面を作って", "const token = await getToken();", "token: string;", "max_tokens=4096",
    "https://example.com:8080/path?a=b@c", "git@github.com:a/b.git", "password: string", "commit 0f2a1c9d4b6e8f1027384950a1b2c3d4e5f60718",
    "ask-me-anything-about-this-very-long-kebab-name",
  ]) assert.equal(redact(text), text);
});

test("とても長い入力でも遅くならない", () => {
  const started = performance.now();
  for (const unit of ["a.", "\n", " ", "token-", "-----BEGIN PRIVATE KEY-----", "eyJ", "a://", "password=\"", "M"]) redact(unit.repeat(300_000 / unit.length));
  assert.ok(performance.now() - started < 10_000, `${performance.now() - started} ms`);
});

test("鍵は、会話にも、控えにも、画面にも出ない", (t) => {
  const box = sandbox(t);
  const all = Object.values(FAKE);
  const text = all.join("\n");
  rollout(box, {
    records: [
      user(`${FAKE.github} を使って`), reply(text),
      call("c1", "shell", { command: ["curl", "-H", `x: ${text}`], env: { password: "correct horse", nested: [{ api_key: "zzz" }] } }), result("c1", text),
    ],
  });
  const listed = run(box, ["list", "codex"]).out;
  const dry = run(box, ["copy", "codex", "claude", "latest", "--dry-run"]).out;
  assert.deepEqual([...fs.readdirSync(box.claude), ...fs.readdirSync(box.own)], [], "--dry-run は何も書かない");
  const { out, raw } = imported(box, ["latest"]);
  const written = Object.values({ ...snapshot(box.claude), ...snapshot(box.own) }).map((b) => Buffer.from(b, "base64").toString()).join("\n");
  for (const place of [listed, dry, out, raw, written]) {
    for (const secret of [...all, "correct horse", "zzz"]) assert.ok(!place.includes(secret.slice(-16)), secret.slice(0, 6));
  }
  assert.match(out, /伏せた文字列: /);
});

test("書くのは会話1つと自分の控えだけで、もとの記録と既存の会話には触らない", (t) => {
  const box = sandbox(t);
  const old = path.join(box.claude, "projects", "old", "old.jsonl");
  fs.mkdirSync(path.dirname(old), { recursive: true });
  fs.writeFileSync(old, "old\n");
  fs.writeFileSync(path.join(box.claude, "history.jsonl"), "history\n");
  rollout(box, { records: [user("x")] });
  const [codex, claude] = [snapshot(box.codex), snapshot(box.claude)];
  const { file } = imported(box, ["latest"]);
  assert.deepEqual(snapshot(box.codex), codex);
  const after = snapshot(box.claude);
  for (const [name, body] of Object.entries(claude)) assert.equal(after[name], body, name);
  assert.deepEqual(Object.keys(after).filter((name) => !(name in claude)), [path.relative(box.claude, file)]);
  assert.deepEqual(Object.keys(snapshot(box.own)), ["copies.jsonl"]);
  if (process.platform !== "win32") assert.equal(fs.statSync(file).mode & 0o777, 0o600);
});

test("ほかのプログラムを動かさず、決めた場所の外に書かない（Node の制限をかけて動かす）", (t) => {
  const box = sandbox(t);
  rollout(box, { records: [user("x"), reply("y")] });
  const node = ["--permission", "--allow-fs-read=*", `--allow-fs-write=${path.join(box.claude, "*")}`, `--allow-fs-write=${path.join(box.own, "*")}`];
  assert.equal(imported(box, ["latest"], { node }).lines.length, 3);
});

const root = fileURLToPath(new URL("..", import.meta.url));
const sources = ["bin", "src"].flatMap((dir) =>
  fs.readdirSync(path.join(root, dir), { recursive: true }).filter((name) => name.endsWith(".mjs")).map((name) => path.join(root, dir, name)),
);

test("通信やほかのプログラムの実行につながる部品を使わない", () => {
  const allowed = new Set(["node:crypto", "node:fs", "node:os", "node:path", "node:util", "node:zlib"]);
  assert.ok(sources.length >= 8);
  for (const file of sources) {
    const source = fs.readFileSync(file, "utf8");
    for (const [, name] of source.matchAll(/\bfrom\s+"([^"]+)"/g)) assert.ok(name.startsWith(".") || allowed.has(name), `${file}: ${name}`);
    assert.equal(source.match(/^import\b/gm)?.length ?? 0, source.match(/^import\b.*\bfrom\s+"/gm)?.length ?? 0, file);
    assert.ok(!/\bimport\s*\(|\brequire\s*\(|\bfetch\s*\(|\beval\s*\(|new Function|WebSocket|process\.binding|getBuiltinModule/.test(source), file);
  }
  const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
  for (const key of ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"]) assert.equal(pkg[key], undefined);
  for (const hook of ["preinstall", "install", "postinstall", "prepare"]) assert.equal(pkg.scripts[hook], undefined);
});

test("道具ごとのファイルは、自分では書かない", () => {
  for (const file of sources.filter((name) => name.includes(`${path.sep}tools${path.sep}`))) {
    assert.ok(!/\b(write\w*|append\w*|rename\w*|rm\w*|unlink\w*|mkdir\w*|copyFile\w*|cp\w*|symlink\w*|link|truncate\w*|chmod\w*)Sync\b|createWriteStream|fs\.promises/.test(fs.readFileSync(file, "utf8")), file);
  }
});

test("名前は package.json だけに書く", () => {
  assert.match(NAME, /^[a-z][a-z0-9]*$/);
  for (const file of sources) assert.ok(!fs.readFileSync(file, "utf8").toLowerCase().includes(NAME), file);
});
