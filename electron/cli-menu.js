// Keyboard menus for the interactive command line. No dependencies: readline keypress events.
// Takes its input and output as arguments so tests can drive it without a terminal.

const QUIT = Symbol("quit");
const CLEAR = "\x1b[2J\x1b[3J\x1b[H";
const ANSI = /\x1b\[[0-9;]*m/g;

const plainText = (s) => String(s).replace(ANSI, "");

// Colors of the app's default theme; all no-ops when color is off.
function makeColors(enabled) {
  const sgr = (open) => (s) =>
    enabled ? `\x1b[${open}m${s}\x1b[0m` : String(s);
  const fg = (r, g, b) => sgr(`38;2;${r};${g};${b}`);
  return {
    enabled,
    bold: sgr("1"),
    dim: sgr("2"),
    accent: fg(167, 139, 250), // the app's purple, a bit lighter for dark terminals
    pink: fg(236, 72, 153),
    green: fg(74, 222, 128),
    red: fg(248, 113, 113),
    yellow: fg(250, 204, 21),
    brand: sgr("1;38;2;255;255;255;48;2;236;72;153"),
    bar: sgr("38;2;230;225;255;48;2;55;40;90"),
    selected: sgr("1;38;2;255;255;255;48;2;91;60;170"),
  };
}

function fit(text, width) {
  const s = String(text);
  if (width <= 0) return "";
  return s.length > width ? s.slice(0, Math.max(0, width - 1)) + "…" : s;
}

// Styled text that is too wide loses its styles and gets cut.
function fitStyled(text, width) {
  return plainText(text).length > width ? fit(plainText(text), width) : text;
}

// First visible row of a list so the cursor stays on screen.
function scrollStart(count, cursor, height) {
  if (count <= height) return 0;
  const start = cursor - Math.floor(height / 2);
  return Math.min(Math.max(0, start), count - height);
}

// Next selectable row from `from` in direction `step` (wraps; stays put if none).
function nextEnabled(items, from, step) {
  for (let i = 1; i <= items.length; i++) {
    const idx = (from + step * i + items.length * i) % items.length;
    if (!items[idx].disabled) return idx;
  }
  return from;
}

// "█████░░░░░" for 0..1.
function progressBar(fraction, width, c = makeColors(false)) {
  const f = Math.min(1, Math.max(0, Number(fraction) || 0));
  const full = Math.round(f * width);
  return c.green("█".repeat(full)) + c.dim("░".repeat(width - full));
}

function titleBar(title, width, c) {
  const brand = " StrawVerse ";
  const rest = fit(
    title ? `  ${title}` : "",
    Math.max(0, width - brand.length),
  );
  return c.brand(brand) + c.bar(rest.padEnd(width - brand.length));
}

function keyHints(hints, c) {
  return hints
    .map(([k, what]) => `${c.bold(k)} ${c.dim(what)}`)
    .join(c.dim("   "));
}

function renderList({
  c,
  title,
  header,
  items,
  cursor,
  checked,
  hints,
  width,
  height,
}) {
  const w = width - 1;
  const headerLines = (
    Array.isArray(header) ? header : header ? String(header).split("\n") : []
  ).map((l) => "  " + fitStyled(l, w - 2));
  const top = [titleBar(title, w, c), ""];
  if (headerLines.length) top.push(...headerLines, "");
  const bottomHeight = 3; // more-indicator, blank, hints
  const listHeight = Math.max(3, height - top.length - bottomHeight);
  const start = scrollStart(items.length, cursor, listHeight);
  const rows = items.slice(start, start + listHeight).map((item, i) => {
    const idx = start + i;
    const on = idx === cursor;
    const box = checked ? (checked.has(idx) ? "[x] " : "[ ] ") : "";
    const room = w - 4 - box.length;
    const label = fit(item.label, room);
    const hint = item.hint ? fit(item.hint, room - label.length - 3) : "";
    const tail = hint ? `   ${hint}` : "";
    if (on) return c.pink(" ›") + c.selected(` ${box}${label}${tail} `);
    if (item.disabled) return c.dim(`   ${box}${label}${tail}`);
    const styledBox = checked
      ? checked.has(idx)
        ? c.green(box)
        : c.dim(box)
      : "";
    return `   ${styledBox}${label}${hint ? c.dim(tail) : ""}`;
  });
  const more =
    items.length > listHeight
      ? c.dim(
          `   ${start + 1}-${Math.min(items.length, start + listHeight)} of ${items.length}`,
        )
      : "";
  const used = top.length + rows.length;
  const filler = Array(Math.max(0, height - used - bottomHeight)).fill("");
  return (
    CLEAR +
    [...top, ...rows, ...filler, more, "", "  " + keyHints(hints, c)].join("\n")
  );
}

function createMenus({ keys, write, size, colors = makeColors(false) }) {
  const c = colors;
  const nextKey = () =>
    new Promise((resolve) =>
      keys.once("keypress", (str, key = {}) => resolve({ str, ...key })),
    );
  const dims = () => {
    const s = size() || {};
    return { width: s.columns || 80, height: s.rows || 24 };
  };
  const page = () => Math.max(1, dims().height - 10);
  const isBack = (k) =>
    k.name === "escape" || k.name === "backspace" || k.name === "left";
  const isEnter = (k) => k.name === "return" || k.name === "enter";

  // Arrow-key list. Resolves to the chosen item's value, null for back (Esc), QUIT for q.
  // items: { label, hint?, value, disabled? }
  async function select({ title = "", header = "", items, cursor = 0 }) {
    if (!items.some((i) => !i.disabled)) return null;
    let pos =
      items[cursor] && !items[cursor].disabled
        ? cursor
        : nextEnabled(items, cursor, 1);
    const hints = [
      ["↑↓", "move"],
      ["enter", "choose"],
      ["esc", "back"],
      ["q", "quit"],
    ];
    for (;;) {
      write(
        renderList({ c, title, header, items, cursor: pos, hints, ...dims() }),
      );
      const k = await nextKey();
      if (k.name === "up" || k.str === "k") pos = nextEnabled(items, pos, -1);
      else if (k.name === "down" || k.str === "j")
        pos = nextEnabled(items, pos, 1);
      else if (k.name === "pageup")
        pos = nextEnabled(items, Math.max(0, pos - page()) + 1, -1);
      else if (k.name === "pagedown")
        pos = nextEnabled(
          items,
          Math.min(items.length - 1, pos + page()) - 1,
          1,
        );
      else if (k.name === "home") pos = nextEnabled(items, items.length - 1, 1);
      else if (k.name === "end") pos = nextEnabled(items, 0, -1);
      else if (isEnter(k)) return items[pos].value;
      else if (isBack(k)) return null;
      else if (k.str === "q" && !k.ctrl) return QUIT;
    }
  }

  // Checklist. Resolves to the ticked values (in list order), null for back.
  async function multiSelect({ title = "", header = "", items, checked = [] }) {
    if (!items.length) return null;
    const ticks = new Set(checked);
    let pos = 0;
    for (;;) {
      const hints = [
        ["↑↓", "move"],
        ["space", "tick"],
        ["a", "all/none"],
        ["enter", ticks.size ? `download ${ticks.size}` : "confirm"],
        ["esc", "back"],
      ];
      write(
        renderList({
          c,
          title,
          header,
          items,
          cursor: pos,
          checked: ticks,
          hints,
          ...dims(),
        }),
      );
      const k = await nextKey();
      if (k.name === "up" || k.str === "k")
        pos = (pos - 1 + items.length) % items.length;
      else if (k.name === "down" || k.str === "j")
        pos = (pos + 1) % items.length;
      else if (k.name === "pageup") pos = Math.max(0, pos - page());
      else if (k.name === "pagedown")
        pos = Math.min(items.length - 1, pos + page());
      else if (k.name === "home") pos = 0;
      else if (k.name === "end") pos = items.length - 1;
      else if (k.name === "space" || k.str === " ") {
        if (ticks.has(pos)) ticks.delete(pos);
        else ticks.add(pos);
      } else if (k.str === "a" && !k.ctrl) {
        if (ticks.size === items.length) ticks.clear();
        else items.forEach((_, i) => ticks.add(i));
      } else if (isEnter(k)) {
        return items.filter((_, i) => ticks.has(i)).map((i) => i.value);
      } else if (isBack(k)) {
        return null;
      }
    }
  }

  // One line of text (Enter = done, Esc = back -> null). With a title it gets its own screen.
  async function input(prompt, { title, header } = {}) {
    let text = "";
    if (title !== undefined) {
      const { width } = dims();
      const lines = [titleBar(title, width - 1, c), ""];
      for (const l of [].concat(header || []))
        lines.push("  " + fitStyled(l, width - 3));
      if (header) lines.push("");
      write(
        CLEAR +
          lines.join("\n") +
          "\n  " +
          keyHints(
            [
              ["enter", "ok"],
              ["esc", "back"],
            ],
            c,
          ) +
          "\n\n",
      );
      write(`  ${c.pink("›")} ${c.bold(prompt)} `);
    } else {
      write(`\n${prompt}`);
    }
    for (;;) {
      const k = await nextKey();
      if (isEnter(k)) {
        write("\n");
        return text;
      }
      if (k.name === "escape") {
        write("\n");
        return null;
      }
      if (k.name === "backspace") {
        if (text) {
          text = text.slice(0, -1);
          write("\b \b");
        }
      } else if (
        k.str &&
        !k.ctrl &&
        !k.meta &&
        k.str >= " " &&
        k.str.length === 1
      ) {
        text += k.str;
        write(k.str);
      }
    }
  }

  async function waitKey(text = "Press any key to continue") {
    write(`\n  ${c.dim(text)}`);
    await nextKey();
  }

  // A plain screen with the title bar, for downloads and messages.
  function screen(title) {
    write(CLEAR + titleBar(title, dims().width - 1, c) + "\n\n");
  }

  return {
    select,
    multiSelect,
    input,
    waitKey,
    screen,
    clear: () => write(CLEAR),
  };
}

module.exports = {
  createMenus,
  makeColors,
  progressBar,
  renderList,
  scrollStart,
  nextEnabled,
  plainText,
  QUIT,
};
