import { resolveLocale } from "@t3tools/client-runtime/locales";

const fallback = "Sealed copy · state unknown";

// The fallback must be available before the app or its locale catalog connects.
const unknownByLocale: Readonly<Record<string, string>> = {
  en: fallback,
  de: "Versiegelte Kopie · Status unbekannt",
  es: "Copia sellada · estado desconocido",
  fr: "Copie scellée · état inconnu",
  ja: "封印済みコピー · 状態不明",
  ko: "봉인된 사본 · 상태를 알 수 없음",
  pl: "Zapieczętowana kopia · stan nieznany",
  "pt-BR": "Cópia selada · estado desconhecido",
  ru: "Запечатанная копия · состояние неизвестно",
  sv: "Förseglad kopia · okänd status",
  zh: "封存副本 · 状态未知",
};
const locales = Object.keys(unknownByLocale);

export const unknownReplayStateCopy = (locale: string | undefined) =>
  unknownByLocale[resolveLocale(locale ?? "en", [], locales, "en")] ?? fallback;
