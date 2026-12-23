#!/usr/bin/env bash
# Installs and configures a self-hosted StrawVerse Watch Together server:
# a LiveKit server plus the small room service in ./room-service.
# Safe to run again: keys are kept, binaries are only updated when the version changes.
set -euo pipefail

LIVEKIT_VERSION="${LIVEKIT_VERSION:-1.14.1}"
CADDY_VERSION="${CADDY_VERSION:-2.11.9}"
NODE_MAJOR=24 # 22 on armv7: Node 24 has no 32-bit ARM build
SERVICE_PORT=7890

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$DIR"

usage() {
  cat <<'EOF'
Usage: ./setup.sh [--ip ADDRESS | --domain NAME] [--yes]

  --ip ADDRESS    Address the apps use to reach this server: a LAN address
                  (192.168.x.x) for friends on your network, or the public IP.
  --domain NAME   A domain pointing at this server. Sets up HTTPS with Caddy
                  (automatic Let's Encrypt certificate). Needs root.
  --yes           Don't ask questions (uses the previous or detected address).
  --help          Show this help.

Without --ip or --domain, setup.sh asks.
EOF
}

say() { printf '\n==> %s\n' "$*"; }
die() { printf 'Error: %s\n' "$*" >&2; exit 1; }

DOMAIN=""
IP=""
YES=0
while [ $# -gt 0 ]; do
  case "$1" in
    --domain) DOMAIN="${2:-}"; [ -n "$DOMAIN" ] || die "--domain needs a name"; shift 2 ;;
    --ip) IP="${2:-}"; [ -n "$IP" ] || die "--ip needs an address"; shift 2 ;;
    --yes|-y) YES=1; shift ;;
    --help|-h) usage; exit 0 ;;
    *) usage; die "unknown option: $1" ;;
  esac
done
[ -n "$DOMAIN" ] && [ -n "$IP" ] && die "use --ip or --domain, not both"

IS_ROOT=0
[ "$(id -u)" = 0 ] && IS_ROOT=1

for tool in curl tar sha256sum sha512sum; do
  command -v "$tool" >/dev/null || die "$tool is required; install it and run setup.sh again"
done

case "$(uname -m)" in
  x86_64|amd64) LK_ARCH=amd64; NODE_ARCH=x64; CADDY_ARCH=amd64 ;;
  aarch64|arm64) LK_ARCH=arm64; NODE_ARCH=arm64; CADDY_ARCH=arm64 ;;
  armv7l) LK_ARCH=armv7; NODE_ARCH=armv7l; CADDY_ARCH=armv7; NODE_MAJOR=22 ;;
  *) die "unsupported CPU: $(uname -m) (supported: x86_64, aarch64, armv7l)" ;;
esac

# Previous answers, so a re-run without flags keeps the same address.
OLD_KEY=""; OLD_SECRET=""; OLD_DOMAIN=""; OLD_IP=""
if [ -f .env ]; then
  OLD_KEY="$(sed -n 's/^LIVEKIT_API_KEY=//p' .env)"
  OLD_SECRET="$(sed -n 's/^LIVEKIT_API_SECRET=//p' .env)"
  OLD_DOMAIN="$(sed -n 's/^SETUP_DOMAIN=//p' .env)"
  OLD_IP="$(sed -n 's/^SETUP_IP=//p' .env)"
fi

if [ -z "$DOMAIN" ] && [ -z "$IP" ]; then
  DOMAIN="$OLD_DOMAIN"
  IP="$OLD_IP"
fi
if [ -z "$DOMAIN" ] && [ -z "$IP" ]; then
  GUESS="$(hostname -I 2>/dev/null | awk '{print $1}')"
  if [ "$YES" = 1 ]; then
    IP="$GUESS"
    [ -n "$IP" ] || die "could not detect this machine's address; pass --ip"
  else
    read -rp "Domain name for HTTPS (leave empty to use an IP address): " DOMAIN
    if [ -z "$DOMAIN" ]; then
      read -rp "Address the apps should connect to [$GUESS]: " IP
      IP="${IP:-$GUESS}"
      [ -n "$IP" ] || die "no address given"
    fi
  fi
fi
if [ -n "$DOMAIN" ] && [ "$IS_ROOT" != 1 ]; then
  die "--domain needs root (Caddy listens on ports 80 and 443). Run: sudo ./setup.sh --domain $DOMAIN"
fi

download_checked() { # url sums_url filename_in_sums output [hash tool]
  curl -fsSL -o "$4" "$1"
  local want got
  want="$(curl -fsSL "$2" | awk -v f="$3" '$2 == f || $2 == "*"f {print $1}')"
  got="$("${5:-sha256sum}" "$4" | awk '{print $1}')"
  [ -n "$want" ] && [ "$want" = "$got" ] || die "checksum mismatch for $3"
}

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

