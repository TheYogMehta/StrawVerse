const test = require("node:test");
const assert = require("node:assert");
const { PassThrough } = require("node:stream");
const readline = require("node:readline");
const { createMenus, scrollStart, nextEnabled, QUIT } = require("./cli-menu");

const UP = "\x1b[A";
const DOWN = "\x1b[B";
const ESC = "\x1b";

// Menus on a fake terminal; `press` sends keys one by one after each screen draw.
function fakeTerminal(rows = 24) {
  const keys = new PassThrough();
  readline.emitKeypressEvents(keys);
  let screen = "";
  const menus = createMenus({
    keys,
    write: (s) => (screen += s),
    size: () => ({ columns: 80, rows }),
  });
  const press = async (...seq) => {
    for (const k of seq) {
      await new Promise((r) => setImmediate(r));
      keys.write(k);
    }
  };
  return { menus, press, screen: () => screen };
}

const items = [
  { label: "One", value: 1 },
  { label: "Two", value: 2, disabled: true },
  { label: "Three", value: 3 },
];

test("select moves past disabled rows and wraps", async () => {
  const t = fakeTerminal();
  const p = t.menus.select({ items });
  await t.press(DOWN, "\r");
  assert.strictEqual(await p, 3);
  const p2 = t.menus.select({ items });
  await t.press(UP, "\r"); // wraps from the first row to the last
  assert.strictEqual(await p2, 3);
});

test("select: Esc is back (null), q is quit", async () => {
  const t = fakeTerminal();
  const p = t.menus.select({ items });
  await t.press(ESC);
  assert.strictEqual(await p, null);
  const p2 = t.menus.select({ items });
  await t.press("q");
  assert.strictEqual(await p2, QUIT);
});

test("multiSelect ticks with Space, a toggles all, Esc is back", async () => {
  const t = fakeTerminal();
  const list = [1, 2, 3].map((n) => ({ label: `EP ${n}`, value: n }));
  const p = t.menus.multiSelect({ items: list });
  await t.press(" ", DOWN, DOWN, " ", "\r");
  assert.deepStrictEqual(await p, [1, 3]);
  const p2 = t.menus.multiSelect({ items: list });
  await t.press("a", "\r");
  assert.deepStrictEqual(await p2, [1, 2, 3]);
  const p3 = t.menus.multiSelect({ items: list });
  await t.press("a", "a", "\r");
  assert.deepStrictEqual(await p3, []);
  const p4 = t.menus.multiSelect({ items: list });
  await t.press(" ", ESC);
  assert.strictEqual(await p4, null);
  assert.match(t.screen(), /● EP 1/);
});

test("input types, erases and cancels", async () => {
  const t = fakeTerminal();
  const p = t.menus.input("Search: ");
  await t.press("f", "r", "x", "\x7f", "i", "\r");
  assert.strictEqual(await p, "fri");
  const p2 = t.menus.input("Search: ");
  await t.press("a", ESC);
  assert.strictEqual(await p2, null);
});

test("long lists scroll to keep the cursor visible", async () => {
  assert.strictEqual(scrollStart(5, 4, 10), 0);
  assert.strictEqual(scrollStart(100, 0, 10), 0);
  assert.strictEqual(scrollStart(100, 50, 10), 45);
  assert.strictEqual(scrollStart(100, 99, 10), 90);
  const t = fakeTerminal(12);
  const many = Array.from({ length: 50 }, (_, i) => ({
    label: `Row ${i}`,
    value: i,
  }));
  const p = t.menus.select({ items: many, cursor: 40 });
  await t.press("\r");
  assert.strictEqual(await p, 40);
  assert.match(t.screen(), /Row 40/);
  assert.doesNotMatch(t.screen().split("\x1b[H").pop(), /Row 0\b/);
  assert.match(t.screen(), /of 50/);
});

test("nextEnabled stays put when nothing else is selectable", () => {
  const one = [{ value: 1 }, { value: 2, disabled: true }];
  assert.strictEqual(nextEnabled(one, 0, 1), 0);
  assert.strictEqual(nextEnabled(one, 0, -1), 0);
});

test("progressBar fills by fraction and clamps", () => {
  const { progressBar } = require("./cli-menu");
  assert.strictEqual(progressBar(0, 4), "░░░░");
  assert.strictEqual(progressBar(0.5, 4), "██░░");
  assert.strictEqual(progressBar(2, 4), "████");
  assert.strictEqual(progressBar(NaN, 4), "░░░░");
});

