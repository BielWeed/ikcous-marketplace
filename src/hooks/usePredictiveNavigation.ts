import { useEffect, useRef } from "react";
import { usePrefetchOnHover } from "./usePrefetchOnHover";

function serviceWorkerControlando(): boolean {
  try {
    return (
      typeof navigator !== "undefined" &&
      navigator.serviceWorker?.controller != null
    );
  } catch {
    return false;
  }
}

/**
 * usePredictiveNavigation
 * Camada 2 da v21.0 ZENITH.
 * Otimizado para SPA: Pré-carrega os chunks dos componentes React em vez
 * de tentar pré-renderizar documentos HTML inexistentes.
 */
export function usePredictiveNavigation(currentView: string) {
  const { prefetchView } = usePrefetchOnHover();
  const viewInicialRef = useRef(currentView);
  const jaNavegouRef = useRef(false);

  useEffect(() => {
    if (currentView !== viewInicialRef.current) {
      jaNavegouRef.current = true;
    }

    let predictions: string[] = [];

    if (currentView === "home") {
      // T51-02: na 1ª visita sem SW controlador, evita baixar chunks fora do
      // núcleo ("cart", "favorites") só por abrir a vitrine. Mantém
      // "product-detail" (já no núcleo) e libera ["cart", "favorites"] quando
      // o SW já controla a página ou em navegações seguintes da sessão.
      predictions =
        serviceWorkerControlando() || jaNavegouRef.current
          ? ["cart", "favorites", "product-detail"]
          : ["product-detail"];
    } else if (currentView === "product-detail") {
      predictions = ["cart", "checkout"];
    } else if (currentView === "cart") {
      predictions = ["checkout"];
    } else if (currentView === "admin-dashboard" || currentView === "admin") {
      predictions = [
        "admin-orders",
        "admin-products",
        "admin-customers",
        "admin-settings",
      ];
    } else if (currentView === "admin-products") {
      predictions = ["admin-product-form", "admin-dashboard"];
    } else if (currentView === "admin-customers") {
      predictions = [
        "admin-user-detail",
        "admin-dashboard",
        "admin-whatsapp-config",
      ];
    } else if (currentView === "admin-orders") {
      predictions = ["admin-dashboard"];
    } else if (currentView === "admin-settings") {
      predictions = [
        "admin-coupons",
        "admin-banners",
        "admin-carousels",
        "admin-app-color",
        "admin-free-shipping-card",
        "admin-dashboard",
      ];
    }

    if (predictions.length > 0) {
      // Pequeno delay para não competir com recursos vitais da rota atual
      const timer = setTimeout(() => {
        predictions.forEach((view) => {
          prefetchView(view);
        });
      }, 2000);
      return () => clearTimeout(timer);
    }
  }, [currentView, prefetchView]);

  return { updateSpeculationRules: () => {} };
}
