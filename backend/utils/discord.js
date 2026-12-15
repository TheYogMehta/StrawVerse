const {
  isAndroid,
  DISCORD_CLIENT_ID,
  GITHUB_REPO,
  DISCORD_IDLE_MESSAGES,
} = require("./constants");

if (!process.versions?.electron || isAndroid) {
  module.exports = {
    StartDiscordRPC: async () => false,
    StopDiscordRPC: async () => false,
    UpdateDiscordRPC: async () => {},
  };
  return;
}

const fs = require("fs");
const os = require("os");
const path = require("path");
const net = require("net");
const RPC = require("discord-rpc");
const { getKeyValue } = require("./db");
const { logger } = require("./AppLogger");

const isDiscordSupported = Boolean(process.versions?.electron && !isAndroid);

let rpcClient = null;
let rpcConnected = false;

async function isDiscordRPCEnabled() {
  if (!isDiscordSupported || !RPC) return false;
  try {
    return (await getKeyValue("Settings", "enableDiscordRPC")) === true;
  } catch (err) {
    logger.error("[DiscordRPC] Error reading enableDiscordRPC: " + err.message);
    return false;
  }
}

async function StartDiscordRPC() {
  if (!isDiscordSupported || !RPC) {
    logger.warn(
      "[DiscordRPC] Discord RPC is not supported in this environment.",
    );
    return false;
  }
  const running = await isDiscordRunning();
  if (!running) {
    logger.warn(
      "[DiscordRPC] Discord desktop app is not running in background.",
    );
    throw new Error("Discord is not open in the background!");
  }

  if (rpcConnected) return true;

  rpcClient = new RPC.Client({ transport: "ipc" });
  RPC.register(DISCORD_CLIENT_ID);

  rpcClient.on("disconnected", () => {
    rpcConnected = false;
    rpcClient = null;
  });
  rpcClient.on("error", (err) => {
    rpcConnected = false;
    logger.warn(`[DiscordRPC] Client error: ${err?.message || err}`);
  });
  if (rpcClient.transport && typeof rpcClient.transport.on === "function") {
    rpcClient.transport.on("error", (err) => {
      rpcConnected = false;
      logger.warn(`[DiscordRPC] Transport error: ${err?.message || err}`);
    });
    rpcClient.transport.on("close", () => {
      rpcConnected = false;
      rpcClient = null;
    });
  }

  return new Promise(async (resolve, reject) => {
    rpcClient.once("ready", () => {
      rpcConnected = true;
      logger.info("[DiscordRPC] Discord Rich Presence connected successfully.");
      UpdateDiscordRPC().catch(() => {});
      resolve(true);
    });

    try {
      await rpcClient.login({ clientId: DISCORD_CLIENT_ID });
    } catch (err) {
      rpcConnected = false;
      rpcClient = null;
      logger.error("[DiscordRPC] Failed to login to Discord: " + err.message);
      reject(
        new Error("Failed to login to Discord Rich Presence: " + err.message),
      );
    }
  });
}

function isDiscordRunning() {
  return new Promise((resolve) => {
    let resolved = false;
    const markFound = (sock) => {
      if (resolved) return;
      resolved = true;
      if (sock) sock.destroy();
      resolve(true);
    };

    if (os.platform() === "win32") {
      let pending = 0;
      for (let i = 0; i < 10; i++) {
        pending++;
        const socketPath = `\\\\?\\pipe\\discord-ipc-${i}`;
        try {
          const socket = net.connect(socketPath, () => markFound(socket));
          socket.setTimeout(600);
          socket.on("timeout", () => {
            socket.destroy();
            pending--;
            if (pending <= 0 && !resolved) resolve(false);
          });
          socket.on("error", () => {
            pending--;
            if (pending <= 0 && !resolved) resolve(false);
          });
        } catch (_) {
          pending--;
        }
      }
      setTimeout(() => {
        if (!resolved) resolve(false);
      }, 700);
      return;
    }

    const baseDirs = [
      process.env.XDG_RUNTIME_DIR,
      process.env.TMPDIR,
      process.env.TMP,
      process.env.TEMP,
      "/tmp",
      process.env.XDG_RUNTIME_DIR
        ? path.join(
            process.env.XDG_RUNTIME_DIR,
            "app",
            "com.discordapp.Discord",
          )
        : null,
      process.env.XDG_RUNTIME_DIR
        ? path.join(process.env.XDG_RUNTIME_DIR, "snap.discord")
        : null,
    ].filter(Boolean);

    let candidates = [];
    for (const dir of baseDirs) {
      for (let i = 0; i < 10; i++) {
        const socketPath = path.join(dir, `discord-ipc-${i}`);
        if (fs.existsSync(socketPath)) {
          candidates.push(socketPath);
        }
      }
    }

    if (candidates.length === 0) {
      return resolve(false);
    }

    let pending = candidates.length;
    for (const socketPath of candidates) {
      try {
        const socket = net.connect(socketPath, () => markFound(socket));
        socket.setTimeout(600);
        socket.on("timeout", () => {
          socket.destroy();
          pending--;
          if (pending <= 0 && !resolved) resolve(false);
        });
        socket.on("error", () => {
          pending--;
          if (pending <= 0 && !resolved) resolve(false);
        });
      } catch (_) {
        pending--;
        if (pending <= 0 && !resolved) resolve(false);
      }
    }

    setTimeout(() => {
      if (!resolved) resolve(false);
    }, 700);
  });
}

