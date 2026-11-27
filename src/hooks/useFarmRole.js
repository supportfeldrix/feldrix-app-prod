import { useEffect, useState } from "react";
import { getMyFarm } from "../services/farmSession";

/**
 * The signed-in user's role on their farm.
 *   ready      false until known
 *   isManager  true for managers (and the farm owner); false while loading,
 *              so money and manager-only screens never flash for workers
 *   isWorker   true once known to be a worker
 */
export default function useFarmRole() {
  const [farm, setFarm] = useState(undefined);
  useEffect(() => {
    let active = true;
    getMyFarm()
      .then((f) => { if (active) setFarm(f || null); })
      .catch(() => { if (active) setFarm(null); });
    return () => { active = false; };
  }, []);
  const ready = farm !== undefined;
  const role = farm?.role || null;
  return {
    ready,
    farm: farm || null,
    role,
    isManager: ready && role === "manager",
    isWorker: ready && role === "worker",
    isOwner: !!farm?.isOwner,
  };
}

/** Pages a worker may not open (and the sidebar hides). */
export const MANAGER_ONLY_PATHS = ["/finance", "/machinery", "/reports"];
export const isManagerOnlyPath = (path) => MANAGER_ONLY_PATHS.some((p) => path === p || path.startsWith(`${p}/`));
