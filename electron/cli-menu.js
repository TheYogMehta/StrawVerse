// Keyboard menus for the interactive command line. No dependencies: readline keypress events.
// Takes its input and output as arguments so tests can drive it without a terminal.
// Only characters the default Windows console fonts have (WGL4): no rounded corners or emoji.

const QUIT = Symbol("quit");
const CLEAR = "\x1b[2J\x1b[3J\x1b[H";
const ANSI = /\x1b\[[0-9;]*m/g;

const PINK = [236, 72, 153];
const PURPLE = [139, 92, 246];

const plainText = (s) => String(s).replace(ANSI, "");
const visibleLength = (s) => plainText(s).length;

// Colors of the app's default theme; all no-ops when color is off.
function makeColors(enabled) {
  const sgr = (open) => (s) =>
    enabled ? `\x1b[${open}m${s}\x1b[0m` : String(s);
  const rgb = (r, g, b) => sgr(`38;2;${r};${g};${b}`);
  const chip = (r, g, b) => sgr(`1;38;2;255;255;255;48;2;${r};${g};${b}`);
  return {
    enabled,
    rgb,
    chip,
    bold: sgr("1"),
    dim: sgr("2"),
    accent: rgb(167, 139, 250), // the app's purple, a bit lighter for dark terminals
    pink: rgb(...PINK),
    green: rgb(74, 222, 128),
    red: rgb(248, 113, 113),
    yellow: rgb(250, 204, 21),
    line: rgb(88, 70, 140), // box borders
    brand: chip(...PINK),
    bar: sgr("38;2;230;225;255;48;2;45;33;75"),
    selected: sgr("1;38;2;255;255;255;48;2;91;60;170"),
    key: sgr("1;38;2;230;225;255;48;2;60;48;100"),
    // Left-to-right color fade over the characters of one line; `shade` characters get it darker.
    gradient(text, from = PINK, to = PURPLE, shade = null) {
      if (!enabled) return text;
      const chars = [...text];
      const last = Math.max(1, chars.length - 1);
      return (
        chars
          .map((ch, i) => {
            if (ch === " ") return ch;
            const k = shade && shade.test(ch) ? 0.45 : 1; // the logo outline reads as a shadow
            const mix = (a, b) => Math.round((a + ((b - a) * i) / last) * k);
            return `\x1b[38;2;${mix(from[0], to[0])};${mix(from[1], to[1])};${mix(from[2], to[2])}m${ch}`;
          })
          .join("") + "\x1b[0m"
      );
    },
  };
}

// 5-pixel-high letters, drawn two pixel rows per text row with half blocks.
const FONT = {
  S: [".###", "#...", ".##.", "...#", "###."],
  T: ["#####", "..#..", "..#..", "..#..", "..#.."],
  R: ["###.", "#..#", "###.", "#.#.", "#..#"],
  A: [".##.", "#..#", "####", "#..#", "#..#"],
  W: ["#...#", "#...#", "#.#.#", "##.##", "#...#"],
  V: ["#...#", "#...#", "#...#", ".#.#.", "..#.."],
  E: ["####", "#...", "###.", "#...", "####"],
};

function bigText(word) {
  const pixels = [0, 1, 2, 3, 4, 5].map((y) =>
    [...word]
      .map((ch) => FONT[ch][y] || ".".repeat(FONT[ch][0].length))
      .join("."),
  );
  const lines = [];
  for (let y = 0; y < 6; y += 2) {
    let line = "";
    for (let x = 0; x < pixels[0].length; x++) {
      const top = pixels[y][x] === "#";
      const bottom = pixels[y + 1][x] === "#";
      line += top && bottom ? "█" : top ? "▀" : bottom ? "▄" : " ";
    }
    lines.push(line.trimEnd());
  }
  return lines;
}

// The large logo for wide terminals: 6 rows, 84 columns.
const LARGE = {
  S: ["███████╗", "██╔════╝", "███████╗", "╚════██║", "███████║", "╚══════╝"],
  T: [
    "████████╗",
    "╚══██╔══╝",
    "   ██║   ",
    "   ██║   ",
    "   ██║   ",
    "   ╚═╝   ",
  ],
  R: ["██████╗ ", "██╔══██╗", "██████╔╝", "██╔══██╗", "██║  ██║", "╚═╝  ╚═╝"],
  A: [" █████╗ ", "██╔══██╗", "███████║", "██╔══██║", "██║  ██║", "╚═╝  ╚═╝"],
  W: [
    "██╗    ██╗",
    "██║    ██║",
    "██║ █╗ ██║",
    "██║███╗██║",
    "╚███╔███╔╝",
    " ╚══╝╚══╝ ",
  ],
  V: [
    "██╗   ██╗",
    "██║   ██║",
    "██║   ██║",
    "╚██╗ ██╔╝",
    " ╚████╔╝ ",
    "  ╚═══╝  ",
  ],
  E: ["███████╗", "██╔════╝", "█████╗  ", "██╔══╝  ", "███████╗", "╚══════╝"],
};

function largeText(word) {
  return [0, 1, 2, 3, 4, 5].map((y) =>
    [...word]
      .map((ch) => LARGE[ch][y])
      .join("")
      .trimEnd(),
  );
}

// The logo that fits the terminal width, or none.
function logo(c, width = 120) {
  if (width >= 90) {
    // Solid blocks in the gradient, the outline a darker purple: a drop shadow.
    return largeText("STRAWVERSE").map((l) =>
      c.gradient(l, PINK, PURPLE, /[╗╔╝╚═║]/),
    );
  }
  if (width >= 56) return bigText("STRAWVERSE").map((l) => c.gradient(l));
  return null;
}

function fit(text, width) {
  const s = String(text);
  if (width <= 0) return "";
  return s.length > width ? s.slice(0, Math.max(0, width - 1)) + "…" : s;
}

// Styled text that is too wide loses its styles and gets cut.
function fitStyled(text, width) {
  return visibleLength(text) > width ? fit(plainText(text), width) : text;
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

// A panel: lines inside a thin border, with an optional title in the top edge.
function box(lines, width, c, title = "") {
  const inner = width - 4;
  const name = title ? fit(plainText(title), inner - 2) : "";
  const top = name
    ? c.line("┌─ ") +
      c.bold(c.accent(name)) +
      c.line(" " + "─".repeat(Math.max(0, width - 5 - name.length)) + "┐")
    : c.line("┌" + "─".repeat(width - 2) + "┐");
  const body = lines.map((l) => {
    const text = fitStyled(l, inner);
    return (
      c.line("│") +
      " " +
      text +
      " ".repeat(Math.max(0, inner - visibleLength(text))) +
      " " +
      c.line("│")
    );
  });
  return [top, ...body, c.line("└" + "─".repeat(width - 2) + "┘")];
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
    .map(([k, what]) => `${c.key(` ${k} `)} ${c.dim(what)}`)
    .join("  ");
}

// Screen parts above a list: a banner (main menu) or the title bar, then a panel and/or header lines.
function screenTop({ c, title, banner, panel, header, w }) {
  const top = banner
    ? ["", ...banner.map((l) => "  " + fitStyled(l, w - 2)), ""]
    : [titleBar(title, w, c), ""];
  if (panel) {
    const lines = Array.isArray(panel.lines) ? panel.lines : [panel.lines];
    top.push(
      ...box(lines, Math.min(w - 2, 100), c, panel.title).map((l) => " " + l),
      "",
    );
  }
  const headerLines = Array.isArray(header)
    ? header
    : header
      ? String(header).split("\n")
      : [];
  if (headerLines.length) {
    top.push(...headerLines.map((l) => "  " + fitStyled(l, w - 2)), "");
  }
  return top;
}

// items: { label, hint?, icon?, color?, hintColor?, value, disabled? }; color names are keys of c.
function renderList({
  c,
  title,
  banner,
  panel,
  header,
  items,
  cursor,
  checked,
  hints,
  width,
  height,
}) {
  const w = width - 1;
  const top = screenTop({ c, title, banner, panel, header, w });
  const bottomHeight = 3; // scroll position, blank, key hints
  const listHeight = Math.max(3, height - top.length - bottomHeight);
  const start = scrollStart(items.length, cursor, listHeight);
  const rowWidth = Math.min(w - 1, 100);
  const rows = items.slice(start, start + listHeight).map((item, i) => {
    const idx = start + i;
    const tick =
      checked && !item.noTick ? (checked.has(idx) ? "● " : "○ ") : "";
    const icon = item.icon ? `${item.icon} ` : "";
    const room = rowWidth - 4 - tick.length - icon.length;
    const label = fit(item.label, room);
    const hint = item.hint ? fit(item.hint, room - label.length - 3) : "";
    const tail = hint ? `   ${hint}` : "";
    if (idx === cursor) {
      return (
        c.pink(" ►") +
        c.selected(` ${tick}${icon}${label}${tail}`.padEnd(rowWidth - 2))
      );
    }
    if (item.disabled) return c.dim(`   ${tick}${icon}${label}${tail}`);
    const tickStyled = tick
      ? checked.has(idx)
        ? c.green(tick)
        : c.dim(tick)
      : "";
    const iconStyled = icon ? (c[item.color] || c.accent)(icon) : "";
    const tailStyled = hint ? (c[item.hintColor] || c.dim)(tail) : "";
    return `   ${tickStyled}${iconStyled}${label}${tailStyled}`;
  });
  const more =
    items.length > listHeight
      ? c.dim(
          `   ${start > 0 ? "▲" : " "} ${start + 1}-${Math.min(items.length, start + listHeight)} of ${items.length} ${start + listHeight < items.length ? "▼" : ""}`,
        )
      : "";
  const filler = Array(
    Math.max(0, height - top.length - rows.length - bottomHeight),
  ).fill("");
  return (
    CLEAR +
    [...top, ...rows, ...filler, more, "", "  " + keyHints(hints, c)].join("\n")
  );
}

function createMenus({ keys, write, size, colors = makeColors(false) }) {
  const c = colors;
  // Queued, not once(): keys that arrive in one chunk (fast typing, paste, a busy moment)
  // are emitted back to back, before the next nextKey() call could listen again.
  const typedAhead = [];
  let waiting = null;
  keys.on("keypress", (str, key = {}) => {
    const k = { str, ...key };
    if (waiting) {
      const resolve = waiting;
      waiting = null;
      resolve(k);
    } else typedAhead.push(k);
  });
  const nextKey = () =>
    typedAhead.length
      ? Promise.resolve(typedAhead.shift())
      : new Promise((resolve) => (waiting = resolve));
  const dims = () => {
    const s = size() || {};
    return { width: s.columns || 80, height: s.rows || 24 };
  };
  const page = () => Math.max(1, dims().height - 10);
  const isBack = (k) =>
    k.name === "escape" || k.name === "backspace" || k.name === "left";
  const isEnter = (k) => k.name === "return" || k.name === "enter";

  // Arrow-key list. Resolves to the chosen item's value, null for back (Esc), QUIT for q.
  async function select({
    title = "",
    banner,
    panel,
    header,
    items,
    cursor = 0,
  }) {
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
        renderList({
          c,
          title,
          banner,
          panel,
          header,
          items,
          cursor: pos,
          hints,
          ...dims(),
        }),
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
  // With confirmLabel(n) it ends in a confirm row and a Back row, and Enter on an item ticks it.
  async function multiSelect({
    title = "",
    panel,
    header,
    items,
    checked = [],
    confirmLabel,
  }) {
    if (!items.length) return null;
    const ticks = new Set(checked);
    let pos = 0;
    const ticked = () =>
      items.filter((_, i) => ticks.has(i)).map((i) => i.value);
    const toggle = (i) => (ticks.has(i) ? ticks.delete(i) : ticks.add(i));
    for (;;) {
      const rows = confirmLabel
        ? [
            ...items,
            {
              label: confirmLabel(ticks.size),
              hint: ticks.size ? "" : "tick some first",
              icon: "↓",
              color: ticks.size ? "green" : "dim",
              noTick: true,
              action: "confirm",
            },
            {
              label: "Back",
              icon: "«",
              color: "dim",
              noTick: true,
              action: "back",
            },
          ]
        : items;
      const onAction = Boolean(rows[pos]?.action);
      const hints = [
        ["↑↓", "move"],
        ["space", "tick"],
        ["a", "all/none"],
        confirmLabel
          ? ["enter", onAction ? "choose" : "tick"]
          : ["enter", ticks.size ? `download ${ticks.size}` : "confirm"],
        ["esc", "back"],
      ];
      write(
        renderList({
          c,
          title,
          panel,
          header,
          items: rows,
          cursor: pos,
          checked: ticks,
          hints,
          ...dims(),
        }),
      );
      const k = await nextKey();
      const last = rows.length - 1;
      if (k.name === "up" || k.str === "k")
        pos = (pos - 1 + rows.length) % rows.length;
      else if (k.name === "down" || k.str === "j")
        pos = (pos + 1) % rows.length;
      else if (k.name === "pageup") pos = Math.max(0, pos - page());
      else if (k.name === "pagedown") pos = Math.min(last, pos + page());
      else if (k.name === "home") pos = 0;
      else if (k.name === "end") pos = last;
      else if ((k.name === "space" || k.str === " ") && !onAction) toggle(pos);
      else if (k.str === "a" && !k.ctrl) {
        if (ticks.size === items.length) ticks.clear();
        else items.forEach((_, i) => ticks.add(i));
      } else if (isEnter(k)) {
        if (rows[pos].action === "back") return null;
        if (rows[pos].action === "confirm") {
          if (ticks.size) return ticked();
        } else if (confirmLabel) toggle(pos);
        else return ticked();
      } else if (isBack(k)) {
        return null;
      }
    }
  }

  // One line of text (Enter = done, Esc = back -> null). With a title it gets its own screen.
  async function input(prompt, { title, panel, header } = {}) {
    let text = "";
    if (title !== undefined) {
      const w = dims().width - 1;
      const top = screenTop({ c, title, panel, header, w });
      write(
        CLEAR +
          top.join("\n") +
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
      write(`  ${c.pink("►")} ${c.bold(prompt)} `);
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

  async function waitKey(text = "continue") {
    write(`\n\n  ${c.key(" any key ")} ${c.dim(text)}`);
    typedAhead.length = 0; // a key pressed earlier (say during a download) is not the answer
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
  bigText,
  largeText,
  logo,
  box,
  QUIT,
};
