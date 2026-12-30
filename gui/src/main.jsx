import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./utils/nativeBridge.js";
import "./styles/design-system.css";
import "./index.css";
import "./mobile.css";
import "./styles/themes.css";
import App from "./App.jsx";
import ErrorBoundary from "./components/ErrorBoundary.jsx";

// iOS only: draw under the status bar and home indicator (index.css pads .app-layout by the
// safe area), and no auto-zoom when a text field under 16px gets focus.
if (window.Capacitor?.getPlatform?.() === "ios") {
  document.documentElement.classList.add("ios");
  document.querySelector('meta[name="viewport"]').content +=
    ", viewport-fit=cover, maximum-scale=1";
}

createRoot(document.getElementById("root")).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);
