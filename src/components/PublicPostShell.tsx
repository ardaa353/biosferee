import { getLocale, t as trText } from "@/lib/i18n";
import { Suspense } from "react";
import { Link, Outlet, useLocation } from "react-router";
import { useAuth } from "@/lib/auth";
import AppShell from "./AppShell";
import ErrorBoundary from "./ErrorBoundary";
import { Loading, Logo, buttonClass, secondaryButton } from "./BioUI";
export default function PublicPostShell() {
  const { user } = useAuth();
  const location = useLocation();
  if (user) return <AppShell />;
  const next = "?next=" + encodeURIComponent(location.pathname);
  const authentication = (
    <>
      <Link to={"/giris" + next} className={secondaryButton}>
        {trText("Giriş yap")}
      </Link>
      <Link to={"/kayit" + next} className={buttonClass}>
        {trText("Kayıt ol")}
      </Link>
    </>
  );
  return (
    <div className="min-h-dvh bg-[#f4f7f4]">
      <header className="sticky top-0 z-30 border-b border-[#09352e]/10 bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-3 px-3 py-4 sm:px-6 lg:px-8">
          <Logo />
          <nav aria-label={trText("Hesap")} className="flex gap-2">
            {authentication}
          </nav>
        </div>
      </header>
      <main className="mx-auto w-full max-w-[1440px] px-3 py-6 sm:px-6 lg:px-8 lg:py-8">
        <ErrorBoundary resetKey={location.pathname}>
          <Suspense fallback={<Loading />}>
            <Outlet />
          </Suspense>
        </ErrorBoundary>
      </main>
      <footer className="border-t border-[#09352e]/10 px-4 py-8 text-center text-sm text-[#53675f]">
        <a
          href={getLocale() === "en" ? "/explore" : "/kesfet"}
          className="mr-4 underline underline-offset-4"
        >
          {getLocale() === "en" ? "Explore observations" : "Gözlemleri keşfet"}
        </a>
        <a href="/biosfere.html" className="underline underline-offset-4">
          {trText("BioSfere · Canlı gözlem ağı")}
        </a>
      </footer>
    </div>
  );
}
