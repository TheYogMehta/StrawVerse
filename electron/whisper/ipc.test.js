const { describe, it, mock } = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");

describe("subgen:getStatus IPC handler", () => {
  it("awaits manager.getStatus() and merges enabled flag", async () => {
    const handlers = new Map();
    const fakeStatus = {
      state: "stopped",
      installed: false,
      error: null,
      device: "cpu",
      environment: null,
      config: {},
      resources: null,
      activeJobId: null,
      queueDepth: 0,
      warningRequest: null,
      items: [{ epid: "ep-1", downloadState: "completed" }],
    };

    const originalLoad = Module._load;
    Module._load = function (request, parent, isMain) {
      if (request === "electron") {
        return {
          app: {
            getPath: () => "/tmp/strawverse-test",
            on: () => {},
          },
          ipcMain: {
            handle: (channel, fn) => handlers.set(channel, fn),
          },
        };
      }
      if (request === "./manager" && parent?.filename?.endsWith("ipc.js")) {
        return {
          WhisperSidecarManager: class FakeManager {
            constructor() {
              this.logs = [];
            }
            async getStatus() {
              return fakeStatus;
            }
            dispose() {}
          },
        };
      }
      return originalLoad.apply(this, arguments);
    };

    try {
      const ipcPath = require.resolve("./ipc");
      delete require.cache[ipcPath];
      const { registerSubGenerator } = require("./ipc");

      registerSubGenerator({
        settingfetch: async () => ({ enableSubGenerator: true }),
        settingupdate: async () => {},
        logger: { error: mock.fn() },
      });

      const getStatus = handlers.get("subgen:getStatus");
      assert.equal(typeof getStatus, "function");

      const result = await getStatus({});
      assert.equal(result.enabled, true);
      assert.equal(result.state, "stopped");
      assert.deepEqual(result.items, fakeStatus.items);
    } finally {
      Module._load = originalLoad;
    }
  });
});
