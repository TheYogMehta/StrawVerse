let activeResolver = null;
const listeners = new Set();

export function subscribeConfirmDialog(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function notify(payload) {
  listeners.forEach((fn) => fn(payload));
}

/**
 * Shared imperative confirm/delete dialog controller.
 * Returns a Promise resolving to `{ isConfirmed: boolean }` for drop-in compatibility.
 */
export function openConfirmDialog({
  title = "Are you sure?",
  text = "",
  confirmText = "Confirm",
  cancelText = "Cancel",
  variant = "danger",
} = {}) {
  return new Promise((resolve) => {
    if (activeResolver) {
      activeResolver({ isConfirmed: false });
    }
    activeResolver = resolve;
    notify({
      open: true,
      title,
      text,
      confirmText,
      cancelText,
      variant,
    });
  });
}

export function settleConfirmDialog(isConfirmed) {
  const resolver = activeResolver;
  activeResolver = null;
  notify({ open: false });
  if (resolver) resolver({ isConfirmed });
}
