import { createContext, useContext } from "react";

export const DesignSystemContext = createContext({
  themeMode: "dark",
  setThemeMode: () => {},
  toggleThemeMode: () => {},
  glassMaterial: "auto",
  setGlassMaterial: () => {},
});

export function useDesignSystem() {
  return useContext(DesignSystemContext);
}