async function StopDiscordRPC() {
  if (rpcClient) {
    try {
      await rpcClient.destroy();
    } catch (err) {
    } finally {
      rpcClient = null;
      rpcConnected = false;
      return true;
    }
  }
  return false;
}

async function UpdateDiscordRPC(
  Title = null,
  Number = null,
  Type = null,
  Image = null,
  MediaId = null,
  CurrentTime = null,
  Duration = null,
  Season = null,
) {
  if (!RPC || process.platform === "android") return;
  if (!(await isDiscordRPCEnabled())) {
    if (rpcConnected) {
      await StopDiscordRPC();
    }
    return;
  }

  if (!rpcConnected) {
    const running = await isDiscordRunning();
    if (running) {
      try {
        await StartDiscordRPC();
      } catch (err) {
        return;
      }
    } else {
      return;
    }
  } else {
    const running = await isDiscordRunning();
    if (!running) {
      rpcConnected = false;
      rpcClient = null;
      return;
    }
  }

  if (!rpcConnected || !rpcClient) return;

  let InDownloads = global.getQueueNumber();

  let downloadSuffix =
    InDownloads > 0 ? ` | downloading ${InDownloads} items` : "";

  let resolvedImage = "luffy";
  let imageToResolve = null;

  if (Image && typeof Image === "string" && Image.length > 0) {
    imageToResolve = Image;
  } else if (MediaId) {
    const dbImage = await getMediaImage(MediaId, Type);
    if (dbImage && dbImage.length > 0) {
      imageToResolve = dbImage;
    }
  }

  if (imageToResolve) {
    if (
      imageToResolve.startsWith("http") ||
      imageToResolve.startsWith("data:image/")
    ) {
      const uploadedUrl = await resolveAndUploadToCatbox(
        imageToResolve,
        MediaId,
        Type,
      );
      if (uploadedUrl && uploadedUrl.startsWith("http")) {
        resolvedImage = uploadedUrl;
      } else {
        resolvedImage = imageToResolve;
      }
    }
  }

  if (
    resolvedImage &&
    resolvedImage.startsWith("http") &&
    !resolvedImage.includes("catbox.moe")
  ) {
    resolvedImage = `https://images.weserv.nl/?url=${encodeURIComponent(resolvedImage)}`;
  }

  let Activity = {
    details: `Idle`,
    state: `${
      DISCORD_IDLE_MESSAGES[
        Math.floor(Math.random() * DISCORD_IDLE_MESSAGES.length)
      ]
    }${downloadSuffix}`,
    largeImageKey: "luffy",
    largeImageText: "StrawVerse",
    instance: false,
  };

  const malProfileEnabled =
    (await getKeyValue("Settings", "malDiscordProfile")) === true;
  const malUsername =
    (await getKeyValue("Settings", "malUsername")) ||
    global.malUsername ||
    null;
  const malProfileButton =
    malProfileEnabled && malUsername
      ? {
          label: "My MAL Profile",
          url: `https://myanimelist.net/profile/${encodeURIComponent(malUsername)}`,
        }
      : null;

  if (Title) {
    if (Type === "Anime") {
      Activity.details = "Watching Anime";
      const stateStr = `${Title} - Ep ${Number}${downloadSuffix}`;
      Activity.state =
        stateStr.length > 125
          ? `${stateStr.slice(0, 125 - downloadSuffix.length - 3)}...${downloadSuffix}`
          : stateStr;

      const curTime = parseFloat(CurrentTime || 0);
      const dur = parseFloat(Duration || 0);
      if (dur > 0) {
        Activity.startTimestamp = Math.round(Date.now() - curTime * 1000);
        Activity.endTimestamp = Math.round(Date.now() + (dur - curTime) * 1000);
      }

      Activity.largeImageKey =
        resolvedImage !== "luffy" ? resolvedImage : "luffy";
      Activity.largeImageText = Title;
      if (resolvedImage !== "luffy") {
        Activity.smallImageKey = "luffy";
        Activity.smallImageText = "StrawVerse";
      }
    } else if (Type === "Movies") {
      Activity.details = "Watching Movies & Series";
      const seasonPrefix =
        Season && parseInt(Season, 10) > 1 ? `S${Season} ` : "";
      const epPrefix =
        Number !== null &&
        Number !== undefined &&
        String(Number) !== "0" &&
        String(Number) !== ""
          ? `${seasonPrefix}Ep ${Number}`
          : "";
      const stateStr = epPrefix
        ? `${Title} - ${epPrefix}${downloadSuffix}`
        : `${Title}${downloadSuffix}`;
      Activity.state =
        stateStr.length > 125
          ? `${stateStr.slice(0, 125 - downloadSuffix.length - 3)}...${downloadSuffix}`
          : stateStr;

      const curTime = parseFloat(CurrentTime || 0);
      const dur = parseFloat(Duration || 0);
      if (dur > 0) {
        Activity.startTimestamp = Math.round(Date.now() - curTime * 1000);
        Activity.endTimestamp = Math.round(Date.now() + (dur - curTime) * 1000);
      }

      Activity.largeImageKey =
        resolvedImage !== "luffy" ? resolvedImage : "luffy";
      Activity.largeImageText = Title;
      if (resolvedImage !== "luffy") {
        Activity.smallImageKey = "luffy";
        Activity.smallImageText = "StrawVerse";
      }
    } else if (Type === "Manga") {
      Activity.details = "Reading Manga";
      const curPage = parseInt(CurrentTime || 1);
      const totPages = parseInt(Duration || 1);
      const pageInfo = totPages > 0 ? ` (Page ${curPage}/${totPages})` : "";
      const stateStr = `${Title} - Ch ${Number}${pageInfo}${downloadSuffix}`;
      Activity.state =
        stateStr.length > 125
          ? `${stateStr.slice(0, 125 - downloadSuffix.length - 3)}...${downloadSuffix}`
          : stateStr;

      Activity.largeImageKey =
        resolvedImage !== "luffy" ? resolvedImage : "luffy";
      Activity.largeImageText = Title;
      if (resolvedImage !== "luffy") {
        Activity.smallImageKey = "luffy";
        Activity.smallImageText = "StrawVerse";
      }
    } else {
      Activity.details =
        Title.length > 125 ? `${Title.slice(0, 125)}...` : Title;
      if (Number) {
        const stateStr = `${Number}${downloadSuffix}`;
        Activity.state =
          stateStr.length > 125
            ? `${stateStr.slice(0, 125 - downloadSuffix.length - 3)}...${downloadSuffix}`
            : stateStr;
      }
    }
  }

  Activity.buttons = [
    {
      label: "Download StrawVerse App",
      url: `https://github.com/${GITHUB_REPO}/releases/latest`,
    },
    ...(malProfileButton ? [malProfileButton] : []),
  ];

  try {
    rpcClient.setActivity(Activity);
  } catch (err) {
    rpcConnected = false;
    rpcClient = null;
  }
}

