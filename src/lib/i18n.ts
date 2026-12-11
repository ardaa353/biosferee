import { useSyncExternalStore } from "react";
import messages from "./messages.en.json";
export type Locale = "tr" | "en";
export function deviceLocale(
  language = typeof navigator === "undefined" ? "tr" : navigator.language,
): Locale {
  return /^tr(?:-|$)/i.test(language) ? "tr" : "en";
}
function initialLocale(): Locale {
  if (typeof document === "undefined") return "tr";
  try {
    const saved =
      localStorage.getItem("biosfere_session") &&
      localStorage.getItem("biosfere_locale_current");
    if (saved === "tr" || saved === "en") return saved;
  } catch {
    /* Device detection also works without browser storage. */
  }
  return deviceLocale();
}
let locale = initialLocale();
const listeners = new Set<() => void>();
export const getLocale = () => locale;
export const localeTag = () => (locale === "tr" ? "tr-TR" : "en-GB");
export function setAccountLanguage(preference: Locale | null) {
  try {
    if (preference) localStorage.setItem("biosfere_locale_current", preference);
    else localStorage.removeItem("biosfere_locale_current");
  } catch {
    /* The account preference remains stored on the server. */
  }
  const next = preference ?? deviceLocale();
  if (locale !== next) {
    locale = next;
    listeners.forEach((listener) => listener());
  }
  if (typeof document !== "undefined") document.documentElement.lang = locale;
}
export function useLocale() {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getLocale,
    () => "tr" as const,
  );
}
const dictionary = messages as Record<string, string>;
const originals = new Map(
  Object.entries(dictionary).map(([tr, en]) => [en, tr]),
);
function messagePattern(message: string) {
  return {
    slots: Array.from(message.matchAll(/\{(\d+)\}/g), (match) =>
      Number(match[1]),
    ),
    pattern: new RegExp(
      "^" +
        message
          .split(/\{\d+\}/)
          .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
          .join("([\\s\\S]*?)") +
        "$",
    ),
  };
}
const templates = Object.entries(dictionary)
  .filter(([key]) => /\{\d+\}/.test(key))
  .map(([tr, en]) => ({
    tr,
    en,
    forward: messagePattern(tr),
    reverse: messagePattern(en),
  }));
export function t(text: string | number, values?: readonly unknown[]): string {
  if (typeof text === "number") return String(text);
  const normalized = text.replace(/\s+/g, " ").trim();
  const original = dictionary[normalized]
    ? normalized
    : (originals.get(normalized) ?? normalized);
  let translated =
    locale === "en" ? (dictionary[original] ?? original) : original;
  if (translated === original && !values) {
    for (const template of templates) {
      const matcher = locale === "en" ? template.forward : template.reverse;
      const match = normalized.match(matcher.pattern);
      if (match) {
        const replacements = new Map(
          matcher.slots.map((slot, index) => [slot, match[index + 1]]),
        );
        translated = (locale === "en" ? template.en : template.tr).replace(
          /\{(\d+)\}/g,
          (_, index) => replacements.get(Number(index)) ?? "",
        );
        break;
      }
    }
  }
  if (values)
    translated = translated.replace(/\{(\d+)\}/g, (_, index) =>
      String(values[Number(index)] ?? ""),
    );
  const leading = /^\s/.test(text) ? " " : "",
    trailing = /\s$/.test(text) ? " " : "";
  return leading + translated + trailing;
}
