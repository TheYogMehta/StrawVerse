-- Watch Together in the player: the room's chat and mic state drawn over the video,
-- in the app's theme colors. StrawVerse drives it with script-message-to calls over
-- IPC; what is typed here and the talk key go back as client messages.
local input = require "mp.input"
local unpack = unpack or table.unpack

local VISIBLE_SEC = 10 -- a new message stays this long
local MIC_NOTE_SEC = 2.5 -- "Mic off" after a change
local MAX_ON_SCREEN = 5
local MAX_HISTORY = 12 -- shown while typing
local WRAP = 44 -- characters per line
local NAME_MAX = 24

local RES_Y = 720
local FONT_SIZE = 19
local PAD_X, PAD_Y, RADIUS = 12, 7, 8
local BAR_W = 3 -- the accent stripe on chat cards
local GAP = 8
local MARGIN_X = 32
local BOTTOM = 112 -- clear of the player's controls
local CARD_ALPHA = "&H24&" -- about 86% opaque
-- Measured and drawn in the same font, so cards fit their text.
local FONT = mp.get_property("platform") == "windows" and "Segoe UI"
    or mp.get_property("osd-font", "sans-serif")

local overlay = mp.create_osd_overlay("ass-events")
local meter = mp.create_osd_overlay("ass-events") -- measures text, never shown
meter.hidden, meter.compute_bounds = true, true
local sizes = {} -- measured text; emptied when the window size changes
local TEST = mp.get_opt("watchtogether-test") == "yes"
local room = false
local typing = false
local mic = { on = false, ptt = false, changed_at = -1e9 }
local messages = {}
local colors = {}

local function ass_color(hex, fallback)
    local r, g, b = tostring(hex or ""):match("^#(%x%x)(%x%x)(%x%x)$")
    if not r then return fallback end
    return ("&H%s%s%s&"):format(b, g, r):upper()
end

local function set_theme(accent, text, muted, bg, live)
    colors = {
        accent = ass_color(accent, "&HED3A7C&"),
        text = ass_color(text, "&HF6F4F3&"),
        muted = ass_color(muted, "&HAFA39C&"),
        bg = ass_color(bg, "&H1F1816&"),
        live = ass_color(live, "&H4444EF&"),
    }
end
set_theme()

-- Room text is shown as text, never as ASS tags.
local function esc(s)
    s = s:gsub("\\", "\\\239\187\191"):gsub("{", "\\{"):gsub("}", "\\}")
    return s
end

