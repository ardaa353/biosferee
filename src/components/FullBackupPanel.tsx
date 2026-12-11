import { t as trText, useLocale } from "@/lib/i18n";
import SpeciesInsightSettings from "./SpeciesInsightSettings";
import { useEffect, useState } from "react";
import { buttonClass, secondaryButton } from "./BioUI";
export default function FullBackupPanel() {
  useLocale();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [file, setFile] = useState<File>();
  useEffect(() => {
    const receive = (event: Event) => {
      setFile((event as CustomEvent<File>).detail);
      setMessage(
        trText(
          "Tam yedek tanındı. Geri yüklemek için aşağıdaki düğmeyi kullanın.",
        ),
      );
      document
        .getElementById("full-site-backup")
        ?.scrollIntoView({ behavior: "smooth" });
    };
    window.addEventListener("biosfere-full-backup", receive);
    return () => window.removeEventListener("biosfere-full-backup", receive);
  }, []);
  const headers = () => ({
    Authorization: "Bearer " + (localStorage.getItem("biosfere_session") ?? ""),
  });
  async function checked(response: Response) {
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      throw new Error(
        data.error ||
          trText("İşlem tamamlanamadı (HTTP {0}).", [response.status]),
      );
    }
    return response;
  }
  async function download() {
    setBusy(true);
    setMessage(trText("Veritabanı ve medya dosyaları hazırlanıyor…"));
    try {
      const response = await checked(
        await fetch("/api/full-backup/export", { headers: headers() }),
      );
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download =
        "biosfere-tam-yedek-" + new Date().toISOString().slice(0, 10) + ".zip";
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      setMessage(trText("Tam yedek hazırlandı."));
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : trText("Yedek alınamadı."),
      );
    } finally {
      setBusy(false);
    }
  }
  async function restore() {
    if (
      !file ||
      !confirm(
        trText(
          "Bu işlem mevcut tüm verileri seçilen yedekle değiştirecek. Önce güncel tam yedeğini indir. Devam edilsin mi?",
        ),
      )
    )
      return;
    setBusy(true);
    setMessage(
      trText("Yedek doğrulanıyor ve geri yükleniyor. Bu sayfayı açık tutun…"),
    );
    try {
      await checked(
        await fetch("/api/full-backup/restore", {
          method: "POST",
          headers: {
            ...headers(),
            "Content-Type": "application/zip",
            "X-Confirm-Restore": "RESTORE",
          },
          body: file,
        }),
      );
      setMessage(
        trText(
          "Geri yükleme tamamlandı. Yedekteki hesabınızla tekrar giriş yapın.",
        ),
      );
      localStorage.removeItem("biosfere_session");
      setTimeout(() => location.assign("/giris"), 2500);
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : trText("Geri yüklenemedi."),
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <SpeciesInsightSettings />
      <section
        id="full-site-backup"
        className="my-6 space-y-4 rounded-xl border border-[#09352e]/20 bg-white p-5"
      >
        <h2 className="font-serif text-2xl">{trText("Tam site yedeği")}</h2>
        <p className="text-sm">
          {trText(
            "Hesaplar, parola özetleri, oturumlar, gönderiler, profil fotoğrafları, görseller, videolar, çalışma alanları, gönderiye özel sıkıştırılmış tür verileri, gönderilerdeki tür bilgisi düzenlemeleri, grafik ayarları ve mevcut veritabanındaki bütün tablolar birlikte indirilir. Bu dosya özel hesap bilgileri içerir; güvenli saklayın.",
          )}
        </p>
        <p className="text-sm">
          {trText(
            "Geri yükleme aynı tablo yapısına sahip kurulumda tüm kayıtları yedekteki hâline döndürür. Medyalar yeniden yüklenir. Sunucu ortam anahtarları yedek dosyasına dahil değildir. Bu sürüm en fazla 256 MiB veri ve medya destekler; sınır aşılırsa eksik yedek üretmez.",
          )}
        </p>
        <button
          disabled={busy}
          className={buttonClass}
          onClick={() => void download()}
        >
          {trText("Tüm verileri ve medyayı indir")}
        </button>
        <div className="space-y-3 border-t pt-4">
          <label className="block text-sm font-semibold">
            {trText("Tam yedekten geri yükle")}
            <input
              disabled={busy}
              type="file"
              accept=".zip,application/zip"
              className="mt-2 block w-full text-sm"
              onChange={(event) => setFile(event.target.files?.[0])}
            />
          </label>
          <p className="break-words text-sm">{file?.name}</p>
          <button
            className={secondaryButton}
            disabled={busy || !file}
            onClick={() => void restore()}
          >
            {trText("Seçilen yedeği geri yükle")}
          </button>
        </div>
        {message && (
          <p role="status" className="break-words text-sm">
            {trText(message)}
          </p>
        )}
      </section>
    </>
  );
}
