import TranslatedContent from "./TranslatedContent";
import { t as trText, useLocale, localeTag, getLocale } from "@/lib/i18n";
import "./SpeciesInsights.css";
import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "../../api/router";
import { useState, type FormEvent, type ReactNode } from "react";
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

const regionNames = {
  tr: new Intl.DisplayNames(["tr"], { type: "region" }),
  en: new Intl.DisplayNames(["en"], { type: "region" }),
};
const countryName = (name: string) =>
  /^[A-Z]{2}$/.test(name) ? regionNames[getLocale()].of(name) || name : name;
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
      .map((row) => `${row.name} | ${row.count}`)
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
          trText(
            "Her satırı ad veya dönem | kayıt sayısı biçiminde yazın. Sayılar sıfır veya pozitif tam sayı olmalı.",
          ),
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
        throw new Error(
          trText("Toplam kayıt sıfır veya pozitif tam sayı olmalı."),
        );
      value.total = Number(draft.total);
    } else value[field] = draft[field];
  }
  const parsed = insightOverridesSchema.safeParse(value);
  if (!parsed.success)
    throw new Error(
      trText(
        "Alanları kontrol edin. En fazla 12 ülke, 12 ay ve 40 yıl ekleyebilirsiniz. Ay 1–12, yıl 1600–2200 aralığında olmalı. Yinelenen satır bulunmamalı. Metin uzunluğu veya toplam 8 KiB sınırı aşılmış olabilir.",
      ),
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
        <h3 className="font-serif text-2xl">
          {trText("Tür bilgilerini düzenle")}
        </h3>
        <button
          type="button"
          onClick={close}
          disabled={save.isPending}
          aria-label={trText("Düzenlemeyi kapat")}
          className={secondaryButton}
        >
          <X size={16} />
        </button>
      </div>
      <p className="mt-2 text-sm leading-6 text-[#50665d]">
        {trText(
          "Değiştireceğin alanları seç. Seçimi kaldırılan alan otomatik kaynağı kullanır. Düzenlemeler bu gönderiye aittir.",
        )}
      </p>
      {data.overridesForOtherTaxon && (
        <p className="mt-3 text-sm text-amber-800">
          {trText(
            "Tür adı değiştiği için önceki türe ait düzenlemeler gösterilmiyor. Buradan güncel tür için yeni bilgiler kaydedebilirsin.",
          )}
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
                {trText(labels[field])}
              </label>
              {field === "total" ? (
                <input
                  aria-label={trText(labels[field])}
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
                  aria-label={trText(labels[field])}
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
                    ? trText(
                        "Her satırda ülke kodu veya ad | sayı yazın. Örnek TR | 120. En fazla 12 satır.",
                      )
                    : field === "months"
                      ? trText(
                          "Her satırda 1 | 120 gibi ay numarası ve sayı. Aylar 1–12.",
                        )
                      : trText(
                          "Her satırda 2025 | 120 gibi yıl ve sayı. En fazla 40 satır.",
                        )}
                </p>
              )}
            </div>
          );
        })}
      </div>
      {(error || save.error) && (
        <p role="alert" className="mt-4 text-sm text-red-800">
          {error ? trText(error) : errorMessage(save.error)}
        </p>
      )}
      <div className="mt-5 flex flex-wrap gap-3">
        <button className={buttonClass} disabled={save.isPending}>
          <Save size={16} />
          {save.isPending
            ? trText("Kaydediliyor…")
            : trText("Değişiklikleri kaydet")}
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
          {trText("Tüm alanlarda otomatik veriyi kullan")}
        </button>
      </div>
      <p className="mt-2 text-xs text-[#50665d]">
        {trText("Otomatik veriye dönüşü uygulamak için değişiklikleri kaydet.")}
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
      {trText("Düzenlendi")}
    </span>
  ) : null;
}

