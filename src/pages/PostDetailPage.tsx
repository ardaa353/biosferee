import CommonName from "@/components/CommonName";
import { t as trText } from "@/lib/i18n";
import TranslatedContent from "@/components/TranslatedContent";
import { lazy, Suspense, useState, type FormEvent } from "react";
import { Link, useParams } from "react-router";
import { Check, GitCompareArrows } from "lucide-react";
import { trpc } from "@/providers/trpc";
import { useAuth } from "@/lib/auth";
import { emptyTaxonomy } from "@/lib/types";
import { errorMessage } from "@/lib/utils";
import PostCard from "@/components/PostCard";
import {
  Empty,
  Field,
  Loading,
  buttonClass,
  inputClass,
  QueryError,
} from "@/components/BioUI";
const SpeciesInsights = lazy(() => import("@/components/SpeciesInsights"));

export default function PostDetailPage() {
  const { id } = useParams();
  const postId = Number(id);
  const { user } = useAuth();
  const [showForm, setShowForm] = useState(false);
  const [tax, setTax] = useState(emptyTaxonomy);
  const [note, setNote] = useState("");
  const [message, setMessage] = useState("");
  const validId = Number.isSafeInteger(postId) && postId > 0;
  const post = trpc.biosfere.posts.get.useQuery(
    { id: postId },
    { enabled: validId },
  );
  const suggestions = trpc.biosfere.identification.forPost.useQuery(
    { postId },
    { enabled: validId && post.data?.status === "unknown" },
  );
  const utils = trpc.useUtils();
  const suggest = trpc.biosfere.identification.suggest.useMutation({
    onSuccess: () => {
      setShowForm(false);
      setMessage(trText("Tür öneriniz moderasyon karşılaştırmasına eklendi."));
      suggestions.refetch();
    },
  });
  const accept = trpc.biosfere.identification.accept.useMutation({
    onSuccess: () => {
      utils.biosfere.posts.invalidate();
      post.refetch();
      suggestions.refetch();
    },
  });
  function submit(e: FormEvent) {
    e.preventDefault();
    suggest.mutate({ postId, ...tax, note: note || undefined });
  }
  if (post.isError && post.error.data?.code !== "NOT_FOUND")
    return <QueryError retry={() => post.refetch()} />;
  if (post.isLoading && validId) return <Loading />;
  if (!post.data)
    return (
      <Empty
        title={trText("Gönderi bulunamadı")}
        text={trText("Bu kayıt kaldırılmış veya bağlantı hatalı olabilir.")}
      />
    );
  const isUnknown = post.data.status === "unknown";
  return (
    <div className="mx-auto w-full max-w-[1440px]">
      <Suspense
        fallback={
          <div className="grid items-start gap-6 xl:grid-cols-2">
            <PostCard post={post.data} priority detail />
            <div
              className="h-80 animate-pulse rounded-2xl bg-[#edf2e7]"
              aria-label={trText("Tür bilgileri yükleniyor")}
            />
          </div>
        }
      >
        <SpeciesInsights
          key={postId}
          postId={postId}
          authorId={post.data.authorId}
          observation={<PostCard post={post.data} priority detail />}
        />
      </Suspense>
      {isUnknown && (
        <section className="mt-6 rounded-2xl border border-[#09352e]/10 bg-white p-5 sm:p-7">
          <div className="flex flex-col justify-between gap-4 border-b border-[#09352e]/15 pb-5 sm:flex-row sm:items-center">
            <div>
              <p className="font-mono text-[11px] uppercase tracking-[.14em] text-[#007f24]">
                {trText("Kolektif tanımlama")}
              </p>
              <h2 className="mt-1 font-serif text-3xl">
                {trText("Tür önerileri")}
              </h2>
            </div>
            {!user ? (
              <Link
                to={"/giris?next=" + encodeURIComponent(`/gonderi/${postId}`)}
                className={buttonClass}
              >
                {trText("Tür önermek için giriş yap")}
              </Link>
            ) : (
              <button
                onClick={() => setShowForm(!showForm)}
                className={buttonClass}
              >
                <GitCompareArrows size={17} />
                {trText("Türü şu olabilir")}
              </button>
            )}
          </div>
          {message && (
            <p className="mt-4 rounded-lg bg-[#85c093]/20 p-3 text-sm">
              {trText(message)}
            </p>
          )}
          {showForm && (
            <form
              onSubmit={submit}
              className="mt-5 rounded-xl border border-[#09352e]/15 bg-[#fdfefb] p-5"
            >
              <h3 className="mb-4 font-serif text-xl">
                {trText("Alem → Tür şemasını doldurun")}
              </h3>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {(
                  Object.keys(emptyTaxonomy) as (keyof typeof emptyTaxonomy)[]
                ).map((key) => (
                  <Field
                    key={key}
                    label={
                      {
                        kingdom: trText("Alem"),
                        phylum: trText("Şube"),
                        className: trText("Sınıf"),
                        orderName: trText("Takım"),
                        family: trText("Familya"),
                        genus: trText("Cins"),
                        species: trText("Tür"),
                        commonName: trText("Yaygın ad"),
                      }[key]
                    }
                  >
                    <input
                      className={inputClass}
                      value={tax[key]}
                      onChange={(e) =>
                        setTax({ ...tax, [key]: e.target.value })
                      }
                      required
                    />
                  </Field>
                ))}
              </div>
              <div className="mt-4">
                <Field label={trText("Öneri notu (isteğe bağlı)")}>
                  <textarea
                    className={inputClass}
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                  />
                </Field>
              </div>
              {suggest.error && (
                <p className="mt-3 text-sm text-[#8d302a]">
                  {errorMessage(suggest.error)}
                </p>
              )}
              <button
                className={`${buttonClass} mt-4`}
                disabled={suggest.isPending}
              >
                {trText("Öneriyi gönder")}
              </button>
            </form>
          )}
          {accept.error && (
            <p role="alert" className="mt-3 text-sm text-[#8d302a]">
              {errorMessage(accept.error)}
            </p>
          )}
          <div className="mt-5 space-y-4">
            {suggestions.isError ? (
              <QueryError retry={() => suggestions.refetch()} />
            ) : suggestions.isPending ? (
              <Loading />
            ) : suggestions.data?.length ? (
              suggestions.data.map((s) => (
                <div key={s.id} className="border-b border-[#09352e]/15 pb-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <h3 className="font-serif text-xl">
                        <CommonName taxon={s} />{" "}
                        <em className="text-[#5f7169]">{s.species}</em>
                      </h3>
                      <p className="mt-1 font-mono text-[11px] text-[#5f7169]">
                        {s.kingdom} → {s.phylum} → {s.className} → {s.orderName}{" "}
                        → {s.family} → {s.genus}
                      </p>
                      <p className="mt-2 text-xs">
                        {trText("Öneren: ")}
                        {s.author.firstName} {s.author.lastName}
                      </p>
                      {s.note && (
                        <TranslatedContent
                          kind="suggestion"
                          id={s.id}
                          text={s.note}
                          className="mt-2 text-sm leading-6 text-[#50665d]"
                        />
                      )}
                    </div>
                    {user && user.role !== "user" && s.status === "pending" && (
                      <button
                        onClick={() => accept.mutate({ suggestionId: s.id })}
                        className={buttonClass}
                        disabled={accept.isPending}
                      >
                        <Check size={16} />
                        {trText("Türü onayla")}
                      </button>
                    )}
                  </div>
                </div>
              ))
            ) : (
              <p className="py-6 text-sm text-[#71807e]">
                {trText(
                  "Henüz öneri yok. İlk taksonomi önerisini sen ekleyebilirsin.",
                )}
              </p>
            )}
          </div>
        </section>
      )}
      {!isUnknown && (
        <section className="mt-6 rounded-2xl border border-[#09352e]/10 bg-white p-5 sm:p-7">
          <h2 className="font-serif text-2xl">
            {trText("Sistematik sınıflandırma")}
          </h2>
          <p className="mt-3 font-mono text-xs leading-7 text-[#50665d]">
            {post.data.kingdom} → {post.data.phylum} → {post.data.className} →{" "}
            {post.data.orderName} → {post.data.family} → {post.data.genus} →{" "}
            <strong>{post.data.species}</strong>
          </p>
        </section>
      )}
    </div>
  );
}
