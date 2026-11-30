import {
  UI_STATE_STORAGE_KEY,
  pickPersistedUIState,
  reconcilePersistedState,
  sanitizePersistedUIState,
} from "./uiStateSchema.js";

const SYNC_DEBOUNCE_MS = 350;

let syncTimer = null;
let pendingPayload = null;
let isApplyingBackendSync = false;
let hydrationPromise = null;
let lifecycleListenersBound = false;

export const localUIStateStorage = {
  getItem: (name) => {
    try {
      if (typeof localStorage === "undefined") return null;
      return localStorage.getItem(name);
    } catch (_) {
      return null;
    }
  },
  setItem: (name, value) => {
    try {
      if (typeof localStorage === "undefined") return;
      localStorage.setItem(name, value);
    } catch (_) {}
  },
  removeItem: (name) => {
    try {
      if (typeof localStorage === "undefined") return;
      localStorage.removeItem(name);
    } catch (_) {}
  },
};

export function isApplyingBackendUIState() {
  return isApplyingBackendSync;
}

async function sendUIStateToBackend(payload, { keepalive = false } = {}) {
  try {
    if (typeof fetch !== "function") return;
    await fetch("/api/state/ui", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ state: payload }),
      keepalive,
    });
  } catch (err) {
    if (!keepalive) {
      console.warn("[UIState] Failed to persist UI state to backend:", err?.message || err);
    }
  }
}

export function flushPendingUIStateSync({ keepalive = false } = {}) {
  if (syncTimer) {
    clearTimeout(syncTimer);
    syncTimer = null;
  }
  if (!pendingPayload) return Promise.resolve();
  const toSend = pendingPayload;
  pendingPayload = null;
  return sendUIStateToBackend(toSend, { keepalive });
}

export function scheduleBackendUIStateSync(state) {
  if (isApplyingBackendSync) return;
  pendingPayload = pickPersistedUIState(state);
  if (syncTimer) clearTimeout(syncTimer);
  syncTimer = setTimeout(() => {
    flushPendingUIStateSync({ keepalive: false });
  }, SYNC_DEBOUNCE_MS);
}

export function bindUIStateLifecycleFlush() {
  if (lifecycleListenersBound || typeof window === "undefined") return;
  lifecycleListenersBound = true;

  const flushNow = () => {
    flushPendingUIStateSync({ keepalive: true });
  };

  window.addEventListener("pagehide", flushNow);
  window.addEventListener("beforeunload", flushNow);
  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") {
        flushNow();
      }
    });
  }
}

export async function hydrateUIStateFromBackend(useStore) {
  if (hydrationPromise) return hydrationPromise;

  hydrationPromise = (async () => {
    try {
      bindUIStateLifecycleFlush();
      if (typeof fetch !== "function") return;
      const res = await fetch("/api/state/ui");
      if (!res.ok) return;
      const body = await res.json().catch(() => null);
      const backendState = body?.state || null;

      const currentState = useStore.getState();
      const decision = reconcilePersistedState(
        pickPersistedUIState(currentState),
        backendState,
        currentState.dirtyBeforeBackendSync,
      );

      if (decision.winner === "backend") {
        isApplyingBackendSync = true;
        try {
          const sanitized = sanitizePersistedUIState(decision.state);
          useStore.setState({
            ...sanitized,
            hasSyncedBackend: true,
            dirtyBeforeBackendSync: false,
          });
          localUIStateStorage.setItem(
            UI_STATE_STORAGE_KEY,
            JSON.stringify({ state: sanitized, version: sanitized.version }),
          );
        } finally {
          isApplyingBackendSync = false;
        }
      } else {
        useStore.setState({ hasSyncedBackend: true });
        if (decision.shouldPushToBackend) {
          await sendUIStateToBackend(decision.state);
        }
      }
    } catch (err) {
      console.warn("[UIState] Failed to hydrate UI state from backend:", err?.message || err);
    } finally {
      useStore.setState({ hasSyncedBackend: true });
    }
  })();

  return hydrationPromise;
}