async function getMediaImage(mediaId, type) {
  try {
    let localRec = null;
    if (type === "Anime") {
      // 1. Try finding malid from local Anime database record or mapping.db provider mapping
      let malid = null;
      localRec = db
        .prepare(
          `
        SELECT MalID, image_url FROM Anime 
        WHERE id = ? OR folder_name = ?
      `,
        )
        .get(mediaId, mediaId);
      if (localRec && localRec.MalID) {
        malid = Number(localRec.MalID);
      }

      if (!malid && global.mappingDb) {
        try {
          const row = global.mappingDb
            .prepare(
              `
              SELECT malid FROM pahe WHERE uuid = ? OR id = ?
              UNION
              SELECT malid FROM anikoto WHERE id = ?
              UNION
              SELECT malid FROM anineko WHERE id = ?
              LIMIT 1
            `,
            )
            .get(mediaId, mediaId, mediaId, mediaId);
          if (row && row.malid) {
            malid = Number(row.malid);
          }
        } catch (e) {}
      }

      // 2. Check mapping.db anime table for image_url if malid exists
      if (malid && global.mappingDb) {
        try {
          const mapRow = global.mappingDb
            .prepare("SELECT image_url FROM anime WHERE malid = ?")
            .get(malid);
          if (
            mapRow &&
            mapRow.image_url &&
            mapRow.image_url.startsWith("http")
          ) {
            return mapRow.image_url;
          }
        } catch (e) {}
      }

      if (localRec) {
        if (localRec.image_url && localRec.image_url.startsWith("http")) {
          return localRec.image_url;
        }
        if (localRec.MalID) {
          const malInfo = db
            .prepare(`SELECT image FROM MyAnimeList WHERE id = ?`)
            .get(String(localRec.MalID));
          return malInfo?.image || null;
        }
      }
    } else if (type === "Manga") {
      localRec = db
        .prepare(
          `SELECT MalID, image_url FROM Manga WHERE id = ? OR folder_name = ?`,
        )
        .get(mediaId, mediaId);
      if (localRec) {
        if (localRec.image_url && localRec.image_url.startsWith("http")) {
          return localRec.image_url;
        }
        if (localRec.MalID) {
          const malInfo = db
            .prepare(`SELECT image FROM MyMangaList WHERE id = ?`)
            .get(String(localRec.MalID));
          return malInfo?.image || null;
        }
      }
    } else if (type === "Movies") {
      localRec = db
        .prepare(`SELECT image_url FROM Movies WHERE id = ?`)
        .get(mediaId);
      if (
        localRec &&
        localRec.image_url &&
        localRec.image_url.startsWith("http")
      ) {
        return localRec.image_url;
      }
    }
  } catch (err) {}
  return null;
}

