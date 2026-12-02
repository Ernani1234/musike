import { create } from "zustand";
import { desktop } from "../lib/desktop";
import { en, type Language, type Messages } from "./en";

export type { Language, Messages };
/** A language's code (see `Language.id`). */
export type Lang = string;

/**
 * Every language file in this folder (en.ts, pt.ts, …), found at build time: adding a language is adding its file.
 * Each exports `language` and its messages as the default export, typed `Messages`.
 */
const files = import.meta.glob<{ language?: Language; default?: Messages }>(["./*.ts", "!./index.ts"], { eager: true });
const loaded = Object.values(files).filter((f): f is { language: Language; default: Messages } => !!f.language && !!f.default);

/** Each language named in itself, as language pickers do: English first, then by name. */
export const LANGUAGES: Language[] = loaded
  .map((f) => f.language)
  .sort((a, b) => (a.id === "en" ? -1 : b.id === "en" ? 1 : a.name.localeCompare(b.name)));

const MESSAGES: Record<Lang, Messages> = Object.fromEntries(loaded.map((f) => [f.language.id, f.default]));
MESSAGES.en ??= en;
const KEY = "musike:lang";

export const isLang = (v: unknown): v is Lang => typeof v === "string" && Object.hasOwn(MESSAGES, v);

/** Musike speaks English until the user picks another language in Settings. */
function readLang(): Lang {
  try {
    const saved = localStorage.getItem(KEY);
    if (isLang(saved)) return saved;
  } catch {
    /* private mode */
  }
  return "en";
}

function apply(lang: Lang) {
  document.documentElement.lang = lang;
  // The desktop shell shows its splash screen before the web app loads: tell it which language to use.
  desktop?.setLanguage?.(lang);
}

interface I18nState {
  lang: Lang;
  t: Messages;
  setLang: (lang: Lang) => void;
}

const initial = readLang();
apply(initial);

export const useI18n = create<I18nState>((set) => ({
  lang: initial,
  t: MESSAGES[initial],
  setLang: (lang) => {
    apply(lang);
    try {
      localStorage.setItem(KEY, lang);
    } catch {
      /* private mode */
    }
    set({ lang, t: MESSAGES[lang] });
  },
}));

/** The current language's messages; re-renders when the language changes. */
export const useT = () => useI18n((s) => s.t);

/** For code outside React components (stores, the player): read at the moment of use. */
export const getT = () => useI18n.getState().t;
export const getLang = () => useI18n.getState().lang;
