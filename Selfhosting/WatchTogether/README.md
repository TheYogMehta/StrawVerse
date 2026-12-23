# Watch Together server (self-hosted)

StrawVerse Watch Together lets friends watch the same episode at the same time, with text and voice chat. This folder is everything needed to run the server for it yourself:

- **LiveKit** ([livekit.io](https://livekit.io), open source) relays voice and messages between the people in a room.
- **room-service/** is a small Node.js service next to it. It creates rooms, limits join attempts, handles kick and end, and passes the host on.

`setup.sh` downloads and configures both.

## Privacy

- **End-to-end encrypted.** The app that creates a room makes the encryption key itself. The key only travels inside the `strawverse://` invite link, never to the server. Chat, voice and even which episode you watch are encrypted, so the server only relays data it can't read.
- **Nothing is stored.** Rooms live in memory only and are deleted about 20 seconds after the last person leaves, or right away when the host ends the room. There is no database, no recording and no chat history.
- **What the server does see:** that a room exists, how many people are in it, when they connect, and how much data goes through. To limit join attempts it counts attempts per IP address in memory for up to an hour (one minute for joins). IP addresses are never written to disk or logs.
- **Kick removes someone for now.** The link stays valid, so a kicked person can rejoin with it. To get rid of someone for good, end the room and start a new one.
- **The invite link is the key.** Anyone who has it can join and read along, so only share it with people you want in the room.

## Requirements

- Linux on x86_64, arm64 or armv7 (a home PC, a Raspberry Pi or a small VPS).
- `curl`, `tar` and `sha256sum` (present on nearly every distribution).
- Node.js 20 or newer. If it's missing or older, `setup.sh` downloads Node.js into this folder (24, or 22 on 32-bit ARM); no root needed.

## Setup

```bash
cd Selfhosting/WatchTogether
./setup.sh
```

It asks for an address. You can also pass it directly:

```bash
# Home PC, friends on your network or through port forwarding
./setup.sh --ip 192.168.1.50

# VPS with a public IP, no domain
./setup.sh --ip 203.0.113.7

# VPS with a domain pointing at it: HTTPS with a free certificate (needs root)
sudo ./setup.sh --domain watch.example.com
```

At the end, `setup.sh` prints the address to paste into the **Server** box of the Watch Together panel in StrawVerse (sidebar, people icon).

- **Run as root:** it installs systemd services that start with the machine. They run as the user who ran `sudo`, or as a new `strawverse` system user when you're logged in as root; nothing runs as root. That user must be able to open this folder, so don't keep it inside `/root` (use `/opt/...` or a home folder).
- **Without root:** it writes `start.sh`, which runs the server until you press Ctrl+C.

## Ports

| Port | What | When |
|---|---|---|
| 7890/tcp | room service | `--ip` |
| 7880/tcp | LiveKit | `--ip` |
| 80/tcp, 443/tcp | HTTPS through Caddy | `--domain` |
| 7881/tcp | voice fallback over TCP | always |
| 50000–60000/udp | voice | always |

Open them in the firewall, and forward them on your router if friends connect from outside your network.

## Updating

```bash
git pull
./setup.sh --yes
```

The keys and address are kept, and binaries are only downloaded again when their version changed. With systemd, the services restart by themselves; otherwise stop `start.sh` and run it again.

## Uninstalling

- **With root:** `sudo systemctl disable --now strawverse-livekit strawverse-watch-together strawverse-caddy`, then delete the three `strawverse-*.service` files from `/etc/systemd/system`.
- **Then:** delete the generated files in this folder: `bin/`, `node/`, `caddy-data/`, `.env`, `livekit.yaml`, `Caddyfile`, `start.sh`.

## Room service API

All JSON over HTTP. The apps use this; it's documented for people who want to check what the server does.

| Request | Body | Answer |
|---|---|---|
| `GET /health` | | `{ ok, service, version }` |
| `POST /rooms` | `{ name? }` | `{ roomId, identity, secret, token, livekitUrl }`; the creator is host |
| `POST /rooms/:id/join` | `{ name? }` | `{ identity, secret, token, livekitUrl }`, 404 unknown room, 409 full |
| `POST /rooms/:id/kick` | `{ secret, identity }` | host only |
| `POST /rooms/:id/end` | `{ secret }` | host only |
| `POST /livekit-webhook` | signed by LiveKit | joins and leaves, host hand-over, cleanup |

Too many attempts get `429` with `Retry-After`: 10 room creations per hour and 10 joins per minute per IP (IPv6 per /64). A join attempt for a room that doesn't exist counts three times. With 500 rooms open the server answers `503`.

The host is marked by the server (participant attribute `host=true`) when they connect, never inside a token. When the host leaves, the person who has been in the room longest becomes host. A kicked person who reconnects with their old pass is removed again; with the invite link they can rejoin as someone new.

Tests: `cd room-service && npm test`. To also run against a real LiveKit server: `LIVEKIT_BIN=/path/to/livekit-server npm test`.
