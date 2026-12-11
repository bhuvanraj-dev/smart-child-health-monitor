import React, { createContext, useContext, useEffect, useMemo, useState } from "react";
import { useColorScheme } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";

export type ThemePreference = "system" | "light" | "dark";

export interface ThemePalette {
  mode: "light" | "dark";
  background: string;
  surface: string;
  surfaceSubtle: string;
  surfaceTag: string;
  surfaceTagText: string;
  sky: string;
  skyBorder: string;
  mint: string;
  border: string;
  borderSubtle: string;
  primary: string;
  primaryText: string;
  heading: string;
  headingStrong: string;
  text: string;
  muted: string;
  normal: string;
  normalTint: string;
  watch: string;
  watchTint: string;
  fever: string;
  feverTint: string;
  chartGrid: string;
  accent: string;
  shadowColor: string;
}

export const LIGHT_PALETTE: ThemePalette = {
  mode: "light",
  background: "#F6FBFC",
  surface: "#FFFFFF",
  surfaceSubtle: "#F8FCFD",
  surfaceTag: "#E7EEF9",
  surfaceTagText: "#1F3864",
  sky: "#E6F2FB",
  skyBorder: "#CFE3F1",
  mint: "#E3F6F2",
  border: "#D7E9EE",
  borderSubtle: "#E5EAF1",
  primary: "#0E6B7A",
  primaryText: "#FFFFFF",
  heading: "#12394A",
  headingStrong: "#1F3864",
  text: "#1E3A4A",
  muted: "#5B7482",
  normal: "#23794A",
  normalTint: "#E4F5EA",
  watch: "#8A4E00",
  watchTint: "#FFF1D6",
  fever: "#C0392B",
  feverTint: "#FDE7E5",
  chartGrid: "#E3EEF2",
  accent: "#5CC8C1",
  shadowColor: "#12394A",
};

export const DARK_PALETTE: ThemePalette = {
  mode: "dark",
  background: "#0B151D",
  surface: "#13222E",
  surfaceSubtle: "#192C3A",
  surfaceTag: "#1D3549",
  surfaceTagText: "#D7ECFA",
  sky: "#132A3C",
  skyBorder: "#244963",
  mint: "#12313A",
  border: "#223B4D",
  borderSubtle: "#1D3343",
  primary: "#39B4C6",
  primaryText: "#062129",
  heading: "#E8F4F8",
  headingStrong: "#E8F4F8",
  text: "#D8E6EF",
  muted: "#93AEBF",
  normal: "#6CE09C",
  normalTint: "#133824",
  watch: "#FFD166",
  watchTint: "#3B2B0D",
  fever: "#FF8A80",
  feverTint: "#42191A",
  chartGrid: "#1E3545",
  accent: "#5CC8C1",
  shadowColor: "#000000",
};

export function cardShadowStyle(palette: ThemePalette) {
  return {
    shadowColor: palette.shadowColor,
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: palette.mode === "dark" ? 0.35 : 0.08,
    shadowRadius: 14,
    elevation: palette.mode === "dark" ? 4 : 3,
  };
}

const THEME_STORAGE_KEY = "schm_mobile_theme_pref";

interface ThemeContextValue {
  preference: ThemePreference;
  palette: ThemePalette;
  isDark: boolean;
  setPreference: (next: ThemePreference) => Promise<void>;
}

const ThemeContext = createContext<ThemeContextValue>({
  preference: "system",
  palette: LIGHT_PALETTE,
  isDark: false,
  setPreference: async () => {},
});

export function resolvePalette(
  preference: ThemePreference,
  systemScheme: "light" | "dark" | null | undefined
): ThemePalette {
  const effective =
    preference === "system" ? (systemScheme === "dark" ? "dark" : "light") : preference;
  return effective === "dark" ? DARK_PALETTE : LIGHT_PALETTE;
}

export const ThemeProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const systemScheme = useColorScheme();
  const [preference, setPreferenceState] = useState<ThemePreference>("system");

  useEffect(() => {
    let active = true;
    AsyncStorage.getItem(THEME_STORAGE_KEY)
      .then((saved) => {
        if (!active) return;
        if (saved === "light" || saved === "dark" || saved === "system") {
          setPreferenceState(saved);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const setPreference = async (next: ThemePreference) => {
    setPreferenceState(next);
    try {
      await AsyncStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      // Ignore storage write errors.
    }
  };

  const palette = useMemo(
    () => resolvePalette(preference, systemScheme),
    [preference, systemScheme]
  );

  const value = useMemo(
    () => ({
      preference,
      palette,
      isDark: palette.mode === "dark",
      setPreference,
    }),
    [preference, palette]
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
};

export function useTheme(): ThemeContextValue {
  return useContext(ThemeContext);
}