type TimelineRow = { name: string; count: number };
function TimelineCard({
  title,
  subtitle,
  rows,
  field,
  overrides,
}: {
  title: string;
  subtitle: string;
  rows: TimelineRow[];
  field: "months" | "years";
  overrides: InsightOverrides;
}) {
  useLocale();
  const format = new Intl.NumberFormat(localeTag());
  return (
    <section className="species-panel">
      <header className="species-panel-heading">
        <CalendarDays size={18} strokeWidth={1.7} />
        <div className="min-w-0">
          <h3 className="font-serif text-xl">
            {title}
            <CustomMark overrides={overrides} field={field} />
          </h3>
          <p className="mt-1 text-xs leading-5 text-[#71807e]">{subtitle}</p>
        </div>
      </header>
      {rows.length ? (
        <>
          <div className="mt-5 h-[200px] min-w-0 w-full" aria-hidden="true">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart
                data={rows}
                margin={{ left: 0, right: 12, top: 12, bottom: 0 }}
              >
                <CartesianGrid vertical={false} stroke="#e6ebe1" />
                <XAxis
                  dataKey="name"
                  tick={{ fontSize: 10, fill: "#71807e" }}
                  axisLine={false}
                  tickLine={false}
                  minTickGap={22}
                />
                <YAxis
                  width={44}
                  tick={{ fontSize: 10, fill: "#71807e" }}
                  tickFormatter={(value) =>
                    Intl.NumberFormat(localeTag(), {
                      notation: "compact",
                    }).format(value)
                  }
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  contentStyle={{
                    borderRadius: 12,
                    border: "1px solid #dce5dc",
                    fontSize: 12,
                  }}
                  formatter={(value) => [
                    format.format(Number(value)),
                    trText("Kayıt"),
                  ]}
                />
                <Area
                  dataKey="count"
                  type="linear"
                  stroke={field === "months" ? "#427a54" : "#466f81"}
                  fill={field === "months" ? "#e3efdf" : "#e5edf0"}
                  strokeWidth={2}
                  isAnimationActive={false}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
          <details className="species-data-table">
            <summary>
              {trText("Dönem tablosunu göster")}
              <ChevronDown size={14} />
            </summary>
            <div className="max-h-64 overflow-auto">
              <table>
                <caption className="sr-only">{title}</caption>
                <thead>
                  <tr>
                    <th>{field === "months" ? trText("Ay") : trText("Yıl")}</th>
                    <th>{trText("Kayıt")}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.name}>
                      <td>{row.name}</td>
                      <td>{format.format(row.count)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        </>
      ) : (
        <p className="species-empty">
          {trText("Bu dönem için kayıt verisi bulunmuyor.")}
        </p>
      )}
    </section>
  );
}

