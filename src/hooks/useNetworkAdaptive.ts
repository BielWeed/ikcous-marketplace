import { useCallback, useEffect, useMemo, useRef } from "react";

type NetworkQuality = "fast" | "medium" | "slow" | "offline";

interface NetworkInfo {
  effectiveType?: string;
  downlink?: number;
  rtt?: number;
  saveData?: boolean;
}

function getQuality(): NetworkQuality {
  if (!navigator.onLine) return "offline";
  const conn = (navigator as Navigator & { connection?: NetworkInfo })
    .connection;
  if (!conn) return "fast"; // assume fast if no info
  if (conn.saveData) return "slow";
  const type = conn.effectiveType;
  if (type === "4g" || type === "wifi") return "fast";
  if (type === "3g") return "medium";
  return "slow"; // 2g, slow-2g
}

/**
 * useNetworkAdaptive v16.0
 * Monitors network quality via Network Information API.
 * Signals Service Worker to adapt caching strategies.
 * On slow connections: more aggressive caching, skip heavy prefetches.
 */
export function useNetworkAdaptive() {
  const qualityRef = useRef<NetworkQuality>("fast");
  const ultimoEnviadoRef = useRef<{
    worker: ServiceWorker;
    quality: NetworkQuality;
  } | null>(null);

  useEffect(() => {
    let ativo = true;
    const sw = navigator.serviceWorker;

    const enviarAoSW = async (regPronto?: ServiceWorkerRegistration) => {
      try {
        if (!ativo) return;
        if (
          qualityRef.current === "fast" &&
          ultimoEnviadoRef.current === null
        ) {
          return;
        }
        let worker = regPronto?.active ?? null;
        if (!worker) {
          const reg = await sw?.getRegistration?.();
          if (!ativo) return;
          worker = reg?.active ?? null;
        }
        if (!worker) return;

        const quality = qualityRef.current;
        const ultimo = ultimoEnviadoRef.current;
        if (quality === "fast" && ultimo === null) return;
        if (ultimo && ultimo.worker === worker && ultimo.quality === quality) {
          return;
        }

        worker.postMessage({ type: "SET_NETWORK_QUALITY", quality });
        ultimoEnviadoRef.current = { worker, quality };
      } catch {
        /* silent */
      }
    };

    const notifySW = (quality: NetworkQuality) => {
      if (qualityRef.current === quality) return;
      qualityRef.current = quality;

      // Signal SW
      void enviarAoSW();

      // Log to forensics
      try {
        const logs = JSON.parse(localStorage.getItem("pwa_forensics") || "[]");
        localStorage.setItem(
          "pwa_forensics",
          JSON.stringify(
            [
              {
                t: new Date().toISOString(),
                m: "Network Quality",
                d: { quality },
              },
              ...logs,
            ].slice(0, 20),
          ),
        );
      } catch {
        /* silent */
      }
    };

    // Initial check
    const inicial = getQuality();
    if (
      qualityRef.current === inicial &&
      inicial !== "fast" &&
      ultimoEnviadoRef.current === null
    ) {
      void enviarAoSW();
    } else {
      notifySW(inicial);
    }

    if (typeof sw?.ready?.then === "function") {
      void sw.ready.then(
        (reg) => {
          if (ativo) void enviarAoSW(reg);
        },
        () => {
          /* silent */
        },
      );
    }

    const handleControllerChange = () => {
      if (ativo) void enviarAoSW();
    };
    if (typeof sw?.addEventListener === "function") {
      sw.addEventListener("controllerchange", handleControllerChange);
    }

    const conn = (
      navigator as Navigator & { connection?: NetworkInfo & EventTarget }
    ).connection;

    const handleChange = () => notifySW(getQuality());
    const handleOnline = () => notifySW(getQuality());
    const handleOffline = () => notifySW("offline");

    conn?.addEventListener("change", handleChange);
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);

    return () => {
      ativo = false;
      if (typeof sw?.removeEventListener === "function") {
        sw.removeEventListener("controllerchange", handleControllerChange);
      }
      conn?.removeEventListener("change", handleChange);
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, []);

  const getCurrentQuality = useCallback(() => qualityRef.current, []);
  const isSlow = useCallback(
    () => qualityRef.current === "slow" || qualityRef.current === "offline",
    [],
  );

  return useMemo(
    () => ({ getQuality: getCurrentQuality, isSlow }),
    [getCurrentQuality, isSlow],
  );
}
