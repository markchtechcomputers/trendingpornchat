import React, { createContext, useContext, useEffect, useState } from "react";

export type Theme = "light" | "dark";
export type BackgroundTheme = "default" | "ocean" | "lavender" | "rose" | "forest" | "sunset" | "midnight";

export const BACKGROUND_THEMES: Array<{ id: BackgroundTheme; name: string; colors: [string, string] }> = [
  { id: "default", name: "Mint", colors: ["#eaf5f0", "#f8fbf9"] },
  { id: "ocean", name: "Ocean", colors: ["#dceef8", "#f4f9fc"] },
  { id: "lavender", name: "Lavender", colors: ["#eee8fb", "#faf7ff"] },
  { id: "rose", name: "Rose", colors: ["#f9e5eb", "#fff8fa"] },
  { id: "forest", name: "Forest", colors: ["#e1eee3", "#f5faf5"] },
  { id: "sunset", name: "Sunset", colors: ["#faeadb", "#fff9f1"] },
  { id: "midnight", name: "Midnight", colors: ["#1b283b", "#111827"] },
];

interface ThemeContextType {
  theme: Theme;
  toggleTheme?: () => void;
  switchable: boolean;
  backgroundTheme: BackgroundTheme;
  setBackgroundTheme: (theme: BackgroundTheme) => void;
}

const ThemeContext = createContext<ThemeContextType | undefined>(undefined);

interface ThemeProviderProps {
  children: React.ReactNode;
  defaultTheme?: Theme;
  switchable?: boolean;
}

export function ThemeProvider({ children, defaultTheme = "light", switchable = false }: ThemeProviderProps) {
  const [theme, setTheme] = useState<Theme>(() => {
    if (switchable) {
      const stored = localStorage.getItem("theme");
      return stored === "dark" || stored === "light" ? stored : defaultTheme;
    }
    return defaultTheme;
  });
  const [backgroundTheme, setBackgroundThemeState] = useState<BackgroundTheme>(() => {
    const stored = localStorage.getItem("background-theme");
    return BACKGROUND_THEMES.some(item => item.id === stored) ? stored as BackgroundTheme : "default";
  });

  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle("dark", theme === "dark");
    if (switchable) localStorage.setItem("theme", theme);
  }, [theme, switchable]);

  useEffect(() => {
    document.documentElement.dataset.backgroundTheme = backgroundTheme;
    localStorage.setItem("background-theme", backgroundTheme);
  }, [backgroundTheme]);

  const toggleTheme = switchable ? () => setTheme(prev => prev === "light" ? "dark" : "light") : undefined;
  const setBackgroundTheme = (next: BackgroundTheme) => setBackgroundThemeState(next);

  return (
    <ThemeContext.Provider value={{ theme, toggleTheme, switchable, backgroundTheme, setBackgroundTheme }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  const context = useContext(ThemeContext);
  if (!context) throw new Error("useTheme must be used within ThemeProvider");
  return context;
}