test("screens fill the terminal: title bar on top, keys on the last line", () => {
  const { renderList, makeColors, plainText } = require("./cli-menu");
  const screen = renderList({
    c: makeColors(true),
    title: "Search  ›  frieren",
    header: ["A header line"],
    items: [
      { label: "Frieren", hint: "TV · 28 eps", value: 1 },
      { label: "Hidden", value: 2, disabled: true },
    ],
    cursor: 0,
    hints: [["q", "quit"]],
    width: 60,
    height: 20,
  });
  const lines = plainText(screen.replace("\x1b[2J\x1b[3J\x1b[H", "")).split(
    "\n",
  );
  assert.strictEqual(lines.length, 20);
  assert.match(lines[0], /^ StrawVerse +Search {2}› {2}frieren/);
  assert.strictEqual(lines[0].length, 59);
  assert.match(lines[4], /^ ► Frieren {3}TV · 28 eps/);
  assert.strictEqual(lines[19].trim(), "q  quit");
  assert.ok(
    lines.every((l) => l.length <= 59),
    "no line wider than the terminal",
  );
  assert.doesNotMatch(
    renderList({
      c: makeColors(false),
      title: "",
      items: [{ label: "x", value: 1 }],
      cursor: 0,
      hints: [],
      width: 40,
      height: 10,
    }),
    /\x1b\[[0-9;]*m/,
    "no colors when they are off",
  );
});

test("logo: large when wide, small when narrower, none when tiny", () => {
  const { logo, box, makeColors, plainText } = require("./cli-menu");
  const c = makeColors(true);
  const large = logo(c, 120).map(plainText);
  assert.strictEqual(large.length, 6);
  assert.ok(Math.max(...large.map((l) => l.length)) <= 84);
  const small = logo(c, 70).map(plainText);
  assert.strictEqual(small.length, 3);
  assert.ok(Math.max(...small.map((l) => l.length)) <= 52);
  assert.strictEqual(logo(c, 40), null);
  assert.ok(logo(makeColors(false), 120).every((l) => !/\x1b/.test(l)));

  const panel = box(
    ["short", c.green("styled line"), "x".repeat(80)],
    30,
    c,
    "A title",
  );
  assert.ok(
    panel.map(plainText).every((l) => l.length === 30),
    "every panel line is 30 wide",
  );
  assert.match(plainText(panel[0]), /^┌─ A title ─+┐$/);
});

test("checklist with confirm and Back rows: Enter ticks, rows act", async () => {
  const t = fakeTerminal();
  const list = [1, 2, 3].map((n) => ({ label: `EP ${n}`, value: n }));
  const confirmLabel = (n) => (n ? `Download ${n}` : "Download ticked");
  // Enter ticks EP 1, Space ticks EP 3, then End is Back; Up is the confirm row.
  const p = t.menus.multiSelect({ items: list, confirmLabel });
  await t.press("\r", DOWN, DOWN, " ", "\x1b[F", UP, "\r");
  assert.deepStrictEqual(await p, [1, 3]);
  assert.match(t.screen(), /Download 2/);
  // The confirm row does nothing while nothing is ticked; Back returns null.
  const p2 = t.menus.multiSelect({ items: list, confirmLabel });
  await t.press("\x1b[F", UP, "\r", DOWN, "\r");
  assert.strictEqual(await p2, null);
  assert.match(t.screen(), /Download ticked {3}tick some first/);
});

test("keys that arrive together are all handled (typed fast or pasted)", async () => {
  const t = fakeTerminal();
  const p = t.menus.select({ items });
  await t.press(DOWN + "\r"); // one chunk: Down then Enter
  assert.strictEqual(await p, 3);
  // Typed ahead into the next screen too.
  const p2 = t.menus.input("Title:");
  await t.press("ab\r");
  assert.strictEqual(await p2, "ab");
});

test("a key pressed before 'any key' does not dismiss it", async () => {
  const t = fakeTerminal();
  await t.press("y"); // e.g. the answer to "Stop downloading?"
  let done = false;
  const p = t.menus.waitKey().then(() => (done = true));
  await new Promise((r) => setImmediate(r));
  assert.strictEqual(done, false);
  await t.press("x");
  await p;
  assert.strictEqual(done, true);
});
