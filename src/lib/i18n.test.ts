import { afterEach, describe, expect, it, vi } from "vitest";
import { deviceLocale, getLocale, setAccountLanguage, t } from "./i18n";
afterEach(() => {
  vi.unstubAllGlobals();
  setAccountLanguage(null);
});
describe("Dil seçimi", () => {
  it("Türkçe bölgesel cihazları Türkçe, diğer cihazları İngilizce açar", () => {
    for (const language of ["tr", "tr-TR", "TR-cy"])
      expect(deviceLocale(language)).toBe("tr");
    for (const language of ["en-US", "de-DE", "ar", "fr", "ru", "zh-CN"])
      expect(deviceLocale(language)).toBe("en");
  });
  it("hesap tercihi cihaz dilini geçersiz kılar, çıkışta cihaz diline döner", () => {
    vi.stubGlobal("navigator", { language: "de-DE" });
    setAccountLanguage("tr");
    expect(getLocale()).toBe("tr");
    setAccountLanguage("en");
    expect(t("Yeni gözlem")).toBe("New observation");
    expect(t("Bilinmeyen")).toBe("Unknown");
    setAccountLanguage(null);
    expect(getLocale()).toBe("en");
    vi.stubGlobal("navigator", { language: "tr-TR" });
    setAccountLanguage(null);
    expect(getLocale()).toBe("tr");
  });
  it("dil değişiminde saklanan durum mesajlarını ve sayıları çevirir, bilimsel adları korur", () => {
    setAccountLanguage("en");
    expect(t("Gönderi {0} / {1} · {2}", [2, 10, "Amanita muscaria"])).toBe(
      "Post 2 / 10 · Amanita muscaria",
    );
    expect(t("Gönderi 2 / 10 · Amanita muscaria")).toBe(
      "Post 2 / 10 · Amanita muscaria",
    );
    expect(t("Amanita muscaria")).toBe("Amanita muscaria");
    setAccountLanguage("tr");
    expect(t("Save changes")).toBe("Değişiklikleri Kaydet");
  });
  it("translates species forms, chart labels and saved status messages in both directions", () => {
    setAccountLanguage("en");
    expect(t("Tür bilgilerini düzenle")).toBe("Edit species information");
    expect(t("Ülke / bölge kayıtları")).toBe("Country / region records");
    expect(t("Coğrafi dağılım")).toBe("Geographic distribution");
    expect(t("Tüm alanlarda otomatik veriyi kullan")).toBe(
      "Use source data for all fields",
    );
    expect(t("Video yükleniyor · %{0}", [75])).toBe("Uploading video · 75%");
    expect(t("Video yükleniyor · %75")).toBe("Uploading video · 75%");
    setAccountLanguage("tr");
    expect(t("Edit species information")).toBe("Tür bilgilerini düzenle");
    expect(t("Uploading video · 75%")).toBe("Video yükleniyor · %75");
    expect(t("Species data settings saved.")).toBe(
      "Tür verisi ayarları kaydedildi.",
    );
  });
});

it("translates timed account security errors in both directions", () => {
  setAccountLanguage("en");
  expect(t("Yeni kod istemek için 42 saniye bekleyin.")).toBe(
    "Wait 42 seconds before requesting a new code.",
  );
  expect(
    t(
      "Bu hesap için saatlik kod gönderme sınırına ulaşıldı. 12 dakika sonra yeniden deneyin.",
    ),
  ).toBe(
    "This account has reached its hourly code sending limit. Try again in 12 minutes.",
  );
  setAccountLanguage("tr");
  expect(t("Wait 42 seconds before requesting a new code.")).toBe(
    "Yeni kod istemek için 42 saniye bekleyin.",
  );
});
