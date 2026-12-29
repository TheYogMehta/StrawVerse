import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./utils/nativeBridge.js";
import "./styles/design-system.css";
import "./index.css";
import "./mobile.css";
import "./styles/themes.css";
import App from "./App.jsx";
import ErrorBoundary from "./components/ErrorBoundary.jsx";

createRoot(document.getElementById("root")).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);