async function resolveAndUploadToCatbox(imageUrl, mediaId, type) {
  if (!imageUrl || typeof imageUrl !== "string") return null;

  // Check if mapping.db has image_url for this MAL ID before uploading to Catbox
  if ((type === "Anime" || !type) && global.mappingDb) {
    let malid = null;
    if (mediaId) {
      try {
        const localRec = db
          .prepare("SELECT MalID FROM Anime WHERE id = ? OR folder_name = ?")
          .get(mediaId, mediaId);
        if (localRec && localRec.MalID) {
          malid = Number(localRec.MalID);
        }
      } catch (e) {}

      if (!malid) {
        try {
          const row = global.mappingDb
            .prepare(
              `
              SELECT malid FROM pahe WHERE uuid = ? OR id = ?
              UNION
              SELECT malid FROM anikoto WHERE id = ?
              UNION
              SELECT malid FROM anineko WHERE id = ?
              LIMIT 1
            `,
            )
            .get(mediaId, mediaId, mediaId, mediaId);
          if (row && row.malid) {
            malid = Number(row.malid);
          }
        } catch (e) {}
      }
    }

    if (malid) {
      try {
        const mapRow = global.mappingDb
          .prepare("SELECT image_url FROM anime WHERE malid = ?")
          .get(malid);
        if (mapRow && mapRow.image_url && mapRow.image_url.startsWith("http")) {
          return mapRow.image_url;
        }
      } catch (e) {}
    }
  }

  const cachedUrl = getCachedCatboxUrl(imageUrl);
  if (cachedUrl) {
    return cachedUrl;
  }

  if (imageUrl.includes("catbox.moe")) {
    setCachedCatboxUrl(imageUrl, imageUrl);
    return imageUrl;
  }

  if (imageUrl.startsWith("data:image/")) {
    try {
      const base64Data = imageUrl.split(";base64,").pop();
      const buffer = Buffer.from(base64Data, "base64");
      const catboxUrl = await uploadToCatbox(buffer);
      if (catboxUrl) {
        setCachedCatboxUrl(imageUrl, catboxUrl);
        return catboxUrl;
      }
    } catch (e) {
      // ignore
    }
    return imageUrl;
  }

  if (mediaId && type) {
    const dbImage = await getMediaImage(mediaId, type);
    if (dbImage && dbImage.includes("catbox.moe")) {
      setCachedCatboxUrl(imageUrl, dbImage);
      return dbImage;
    }
  }

  try {
    let fetchUrl = imageUrl.trim();
    if (fetchUrl.includes("/api/image?url=")) {
      fetchUrl = fetchUrl.split("/api/image?url=")[1];
    }

    const response = await global.axios.get(fetchUrl, {
      responseType: "arraybuffer",
    });

    const buffer = Buffer.from(response.data);
    const catboxUrl = await uploadToCatbox(buffer);
    if (catboxUrl) {
      setCachedCatboxUrl(imageUrl, catboxUrl);

      if (mediaId && type) {
        try {
          const table = type === "Anime" ? "Anime" : "Manga";
          let localRec = null;
          if (type === "Anime") {
            localRec = db
              .prepare(`SELECT id, image, image_url FROM Anime WHERE id = ?`)
              .get(mediaId);
          } else {
            localRec = db
              .prepare(`SELECT id, image, image_url FROM Manga WHERE id = ?`)
              .get(mediaId);
          }

          if (localRec) {
            const updates = [
              "image_url = ?",
              "last_updated = CURRENT_TIMESTAMP",
            ];
            const params = [catboxUrl];
            if (!localRec.image || localRec.image === "") {
              const base64Image = `data:image/png;base64,${buffer.toString("base64")}`;
              updates.push("image = ?");
              params.push(base64Image);
            }
            params.push(localRec.id);
            global.db
              .prepare(`UPDATE ${table} SET ${updates.join(", ")} WHERE id = ?`)
              .run(...params);
          }
        } catch (dbErr) {
          // ignore
        }
      }

      return catboxUrl;
    }
  } catch (err) {
    // ignore
  }

  return imageUrl;
}

