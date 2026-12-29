-- mpv-osc-modern by maoiscat
-- email:valarmor@163.com
-- https://github.com/maoiscat/mpv-osc-modern

-- fork by cyl0
-- https://github.com/cyl0/ModernX/

local assdraw = require 'mp.assdraw'
local msg = require 'mp.msg'
local opt = require 'mp.options'
local utils = require 'mp.utils'

--
-- Parameters
--
-- default user option values
-- may change them in osc.conf
local user_opts = {
    showwindowed = true,        -- show OSC when windowed?
    showfullscreen = true,      -- show OSC when fullscreen?
    idlescreen = true,          -- draw logo and text when idle
    scalewindowed = 1.0,        -- scaling of the controller when windowed
    scalefullscreen = 1.0,      -- scaling of the controller when fullscreen
    scaleforcedwindow = 2.0,    -- scaling when rendered on a forced window
    vidscale = true,            -- scale the controller with the video?
    hidetimeout = 1500,         -- duration in ms until the OSC hides if no
                                -- mouse movement. enforced non-negative for the
                                -- user, but internally negative is 'always-on'.
    fadeduration = 250,         -- duration of fade out in ms, 0 = no fade
    minmousemove = 1,           -- minimum amount of pixels the mouse has to
                                -- move between ticks to make the OSC show up
    iamaprogrammer = false,     -- use native mpv values and disable OSC
                                -- internal track list management (and some
                                -- functions that depend on it)
    font = 'mpv-osd-symbols',	-- default osc font
    seekbarhandlesize = 1.0,	-- size ratio of the slider handle, range 0 ~ 1
    seekrange = true,		-- show seekrange overlay
    seekrangealpha = 64,      	-- transparency of seekranges
    seekbarkeyframes = true,    -- use keyframes when dragging the seekbar
    showjump = true,            -- show "jump forward/backward 5 seconds" buttons 
                                -- shift+left-click to step 1 frame and 
                                -- right-click to jump 1 minute
    jumpamount = 5,             -- change the jump amount (in seconds by default)
    jumpiconnumber = true,      -- show different icon when jumpamount is 5, 10, or 30
    jumpmode = 'exact',         -- seek mode for jump buttons. e.g.
                                -- 'exact', 'relative+keyframes', etc.
    title = '${media-title}',   -- string compatible with property-expansion
                                -- to be shown as OSC title
    showtitle = true,		-- show title in OSC
    showonpause = true,         -- whether to disable the hide timeout on pause
    timetotal = true,          	-- display total time instead of remaining time?
    timems = false,             -- Display time down to millliseconds by default
    visibility = 'auto',        -- only used at init to set visibility_mode(...)
    windowcontrols = 'auto',    -- whether to show window controls
    greenandgrumpy = false,     -- disable santa hat
    language = 'eng',		-- eng=English, chs=Chinese
    volumecontrol = true,       -- whether to show mute button and volume slider
    keyboardnavigation = false, -- enable directional keyboard navigation
    chapter_fmt = "Chapter: %s", -- chapter print format for seekbar-hover. "no" to disable
    autoskip_intro = true,      -- automatically skip the intro segment (83s to 141s)
    autoplay_next = true,       -- automatically play the next file in the playlist when hitting the outro (1320s)
}

-- Icons for jump button depending on jumpamount 
local jumpicons = { 
    [5] = {'\239\142\177', '\239\142\163'}, 
    [10] = {'\239\142\175', '\239\142\161'}, 
    [30] = {'\239\142\176', '\239\142\162'}, 
    default = {'\239\142\178	', '\239\142\178'}, -- second icon is mirrored in layout() 
} 

local icons = {
  previous = '\239\142\181',
  next = '\239\142\180',
  play = '\239\142\170',
  pause = '\239\142\167',
  backward = '\239\142\160',
  forward = '\239\142\159',
  audio = '{\\p1}m 7 2 l 19 0 l 19 14 b 19 16.2 17.2 18 15 18 b 12.8 18 11 16.2 11 14 b 11 11.8 12.8 10 15 10 l 17 10 l 17 4.2 l 9 5.5 l 9 16 b 9 18.2 7.2 20 5 20 b 2.8 20 1 18.2 1 16 b 1 13.8 2.8 12 5 12 l 7 12 l 7 2 m 5 14 b 3.9 14 3 14.9 3 16 b 3 17.1 3.9 18 5 18 b 6.1 18 7 17.1 7 16 b 7 14.9 6.1 14 5 14 m 15 12 b 13.9 12 13 12.9 13 14 b 13 15.1 13.9 16 15 16 b 16.1 16 17 15.1 17 14 b 17 12.9 16.1 12 15 12{\\p0}',
  volume = '\239\142\188',
  volume_mute = '\239\142\187',
  sub = '\239\143\147',
  minimize = '\239\133\172',
  fullscreen = '\239\133\173',  
  info = '',
  cloud = '\239\136\159',
  speed = '\239\172\185',
  hd = '\239\135\154',
}

local speed_menu = {
    active = false,
    selected_index = 4,
    last_closed_time = nil,
    speeds = { 0.25, 0.5, 0.75, 1.0, 1.25, 1.5, 1.75, 2.0, 2.25, 2.5, 2.75, 3.0 }
}

-- Localization
local language = {
	['eng'] = {
	    welcome = '{\\fs24\\1c&H0&\\1c&HFFFFFF&}Drop files or URLs to play here.',  -- this text appears when mpv starts
		off = 'OFF',
		na = 'n/a',
		none = 'none',
		video = 'Video',
		audio = 'Audio',
		subtitle = 'Subtitle',
		available = 'Available ',
		track = ' Tracks:',
		playlist = 'Playlist',
		nolist = 'Empty playlist.',
		chapter = 'Chapter',
		nochapter = 'No chapters.',
	},
	['chs'] = {
		welcome = '{\\1c&H00\\bord0\\fs30\\fn微软雅黑 light\\fscx125}MPV{\\fscx100} 播放器',  -- this text appears when mpv starts
		off = '关闭',
		na = 'n/a',
		none = '无',
		video = '视频',
		audio = '音频',
		subtitle = '字幕',
		available = '可选',
		track = '：',
		playlist = '播放列表',
		nolist = '无列表信息',
		chapter = '章节',
		nochapter = '无章节信息',
	},
	['pl'] = {
	    welcome = '{\\fs24\\1c&H0&\\1c&HFFFFFF&}Upuść plik lub łącze URL do odtworzenia.',  -- this text appears when mpv starts
		off = 'WYŁ.',
		na = 'n/a',
		none = 'nic',
		video = 'Wideo',
		audio = 'Ścieżka audio',
		subtitle = 'Napisy',
		available = 'Dostępne ',
		track = ' Ścieżki:',
		playlist = 'Lista odtwarzania',
		nolist = 'Lista odtwarzania pusta.',
		chapter = 'Rozdział',
		nochapter = 'Brak rozdziałów.',
	}
}
opt.read_options(user_opts, 'osc', function(list) update_options(list) end)

local function is_autoskip_intro_enabled()
    local opt_val = mp.get_opt("modernx-autoskip_intro") or mp.get_opt("osc-autoskip_intro")
    if opt_val ~= nil then
        return (opt_val == "yes" or opt_val == "true" or opt_val == true)
    end
    if type(user_opts.autoskip_intro) == "string" then
        return (user_opts.autoskip_intro == "yes" or user_opts.autoskip_intro == "true")
    end
    return user_opts.autoskip_intro == true
end

local function is_autoplay_next_enabled()
    local opt_val = mp.get_opt("modernx-autoplay_next") or mp.get_opt("osc-autoplay_next")
    if opt_val ~= nil then
        return (opt_val == "yes" or opt_val == "true" or opt_val == true)
    end
    if type(user_opts.autoplay_next) == "string" then
        return (user_opts.autoplay_next == "yes" or user_opts.autoplay_next == "true")
    end
    return user_opts.autoplay_next == true
end
-- apply lang opts
local texts = language[user_opts.language]
local osc_param = { -- calculated by osc_init()
    playresy = 0,                           -- canvas size Y
    playresx = 0,                           -- canvas size X
    display_aspect = 1,
    unscaled_y = 0,
    areas = {},
}

local osc_styles = {
    TransBg = '{\\blur100\\bord150\\1c&H000000&\\3c&H000000&}',
    SeekbarBg = '{\\blur0\\bord0\\1c&H444444&}',
    SeekbarFg = '{\\blur1\\bord0\\1c&HF6823B&}',
    VolumebarBg = '{\\blur0\\bord0\\1c&H999999&}',
    VolumebarFg = '{\\blur1\\bord0\\1c&HFFFFFF&}',
    Ctrl1 = '{\\blur0\\bord0\\1c&HFFFFFF&\\3c&HFFFFFF&\\fs36\\fnMaterial-Design-Iconic-Font}',
    Ctrl2 = '{\\blur0\\bord0\\1c&HFFFFFF&\\3c&HFFFFFF&\\fs24\\fnMaterial-Design-Iconic-Font}',
    Ctrl2Flip = '{\\blur0\\bord0\\1c&HFFFFFF&\\3c&HFFFFFF&\\fs24\\fnMaterial-Design-Iconic-Font\\fry180}',
    Ctrl3 = '{\\blur0\\bord0\\1c&HFFFFFF&\\3c&HFFFFFF&\\fs24\\fnMaterial-Design-Iconic-Font}',
    Time = '{\\blur0\\bord0\\1c&HFFFFFF&\\3c&H000000&\\fs17\\fn' .. user_opts.font .. '}',
    Tooltip = '{\\blur1\\bord0.5\\1c&HFFFFFF&\\3c&H000000&\\fs18\\fn' .. user_opts.font .. '}',
    Title = '{\\blur1\\bord0.5\\1c&HFFFFFF&\\3c&H0\\fs17\\q2\\fn' .. user_opts.font .. '}',
    WinCtrl = '{\\blur1\\bord0.5\\1c&HFFFFFF&\\3c&H0\\fs20\\fnmpv-osd-symbols}',
    elementDown = '{\\1c&H999999&}',
    elementHighlight = '{\\blur1\\bord1\\1c&HFFC033&}',
}

-- internal states, do not touch
local state = {
    showtime,                               -- time of last invocation (last mouse move)
    osc_visible = false,
    anistart,                               -- time when the animation started
    anitype,                                -- current type of animation
    animation,                              -- current animation alpha
    mouse_down_counter = 0,                 -- used for softrepeat
    active_element = nil,                   -- nil = none, 0 = background, 1+ = see elements[]
    active_event_source = nil,              -- the 'button' that issued the current event
    rightTC_trem = not user_opts.timetotal, -- if the right timecode should display total or remaining time
    mp_screen_sizeX, mp_screen_sizeY,       -- last screen-resolution, to detect resolution changes to issue reINITs
    initREQ = false,                        -- is a re-init request pending?
    last_mouseX, last_mouseY,               -- last mouse position, to detect significant mouse movement
    mouse_in_window = false,
    message_text,
    message_hide_timer,
    fullscreen = false,
    tick_timer = nil,
    tick_last_time = 0,                     -- when the last tick() was run
    hide_timer = nil,
    cache_state = nil,
    idle = false,
    enabled = true,
    input_enabled = true,
    showhide_enabled = false,
    dmx_cache = 0,
    border = true,
    maximized = false,
    osd = mp.create_osd_overlay('ass-events'),
    mute = false,
    lastvisibility = user_opts.visibility,	-- save last visibility on pause if showonpause
    fulltime = user_opts.timems,
    highlight_element = 'cy_audio',
    chapter_list = {},                      -- sorted by time
    loading_active = false,
    loading_start_time = 0,
    loading_message = nil,
    switching_episode = false,
    paused_for_cache = false,
    seeking = false,
    resume_pos = nil,
    has_next = "yes",
    has_prev = "yes",
}

local thumbfast = {
    width = 0,
    height = 0,
    disabled = true,
    available = false
}

local window_control_box_width = 138
local tick_delay = 0.03

local is_december = os.date("*t").month == 12

--- Automatically disable OSC
local builtin_osc_enabled = mp.get_property_native('osc')
if builtin_osc_enabled then
    mp.set_property_native('osc', false)
end

--


-- WindowControl helpers
function window_controls_enabled()
    val = user_opts.windowcontrols
    if val == 'auto' then
        return (not state.border) or state.fullscreen
    else
        return val ~= 'no'
    end
end



function build_keyboard_controls()

    -- prepare the main button row
    local bottom_button_line = {}
    table.insert(bottom_button_line, 'cy_audio')
    table.insert(bottom_button_line, 'cy_server')
    table.insert(bottom_button_line, 'cy_quality')
    table.insert(bottom_button_line, 'cy_speed')
    table.insert(bottom_button_line, 'cy_sub')
    table.insert(bottom_button_line, 'pl_prev')
    table.insert(bottom_button_line, 'skipback')
    if user_opts.showjump then
        table.insert(bottom_button_line, 'jumpback')
    end
    table.insert(bottom_button_line, 'playpause')
    if user_opts.showjump then
        table.insert(bottom_button_line, 'jumpfrwd')
    end
    table.insert(bottom_button_line, 'skipfrwd')
    table.insert(bottom_button_line, 'pl_next')
    table.insert(bottom_button_line, 'tog_info')
    table.insert(bottom_button_line, 'tog_fs')

    -- build up the main mapping object
    local mapping = {}
    if window_controls_enabled() then
        table.insert(mapping, {
            'minimize',
            'maximize',
            'close'
        })
    end
    table.insert(mapping, {
        'seekbar'
    })
    table.insert(mapping, bottom_button_line)

    return mapping
end


--
-- Helperfunctions
--

function set_osd(res_x, res_y, text)
    if state.osd.res_x == res_x and
       state.osd.res_y == res_y and
       state.osd.data == text then
        return
    end
    state.osd.res_x = res_x
    state.osd.res_y = res_y
    state.osd.data = text
    state.osd.z = 1000
    state.osd:update()
end

-- scale factor for translating between real and virtual ASS coordinates
function get_virt_scale_factor()
    local w, h = mp.get_osd_size()
    if w <= 0 or h <= 0 then
        return 0, 0
    end
    return osc_param.playresx / w, osc_param.playresy / h
end

-- return mouse position in virtual ASS coordinates (playresx/y)
function get_virt_mouse_pos()
    if state.mouse_in_window then
        local sx, sy = get_virt_scale_factor()
        local x, y = mp.get_mouse_pos()
        return x * sx, y * sy
    else
        return -1, -1
    end
end

function set_virt_mouse_area(x0, y0, x1, y1, name)
    local sx, sy = get_virt_scale_factor()
    mp.set_mouse_area(x0 / sx, y0 / sy, x1 / sx, y1 / sy, name)
end

function scale_value(x0, x1, y0, y1, val)
    local m = (y1 - y0) / (x1 - x0)
    local b = y0 - (m * x0)
    return (m * val) + b
end

-- returns hitbox spanning coordinates (top left, bottom right corner)
-- according to alignment
function get_hitbox_coords(x, y, an, w, h)

    local alignments = {
      [1] = function () return x, y-h, x+w, y end,
      [2] = function () return x-(w/2), y-h, x+(w/2), y end,
      [3] = function () return x-w, y-h, x, y end,

      [4] = function () return x, y-(h/2), x+w, y+(h/2) end,
      [5] = function () return x-(w/2), y-(h/2), x+(w/2), y+(h/2) end,
      [6] = function () return x-w, y-(h/2), x, y+(h/2) end,

      [7] = function () return x, y, x+w, y+h end,
      [8] = function () return x-(w/2), y, x+(w/2), y+h end,
      [9] = function () return x-w, y, x, y+h end,
    }

    return alignments[an]()
end

function get_hitbox_coords_geo(geometry)
    return get_hitbox_coords(geometry.x, geometry.y, geometry.an,
        geometry.w, geometry.h)
end

function get_element_hitbox(element)
    return element.hitbox.x1, element.hitbox.y1,
        element.hitbox.x2, element.hitbox.y2
end

function mouse_hit(element)
    return mouse_hit_coords(get_element_hitbox(element))
end

function mouse_hit_coords(bX1, bY1, bX2, bY2)
    local mX, mY = get_virt_mouse_pos()
    return (mX >= bX1 and mX <= bX2 and mY >= bY1 and mY <= bY2)
end

function limit_range(min, max, val)
    if val > max then
        val = max
    elseif val < min then
        val = min
    end
    return val
end

-- translate value into element coordinates
function get_slider_ele_pos_for(element, val)

    local ele_pos = scale_value(
        element.slider.min.value, element.slider.max.value,
        element.slider.min.ele_pos, element.slider.max.ele_pos,
        val)

    return limit_range(
        element.slider.min.ele_pos, element.slider.max.ele_pos,
        ele_pos)
end

-- translates global (mouse) coordinates to value
function get_slider_value_at(element, glob_pos)

    local val = scale_value(
        element.slider.min.glob_pos, element.slider.max.glob_pos,
        element.slider.min.value, element.slider.max.value,
        glob_pos)

    return limit_range(
        element.slider.min.value, element.slider.max.value,
        val)
end

-- get value at current mouse position
function get_slider_value(element)
    return get_slider_value_at(element, get_virt_mouse_pos())
end

function countone(val)
    if not (user_opts.iamaprogrammer) then
        val = val + 1
    end
    return val
end

-- multiplies two alpha values, formular can probably be improved
function mult_alpha(alphaA, alphaB)
    return 255 - (((1-(alphaA/255)) * (1-(alphaB/255))) * 255)
end

function add_area(name, x1, y1, x2, y2)
    -- create area if needed
    if (osc_param.areas[name] == nil) then
        osc_param.areas[name] = {}
    end
    table.insert(osc_param.areas[name], {x1=x1, y1=y1, x2=x2, y2=y2})
end

function ass_append_alpha(ass, alpha, modifier)
    local ar = {}

    for ai, av in pairs(alpha) do
        av = mult_alpha(av, modifier)
        if state.animation then
            av = mult_alpha(av, state.animation)
        end
        ar[ai] = av
    end

    ass:append(string.format('{\\1a&H%X&\\2a&H%X&\\3a&H%X&\\4a&H%X&}',
               ar[1], ar[2], ar[3], ar[4]))
end

function ass_draw_cir_cw(ass, x, y, r)
	ass:round_rect_cw(x-r, y-r, x+r, y+r, r)
end

function ass_draw_rr_h_cw(ass, x0, y0, x1, y1, r1, hexagon, r2)
    if hexagon then
        ass:hexagon_cw(x0, y0, x1, y1, r1, r2)
    else
        ass:round_rect_cw(x0, y0, x1, y1, r1, r2)
    end
end

function ass_draw_rr_h_ccw(ass, x0, y0, x1, y1, r1, hexagon, r2)
    if hexagon then
        ass:hexagon_ccw(x0, y0, x1, y1, r1, r2)
    else
        ass:round_rect_ccw(x0, y0, x1, y1, r1, r2)
    end
end


--
-- Tracklist Management
--

local nicetypes = {video = texts.video, audio = texts.audio, sub = texts.subtitle}

-- updates the OSC internal playlists, should be run each time the track-layout changes
-- Stream Quality/Server selection menu variables
local server_menu = {
    active = false,
    selected_index = 1,
    sources = nil
}

local sub_menu = {
    active = false,
    selected_index = 1,
    view = "tracks"
}

local audio_menu = {
    active = false,
    selected_index = 1
}
local audio_auto_applied = false

local function unquote(s)
    if not s or type(s) ~= "string" then return "" end
    local q = s:match('^%s*"(.*)"%s*$') or s:match("^%s*'(.*)'%s*$") or s
    return q:match("^%s*(.-)%s*$") or ""
end

local function is_server_sources(srcs)
    if not srcs or #srcs == 0 then return false end
    for _, s in ipairs(srcs) do
        local name = (s.name or ""):lower()
        if not string.match(name, "^%d+p$") and not string.match(name, "^auto$") and not string.match(name, "^default$") and not string.match(name, "%d+p") then
            return true
        end
    end
    return false
end

local function get_all_sources()
    local sources_str = unquote(mp.get_property("user-data/strawverse-sources"))
    if not sources_str or sources_str == "" then
        sources_str = unquote(mp.get_opt("modernx-sources"))
    end
    if not sources_str or sources_str == "" then
        return nil
    end
    
    local sources = {}
    for name, url in string.gmatch(sources_str, "([^|#]+)|([^#]+)") do
        local decoded_name = name:gsub("%%2C", ","):gsub("%%2c", ",")
        local decoded_url = url:gsub("%%2C", ","):gsub("%%2c", ",")
        table.insert(sources, { name = decoded_name, url = decoded_url })
    end
    
    return #sources > 0 and sources or nil
end

