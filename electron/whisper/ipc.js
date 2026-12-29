const { app, ipcMain } = require("electron");
const { WhisperSidecarManager } = require("./manager");

function registerSubGenerator({ settingfetch, settingupdate, logger }) {
  const manager = new WhisperSidecarManager({
    userDataDir: app.getPath("userData"),
    getSettings: settingfetch,
    updateSettings: settingupdate,
    send: (channel, payload) => global.sendToRenderer(channel, payload),
    logger,
  });

  const handle = (channel, action) => {
    ipcMain.handle(channel, async (_event, arg) => {
      if (!(await settingfetch())?.enableSubGenerator) {
        throw new Error("SubGenerator is disabled");
      }
      return await action(arg);
    });
  };
  const withStatus = (action) => async (arg) => {
    await action(arg);
    return manager.getStatus();
  };

  ipcMain.handle("subgen:getStatus", async () => {
    const enabled = Boolean((await settingfetch())?.enableSubGenerator);
    const status = await manager.getStatus();
    return { ...status, enabled };
  });
  ipcMain.handle("subgen:getLogs", () => manager.logs || []);
  handle(
    "subgen:install",
    withStatus((options) =>
      manager.install({ repair: options?.repair === true }),
    ),
  );
  handle(
    "subgen:start",
    withStatus(() => manager.start()),
  );
  handle(
    "subgen:stop",
    withStatus(() => manager.stop()),
  );
  handle(
    "subgen:setConfig",
    withStatus((config) => manager.setConfig(config)),
  );
  handle("subgen:cancelJob", (jobId) => manager.cancelJob(jobId));
  handle(
    "subgen:acknowledgeWarning",
    withStatus(() => manager.acknowledgeWarning()),
  );

  const guard = (promise) =>
    promise.catch((err) =>
      logger.error(`[SubGenerator] Download hook failed: ${err.message}`),
    );
  global.subGen = {
    mediaStarted: (task) => guard(manager.mediaStarted(task)),
    mediaProgress: (epid, pct) => manager.mediaProgress(epid, pct),
    mediaReady: (task, media) => guard(manager.mediaReady(task, media)),
    mediaRemoved: (epid) => manager.mediaRemoved(epid),
  };

  app.on("will-quit", () => manager.dispose());
  return manager;
}

module.exports = { registerSubGenerator };
