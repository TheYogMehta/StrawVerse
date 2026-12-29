// Loaded only when someone opens a room, so the app doesn't carry LiveKit otherwise.
import {
  DisconnectReason,
  ExternalE2EEKeyProvider,
  Room,
  RoomEvent,
} from "livekit-client";
import E2EEWorker from "livekit-client/e2ee-worker?worker";

const audioElements = new Map();

export const lk = {
  Room,
  RoomEvent,
  ExternalE2EEKeyProvider,
  DisconnectReason,
  makeWorker: () => new E2EEWorker(),
  // Others' voices play through hidden audio elements.
  playAudio: (track) => {
    if (audioElements.has(track)) return;
    const el = track.attach();
    el.hidden = true;
    document.body.appendChild(el);
    audioElements.set(track, el);
  },
  // LiveKit may have detached the track already, so remove our own element.
  stopAudio: (track) => {
    track.detach();
    audioElements.get(track)?.remove();
    audioElements.delete(track);
  },
};
