// ─────────────────────────────────────────────────────────────────────────────
// src/App.jsx
// Punto de entrada: decide si mostrar Login o el sistema de inventario
// ─────────────────────────────────────────────────────────────────────────────
import BrandLogo from "./components/shared/BrandLogo";
import { AuthProvider, useAuth } from "./contexts/AuthContext";
import Login          from "./components/Login";
import ChangePasswordScreen from "./components/ChangePasswordScreen";
import { lazy, Suspense } from "react";
import ErrorBoundary  from "./components/ErrorBoundary";
import { getLegalElement } from "./components/legal";
import LegalModalProvider from "./components/legal/LegalModal";

const InventoryApp = lazy(() => import("./InventorySystem"));

function AppContent() {
  const { currentUser, userProfile, loading, recoveryMode } = useAuth();

  const progress = (
      <div className="min-h-screen bg-slate-950 flex items-center justify-center">
        <div className="text-center">
          <BrandLogo className="w-12 h-12 mx-auto mb-4 animate-pulse" rounded="rounded-xl" />
          <p className="text-sm text-slate-500">Cargando Vestiflow…</p>
        </div>
      </div>
  );
  if (loading) return progress;

  // Contraseña temporal asignada por el Dueño, o sesión abierta desde el enlace de recuperación:
  // no se entra a la app hasta elegir una contraseña propia.
  if (currentUser && (recoveryMode || currentUser.mustChangePassword)) return <ChangePasswordScreen />;

  return currentUser ? <Suspense fallback={progress}><InventoryApp key={JSON.stringify([currentUser.uid, userProfile?.companyId, userProfile?.role, userProfile?.permissions])} /></Suspense> : <Login />;
}

export default function App() {
  // Páginas legales públicas (términos, devoluciones, privacidad, libro de reclamaciones):
  // se muestran sin sesión y sin cargar AuthProvider.
  const legalPage = getLegalElement(window.location.pathname);
  if (legalPage) return <ErrorBoundary>{legalPage}</ErrorBoundary>;

  // ErrorBoundary por FUERA de AuthProvider — así atrapa un crash en
  // cualquier parte del árbol, incluido el propio AuthProvider (no solo lo
  // que hay dentro de AppContent). Ver src/components/ErrorBoundary.jsx
  // para qué atrapa y qué NO atrapa (errores de render, no los de
  // handlers/async — esos siguen necesitando su propio try/catch).
  return (
    <ErrorBoundary>
      <LegalModalProvider>
        <AuthProvider>
          <AppContent />
        </AuthProvider>
      </LegalModalProvider>
    </ErrorBoundary>
  );
}