async function uploadToCatbox(imageBuffer) {
  try {
    const boundary =
      "----WebKitFormBoundary" + Math.random().toString(36).substring(2);

    const response = await global.axios.post(
      "https://litterbox.catbox.moe/resources/internals/api.php",
      Buffer.concat([
        Buffer.from(
          `--${boundary}\r\nContent-Disposition: form-data; name="reqtype"\r\n\r\nfileupload\r\n`,
          "utf-8",
        ),
        Buffer.from(
          `--${boundary}\r\nContent-Disposition: form-data; name="time"\r\n\r\n1h\r\n`,
          "utf-8",
        ),
        Buffer.from(
          `--${boundary}\r\nContent-Disposition: form-data; name="fileToUpload"; filename="image.png"\r\nContent-Type: image/png\r\n\r\n`,
          "utf-8",
        ),
        imageBuffer,
        Buffer.from(`\r\n--${boundary}--\r\n`, "utf-8"),
      ]),
      {
        headers: {
          "Content-Type": `multipart/form-data; boundary=${boundary}`,
        },
      },
    );

    if (
      response.data &&
      typeof response.data === "string" &&
      response.data.startsWith("http")
    ) {
      return response.data.trim();
    }
  } catch (err) {
    logger.error("Failed to upload image to Catbox: " + (err.message || err));
  }
  return null;
}

function getCachedCatboxUrl(originalUrl) {
  if (!originalUrl || typeof originalUrl !== "string") return null;
  try {
    const row = global.db
      .prepare(
        "SELECT catbox_url, created_at FROM CatboxCache WHERE original_url = ?",
      )
      .get(originalUrl);
    if (!row) return null;

    const oneHourMs = 3600000;
    if (!row.created_at || Date.now() - row.created_at > oneHourMs) {
      try {
        global.db
          .prepare("DELETE FROM CatboxCache WHERE original_url = ?")
          .run(originalUrl);
      } catch (err) {
        // ignore
      }
      return null;
    }
    return row.catbox_url;
  } catch (err) {
    return null;
  }
}

function setCachedCatboxUrl(originalUrl, catboxUrl) {
  if (!originalUrl || !catboxUrl) return;
  try {
    global.db
      .prepare(
        "INSERT INTO CatboxCache (original_url, catbox_url, created_at) VALUES (?, ?, ?) ON CONFLICT(original_url) DO UPDATE SET catbox_url = excluded.catbox_url, created_at = excluded.created_at",
      )
      .run(originalUrl, catboxUrl, Date.now());
  } catch (err) {
    // ignore
  }
}

module.exports = {
  StartDiscordRPC,
  StopDiscordRPC,
  UpdateDiscordRPC,
};
