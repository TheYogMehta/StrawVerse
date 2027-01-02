import { useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogActions,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { useSubgenStatus } from "../../utils/subgen";

export default function LocalSubWarningModal({ onOpenSubSettings }) {
  const status = useSubgenStatus();
  const [dismissedRequest, setDismissedRequest] = useState(null);
  const request = status?.warningRequest ?? null;
  const open = request !== null && request !== dismissedRequest;

  return (
    <Dialog open={open} onOpenChange={() => {}}>
      <DialogContent className="max-w-md flex flex-col gap-3">
        <DialogTitle className="m3-title-large">
          This can put a lot of stress on your{" "}
          {status?.device && status.device !== "cpu" ? "GPU" : "CPU"}
        </DialogTitle>
        <DialogDescription className="m3-body-medium">
          LocalInference is about to generate subtitles for a finished download.
          It waits until you continue.
        </DialogDescription>
        <DialogActions>
          <Button
            type="button"
            variant="glass"
            onClick={() => {
              setDismissedRequest(request);
              onOpenSubSettings();
            }}
          >
            Take me to SubSettings
          </Button>
          <Button
            type="button"
            variant="accent"
            onClick={() => window.subgenAPI.acknowledgeWarning()}
          >
            Continue
          </Button>
        </DialogActions>
      </DialogContent>
    </Dialog>
  );
}
