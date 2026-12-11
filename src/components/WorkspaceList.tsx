import { Link } from "react-router";
import { trpc } from "@/providers/trpc";
import { Loading, QueryError, buttonClass, Empty } from "./BioUI";
export default function WorkspaceList({ ownerId, own }: {ownerId: number; own: boolean}) {
  const query = trpc.workspaces.list.useQuery({ownerId});
  if (query.isLoading) return <Loading />;
  if (query.isError) return <QueryError retry={() => query.refetch()} />;
  return <section className="space-y-5">
    {own && <Link className={buttonClass} to="/calisma-alani/yeni">Çalışma alanı oluştur</Link>}
    <p className="text-sm text-[#53675f]">Gönderileri bir araya getir, gruplandır ve bağlantısını paylaş. Çalışma alanları bağlantıyı bilen herkese açıktır.</p>
    {!query.data?.length && <Empty title="Henüz çalışma alanı yok" text="Dersler, geziler ve araştırmalar için gözlemleri bir araya getirebilirsin." />}
    <div className="grid gap-4 sm:grid-cols-2">{query.data?.map(item => <Link key={item.id} to={'/calisma-alani/' + item.id} className="rounded-xl border border-[#09352e]/15 bg-white p-5"><h2 className="break-words font-serif text-2xl">{item.title}</h2><p className="mt-2 line-clamp-3 whitespace-pre-wrap text-sm">{item.description}</p></Link>)}</div>
  </section>;
}
