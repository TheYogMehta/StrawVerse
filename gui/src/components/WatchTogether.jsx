import { useEffect, useRef, useState } from "react";
import Swal from "sweetalert2";
import {
  Copy,
  Crown,
  LogOut,
  Mic,
  MicOff,
  MonitorPlay,
  Send,
  Users,
  X,
} from "lucide-react";
import { createSession } from "../utils/watchTogether/session";
import { createRoomServiceClient } from "../utils/watchTogether/api";
import "./css/WatchTogether.css";

const swalTheme = { background: "#18181b", color: "#fff" };
const api = () => window.sharedStateAPI;
const IDLE = { status: "idle", notice: "", messages: [], people: [] };
const PTT_KEY = "watchTogetherPushToTalk";
// The Android player has on-screen chat and mic buttons instead of keys.
const touchPlayer = () => Boolean(window.Capacitor?.Plugins?.CloudflareBypass);

// Any CSS color as #rrggbb ("" if it isn't one), for the player's chat.
function cssHex(value) {
  const probe = document.createElement("span");
  probe.style.color = value.trim();
  if (!probe.style.color) return "";
  document.body.appendChild(probe);
  const rgb = getComputedStyle(probe).color.match(/[\d.]+/g) || [];
  probe.remove();
  if (rgb.length < 3) return "";
  return `#${rgb
    .slice(0, 3)
    .map((n) => Math.round(Number(n)).toString(16).padStart(2, "0"))
    .join("")}`;
}

// The app's current theme, so the chat in the player matches it.
function themeColors() {
  const css = getComputedStyle(document.documentElement);
  const get = (name) => cssHex(css.getPropertyValue(name));
  return {
    accent: get("--accent"),
    text: get("--text-main"),
    muted: get("--text-muted"),
    bg: get("--bg-secondary"),
    live: get("--danger"),
  };
}

// What a playInMpv call opened, in the shape rooms share.
function mediaFromPlayOptions(o) {
  return {
    id: String(o.mediaId ?? ""),
    ep: String(o.episodeId ?? o.episode ?? ""),
    epNum: Number(o.episode) || 1,
    season: o.season ?? null,
    type: o.type === "Movies" ? "Movies" : "Anime",
    provider: o.provider || "",
    subdub: o.subdub === "dub" ? "dub" : "sub",
    title: o.title || "",
    image: o.image || "",
    malid: o.malid ? String(o.malid) : "",
    isSingleMovie: Boolean(o.isSingleMovie),
  };
}