local function chars(s)
    local list = {}
    for c in s:gmatch("[%z\1-\127\194-\244][\128-\191]*") do list[#list + 1] = c end
    return list
end

local function shorten(s, n)
    local c = chars(s)
    if #c <= n then return s end
    return table.concat(c, "", 1, n - 1) .. "…"
end

-- Word wrap by characters; a word longer than a line is cut. first_used: characters
-- already taken on the first line (the sender's name).
local function wrap(s, first_used)
    local lines, line, used = {}, "", first_used or 0
    local function push()
        lines[#lines + 1] = line
        line, used = "", 0
    end
    for word in s:gmatch("%S+") do
        local c = chars(word)
        local sep = line ~= "" and 1 or 0
        if used > 0 and used + sep + #c > WRAP then push() end
        while #c > WRAP - used do
            local take = WRAP - used
            line = line .. table.concat(c, "", 1, take)
            c = { unpack(c, take + 1) }
            push()
        end
        if #c > 0 then
            sep = line ~= "" and 1 or 0
            line = line .. (sep == 1 and " " or "") .. table.concat(c)
            used = used + sep + #c
        end
    end
    if line ~= "" or #lines == 0 then lines[#lines + 1] = line end
    return lines
end

local function osd_size()
    local d = mp.get_property_native("osd-dimensions") or {}
    local w, h = tonumber(d.w) or 0, tonumber(d.h) or 0
    if w > 0 and h > 0 then return math.floor(RES_Y * w / h + 0.5), RES_Y end
    return 1280, RES_Y
end

-- Size of some ASS text as drawn: width, height and the top offset of its ink.
local function measure(text, w, h)
    local k = w .. "x" .. h .. text
    if not sizes[k] then
        meter.res_x, meter.res_y = w, h
        meter.data = "{\\an7\\pos(0,0)\\bord0\\shad0\\q2\\fn" .. FONT .. "}" .. text
        local b = meter:update()
        if b and b.x1 then
            sizes[k] = { b.x1, b.y1 - b.y0, b.y0 }
        else -- no bounds from this mpv: estimate
            local n = select(2, text:gsub("\\N", "")) + 1
            sizes[k] = { #chars(text:gsub("{[^}]*}", "")) * FONT_SIZE * 0.5 / n, n * FONT_SIZE * 1.2, 0 }
        end
    end
    return sizes[k][1], sizes[k][2], sizes[k][3]
end

local function rounded(w, h, r)
    local k = r * 0.552 -- circle-like corners
    return ("m %g 0 l %g 0 b %g 0 %g %g %g %g l %g %g b %g %g %g %g %g %g l %g %g b %g %g %g %g %g %g l 0 %g b 0 %g %g 0 %g 0")
        :format(r, w - r, w - r + k, w, r - k, w, r, w, h - r,
            w, h - r + k, w - r + k, h, w - r, h, r, h,
            r - k, h, 0, h - r + k, 0, h - r, r, r - k, r - k, r)
end

local function shape(x, y, w, h, r, color, alpha)
    return ("{\\an7\\pos(%g,%g)\\bord0\\shad0\\blur0.6\\1c%s\\1a%s\\p1}%s{\\p0}")
        :format(x, y, color, alpha, rounded(w, h, r))
end

-- A rounded card around some text; (x, bottom) is its bottom-left corner.
-- Returns the ASS lines and the card's height.
local function card(out, x, bottom, text, bar, w, h)
    local tw, th, top = measure(text, w, h)
    local inset = bar and (BAR_W + 4) or 0
    local cw, ch = tw + PAD_X * 2 + inset, th + PAD_Y * 2
    local y = bottom - ch
    out[#out + 1] = shape(x, y, cw, ch, RADIUS, colors.bg, CARD_ALPHA)
    if bar then out[#out + 1] = shape(x + 6, y + 6, BAR_W, ch - 12, 1.5, bar, "&H00&") end
    out[#out + 1] = ("{\\an7\\pos(%g,%g)\\bord0\\shad0\\q2\\fn%s}%s")
        :format(x + PAD_X + inset, y + PAD_Y - top, FONT, text)
    return ch
end

local function message_text(m)
    if m.kind == "system" then
        local lines = wrap(m.text, 0)
        for i, l in ipairs(lines) do lines[i] = esc(l) end
        return ("{\\fs%d\\i1\\1c%s}%s"):format(FONT_SIZE - 2, colors.muted, table.concat(lines, "\\N"))
    end
    local name = shorten(m.name ~= "" and m.name or "Guest", NAME_MAX)
    local lines = wrap(m.text, #chars(name) + 2)
    for i, l in ipairs(lines) do lines[i] = esc(l) end
    local name_color = m.kind == "own" and colors.text or colors.accent
    return ("{\\fs%d\\b1\\1c%s}%s{\\b0\\1c%s}  %s"):format(
        FONT_SIZE, name_color, esc(name), colors.text, table.concat(lines, "\\N"))
end

local function render()
    local w, h = osd_size()
    overlay.res_x, overlay.res_y = w, h
    local now = mp.get_time()
    local out = {}

    if room then
        local shown = {}
        for i = #messages, 1, -1 do
            local m = messages[i]
            if typing then
                if #shown < MAX_HISTORY then table.insert(shown, 1, m) end
            elseif not m.history and now - m.at < VISIBLE_SEC and #shown < MAX_ON_SCREEN then
                table.insert(shown, 1, m)
            end
        end
        local bottom = h - BOTTOM
        for i = #shown, 1, -1 do
            local m = shown[i]
            local bar = m.kind == "chat" and colors.accent or (m.kind == "own" and colors.muted) or nil
            bottom = bottom - card(out, MARGIN_X, bottom, message_text(m), bar, w, h) - GAP
        end
        if typing then
            local title = #shown == 0 and "NO MESSAGES YET" or "ROOM CHAT"
            card(out, MARGIN_X, bottom, ("{\\fs12\\fsp1.5\\b1\\1c%s}%s{\\b0\\fsp0\\1c%s}     Enter to send  ·  Esc to close")
                :format(colors.text, title, colors.muted), nil, w, h)
        end

        if mic.on or now - mic.changed_at < MIC_NOTE_SEC then
            local hint = mic.ptt and (mic.on and "Release T to stop" or "Hold T to talk")
                or (mic.on and "T to mute" or "T to unmute")
            local badge = mic.on
                and ("{\\1c%s}●{\\1c%s}  Mic on"):format(colors.live, colors.text)
                or ("{\\1c%s}Mic off"):format(colors.text)
            local text = ("{\\fs16\\b1}%s{\\b0\\fs13\\1c%s}    %s"):format(badge, colors.muted, hint)
            local tw, th, top = measure(text, w, h)
            local bw, bh = tw + PAD_X * 2, th + PAD_Y * 2
            local x, y = w - MARGIN_X - bw, 26
            out[#out + 1] = shape(x, y, bw, bh, bh / 2, colors.bg, CARD_ALPHA)
            out[#out + 1] = ("{\\an7\\pos(%g,%g)\\bord0\\shad0\\q2\\fn%s}%s")
                :format(x + PAD_X, y + PAD_Y - top, FONT, text)
        end
    end

    overlay.data = table.concat(out, "\n")
    overlay:update()
    -- Only for the overlay tests: it holds the (decrypted) chat.
    if TEST then mp.set_property("user-data/strawverse-overlay", overlay.data) end
end

-- Typing in the player: Enter opens a line, Enter sends, Esc closes.
local function open_chat()
    if typing or not room then return end
    typing = true
    render()
    input.get({
        prompt = "Message:",
        submit = function(text)
            text = tostring(text or ""):gsub("^%s+", ""):gsub("%s+$", "")
            if text ~= "" then mp.commandv("script-message", "strawverse-chat-send", text) end
            input.terminate()
        end,
        closed = function()
            typing = false
            render()
        end,
    })
end

local function set_room(on)
    room = on
    messages = {} -- the app sends the recent chat again with every "on"
    if on then
        mp.add_key_binding("ENTER", "strawverse-chat-open", open_chat)
        mp.add_key_binding("KP_ENTER", "strawverse-chat-open-kp", open_chat)
    else
        mp.remove_key_binding("strawverse-chat-open")
        mp.remove_key_binding("strawverse-chat-open-kp")
        if typing then input.terminate() end
    end
    render()
end

mp.register_script_message("strawverse-room", function(state, accent, text, muted, bg, live)
    if accent then set_theme(accent, text, muted, bg, live) end
    set_room(state == "on")
end)

-- kind: "chat", "own" or "system"; when: "now", or "history" (only shown while typing).
mp.register_script_message("strawverse-chat", function(kind, name, text, when)
    if type(text) ~= "string" or text == "" then return end
    if kind ~= "own" and kind ~= "system" then kind = "chat" end
    messages[#messages + 1] = {
        kind = kind, name = name or "", text = text,
        history = when == "history", at = mp.get_time(),
    }
    while #messages > 50 do table.remove(messages, 1) end
    render()
    if when ~= "history" then mp.add_timeout(VISIBLE_SEC + 0.05, render) end
end)

-- quiet: just the state (a new player), without the short "Mic off" note.
mp.register_script_message("strawverse-mic", function(state, mode, show)
    mic.on, mic.ptt = state == "on", mode == "ptt"
    if show ~= "quiet" then
        mic.changed_at = mp.get_time()
        mp.add_timeout(MIC_NOTE_SEC + 0.05, render)
    end
    render()
end)

-- "Show player" in the app: un-minimize and bring this window above the others.
mp.register_script_message("strawverse-raise", function()
    mp.set_property_native("window-minimized", false)
    if mp.get_property_native("ontop") then return end
    mp.set_property_native("ontop", true)
    mp.add_timeout(0.3, function() mp.set_property_native("ontop", false) end)
end)

mp.observe_property("osd-dimensions", "native", function()
    sizes = {}
    render()
end)

-- The talk key: a tap toggles the mic; with push to talk, it is on while T is held.
mp.add_key_binding("t", "strawverse-talk", function(e)
    if e.event == "down" or e.event == "up" or e.event == "press" then
        mp.commandv("script-message", "strawverse-talk-event", e.event)
    end
end, { complex = true })
