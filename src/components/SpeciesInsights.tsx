import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "../../api/router";
import { useState, type FormEvent } from "react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  BookOpen,
  CalendarDays,
  ChevronDown,
  Globe2,
  Leaf,
  Pencil,
  Save,
  X,
} from "lucide-react";
import { trpc } from "@/providers/trpc";
import { useAuth } from "@/lib/auth";
import { buttonClass, inputClass, secondaryButton } from "./BioUI";
import { errorMessage } from "@/lib/utils";
import {
  insightOverridesSchema,
  type InsightFields,
  type InsightOverrides,
} from "../../contracts/speciesInsights";

const format = new Intl.NumberFormat("tr-TR");
const regions = new Intl.DisplayNames(["tr"], { type: "region" });
const countryName = (name: string) =>
  /^[A-Z]{2}$/.test(name) ? regions.of(name) || name : name;
const monthNames = [
  "Oca",
  "Şub",
  "Mar",
  "Nis",
  "May",
  "Haz",
  "Tem",
  "Ağu",
  "Eyl",
  "Eki",
  "Kas",
  "Ara",
];
const labels: Record<keyof InsightFields, string> = {
  summary: "Tür hakkında",
  habitat: "Yaşam alanı",
  notes: "Ek bilgiler",
  total: "Toplam kayıt",
  countries: "Ülke / bölge kayıtları",
  months: "Aylara göre kayıtlar",
  years: "Yıllara göre kayıtlar",
};
type Result = inferRouterOutputs<AppRouter>["speciesInsights"]["get"];
type Draft = Record<keyof InsightFields, string>;
function draftFrom(fields: InsightFields): Draft {
  return {
    ...fields,
    total: String(fields.total),
    countries: fields.countries
      .map((row) => `${countryName(row.name)} | ${row.count}`)
      .join("\n"),
    months: fields.months
      .map((row) => `${row.month} | ${row.count}`)
      .join("\n"),
    years: fields.years.map((row) => `${row.year} | ${row.count}`).join("\n"),
  };
}
function parseRows(value: string) {
  if (!value.trim()) return [];
  return value
    .trim()
    .split("\n")
    .map((line) => {
      const parts = line.split("|").map((part) => part.trim());
      if (parts.length !== 2 || !parts[0] || !/^\d+$/.test(parts[1]))
        throw new Error(
          "Her satırı ad veya dönem | kayıt sayısı biçiminde yazın. Sayılar sıfır veya pozitif tam sayı olmalı.",
        );
      return { name: parts[0], count: Number(parts[1]) };
    });
}
function buildOverrides(draft: Draft, selected: Set<keyof InsightFields>) {
  const value: Record<string, unknown> = {};
  for (const field of selected) {
    if (field === "countries") value[field] = parseRows(draft[field]);
    else if (field === "months")
      value[field] = parseRows(draft[field]).map((row) => ({
        month: /^\d+$/.test(row.name) ? Number(row.name) : NaN,
        count: row.count,
      }));
    else if (field === "years")
      value[field] = parseRows(draft[field]).map((row) => ({
        year: /^\d+$/.test(row.name) ? Number(row.name) : NaN,
        count: row.count,
      }));
    else if (field === "total") {
      if (!/^\d+$/.test(draft.total))
        throw new Error("Toplam kayıt sıfır veya pozitif tam sayı olmalı.");
      value.total = Number(draft.total);
    } else value[field] = draft[field];
  }
  const parsed = insightOverridesSchema.safeParse(value);
  if (!parsed.success)
    throw new Error(
      "Alanları kontrol edin. En fazla 12 ülke, 12 ay ve 40 yıl ekleyebilirsiniz. Ay 1–12, yıl 1600–2200 aralığında olmalı. Yinelenen satır bulunmamalı. Metin uzunluğu veya toplam 8 KiB sınırı aşılmış olabilir.",
    );
  return parsed.data;
}
function Editor({
  postId,
  data,
  close,
}: {
  postId: number;
  data: Result;
  close: () => void;
}) {
  const [draft, setDraft] = useState(() => draftFrom(data.fields));
  const [selected, setSelected] = useState(
    new Set(Object.keys(data.overrides) as (keyof InsightFields)[]),
  );
  const [error, setError] = useState("");
  const utils = trpc.useUtils();
  const save = trpc.speciesInsights.save.useMutation({
    onSuccess: async () => {
      await utils.speciesInsights.get.invalidate({ postId });
      close();
    },
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setError("");
    try {
      save.mutate({
        postId,
        cacheKey: data.cacheKey,
        revision: data.revision,
        overrides: buildOverrides(draft, selected),
      });
    } catch (error) {
      setError(errorMessage(error));
    }
  };
  return (
    <form
      onSubmit={submit}
      className="border-t border-[#09352e]/10 bg-[#f6f8f3] p-5 sm:p-7"
    >
      <div className="flex items-center justify-between gap-4">
        <h3 className="font-serif text-2xl">Tür bilgilerini düzenle</h3>
        <button
          type="button"
          onClick={close}
          disabled={save.isPending}
          aria-label="Düzenlemeyi kapat"
          className={secondaryButton}
        >
          <X size={16} />
        </button>
      </div>
      <p className="mt-2 text-sm leading-6 text-[#50665d]">
        Değiştireceğin alanları seç. Seçimi kaldırılan alan otomatik kaynağı
        kullanır. Düzenlemeler bu gönderiye aittir.
      </p>
      {data.overridesForOtherTaxon && (
        <p className="mt-3 text-sm text-amber-800">
          Tür adı değiştiği için önceki türe ait düzenlemeler gösterilmiyor.
          Buradan güncel tür için yeni bilgiler kaydedebilirsin.
        </p>
      )}
      <div className="mt-5 space-y-5">
        {(Object.keys(labels) as (keyof InsightFields)[]).map((field) => {
          const enabled = selected.has(field);
          return (
            <div key={field}>
              <label className="mb-2 flex items-center gap-2 text-sm font-semibold">
                <input
                  type="checkbox"
                  checked={enabled}
                  disabled={save.isPending}
                  onChange={(event) =>
                    setSelected((previous) => {
                      const next = new Set(previous);
                      if (event.target.checked) next.add(field);
                      else next.delete(field);
                      return next;
                    })
                  }
                />
                {labels[field]}
              </label>
              {field === "total" ? (
                <input
                  aria-label={labels[field]}
                  className={inputClass}
                  type="number"
                  min="0"
                  step="1"
                  disabled={!enabled || save.isPending}
                  value={draft[field]}
                  onChange={(event) =>
                    setDraft({ ...draft, [field]: event.target.value })
                  }
                />
              ) : (
                <textarea
                  aria-label={labels[field]}
                  className={`${inputClass} disabled:opacity-50`}
                  rows={
                    ["countries", "months", "years"].includes(field) ? 5 : 3
                  }
                  maxLength={
                    field === "summary"
                      ? 1600
                      : field === "habitat" || field === "notes"
                        ? 800
                        : 4000
                  }
                  disabled={!enabled || save.isPending}
                  value={draft[field]}
                  onChange={(event) =>
                    setDraft({ ...draft, [field]: event.target.value })
                  }
                />
              )}
              {["countries", "months", "years"].includes(field) && (
                <p className="mt-1 text-xs text-[#50665d]">
                  {field === "countries"
                    ? "Her satırda Türkiye | 120 gibi bir bölge ve sayı. En fazla 12 satır."
                    : field === "months"
                      ? "Her satırda 1 | 120 gibi ay numarası ve sayı. Aylar 1–12."
                      : "Her satırda 2025 | 120 gibi yıl ve sayı. En fazla 40 satır."}
                </p>
              )}
            </div>
          );
        })}
      </div>
      {(error || save.error) && (
        <p role="alert" className="mt-4 text-sm text-red-800">
          {error || errorMessage(save.error)}
        </p>
      )}
      <div className="mt-5 flex flex-wrap gap-3">
        <button className={buttonClass} disabled={save.isPending}>
          <Save size={16} />
          {save.isPending ? "Kaydediliyor…" : "Değişiklikleri kaydet"}
        </button>
        <button
          type="button"
          disabled={save.isPending}
          className={secondaryButton}
          onClick={() => {
            setSelected(new Set());
            setError("");
          }}
        >
          Tüm alanlarda otomatik veriyi kullan
        </button>
      </div>
      <p className="mt-2 text-xs text-[#50665d]">
        Otomatik veriye dönüşü uygulamak için değişiklikleri kaydet.
      </p>
    </form>
  );
}
function CustomMark({
  overrides,
  field,
}: {
  overrides: InsightOverrides;
  field: keyof InsightFields;
}) {
  return Object.hasOwn(overrides, field) ? (
    <span className="ml-2 rounded-full bg-[#dcebd8] px-2 py-1 font-sans text-[10px] font-medium text-[#326244]">
      Düzenlendi
    </span>
  ) : null;
}
export default function SpeciesInsights({
  postId,
  authorId,
}: {
  postId: number;
  authorId: number | null;
}) {
  const { user } = useAuth();
  const [editing, setEditing] = useState(false);
  const [tab, setTab] = useState<"months" | "years">("months");
  const query = trpc.speciesInsights.get.useQuery(
    { postId },
    {
      staleTime: 60 * 60 * 1000,
      gcTime: 24 * 60 * 60 * 1000,
      refetchOnWindowFocus: false,
      refetchInterval: (query) => (query.state.data?.pending ? 2000 : false),
      retry: false,
    },
  );
  const canEdit = user && (user.id === authorId || user.role === "admin");
  const data = query.data;
  const fields = data?.fields;
  const countries =
    fields?.countries
      .map((row) => ({ ...row, name: countryName(row.name) }))
      .sort((a, b) => b.count - a.count) || [];
  const timeline =
    tab === "months"
      ? fields?.months.length
        ? monthNames.map((name, index) => ({
            name,
            count:
              fields.months.find((row) => row.month === index + 1)?.count ?? 0,
          }))
        : []
      : fields?.years
          .map((row) => ({ name: String(row.year), count: row.count }))
          .sort((a, b) => Number(a.name) - Number(b.name)) || [];
  return (
    <section
      className="mt-8 overflow-hidden rounded-2xl border border-[#09352e]/15 bg-[#fdfefb] shadow-[0_8px_32px_rgba(9,53,46,0.04)]"
      aria-label="Tür bilgileri ve gözlem istatistikleri"
    >
      <header className="bg-gradient-to-br from-[#09352e] to-[#235842] p-5 text-[#f4f7ee] sm:p-7">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="flex items-center gap-2 text-[11px] uppercase tracking-[.15em] text-[#b9d6ad]">
              <Leaf size={14} />
              Tür bilgileri
            </p>
            <h2 className="mt-2 font-serif text-3xl sm:text-4xl">
              Yaşam ve dağılım
            </h2>
            <p className="mt-2 text-sm italic text-[#d6e3d6]">
              {data?.snapshot?.scientificName ||
                "Tür bilgileri ve gözlem kayıtları"}
            </p>
          </div>
          {canEdit && data && (
            <button
              onClick={() => setEditing(!editing)}
              className="flex min-h-10 items-center gap-2 rounded-full border border-white/25 px-3 py-2 text-xs hover:bg-white/10"
              aria-expanded={editing}
            >
              <Pencil size={14} />
              <span>Düzenle</span>
            </button>
          )}
        </div>
        {fields && (
          <div className="mt-6 grid grid-cols-2 gap-4 border-t border-white/15 pt-5">
            <div>
              <p className="text-xs text-[#c7dcc5]">
                Gözlem kaydı
                <CustomMark overrides={data!.overrides} field="total" />
              </p>
              <p className="mt-1 text-3xl font-medium tabular-nums">
                {data?.status === "ready" ||
                Object.hasOwn(data?.overrides || {}, "total")
                  ? format.format(fields.total)
                  : "—"}
              </p>
            </div>
            <div>
              <p className="flex items-center gap-1 text-xs text-[#c7dcc5]">
                <Globe2 size={13} />
                En çok kayıt bulunan bölge
              </p>
              <p className="mt-2 break-words font-serif text-xl">
                {countries[0]?.name || "Veri bekleniyor"}
              </p>
            </div>
          </div>
        )}
      </header>
      {editing && data && (
        <Editor
          key={data.cacheKey + data.revision}
          data={data}
          postId={postId}
          close={() => setEditing(false)}
        />
      )}
      {!data ? (
        <div className="p-6 text-sm text-[#50665d]" role="status">
          {query.isError ? (
            <>
              <p>Tür bilgileri şu anda yüklenemedi.</p>
              <button
                className={`${secondaryButton} mt-3`}
                onClick={() => void query.refetch()}
              >
                Tekrar dene
              </button>
            </>
          ) : (
            "Tür bilgileri hazırlanıyor…"
          )}
        </div>
      ) : (
        <div className="space-y-7 p-5 sm:p-7">
          {data.status !== "ready" && (
            <p className="rounded-xl bg-[#f0f3ea] p-4 text-sm leading-6 text-[#50665d]">
              {data.status === "unknown"
                ? "Bilimsel tür adı henüz belirlenmemiş. Tür onaylandığında otomatik gözlem bilgileri burada hazırlanır."
                : data.status === "unmatched"
                  ? "Bilimsel ad için güvenilir bir tür eşleşmesi bulunamadı. Gönderi sahibi veya admin bilgi ekleyebilir."
                  : data.status === "waiting"
                    ? "Otomatik veriler sırada veya günlük istek bütçesi bekleniyor. Kaydedilmiş bilgiler varsa gösterilmeye devam eder."
                    : "Veri kaynağına şu anda ulaşılamıyor. Daha sonra otomatik olarak tekrar denenecek."}
            </p>
          )}
          {(["summary", "habitat", "notes"] as const).map((field) =>
            fields?.[field] ? (
              <div key={field}>
                <h3 className="flex items-center font-serif text-xl">
                  <BookOpen size={16} className="mr-2 text-[#51724b]" />
                  {labels[field]}
                  <CustomMark overrides={data.overrides} field={field} />
                </h3>
                <p className="mt-2 whitespace-pre-wrap break-words text-sm leading-7 text-[#50665d]">
                  {fields[field]}
                </p>
              </div>
            ) : null,
          )}
          {data.snapshot?.taxonomy?.length ? (
            <p className="rounded-xl border border-[#09352e]/10 p-4 text-xs leading-6 text-[#50665d]">
              {data.snapshot.taxonomy.join(" → ")}
            </p>
          ) : null}
          <div>
            <h3 className="font-serif text-2xl">
              Coğrafi dağılım
              <CustomMark overrides={data.overrides} field="countries" />
            </h3>
            <p className="mt-1 text-xs text-[#71807e]">
              En fazla 12 ülke veya bölge
            </p>
            {countries.length ? (
              <>
                <div className="mt-4 h-[290px] w-full" aria-hidden="true">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={countries}
                      layout="vertical"
                      margin={{ left: 0, right: 16, top: 5, bottom: 5 }}
                    >
                      <CartesianGrid horizontal={false} stroke="#e6ebe1" />
                      <XAxis
                        type="number"
                        tickFormatter={(value) =>
                          Intl.NumberFormat("tr", {
                            notation: "compact",
                          }).format(value)
                        }
                        tick={{ fontSize: 10 }}
                        axisLine={false}
                        tickLine={false}
                      />
                      <YAxis
                        type="category"
                        dataKey="name"
                        width={95}
                        tick={{ fontSize: 11, fill: "#50665d" }}
                        axisLine={false}
                        tickLine={false}
                      />
                      <Tooltip
                        formatter={(value) => [
                          format.format(Number(value)),
                          "Kayıt",
                        ]}
                        cursor={{ fill: "#edf2e7" }}
                      />
                      <Bar
                        dataKey="count"
                        fill="#467652"
                        radius={[0, 5, 5, 0]}
                        isAnimationActive={false}
                        maxBarSize={18}
                      />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
                <details className="mt-3 rounded-xl border border-[#09352e]/10">
                  <summary className="flex cursor-pointer items-center justify-between p-3 text-xs font-medium">
                    Bölge tablosunu göster
                    <ChevronDown size={14} />
                  </summary>
                  <table className="w-full text-left text-xs">
                    <caption className="sr-only">
                      Bölgelere göre gözlem kayıtları
                    </caption>
                    <thead>
                      <tr className="border-t border-[#09352e]/10">
                        <th className="px-4 py-2">Ülke / bölge</th>
                        <th className="px-4 py-2 text-right">Kayıt</th>
                      </tr>
                    </thead>
                    <tbody>
                      {countries.map((row) => (
                        <tr
                          key={row.name}
                          className="border-t border-[#09352e]/5"
                        >
                          <td className="px-4 py-2">{row.name}</td>
                          <td className="px-4 py-2 text-right tabular-nums">
                            {format.format(row.count)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </details>
              </>
            ) : (
              <p className="mt-3 text-sm text-[#71807e]">
                Bölgesel kayıt verisi bulunmuyor.
              </p>
            )}
          </div>
          <div className="border-t border-[#09352e]/10 pt-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h3 className="flex items-center font-serif text-2xl">
                <CalendarDays size={18} className="mr-2 text-[#51724b]" />
                Zaman içindeki kayıtlar
                <CustomMark overrides={data.overrides} field={tab} />
              </h3>
              <div
                className="flex rounded-full bg-[#edf2e7] p-1"
                aria-label="Grafik dönemi"
              >
                {(["months", "years"] as const).map((value) => (
                  <button
                    key={value}
                    onClick={() => setTab(value)}
                    aria-pressed={tab === value}
                    className={`min-h-9 rounded-full px-4 text-xs ${tab === value ? "bg-[#09352e] text-white" : "text-[#50665d]"}`}
                  >
                    {value === "months" ? "Aylar" : "Yıllar"}
                  </button>
                ))}
              </div>
            </div>
            <p className="mt-2 text-xs leading-5 text-[#71807e]">
              {tab === "months"
                ? "Aylar tüm yıllardaki kayıtların toplamını gösterir."
                : "En çok kaydı bulunan en fazla 40 yıl tarih sırasıyla gösterilir. Listelenmeyen yıllar sıfır kabul edilmez."}
            </p>
            {timeline.length ? (
              <>
                <div className="mt-4 h-[210px] w-full" aria-hidden="true">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart
                      data={timeline}
                      margin={{ left: 0, right: 12, top: 10, bottom: 0 }}
                    >
                      <CartesianGrid vertical={false} stroke="#e6ebe1" />
                      <XAxis
                        dataKey="name"
                        tick={{ fontSize: 10 }}
                        axisLine={false}
                        tickLine={false}
                        minTickGap={20}
                      />
                      <YAxis
                        width={44}
                        tick={{ fontSize: 10 }}
                        tickFormatter={(value) =>
                          Intl.NumberFormat("tr", {
                            notation: "compact",
                          }).format(value)
                        }
                        axisLine={false}
                        tickLine={false}
                      />
                      <Tooltip
                        formatter={(value) => [
                          format.format(Number(value)),
                          "Kayıt",
                        ]}
                      />
                      <Area
                        dataKey="count"
                        type="linear"
                        stroke="#467652"
                        fill="#dce8ce"
                        strokeWidth={2}
                        isAnimationActive={false}
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
                <details className="mt-3 rounded-xl border border-[#09352e]/10">
                  <summary className="cursor-pointer p-3 text-xs font-medium">
                    Dönem tablosunu göster
                  </summary>
                  <div className="max-h-64 overflow-auto">
                    <table className="w-full text-xs">
                      <caption className="sr-only">
                        Dönemlere göre kayıt sayıları
                      </caption>
                      <thead>
                        <tr>
                          <th className="px-4 py-2 text-left">
                            {tab === "months" ? "Ay" : "Yıl"}
                          </th>
                          <th className="px-4 py-2 text-right">Kayıt</th>
                        </tr>
                      </thead>
                      <tbody>
                        {timeline.map((row) => (
                          <tr
                            key={row.name}
                            className="border-t border-[#09352e]/5"
                          >
                            <td className="px-4 py-2">{row.name}</td>
                            <td className="px-4 py-2 text-right tabular-nums">
                              {format.format(row.count)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </details>
              </>
            ) : (
              <p className="mt-4 text-sm text-[#71807e]">
                Bu dönem için kayıt verisi bulunmuyor.
              </p>
            )}
          </div>
          <footer className="space-y-2 border-t border-[#09352e]/10 pt-4 text-[11px] leading-5 text-[#71807e]">
            <p>
              Grafikler gözlem kayıtlarını gösterir. Gözlem yoğunluğu ve veri
              paylaşımı bölgelere göre değiştiğinden kayıt sayıları türün
              doğadaki bolluğunu veya popülasyon artışını ölçmez.
            </p>
            <p>
              Otomatik veride koordinatlı, coğrafi sorunu işaretlenmemiş ve
              bulunma durumu PRESENT olan GBIF kayıtları kullanılır. Ülke ve
              tarih bilgisi eksik kayıtlar ilgili grafiğe dahil olmaz. Türkiye
              için il dağılımı bu özette yer almaz.
            </p>
            {data.snapshot?.state === "ready" && (
              <p>
                Veri tarihi{" "}
                {new Date(data.snapshot.fetchedAt).toLocaleDateString("tr-TR")}.
                Kaynak bağlantısında kullanılan filtreleri ve kayıtların veri
                seti/lisans ayrıntılarını görebilirsin.
              </p>
            )}
            {Object.keys(data.overrides).length > 0 && (
              <p>
                Düzenlendi işaretli alanlar gönderi sahibi veya admin tarafından
                girilmiştir.
              </p>
            )}
            {data.snapshot?.descriptionSource && (
              <p>
                Tür açıklamasının kaynağı Vikipedi katkıda bulunanlarıdır. Metin
                CC BY-SA koşullarıyla sunulur. Düzenlendi işareti açıklama
                üzerinde sonradan değişiklik yapıldığını belirtir.{" "}
                <a
                  className="underline underline-offset-4"
                  href={data.snapshot.descriptionSource.url}
                  target="_blank"
                  rel="noreferrer"
                >
                  {data.snapshot.descriptionSource.title} · kaynak ve katkı
                  geçmişi ↗
                </a>{" "}
                ·{" "}
                <a
                  className="underline underline-offset-4"
                  href="https://creativecommons.org/licenses/by-sa/4.0/deed.tr"
                  target="_blank"
                  rel="noreferrer"
                >
                  Lisans
                </a>
              </p>
            )}
            {data.snapshot?.taxonKey && (
              <a
                className="inline-block underline underline-offset-4"
                href={`https://www.gbif.org/occurrence/search?taxon_key=${data.snapshot.taxonKey}&occurrence_status=PRESENT&has_coordinate=true&has_geospatial_issue=false`}
                target="_blank"
                rel="noreferrer"
              >
                GBIF ve veri yayıncıları · gözlem kayıtlarını aç ↗
              </a>
            )}
          </footer>
        </div>
      )}
    </section>
  );
}
