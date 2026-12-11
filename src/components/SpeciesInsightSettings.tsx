import { t as trText, useLocale, localeTag } from "@/lib/i18n";
import { useState } from "react";
import { Database, Settings2 } from "lucide-react";
import { trpc } from "@/providers/trpc";
import { buttonClass, inputClass, secondaryButton } from "./BioUI";
import { errorMessage } from "@/lib/utils";
import type { InsightSettings } from "../../contracts/speciesInsights";

export default function SpeciesInsightSettings() {
  useLocale();
  const format = new Intl.NumberFormat(localeTag(), {
    maximumFractionDigits: 1,
  });
  const query = trpc.speciesInsights.settings.useQuery(undefined, {
    staleTime: 60000,
  });
  const [draft, setDraft] = useState<InsightSettings>();
  const [message, setMessage] = useState("");
  const save = trpc.speciesInsights.saveSettings.useMutation({
    onSuccess: async () => {
      setMessage(trText("Tür verisi ayarları kaydedildi."));
      setDraft(undefined);
      await query.refetch();
    },
  });
  const settings = draft || query.data?.settings;
  return (
    <section className="my-6 rounded-xl border border-[#09352e]/15 bg-[#f6f8f3] p-5">
      <h2 className="flex items-center gap-2 font-serif text-2xl">
        <Settings2 size={21} />
        {trText("Tür bilgileri ve grafikler")}
      </h2>
      <p className="mt-2 text-sm leading-6 text-[#50665d]">
        {trText(
          "İlk açılışta bulunan tür verileri her gönderinin kendi veritabanı kaydına sıkıştırılarak saklanır. Sonraki ziyaretler kayıtlı bilgileri kullanır. Kaydedilmiş başarılı verilerin süresi dolmaz. Gönderi sahibi ve admin düzenleme yapabilir.",
        )}
      </p>
      {!settings ? (
        <p className="mt-4 text-sm">
          {query.isError
            ? trText("Ayarlar yüklenemedi.")
            : trText("Ayarlar yükleniyor…")}
          {query.isError && (
            <button
              onClick={() => void query.refetch()}
              className={`${secondaryButton} ml-3`}
            >
              {trText("Tekrar dene")}
            </button>
          )}
        </p>
      ) : (
        <form
          className="mt-5 space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            setMessage("");
            save.mutate(settings);
          }}
        >
          <label className="flex items-center gap-2 text-sm font-medium">
            <input
              type="checkbox"
              checked={settings.enabled}
              disabled={save.isPending}
              onChange={(event) =>
                setDraft({ ...settings, enabled: event.target.checked })
              }
            />
            {trText("Eksik tür verilerini otomatik tamamla")}
          </label>
          <label className="block max-w-sm text-sm">
            {trText("Günlük dış istek bütçesi")}
            <input
              required
              className={`${inputClass} mt-2`}
              type="number"
              min="0"
              max="1000"
              step="1"
              disabled={save.isPending}
              value={
                Number.isNaN(settings.dailyLimit) ? "" : settings.dailyLimit
              }
              onChange={(event) =>
                setDraft({
                  ...settings,
                  dailyLimit: event.target.valueAsNumber,
                })
              }
            />
          </label>
          <div className="rounded-lg border border-[#09352e]/10 bg-white p-4 text-xs leading-6 text-[#50665d]">
            <p className="flex items-center gap-2">
              <Database size={14} />
              {trText("{0} gönderi kaydı · {1} KiB sıkıştırılmış içerik", [
                format.format(query.data?.storedPosts || 0),
                format.format((query.data?.storedBytes || 0) / 1024),
              ])}
            </p>
            <p>
              {trText(
                "Bugün ayrılan istek bütçesi {0} / {1}. Yeni kaynak sorgusu için en fazla üç istek ayrılır. Gün UTC 00.00’da yenilenir.",
                [
                  format.format(query.data?.used || 0),
                  format.format(query.data?.settings.dailyLimit || 0),
                ],
              )}
            </p>
            <p>
              {trText(
                "Tür açıklaması, grafik toplamları ve düzenlemeler tek sıkıştırılmış kayıtta saklanır. İçerik gönderi başına en fazla 8 KiB olabilir. Veritabanı satır ve indekslerinin ayrıca depolama payı vardır. Ham gözlem kayıtları saklanmaz.",
              )}
            </p>
            <p>
              {trText(
                "Tür verileri, düzenlemeler ve bu ayarlar tam site yedeğine dahildir. Gönderi aktarımı da gönderilerin tür bilgilerini ve düzenlemelerini taşır.",
              )}
            </p>
          </div>
          <button className={buttonClass} disabled={save.isPending}>
            {save.isPending
              ? trText("Kaydediliyor…")
              : trText("Ayarları kaydet")}
          </button>
          {(message || save.error) && (
            <p role="status" className="text-sm">
              {save.error ? errorMessage(save.error) : trText(message)}
            </p>
          )}
        </form>
      )}
    </section>
  );
}
