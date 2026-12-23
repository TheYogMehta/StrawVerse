-- Watch Together talk key: StrawVerse gets every press as a client-message over IPC.
-- A tap toggles the mic; with push-to-talk on, it is on while T is held.
mp.add_key_binding("t", "strawverse-talk", function(e)
    if e.event == "down" or e.event == "up" or e.event == "press" then
        mp.commandv("script-message", "strawverse-talk-event", e.event)
    end
end, { complex = true })
