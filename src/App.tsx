import { t as trText } from "@/lib/i18n";
import { useLocale } from "@/lib/i18n";
import { lazy, Suspense, useEffect } from "react";
import { Navigate, Route, Routes, useLocation } from "react-router";
import { AuthProvider, useAuth } from "@/lib/auth";
import { Logo, QueryError } from "@/components/BioUI";
import PublicPostShell from "@/components/PublicPostShell";
import StartupScreen from "@/components/StartupScreen";
import AppShell from "@/components/AppShell";
import { LoginPage, RegisterPage } from "@/pages/AuthPages";
import { FeedPage, UnknownPage } from "@/pages/FeedPages";
const ForgotPasswordPage = lazy(() => import("@/pages/ForgotPasswordPage"));
const CreatePostPage = lazy(() => import("@/pages/CreatePostPage"));
const EditPostPage = lazy(() => import("@/pages/EditPostPage"));
const PostDetailPage = lazy(() => import("@/pages/PostDetailPage"));
const MapPage = lazy(() =>
  import("@/pages/ExplorePages").then((m) => ({ default: m.MapPage })),
);
const SearchPage = lazy(() =>
  import("@/pages/ExplorePages").then((m) => ({ default: m.SearchPage })),
);
const TaxonomyPage = lazy(() =>
  import("@/pages/ExplorePages").then((m) => ({ default: m.TaxonomyPage })),
);
const WorkspacePage = lazy(() => import("@/pages/WorkspacePage"));
const ProfilePage = lazy(() => import("@/pages/ProfilePage"));
const AdminPage = lazy(() => import("@/pages/AdminPage"));
// YENİ EKLENDİ: Ayarlar sayfasını import ediyoruz
const SettingsPage = lazy(() => import("@/pages/SettingsPage"));
function Protected() {
  const { user, loading, error, refresh } = useAuth();
  if (loading) return <StartupScreen />;
  if (error && !user)
    return (
      <main className="mx-auto max-w-lg px-5 pt-20">
        <QueryError retry={refresh} />
      </main>
    );
  return user ? <AppShell /> : <Navigate to="/giris" replace />;
}
function AuthLandingRedirect() {
  const { user, loading } = useAuth();
  if (loading) return <StartupScreen />;
  return <Navigate to={user ? "/akis" : "/giris"} replace />;
}
function LoginRedirect() {
  const { user, loading } = useAuth();

  if (loading) return <StartupScreen />;

  return user ? <Navigate to="/akis" replace /> : <LoginPage />;
}
function NotFound() {
  return (
    <main className="grid min-h-dvh place-items-center p-6 text-center">
      <div>
        <div className="mb-6 flex justify-center">
          <Logo />
        </div>
        <p className="font-mono text-xs text-[#007f24]">
          {trText("404 / KAYIT BULUNAMADI")}
        </p>
        <h1 className="mt-3 font-serif text-4xl">
          {trText("Bu patika çıkmaza girdi.")}
        </h1>
        <a
          href="/akis"
          className="mt-5 inline-block font-semibold text-[#007f24] underline"
        >
          {trText("Gözlem akışına dön")}
        </a>
      </div>
    </main>
  );
}
function AppRoutes() {
  const { pathname } = useLocation();

  // Normalize repeated leading slashes before route matching (e.g. //kesfet).
  if (pathname.startsWith("//")) {
    return <Navigate to={`/${pathname.replace(/^\/+/, "")}`} replace />;
  }

  return (
    <Suspense fallback={<StartupScreen />}>
      <Routes>
        {/* The old /kesfet destination is disabled: always go to the authenticated home or login. */}
        <Route path="/" element={<AuthLandingRedirect />} />
        <Route path="/kesfet" element={<Navigate to="/" replace />} />
        <Route path="/kesfet/*" element={<Navigate to="/" replace />} />
        <Route path="/explore/*" element={<Navigate to="/" replace />} />
        <Route path="/giris" element={<LoginRedirect />} />
        <Route path="/sifremi-unuttum" element={<ForgotPasswordPage />} />
        <Route path="/kayit" element={<RegisterPage />} />

        <Route element={<PublicPostShell />}>
          <Route path="/gonderi/:id" element={<PostDetailPage />} />
          <Route path="/calisma-alani/:id" element={<WorkspacePage />} />
        </Route>
        {/* Giriş yapmış kullanıcıların görebileceği sayfalar (Protected) */}
        <Route element={<Protected />}>
          <Route path="/akis" element={<FeedPage />} />
          <Route path="/paylas" element={<CreatePostPage />} />
          <Route path="/gonderi/:id/duzenle" element={<EditPostPage />} />

          <Route path="/bilinmeyenler" element={<UnknownPage />} />
          <Route path="/arama" element={<SearchPage />} />
          <Route path="/harita" element={<MapPage />} />
          <Route path="/sistematik" element={<TaxonomyPage />} />
          <Route path="/profil/:username" element={<ProfilePage />} />

          {/* Ayarlar sayfası rotası */}
          <Route path="/ayarlar" element={<SettingsPage />} />

          {/* YENİ: Hem /admin hem de /yonetim adresleri aynı sayfayı (AdminPage) açacak */}
          <Route path="/admin" element={<AdminPage />} />
          <Route path="/yonetim" element={<AdminPage />} />
        </Route>

        {/* Eşleşmeyen tüm adresler için 404 sayfası */}
        <Route path="*" element={<NotFound />} />
      </Routes>
    </Suspense>
  );
}
export default function App() {
  const locale = useLocale();
  const { pathname } = useLocation();
  useEffect(() => {
    document.documentElement.lang = locale;
    const description = document.querySelector('meta[name="description"]');
    if (!/^\/gonderi\/[1-9]\d*$/.test(pathname))
      description?.setAttribute(
        "content",
        trText(
          "BioSfere — biyolojik gözlem, ortak harita ve vatandaş bilimi platformu.",
        ),
      );
    if (["/", "/giris", "/kayit"].includes(pathname))
      document.title = trText("BioSfere — Canlı Gözlem Ağı");
  }, [locale, pathname]);

  return (
    <AuthProvider>
      <AppRoutes />
    </AuthProvider>
  );
}
