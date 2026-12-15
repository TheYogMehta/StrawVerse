import MpvPlayer from "./player/MpvPlayer";

export default function VideoPlayer(props) {
  const isElectron =
    typeof window !== "undefined" &&
    Boolean(window.electron && window.sharedStateAPI?.playInMpv);

  if (!isElectron) {
    return null;
  }

  return <MpvPlayer {...props} />;
}