export default function SpeciesInsights({
  postId,
  authorId,
  observation,
}: {
  postId: number;
  authorId: number | null;
  observation?: ReactNode;
}) {
  useLocale();
  const format = new Intl.NumberFormat(localeTag());
  const monthNames = Array.from({ length: 12 }, (_, month) =>
    new Intl.DateTimeFormat(localeTag(), {
      month: "short",
      timeZone: "UTC",
    }).format(new Date(Date.UTC(2020, month, 1))),
  );
  const { user } = useAuth();
  const [editing, setEditing] = useState(false);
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
  const data = query.data;
  const fields = data?.fields;
  const canEdit = user && (user.id === authorId || user.role === "admin");
  const countries =
    fields?.countries
      .map((row) => ({ ...row, name: countryName(row.name) }))
      .sort((a, b) => b.count - a.count) || [];
  const months = fields?.months.length
    ? monthNames.map((name, index) => ({
        name,
        count: fields.months.find((row) => row.month === index + 1)?.count ?? 0,
      }))
    : [];
  const years =
    fields?.years
      .map((row) => ({ name: String(row.year), count: row.count }))
      .sort((a, b) => Number(a.name) - Number(b.name)) || [];
  const hasTotal =
    data?.status === "ready" || Object.hasOwn(data?.overrides || {}, "total");
  const textFields = (["summary", "habitat", "notes"] as const).filter(
    (field) => fields?.[field],
  );
  const overview = (
    <section
      className="species-panel species-overview"
      aria-label={trText("Tür bilgileri")}
    >
      <header className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h2 className="flex items-center gap-2 font-serif text-2xl">
            <Leaf size={20} strokeWidth={1.6} />
            {trText("Tür hakkında")}
          </h2>
          {data?.snapshot?.scientificName && (
            <p className="mt-1 break-words text-sm italic text-[#71807e]">
              {data.snapshot.scientificName}
            </p>
          )}
        </div>
        {canEdit && data && (
          <button
            onClick={() => setEditing(!editing)}
            className="species-edit-button"
            aria-expanded={editing}
          >
            <Pencil size={14} />
            <span>{trText("Düzenle")}</span>
          </button>
        )}
      </header>
      {editing && data && (
        <div className="mt-5 overflow-hidden rounded-xl border border-[#09352e]/10">
          <Editor
            key={data.cacheKey + data.revision}
            data={data}
            postId={postId}
            close={() => setEditing(false)}
          />
        </div>
      )}
      {!data ? (
        <div className="mt-5 text-sm text-[#50665d]" role="status">
          {query.isError ? (
            <>
              <p>{trText("Tür bilgileri şu anda yüklenemedi.")}</p>
              <button
                className={`${secondaryButton} mt-3`}
                onClick={() => void query.refetch()}
              >
                {trText("Tekrar dene")}
              </button>
            </>
          ) : (
            trText("Tür bilgileri hazırlanıyor…")
          )}
        </div>
      ) : (
        <>
          {data.status !== "ready" && (
            <p className="mt-5 rounded-xl bg-[#f0f3ea] p-4 text-sm leading-6 text-[#50665d]">
              {data.status === "unknown"
                ? trText(
                    "Bilimsel tür adı henüz belirlenmemiş. Tür onaylandığında otomatik gözlem bilgileri burada hazırlanır.",
                  )
                : data.status === "unmatched"
                  ? trText(
                      "Bilimsel ad için güvenilir bir tür eşleşmesi bulunamadı. Gönderi sahibi veya admin bilgi ekleyebilir.",
                    )
                  : data.status === "waiting"
                    ? trText(
                        "Otomatik veriler sırada veya günlük istek bütçesi bekleniyor. Kaydedilmiş bilgiler varsa gösterilmeye devam eder.",
                      )
                    : trText(
                        "Veri kaynağına şu anda ulaşılamıyor. Daha sonra otomatik olarak tekrar denenecek.",
                      )}
            </p>
          )}
          <div className="mt-5 space-y-5">
            {textFields.map((field) => (
              <div key={field}>
                {field !== "summary" ? (
                  <h3 className="mb-2 flex items-center text-sm font-semibold text-[#315c44]">
                    <BookOpen size={15} className="mr-2" />
                    {trText(labels[field])}
                    <CustomMark overrides={data.overrides} field={field} />
                  </h3>
                ) : (
                  <CustomMark overrides={data.overrides} field={field} />
                )}
                <TranslatedContent
                  kind={`insight-${field}`}
                  id={postId}
                  text={fields![field]}
                  className="whitespace-pre-wrap break-words text-sm leading-7 text-[#50665d]"
                />
              </div>
            ))}
          </div>
          {data.snapshot?.descriptionSource && (
            <p className="mt-5 border-t border-[#09352e]/10 pt-3 text-[11px] leading-5 text-[#71807e]">
              {trText("Açıklama · Vikipedi katkıda bulunanları ·")}{" "}
              <a
                className="underline underline-offset-4"
                href={data.snapshot.descriptionSource.url}
                target="_blank"
                rel="noreferrer"
              >
                {data.snapshot.descriptionSource.title}
              </a>{" "}
              ·{" "}
              <a
                className="underline underline-offset-4"
                href="https://creativecommons.org/licenses/by-sa/4.0/deed.tr"
                target="_blank"
                rel="noreferrer"
              >
                CC BY-SA 4.0
              </a>
            </p>
          )}
        </>
      )}
    </section>
  );
  const statistics = data ? (
    <>
      <section
        className="species-panel species-distribution"
        aria-label={trText("Coğrafi gözlem kayıtları")}
      >
        <header className="species-panel-heading">
          <Globe2 size={20} strokeWidth={1.6} />
          <div>
            <h2 className="font-serif text-2xl">{trText("Coğrafi dağılım")}</h2>
            <p className="mt-1 text-xs text-[#71807e]">
              {trText("En çok kayıt bulunan ülkeler ve bölgeler")}
            </p>
          </div>
        </header>
        <div className="species-metrics">
          <div>
            <p>
              {trText("Gözlem kaydı")}
              <CustomMark overrides={data.overrides} field="total" />
            </p>
            <strong>{hasTotal ? format.format(fields!.total) : "—"}</strong>
          </div>
          <div>
            <p>{trText("En çok kayıt")}</p>
            <strong className="species-region">
              {countries[0]?.name || "—"}
            </strong>
          </div>
        </div>
        <CustomMark overrides={data.overrides} field="countries" />
        {countries.length ? (
          <>
            <div
              className="mt-4 min-w-0 w-full"
              style={{ height: Math.max(200, countries.length * 32 + 40) }}
              aria-hidden="true"
            >
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={countries}
                  layout="vertical"
                  margin={{ left: 0, right: 16, top: 14, bottom: 10 }}
                >
                  <CartesianGrid horizontal={false} stroke="#e6ebe1" />
                  <XAxis
                    type="number"
                    tickFormatter={(value) =>
                      Intl.NumberFormat(localeTag(), {
                        notation: "compact",
                      }).format(value)
                    }
                    tick={{ fontSize: 10, fill: "#71807e" }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    type="category"
                    dataKey="name"
                    width={116}
                    interval={0}
                    tickMargin={8}
                    tickFormatter={(value) =>
                      String(value).length > 19
                        ? String(value).slice(0, 18) + "…"
                        : String(value)
                    }
                    tick={{ fontSize: 11, fill: "#50665d" }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    contentStyle={{
                      borderRadius: 12,
                      border: "1px solid #dce5dc",
                      fontSize: 12,
                    }}
                    formatter={(value) => [
                      format.format(Number(value)),
                      trText("Kayıt"),
                    ]}
                    cursor={{ fill: "#edf2e7" }}
                  />
                  <Bar
                    dataKey="count"
                    fill="#4d7e59"
                    radius={[0, 5, 5, 0]}
                    isAnimationActive={false}
                    maxBarSize={16}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
            <details className="species-data-table">
              <summary>
                {trText("Bölge tablosunu göster")}
                <ChevronDown size={14} />
              </summary>
              <table>
                <caption className="sr-only">
                  {trText("Bölgelere göre gözlem kayıtları")}
                </caption>
                <thead>
                  <tr>
                    <th>{trText("Ülke / bölge")}</th>
                    <th>{trText("Kayıt")}</th>
                  </tr>
                </thead>
                <tbody>
                  {countries.map((row) => (
                    <tr key={row.name}>
                      <td>{row.name}</td>
                      <td>{format.format(row.count)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </details>
          </>
        ) : (
          <p className="species-empty">
            {trText("Bölgesel kayıt verisi bulunmuyor.")}
          </p>
        )}
      </section>
      <TimelineCard
        title={trText("Aylık gözlem kayıtları")}
        subtitle={trText("Tüm yıllardaki kayıtların aylara göre toplamı")}
        rows={months}
        field="months"
        overrides={data.overrides}
      />
      <TimelineCard
        title={trText("Yıllık gözlem kayıtları")}
        subtitle={trText(
          "En çok kayıt bulunan en fazla 40 yıl, tarih sırasıyla",
        )}
        rows={years}
        field="years"
        overrides={data.overrides}
      />
    </>
  ) : !query.isError ? (
    <div
      className="species-panel h-80 animate-pulse bg-[#eaf0e6]"
      role="status"
      aria-label={trText("Grafikler hazırlanıyor")}
    />
  ) : null;
  return (
    <div className={observation ? "species-detail" : "species-standalone"}>
      <div className="species-detail-layout">
        <div className="species-detail-main">
          {observation}
          {overview}
        </div>
        <aside
          className="species-detail-analytics"
          aria-label={trText("Gözlem istatistikleri")}
        >
          {statistics}
        </aside>
      </div>
    </div>
  );
}