export default function WatchTogether({ open, onClose, onOpen, onLoadMedia }) {
  const sessionRef = useRef(null);
  const lastLoad = useRef(null);
  const lastProgress = useRef(null);
  const fileLoaded = useRef(false);
  const lastSpeed = useRef(null);
  const onLoadRef = useRef(onLoadMedia);
  const onOpenRef = useRef(onOpen);
  const [st, setSt] = useState(IDLE);
  const [name, setName] = useState(
    () => localStorage.getItem("watchTogetherName") || "",
  );
  const [server, setServer] = useState("");
  const [linkInput, setLinkInput] = useState("");
  const [chatInput, setChatInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const chatEnd = useRef(null);
  useEffect(() => {
    onLoadRef.current = onLoadMedia;
    onOpenRef.current = onOpen;
  });

  useEffect(() => {
    // Ask for this one key: without keys it builds the whole settings page's data.
    Promise.resolve(api().getSettings?.(["watchTogetherServer"]))
      .then((r) => setServer(r?.settings?.watchTogetherServer || ""))
      .catch(() => {});
  }, []);

  // Our own player, whether or not we're in a room yet.
  useEffect(() => {
    const onLoad = (e) => {
      lastLoad.current = mediaFromPlayOptions(e.detail || {});
      lastProgress.current = null;
      fileLoaded.current = false;
      sessionRef.current?.localLoad(lastLoad.current);
    };
    window.addEventListener("watch-together-local-load", onLoad);
    const offLoaded = api().on("mpv-file-loaded", () => {
      fileLoaded.current = true;
      sessionRef.current?.localFileLoaded();
    });
    const offProgress = api().on("mpv-progress", (p) => {
      // Until the new file is open, mpv still reports the previous episode.
      if (typeof p?.currentTime !== "number" || !fileLoaded.current) return;
      lastProgress.current = {
        currentTime: p.currentTime,
        paused: Boolean(p.paused),
      };
      sessionRef.current?.localProgress(lastProgress.current);
    });
    const offSetting = api().on("mpv-setting-changed", (s) => {
      if (s?.name !== "speed" || typeof s.value !== "number") return;
      lastSpeed.current = s.value;
      sessionRef.current?.localSpeed(s.value);
    });
    const offClosed = api().on("mpv-closed", (d) => {
      lastLoad.current = null;
      lastProgress.current = null;
      fileLoaded.current = false;
      sessionRef.current?.localPlayerClosed({
        switching: d?.action === "next" || d?.action === "prev",
      });
    });
    return () => {
      window.removeEventListener("watch-together-local-load", onLoad);
      offLoaded();
      offProgress();
      offSetting();
      offClosed();
    };
  }, []);

  // strawverse://watch-together links: fill in the join box, never join on our own.
  useEffect(() => {
    const take = () =>
      api()
        .watchTogether?.takeLink()
        .then((link) => {
          if (!link) return;
          setLinkInput(link);
          onOpenRef.current();
        })
        .catch(() => {});
    take();
    return api().on("watch-together-link", take);
  }, []);

  // The talk key (T) in mpv; the window hidden to the tray turns the mic off;
  // leaving the app window lets go of a held push-to-talk button.
  useEffect(() => {
    const offTalk = api().on("mpv-talk", (state) =>
      sessionRef.current?.talk(state),
    );
    const offChat = api().on("mpv-chat-send", (text) => {
      if (typeof text !== "string") return;
      Promise.resolve(sessionRef.current?.sendChat(text)).catch(() => {});
    });
    const offHidden = api().on("watch-together-hidden", () =>
      sessionRef.current?.micOff(),
    );
    const release = () => sessionRef.current?.talk("up");
    window.addEventListener("blur", release);
    return () => {
      offTalk();
      offChat();
      offHidden();
      window.removeEventListener("blur", release);
    };
  }, []);

  async function getSession() {
    if (sessionRef.current) return sessionRef.current;
    const { lk } = await import("../utils/watchTogether/livekit");
    const session = createSession({
      lk,
      api: createRoomServiceClient,
      mpv: (action) =>
        api()
          .watchTogether.mpv(action)
          .catch(() => {}),
      onLoadMedia: async (media) => {
        const check = api().watchTogether.hasProvider;
        const ok = check
          ? await check(media.type, media.provider).catch(() => true)
          : true;
        if (!ok) {
          Swal.fire({
            ...swalTheme,
            icon: "info",
            title: "Extension needed",
            text: `The host is watching with the "${media.provider}" extension. Install it from Extensions to watch along.`,
          });
          return;
        }
        onLoadRef.current(media);
      },
      onChange: () => setSt(session.state()),
      setInRoom: (inRoom) => api().watchTogether.setInRoom(inRoom),
      pushToTalk: localStorage.getItem(PTT_KEY) === "1",
      theme: themeColors,
    });
    if (lastLoad.current) session.localLoad(lastLoad.current);
    if (fileLoaded.current) session.localFileLoaded();
    if (lastProgress.current) session.localProgress(lastProgress.current);
    if (lastSpeed.current) session.localSpeed(lastSpeed.current);
    sessionRef.current = session;
    return session;
  }

  const inRoom = st.status === "connected";

  useEffect(() => {
    chatEnd.current?.scrollIntoView({ block: "end" });
  }, [st.messages.length, open]);

  async function run(fn) {
    setError("");
    setBusy(true);
    try {
      await fn();
    } catch (err) {
      setError(err?.message || "Something went wrong.");
    } finally {
      setBusy(false);
    }
  }

  const rememberName = () => {
    const clean = name.trim().slice(0, 32);
    localStorage.setItem("watchTogetherName", clean);
    return clean || "Guest";
  };

  const saveServer = async () => {
    const value = server.trim();
    await api().updateSetting?.("watchTogetherServer", value);
    return value;
  };

  const create = () =>
    run(async () => {
      const value = await saveServer();
      await (
        await getSession()
      ).create({ server: value, name: rememberName() });
    });

  const join = () =>
    run(async () => {
      const value = await saveServer();
      await (
        await getSession()
      ).join({ link: linkInput, defaultServer: value, name: rememberName() });
      setLinkInput("");
    });

  const copyLink = () =>
    run(async () => {
      await navigator.clipboard.writeText(st.link);
      Swal.fire({
        ...swalTheme,
        toast: true,
        position: "top-end",
        timer: 1800,
        showConfirmButton: false,
        icon: "success",
        title: "Link copied",
      });
    });

  const kick = async (person) => {
    const ok = await Swal.fire({
      ...swalTheme,
      title: `Remove ${person.name}?`,
      text: "They can come back with the link. To keep someone out, end the room and start a new one.",
      showCancelButton: true,
      confirmButtonText: "Remove",
    });
    if (ok.isConfirmed) run(() => sessionRef.current.kick(person.identity));
  };

  const end = async () => {
    const ok = await Swal.fire({
      ...swalTheme,
      title: "End the room for everyone?",
      showCancelButton: true,
      confirmButtonText: "End room",
    });
    if (ok.isConfirmed) run(() => sessionRef.current.end());
  };

  const sendChat = (e) => {
    e.preventDefault();
    const text = chatInput.trim();
    if (!text) return;
    run(async () => {
      await sessionRef.current.sendChat(text);
      setChatInput("");
    });
  };

  return (
    <aside
      className={`wt-panel ${open ? "open" : ""}`}
      aria-label="Watch Together"
      aria-hidden={!open}
    >
      <header className="wt-header">
        <Users size={18} />
        <h2>Watch Together</h2>
        <button
          className="wt-icon-btn"
          onClick={onClose}
          title="Hide (you stay in the room)"
          aria-label="Hide panel"
        >
          <X size={18} />
        </button>
      </header>

      {!inRoom && (
        <div className="wt-body">
          {st.notice && <p className="wt-notice">{st.notice}</p>}
          <label className="wt-label">
            Your name
            <input
              value={name}
              maxLength={32}
              onChange={(e) => setName(e.target.value)}
              placeholder="Guest"
            />
          </label>
          <label className="wt-label">
            Server
            <input
              value={server}
              onChange={(e) => setServer(e.target.value)}
              placeholder="http://your-server:7890"
            />
          </label>
          <p className="wt-hint">
            The address setup.sh printed. Links with their own server use that
            one.
          </p>
          <button className="wt-btn primary" disabled={busy} onClick={create}>
            Create a room
          </button>
          <div className="wt-or">or join with a link</div>
          <input
            value={linkInput}
            onChange={(e) => setLinkInput(e.target.value)}
            placeholder="strawverse://watch-together/…"
            aria-label="Invite link"
          />
          <button
            className="wt-btn"
            disabled={busy || !linkInput.trim()}
            onClick={join}
          >
            Join
          </button>
          {st.status === "connecting" && <p className="wt-hint">Connecting…</p>}
        </div>
      )}

      {inRoom && (
        <div className="wt-body wt-room">
          <div className="wt-link-row">
            <input
              readOnly
              value={st.link}
              aria-label="Invite link"
              onFocus={(e) => e.target.select()}
            />
            <button
              className="wt-icon-btn"
              onClick={copyLink}
              title="Copy invite link"
              aria-label="Copy invite link"
            >
              <Copy size={16} />
            </button>
          </div>
          <p className="wt-hint">
            Anyone with this link can join and read the chat.{" "}
            {st.isHost
              ? "You control play, pause and the episode."
              : "The host controls play, pause and the episode."}
          </p>

          {(st.playerOpen || st.canOpenEpisode) && (
            <button
              className="wt-btn wt-show-player"
              onClick={() => sessionRef.current.showPlayer()}
            >
              <MonitorPlay size={16} />
              {st.playerOpen ? "Show player" : "Open the episode"}
            </button>
          )}
          <p className="wt-hint">
            {touchPlayer()
              ? "In the player, tap the chat button to chat."
              : "In the player, press Enter to chat."}
          </p>

          <div className="wt-voice">
            <button
              className={`wt-btn${st.micOn ? " on" : ""}`}
              aria-pressed={st.micOn}
              {...(st.pushToTalk
                ? {
                    onPointerDown: (e) =>
                      e.button === 0 && sessionRef.current.talk("down"),
                    onPointerUp: () => sessionRef.current.talk("up"),
                    onPointerLeave: () => sessionRef.current.talk("up"),
                    onPointerCancel: () => sessionRef.current.talk("up"),
                    onBlur: () => sessionRef.current.talk("up"),
                    onKeyDown: (e) =>
                      (e.key === " " || e.key === "Enter") &&
                      !e.repeat &&
                      sessionRef.current.talk("down"),
                    onKeyUp: (e) =>
                      (e.key === " " || e.key === "Enter") &&
                      sessionRef.current.talk("up"),
                  }
                : { onClick: () => sessionRef.current.toggleMic() })}
            >
              {st.micOn ? <Mic size={16} /> : <MicOff size={16} />}
              {st.pushToTalk ? "Hold to talk" : st.micOn ? "Mic on" : "Mic off"}
            </button>
            <label className="wt-check">
              <input
                type="checkbox"
                checked={Boolean(st.pushToTalk)}
                onChange={(e) => {
                  localStorage.setItem(PTT_KEY, e.target.checked ? "1" : "0");
                  sessionRef.current.setPushToTalk(e.target.checked);
                }}
              />
              Push to talk
            </label>
          </div>
          <p className="wt-hint">
            {touchPlayer()
              ? st.pushToTalk
                ? "In the player, hold the mic button to talk."
                : "In the player, tap the mic button to turn your mic on or off."
              : st.pushToTalk
                ? "In the player, hold T to talk."
                : "In the player, press T to turn your mic on or off."}
          </p>

          <ul className="wt-people">
            {st.people.map((p) => (
              <li key={p.identity} className={p.speaking ? "speaking" : ""}>
                {p.micOn ? (
                  <Mic size={14} className="wt-mic" aria-label="Mic on" />
                ) : (
                  <MicOff
                    size={14}
                    className="wt-mic off"
                    aria-label="Mic off"
                  />
                )}
                {p.isHost && (
                  <Crown size={14} className="wt-crown" aria-label="Host" />
                )}
                <span>
                  {p.name}
                  {p.isLocal ? " (you)" : ""}
                </span>
                {!p.isLocal && (
                  <input
                    type="range"
                    className="wt-volume"
                    min="0"
                    max="100"
                    value={Math.round(p.volume * 100)}
                    onChange={(e) =>
                      sessionRef.current.setVolume(
                        p.identity,
                        Number(e.target.value) / 100,
                      )
                    }
                    aria-label={`Volume for ${p.name}`}
                    title="Volume"
                  />
                )}
                {st.isHost && !p.isLocal && (
                  <button className="wt-text-btn" onClick={() => kick(p)}>
                    Remove
                  </button>
                )}
              </li>
            ))}
          </ul>

          <div className="wt-chat" role="log" aria-live="polite">
            {st.messages.map((m) =>
              m.system ? (
                <p key={m.id} className="wt-system">
                  {m.text}
                </p>
              ) : (
                <p key={m.id}>
                  <b>{m.name}</b> {m.text}
                </p>
              ),
            )}
            <div ref={chatEnd} />
          </div>
          <form className="wt-chat-form" onSubmit={sendChat}>
            <input
              value={chatInput}
              maxLength={500}
              onChange={(e) => setChatInput(e.target.value)}
              placeholder="Message"
              aria-label="Chat message"
            />
            <button
              className="wt-icon-btn"
              type="submit"
              disabled={!chatInput.trim()}
              title="Send"
              aria-label="Send"
            >
              <Send size={16} />
            </button>
          </form>

          <div className="wt-actions">
            <button
              className="wt-btn"
              onClick={() => run(() => sessionRef.current.leave())}
            >
              <LogOut size={16} /> Leave
            </button>
            {st.isHost && (
              <button className="wt-btn danger" onClick={end}>
                End room
              </button>
            )}
          </div>
        </div>
      )}

      {error && <p className="wt-error">{error}</p>}
    </aside>
  );
}
