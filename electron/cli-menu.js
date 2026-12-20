// Keyboard menus for the interactive command line. No dependencies: readline keypress events.
// Takes its input and output as arguments so tests can drive it without a terminal.

const QUIT = Symbol("quit");
const CLEAR = "\x1b[2J\x1b[3J\x1b[H";
const INVERSE = "\x1b[7m";
const DIM = "\x1b[2m";
const RESET = "\x1b[0m";

// First visible row of a list so the cursor stays on screen.
function scrollStart(count, cursor, height) {
  if (count <= height) return 0;
  const start = cursor - Math.floor(height / 2);
  return Math.min(Math.max(0, start), count - height);
}

function fit(text, width) {
  const s = String(text);
  return s.length > width ? s.slice(0, Math.max(0, width - 3)) + "..." : s;
}

// Next selectable row from `from` in direction `step` (wraps; stays put if none).
function nextEnabled(items, from, step) {
  for (let i = 1; i <= items.length; i++) {
    const idx = (from + step * i + items.length * i) % items.length;
    if (!items[idx].disabled) return idx;
  }
  return from;
}

function renderList({ header, items, cursor, checked, footer, width, height }) {
  const headerLines = header ? String(header).split("\n") : [];
  const listHeight = Math.max(3, height - headerLines.length - 4);
  const start = scrollStart(items.length, cursor, listHeight);
  const rows = items.slice(start, start + listHeight).map((item, i) => {
    const idx = start + i;
    const box = checked ? (checked.has(idx) ? "[x] " : "[ ] ") : "";
    const text = fit(
      `${idx === cursor ? "> " : "  "}${box}${item.label}`,
      width - 1,
    );
    if (item.disabled) return DIM + text + RESET;
    return idx === cursor ? INVERSE + text + RESET : text;
  });
  const more =
    items.length > listHeight
      ? `${DIM}  ${start + 1}-${Math.min(items.length, start + listHeight)} of ${items.length}${RESET}`
      : "";
  return (
    CLEAR +
    headerLines.map((l) => fit(l, width - 1)).join("\n") +
    (headerLines.length ? "\n\n" : "") +
    rows.join("\n") +
    "\n" +
    more +
    `\n${DIM}${fit(footer, width - 1)}${RESET}`
  );
}

function createMenus({ keys, write, size }) {
  const nextKey = () =>
    new Promise((resolve) =>
      keys.once("keypress", (str, key = {}) => resolve({ str, ...key })),
    );
  const dims = () => {
    const s = size() || {};
    return { width: s.columns || 80, height: s.rows || 24 };
  };

  // Arrow-key list. Resolves to the chosen item's value, null for back (Esc), QUIT for q.
  async function select({ header = "", items, cursor = 0 }) {
    if (!items.some((i) => !i.disabled)) return null;
    let pos =
      items[cursor] && !items[cursor].disabled
        ? cursor
        : nextEnabled(items, cursor, 1);
    const footer = "Up/Down move  Enter choose  Esc back  q quit";
    for (;;) {
      write(renderList({ header, items, cursor: pos, footer, ...dims() }));
      const k = await nextKey();
      const page = Math.max(1, dims().height - 8);
      if (k.name === "up" || k.str === "k") pos = nextEnabled(items, pos, -1);
      else if (k.name === "down" || k.str === "j")
        pos = nextEnabled(items, pos, 1);
      else if (k.name === "pageup")
        pos = nextEnabled(items, Math.max(0, pos - page) + 1, -1);
      else if (k.name === "pagedown")
        pos = nextEnabled(items, Math.min(items.length - 1, pos + page) - 1, 1);
      else if (k.name === "home") pos = nextEnabled(items, items.length - 1, 1);
      else if (k.name === "end") pos = nextEnabled(items, 0, -1);
      else if (k.name === "return" || k.name === "enter")
        return items[pos].value;
      else if (
        k.name === "escape" ||
        k.name === "backspace" ||
        k.name === "left"
      )
        return null;
      else if (k.str === "q" && !k.ctrl) return QUIT;
    }
  }

  // Checklist. Resolves to the ticked values (in list order), null for back.
  async function multiSelect({ header = "", items, checked = [] }) {
    if (!items.length) return null;
    const ticks = new Set(checked);
    let pos = 0;
    const footer =
      "Up/Down move  Space tick  a all/none  Enter confirm  Esc back";
    for (;;) {
      write(
        renderList({
          header,
          items,
          cursor: pos,
          checked: ticks,
          footer,
          ...dims(),
        }),
      );
      const k = await nextKey();
      const page = Math.max(1, dims().height - 8);
      if (k.name === "up" || k.str === "k")
        pos = (pos - 1 + items.length) % items.length;
      else if (k.name === "down" || k.str === "j")
        pos = (pos + 1) % items.length;
      else if (k.name === "pageup") pos = Math.max(0, pos - page);
      else if (k.name === "pagedown")
        pos = Math.min(items.length - 1, pos + page);
      else if (k.name === "home") pos = 0;
      else if (k.name === "end") pos = items.length - 1;
      else if (k.name === "space" || k.str === " ") {
        if (ticks.has(pos)) ticks.delete(pos);
        else ticks.add(pos);
      } else if (k.str === "a" && !k.ctrl) {
        if (ticks.size === items.length) ticks.clear();
        else items.forEach((_, i) => ticks.add(i));
      } else if (k.name === "return" || k.name === "enter") {
        return items.filter((_, i) => ticks.has(i)).map((i) => i.value);
      } else if (
        k.name === "escape" ||
        k.name === "backspace" ||
        k.name === "left"
      ) {
        return null;
      }
    }
  }

  // One line of text (Enter = done, Esc = back -> null).
  async function input(prompt) {
    let text = "";
    write(`\n${prompt}`);
    for (;;) {
      const k = await nextKey();
      if (k.name === "return" || k.name === "enter") {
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
    write(`\n${DIM}${text}${RESET}`);
    await nextKey();
  }

  return { select, multiSelect, input, waitKey, clear: () => write(CLEAR) };
}

module.exports = { createMenus, renderList, scrollStart, nextEnabled, QUIT };
