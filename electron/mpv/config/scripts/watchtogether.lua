-- Watch Together talk key: StrawVerse reads user-data/strawverse-talk over IPC.
-- A tap toggles the mic; with push-to-talk on, it is on while T is held.
local n = 0
mp.add_key_binding("t", "strawverse-talk", function(e)
    if e.event ~= "down" and e.event ~= "up" and e.event ~= "press" then return end
    n = n + 1 -- makes every event a property change, even the same one twice
    mp.set_property("user-data/strawverse-talk", e.event .. ":" .. n)
end, { complex = true })
