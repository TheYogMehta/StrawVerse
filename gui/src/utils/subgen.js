import { useEffect, useState } from "react";

export const SUBGEN_MODELS = [
  { value: "large-v3-turbo", label: "large-v3-turbo (RECOMMENDED)" },
  { value: "large-v3", label: "large-v3" },
  { value: "distil-large-v3", label: "distil-large-v3 (EN only)" },
];

export function ipcErrorMessage(err) {
  return String(err?.message || err).replace(
    /^Error invoking remote method '[^']+': (?:Error: )?/,
    "",
  );
}

export function useSubgenStatus() {
  const [status, setStatus] = useState(null);

  useEffect(() => {
    if (!window.subgenAPI) return;
    let active = true;
    const unsubscribe = window.subgenAPI.onStatus(setStatus);
    window.subgenAPI
      .getStatus()
      .then((initial) => active && setStatus(initial))
      .catch((err) => console.error("SubGenerator status failed:", err));
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  return status;
}

export function useSubgenLogs() {
  const [logs, setLogs] = useState([]);

  useEffect(() => {
    if (!window.subgenAPI) return;
    let active = true;
    const merge = (entries) =>
      setLogs((prev) => {
        const byId = new Map(
          [...prev, ...entries].map((entry) => [entry.id, entry]),
        );
        return [...byId.values()].sort((a, b) => a.id - b.id).slice(-500);
      });
    const unsubscribe = window.subgenAPI.onLog((entry) => merge([entry]));
    window.subgenAPI
      .getLogs()
      .then((entries) => active && merge(entries))
      .catch(() => {});
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  return logs;
}

export function useSubgenItems() {
  const [items, setItems] = useState([]);

  useEffect(() => {
    if (!window.downloadsAPI || !window.subgenAPI) return;
    let active = true;
    const unsubscribe = window.downloadsAPI.onUpdate((item) =>
      setItems((prev) => {
        const index = prev.findIndex(({ epid }) => epid === item.epid);
        if (item.subGen.phase === "idle") {
          return prev.filter(({ epid }) => epid !== item.epid);
        }
        return index === -1 ? [...prev, item] : prev.with(index, item);
      }),
    );
    window.subgenAPI
      .getStatus()
      .then((status) => active && setItems(status.items))
      // Rejects while Developer Mode is off, when there is nothing to show.
      .catch(() => {});
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  return items;
}
