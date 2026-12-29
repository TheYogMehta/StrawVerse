import { useEffect, useState } from "react";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogActions,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  subscribeConfirmDialog,
  settleConfirmDialog,
} from "./confirmDialogStore";

export function ConfirmDialogHost() {
  const [state, setState] = useState({
    open: false,
    title: "",
    text: "",
    confirmText: "Confirm",
    cancelText: "Cancel",
    variant: "danger",
  });

  useEffect(() => {
    return subscribeConfirmDialog((next) => {
      if (!next.open) {
        setState((prev) => ({ ...prev, open: false }));
      } else {
        setState(next);
      }
    });
  }, []);

  return (
    <AlertDialog
      open={state.open}
      onOpenChange={(open) => {
        if (!open) settleConfirmDialog(false);
      }}
    >
      <AlertDialogContent className="max-w-md">
        <AlertDialogTitle className="m3-title-large">
          {state.title}
        </AlertDialogTitle>
        {state.text ? (
          <AlertDialogDescription className="m3-body-medium">
            {state.text}
          </AlertDialogDescription>
        ) : null}
        <AlertDialogActions>
          {state.cancelText ? (
            <Button
              type="button"
              variant="glass"
              size="sm"
              onClick={() => settleConfirmDialog(false)}
            >
              {state.cancelText}
            </Button>
          ) : null}
          <Button
            type="button"
            variant={state.variant || "danger"}
            size="sm"
            onClick={() => settleConfirmDialog(true)}
          >
            {state.confirmText || "Confirm"}
          </Button>
        </AlertDialogActions>
      </AlertDialogContent>
    </AlertDialog>
  );
}