local function get_all_subtitles()
    local subs_str = unquote(mp.get_property("user-data/strawverse-subtitles"))
    if not subs_str or subs_str == "" then
        subs_str = unquote(mp.get_opt("modernx-subtitles"))
    end
    if not subs_str or subs_str == "" then
        return nil
    end
    
    local subs = {}
    for name, url in string.gmatch(subs_str, "([^|#]+)|([^#]+)") do
        local decoded_name = name:gsub("%%2C", ","):gsub("%%2c", ",")
        local decoded_url = url:gsub("%%2C", ","):gsub("%%2c", ",")
        table.insert(subs, { name = decoded_name, url = decoded_url })
    end
    
    return #subs > 0 and subs or nil
end

local function get_op_start()
    local opt = mp.get_opt("modernx-op-start")
    if opt and tonumber(opt) then return tonumber(opt) end
    return mp.get_property_number("user-data/strawverse-op-start", 0)
end

local function get_op_end()
    local opt = mp.get_opt("modernx-op-end")
    if opt and tonumber(opt) then return tonumber(opt) end
    return mp.get_property_number("user-data/strawverse-op-end", 0)
end

local function get_ed_start()
    local opt = mp.get_opt("modernx-ed-start")
    if opt and tonumber(opt) then return tonumber(opt) end
    return mp.get_property_number("user-data/strawverse-ed-start", 0)
end

local function get_ed_end()
    local opt = mp.get_opt("modernx-ed-end")
    if opt and tonumber(opt) then return tonumber(opt) end
    return mp.get_property_number("user-data/strawverse-ed-end", 0)
end

local function get_server_sources()
    local all_srcs = get_all_sources()
    if not all_srcs or #all_srcs == 0 then return nil end
    if is_server_sources(all_srcs) then
        return all_srcs
    end
    return nil
end

local function get_m3u8_quality_sources()
    if not tracks_osc or not tracks_osc.video or #tracks_osc.video <= 1 then
        return nil
    end

    local current_vid = mp.get_property("vid")
    local sources = {}

    table.insert(sources, {
        name = "Auto",
        is_m3u8 = true,
        track_id = "auto",
        selected = (current_vid == "auto" or current_vid == nil or current_vid == "no")
    })

    for _, tr in ipairs(tracks_osc.video) do
        local name = ""
        if tr.title and tr.title ~= "" and not tr.title:find("^video") then
            name = tr.title
        elseif tr["demux-h"] and tr["demux-h"] > 0 then
            name = tostring(tr["demux-h"]) .. "p"
        elseif tr["demux-w"] and tr["demux-w"] > 0 then
            name = tostring(tr["demux-w"]) .. "x" .. tostring(tr["demux-h"])
        else
            name = "Track " .. tostring(tr.id)
        end

        local is_sel = (current_vid ~= "auto" and tonumber(current_vid) == tonumber(tr.id))

        table.insert(sources, {
            name = name,
            is_m3u8 = true,
            track_id = tostring(tr.id),
            selected = is_sel
        })
    end

    return #sources > 1 and sources or nil
end

local function get_quality_sources()
    local all_srcs = get_all_sources()
    if all_srcs and #all_srcs > 0 and not is_server_sources(all_srcs) then
        return all_srcs
    end

    local m3u8_srcs = get_m3u8_quality_sources()
    if m3u8_srcs and #m3u8_srcs > 0 then
        return m3u8_srcs
    end

    return nil
end

local close_speed_menu
local close_server_menu
local close_sub_menu
local close_audio_menu

close_server_menu = function()
    if not server_menu.active then return end
    server_menu.last_closed_time = mp.get_time()
    server_menu.last_closed_type = server_menu.menu_type
    server_menu.active = false
    mp.remove_key_binding("server-menu-up")
    mp.remove_key_binding("server-menu-down")
    mp.remove_key_binding("server-menu-wheel-up")
    mp.remove_key_binding("server-menu-wheel-down")
    mp.remove_key_binding("server-menu-enter")
    mp.remove_key_binding("server-menu-esc")
    mp.remove_key_binding("server-menu-right-click")
    show_osc()
    request_tick()
end

local function select_server()
    if not server_menu.active or not server_menu.sources then return end
    local source = server_menu.sources[server_menu.selected_index]
    if source then
        server_menu.current_selected = server_menu.selected_index
        close_server_menu()

        if source.is_m3u8 then
            mp.set_property("vid", source.track_id)
            show_osc()
            request_tick()
        else
            state.loading_active = true
            state.switching_episode = true
            state.loading_message = "Changing server..."
            state.loading_start_time = mp.get_time()
            mp.set_property("pause", "yes")
            show_osc()

            state.resume_pos = mp.get_property_number("time-pos", 0)
            if not source.url:find("^unresolved:") and source.url ~= source.name then
                mp.commandv("loadfile", source.url, "replace")
            end
            mp.set_property("user-data/strawverse-action", "change-server:" .. source.name)
        end
    end
end

local function open_server_menu(menu_type)
    menu_type = menu_type or "servers"
    local now = mp.get_time()
    if server_menu.active then
        if server_menu.menu_type == menu_type then
            close_server_menu()
            return
        else
            close_server_menu()
        end
    elseif server_menu.last_closed_time and (now - server_menu.last_closed_time < 0.4) and (server_menu.last_closed_type == menu_type) then
        server_menu.last_closed_time = nil
        return
    end
    close_speed_menu()
    close_sub_menu()
    close_audio_menu()
    show_osc()

    local sources
    if menu_type == "servers" then
        sources = get_server_sources()
    else
        sources = get_quality_sources()
    end

    if not sources or #sources == 0 then
        return
    end

    server_menu.sources = sources
    server_menu.is_servers = (menu_type == "servers")
    server_menu.menu_type = menu_type
    server_menu.active = true

    local active_server = unquote(mp.get_property("user-data/strawverse-active-server"))
    local current_url = mp.get_property("stream-open-filename") or mp.get_property("path")

    if server_menu.current_selected and server_menu.current_selected > 0 and server_menu.current_selected <= #sources then
        server_menu.selected_index = server_menu.current_selected
    else
        server_menu.selected_index = 1
        for idx, s in ipairs(sources) do
            if (active_server and s.name == active_server) or s.selected or (current_url and s.url == current_url) then
                server_menu.selected_index = idx
                break
            end
        end
    end
    
    -- Bind keys individually
    mp.add_forced_key_binding("UP", "server-menu-up", function()
        server_menu.selected_index = server_menu.selected_index - 1
        if server_menu.selected_index < 1 then
            server_menu.selected_index = #server_menu.sources
        end
        request_tick()
    end)
    
    mp.add_forced_key_binding("DOWN", "server-menu-down", function()
        server_menu.selected_index = server_menu.selected_index + 1
        if server_menu.selected_index > #server_menu.sources then
            server_menu.selected_index = 1
        end
        request_tick()
    end)
    
    mp.add_forced_key_binding("WHEEL_UP", "server-menu-wheel-up", function()
        server_menu.selected_index = server_menu.selected_index - 1
        if server_menu.selected_index < 1 then
            server_menu.selected_index = #server_menu.sources
        end
        request_tick()
    end)
    
    mp.add_forced_key_binding("WHEEL_DOWN", "server-menu-wheel-down", function()
        server_menu.selected_index = server_menu.selected_index + 1
        if server_menu.selected_index > #server_menu.sources then
            server_menu.selected_index = 1
        end
        request_tick()
    end)
    
    mp.add_forced_key_binding("ENTER", "server-menu-enter", select_server)
    mp.add_forced_key_binding("ESC", "server-menu-esc", close_server_menu)
    mp.add_forced_key_binding("MBTN_RIGHT", "server-menu-right-click", close_server_menu)
    
    request_tick()
end

local function draw_loading_spinner(ass)
    local cx = osc_param.playresx / 2
    local cy = osc_param.playresy / 2
    local radius = 28
    local thickness = 4
    local segments = 12
    local elapsed = mp.get_time() - (state.loading_start_time or 0)

    -- Auto-clear spinner after 30 seconds if stream fails to avoid freezing UI
    if elapsed > 30 then
        state.loading_active = false
        state.switching_episode = false
        state.loading_message = nil
        request_tick()
        return
    end

    local active_segment = math.floor(elapsed * 8) % segments

    -- Semi-transparent dark backdrop
    ass:new_event()
    local bg = assdraw.ass_new()
    bg:append(string.format("{\\pos(0,0)\\an7\\bord0\\1c&H000000&\\1a&H80&}"))
    bg:draw_start()
    bg:rect_cw(0, 0, osc_param.playresx, osc_param.playresy)
    bg:draw_stop()
    ass:merge(bg)

    -- Draw spinner dots in a circle
    for i = 0, segments - 1 do
        local angle = (2 * math.pi / segments) * i - (math.pi / 2)
        local px = cx + radius * math.cos(angle)
        local py = cy + radius * math.sin(angle)

        -- Fade: brightest at active_segment, dimmer further away
        local dist = (i - active_segment) % segments
        local alpha = math.floor(255 - (dist / segments) * 200)
        if alpha < 55 then alpha = 55 end

        ass:new_event()
        local dot = assdraw.ass_new()
        dot:append(string.format("{\\pos(%f,%f)\\an5\\bord0\\1c&HFFFFFF&\\1a&H%02X&}", px, py, 255 - alpha))
        dot:draw_start()
        dot:round_rect_cw(-thickness, -thickness, thickness, thickness, thickness)
        dot:draw_stop()
        ass:merge(dot)
    end

    -- Draw loading message under the spinner
    if state.loading_message and state.loading_message ~= "" then
        ass:new_event()
        ass:append(string.format("{\\pos(%f,%f)\\an8\\fn%s\\fs%d\\b1\\bord2\\3c&H000000&\\1c&HFFFFFF&}%s",
            cx, cy + radius + 16, "sans-serif", 18, state.loading_message))
    end

    -- Keep animating
    request_tick()
end

close_speed_menu = function()
    if not speed_menu.active then return end
    speed_menu.last_closed_time = mp.get_time()
    speed_menu.active = false
    mp.remove_key_binding("speed-menu-up")
    mp.remove_key_binding("speed-menu-down")
    mp.remove_key_binding("speed-menu-wheel-up")
    mp.remove_key_binding("speed-menu-wheel-down")
    mp.remove_key_binding("speed-menu-enter")
    mp.remove_key_binding("speed-menu-esc")
    mp.remove_key_binding("speed-menu-right-click")
    show_osc()
    request_tick()
end

local function select_speed()
    if not speed_menu.active then return end
    local speed_val = speed_menu.speeds[speed_menu.selected_index]
    if speed_val then
        close_speed_menu()
        mp.set_property_number("speed", speed_val)
        mp.osd_message(string.format("Speed: %.2fx", speed_val), 1.5)
        show_osc()
    end
end

local function open_speed_menu()
    local now = mp.get_time()
    if speed_menu.active then
        close_speed_menu()
        return
    elseif speed_menu.last_closed_time and (now - speed_menu.last_closed_time < 0.4) then
        speed_menu.last_closed_time = nil
        return
    end
    close_server_menu()
    close_sub_menu()
    close_audio_menu()
    show_osc()
    
    speed_menu.active = true
    local current_speed = mp.get_property_number("speed", 1.0)
    local min_diff = 999
    for idx, s in ipairs(speed_menu.speeds) do
        local diff = math.abs(s - current_speed)
        if diff < min_diff then
            min_diff = diff
            speed_menu.selected_index = idx
        end
    end
    
    mp.add_forced_key_binding("UP", "speed-menu-up", function()
        speed_menu.selected_index = speed_menu.selected_index - 1
        if speed_menu.selected_index < 1 then
            speed_menu.selected_index = #speed_menu.speeds
        end
        request_tick()
    end)
    mp.add_forced_key_binding("DOWN", "speed-menu-down", function()
        speed_menu.selected_index = speed_menu.selected_index + 1
        if speed_menu.selected_index > #speed_menu.speeds then
            speed_menu.selected_index = 1
        end
        request_tick()
    end)
    mp.add_forced_key_binding("WHEEL_UP", "speed-menu-wheel-up", function()
        speed_menu.selected_index = speed_menu.selected_index - 1
        if speed_menu.selected_index < 1 then speed_menu.selected_index = 1 end
        request_tick()
    end)
    mp.add_forced_key_binding("WHEEL_DOWN", "speed-menu-wheel-down", function()
        speed_menu.selected_index = speed_menu.selected_index + 1
        if speed_menu.selected_index > #speed_menu.speeds then speed_menu.selected_index = #speed_menu.speeds end
        request_tick()
    end)
    mp.add_forced_key_binding("ENTER", "speed-menu-enter", select_speed)
    mp.add_forced_key_binding("ESC", "speed-menu-esc", close_speed_menu)
    mp.add_forced_key_binding("MBTN_RIGHT", "speed-menu-right-click", close_speed_menu)
    request_tick()
end

local function step_speed(direction)
    local current_speed = mp.get_property_number("speed", 1.0)
    local idx = 1
    local min_diff = 999
    for i, s in ipairs(speed_menu.speeds) do
        local diff = math.abs(s - current_speed)
        if diff < min_diff then
            min_diff = diff
            idx = i
        end
    end
    
    local new_idx = idx + direction
    if new_idx < 1 then new_idx = 1 end
    if new_idx > #speed_menu.speeds then new_idx = #speed_menu.speeds end
    
    local new_speed = speed_menu.speeds[new_idx]
    mp.set_property_number("speed", new_speed)
    mp.osd_message(string.format("Speed: %.2fx", new_speed), 1.5)
    show_osc()
end

mp.add_forced_key_binding("]", "speed-step-up", function() step_speed(1) end)
mp.add_forced_key_binding("[", "speed-step-down", function() step_speed(-1) end)

local function draw_speed_menu(ass)
    if not speed_menu.active or not speed_menu.speeds or #speed_menu.speeds == 0 then
        return
    end
    
    local w = 200
    local item_h = 28
    local h = 30 + item_h * #speed_menu.speeds + 10
    local menu_x = osc_param.playresx - w - 15
    local menu_y = osc_param.playresy - h - 55
    if menu_y < 10 then menu_y = 10 end
    
    -- Card background box
    ass:new_event()
    local bg_ass = assdraw.ass_new()
    bg_ass:append(string.format("{\\pos(%f,%f)\\an7\\q2\\margl0\\margr0\\margv0\\bord1\\3c&H303030&\\1c&H161414&\\1a&H08&}", menu_x, menu_y))
    bg_ass:draw_start()
    bg_ass:round_rect_cw(0, 0, w, h, 10)
    bg_ass:draw_stop()
    ass:merge(bg_ass)
    
    -- Header "Speed"
    ass:new_event()
    ass:append(string.format("{\\pos(%f,%f)\\an5\\q2\\margl0\\margr0\\margv0\\blur0\\bord0\\1c&HA0A0A0&\\fs12\\fn%s\\b1}", menu_x + w/2, menu_y + 16, user_opts.font or "sans-serif"))
    ass:append("Speed")
    
    local mx, my = get_virt_mouse_pos()
    local current_speed = mp.get_property_number("speed", 1.0)
    
    for idx, s in ipairs(speed_menu.speeds) do
        local item_y = menu_y + 30 + item_h * (idx - 1)
        local is_hovered = (mx >= menu_x + 6 and mx <= menu_x + w - 6 and my >= item_y and my <= item_y + item_h)
        local is_selected = (idx == speed_menu.selected_index) or (math.abs(s - current_speed) < 0.01)
        
        if is_hovered or is_selected then
            ass:new_event()
            local sel_ass = assdraw.ass_new()
            sel_ass:append(string.format("{\\pos(%f,%f)\\an7\\q2\\margl0\\margr0\\margv0\\bord0\\1c&H303030&\\1a&H00&}", menu_x + 6, item_y + 1))
            sel_ass:draw_start()
            sel_ass:round_rect_cw(0, 0, w - 12, item_h - 2, 5)
            sel_ass:draw_stop()
            ass:merge(sel_ass)
        end
        
        if is_selected then
            ass:new_event()
            ass:append(string.format("{\\pos(%f,%f)\\an5\\q2\\margl0\\margr0\\margv0\\blur0\\bord0\\1c&HFFFFFF&\\fs12\\fnMaterial-Design-Iconic-Font}", menu_x + w - 18, item_y + item_h/2))
            ass:append("\239\137\171")
        end
        
        local text_color = (is_selected or is_hovered) and "\\1c&HFFFFFF&" or "\\1c&HB0B0B0&"
        local font_weight = is_selected and "\\b1" or "\\b0"
        
        ass:new_event()
        ass:append(string.format("{\\pos(%f,%f)\\an4\\q2\\margl0\\margr0\\margv0\\blur0\\bord0%s%s\\fs12\\fn%s}", menu_x + 16, item_y + item_h/2, text_color, font_weight, user_opts.font or "sans-serif"))
        ass:append(string.format("%.2fx", s))
    end
end

local function draw_server_menu(ass)
    if not server_menu.active or not server_menu.sources or #server_menu.sources == 0 then
        return
    end
    
    local w = 200
    local item_h = 28
    local h = 30 + item_h * #server_menu.sources + 10
    local menu_x = osc_param.playresx - w - 15
    local menu_y = osc_param.playresy - h - 55
    
    -- Card background box
    ass:new_event()
    local bg_ass = assdraw.ass_new()
    bg_ass:append(string.format("{\\pos(%f,%f)\\an7\\q2\\margl0\\margr0\\margv0\\bord1\\3c&H303030&\\1c&H161414&\\1a&H08&}", menu_x, menu_y))
    bg_ass:draw_start()
    bg_ass:round_rect_cw(0, 0, w, h, 10)
    bg_ass:draw_stop()
    ass:merge(bg_ass)
    
    -- Header "Servers" or "Quality"
    local header_text = server_menu.is_servers and "Servers" or "Quality"

    ass:new_event()
    ass:append(string.format("{\\pos(%f,%f)\\an5\\q2\\margl0\\margr0\\margv0\\blur0\\bord0\\1c&HA0A0A0&\\fs12\\fn%s\\b1}", menu_x + w/2, menu_y + 16, user_opts.font or "sans-serif"))
    ass:append(header_text)
    
    local mx, my = get_virt_mouse_pos()
    
    for idx, s in ipairs(server_menu.sources) do
        local item_y = menu_y + 30 + item_h * (idx - 1)
        local is_hovered = (mx >= menu_x + 6 and mx <= menu_x + w - 6 and my >= item_y and my <= item_y + item_h)
        local is_selected = (idx == server_menu.selected_index)
        
        if is_hovered or is_selected then
            ass:new_event()
            local sel_ass = assdraw.ass_new()
            sel_ass:append(string.format("{\\pos(%f,%f)\\an7\\q2\\margl0\\margr0\\margv0\\bord0\\1c&H303030&\\1a&H00&}", menu_x + 6, item_y + 1))
            sel_ass:draw_start()
            sel_ass:round_rect_cw(0, 0, w - 12, item_h - 2, 5)
            sel_ass:draw_stop()
            ass:merge(sel_ass)
        end
        
        if is_selected then
            ass:new_event()
            ass:append(string.format("{\\pos(%f,%f)\\an5\\q2\\margl0\\margr0\\margv0\\blur0\\bord0\\1c&HFFFFFF&\\fs12\\fnMaterial-Design-Iconic-Font}", menu_x + w - 18, item_y + item_h/2))
            ass:append("\239\137\171")
        end
        
        local text_color = (is_selected or is_hovered) and "\\1c&HFFFFFF&" or "\\1c&HB0B0B0&"
        local font_weight = is_selected and "\\b1" or "\\b0"
        
        ass:new_event()
        ass:append(string.format("{\\pos(%f,%f)\\an4\\q2\\margl0\\margr0\\margv0\\blur0\\bord0%s%s\\fs12\\fn%s}", menu_x + 16, item_y + item_h/2, text_color, font_weight, user_opts.font or "sans-serif"))
        ass:append(s.name)
    end
end

