import { Navigate, Outlet } from "react-router-dom";
import { useAuth } from "../context/AuthContext";

export default function ProtectedRoute() {
  const { session, loading } = useAuth();
  if (loading) return <p className="p-6 text-muted">Loading...</p>;
  if (!session) return <Navigate to="/login" replace />;
  return <Outlet />;
}
