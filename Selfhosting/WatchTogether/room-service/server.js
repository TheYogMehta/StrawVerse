const http = require("node:http");
const { RoomServiceClient, WebhookReceiver } = require("livekit-server-sdk");
const { createApp } = require("./app");

const env = process.env;
const missing = ["LIVEKIT_API_KEY", "LIVEKIT_API_SECRET", "PUBLIC_LIVEKIT_URL"].filter((k) => !env[k]);
if (missing.length) {
  console.error(`Missing ${missing.join(", ")}. Run ../setup.sh first, or set them in ../.env.`);
  process.exit(1);
}

const port = Number(env.PORT || 7890);
const key = env.LIVEKIT_API_KEY;
const secret = env.LIVEKIT_API_SECRET;

const server = http.createServer(
  createApp({
    livekit: new RoomServiceClient(env.LIVEKIT_HOST || "http://127.0.0.1:7880", key, secret),
    webhookReceiver: new WebhookReceiver(key, secret),
    apiKey: key,
    apiSecret: secret,
    publicLivekitUrl: env.PUBLIC_LIVEKIT_URL,
    trustProxy: env.TRUST_PROXY === "1",
    maxParticipants: Number(env.MAX_PARTICIPANTS || 16),
  }),
);

server.listen(port, env.BIND || "0.0.0.0", () => {
  console.log(`Watch Together room service on :${port}`);
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => server.close(() => process.exit(0)));
}