local function get_sub_menu_count()
    if sub_menu.view == "settings" then
        return 7
    end
    local has_tracks = (#tracks_osc.sub > 0)
    return has_tracks and (#tracks_osc.sub + 2) or 2
end

close_sub_menu = function()
    if not sub_menu.active then return end
    sub_menu.active = false
    sub_menu.view = "tracks"
    mp.remove_key_binding("sub-menu-up")
    mp.remove_key_binding("sub-menu-down")
    mp.remove_key_binding("sub-menu-enter")
    mp.remove_key_binding("sub-menu-esc")
    mp.remove_key_binding("sub-menu-right-click")
    show_osc()
    request_tick()
end

local function select_sub()
    if not sub_menu.active then return end

    if sub_menu.view == "settings" then
        local cur_delay = mp.get_property_number("sub-delay", 0) or 0
        local cur_size = math.floor(mp.get_property_number("sub-font-size", 55) or 55)

        if sub_menu.selected_index == 1 then
            sub_menu.view = "tracks"
            sub_menu.selected_index = 1
            request_tick()
            return
        elseif sub_menu.selected_index == 2 then
            local new_delay = cur_delay - 0.1
            mp.set_property_number("sub-delay", new_delay)
            mp.osd_message(string.format("Sub Delay: %+.2fs", new_delay), 1.2)
            request_tick()
            return
        elseif sub_menu.selected_index == 3 then
            local new_delay = cur_delay + 0.1
            mp.set_property_number("sub-delay", new_delay)
            mp.osd_message(string.format("Sub Delay: %+.2fs", new_delay), 1.2)
            request_tick()
            return
        elseif sub_menu.selected_index == 4 then
            mp.set_property_number("sub-delay", 0)
            mp.osd_message("Sub Delay: 0.0s", 1.2)
            request_tick()
            return
        elseif sub_menu.selected_index == 5 then
            local new_size = math.max(16, cur_size - 2)
            mp.set_property_number("sub-font-size", new_size)
            mp.osd_message(string.format("Sub Font Size: %d", new_size), 1.2)
            request_tick()
            return
        elseif sub_menu.selected_index == 6 then
            local new_size = math.min(120, cur_size + 2)
            mp.set_property_number("sub-font-size", new_size)
            mp.osd_message(string.format("Sub Font Size: %d", new_size), 1.2)
            request_tick()
            return
        elseif sub_menu.selected_index == 7 then
            close_sub_menu()
            mp.set_property("user-data/strawverse-action", "open-subtitle-settings")
            return
        end
        return
    end

    local has_tracks = (#tracks_osc.sub > 0)
    local total_items = has_tracks and (#tracks_osc.sub + 2) or 2
    if sub_menu.selected_index == total_items then
        sub_menu.view = "settings"
        sub_menu.selected_index = 1
        request_tick()
        return
    end
    if not has_tracks then
        close_sub_menu()
        local subdub = mp.get_opt("modernx-subdub") or "sub"
        if subdub == "dub" then
            mp.osd_message("Dub Audio (No subtitle track)", 2)
        else
            mp.osd_message("English subtitles are hardcoded into video", 2)
        end
        return
    end
    if sub_menu.selected_index == 1 then
        mp.set_property("sub", "no")
    else
        local track = tracks_osc.sub[sub_menu.selected_index - 1]
        if track then
            mp.set_property("sub", tostring(track.id))
        end
    end
    close_sub_menu()
    show_osc()
end

local function open_sub_menu()
    if sub_menu.active then return end
    close_server_menu()
    close_speed_menu()
    close_audio_menu()
    show_osc()
    
    update_tracklist()
    sub_menu.active = true
    sub_menu.view = "tracks"
    
    local has_tracks = (#tracks_osc.sub > 0)
    if not has_tracks then
        sub_menu.selected_index = 1
    else
        local current_sub = mp.get_property("sub")
        sub_menu.selected_index = 1
        if current_sub ~= "no" and current_sub ~= nil then
            local current_id = tonumber(current_sub)
            for idx, track in ipairs(tracks_osc.sub) do
                if track.id == current_id then
                    sub_menu.selected_index = idx + 1
                    break
                end
            end
        end
    end
    
    mp.add_forced_key_binding("UP", "sub-menu-up", function()
        local count = get_sub_menu_count()
        sub_menu.selected_index = sub_menu.selected_index - 1
        if sub_menu.selected_index < 1 then sub_menu.selected_index = count end
        request_tick()
    end)
    mp.add_forced_key_binding("DOWN", "sub-menu-down", function()
        local count = get_sub_menu_count()
        sub_menu.selected_index = sub_menu.selected_index + 1
        if sub_menu.selected_index > count then sub_menu.selected_index = 1 end
        request_tick()
    end)
    mp.add_forced_key_binding("ENTER", "sub-menu-enter", select_sub)
    mp.add_forced_key_binding("ESC", "sub-menu-esc", close_sub_menu)
    mp.add_forced_key_binding("MBTN_RIGHT", "sub-menu-right-click", close_sub_menu)
    request_tick()
end

local function draw_sub_menu(ass)
    if not sub_menu.active then return end
    update_tracklist()
    
    local items = {}
    local is_settings_view = (sub_menu.view == "settings")
    
    if is_settings_view then
        local cur_delay = mp.get_property_number("sub-delay", 0) or 0
        local cur_size = math.floor(mp.get_property_number("sub-font-size", 55) or 55)
        table.insert(items, "‹ Back to Tracks")
        table.insert(items, string.format("Delay -0.1s (%+.1fs)", cur_delay))
        table.insert(items, string.format("Delay +0.1s (%+.1fs)", cur_delay))
        table.insert(items, "Reset Delay (0.0s)")
        table.insert(items, string.format("Font Size -2 (%d)", cur_size))
        table.insert(items, string.format("Font Size +2 (%d)", cur_size))
        table.insert(items, "Advanced Settings...")
    else
        local custom_subs = get_all_subtitles()
        local has_tracks = (#tracks_osc.sub > 0)
        local subdub = mp.get_opt("modernx-subdub") or "sub"
        
        if has_tracks then
            table.insert(items, "Off")
            local ext_count = 0
            for n = 1, #tracks_osc.sub do
                local tr = tracks_osc.sub[n]
                local name = nil
                if tr.external then
                    ext_count = ext_count + 1
                    if custom_subs and custom_subs[ext_count] and custom_subs[ext_count].name then
                        name = custom_subs[ext_count].name
                    end
                elseif custom_subs and custom_subs[n] and custom_subs[n].name then
                    name = custom_subs[n].name
                end
                if not name or name == "" then
                    name = tr.title or tr.lang or ("Track " .. n)
                end
                table.insert(items, name)
            end
        else
            if subdub == "dub" then
                table.insert(items, "No Subtitles (Dub)")
            else
                table.insert(items, "Hardsubbed (English)")
            end
        end
        table.insert(items, "Subtitle Settings...")
    end
    
    local w = is_settings_view and 210 or 185
    local item_h = 28
    local h = 30 + item_h * #items + 10
    local menu_x = osc_param.playresx - w - 15
    local menu_y = osc_param.playresy - h - 55
    if menu_y < 10 then menu_y = 10 end
    
    -- Card background box
    ass:new_event()
    local bg_ass = assdraw.ass_new()
    bg_ass:append(string.format("{\\pos(%f,%f)\\an7\\q2\\margl0\\margr0\\margv0\\bord1\\3c&H303030&\\1c&H161414&\\1a&H08&}", menu_x, menu_y))
    bg_ass:draw_start()
    bg_ass:round_rect_cw(0, 0, w, h, 10)
    bg_ass:draw_stop()
    ass:merge(bg_ass)
    
    -- Header
    local header_text = is_settings_view and "Subtitle Settings" or "Subtitles"
    ass:new_event()
    ass:append(string.format("{\\pos(%f,%f)\\an5\\q2\\margl0\\margr0\\margv0\\blur0\\bord0\\1c&HA0A0A0&\\fs12\\fn%s\\b1}", menu_x + w/2, menu_y + 16, user_opts.font or "sans-serif"))
    ass:append(header_text)
    
    local mx, my = get_virt_mouse_pos()
    
    for idx, name in ipairs(items) do
        local item_y = menu_y + 30 + item_h * (idx - 1)
        local is_hovered = (mx >= menu_x + 6 and mx <= menu_x + w - 6 and my >= item_y and my <= item_y + item_h)
        local is_selected = (idx == sub_menu.selected_index)
        local is_special = is_settings_view and (idx == 1 or idx == #items) or (not is_settings_view and idx == #items)
        
        if is_hovered or (is_selected and not is_special) then
            ass:new_event()
            local sel_ass = assdraw.ass_new()
            sel_ass:append(string.format("{\\pos(%f,%f)\\an7\\q2\\margl0\\margr0\\margv0\\bord0\\1c&H303030&\\1a&H00&}", menu_x + 6, item_y + 1))
            sel_ass:draw_start()
            sel_ass:round_rect_cw(0, 0, w - 12, item_h - 2, 5)
            sel_ass:draw_stop()
            ass:merge(sel_ass)
        end
        
        if not is_settings_view and is_selected and not is_special then
            ass:new_event()
            ass:append(string.format("{\\pos(%f,%f)\\an5\\q2\\margl0\\margr0\\margv0\\blur0\\bord0\\1c&HFFFFFF&\\fs12\\fnMaterial-Design-Iconic-Font}", menu_x + w - 18, item_y + item_h/2))
            ass:append("\239\137\171")
        end
        
        local text_color = "\\1c&HB0B0B0&"
        if is_special then
            text_color = is_hovered and "\\1c&H8B5CF6&" or "\\1c&HA855F7&"
        elseif is_selected or is_hovered then
            text_color = "\\1c&HFFFFFF&"
        end
        local font_weight = (is_selected or is_special) and "\\b1" or "\\b0"
        
        ass:new_event()
        ass:append(string.format("{\\pos(%f,%f)\\an4\\q2\\margl0\\margr0\\margv0\\blur0\\bord0%s%s\\fs12\\fn%s}", menu_x + 16, item_y + item_h/2, text_color, font_weight, user_opts.font or "sans-serif"))
        ass:append(name)
    end
end

close_audio_menu = function()
    if not audio_menu.active then return end
    audio_menu.active = false
    mp.remove_key_binding("audio-menu-up")
    mp.remove_key_binding("audio-menu-down")
    mp.remove_key_binding("audio-menu-enter")
    mp.remove_key_binding("audio-menu-esc")
    mp.remove_key_binding("audio-menu-right-click")
    request_tick()
end

local function clean_audio_lang_label(track)
    if not track then return "" end
    local raw = track.title or track.lang or ""
    -- Strip codec/bitrate suffixes like " (Opus 2.0 @ 119 kb/s)" while keeping region like "(Latin America)"
    local cleaned = raw:gsub("%s*%([^)]*@[^)]*%)", ""):gsub("%s*%[[^%]]*%]", "")
    cleaned = cleaned:match("^%s*(.-)%s*$") or ""
    if cleaned == "" then
        cleaned = track.lang or ""
    end
    return cleaned
end

local function is_japanese_track(tr)
    local title = (tr.title or ""):lower()
    local lang = (tr.lang or ""):lower()
    return title:find("japanese", 1, true) ~= nil
        or lang == "ja" or lang == "jp" or lang == "jpn"
        or lang:sub(1, 3) == "ja-"
end

local function match_audio_track(tracks, target)
    if not tracks or #tracks == 0 or not target or target == "" then return nil end
    local q = target:lower()
    if q == "japanese" then
        for _, tr in ipairs(tracks) do
            if is_japanese_track(tr) then return tr end
        end
    end
    for _, tr in ipairs(tracks) do
        local title = (tr.title or ""):lower()
        local lang = (tr.lang or ""):lower()
        if title:find(q, 1, true) or lang == q or lang:sub(1, #q + 1) == q .. "-" then
            return tr
        end
    end
    return nil
end

local function apply_preferred_audio()
    if audio_auto_applied or #tracks_osc.audio == 0 then return end
    audio_auto_applied = true
    local pref = mp.get_opt("modernx-preferred-audio") or ""
    local matched = nil
    if pref ~= "" then
        matched = match_audio_track(tracks_osc.audio, pref)
    end
    if not matched then
        matched = match_audio_track(tracks_osc.audio, "japanese")
    end
    if matched and tonumber(mp.get_property("aid")) ~= tonumber(matched.id) then
        mp.set_property("aid", matched.id)
    end
end

local function select_audio()
    if not audio_menu.active then return end
    update_tracklist()
    local track = tracks_osc.audio[audio_menu.selected_index]
    if track then
        mp.set_property("aid", track.id)
        local label = clean_audio_lang_label(track)
        if label ~= "" then
            mp.commandv("script-message", "strawverse-audio-selected", label)
        end
    end
    close_audio_menu()
end

local function open_audio_menu()
    if audio_menu.active then return end
    close_server_menu()
    close_speed_menu()
    close_sub_menu()
    show_osc()

    update_tracklist()
    audio_menu.active = true
    audio_menu.selected_index = 1

    local current_aid = mp.get_property("aid")
    if current_aid ~= "no" and current_aid ~= nil then
        local current_id = tonumber(current_aid)
        for idx, track in ipairs(tracks_osc.audio) do
            if track.id == current_id then
                audio_menu.selected_index = idx
                break
            end
        end
    end

    mp.add_forced_key_binding("UP", "audio-menu-up", function()
        local count = math.max(1, #tracks_osc.audio)
        audio_menu.selected_index = audio_menu.selected_index - 1
        if audio_menu.selected_index < 1 then audio_menu.selected_index = count end
        request_tick()
    end)
    mp.add_forced_key_binding("DOWN", "audio-menu-down", function()
        local count = math.max(1, #tracks_osc.audio)
        audio_menu.selected_index = audio_menu.selected_index + 1
        if audio_menu.selected_index > count then audio_menu.selected_index = 1 end
        request_tick()
    end)
    mp.add_forced_key_binding("ENTER", "audio-menu-enter", select_audio)
    mp.add_forced_key_binding("ESC", "audio-menu-esc", close_audio_menu)
    mp.add_forced_key_binding("MBTN_RIGHT", "audio-menu-right-click", close_audio_menu)
    request_tick()
end

local function draw_audio_menu(ass)
    if not audio_menu.active then return end
    update_tracklist()

    local items = {}
    for n = 1, #tracks_osc.audio do
        local tr = tracks_osc.audio[n]
        local label = tr.title
        if not label or label == "" then
            label = tr.lang or ("Audio " .. n)
        end
        table.insert(items, label)
    end
    if #items == 0 then
        table.insert(items, "No Audio Tracks")
    end

    local w = 220
    local item_h = 28
    local h = 30 + item_h * #items + 10
    local menu_x = osc_param.playresx - w - 15
    local menu_y = osc_param.playresy - h - 55
    if menu_y < 10 then menu_y = 10 end

    ass:new_event()
    local bg_ass = assdraw.ass_new()
    bg_ass:append(string.format("{\\pos(%f,%f)\\an7\\q2\\margl0\\margr0\\margv0\\bord1\\3c&H303030&\\1c&H161414&\\1a&H08&}", menu_x, menu_y))
    bg_ass:draw_start()
    bg_ass:round_rect_cw(0, 0, w, h, 10)
    bg_ass:draw_stop()
    ass:merge(bg_ass)

    ass:new_event()
    ass:append(string.format("{\\pos(%f,%f)\\an5\\q2\\margl0\\margr0\\margv0\\blur0\\bord0\\1c&HA0A0A0&\\fs12\\fn%s\\b1}", menu_x + w/2, menu_y + 16, user_opts.font or "sans-serif"))
    ass:append("Audio Language")

    local mx, my = get_virt_mouse_pos()
    local current_aid = tonumber(mp.get_property("aid"))

    for idx, name in ipairs(items) do
        local item_y = menu_y + 30 + item_h * (idx - 1)
        local is_hovered = (mx >= menu_x + 6 and mx <= menu_x + w - 6 and my >= item_y and my <= item_y + item_h)
        local tr = tracks_osc.audio[idx]
        local is_active = (tr and current_aid and tr.id == current_aid) or false
        local is_selected = (idx == audio_menu.selected_index)

        if is_hovered or is_selected then
            ass:new_event()
            local sel_ass = assdraw.ass_new()
            sel_ass:append(string.format("{\\pos(%f,%f)\\an7\\q2\\margl0\\margr0\\margv0\\bord0\\1c&H303030&\\1a&H00&}", menu_x + 6, item_y + 1))
            sel_ass:draw_start()
            sel_ass:round_rect_cw(0, 0, w - 12, item_h - 2, 5)
            sel_ass:draw_stop()
            ass:merge(sel_ass)
        end

        if is_active then
            ass:new_event()
            ass:append(string.format("{\\pos(%f,%f)\\an5\\q2\\margl0\\margr0\\margv0\\blur0\\bord0\\1c&HFFFFFF&\\fs12\\fnMaterial-Design-Iconic-Font}", menu_x + w - 18, item_y + item_h/2))
            ass:append("\239\137\171")
        end

        local text_color = (is_active or is_selected or is_hovered) and "\\1c&HFFFFFF&" or "\\1c&HB0B0B0&"
        local font_weight = (is_active or is_selected) and "\\b1" or "\\b0"

        ass:new_event()
        ass:append(string.format("{\\pos(%f,%f)\\an4\\q2\\margl0\\margr0\\margv0\\blur0\\bord0%s%s\\fs12\\fn%s}", menu_x + 16, item_y + item_h/2, text_color, font_weight, user_opts.font or "sans-serif"))
        ass:append(name)
    end
end

function update_tracklist()
    local tracktable = mp.get_property_native('track-list', {})

    -- by osc_id
    tracks_osc = {}
    tracks_osc.video, tracks_osc.audio, tracks_osc.sub = {}, {}, {}
    -- by mpv_id
    tracks_mpv = {}
    tracks_mpv.video, tracks_mpv.audio, tracks_mpv.sub = {}, {}, {}
    for n = 1, #tracktable do
        if not (tracktable[n].type == 'unknown') then
            local type = tracktable[n].type
            local mpv_id = tonumber(tracktable[n].id)

            -- by osc_id
            table.insert(tracks_osc[type], tracktable[n])

            -- by mpv_id
            tracks_mpv[type][mpv_id] = tracktable[n]
            tracks_mpv[type][mpv_id].osc_id = #tracks_osc[type]
        end
    end
end

-- return a nice list of tracks of the given type (video, audio, sub)
function get_tracklist(type)
    local msg = texts.available .. nicetypes[type] .. texts.track
    if #tracks_osc[type] == 0 then
        msg = msg .. texts.none
    else
        for n = 1, #tracks_osc[type] do
            local track = tracks_osc[type][n]
            local lang, title, selected = 'unknown', '', '○'
            if not(track.lang == nil) then lang = track.lang end
            if not(track.title == nil) then title = track.title end
            if (track.id == tonumber(mp.get_property(type))) then
                selected = '●'
            end
            msg = msg..'\n'..selected..' '..n..': ['..lang..'] '..title
        end
    end
    return msg
end

-- relatively change the track of given <type> by <next> tracks
    --(+1 -> next, -1 -> previous)
function set_track(type, next)
    local current_track_mpv, current_track_osc
    if (mp.get_property(type) == 'no') then
        current_track_osc = 0
    else
        current_track_mpv = tonumber(mp.get_property(type))
        current_track_osc = tracks_mpv[type][current_track_mpv].osc_id
    end
    local new_track_osc = (current_track_osc + next) % (#tracks_osc[type] + 1)
    local new_track_mpv
    if new_track_osc == 0 then
        new_track_mpv = 'no'
    else
        new_track_mpv = tracks_osc[type][new_track_osc].id
    end

    mp.commandv('set', type, new_track_mpv)

--	if (new_track_osc == 0) then
--        show_message(nicetypes[type] .. ' Track: none')
--    else
--        show_message(nicetypes[type]  .. ' Track: '
--            .. new_track_osc .. '/' .. #tracks_osc[type]
--            .. ' ['.. (tracks_osc[type][new_track_osc].lang or 'unknown') ..'] '
--            .. (tracks_osc[type][new_track_osc].title or ''))
--    end
end

-- get the currently selected track of <type>, OSC-style counted
function get_track(type)
    local track = mp.get_property(type)
    if track ~= 'no' and track ~= nil then
        local tr = tracks_mpv[type][tonumber(track)]
        if tr then
            return tr.osc_id
        end
    end
    return 0
end

--
-- Element Management
--

local elements = {}

function prepare_elements()

    -- remove elements without layout or invisble
    local elements2 = {}
    for n, element in pairs(elements) do
        if not (element.layout == nil) and (element.visible) then
            table.insert(elements2, element)
        end
    end
    elements = elements2

    function elem_compare (a, b)
        return a.layout.layer < b.layout.layer
    end

    table.sort(elements, elem_compare)


    for _,element in pairs(elements) do

        local elem_geo = element.layout.geometry

        -- Calculate the hitbox
        local bX1, bY1, bX2, bY2 = get_hitbox_coords_geo(elem_geo)
        element.hitbox = {x1 = bX1, y1 = bY1, x2 = bX2, y2 = bY2}

        local style_ass = assdraw.ass_new()

        -- prepare static elements
        style_ass:append('{}') -- hack to troll new_event into inserting a \n
        style_ass:new_event()
        style_ass:pos(elem_geo.x, elem_geo.y)
        style_ass:an(elem_geo.an)
        style_ass:append(element.layout.style)

        element.style_ass = style_ass

        local static_ass = assdraw.ass_new()


        if (element.type == 'box') then
            --draw box
            static_ass:draw_start()
            ass_draw_rr_h_cw(static_ass, 0, 0, elem_geo.w, elem_geo.h,
                             element.layout.box.radius, element.layout.box.hexagon)
            static_ass:draw_stop()

        elseif (element.type == 'slider') then
            --draw static slider parts
            local slider_lo = element.layout.slider
            -- calculate positions of min and max points
			element.slider.min.ele_pos = user_opts.seekbarhandlesize * elem_geo.h / 2
			element.slider.max.ele_pos = elem_geo.w - element.slider.min.ele_pos
            element.slider.min.glob_pos = element.hitbox.x1 + element.slider.min.ele_pos
            element.slider.max.glob_pos = element.hitbox.x1 + element.slider.max.ele_pos

            static_ass:draw_start()
			-- a hack which prepares the whole slider area to allow center placements such like an=5
			static_ass:rect_cw(0, 0, elem_geo.w, elem_geo.h)
			static_ass:rect_ccw(0, 0, elem_geo.w, elem_geo.h)
            -- marker nibbles
            if not (element.slider.markerF == nil) and (slider_lo.gap > 0) then
                local markers = element.slider.markerF()
                for _,marker in pairs(markers) do
                    if (marker >= element.slider.min.value) and (marker <= element.slider.max.value) then
                        local s = get_slider_ele_pos_for(element, marker)
                        if (slider_lo.gap > 5) then -- draw triangles
                            --top
                            if (slider_lo.nibbles_top) then
                                static_ass:move_to(s - 3, slider_lo.gap - 5)
                                static_ass:line_to(s + 3, slider_lo.gap - 5)
                                static_ass:line_to(s, slider_lo.gap - 1)
                            end
                            --bottom
                            if (slider_lo.nibbles_bottom) then
                                static_ass:move_to(s - 3, elem_geo.h - slider_lo.gap + 5)
								static_ass:line_to(s, elem_geo.h - slider_lo.gap + 1)
                                static_ass:line_to(s + 3, elem_geo.h - slider_lo.gap + 5)
                            end
                        else -- draw 2x1px nibbles
                            --top
                            if (slider_lo.nibbles_top) then
                                static_ass:rect_cw(s - 1, 0, s + 1, slider_lo.gap);
                            end
                            --bottom
                            if (slider_lo.nibbles_bottom) then
                                static_ass:rect_cw(s - 1, elem_geo.h-slider_lo.gap, s + 1, elem_geo.h);
                            end
                        end
                    end
                end
            end
        end

        element.static_ass = static_ass

        -- if the element is supposed to be disabled,
        -- style it accordingly and kill the eventresponders
        if not (element.enabled) then
            element.layout.alpha[1] = 136
            element.eventresponder = nil
        end
        -- gray out the element if it is toggled off
        if (element.off) then
            element.layout.alpha[1] = 136
        end

    end
end

--
-- Element Rendering
--

-- returns nil or a chapter element from the native property chapter-list
function get_chapter(possec)
    local cl = state.chapter_list  -- sorted, get latest before possec, if any

    for n=#cl,1,-1 do
        if possec >= cl[n].time then
            return cl[n]
        end
    end
end

function render_elements(master_ass)
    -- when the slider is dragged or hovered and we have a target chapter name
    -- then we use it instead of the normal title. we calculate it before the
    -- render iterations because the title may be rendered before the slider.
    state.forced_title = nil
    if thumbfast.disabled then
        local se, ae = state.slider_element, elements[state.active_element]
        if user_opts.chapter_fmt ~= "no" and se and (ae == se or (not ae and mouse_hit(se))) then
            local dur = mp.get_property_number("duration", 0)
            if dur > 0 then
                local possec = get_slider_value(se) * dur / 100 -- of mouse pos
                local ch = get_chapter(possec)
                if ch and ch.title and ch.title ~= "" then
                    state.forced_title = string.format(user_opts.chapter_fmt, ch.title)
                end
            end
        end
    end

    for n=1, #elements do
        local element = elements[n]
        local render_it = true
        
        if element.name == "skip_intro" or element.name == "skip_intro_bg" then
            local val = mp.get_property_number("time-pos", 0)
            local op_start = get_op_start()
            local op_end = get_op_end()
            local show = (op_start > 0 and op_end > 0 and val >= op_start and val < op_end) and not is_autoskip_intro_enabled()
            element.enabled = show
            if not show then
                render_it = false
            end
        end

        if element.name == "cy_server" then
            local path = mp.get_property("path", "")
            local is_stream = path:sub(1, 4) == "http" or path:sub(1, 4) == "ytdl" or path:sub(1, 3) == "rtp" or path:sub(1, 3) == "rtsp" or path:sub(1, 5) == "edl://"
            local srcs = get_server_sources()
            local show = (srcs ~= nil and #srcs > 1 and is_stream)
            element.enabled = show
            if not show then
                render_it = false
            end
        end

        if element.name == "cy_quality" then
            local path = mp.get_property("path", "")
            local is_stream = path:sub(1, 4) == "http" or path:sub(1, 4) == "ytdl" or path:sub(1, 3) == "rtp" or path:sub(1, 3) == "rtsp" or path:sub(1, 5) == "edl://"
            local srcs = get_quality_sources()
            local show = (srcs ~= nil and #srcs > 0 and is_stream)
            element.enabled = show
            if not show then
                render_it = false
            end
        end

        if element.name == "cy_sub" then
            element.enabled = true
        end

        if render_it then
            local style_ass = assdraw.ass_new()
            style_ass:merge(element.style_ass)
            ass_append_alpha(style_ass, element.layout.alpha, 0)

        if element.eventresponder and (state.active_element == n) then
            -- run render event functions
            if not (element.eventresponder.render == nil) then
                element.eventresponder.render(element)
            end
            if mouse_hit(element) then
                -- mouse down styling
                if (element.styledown) then
                    style_ass:append(osc_styles.elementDown)
                end
                if (element.softrepeat) and (state.mouse_down_counter >= 15
                    and state.mouse_down_counter % 5 == 0) then

                    element.eventresponder[state.active_event_source..'_down'](element)
                end
                state.mouse_down_counter = state.mouse_down_counter + 1
            end
        end

        if user_opts.keyboardnavigation and state.highlight_element == element.name then
            style_ass:append(osc_styles.elementHighlight)
        end
        
        local elem_ass = assdraw.ass_new()
        elem_ass:merge(style_ass)
        
        if not (element.type == 'button') then
            elem_ass:merge(element.static_ass)
        end

        if (element.type == 'slider') then

            local slider_lo = element.layout.slider
            local elem_geo = element.layout.geometry
            local s_min = element.slider.min.value
            local s_max = element.slider.max.value
            -- draw pos marker
            local pos = element.slider.posF()
            local seekRanges = element.slider.seekRangesF()
			local rh = user_opts.seekbarhandlesize * elem_geo.h / 2 -- Handle radius
            local xp
            local y1 = slider_lo.gap
            local y2 = elem_geo.h - slider_lo.gap
            local cy = elem_geo.h / 2

            if element.name == "seekbar" then
                y1 = 7
                y2 = 15
                cy = 11
            end
            
            -- Draw Seekbar Background (Grey: 444444)
            if element.name == "seekbar" then
                local scale_start = element.slider.min.ele_pos
                elem_ass:new_event()
                elem_ass:merge(element.style_ass)
                elem_ass:append("{\\1c&H444444&\\1a&H00&}")
                elem_ass:merge(element.static_ass)
                elem_ass:rect_cw(scale_start, y1, element.slider.max.ele_pos, y2)
            end

            -- 1. Draw Seek Ranges (Preloaded / Buffered bar)
            if seekRanges then
                elem_ass:draw_stop()
                elem_ass:merge(element.style_ass)
                ass_append_alpha(elem_ass, element.layout.alpha, user_opts.seekrangealpha)
                elem_ass:merge(element.static_ass)

                for _,range in pairs(seekRanges) do
                    local pstart = get_slider_ele_pos_for(element, range['start'])
                    local pend = get_slider_ele_pos_for(element, range['end'])
                    elem_ass:rect_cw(pstart - rh, y1, pend + rh, y2)
                end
            end

            -- 2. Draw Current Progress Bar
            if pos then
                xp = get_slider_ele_pos_for(element, pos)
                if element.name == "seekbar" then
                    elem_ass:new_event()
                    elem_ass:merge(element.style_ass)
                    elem_ass:merge(element.static_ass)
                    elem_ass:rect_cw(0, y1, xp, y2)
                end
            end

            -- 3. Draw Intro & Outro Markers (on top of preloaded bar & current progress)
            if element.name == "seekbar" then
                local dur = mp.get_property_number("duration", 0)
                if dur > 0 then
                    local scale_start = element.slider.min.ele_pos
                    local op_start = get_op_start()
                    local op_end = get_op_end()
                    local ed_start = get_ed_start()
                    local ed_end = get_ed_end()

                    local scale_width = element.slider.max.ele_pos - scale_start

                    local function get_x_for_time(t)
                        local pct = t / dur
                        return scale_start + pct * scale_width
                    end

                    -- Draw OP Intro Marker (Light Purple)
                    if op_start > 0 and op_end > op_start and op_start < dur then
                        local x1 = get_x_for_time(op_start)
                        local x2 = get_x_for_time(math.min(op_end, dur))
                        elem_ass:new_event()
                        elem_ass:merge(element.style_ass)
                        elem_ass:append("{\\1c&HF594B1&}")
                        elem_ass:merge(element.static_ass)
                        elem_ass:rect_cw(x1, y1, x2, y2)
                    end

                    -- Draw ED Outro Marker (Light Purple)
                    if ed_start > 0 and ed_end > ed_start and ed_start < dur then
                        local x1 = get_x_for_time(ed_start)
                        local x2 = get_x_for_time(math.min(ed_end, dur))
                        elem_ass:new_event()
                        elem_ass:merge(element.style_ass)
                        elem_ass:append("{\\1c&HF594B1&}")
                        elem_ass:merge(element.static_ass)
                        elem_ass:rect_cw(x1, y1, x2, y2)
                    end
                end
            end

            -- 4. Draw Thumb Circle
            if pos then
                if element.name == "seekbar" then
                    elem_ass:new_event()
                    elem_ass:merge(element.style_ass)
                    elem_ass:merge(element.static_ass)
                end
                ass_draw_cir_cw(elem_ass, xp, cy, rh)
            end

            elem_ass:draw_stop()
            
            -- add tooltip
            if not (element.slider.tooltipF == nil) then
                if mouse_hit(element) then
                    local sliderpos = get_slider_value(element)
                    local tooltiplabel = element.slider.tooltipF(sliderpos)
                    local an = slider_lo.tooltip_an
                    local ty
                    if (an == 2) then
                        ty = element.hitbox.y1
                    else
                        ty = element.hitbox.y1 + elem_geo.h/2
                    end

                    local tx = get_virt_mouse_pos()
                    if (slider_lo.adjust_tooltip) then
                        if (an == 2) then
                            if (sliderpos < (s_min + 3)) then
                                an = an - 1
                            elseif (sliderpos > (s_max - 3)) then
                                an = an + 1
                            end
                        elseif (sliderpos > (s_max-s_min)/2) then
                            an = an + 1
                            tx = tx - 5
                        else
                            an = an - 1
                            tx = tx + 10
                        end
                    end

                    -- tooltip label
                    elem_ass:new_event()
                    elem_ass:pos(tx, ty)
                    elem_ass:an(an)
                    elem_ass:append(slider_lo.tooltip_style)
                    ass_append_alpha(elem_ass, slider_lo.alpha, 0)
                    elem_ass:append(tooltiplabel)
                    
                    -- thumbnail
                    if not thumbfast.disabled then
                        local osd_w = mp.get_property_number("osd-width")
                        if osd_w then
                            local r_w, r_h = get_virt_scale_factor()

                            local tooltip_font_size = 18
                            local thumbPad = 4
                            local thumbMarginX = 18 / r_w
                            local thumbMarginY = tooltip_font_size + thumbPad + 2 / r_h
                            local tooltipBgColor = "FFFFFF"
                            local tooltipBgAlpha = 80
                            local thumbX = math.min(osd_w - thumbfast.width - thumbMarginX, math.max(thumbMarginX, tx / r_w - thumbfast.width / 2))
                            local thumbY = (ty - thumbMarginY) / r_h - thumbfast.height

                            thumbX = math.floor(thumbX + 0.5)
                            thumbY = math.floor(thumbY + 0.5)

                            elem_ass:new_event()
                            elem_ass:pos(thumbX * r_w, ty - thumbMarginY - thumbfast.height * r_h)
                            elem_ass:an(7)
                            elem_ass:append(osc_styles.Tooltip)
                            elem_ass:draw_start()
                            elem_ass:rect_cw(-thumbPad * r_w, -thumbPad * r_h, (thumbfast.width + thumbPad) * r_w, (thumbfast.height + thumbPad) * r_h)
                            elem_ass:draw_stop()

                            mp.commandv("script-message-to", "thumbfast", "thumb",
                                mp.get_property_number("duration", 0) * (sliderpos / 100),
                                thumbX,
                                thumbY
                            )

                            local se, ae = state.slider_element, elements[state.active_element]
                            if user_opts.chapter_fmt ~= "no" and se and (ae == se or (not ae and mouse_hit(se))) then
                                local dur = mp.get_property_number("duration", 0)
                                if dur > 0 then
                                    local possec = get_slider_value(se) * dur / 100 -- of mouse pos
                                    local ch = get_chapter(possec)
                                    if ch and ch.title and ch.title ~= "" then
                                        elem_ass:new_event()
                                        elem_ass:pos((thumbX + thumbfast.width / 2) * r_w, thumbY * r_h - tooltip_font_size)
                                        elem_ass:an(an)
                                        elem_ass:append(slider_lo.tooltip_style)
                                        ass_append_alpha(elem_ass, slider_lo.alpha, 0)
                                        elem_ass:append(string.format(user_opts.chapter_fmt, ch.title))
                                    end
                                end
                            end
                        end
                else
                    if thumbfast.available then
                        mp.commandv("script-message-to", "thumbfast", "clear")
                    end
                end
            end
        end

        elseif (element.type == 'button') then
            local buttontext
            if type(element.content) == 'function' then
                buttontext = element.content() -- function objects
            elseif not (element.content == nil) then
                buttontext = element.content -- text objects
            end
            
            buttontext = buttontext:gsub(':%((.?.?.?)%) unknown ', ':%(%1%)')  --gsub('%) unknown %(\'', '')

            local maxchars = element.layout.button.maxchars
            -- 认为1个中文字符约等于1.5个英文字符
            -- local charcount = buttontext:len()-  (buttontext:len()-select(2, buttontext:gsub('[^\128-\193]', '')))/1.5
            local charcount = (buttontext:len() + select(2, buttontext:gsub('[^\128-\193]', ''))*2) / 3

            if not (maxchars == nil) and (charcount > maxchars) then
                local limit = math.max(0, maxchars - 3)
                if (charcount > limit) then
                    while (charcount > limit) do
                        buttontext = buttontext:gsub('.[\128-\191]*$', '')
                        charcount = (buttontext:len() + select(2, buttontext:gsub('[^\128-\193]', ''))*2) / 3
                    end
                    buttontext = buttontext .. '...'
                end
            end

            elem_ass:append(buttontext)
        end
            
        -- add tooltip
        if not (element.tooltipF == nil) and element.enabled then
            if mouse_hit(element) then
                local tooltiplabel = element.tooltipF
                local an = 1
                local ty = element.hitbox.y1
                local tx = get_virt_mouse_pos()
                
                if ty < osc_param.playresy / 2 then
                    ty = element.hitbox.y2
                    an = 7
                end

                -- tooltip label
                if type(element.tooltipF) == 'function' then
                    tooltiplabel = element.tooltipF()
                else
                    tooltiplabel = element.tooltipF
                end
                elem_ass:new_event()
                elem_ass:pos(tx, ty)
                elem_ass:an(an)
                elem_ass:append(element.tooltip_style)
                elem_ass:append(tooltiplabel)
            end
        end
        master_ass:merge(elem_ass)
    end
end
end

--
-- Message display
--

-- pos is 1 based
function limited_list(prop, pos)
    local proplist = mp.get_property_native(prop, {})
    local count = #proplist
    if count == 0 then
        return count, proplist
    end

    local fs = tonumber(mp.get_property('options/osd-font-size'))
    local max = math.ceil(osc_param.unscaled_y*0.75 / fs)
    if max % 2 == 0 then
        max = max - 1
    end
    local delta = math.ceil(max / 2) - 1
    local begi = math.max(math.min(pos - delta, count - max + 1), 1)
    local endi = math.min(begi + max - 1, count)

    local reslist = {}
    for i=begi, endi do
        local item = proplist[i]
        item.current = (i == pos) and true or nil
        table.insert(reslist, item)
    end
    return count, reslist
end

function get_playlist()
    local pos = mp.get_property_number('playlist-pos', 0) + 1
    local count, limlist = limited_list('playlist', pos)
    if count == 0 then
        return texts.nolist
    end

    local message = string.format(texts.playlist .. ' [%d/%d]:\n', pos, count)
    for i, v in ipairs(limlist) do
        local title = v.title
        local _, filename = utils.split_path(v.filename)
        if title == nil then
            title = filename
        end
        message = string.format('%s %s %s\n', message,
            (v.current and '●' or '○'), title)
    end
    return message
end

function get_chapterlist()
    local pos = mp.get_property_number('chapter', 0) + 1
    local count, limlist = limited_list('chapter-list', pos)
    if count == 0 then
        return texts.nochapter
    end

    local message = string.format(texts.chapter.. ' [%d/%d]:\n', pos, count)
    for i, v in ipairs(limlist) do
        local time = mp.format_time(v.time)
        local title = v.title
        if title == nil then
            title = string.format(texts.chapter .. ' %02d', i)
        end
        message = string.format('%s[%s] %s %s\n', message, time,
            (v.current and '●' or '○'), title)
    end
    return message
end

function show_message(text, duration)

    --print('text: '..text..'   duration: ' .. duration)
    if duration == nil then
        duration = tonumber(mp.get_property('options/osd-duration')) / 1000
    elseif not type(duration) == 'number' then
        print('duration: ' .. duration)
    end

    -- cut the text short, otherwise the following functions
    -- may slow down massively on huge input
    text = string.sub(text, 0, 4000)

    -- replace actual linebreaks with ASS linebreaks
    text = string.gsub(text, '\n', '\\N')

    state.message_text = text

    if not state.message_hide_timer then
        state.message_hide_timer = mp.add_timeout(0, request_tick)
    end
    state.message_hide_timer:kill()
    state.message_hide_timer.timeout = duration
    state.message_hide_timer:resume()
    request_tick()
end

function render_message(ass)
    if state.message_hide_timer and state.message_hide_timer:is_enabled() and
       state.message_text
    then
        local _, lines = string.gsub(state.message_text, '\\N', '')

        local fontsize = tonumber(mp.get_property('options/osd-font-size'))
        local outline = tonumber(mp.get_property('options/osd-border-size'))
        local maxlines = math.ceil(osc_param.unscaled_y*0.75 / fontsize)
        local counterscale = osc_param.playresy / osc_param.unscaled_y

        fontsize = fontsize * counterscale / math.max(0.65 + math.min(lines/maxlines, 1), 1)
        outline = outline * counterscale / math.max(0.75 + math.min(lines/maxlines, 1)/2, 1)

        local style = '{\\bord' .. outline .. '\\fs' .. fontsize .. '}'


        ass:new_event()
        ass:append(style .. state.message_text)
    else
        state.message_text = nil
    end
end

--
-- Initialisation and Layout
--

function new_element(name, type)
    elements[name] = {}
    elements[name].type = type
    elements[name].name = name

    -- add default stuff
    elements[name].eventresponder = {}
    elements[name].visible = true
    elements[name].enabled = true
    elements[name].softrepeat = false
    elements[name].styledown = (type == 'button')
    elements[name].state = {}

    if (type == 'slider') then
        elements[name].slider = {min = {value = 0}, max = {value = 100}}
    end


    return elements[name]
end

function add_layout(name)
    if not (elements[name] == nil) then
        -- new layout
        elements[name].layout = {}

        -- set layout defaults
        elements[name].layout.layer = 50
        elements[name].layout.alpha = {[1] = 0, [2] = 255, [3] = 255, [4] = 255}

        if (elements[name].type == 'button') then
            elements[name].layout.button = {
                maxchars = nil,
            }
        elseif (elements[name].type == 'slider') then
            -- slider defaults
            elements[name].layout.slider = {
                border = 1,
                gap = 1,
                nibbles_top = true,
                nibbles_bottom = true,
                adjust_tooltip = true,
                tooltip_style = '',
                tooltip_an = 2,
                alpha = {[1] = 0, [2] = 255, [3] = 88, [4] = 255},
            }
        elseif (elements[name].type == 'box') then
            elements[name].layout.box = {radius = 0, hexagon = false}
        end

        return elements[name].layout
    else
        msg.error('Can\'t add_layout to element \''..name..'\', doesn\'t exist.')
    end
end

-- Window Controls
function window_controls()
    local wc_geo = {
        x = 0,
        y = 32,
        an = 1,
        w = osc_param.playresx,
        h = 32,
    }

    local controlbox_w = window_control_box_width
    local titlebox_w = wc_geo.w - controlbox_w

    -- Default alignment is 'right'
    local controlbox_left = wc_geo.w - controlbox_w
    local titlebox_left = wc_geo.x
    local titlebox_right = wc_geo.w - controlbox_w

    add_area('window-controls',
             get_hitbox_coords(controlbox_left, wc_geo.y, wc_geo.an,
                               controlbox_w, wc_geo.h))

    local lo

    local button_y = wc_geo.y - (wc_geo.h / 2)
    local first_geo =
        {x = controlbox_left + 27, y = button_y, an = 5, w = 40, h = wc_geo.h}
    local second_geo =
        {x = controlbox_left + 69, y = button_y, an = 5, w = 40, h = wc_geo.h}
    local third_geo =
        {x = controlbox_left + 115, y = button_y, an = 5, w = 40, h = wc_geo.h}

    -- Window control buttons use symbols in the custom mpv osd font
    -- because the official unicode codepoints are sufficiently
    -- exotic that a system might lack an installed font with them,
    -- and libass will complain that they are not present in the
    -- default font, even if another font with them is available.

    -- Close: ??
    ne = new_element('close', 'button')
    ne.content = '\238\132\149'
    ne.eventresponder['mbtn_left_up'] =
        function () mp.commandv('quit') end
    lo = add_layout('close')
    lo.geometry = third_geo
    lo.style = osc_styles.WinCtrl
    lo.alpha[3] = 0

    -- Minimize: ??
    ne = new_element('minimize', 'button')
    ne.content = '\\n\238\132\146'
    ne.eventresponder['mbtn_left_up'] =
        function () mp.commandv('cycle', 'window-minimized') end
    lo = add_layout('minimize')
    lo.geometry = first_geo
    lo.style = osc_styles.WinCtrl
    lo.alpha[3] = 0
    
    -- Maximize: ?? /??
    ne = new_element('maximize', 'button')
    if state.maximized or state.fullscreen then
        ne.content = '\238\132\148'
    else
        ne.content = '\238\132\147'
    end
    ne.eventresponder['mbtn_left_up'] =
        function ()
            if state.fullscreen then
                mp.commandv('cycle', 'fullscreen')
            else
                mp.commandv('cycle', 'window-maximized')
            end
        end
    lo = add_layout('maximize')
    lo.geometry = second_geo
    lo.style = osc_styles.WinCtrl
    lo.alpha[3] = 0
end

--
-- Layouts
--

local layouts = {}

-- Default layout
layouts = function ()

    local osc_geo = {w, h}

	osc_geo.w = osc_param.playresx
	osc_geo.h = 180

    -- origin of the controllers, left/bottom corner
    local posX = 0
    local posY = osc_param.playresy

    osc_param.areas = {} -- delete areas

    -- area for active mouse input
    add_area('input', get_hitbox_coords(posX, posY, 1, osc_geo.w, 120))
    
    -- area for top-left info button
    add_area('info_btn', get_hitbox_coords(0, 0, 7, 60, 48))
    
    -- area for skip intro button (at top right)
    add_area('skip_intro_btn', get_hitbox_coords(osc_geo.w - 110, 50, 5, 100, 32))

    -- area for show/hide
    add_area('showhide', 0, 0, osc_param.playresx, osc_param.playresy)

    -- fetch values
    local osc_w, osc_h=
        osc_geo.w, osc_geo.h

	--
    -- Controller Background
    --
	local lo

	new_element('TransBg', 'box')
	lo = add_layout('TransBg')
	lo.geometry = {x = posX, y = posY, an = 7, w = osc_w, h = 1}
	lo.style = osc_styles.TransBg
	lo.layer = 10
	lo.alpha[3] = 0
	
    --
    -- Alignment
    --
	local refX = osc_w / 2
	local refY = posY
	local geo
	
    --
    -- Seekbar
    --
    new_element('seekbarbg', 'box')
    lo = add_layout('seekbarbg')
    lo.geometry = {x = refX , y = refY - 96 , an = 5, w = osc_geo.w - 50, h = 8}
    lo.layer = 13
    lo.style = osc_styles.SeekbarBg
    lo.alpha[1] = 128
    lo.alpha[3] = 128
    lo.visible = false

    lo = add_layout('seekbar')
    lo.geometry = {x = refX, y = refY - 96 , an = 5, w = osc_geo.w - 50, h = 22}
	lo.style = osc_styles.SeekbarFg
    lo.slider.gap = 7
    lo.slider.tooltip_style = osc_styles.Tooltip
    lo.slider.tooltip_an = 2

    local showjump = user_opts.showjump and (osc_geo.w >= 540)
    local btn_spacing = 60
    if osc_geo.w < 820 then
        btn_spacing = math.max(34, math.floor((osc_geo.w - 380) / 7))
    end
    local offset = showjump and btn_spacing or 0
    
    --
    -- Volumebar
    --
    lo = new_element('volumebarbg', 'box')
    lo.visible = (osc_param.playresx >= 720) and user_opts.volumecontrol
    lo = add_layout('volumebarbg')
    lo.geometry = {x = 55, y = refY - 40, an = 4, w = 80, h = 2}
    lo.layer = 13
    lo.style = osc_styles.VolumebarBg

    lo = add_layout('volumebar')
    lo.geometry = {x = 55, y = refY - 40, an = 4, w = 80, h = 8}
    lo.style = osc_styles.VolumebarFg
    lo.slider.gap = 3
    lo.slider.tooltip_style = osc_styles.Tooltip
    lo.slider.tooltip_an = 2

	-- buttons
    lo = add_layout('pl_prev')
    lo.geometry = {x = refX - (2 * btn_spacing) - offset, y = refY - 40 , an = 5, w = 30, h = 24}
    lo.style = osc_styles.Ctrl2

	lo = add_layout('skipback')
    lo.geometry = {x = refX - btn_spacing - offset, y = refY - 40 , an = 5, w = 30, h = 24}
    lo.style = osc_styles.Ctrl2

    if showjump then
        lo = add_layout('jumpback')
        lo.geometry = {x = refX - btn_spacing, y = refY - 40 , an = 5, w = 30, h = 24}
        lo.style = osc_styles.Ctrl2
    end
			
    lo = add_layout('playpause')
    lo.geometry = {x = refX, y = refY - 40 , an = 5, w = 45, h = 45}
    lo.style = osc_styles.Ctrl1	

    if showjump then
        lo = add_layout('jumpfrwd')
        lo.geometry = {x = refX + btn_spacing, y = refY - 40 , an = 5, w = 30, h = 24}

        -- HACK: jumpfrwd's icon must be mirrored for nonstandard # of seconds
        -- as the font only has an icon without a number for rewinding
        lo.style = (user_opts.jumpiconnumber and jumpicons[user_opts.jumpamount] ~= nil) and osc_styles.Ctrl2 or osc_styles.Ctrl2Flip
    end

    lo = add_layout('skipfrwd')
    lo.geometry = {x = refX + btn_spacing + offset, y = refY - 40 , an = 5, w = 30, h = 24}
    lo.style = osc_styles.Ctrl2	

    lo = add_layout('pl_next')
    lo.geometry = {x = refX + (2 * btn_spacing) + offset, y = refY - 40 , an = 5, w = 30, h = 24}
    lo.style = osc_styles.Ctrl2

	-- Time
    lo = add_layout('tc_left')
    lo.geometry = {x = 25, y = refY - 84, an = 7, w = 64, h = 20}
    lo.style = osc_styles.Time	

    lo = add_layout('tc_right')
    lo.geometry = {x = osc_geo.w - 25 , y = refY -84, an = 9, w = 64, h = 20}
    lo.style = osc_styles.Time	

    lo = add_layout('tog_fs')
    lo.geometry = {x = osc_geo.w - 37, y = refY - 40, an = 5, w = 24, h = 24}
    lo.style = osc_styles.Ctrl3
    lo.visible = false

    local right_step = math.min(50, math.max(34, math.floor((osc_geo.w - refX - 160) / 5)))
    local right_btn_x = osc_geo.w - 37

    -- cy_sub (always allocated its own distinct slot)
    lo = add_layout('cy_sub')
    lo.geometry = {x = right_btn_x, y = refY - 40, an = 5, w = 40, h = 40}
    lo.style = osc_styles.Ctrl3
    lo.visible = (osc_param.playresx >= 460)
    right_btn_x = right_btn_x - right_step

    update_tracklist()
    apply_preferred_audio()
    if #tracks_osc.audio > 1 then
        lo = add_layout('cy_audio')
        lo.geometry = {x = right_btn_x, y = refY - 40, an = 5, w = 40, h = 40}
        lo.style = osc_styles.Ctrl3
        lo.visible = (osc_param.playresx >= 460)
        right_btn_x = right_btn_x - right_step
    else
        lo = add_layout('cy_audio')
        lo.geometry = {x = -1000, y = -1000, an = 5, w = 0, h = 0}
        lo.style = osc_styles.Ctrl3
        lo.visible = false
    end

    local quality_srcs = get_quality_sources()
    if quality_srcs ~= nil and #quality_srcs > 0 then
        lo = add_layout('cy_quality')
        lo.geometry = {x = right_btn_x, y = refY - 40, an = 5, w = 40, h = 40}
        lo.style = osc_styles.Ctrl3
        lo.visible = (osc_param.playresx >= 540)
        right_btn_x = right_btn_x - right_step
    else
        lo = add_layout('cy_quality')
        lo.geometry = {x = -1000, y = -1000, an = 5, w = 0, h = 0}
        lo.style = osc_styles.Ctrl3
        lo.visible = false
    end

    local server_srcs = get_server_sources()
    if server_srcs ~= nil and #server_srcs > 1 then
        lo = add_layout('cy_server')
        lo.geometry = {x = right_btn_x, y = refY - 40, an = 5, w = 40, h = 40}
        lo.style = osc_styles.Ctrl3
        lo.visible = (osc_param.playresx >= 580)
        right_btn_x = right_btn_x - right_step
    else
        lo = add_layout('cy_server')
        lo.geometry = {x = -1000, y = -1000, an = 5, w = 0, h = 0}
        lo.style = osc_styles.Ctrl3
        lo.visible = false
    end

    lo = add_layout('cy_speed')
    lo.geometry = {x = right_btn_x, y = refY - 40, an = 5, w = 40, h = 40}
    lo.style = osc_styles.Ctrl3
    lo.visible = (osc_param.playresx >= 460)

    lo = add_layout('vol_ctrl')
    lo.geometry = {x = 37, y = refY - 40, an = 5, w = 24, h = 24}
    lo.style = osc_styles.Ctrl3
    lo.visible = (osc_param.playresx >= 460)    

	lo = add_layout('tog_info')
    lo.geometry = {x = 25, y = 20, an = 5, w = 24, h = 24}
    lo.style = osc_styles.Ctrl3
    lo.visible = true

    lo = add_layout('skip_intro_bg')
    lo.geometry = {x = osc_geo.w - 110, y = 50, an = 5, w = 100, h = 32}
    lo.style = '{\\blur0\\bord0\\1c&H000000&\\1a&H40&}'
    lo.box.radius = 6
    lo.layer = 9
    lo.visible = true

    lo = add_layout('skip_intro')
    lo.geometry = {x = osc_geo.w - 110, y = 50, an = 5, w = 100, h = 32}
    lo.style = '{\\q2\\blur0\\bord0\\1c&HFFFFFF&\\fs18\\fn' .. (user_opts.font or "sans-serif") .. '}'
    lo.layer = 10
    lo.visible = true
    
    geo = { x = 50, y = refY - 132, an = 1, w = osc_geo.w - 75, h = 48 }
    lo = add_layout('title')
    lo.geometry = geo
    lo.style = string.format('%s{\\clip(%f,%f,%f,%f)}', osc_styles.Title,
								geo.x, geo.y - geo.h, geo.x + geo.w , geo.y + 5)
	lo.alpha[3] = 0
    lo.button.maxchars = geo.w / 23
end

-- Validate string type user options
function validate_user_opts()
    if user_opts.windowcontrols ~= 'auto' and
       user_opts.windowcontrols ~= 'yes' and
       user_opts.windowcontrols ~= 'no' then
        msg.warn('windowcontrols cannot be \'' ..
                user_opts.windowcontrols .. '\'. Ignoring.')
        user_opts.windowcontrols = 'auto'
    end
end

function update_options(list)
    validate_user_opts()
    request_tick()
    visibility_mode(user_opts.visibility, true)
    update_duration_watch()
    request_init()
end

-- OSC INIT
function osc_init()
    msg.debug('osc_init')

    -- set canvas resolution according to display aspect and scaling setting
    local baseResY = 720
    local display_w, display_h, display_aspect = mp.get_osd_size()
    local scale = 1

    if (mp.get_property('video') == 'no') then -- dummy/forced window
        scale = user_opts.scaleforcedwindow
    elseif state.fullscreen then
        scale = user_opts.scalefullscreen
    else
        scale = user_opts.scalewindowed
    end

    if user_opts.vidscale then
        osc_param.unscaled_y = baseResY
    else
        osc_param.unscaled_y = display_h
    end
    
    -- Dynamic scaling for small window heights (tiling managers)
    if display_h > 0 and display_h < 720 then
        local scale_multiplier = 1.0 + (720 - display_h) / 470 * 0.6
        if scale_multiplier > 1.6 then scale_multiplier = 1.6 end
        scale = scale * scale_multiplier
    end
    
    osc_param.playresy = osc_param.unscaled_y / scale
    if (display_aspect > 0) then
        osc_param.display_aspect = display_aspect
    end
    osc_param.playresx = osc_param.playresy * osc_param.display_aspect

    -- stop seeking with the slider to prevent skipping files
    state.active_element = nil

    elements = {}

    -- some often needed stuff
    local pl_count = mp.get_property_number('playlist-count', 0)
    local have_pl = (pl_count > 1)
    local pl_pos = mp.get_property_number('playlist-pos', 0) + 1
    local have_ch = (mp.get_property_number('chapters', 0) > 0)
    local loop = mp.get_property('loop-playlist', 'no')

    local ne

    -- prev
    ne = new_element('pl_prev', 'button')

    ne.content = icons.previous
    ne.enabled = (state.has_prev == "yes")
    ne.eventresponder['mbtn_left_up'] =
        function ()
            if ne.enabled then
                if pl_pos > 1 then
                    mp.commandv('playlist-prev', 'weak')
                else
                    state.loading_active = true
                    state.switching_episode = true
                    state.loading_message = "Loading previous episode..."
                    state.loading_start_time = mp.get_time()
                    mp.set_property("pause", "yes")
                    show_osc()
                    request_tick()
                    mp.set_property("user-data/strawverse-action", "prev")
                end
            end
        end
    ne.eventresponder['mbtn_right_up'] =
        function () show_message(get_playlist()) end

    --next
    ne = new_element('pl_next', 'button')

    ne.content = icons.next
    ne.enabled = (state.has_next == "yes")
    ne.eventresponder['mbtn_left_up'] =
        function ()
            if ne.enabled then
                if have_pl and (pl_pos < pl_count) then
                    mp.commandv('playlist-next', 'weak')
                else
                    state.loading_active = true
                    state.switching_episode = true
                    state.loading_message = "Loading next episode..."
                    state.loading_start_time = mp.get_time()
                    mp.set_property("pause", "yes")
                    show_osc()
                    request_tick()
                    mp.set_property("user-data/strawverse-action", "next")
                end
            end
        end
    ne.eventresponder['mbtn_right_up'] =
        function () show_message(get_playlist()) end


    --play control buttons
    --playpause
    ne = new_element('playpause', 'button')

    ne.content = function ()
        if mp.get_property('pause') == 'yes' then
            return (icons.play)
        else
            return (icons.pause)
        end
    end
    ne.eventresponder['mbtn_left_up'] = function ()
        if mp.get_property_bool("eof-reached") then
            mp.command("no-osd seek 0 absolute")
            mp.set_property("pause", "no")
        else
            mp.commandv('cycle', 'pause')
        end
    end
    --ne.eventresponder['mbtn_right_up'] =
    --    function () mp.commandv('script-binding', 'open-file-dialog') end

    if user_opts.showjump then
        local jumpamount = user_opts.jumpamount
        local jumpmode = user_opts.jumpmode
        local icons = jumpicons.default
        if user_opts.jumpiconnumber then
            icons = jumpicons[jumpamount] or jumpicons.default
        end

        --jumpback
        ne = new_element('jumpback', 'button')

        ne.softrepeat = true
        ne.content = icons[1]
        ne.eventresponder['mbtn_left_down'] =
            --function () mp.command('seek -5') end
            function () mp.commandv('seek', -jumpamount, jumpmode) end
        ne.eventresponder['shift+mbtn_left_down'] =
            function () mp.commandv('frame-back-step') end
        ne.eventresponder['mbtn_right_down'] =
            --function () mp.command('seek -60') end
            function () mp.commandv('seek', -60, jumpmode) end
        ne.eventresponder['enter'] =
            --function () mp.command('seek -5') end
            function () mp.commandv('seek', -jumpamount, jumpmode) end


        --jumpfrwd
        ne = new_element('jumpfrwd', 'button')

        ne.softrepeat = true
        ne.content = icons[2]
        ne.eventresponder['mbtn_left_down'] =
            --function () mp.command('seek +5') end
            function () mp.commandv('seek', jumpamount, jumpmode) end
        ne.eventresponder['shift+mbtn_left_down'] =
            function () mp.commandv('frame-step') end
        ne.eventresponder['mbtn_right_down'] =
            --function () mp.command('seek +60') end
            function () mp.commandv('seek', 60, jumpmode) end
        ne.eventresponder['enter'] =
            --function () mp.command('seek +5') end
            function () mp.commandv('seek', jumpamount, jumpmode) end
    end
    

    --skipback
    ne = new_element('skipback', 'button')

    ne.softrepeat = true
    ne.content = icons.backward
    ne.enabled = true
    ne.eventresponder['mbtn_left_down'] =
        function ()
            if have_ch then
                mp.commandv("add", "chapter", -1)
            else
                mp.commandv("seek", -30, "relative", "keyframes")
            end
        end
    ne.eventresponder['mbtn_right_down'] =
        function () show_message(get_chapterlist()) end
    ne.eventresponder['enter'] =
        function ()
            if have_ch then
                mp.commandv("add", "chapter", -1)
            else
                mp.commandv("seek", -30, "relative", "keyframes")
            end
        end

    --skipfrwd
    ne = new_element('skipfrwd', 'button')

    ne.softrepeat = true
    ne.content = icons.forward
    ne.enabled = true
    ne.eventresponder['mbtn_left_down'] =
        function ()
            if have_ch then
                mp.commandv("add", "chapter", 1)
            else
                mp.commandv("seek", 30, "relative", "keyframes")
            end
        end
    ne.eventresponder['mbtn_right_down'] =
        function () show_message(get_chapterlist()) end
    ne.eventresponder['enter'] =
        function ()
            if have_ch then
                mp.commandv("add", "chapter", 1)
            else
                mp.commandv("seek", 30, "relative", "keyframes")
            end
        end

    --
    update_tracklist()
    
    --cy_audio
    ne = new_element('cy_audio', 'button')
    ne.enabled = (#tracks_osc.audio > 1)
    ne.off = (get_track('audio') == 0)
    ne.visible = (#tracks_osc.audio > 1 and osc_param.playresx >= 460)
    ne.content = icons.audio
    ne.tooltip_style = nil
    ne.tooltipF = nil
    ne.eventresponder['mbtn_left_down'] = function () end
    ne.eventresponder['mbtn_left_up'] = function ()
        if audio_menu.active then
            close_audio_menu()
        else
            open_audio_menu()
        end
    end
    ne.eventresponder['mbtn_right_up'] =
        function () set_track('audio', 1) end
    ne.eventresponder['shift+mbtn_left_down'] =
        function () show_message(get_tracklist('audio')) end
    ne.eventresponder['enter'] =
        function () set_track('audio', 1); show_message(get_tracklist('audio')) end
                
    --cy_sub
    ne = new_element('cy_sub', 'button')
    ne.enabled = true
    ne.off = false
    ne.visible = (osc_param.playresx >= 460)
    ne.content = icons.sub
    ne.tooltip_style = nil
    ne.tooltipF = nil
    ne.eventresponder['mbtn_left_down'] = function () end
    ne.eventresponder['mbtn_left_up'] = function ()
        if sub_menu.active then
            close_sub_menu()
        else
            open_sub_menu()
        end
    end
    
    --cy_server
    ne = new_element('cy_server', 'button')
    ne.content = icons.cloud
    ne.tooltip_style = nil
    ne.tooltipF = nil
    ne.eventresponder['mbtn_left_down'] = function () end
    ne.eventresponder['mbtn_left_up'] = function ()
        if server_menu.active and server_menu.menu_type == "servers" then
            close_server_menu()
        else
            open_server_menu("servers")
        end
    end

    --cy_quality
    ne = new_element('cy_quality', 'button')
    ne.content = '{\\p1}m 1 3 l 10 3 l 10 1.5 l 13 1.5 l 13 6.5 l 10 6.5 l 10 5 l 1 5 m 15 3 l 19 3 l 19 5 l 15 5 m 1 9 l 4 9 l 4 11 l 1 11 m 6 7.5 l 9 7.5 l 9 9 l 19 9 l 19 11 l 9 11 l 9 12.5 l 6 12.5 m 1 15 l 10 15 l 10 13.5 l 13 13.5 l 13 18.5 l 10 18.5 l 10 17 l 1 17 m 15 15 l 19 15 l 19 17 l 15 17{\\p0}'
    ne.tooltip_style = nil
    ne.tooltipF = nil
    ne.eventresponder['mbtn_left_down'] = function () end
    ne.eventresponder['mbtn_left_up'] = function ()
        if server_menu.active and server_menu.menu_type == "quality" then
            close_server_menu()
        else
            open_server_menu("quality")
        end
    end
    
    --cy_speed
    ne = new_element('cy_speed', 'button')
    ne.enabled = true
    ne.visible = true
    ne.content = function ()
        local spd = mp.get_property_number("speed", 1.0)
        if math.abs(spd - 1.0) < 0.01 then
            return "1x"
        else
            return string.format("%.2gx", spd)
        end
    end
    ne.tooltip_style = nil
    ne.tooltipF = nil
    ne.eventresponder['mbtn_left_down'] = function () end
    ne.eventresponder['mbtn_left_up'] = function ()
        if speed_menu.active then
            close_speed_menu()
        else
            open_speed_menu()
        end
    end
    ne.eventresponder['shift+mbtn_left_up'] = function ()
        step_speed(-1)
    end
    ne.eventresponder['mbtn_right_up'] = function ()
        if speed_menu.active then
            close_speed_menu()
        else
            open_speed_menu()
        end
    end
    ne.eventresponder['wheel_up_press'] = function ()
        step_speed(1)
    end
    ne.eventresponder['wheel_down_press'] = function ()
        step_speed(-1)
    end

    -- vol_ctrl
    ne = new_element('vol_ctrl', 'button')
    ne.enabled = (get_track('audio')>0)
    ne.visible = (osc_param.playresx >= 650) and user_opts.volumecontrol
    ne.content = function ()
        if (state.mute) then
            return (icons.volume_mute)
        else
            return (icons.volume)
        end
    end
    ne.eventresponder['mbtn_left_up'] =
        function () mp.commandv('cycle', 'mute') end
    ne.eventresponder["wheel_up_press"] =
        function () mp.commandv("osd-auto", "add", "volume", 5) end
    ne.eventresponder["wheel_down_press"] =
        function () mp.commandv("osd-auto", "add", "volume", -5) end
    
    --tog_fs
    ne = new_element('tog_fs', 'button')
    ne.enabled = false
    ne.visible = false
    ne.eventresponder = {}

    --tog_info
    ne = new_element('tog_info', 'button')
    ne.content = icons.info
    ne.visible = (osc_param.playresx >= 600)
    ne.eventresponder['mbtn_left_up'] =
        function () mp.commandv('script-binding', 'stats/display-stats-toggle') end

    -- skip_intro_bg
    ne = new_element('skip_intro_bg', 'box')
    ne.visible = true

    -- skip_intro
    ne = new_element('skip_intro', 'button')
    ne.content = "Skip Intro"
    ne.visible = true
    ne.eventresponder['mbtn_left_up'] = function ()
        local op_end = tonumber(mp.get_opt("modernx-op-end")) or 0
        if op_end > 0 then
            mp.commandv('seek', op_end, 'absolute')
        end
    end

    -- title
    ne = new_element('title', 'button')
    ne.content = function ()
        local title = state.forced_title or
                      mp.command_native({"expand-text", user_opts.title})
        if state.paused then
			title = title:gsub('\\n', ' '):gsub('\\$', ''):gsub('{','\\{')
		else
			title = title:gsub('\\n', ' '):gsub('\\$', ''):gsub('{','\\{') --title = ' '
		end
        return not (title == '') and title or ' '
    end
    ne.visible = osc_param.playresy >= 320 and user_opts.showtitle
    
    --seekbar
    ne = new_element('seekbar', 'slider')

    ne.enabled = not (mp.get_property('percent-pos') == nil)
    state.slider_element = ne.enabled and ne or nil  -- used for forced_title
    ne.slider.markerF = function ()
        local duration = mp.get_property_number('duration', nil)
        if not (duration == nil) then
            local chapters = mp.get_property_native('chapter-list', {})
            local markers = {}
            for n = 1, #chapters do
                markers[n] = (chapters[n].time / duration * 100)
            end
            return markers
        else
            return {}
        end
    end
    ne.slider.posF =
        function () return mp.get_property_number('percent-pos', nil) end
    ne.slider.tooltipF = function (pos)
        local duration = mp.get_property_number('duration', nil)
        if not ((duration == nil) or (pos == nil)) then
            possec = duration * (pos / 100)
            return mp.format_time(possec)
        else
            return ''
        end
    end
    ne.slider.seekRangesF = function()
        if not user_opts.seekrange then
            return nil
        end
        local cache_state = state.cache_state
        if not cache_state then
            return nil
        end
        local duration = mp.get_property_number('duration', nil)
        if (duration == nil) or duration <= 0 then
            return nil
        end
        local ranges = cache_state['seekable-ranges']
        if #ranges == 0 then
            return nil
        end
        local nranges = {}
        for _, range in pairs(ranges) do
            nranges[#nranges + 1] = {
                ['start'] = 100 * range['start'] / duration,
                ['end'] = 100 * range['end'] / duration,
            }
        end
        return nranges
    end
    ne.eventresponder['mouse_move'] = --keyframe seeking when mouse is dragged
        function (element)
			if not element.state.mbtnleft then return end -- allow drag for mbtnleft only!
            -- mouse move events may pile up during seeking and may still get
            -- sent when the user is done seeking, so we need to throw away
            -- identical seeks
            local seekto = get_slider_value(element)
            if (element.state.lastseek == nil) or
                (not (element.state.lastseek == seekto)) then
                    local flags = 'absolute-percent'
                    if not user_opts.seekbarkeyframes then
                        flags = flags .. '+exact'
                    end
                    mp.commandv('seek', seekto, flags)
                    element.state.lastseek = seekto
            end

        end
    ne.eventresponder['mbtn_left_down'] = --exact seeks on single clicks
        function (element)
			mp.commandv('seek', get_slider_value(element), 'absolute-percent', 'exact')
			element.state.mbtnleft = true
		end
	ne.eventresponder['mbtn_left_up'] =
		function (element) element.state.mbtnleft = false end
    ne.eventresponder['mbtn_right_down'] = --seeks to chapter start
        function (element)
			local duration = mp.get_property_number('duration', nil)
			if not (duration == nil) then
				local chapters = mp.get_property_native('chapter-list', {})
				if #chapters > 0 then
					local pos = get_slider_value(element)
					local ch = #chapters
					for n = 1, ch do
						if chapters[n].time / duration * 100 >= pos then
							ch = n - 1
							break
						end
					end
					mp.commandv('set', 'chapter', ch - 1)
					--if chapters[ch].title then show_message(chapters[ch].time) end
				end
			end
		end
    ne.eventresponder['reset'] =
        function (element) element.state.lastseek = nil end

    --volumebar
    ne = new_element('volumebar', 'slider')
    ne.visible = (osc_param.playresx >= 700) and user_opts.volumecontrol
    ne.enabled = (get_track('audio')>0)
    ne.slider.markerF = function ()
        return {}
    end
    ne.slider.seekRangesF = function()
      return nil
    end
    ne.slider.posF =
        function ()
            local val = mp.get_property_number('volume', nil)
            return val*val/100
        end
    ne.eventresponder['mouse_move'] =
        function (element)
            if not element.state.mbtnleft then return end -- allow drag for mbtnleft only!
            local seekto = get_slider_value(element)
            if (element.state.lastseek == nil) or
                (not (element.state.lastseek == seekto)) then
                    mp.commandv('set', 'volume', 10*math.sqrt(seekto))
                    element.state.lastseek = seekto
            end
        end
    ne.eventresponder['mbtn_left_down'] = --exact seeks on single clicks
        function (element)
            local seekto = get_slider_value(element)
            mp.commandv('set', 'volume', 10*math.sqrt(seekto))
            element.state.mbtnleft = true
        end
    ne.eventresponder['mbtn_left_up'] =
        function (element) element.state.mbtnleft = false end
    ne.eventresponder['reset'] =
        function (element) element.state.lastseek = nil end
    ne.eventresponder["wheel_up_press"] =
        function () mp.commandv("osd-auto", "add", "volume", 5) end
    ne.eventresponder["wheel_down_press"] =
        function () mp.commandv("osd-auto", "add", "volume", -5) end
    
    -- tc_left (current pos)
    ne = new_element('tc_left', 'button')
    ne.content = function ()
	if (state.fulltime) then
		return (mp.get_property_osd('playback-time/full'))
	else
		return (mp.get_property_osd('playback-time'))
	end
    end
    ne.eventresponder["mbtn_left_up"] = function ()
        state.fulltime = not state.fulltime
        request_init()
    end
    -- tc_right (total/remaining time)
    ne = new_element('tc_right', 'button')
    ne.content = function ()
        if (mp.get_property_number('duration', 0) <= 0) then return '--:--:--' end
        if (state.rightTC_trem) then
		if (state.fulltime) then
			return ('-'..mp.get_property_osd('playtime-remaining/full'))
		else
			return ('-'..mp.get_property_osd('playtime-remaining'))
		end
        else
		if (state.fulltime) then
			return (mp.get_property_osd('duration/full'))
		else
			return (mp.get_property_osd('duration'))
		end
			
        end
    end
    ne.eventresponder['mbtn_left_up'] =
        function () state.rightTC_trem = not state.rightTC_trem end

    -- load layout
    layouts()

    -- load window controls
    if window_controls_enabled() then
        window_controls()
    end

    --do something with the elements
    prepare_elements()
end

function shutdown()
    
end

--
-- Other important stuff
--


function show_osc()
    -- show when disabled can happen (e.g. mouse_move) due to async/delayed unbinding
    if not state.enabled then return end

    msg.trace('show_osc')
    --remember last time of invocation (mouse move)
    state.showtime = mp.get_time()

    osc_visible(true)
    
    if user_opts.keyboardnavigation == true then
        osc_enable_key_bindings()
    end

    if (user_opts.fadeduration > 0) then
        state.anitype = nil
    end
end

function hide_osc()
    msg.trace('hide_osc')
    if not state.enabled then
        -- typically hide happens at render() from tick(), but now tick() is
        -- no-op and won't render again to remove the osc, so do that manually.
        state.osc_visible = false
        render_wipe()
        if user_opts.keyboardnavigation == true then
            osc_disable_key_bindings()
        end
    elseif (user_opts.fadeduration > 0) then
        if not(state.osc_visible == false) then
            state.anitype = 'out'
            request_tick()
        end
    else
        osc_visible(false)
    end
end

function osc_visible(visible)
    if state.osc_visible ~= visible then
        state.osc_visible = visible
    end
    request_tick()
end

function pause_state(name, enabled)
    state.paused = enabled
    mp.add_timeout(0.1, function() state.osd:update() end) 
    if user_opts.showonpause then
		if enabled then
			state.lastvisibility = user_opts.visibility
			visibility_mode("always", true)
			show_osc()
		else
			visibility_mode(state.lastvisibility, true)
		end
	end
    request_tick()
end

function cache_state(name, st)
    state.cache_state = st
    request_tick()
end

-- Request that tick() is called (which typically re-renders the OSC).
-- The tick is then either executed immediately, or rate-limited if it was
-- called a small time ago.
function request_tick()
    if state.tick_timer == nil then
        state.tick_timer = mp.add_timeout(0, tick)
    end

    if not state.tick_timer:is_enabled() then
        local now = mp.get_time()
        local timeout = tick_delay - (now - state.tick_last_time)
        if timeout < 0 then
            timeout = 0
        end
        state.tick_timer.timeout = timeout
        state.tick_timer:resume()
    end
end

function mouse_leave()
    if get_hidetimeout() >= 0 then
        hide_osc()
    end
    -- reset mouse position
    state.last_mouseX, state.last_mouseY = nil, nil
    state.mouse_in_window = false
end

function request_init()
    state.initREQ = true
    request_tick()
end

-- Like request_init(), but also request an immediate update
function request_init_resize()
    request_init()
    -- ensure immediate update
    state.tick_timer:kill()
    state.tick_timer.timeout = 0
    state.tick_timer:resume()
end

function render_wipe()
    msg.trace('render_wipe()')
    state.osd:remove()
end

function render()
    msg.trace('rendering')
    local current_screen_sizeX, current_screen_sizeY, aspect = mp.get_osd_size()
    local mouseX, mouseY = get_virt_mouse_pos()
    local now = mp.get_time()

    -- check if display changed, if so request reinit
    if not (state.mp_screen_sizeX == current_screen_sizeX
        and state.mp_screen_sizeY == current_screen_sizeY) then

        request_init_resize()

        state.mp_screen_sizeX = current_screen_sizeX
        state.mp_screen_sizeY = current_screen_sizeY
    end

    -- init management
    if state.active_element then
        -- mouse is held down on some element - keep ticking and igore initReq
        -- till it's released, or else the mouse-up (click) will misbehave or
        -- get ignored. that's because osc_init() recreates the osc elements,
        -- but mouse handling depends on the elements staying unmodified
        -- between mouse-down and mouse-up (using the index active_element).
        request_tick()
    elseif state.initREQ then
        osc_init()
        state.initREQ = false

        -- store initial mouse position
        if (state.last_mouseX == nil or state.last_mouseY == nil)
            and not (mouseX == nil or mouseY == nil) then

            state.last_mouseX, state.last_mouseY = mouseX, mouseY
        end
    end


    -- fade animation
    if not(state.anitype == nil) then

        if (state.anistart == nil) then
            state.anistart = now
        end

        if (now < state.anistart + (user_opts.fadeduration/1000)) then

            if (state.anitype == 'in') then --fade in
                osc_visible(true)
                state.animation = scale_value(state.anistart,
                    (state.anistart + (user_opts.fadeduration/1000)),
                    255, 0, now)
            elseif (state.anitype == 'out') then --fade out
                state.animation = scale_value(state.anistart,
                    (state.anistart + (user_opts.fadeduration/1000)),
                    0, 255, now)
            end

        else
            if (state.anitype == 'out') then
                osc_visible(false)
            end
            state.anistart = nil
            state.animation = nil
            state.anitype =  nil
        end
    else
        state.anistart = nil
        state.animation = nil
        state.anitype =  nil
    end

    --mouse show/hide area
    for k,cords in pairs(osc_param.areas['showhide']) do
        set_virt_mouse_area(cords.x1, cords.y1, cords.x2, cords.y2, 'showhide')
    end
    if osc_param.areas['showhide_wc'] then
        for k,cords in pairs(osc_param.areas['showhide_wc']) do
            set_virt_mouse_area(cords.x1, cords.y1, cords.x2, cords.y2, 'showhide_wc')
        end
    else
        set_virt_mouse_area(0, 0, 0, 0, 'showhide_wc')
    end
    do_enable_keybindings()

    --mouse input area
    local mouse_over_osc = false

    for _,cords in ipairs(osc_param.areas['input']) do
        if state.osc_visible then -- activate only when OSC is actually visible
            set_virt_mouse_area(cords.x1, cords.y1, cords.x2, cords.y2, 'input')
        end
        if state.osc_visible ~= state.input_enabled then
            if state.osc_visible then
                mp.enable_key_bindings('input')
            else
                mp.disable_key_bindings('input')
            end
            state.input_enabled = state.osc_visible
        end

        if (mouse_hit_coords(cords.x1, cords.y1, cords.x2, cords.y2)) then
            mouse_over_osc = true
        end
    end

    if osc_param.areas['window-controls'] then
        for _,cords in ipairs(osc_param.areas['window-controls']) do
            if state.osc_visible then -- activate only when OSC is actually visible
                set_virt_mouse_area(cords.x1, cords.y1, cords.x2, cords.y2, 'window-controls')
                mp.enable_key_bindings('window-controls')
            else
                mp.disable_key_bindings('window-controls')
            end

            if (mouse_hit_coords(cords.x1, cords.y1, cords.x2, cords.y2)) then
                mouse_over_osc = true
            end
        end
    end

    if osc_param.areas['info_btn'] then
        for _,cords in ipairs(osc_param.areas['info_btn']) do
            if state.osc_visible then
                set_virt_mouse_area(cords.x1, cords.y1, cords.x2, cords.y2, 'info_btn')
                mp.enable_key_bindings('info_btn')
            else
                mp.disable_key_bindings('info_btn')
            end
            if (mouse_hit_coords(cords.x1, cords.y1, cords.x2, cords.y2)) then
                mouse_over_osc = true
            end
        end
    end

    if osc_param.areas['skip_intro_btn'] then
        for _,cords in ipairs(osc_param.areas['skip_intro_btn']) do
            local skip_intro_el = elements['skip_intro']
            if skip_intro_el and skip_intro_el.enabled then
                set_virt_mouse_area(cords.x1, cords.y1, cords.x2, cords.y2, 'skip_intro_btn')
                mp.enable_key_bindings('skip_intro_btn')
            else
                mp.disable_key_bindings('skip_intro_btn')
            end
            if skip_intro_el and skip_intro_el.enabled and (mouse_hit_coords(cords.x1, cords.y1, cords.x2, cords.y2)) then
                mouse_over_osc = true
            end
        end
    end

    if update_watch_prompt_mouse_area then
        update_watch_prompt_mouse_area()
    end

    if osc_param.areas['window-controls-title'] then
        for _,cords in ipairs(osc_param.areas['window-controls-title']) do
            if (mouse_hit_coords(cords.x1, cords.y1, cords.x2, cords.y2)) then
                mouse_over_osc = true
            end
        end
    end

    -- autohide
    if not (state.showtime == nil) and (get_hidetimeout() >= 0) then
        local timeout = state.showtime + (get_hidetimeout()/1000) - now
        if timeout <= 0 then
            if (state.active_element == nil) and not (mouse_over_osc) and not server_menu.active and not speed_menu.active and not sub_menu.active and not audio_menu.active then
                hide_osc()
            end
        else
            -- the timer is only used to recheck the state and to possibly run
            -- the code above again
            if not state.hide_timer then
                state.hide_timer = mp.add_timeout(0, tick)
            end
            state.hide_timer.timeout = timeout
            -- re-arm
            state.hide_timer:kill()
            state.hide_timer:resume()
        end
    end


    -- actual rendering
    local ass = assdraw.ass_new()

    -- Messages
    render_message(ass)

    -- actual OSC
    if state.osc_visible then
        render_elements(ass)
    end

    -- submit
    if server_menu.active then
        draw_server_menu(ass)
    end
    if speed_menu.active then
        draw_speed_menu(ass)
    end
    if sub_menu.active then
        draw_sub_menu(ass)
    end
    if audio_menu.active then
        draw_audio_menu(ass)
    end

    -- Loading spinner overlay
    if state.loading_active then
        draw_loading_spinner(ass)
    end

    set_osd(osc_param.playresy * osc_param.display_aspect,
            osc_param.playresy, ass.text)
end

--
-- Eventhandling
--

local function element_has_action(element, action)
    return element and element.eventresponder and
        element.eventresponder[action]
end

local menu_click_in_progress = false

function process_event(source, what)
    -- Handle menu drawer clicks if server, speed, or sub menu is active
    if source == 'mbtn_left' then
        if what == 'down' then
            local mx, my = get_virt_mouse_pos()

            -- Check if click is directly on menu buttons
            local hit_btn = nil
            for n = 1, #elements do
                if elements[n] and elements[n].hitbox and elements[n].visible ~= false and elements[n].enabled ~= false then
                    if elements[n].layout == nil or elements[n].layout.visible ~= false then
                        local hb = elements[n].hitbox
                        if mx >= hb.x1 and mx <= hb.x2 and my >= hb.y1 and my <= hb.y2 then
                            local nname = elements[n].name
                            if nname == 'cy_speed' or nname == 'cy_sub' or nname == 'cy_server' or nname == 'cy_quality' then
                                hit_btn = nname
                                break
                            end
                        end
                    end
                end
            end

            if hit_btn == 'cy_speed' then
                close_server_menu()
                close_sub_menu()
                close_audio_menu()
                if speed_menu.active then
                    close_speed_menu()
                else
                    open_speed_menu()
                end
                menu_click_in_progress = true
                return
            elseif hit_btn == 'cy_audio' then
                close_server_menu()
                close_speed_menu()
                close_sub_menu()
                if audio_menu.active then
                    close_audio_menu()
                else
                    open_audio_menu()
                end
                menu_click_in_progress = true
                return
            elseif hit_btn == 'cy_sub' then
                close_server_menu()
                close_speed_menu()
                close_audio_menu()
                if sub_menu.active then
                    close_sub_menu()
                else
                    open_sub_menu()
                end
                menu_click_in_progress = true
                return
            elseif hit_btn == 'cy_server' then
                close_speed_menu()
                close_sub_menu()
                close_audio_menu()
                if server_menu.active and server_menu.menu_type == "servers" then
                    close_server_menu()
                else
                    open_server_menu("servers")
                end
                menu_click_in_progress = true
                return
            elseif hit_btn == 'cy_quality' then
                close_speed_menu()
                close_sub_menu()
                close_audio_menu()
                if server_menu.active and server_menu.menu_type == "quality" then
                    close_server_menu()
                else
                    open_server_menu("quality")
                end
                menu_click_in_progress = true
                return
            elseif audio_menu.active then
                local w = 220
                local item_h = 28
                local total_items = math.max(1, #tracks_osc.audio)
                local h = 30 + item_h * total_items + 10
                local menu_x = osc_param.playresx - w - 15
                local menu_y = osc_param.playresy - h - 55
                if menu_y < 10 then menu_y = 10 end

                if mx >= menu_x and mx <= menu_x + w and my >= menu_y and my <= menu_y + h then
                    if my >= menu_y + 25 then
                        local idx = math.floor((my - (menu_y + 30)) / item_h) + 1
                        if idx >= 1 and idx <= #tracks_osc.audio then
                            audio_menu.selected_index = idx
                            select_audio()
                        end
                    else
                        close_audio_menu()
                    end
                else
                    close_audio_menu()
                end
                menu_click_in_progress = true
                return
            end

            if speed_menu.active then
                local w = 160
                local item_h = 28
                local num_speeds = (speed_menu.speeds and #speed_menu.speeds) or 1
                local h = 30 + item_h * num_speeds + 10
                local menu_x = osc_param.playresx - w - 15
                local menu_y = osc_param.playresy - h - 55
                if menu_y < 10 then menu_y = 10 end
                
                if mx >= menu_x and mx <= menu_x + w and my >= menu_y and my <= menu_y + h then
                    if my >= menu_y + 25 then
                        local idx = math.floor((my - (menu_y + 30)) / item_h) + 1
                        if idx >= 1 and idx <= num_speeds then
                            speed_menu.selected_index = idx
                            select_speed()
                        end
                    else
                        close_speed_menu()
                    end
                else
                    close_speed_menu()
                end
                menu_click_in_progress = true
                return
            elseif server_menu.active then
                local w = 200
                local item_h = 28
                local num_sources = (server_menu.sources and #server_menu.sources) or 1
                local h = 30 + item_h * num_sources + 10
                local menu_x = osc_param.playresx - w - 15
                local menu_y = osc_param.playresy - h - 55
                if menu_y < 10 then menu_y = 10 end
                
                if mx >= menu_x and mx <= menu_x + w and my >= menu_y and my <= menu_y + h then
                    if my >= menu_y + 25 then
                        local idx = math.floor((my - (menu_y + 30)) / item_h) + 1
                        if idx >= 1 and idx <= num_sources then
                            server_menu.selected_index = idx
                            select_server()
                        end
                    else
                        close_server_menu()
                    end
                else
                    close_server_menu()
                end
                menu_click_in_progress = true
                return
            elseif sub_menu.active then
                local is_settings_view = (sub_menu.view == "settings")
                local w = is_settings_view and 210 or 185
                local item_h = 28
                local total_items = get_sub_menu_count()
                local h = 30 + item_h * total_items + 10
                local menu_x = osc_param.playresx - w - 15
                local menu_y = osc_param.playresy - h - 55
                if menu_y < 10 then menu_y = 10 end
                
                if mx >= menu_x and mx <= menu_x + w and my >= menu_y and my <= menu_y + h then
                    if my >= menu_y + 25 then
                        local idx = math.floor((my - (menu_y + 30)) / item_h) + 1
                        if idx >= 1 and idx <= total_items then
                            sub_menu.selected_index = idx
                            select_sub()
                        end
                    else
                        close_sub_menu()
                    end
                else
                    close_sub_menu()
                end
                menu_click_in_progress = true
                return
            elseif audio_menu.active then
                local w = 220
                local item_h = 28
                local total_items = math.max(1, #tracks_osc.audio)
                local h = 30 + item_h * total_items + 10
                local menu_x = osc_param.playresx - w - 15
                local menu_y = osc_param.playresy - h - 55
                if menu_y < 10 then menu_y = 10 end

                if mx >= menu_x and mx <= menu_x + w and my >= menu_y and my <= menu_y + h then
                    if my >= menu_y + 25 then
                        local idx = math.floor((my - (menu_y + 30)) / item_h) + 1
                        if idx >= 1 and idx <= #tracks_osc.audio then
                            audio_menu.selected_index = idx
                            select_audio()
                        end
                    else
                        close_audio_menu()
                    end
                else
                    close_audio_menu()
                end
                menu_click_in_progress = true
                return
            end
        elseif what == 'up' then
            if menu_click_in_progress then
                menu_click_in_progress = false
                state.active_element = nil
                return
            end
        end
    end

    -- If OSC is hidden and we got a left click, toggle play/pause immediately
    if not state.osc_visible and source == 'mbtn_left' then
        if what == 'down' then
            state.active_element = 0
        elseif what == 'up' then
            if state.active_element == 0 then
                mp.command("cycle pause")
            end
            state.active_element = nil
            state.mouse_down_counter = 0
        end
        return
    end

    local action = string.format('%s%s', source,
        what and ('_' .. what) or '')

    if what == 'down' or what == 'press' then
        local hit = false
        for n = 1, #elements do
            if mouse_hit(elements[n]) and
                elements[n].eventresponder and
                (elements[n].eventresponder[source .. '_up'] or
                    elements[n].eventresponder[action]) then
                hit = true
                if what == 'down' then
                    state.active_element = n
                    state.active_event_source = source
                end
                -- fire the down or press event if the element has one
                if element_has_action(elements[n], action) then
                    elements[n].eventresponder[action](elements[n])
                end
            end
        end
        if not hit and source == 'mbtn_left' and what == 'down' then
            state.active_element = 0
        end

    elseif what == 'up' then
        if state.active_element == 0 then
            mp.command("cycle pause")
        elseif elements[state.active_element] then
            local n = state.active_element
            if element_has_action(elements[n], action) and
                mouse_hit(elements[n]) then
                elements[n].eventresponder[action](elements[n])
            end
            --reset active element
            if element_has_action(elements[n], 'reset') then
                elements[n].eventresponder['reset'](elements[n])
            end
        end
        state.active_element = nil
        state.mouse_down_counter = 0

    elseif source == 'mouse_move' then

        state.mouse_in_window = true

        local mouseX, mouseY = get_virt_mouse_pos()
        if (user_opts.minmousemove == 0) or
            (not ((state.last_mouseX == nil) or (state.last_mouseY == nil)) and
                ((math.abs(mouseX - state.last_mouseX) >= user_opts.minmousemove)
                    or (math.abs(mouseY - state.last_mouseY) >= user_opts.minmousemove)
                )
            ) then
            show_osc()
        end
        state.last_mouseX, state.last_mouseY = mouseX, mouseY

        local n = state.active_element
        if element_has_action(elements[n], action) then
            elements[n].eventresponder[action](elements[n])
        end
    end

    -- ensure rendering after any (mouse) event - icons could change etc
    request_tick()
end

local logo_lines = {
    -- White border
    "{\\c&HE5E5E5&\\p6}m 895 10 b 401 10 0 410 0 905 0 1399 401 1800 895 1800 1390 1800 1790 1399 1790 905 1790 410 1390 10 895 10 {\\p0}",
    -- Purple fill
    "{\\c&H682167&\\p6}m 925 42 b 463 42 87 418 87 880 87 1343 463 1718 925 1718 1388 1718 1763 1343 1763 880 1763 418 1388 42 925 42{\\p0}",
    -- Darker fill
    "{\\c&H430142&\\p6}m 1605 828 b 1605 1175 1324 1456 977 1456 631 1456 349 1175 349 828 349 482 631 200 977 200 1324 200 1605 482 1605 828{\\p0}",
    -- White fill
    "{\\c&HDDDBDD&\\p6}m 1296 910 b 1296 1131 1117 1310 897 1310 676 1310 497 1131 497 910 497 689 676 511 897 511 1117 511 1296 689 1296 910{\\p0}",
    -- Triangle
    "{\\c&H691F69&\\p6}m 762 1113 l 762 708 b 881 776 1000 843 1119 911 1000 978 881 1046 762 1113{\\p0}",
}

local santa_hat_lines = {
    -- Pompoms
    "{\\c&HC0C0C0&\\p6}m 500 -323 b 491 -322 481 -318 475 -311 465 -312 456 -319 446 -318 434 -314 427 -304 417 -297 410 -290 404 -282 395 -278 390 -274 387 -267 381 -265 377 -261 379 -254 384 -253 397 -244 409 -232 425 -228 437 -228 446 -218 457 -217 462 -216 466 -213 468 -209 471 -205 477 -203 482 -206 491 -211 499 -217 508 -222 532 -235 556 -249 576 -267 584 -272 584 -284 578 -290 569 -305 550 -312 533 -309 523 -310 515 -316 507 -321 505 -323 503 -323 500 -323{\\p0}",
    "{\\c&HE0E0E0&\\p6}m 315 -260 b 286 -258 259 -240 246 -215 235 -210 222 -215 211 -211 204 -188 177 -176 172 -151 170 -139 163 -128 154 -121 143 -103 141 -81 143 -60 139 -46 125 -34 129 -17 132 -1 134 16 142 30 145 56 161 80 181 96 196 114 210 133 231 144 266 153 303 138 328 115 373 79 401 28 423 -24 446 -73 465 -123 483 -174 487 -199 467 -225 442 -227 421 -232 402 -242 384 -254 364 -259 342 -250 322 -260 320 -260 317 -261 315 -260{\\p0}",
    -- Main cap
    "{\\c&H0000F0&\\p6}m 1151 -523 b 1016 -516 891 -458 769 -406 693 -369 624 -319 561 -262 526 -252 465 -235 479 -187 502 -147 551 -135 588 -111 1115 165 1379 232 1909 761 1926 800 1952 834 1987 858 2020 883 2053 912 2065 952 2088 1000 2146 962 2139 919 2162 836 2156 747 2143 662 2131 615 2116 567 2122 517 2120 410 2090 306 2089 199 2092 147 2071 99 2034 64 1987 5 1928 -41 1869 -86 1777 -157 1712 -256 1629 -337 1578 -389 1521 -436 1461 -476 1407 -509 1343 -507 1284 -515 1240 -519 1195 -521 1151 -523{\\p0}",
    -- Cap shadow
    "{\\c&H0000AA&\\p6}m 1657 248 b 1658 254 1659 261 1660 267 1669 276 1680 284 1689 293 1695 302 1700 311 1707 320 1716 325 1726 330 1735 335 1744 347 1752 360 1761 371 1753 352 1754 331 1753 311 1751 237 1751 163 1751 90 1752 64 1752 37 1767 14 1778 -3 1785 -24 1786 -45 1786 -60 1786 -77 1774 -87 1760 -96 1750 -78 1751 -65 1748 -37 1750 -8 1750 20 1734 78 1715 134 1699 192 1694 211 1689 231 1676 246 1671 251 1661 255 1657 248 m 1909 541 b 1914 542 1922 549 1917 539 1919 520 1921 502 1919 483 1918 458 1917 433 1915 407 1930 373 1942 338 1947 301 1952 270 1954 238 1951 207 1946 214 1947 229 1945 239 1939 278 1936 318 1924 356 1923 362 1913 382 1912 364 1906 301 1904 237 1891 175 1887 150 1892 126 1892 101 1892 68 1893 35 1888 2 1884 -9 1871 -20 1859 -14 1851 -6 1854 9 1854 20 1855 58 1864 95 1873 132 1883 179 1894 225 1899 273 1908 362 1910 451 1909 541{\\p0}",
    -- Brim and tip pompom
    "{\\c&HF8F8F8&\\p6}m 626 -191 b 565 -155 486 -196 428 -151 387 -115 327 -101 304 -47 273 2 267 59 249 113 219 157 217 213 215 265 217 309 260 302 285 283 373 264 465 264 555 257 608 252 655 292 709 287 759 294 816 276 863 298 903 340 972 324 1012 367 1061 394 1125 382 1167 424 1213 462 1268 482 1322 506 1385 546 1427 610 1479 662 1510 690 1534 725 1566 752 1611 796 1664 830 1703 880 1740 918 1747 986 1805 1005 1863 991 1897 932 1916 880 1914 823 1945 777 1961 725 1979 673 1957 622 1938 575 1912 534 1862 515 1836 473 1790 417 1755 351 1697 305 1658 266 1633 216 1593 176 1574 138 1539 116 1497 110 1448 101 1402 77 1371 37 1346 -16 1295 15 1254 6 1211 -27 1170 -62 1121 -86 1072 -104 1027 -128 976 -133 914 -130 851 -137 794 -162 740 -181 679 -168 626 -191 m 2051 917 b 1971 932 1929 1017 1919 1091 1912 1149 1923 1214 1970 1254 2000 1279 2027 1314 2066 1325 2139 1338 2212 1295 2254 1238 2281 1203 2287 1158 2282 1116 2292 1061 2273 1006 2229 970 2206 941 2167 938 2138 918{\\p0}",
}

-- called by mpv on every frame
function tick()
    if (not state.enabled) then return end

    if (state.idle) then
	   
        -- render idle message
        msg.trace('idle message')
        local _, _, display_aspect = mp.get_osd_size()
        local display_h = 360
        local display_w = display_h * display_aspect
        -- logo is rendered at 2^(6-1) = 32 times resolution with size 1800x1800
        local icon_x, icon_y = (display_w - 1800 / 32) / 2, 140
        local line_prefix = ('{\\rDefault\\an7\\1a&H00&\\bord0\\shad0\\pos(%f,%f)}'):format(icon_x, icon_y)

        local ass = assdraw.ass_new()
        -- mpv logo
        if user_opts.idlescreen then
            for i, line in ipairs(logo_lines) do
                ass:new_event()
                ass:append(line_prefix .. line)
            end
        end

        -- Santa hat
        if is_december and user_opts.idlescreen and not user_opts.greenandgrumpy then
            for i, line in ipairs(santa_hat_lines) do
                ass:new_event()
                ass:append(line_prefix .. line)
            end
        end
   
        if user_opts.idlescreen then
            ass:new_event()
            ass:pos(display_w / 2, icon_y + 65)
            ass:an(8)
            ass:append(texts.welcome)
        end
        set_osd(display_w, display_h, ass.text)

        if state.showhide_enabled then
            mp.disable_key_bindings('showhide')
            mp.disable_key_bindings('showhide_wc')
            state.showhide_enabled = false
        end


    elseif (state.fullscreen and user_opts.showfullscreen)
        or (not state.fullscreen and user_opts.showwindowed) then

        -- render the OSC
        render()
    else
        -- Flush OSD
        set_osd(osc_param.playresy, osc_param.playresy, '')
    end

    state.tick_last_time = mp.get_time()

    if state.anitype ~= nil then
        -- state.anistart can be nil - animation should now start, or it can
        -- be a timestamp when it started. state.idle has no animation.
        if not state.idle and
           (not state.anistart or
            mp.get_time() < 1 + state.anistart + user_opts.fadeduration/1000)
        then
            -- animating or starting, or still within 1s past the deadline
            request_tick()
        else
            kill_animation()
        end
    end
end

function do_enable_keybindings()
    if state.enabled then
        if not state.showhide_enabled then
            mp.enable_key_bindings('showhide', 'allow-vo-dragging+allow-hide-cursor')
            mp.enable_key_bindings('showhide_wc', 'allow-vo-dragging+allow-hide-cursor')
        end
        state.showhide_enabled = true
    end
end

function enable_osc(enable)
    state.enabled = enable
    if enable then
        do_enable_keybindings()
    else
        hide_osc() -- acts immediately when state.enabled == false
        if state.showhide_enabled then
            mp.disable_key_bindings('showhide')
            mp.disable_key_bindings('showhide_wc')
        end
        state.showhide_enabled = false
    end
end

-- duration is observed for the sole purpose of updating chapter markers
-- positions. live streams with chapters are very rare, and the update is also
-- expensive (with request_init), so it's only observed when we have chapters
-- and the user didn't disable the livemarkers option (update_duration_watch).
function on_duration() request_init() end

local duration_watched = false
function update_duration_watch()
    local want_watch = user_opts.livemarkers and
                       (mp.get_property_number("chapters", 0) or 0) > 0 and
                       true or false  -- ensure it's a boolean

    if (want_watch ~= duration_watched) then
        if want_watch then
            mp.observe_property("duration", nil, on_duration)
        else
            mp.unobserve_property(on_duration)
        end
        duration_watched = want_watch
    end
end

validate_user_opts()
update_duration_watch()

state.has_next = unquote(mp.get_opt("modernx-has-next"))
if state.has_next == "" then state.has_next = "yes" end
state.has_prev = unquote(mp.get_opt("modernx-has-prev"))
if state.has_prev == "" then state.has_prev = "yes" end

mp.observe_property('user-data/strawverse-has-next', 'string',
    function(name, val)
        if val then
            state.has_next = unquote(val)
            request_init()
        end
    end
)
mp.observe_property('user-data/strawverse-has-prev', 'string',
    function(name, val)
        if val then
            state.has_prev = unquote(val)
            request_init()
        end
    end
)

mp.register_event('shutdown', shutdown)
mp.register_event('start-file', request_init)
mp.register_event('start-file', function()
    audio_auto_applied = false
end)
mp.observe_property('track-list', nil, request_init)
mp.observe_property('playlist', nil, request_init)
mp.observe_property("chapter-list", "native", function(_, list)
    list = list or {}  -- safety, shouldn't return nil
    table.sort(list, function(a, b) return a.time < b.time end)
    state.chapter_list = list
    update_duration_watch()
    request_init()
end)

mp.register_script_message('osc-message', show_message)
mp.register_script_message('osc-chapterlist', function(dur)
    show_message(get_chapterlist(), dur)
end)
mp.register_script_message('osc-playlist', function(dur)
    show_message(get_playlist(), dur)
end)
mp.register_script_message('osc-tracklist', function(dur)
    local msg = {}
    for k,v in pairs(nicetypes) do
        table.insert(msg, get_tracklist(k))
    end
    show_message(table.concat(msg, '\n\n'), dur)
end)

mp.observe_property('fullscreen', 'bool',
    function(name, val)
        state.fullscreen = val
        request_init_resize()
    end
)
mp.observe_property('mute', 'bool',
    function(name, val)
        state.mute = val
    end
)
mp.observe_property('border', 'bool',
    function(name, val)
        state.border = val
        request_init_resize()
    end
)
mp.observe_property('window-maximized', 'bool',
    function(name, val)
        state.maximized = val
        request_init_resize()
    end
)
mp.observe_property('idle-active', 'bool',
    function(name, val)
        state.idle = val
        request_tick()
    end
)
mp.observe_property('pause', 'bool', pause_state)
mp.observe_property('paused-for-cache', 'bool', function(name, val)
    state.paused_for_cache = val or false
    request_tick()
end)
mp.observe_property('seeking', 'bool', function(name, val)
    state.seeking = val or false
    request_tick()
end)
mp.observe_property('demuxer-cache-state', 'native', cache_state)
mp.observe_property('vo-configured', 'bool', function(name, val)
    request_tick()
end)
mp.observe_property('speed', 'number', function(name, val)
    if not val then return end
    if val > 3.0 then
        mp.set_property_number('speed', 3.0)
    elseif val < 0.25 then
        mp.set_property_number('speed', 0.25)
    end
    request_tick()
end)
mp.register_event('file-loaded', function()
    local was_switching = state.switching_episode
    state.loading_active = false
    state.switching_episode = false
    state.loading_message = nil
    state.intro_skipped = false
    state.outro_skipped = false
    mp.set_property("pause", "no")
    if state.resume_pos and state.resume_pos > 0 then
        local pos = state.resume_pos
        state.resume_pos = nil
        mp.commandv("seek", pos, "absolute", "exact")
    end
    request_tick()
end)
mp.observe_property('playback-time', 'number', function(name, val)
    if val then
        if state.loading_active then
            state.loading_active = false
            state.switching_episode = false
            state.loading_message = nil
        end

        local op_start = get_op_start()
        local op_end = get_op_end()
        local ed_start = get_ed_start()

        -- 1. Auto Skip Intro
        if is_autoskip_intro_enabled() and op_start > 0 and op_end > 0 then
            if val >= op_start and val < op_end then
                if not state.intro_skipped then
                    state.intro_skipped = true
                    mp.commandv("seek", op_end, "absolute")
                    return
                end
            else
                state.intro_skipped = false
            end
        end

        -- 2. Auto Play Next (when entering Outro or reaching end of video)
        if is_autoplay_next_enabled() and (state.has_next ~= "no") then
            local dur = mp.get_property_number("duration", 0)
            local is_outro = (ed_start > 0 and dur > 0 and val >= ed_start and val < dur)
            local is_end = (dur > 0 and val >= (dur - 1.5))
            if is_outro or is_end then
                if not state.outro_skipped then
                    state.outro_skipped = true
                    if have_pl and (pl_pos < pl_count) then
                        mp.commandv("playlist-next")
                    else
                        state.loading_active = true
                        state.switching_episode = true
                        state.loading_message = "Loading next episode..."
                        state.loading_start_time = mp.get_time()
                        mp.set_property("pause", "yes")
                        show_osc()
                        request_tick()
                        mp.set_property("user-data/strawverse-action", "next")
                    end
                    return
                end
            else
                state.outro_skipped = false
            end
        end
    end
    request_tick()
end)

mp.observe_property('eof-reached', 'bool', function(name, val)
    if val and is_autoplay_next_enabled() and (state.has_next ~= "no") then
        local dur = mp.get_property_number("duration", 0)
        local pos = mp.get_property_number("time-pos", 0)
        if dur > 10 and pos >= (dur - 5) then
            if not state.outro_skipped then
                state.outro_skipped = true
                if have_pl and (pl_pos < pl_count) then
                    mp.commandv("playlist-next")
                else
                    state.loading_active = true
                    state.switching_episode = true
                    state.loading_message = "Loading next episode..."
                    state.loading_start_time = mp.get_time()
                    mp.set_property("pause", "yes")
                    show_osc()
                    request_tick()
                    mp.set_property("user-data/strawverse-action", "next")
                end
            end
        end
    end
end)
mp.observe_property('osd-dimensions', 'native', function(name, val)
    -- (we could use the value instead of re-querying it all the time, but then
    --  we might have to worry about property update ordering)
    request_init_resize()
end)
mp.observe_property('user-data/strawverse-op-start', 'string', function(name, val)
    request_tick()
end)
mp.observe_property('user-data/strawverse-subtitles', 'string', function(name, val)
    request_tick()
end)
mp.observe_property('user-data/strawverse-sources', 'string', function(name, val)
    request_tick()
end)
mp.observe_property('user-data/strawverse-loading', 'string', function(name, raw_val)
    local val = unquote(raw_val)
    if val and val ~= "" and val ~= "no" and val ~= "false" then
        state.loading_active = true
        state.switching_episode = true
        state.loading_message = (val ~= "yes" and val ~= "true") and val or nil
        state.loading_start_time = mp.get_time()
        mp.set_property("pause", "yes")
        show_osc()
        request_tick()
    elseif val == "" or val == "no" or val == "false" then
        state.loading_active = false
        state.switching_episode = false
        state.loading_message = nil
        mp.set_property("pause", "no")
        request_tick()
    end
end)

-- mouse show/hide bindings
mp.set_key_bindings({
    {'mouse_move',              function(e) process_event('mouse_move', nil) end},
    {'mouse_leave',             mouse_leave},
    {'mbtn_left',               function(e) process_event('mbtn_left', 'up') end,
                                function(e) process_event('mbtn_left', 'down')  end},
}, 'showhide', 'force')
mp.set_key_bindings({
    {'mouse_move',              function(e) process_event('mouse_move', nil) end},
    {'mouse_leave',             mouse_leave},
}, 'showhide_wc', 'force')
do_enable_keybindings()

--mouse input bindings
mp.set_key_bindings({
    {"shift+mbtn_left",     function(e) process_event("shift+mbtn_left", "up") end,
                            function(e) process_event("shift+mbtn_left", "down")  end},
    {"mbtn_right",          function(e) process_event("mbtn_right", "up") end,
                            function(e) process_event("mbtn_right", "down")  end},
    -- alias to shift_mbtn_left for single-handed mouse use
    {"mbtn_mid",            function(e) process_event("shift+mbtn_left", "up") end,
                            function(e) process_event("shift+mbtn_left", "down")  end},
    {"wheel_up",            function(e) process_event("wheel_up", "press") end},
    {"wheel_down",          function(e) process_event("wheel_down", "press") end},
    {"mbtn_left_dbl",       "ignore"},
    {"shift+mbtn_left_dbl", "ignore"},
    {"mbtn_right_dbl",      "ignore"},
}, "input", "force")
mp.enable_key_bindings('input')

mp.set_key_bindings({
    {'mbtn_left',           function(e) process_event('mbtn_left', 'up') end,
                            function(e) process_event('mbtn_left', 'down')  end},
}, 'window-controls', 'force')
mp.enable_key_bindings('window-controls')

mp.set_key_bindings({
    {'mbtn_left',           function(e) process_event('mbtn_left', 'up') end,
                            function(e) process_event('mbtn_left', 'down')  end},
}, 'info_btn', 'force')

mp.set_key_bindings({
    {'mbtn_left',           function(e) process_event('mbtn_left', 'up') end,
                            function(e) process_event('mbtn_left', 'down')  end},
}, 'skip_intro_btn', 'force')

function get_hidetimeout()
    if user_opts.visibility == 'always' then
        return -1 -- disable autohide
    end
    return user_opts.hidetimeout
end

function always_on(val)
    if state.enabled then
        if val then
            show_osc()
        else
            hide_osc()
        end
    end
end

-- mode can be auto/always/never/cycle
-- the modes only affect internal variables and not stored on its own.
function visibility_mode(mode, no_osd)
    if mode == "cycle" then
        if not state.enabled then
            mode = "auto"
        elseif user_opts.visibility ~= "always" then
            mode = "always"
        else
            mode = "never"
        end
    end

    if mode == 'auto' then
        always_on(false)
        enable_osc(true)
    elseif mode == 'always' then
        enable_osc(true)
        always_on(true)
    elseif mode == 'never' then
        enable_osc(false)
    else
        msg.warn('Ignoring unknown visibility mode \"' .. mode .. '\"')
        return
    end

    user_opts.visibility = mode
    mp.set_property_native("user-data/osc/visibility", user_opts.visibility)

    if not no_osd and tonumber(mp.get_property('osd-level')) >= 1 then
        mp.osd_message('OSC visibility: ' .. mode)
    end

    -- Reset the input state on a mode change. The input state will be
    -- recalcuated on the next render cycle, except in 'never' mode where it
    -- will just stay disabled.
    mp.disable_key_bindings('input')
    mp.disable_key_bindings('window-controls')
    state.input_enabled = false
    request_tick()
end


-- KeyboardControl
--

local osc_key_bindings = {}

function osc_kb_control_up()
    visibility_mode('always', true)
    local keyboard_controls = build_keyboard_controls()
    local rows = {}
    local active_row_index = 0
    local active_row_name = nil

    local row_index = -1
    for row_name, row_controls in pairs(keyboard_controls) do
        row_index = row_index + 1
        rows[row_index] = row_name
        for i, control in pairs(row_controls) do
            if control == state.highlight_element then
                active_row_index = row_index
                active_row_name = row_name
            end
        end
    end

    if active_row_index - 1 < 0 then
        return
    end

    local next_row_index = active_row_index - 1

    local new_active_row_name = rows[next_row_index]
    local new_active_row = keyboard_controls[new_active_row_name]

    for i, control in pairs(new_active_row) do
        state.highlight_element = control
        return
    end
end

function osc_kb_control_down()
    visibility_mode('always', true)
    local keyboard_controls = build_keyboard_controls()
    local rows = {}
    local active_row_index = 0
    local active_row_name = nil

    local row_index = -1
    for row_name, row_controls in pairs(keyboard_controls) do
        row_index = row_index + 1
        rows[row_index] = row_name
        for i, control in pairs(row_controls) do
            if control == state.highlight_element then
                active_row_index = row_index
                active_row_name = row_name
            end
        end
    end

    if active_row_index + 1 > #rows then
        return
    end

    local next_row_index = active_row_index + 1

    local new_active_row_name = rows[next_row_index]
    local new_active_row = keyboard_controls[new_active_row_name]

    for i, control in pairs(new_active_row) do
        state.highlight_element = control
        return
    end

end

function osc_kb_control_left()
    visibility_mode('always', true)
    local keyboard_controls = build_keyboard_controls()
    
    local active_control_name = nil
    for row_name, row_controls in pairs(keyboard_controls) do
        local controls = {}
        local controls_index = -1
        for i, control in pairs(row_controls) do
            controls_index = controls_index + 1
            controls[controls_index] = control
            if control == state.highlight_element then
                active_control_index = controls_index
                active_control_name = control
            end
        end

        if active_control_name == 'seekbar' then
            mp.commandv('seek', -5, 'exact', 'keyframes')
            return
        end

        if active_control_name then
            if active_control_index - 1 < 0 then
                return
            end
        
            local next_control_index = active_control_index - 1
            state.highlight_element = controls[next_control_index]
            return
        end
    end

end

function osc_kb_control_right()
    visibility_mode('always', true)
    local keyboard_controls = build_keyboard_controls()
    
    local active_control_name = nil
    for row_name, row_controls in pairs(keyboard_controls) do
        local controls = {}
        local controls_index = -1
        for i, control in pairs(row_controls) do
            controls_index = controls_index + 1
            controls[controls_index] = control
            if control == state.highlight_element then
                active_control_index = controls_index
                active_control_name = control
            end
        end

        if active_control_name == 'seekbar' then
            mp.commandv('seek', 5, 'exact', 'keyframes')
            return
        end

        if active_control_name then
            if active_control_index + 1 > #controls then
                return
            end
        
            local next_control_index = active_control_index + 1
            state.highlight_element = controls[next_control_index]
            return
        end
    end

end

function osc_kb_control_back()
    visibility_mode('auto', true)
end

function osc_kb_control_enter()
    visibility_mode('always', true)
    for n = 1, #elements do
        if elements[n].name == state.highlight_element then
            
            local action = 'enter'
            if element_has_action(elements[n], action) then
                elements[n].eventresponder[action](elements[n])
                return
            end

            local action = 'mbtn_left_up'
            if element_has_action(elements[n], action) then
                elements[n].eventresponder[action](elements[n])
                return
            end
        end
    end

end

function osc_add_key_binding(key, name, fn, flags)
	osc_key_bindings[#osc_key_bindings + 1] = name
	mp.add_forced_key_binding(key, name, fn, flags)
end

-- This is based on code from https://github.com/darsain/uosc
function osc_enable_key_bindings()
	osc_key_bindings = {}
	-- The `mp.set_key_bindings()` method would be easier here, but that
	-- doesn't support 'repeatable' flag, so we are stuck with this monster.
	osc_add_key_binding('up',              'osc-kb-control-prev1',        osc_kb_control_up, 'repeatable')
	osc_add_key_binding('down',            'osc-kb-control-next1',        osc_kb_control_down, 'repeatable')
	osc_add_key_binding('left',            'osc-kb-control-left1',        osc_kb_control_left, 'repeatable')
	osc_add_key_binding('right',           'osc-kb-control-right1',      osc_kb_control_right, 'repeatable')
	osc_add_key_binding('enter',      'osc-kb-control-select-alt3', osc_kb_control_enter, 'repeatable')
	osc_add_key_binding('esc',        'osc-kb-control-close',       osc_kb_control_back, 'repeatable')
end

function osc_disable_key_bindings()
	for _, name in ipairs(osc_key_bindings) do mp.remove_key_binding(name) end
	osc_key_bindings = {}
end



visibility_mode(user_opts.visibility, true)
mp.register_script_message('osc-visibility', visibility_mode)
mp.add_key_binding(nil, 'visibility', function() visibility_mode('cycle') end)

mp.register_script_message("thumbfast-info", function(json)
    local data = utils.parse_json(json)
    if type(data) ~= "table" or not data.width or not data.height then
        msg.error("thumbfast-info: received json didn't produce a table with thumbnail information")
    else
        thumbfast = data
    end
end)

local function trigger_strawverse_episode(direction)
    if direction == "prev" then
        if state.has_prev ~= "yes" then
            mp.osd_message("No previous episode", 1.2)
            return
        end
        state.loading_active = true
        state.switching_episode = true
        state.loading_message = "Loading previous episode..."
        state.loading_start_time = mp.get_time()
        mp.set_property("pause", "yes")
        show_osc()
        request_tick()
        mp.set_property("user-data/strawverse-action", "prev")
    elseif direction == "next" then
        if state.has_next ~= "yes" then
            mp.osd_message("No next episode", 1.2)
            return
        end
        state.loading_active = true
        state.switching_episode = true
        state.loading_message = "Loading next episode..."
        state.loading_start_time = mp.get_time()
        mp.set_property("pause", "yes")
        show_osc()
        request_tick()
        mp.set_property("user-data/strawverse-action", "next")
    end
end

mp.register_script_message("strawverse-prev-ep", function()
    trigger_strawverse_episode("prev")
end)

mp.register_script_message("strawverse-next-ep", function()
    trigger_strawverse_episode("next")
end)

local pip_state = {
    active = false,
    prev_fullscreen = true,
    prev_border = true,
    prev_ontop = false,
}

local function toggle_strawverse_pip()
    if not pip_state.active then
        pip_state.prev_fullscreen = mp.get_property_bool("fullscreen", false)
        pip_state.prev_border = mp.get_property_bool("border", true)
        pip_state.prev_ontop = mp.get_property_bool("ontop", false)
        pip_state.active = true
        mp.set_property_bool("fullscreen", false)
        mp.set_property_bool("border", false)
        mp.set_property_bool("ontop", true)
        mp.set_property("autofit", "480")
        mp.set_property("geometry", "-24-24")
        mp.osd_message("PiP: ON", 1.2)
    else
        pip_state.active = false
        mp.set_property("autofit", "")
        mp.set_property("geometry", "")
        mp.set_property_bool("ontop", pip_state.prev_ontop)
        mp.set_property_bool("border", pip_state.prev_border)
        mp.set_property_bool("fullscreen", pip_state.prev_fullscreen)
        mp.osd_message("PiP: OFF", 1.2)
    end
end

mp.register_script_message("strawverse-toggle-pip", toggle_strawverse_pip)

-- StrawVerse in-player Watch Prompt (MAL / AniList tracker add)
local watch_prompt_overlay = mp.create_osd_overlay("ass-events")
local watch_prompt_text = ""
local watch_prompt_timer = nil
local watch_prompt_boxes = nil

function update_watch_prompt_mouse_area()
    if watch_prompt_text ~= "" and watch_prompt_boxes then
        set_virt_mouse_area(
            watch_prompt_boxes.no_x1,
            watch_prompt_boxes.btn_y1,
            watch_prompt_boxes.yes_x2,
            watch_prompt_boxes.btn_y2,
            "strawverse_watch_prompt"
        )
        mp.enable_key_bindings("strawverse_watch_prompt")
    else
        pcall(mp.disable_key_bindings, "strawverse_watch_prompt")
        pcall(set_virt_mouse_area, 0, 0, 0, 0, "strawverse_watch_prompt")
    end
end

local function hide_watch_prompt()
    watch_prompt_text = ""
    watch_prompt_boxes = nil
    if watch_prompt_timer then
        watch_prompt_timer:kill()
        watch_prompt_timer = nil
    end
    watch_prompt_overlay:remove()
    pcall(mp.remove_key_binding, "strawverse-watch-yes")
    pcall(mp.remove_key_binding, "strawverse-watch-yes-cap")
    pcall(mp.remove_key_binding, "strawverse-watch-no")
    pcall(mp.remove_key_binding, "strawverse-watch-no-cap")
    update_watch_prompt_mouse_area()
end

local function respond_watch_prompt(accepted)
    hide_watch_prompt()
    mp.set_property("user-data/strawverse-action", accepted and "watch-prompt-yes" or "watch-prompt-no")
end

local function esc_ass(s)
    return tostring(s or ""):gsub("\\", "\\\\"):gsub("{", "\\{"):gsub("}", "\\}")
end

local function wrap_prompt_text(str, max_len)
    local words = {}
    for w in tostring(str or ""):gmatch("%S+") do
        table.insert(words, w)
    end
    local lines = {}
    local cur = ""
    for _, w in ipairs(words) do
        if cur == "" then
            cur = w
        elseif #cur + 1 + #w <= max_len then
            cur = cur .. " " .. w
        else
            table.insert(lines, cur)
            cur = w
        end
    end
    if cur ~= "" then table.insert(lines, cur) end
    if #lines > 2 then
        lines = { lines[1], lines[2]:sub(1, max_len - 3) .. "..." }
    end
    return table.concat(lines, "\\N"), math.max(1, #lines)
end

local function render_watch_prompt()
    if watch_prompt_text == "" then
        hide_watch_prompt()
        return
    end
    local w = (osc_param and osc_param.playresx and osc_param.playresx > 0) and osc_param.playresx or 1280
    local h = (osc_param and osc_param.playresy and osc_param.playresy > 0) and osc_param.playresy or 720
    watch_prompt_overlay.res_x = w
    watch_prompt_overlay.res_y = h

    local wrapped_text, line_count = wrap_prompt_text(esc_ass(watch_prompt_text), 46)
    local box_w = math.min(420, w - 40)
    local box_h = line_count > 1 and 112 or 92
    local x2 = w - 24
    local x1 = x2 - box_w
    local y1 = 56
    local y2 = y1 + box_h

    local yes_x2 = x2 - 14
    local yes_x1 = yes_x2 - 86
    local no_x2 = yes_x1 - 10
    local no_x1 = no_x2 - 82
    local btn_y2 = y2 - 12
    local btn_y1 = btn_y2 - 30

    watch_prompt_boxes = {
        no_x1 = no_x1,
        no_x2 = no_x2,
        yes_x1 = yes_x1,
        yes_x2 = yes_x2,
        btn_y1 = btn_y1,
        btn_y2 = btn_y2,
    }

    local ass = {}
    table.insert(ass, string.format(
        "{\\an7\\pos(0,0)\\bord1\\shad0\\1c&H1B1818&\\3c&H3F3F46&\\1a&H18&\\p1}m %d %d l %d %d %d %d %d %d{\\p0}",
        x1, y1, x2, y1, x2, y2, x1, y2
    ))
    table.insert(ass, string.format(
        "{\\an7\\pos(%d,%d)\\fs16\\b1\\bord0\\shad0\\1c&HFFFFFF&}%s",
        x1 + 14, y1 + 12, wrapped_text
    ))
    table.insert(ass, string.format(
        "{\\an7\\pos(0,0)\\bord0\\shad0\\1c&H333030&\\p1}m %d %d l %d %d %d %d %d %d{\\p0}",
        no_x1, btn_y1, no_x2, btn_y1, no_x2, btn_y2, no_x1, btn_y2
    ))
    table.insert(ass, string.format(
        "{\\an5\\pos(%d,%d)\\fs14\\b1\\bord0\\shad0\\1c&HFFFFFF&}No [N]",
        math.floor((no_x1 + no_x2) / 2), math.floor((btn_y1 + btn_y2) / 2)
    ))
    table.insert(ass, string.format(
        "{\\an7\\pos(0,0)\\bord0\\shad0\\1c&HF65C8B&\\p1}m %d %d l %d %d %d %d %d %d{\\p0}",
        yes_x1, btn_y1, yes_x2, btn_y1, yes_x2, btn_y2, yes_x1, btn_y2
    ))
    table.insert(ass, string.format(
        "{\\an5\\pos(%d,%d)\\fs14\\b1\\bord0\\shad0\\1c&HFFFFFF&}Yes [Y]",
        math.floor((yes_x1 + yes_x2) / 2), math.floor((btn_y1 + btn_y2) / 2)
    ))

    watch_prompt_overlay.data = table.concat(ass, "\n")
    watch_prompt_overlay:update()

    mp.add_forced_key_binding("y", "strawverse-watch-yes", function() respond_watch_prompt(true) end)
    mp.add_forced_key_binding("Y", "strawverse-watch-yes-cap", function() respond_watch_prompt(true) end)
    mp.add_forced_key_binding("n", "strawverse-watch-no", function() respond_watch_prompt(false) end)
    mp.add_forced_key_binding("N", "strawverse-watch-no-cap", function() respond_watch_prompt(false) end)
    mp.set_key_bindings({
        {"mbtn_left", function()
            if not watch_prompt_boxes then return end
            local mx, my = get_virt_mouse_pos()
            if not mx or not my then return end
            local b = watch_prompt_boxes
            if my >= b.btn_y1 and my <= b.btn_y2 then
                if mx >= b.yes_x1 and mx <= b.yes_x2 then
                    respond_watch_prompt(true)
                elseif mx >= b.no_x1 and mx <= b.no_x2 then
                    respond_watch_prompt(false)
                end
            end
        end, function() end}
    }, "strawverse_watch_prompt", "force")
    update_watch_prompt_mouse_area()
end

mp.observe_property("user-data/strawverse-watch-prompt", "string", function(_, val)
    local clean = tostring(val or ""):gsub('^"(.*)"$', '%1'):gsub('\\"', '"')
    if clean ~= "" then
        watch_prompt_text = clean
        if watch_prompt_timer then watch_prompt_timer:kill() end
        watch_prompt_timer = mp.add_timeout(25, function()
            respond_watch_prompt(false)
        end)
        render_watch_prompt()
    else
        hide_watch_prompt()
    end
end)

set_virt_mouse_area(0, 0, 0, 0, 'input')
set_virt_mouse_area(0, 0, 0, 0, 'window-controls')
set_virt_mouse_area(0, 0, 0, 0, 'info_btn')
set_virt_mouse_area(0, 0, 0, 0, 'skip_intro_btn')
