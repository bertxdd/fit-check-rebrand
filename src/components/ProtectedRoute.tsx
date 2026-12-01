import { Navigate, Outlet } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import NavBar from "./NavBar";

export default function ProtectedRoute() {
  const { session, loading } = useAuth();
  if (loading) return <p className="p-6 text-muted">Loading...</p>;
  if (!session) return <Navigate to="/login" replace />;
  return (
    <>
      <NavBar />
      <main className="mx-auto max-w-5xl px-4 py-8">
        <Outlet />
      </main>
    </>
  );
}
