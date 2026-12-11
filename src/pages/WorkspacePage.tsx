import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { trpc } from "@/providers/trpc";
import { useAuth } from "@/lib/auth";
import PostCard from "@/components/PostCard";
import { Loading, QueryError, buttonClass, secondaryButton, inputClass } from "@/components/BioUI";
import { errorMessage } from "@/lib/utils";
type Item = {postId: number; group: string; note: string};
export default function WorkspacePage() {
  const { id } = useParams();
  const { user } = useAuth();
  const navigate = useNavigate();
  const fresh = !id || id === 'yeni';
  const query = trpc.workspaces.get.useQuery({id: id!}, {enabled: !fresh});
  const posts = trpc.biosfere.posts.list.useQuery();
  const save = trpc.workspaces.save.useMutation();
  const remove = trpc.workspaces.delete.useMutation();
  const [editing, setEditing] = useState(fresh);
  const [draft, setDraft] = useState<{title: string; description: string; items: Item[]}>({title: '', description: '', items: []});
  const [search, setSearch] = useState('');
  const [message, setMessage] = useState('');
  if ((!fresh && query.isLoading) || posts.isLoading) return <Loading />;
  if ((!fresh && query.isError) || posts.isError) return <QueryError retry={() => { void query.refetch(); void posts.refetch(); }} />;
  if (fresh && !user) return <Link className={buttonClass} to="/giris?next=%2Fcalisma-alani%2Fyeni">Çalışma alanı oluşturmak için giriş yap</Link>;
  const workspace = query.data;
  const own = fresh ? Boolean(user) : workspace?.ownerId === user?.id;
  const postMap = new Map(posts.data?.map(post => [post.id, post]));
  const candidates = (posts.data ?? []).filter(post => !draft.items.some(item => item.postId === post.id) && (post.species + ' ' + post.commonName + ' ' + post.description + ' ' + post.city).toLocaleLowerCase('tr').includes(search.toLocaleLowerCase('tr'))).slice(0, 50);
  const updateItem = (index: number, values: Partial<Item>) => setDraft({...draft, items: draft.items.map((item, i) => i === index ? {...item, ...values} : item)});
  const move = (index: number, offset: number) => {
    const items = [...draft.items]; const target = index + offset;
    if (target < 0 || target >= items.length) return;
    [items[index], items[target]] = [items[target], items[index]];
    setDraft({...draft, items});
  };
  async function submit() {
    setMessage('');
    try { const result = await save.mutateAsync({id: fresh ? undefined : id, content: draft}); setEditing(false); if (!fresh) await query.refetch(); navigate('/calisma-alani/' + result.id, {replace: fresh}); }
    catch (error) { setMessage(errorMessage(error)); }
  }
  const visible = workspace?.items ?? [];
  return <section className="space-y-6">
    <header className="space-y-3"><h1 className="break-words font-serif text-3xl">{fresh ? 'Yeni çalışma alanı' : workspace?.title}</h1>
      <p className="whitespace-pre-wrap break-words">{workspace?.description}</p>
      {workspace && <p className="text-sm">Hazırlayan: {workspace.owner.firstName} {workspace.owner.lastName}</p>}
      <div className="flex flex-wrap gap-2">{!fresh && <button className={secondaryButton} onClick={async () => { try { await navigator.clipboard.writeText(location.origin + '/calisma-alani/' + id); setMessage('Bağlantı kopyalandı.'); } catch { setMessage(location.origin + '/calisma-alani/' + id); } }}>Paylaşım bağlantısını kopyala</button>}
        {own && !editing && <button className={buttonClass} onClick={() => {setDraft({title: workspace!.title, description: workspace!.description, items: workspace!.items}); setEditing(true);}}>Düzenle</button>}
        {own && !fresh && <button disabled={remove.isPending || save.isPending} className={secondaryButton} onClick={async () => { if (!confirm('Bu çalışma alanı silinsin mi? İçindeki gönderiler silinmez.')) return; try { await remove.mutateAsync({id: id!}); navigate('/profil/' + user!.username); } catch (error) { setMessage(errorMessage(error)); } }}>Çalışma alanını sil</button>}
      </div>
    </header>
    {message && <p role="status" className="break-words rounded-lg border p-3">{message}</p>}
    {editing && own ? <form className="space-y-5" onSubmit={event => {event.preventDefault(); void submit();}}>
      <label className="block">Başlık<input required maxLength={160} className={inputClass} value={draft.title} onChange={event => setDraft({...draft, title: event.target.value})} /></label>
      <label className="block">Açıklama<textarea maxLength={5000} className={inputClass} value={draft.description} onChange={event => setDraft({...draft, description: event.target.value})} /></label>
      <p className="text-sm">Kaydettiğinde bağlantıyı bilen herkes bu alanı görebilir. Grup başlıklarını ve notlarını her gönderi için belirleyebilirsin.</p>
      <h2 className="text-xl font-semibold">Seçilen gönderiler ({draft.items.length}/1000)</h2>
      {draft.items.map((item, index) => <div key={item.postId} className="space-y-3 rounded-lg border p-4">
        <Link className="font-semibold underline" to={'/gonderi/' + item.postId}>{postMap.get(item.postId)?.commonName || postMap.get(item.postId)?.species || 'Gönderi #' + item.postId}</Link>
        <label className="block">Grup başlığı<input maxLength={160} className={inputClass} value={item.group} onChange={event => updateItem(index, {group: event.target.value})} /></label>
        <label className="block">Not<textarea maxLength={1000} className={inputClass} value={item.note} onChange={event => updateItem(index, {note: event.target.value})} /></label>
        <div className="flex flex-wrap gap-2"><button type="button" disabled={index === 0} className={secondaryButton} onClick={() => move(index, -1)}>Yukarı</button><button type="button" disabled={index === draft.items.length - 1} className={secondaryButton} onClick={() => move(index, 1)}>Aşağı</button><button type="button" className={secondaryButton} onClick={() => setDraft({...draft, items: draft.items.filter((_, i) => i !== index)})}>Çıkar</button></div>
      </div>)}
      <label className="block">BioSfere gönderilerinde ara<input className={inputClass} value={search} onChange={event => setSearch(event.target.value)} placeholder="Tür, açıklama veya şehir" /></label>
      <div className="max-h-96 space-y-2 overflow-y-auto rounded-lg border p-3">{candidates.map(post => <button disabled={draft.items.length >= 1000} type="button" key={post.id} className="flex min-h-12 w-full items-center gap-3 rounded border p-3 text-left" onClick={() => setDraft({...draft, items: [...draft.items, {postId: post.id, group: '', note: ''}]})}>{post.images[0] && <img alt="" src={post.images[0].url} className="h-12 w-12 rounded object-cover" loading="lazy" />}<span className="min-w-0 break-words">{post.commonName || post.species || 'Tanımlanmamış canlı'} · {post.city} · #{post.id}</span><span className="ml-auto">Ekle</span></button>)}{!candidates.length && <p>Eşleşen gönderi yok.</p>}</div>
      <div className="flex flex-wrap gap-2"><button disabled={save.isPending} className={buttonClass}>{save.isPending ? 'Kaydediliyor…' : 'Kaydet'}</button>{!fresh && <button type="button" className={secondaryButton} onClick={() => setEditing(false)}>Vazgeç</button>}</div>
    </form> : <div className="space-y-8">{visible.map((item, index) => <div key={item.postId} className="space-y-3">{item.group && (index === 0 || visible[index - 1].group !== item.group) && <h2 className="break-words font-serif text-2xl">{item.group}</h2>}{item.note && <p className="whitespace-pre-wrap break-words">{item.note}</p>}{postMap.get(item.postId) && <PostCard post={postMap.get(item.postId)!} />}</div>)}{!visible.length && <p>Bu çalışma alanında henüz görünür gönderi yok.</p>}</div>}
  </section>;
}
