/**
 * Route guard: renders the page for managers; sends workers to the
 * Dashboard. Renders nothing while the role is loading. The database
 * enforces the same rules, this only keeps workers off empty screens.
 */
import { Navigate } from "react-router-dom";
import useFarmRole from "../../hooks/useFarmRole";

export default function ManagerOnly({ children }) {
  const { ready, isManager } = useFarmRole();
  if (!ready) return null;
  if (!isManager) return <Navigate to="/dashboard" replace />;
  return children;
}
