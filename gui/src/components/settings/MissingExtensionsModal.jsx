import { useState, useEffect } from "react";
import { Download, Loader2, Package, X } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogActions,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { swalSuccess, swalError } from "../../utils/swal";

export default function MissingExtensionsModal({
  extensions = [],
  onClose,
  onUpdated,
}) {
  const [selected, setSelected] = useState(new Set());
  const [busy, setBusy] = useState(false);

  const makeKey = (x) =>
    `${x.media_type || "Anime"}:${(x.repo_owner || "TheYogMehta").toLowerCase()}:${String(x.ext_name || "").toLowerCase()}`;

  const extSignature = extensions.map(makeKey).sort().join("|");

  useEffect(() => {
    setSelected(new Set(extensions.map(makeKey)));
  }, [extSignature]);

  const toggleItem = (item) => {
    const k = makeKey(item);
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(k)) next.delete(k);
      else next.add(k);
      return next;
    });
  };

  const handleInstall = async () => {
    const chosen = extensions.filter((x) => selected.has(makeKey(x)));
    if (chosen.length === 0) return;
    setBusy(true);
    try {
      const res = await fetch("/api/cloud-sync/install-missing", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ extensions: chosen }),
      });
      const data = await res.json();
      if (!res.ok || data.error) {
        throw new Error(data.error || "Failed to install extensions");
      }
      if (data.failed?.length) {
        if (onUpdated) onUpdated(data.remaining || []);
        const firstErr = data.failed[0]?.error
          ? ` (${data.failed[0].ext_name}: ${data.failed[0].error})`
          : "";
        swalError(
          "Partial Install",
          `Installed ${data.installed?.length || 0}, failed ${data.failed.length}.${firstErr}`,
        );
      } else {
        if (onClose) onClose();
        if (onUpdated) onUpdated(data.remaining || []);
        swalSuccess(
          "Installed",
          `Downloaded ${data.installed?.length || 0} extension(s).`,
        );
      }
    } catch (e) {
      swalError("Install Error", e.message);
    } finally {
      setBusy(false);
    }
  };

  const handleDismiss = async () => {
    setBusy(true);
    try {
      await fetch("/api/cloud-sync/dismiss-missing", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      if (onClose) onClose();
      if (onUpdated) onUpdated([]);
    } catch (e) {
      swalError("Dismiss Error", e.message || "Failed to dismiss");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose?.()}>
      <DialogContent className="max-w-lg max-h-[82vh] flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Package size={18} className="text-[var(--md-sys-color-primary)]" />
            <DialogTitle className="m3-title-large">
              Missing Extensions ({extensions.length})
            </DialogTitle>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-full p-1.5 text-[var(--lq-text-dim)] hover:bg-[var(--lq-highlight)] hover:text-[var(--lq-text)]"
            aria-label="Close"
          >
            <X size={18} />
          </button>
        </div>

        <DialogDescription className="m3-body-medium">
          These extensions are installed on your other synced device. Select the
          ones you want to download here:
        </DialogDescription>

        <div className="flex flex-1 flex-col gap-2 overflow-y-auto pr-1">
          {extensions.map((ext) => {
            const k = makeKey(ext);
            const checked = selected.has(k);
            return (
              <label
                key={k}
                className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--lq-tint-deep)] px-3 py-2.5 transition-colors hover:bg-[var(--lq-highlight)]"
              >
                <div className="flex items-center gap-3">
                  <Checkbox
                    checked={checked}
                    disabled={busy}
                    onCheckedChange={() => toggleItem(ext)}
                  />
                  <div>
                    <div className="m3-title-small text-[var(--lq-text)]">
                      {ext.ext_name}
                    </div>
                    <div className="m3-body-small text-[var(--lq-text-dim)]">
                      @{ext.repo_owner}
                    </div>
                  </div>
                </div>
                <span className="m3-label-small rounded-md bg-[var(--md-sys-color-primary-container)] px-2 py-0.5 text-[var(--md-sys-color-on-primary-container)]">
                  {ext.media_type}
                </span>
              </label>
            );
          })}
        </div>

        <DialogActions>
          <Button
            type="button"
            variant="glass"
            disabled={busy}
            onClick={handleDismiss}
          >
            Dismiss
          </Button>
          <Button
            type="button"
            variant="accent"
            disabled={busy || selected.size === 0}
            onClick={handleInstall}
          >
            {busy ? (
              <Loader2 size={16} className="spin" />
            ) : (
              <Download size={16} />
            )}
            <span>
              {busy ? "Downloading..." : `Download (${selected.size})`}
            </span>
          </Button>
        </DialogActions>
      </DialogContent>
    </Dialog>
  );
}
