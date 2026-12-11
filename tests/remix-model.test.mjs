import test from "node:test";
import assert from "node:assert/strict";
import {
  PATH, REMIX_PATHS, REMIX_STORAGE_KEY, createRemix, editRemix, deriveRemix, undoRemix,
  replayRemix, encodeRemix, decodeRemix, loadRemix, saveRemix, clearRemix,
} from "../src/remix/model.ts";

const fragment = blob => "#remix=" + Buffer.from(JSON.stringify(blob)).toString("base64url");

test("initial snapshot has a stable uint32 seed, seven virtual files, original project order", () => {
  const a = createRemix(42);
  assert.deepEqual(a, createRemix(42));
  assert.equal(Object.keys(a.files).length, 7);
  assert.equal(deriveRemix(a.files).seed, 42);
  assert.equal(deriveRemix(a.files).order, "main-first");
  assert.equal(deriveRemix(a.files).phase, "auto");
  assert.throws(() => createRemix(2**32));
});

test("preset, direct edits and shell writes share canonical, atomic file updates", () => {
  const a = createRemix(9);
  const b = editRemix(a, { [PATH.phase]: "dawn\n", [PATH.subtitle]: "肩上的白昼 ☀️\n", [PATH.seed]: "0007\n" });
  assert.equal(deriveRemix(b.files).subtitle, "肩上的白昼 ☀️");
  assert.equal(deriveRemix(b.files).phase, "dawn");
  assert.equal(b.files[PATH.seed], "7");
  assert.equal(b.events.length, 1);
  assert.equal(editRemix(b, { [PATH.phase]: "dawn" }), b);
  assert.deepEqual(undoRemix(b), a);
  assert.throws(() => editRemix(b, { [PATH.phase]: "night", [PATH.seed]: "bad" }));
  assert.equal(b.files[PATH.phase], "dawn");
});

test("invalid edits reject unknown paths, control characters, malformed or oversize stars/cards", () => {
  const a = createRemix(4);
  for (const [path, value] of [
    ["__proto__", "yes"], ["/site/../../index.html", "bad"], [PATH.phase, "morning"],
    [PATH.subtitle, "\u0000home"], [PATH.seed, "-1"], [PATH.seed, "Infinity"], [PATH.order, "custom"],
    [PATH.stars, "null"], [PATH.stars, '{"x":""}'],
    [PATH.stars, '[{"label":"star","x":50,"y":105}]'],
    [PATH.stars, '[{"label":"star","x":10,"y":10,"color":["pink"]}]'],
    [PATH.stars, JSON.stringify(Array(33).fill({label:"n",x:50,y:50}))],
    [PATH.css, "界".repeat(2049)], [PATH.html, "before\u0001after"],
  ]) assert.throws(() => editRemix(a, { [path]: value }));
});

test("stars canonicalize coordinates, unicode, whitespace without retaining unknown properties", () => {
  const a = editRemix(createRemix(4), { [PATH.stars]: '[{"x":20.12345,"label":" 星 ","y":42,"color":"violet"}]' });
  const expected = [{x:20.123, y:42, label:"星", color:"violet"}];
  assert.deepEqual(deriveRemix(a.files).stars, expected);
  assert.throws(() => editRemix(a, {[PATH.stars]: '[{"x":2,"y":2,"label":"a","html":"bad"}]'}));
});

test("a share reproduces every retained frame and can branch without retaining redo history", () => {
  let a = createRemix(0);
  for (let i = 0; i < 65; i++) {
    a = editRemix(a, { [PATH.subtitle]: `变化 ${i} 🌠` });
  }
  a = editRemix(a, { [PATH.html]: "<h2>自己的工作台</h2>", [PATH.css]: "h2{color:cyan}" });
  assert.equal(a.events.length, 32);
  const hash = encodeRemix(a);
  assert.match(hash, /^#remix=[A-Za-z0-9_-]+$/);
  const imported = decodeRemix(hash);
  assert.deepEqual(imported, a);
  for (let i = 0; i <= a.events.length; i++)
    assert.deepEqual(replayRemix(imported, i).files, replayRemix(a, i).files);
  assert.equal(deriveRemix(undoRemix(imported).files).subtitle, "变化 64 🌠");
  const b = editRemix(replayRemix(imported, 1), {[PATH.subtitle]: "分支"});
  assert.equal(b.events.length, 2);
  assert.equal(a.files[PATH.subtitle], "变化 64 🌠");
});

test("share decoder refuses unknown protocol, extra values, repeated paths, commands and oversized payloads", () => {
  const valid = decodeRemix(encodeRemix(createRemix(1024)));
  assert.deepEqual(valid, createRemix(1024));
  for (const value of [
    "#top", "#remix=%bogus!", "#remix=a", "#remix=" + "x".repeat(65536),
    fragment([2, 0, [], []]), fragment([1, -1, [], []]), fragment([1, 42, [[0,"a"],[0,"b"]], []]),
    fragment([1, 42, [], [[[8, "invalid"]]]]), fragment([1, 42, [], [{"cmd":"echo foo"}]]),
    fragment([1, 42, [], [[[1, "bad-phase"]]]]), fragment([1, 42, [], [], "extra"]),
  ]) assert.throws(() => decodeRemix(value));
});

test("persistence is explicit, handles unavailable storage and ignores malformed saved data", () => {
  const bag = new Map();
  const storage = {getItem: k => bag.get(k) ?? null, setItem:(k,v) => {bag.set(k,v)}, removeItem:k=>{bag.delete(k)}};
  const a = editRemix(createRemix(2), { [PATH.order]: "side-first" });
  assert.equal(loadRemix(storage), null);
  assert.ok(saveRemix(storage, a));
  assert.deepEqual(loadRemix(storage), a);
  storage.setItem(REMIX_STORAGE_KEY, '{"evil":42}');
  assert.equal(loadRemix(storage), null);
  assert.ok(clearRemix(storage));
  assert.equal(bag.size, 0);
  assert.equal(saveRemix({setItem(){throw Error("quota exceeded")}}, a), false);
  assert.equal(REMIX_PATHS.includes("/site/hero/subtitle.txt"), true);
});
