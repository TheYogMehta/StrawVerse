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
  assert.match(t.screen(), /\[x\] EP 1/);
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
