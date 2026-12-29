import { useEffect, useMemo, useState } from "react";
import { LiquiThemeProvider } from "@liqui-design/glass";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ConfirmDialogHost } from "@/components/custom/ConfirmDialog";
import { DesignSystemContext } from "./designSystemContext";

export function DesignSystemProvider({
  children,
  initialMode = "dark",
  initialMaterial = "auto",
}) {
  const [themeMode, setThemeMode] = useState(initialMode);
  const [glassMaterial, setGlassMaterial] = useState(initialMaterial);

  useEffect(() => {
    const onSync = (e) => {
      const detail = e?.detail || {};
      if (detail.themeMode === "light" || detail.themeMode === "dark") {
        setThemeMode(detail.themeMode);
      }
      if (
        detail.glassMaterial === "auto" ||
        detail.glassMaterial === "frost" ||
        detail.glassMaterial === "clear"
      ) {
        setGlassMaterial(detail.glassMaterial);
      }
    };
    window.addEventListener("strawverse-theme-sync", onSync);
    return () => window.removeEventListener("strawverse-theme-sync", onSync);
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    if (!root) return;
    if (themeMode === "dark") {
      root.classList.add("dark");
      root.setAttribute("data-theme", "dark");
      root.style.colorScheme = "dark";
    } else {
      root.classList.remove("dark");
      root.setAttribute("data-theme", "light");
      root.style.colorScheme = "light";
    }
  }, [themeMode]);

  const value = useMemo(
    () => ({
      themeMode,
      setThemeMode,
      toggleThemeMode: () =>
        setThemeMode((prev) => (prev === "dark" ? "light" : "dark")),
      glassMaterial,
      setGlassMaterial,
    }),
    [themeMode, glassMaterial],
  );

  return (
    <DesignSystemContext.Provider value={value}>
      <LiquiThemeProvider material={glassMaterial}>
        <TooltipProvider>
          {children}
          <ConfirmDialogHost />
        </TooltipProvider>
      </LiquiThemeProvider>
    </DesignSystemContext.Provider>
  );
}
