// Loaded only when someone opens a room, so the app doesn't carry LiveKit otherwise.
import {
  DisconnectReason,
  ExternalE2EEKeyProvider,
  Room,
  RoomEvent,
} from "livekit-client";
import E2EEWorker from "livekit-client/e2ee-worker?worker";

export const lk = {
  Room,
  RoomEvent,
  ExternalE2EEKeyProvider,
  DisconnectReason,
  makeWorker: () => new E2EEWorker(),
};