say "Node.js"
NODE=""
if command -v node >/dev/null && command -v npm >/dev/null && [ "$(node -p 'process.versions.node.split(".")[0]')" -ge 20 ]; then
  NODE="$(command -v node)"
  NPM="$(command -v npm)"
elif [ -x node/bin/node ]; then
  NODE="$DIR/node/bin/node"
  NPM="$DIR/node/bin/npm"
else
  BASE="https://nodejs.org/dist/latest-v${NODE_MAJOR}.x"
  FILE="$(curl -fsSL "$BASE/SHASUMS256.txt" | awk '{print $2}' | grep -E "^node-v[0-9.]+-linux-${NODE_ARCH}\.tar\.xz$" | head -1)"
  [ -n "$FILE" ] || die "no Node.js ${NODE_MAJOR} download for linux-${NODE_ARCH}"
  echo "Downloading $FILE"
  download_checked "$BASE/$FILE" "$BASE/SHASUMS256.txt" "$FILE" "$TMP/$FILE"
  rm -rf node && mkdir node
  tar -xJf "$TMP/$FILE" -C node --strip-components=1
  NODE="$DIR/node/bin/node"
  NPM="$DIR/node/bin/npm"
fi
echo "Using Node.js $("$NODE" -v) at $NODE"

say "LiveKit server $LIVEKIT_VERSION"
mkdir -p bin
if [ -x bin/livekit-server ] && grep -q " $LIVEKIT_VERSION\$" <<<"$(bin/livekit-server --version 2>/dev/null)"; then
  echo "Already installed"
else
  FILE="livekit_${LIVEKIT_VERSION}_linux_${LK_ARCH}.tar.gz"
  BASE="https://github.com/livekit/livekit/releases/download/v${LIVEKIT_VERSION}"
  download_checked "$BASE/$FILE" "$BASE/checksums.txt" "$FILE" "$TMP/$FILE"
  tar -xzf "$TMP/$FILE" -C "$TMP" livekit-server
  mv "$TMP/livekit-server" bin/livekit-server
  chmod +x bin/livekit-server
  echo "Installed $(bin/livekit-server --version)"
fi

if [ -n "$DOMAIN" ]; then
  say "Caddy $CADDY_VERSION (HTTPS)"
  if [ -x bin/caddy ] && grep -q "^v$CADDY_VERSION" <<<"$(bin/caddy version 2>/dev/null)"; then
    echo "Already installed"
  else
    FILE="caddy_${CADDY_VERSION}_linux_${CADDY_ARCH}.tar.gz"
    BASE="https://github.com/caddyserver/caddy/releases/download/v${CADDY_VERSION}"
    # Caddy publishes SHA-512 sums.
    download_checked "$BASE/$FILE" "$BASE/caddy_${CADDY_VERSION}_checksums.txt" "$FILE" "$TMP/$FILE" sha512sum
    tar -xzf "$TMP/$FILE" -C "$TMP" caddy
    mv "$TMP/caddy" bin/caddy
    chmod +x bin/caddy
  fi
fi

say "Configuration"
if [ -n "$OLD_KEY" ] && [ -n "$OLD_SECRET" ]; then
  KEY="$OLD_KEY"; SECRET="$OLD_SECRET"
  echo "Keeping the existing keys"
else
  KEY="SV$("$NODE" -p 'require("crypto").randomBytes(6).toString("hex")')"
  SECRET="$("$NODE" -p 'require("crypto").randomBytes(32).toString("base64url")')"
  echo "Generated new keys"
fi

if [ -n "$DOMAIN" ]; then
  PUBLIC_LIVEKIT_URL="wss://$DOMAIN"
  APP_ADDRESS="https://$DOMAIN"
  BIND=127.0.0.1
  TRUST_PROXY=1
else
  PUBLIC_LIVEKIT_URL="ws://$IP:7880"
  APP_ADDRESS="http://$IP:$SERVICE_PORT"
  BIND=0.0.0.0
  TRUST_PROXY=0
fi

umask 077
cat > .env <<EOF
# Written by setup.sh. Keep this file private: the secret controls the server.
LIVEKIT_API_KEY=$KEY
LIVEKIT_API_SECRET=$SECRET
LIVEKIT_HOST=http://127.0.0.1:7880
PUBLIC_LIVEKIT_URL=$PUBLIC_LIVEKIT_URL
PORT=$SERVICE_PORT
BIND=$BIND
TRUST_PROXY=$TRUST_PROXY
MAX_PARTICIPANTS=16
SETUP_DOMAIN=$DOMAIN
SETUP_IP=$IP
EOF

