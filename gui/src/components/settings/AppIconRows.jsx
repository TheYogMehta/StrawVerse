import { useEffect, useRef, useState } from "react";
import { ImagePlus, RotateCcw } from "lucide-react";
import SettingsRow from "./SettingsRow";
import Dropdown from "../common/Dropdown";
import { Button } from "@/components/ui/button";
import { isMobileApp } from "../../utils/nativeBridge";
import { swalSuccess, swalError } from "../../utils/swal";

const ANDROID_ICONS = [
  { value: "default", label: "StrawVerse (default)" },
  { value: "red", label: "Red" },
  { value: "blue", label: "Blue" },
  { value: "purple", label: "Purple" },
  { value: "green", label: "Green" },
];

// Any image the browser can show, centre-cropped to a 256 px square PNG.
function imageFileToSquarePng(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const side = Math.min(img.naturalWidth, img.naturalHeight);
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 256;
      canvas
        .getContext("2d")
        .drawImage(
          img,
          (img.naturalWidth - side) / 2,
          (img.naturalHeight - side) / 2,
          side,
          side,
          0,
          0,
          256,
          256,
        );
      URL.revokeObjectURL(url);
      resolve(canvas.toDataURL("image/png"));
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Could not read that image."));
    };
    img.src = url;
  });
}

export default function AppIconRows() {
  const fileInput = useRef(null);
  const [customIcon, setCustomIcon] = useState(null);
  const [androidIcon, setAndroidIcon] = useState("default");
  const appIconPlugin = window.Capacitor?.Plugins?.AppIcon;
  const desktopApi = window.sharedStateAPI?.setAppIcon
    ? window.sharedStateAPI
    : null;

  useEffect(() => {
    if (isMobileApp()) {
      appIconPlugin
        ?.getIcon()
        .then((res) => setAndroidIcon(res?.icon || "default"))
        .catch(() => {});
    } else {
      desktopApi
        ?.getAppIcon()
        .then(setCustomIcon)
        .catch(() => {});
    }
  }, []);

  const setDesktopIcon = async (dataUrl) => {
    const res = await desktopApi.setAppIcon(dataUrl);
    if (!res?.ok) throw new Error(res?.error || "Could not change the icon.");
    setCustomIcon(dataUrl);
  };

  const onFile = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const png = await imageFileToSquarePng(file);
      if (isMobileApp()) {
        const res = await appIconPlugin.pinShortcut({
          image: png,
          label: "StrawVerse",
        });
        if (res?.requested) {
          swalSuccess(
            "Shortcut Requested",
            "Confirm it on your home screen to add StrawVerse with your image.",
          );
        }
      } else {
        await setDesktopIcon(png);
        swalSuccess(
          "App Icon Changed",
          "Shortcuts may take a moment to show the new icon.",
        );
      }
    } catch (err) {
      swalError("Could Not Change Icon", err.message);
    }
  };

  const onAndroidIcon = async (value) => {
    try {
      await appIconPlugin.setIcon({ icon: value });
      setAndroidIcon(value);
      swalSuccess(
        "Launcher Icon Changed",
        "Your launcher can take a few seconds to update. If the icon disappears from your home screen, add it again from the app drawer.",
      );
    } catch (err) {
      swalError("Could Not Change Icon", err.message);
    }
  };

  const picker = (
    <input
      ref={fileInput}
      type="file"
      accept="image/*"
      onChange={onFile}
      style={{ display: "none" }}
    />
  );

  if (isMobileApp()) {
    if (!appIconPlugin) return null;
    return (
      <>
        <SettingsRow
          label="Launcher Icon"
          desc="The icon in your app drawer and on your home screen."
        >
          <Dropdown
            value={androidIcon}
            onChange={onAndroidIcon}
            options={ANDROID_ICONS}
            minWidth={200}
          />
        </SettingsRow>
        <SettingsRow
          label="Home Screen Shortcut"
          desc="Android can't use your own image as the app icon, but it can add a home screen shortcut with it."
        >
          {picker}
          <Button
            type="button"
            variant="glass"
            size="sm"
            onClick={() => fileInput.current?.click()}
          >
            <ImagePlus size={14} />
            <span>Choose Image</span>
          </Button>
        </SettingsRow>
      </>
    );
  }

  if (!desktopApi) return null;
  return (
    <SettingsRow
      label="App Icon"
      desc="Your own image for the window, taskbar, tray and shortcuts (Start menu, desktop, Dock, Linux menus)."
    >
      {picker}
      <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
        {customIcon && (
          <img
            src={customIcon}
            alt="Current app icon"
            width={32}
            height={32}
            style={{ borderRadius: "6px" }}
          />
        )}
        <Button
          type="button"
          variant="glass"
          size="sm"
          onClick={() => fileInput.current?.click()}
        >
          <ImagePlus size={14} />
          <span>Choose Image</span>
        </Button>
        {customIcon && (
          <Button
            type="button"
            variant="glass"
            size="sm"
            onClick={() =>
              setDesktopIcon(null).catch((err) =>
                swalError("Could Not Change Icon", err.message),
              )
            }
            title="Use the default icon"
            aria-label="Use the default icon"
          >
            <RotateCcw size={15} />
          </Button>
        )}
      </div>
    </SettingsRow>
  );
}