{
  echo "# Written by setup.sh; re-run setup.sh instead of editing."
  echo "port: 7880"
  echo "rtc:"
  echo "  tcp_port: 7881"
  echo "  port_range_start: 50000"
  echo "  port_range_end: 60000"
  if [ -n "$DOMAIN" ]; then
    echo "  use_external_ip: true"
  else
    echo "  use_external_ip: false"
    echo "  node_ip: $IP"
  fi
  echo "keys:"
  echo "  $KEY: $SECRET"
  echo "webhook:"
  echo "  api_key: $KEY"
  echo "  urls:"
  echo "    - http://127.0.0.1:$SERVICE_PORT/livekit-webhook"
  echo "room:"
  echo "  empty_timeout: 300"
  echo "  departure_timeout: 20"
  echo "logging:"
  echo "  level: warn"
} > livekit.yaml

if [ -n "$DOMAIN" ]; then
  # Caddy's error logs include client IPs and request paths (room IDs, LiveKit
  # tokens) whenever a backend is down; keep them out of the journal.
  cat > Caddyfile <<EOF
{
	log default {
		exclude http.log.error http.handlers.reverse_proxy
	}
}

$DOMAIN {
	@rooms path /rooms /rooms/* /health
	handle @rooms {
		reverse_proxy 127.0.0.1:$SERVICE_PORT
	}
	handle {
		reverse_proxy 127.0.0.1:7880
	}
}
EOF
else
  rm -f Caddyfile
fi
umask 022
echo "Wrote .env and livekit.yaml${DOMAIN:+ and Caddyfile}"

say "Room service packages"
(cd room-service && PATH="$(dirname "$NODE"):$PATH" "$NPM" ci --omit=dev --no-audit --no-fund --silent)

if [ "$IS_ROOT" = 1 ]; then
  say "System services"
  # The services never need root; run them as the sudo user or a system user.
  RUN_AS="${SUDO_USER:-}"
  if [ -z "$RUN_AS" ] || [ "$RUN_AS" = root ]; then
    RUN_AS=strawverse
    id -u "$RUN_AS" >/dev/null 2>&1 || useradd --system --no-create-home --shell /usr/sbin/nologin "$RUN_AS"
  fi
  if ! runuser -u "$RUN_AS" -- test -x "$DIR"; then
    die "user $RUN_AS can't open $DIR (is it inside /root?). Move this folder to e.g. /opt/strawverse-watch-together and run setup.sh again."
  fi
  chown -R "$RUN_AS" "$DIR"
  unit() { # name description exec [extra lines]
    cat > "/etc/systemd/system/$1.service" <<EOF
[Unit]
Description=$2
After=network-online.target
Wants=network-online.target

[Service]
User=$RUN_AS
WorkingDirectory=$DIR
ExecStart=$3
Restart=on-failure
NoNewPrivileges=yes
PrivateTmp=yes
ProtectSystem=full
${4:-}

[Install]
WantedBy=multi-user.target
EOF
  }
  unit strawverse-livekit "StrawVerse Watch Together (LiveKit)" "$DIR/bin/livekit-server --config $DIR/livekit.yaml"
  unit strawverse-watch-together "StrawVerse Watch Together (room service)" "$NODE --env-file=$DIR/.env $DIR/room-service/server.js"
  SERVICES="strawverse-livekit strawverse-watch-together"
  if [ -n "$DOMAIN" ]; then
    unit strawverse-caddy "StrawVerse Watch Together (HTTPS)" "$DIR/bin/caddy run --config $DIR/Caddyfile --adapter caddyfile" \
      "AmbientCapabilities=CAP_NET_BIND_SERVICE
Environment=XDG_DATA_HOME=$DIR/caddy-data XDG_CONFIG_HOME=$DIR/caddy-data"
    SERVICES="$SERVICES strawverse-caddy"
  fi
  systemctl daemon-reload
  # shellcheck disable=SC2086
  systemctl enable --now $SERVICES
  # shellcheck disable=SC2086
  systemctl restart $SERVICES
  echo "Started: $SERVICES"
  START_HINT="Running now, and starts with the machine. Logs: journalctl -u strawverse-watch-together -u strawverse-livekit"
else
  cat > start.sh <<EOF
#!/usr/bin/env bash
# Written by setup.sh: runs the Watch Together server until Ctrl+C.
cd "$DIR"
./bin/livekit-server --config livekit.yaml &
LIVEKIT_PID=\$!
trap 'kill \$LIVEKIT_PID 2>/dev/null' EXIT
"$NODE" --env-file=.env room-service/server.js
EOF
  chmod +x start.sh
  START_HINT="Start it with: $DIR/start.sh (keeps running until Ctrl+C)"
fi

say "Done"
echo "$START_HINT"
echo
echo "Open these ports in your firewall/router so friends can connect:"
if [ -n "$DOMAIN" ]; then
  echo "  80/tcp and 443/tcp   HTTPS (and the certificate check)"
else
  echo "  $SERVICE_PORT/tcp             room service"
  echo "  7880/tcp             LiveKit"
fi
echo "  7881/tcp             voice fallback over TCP"
echo "  50000-60000/udp      voice"
echo
echo "Paste this into the Server box of StrawVerse's Watch Together panel:"
echo "  $APP_ADDRESS"
