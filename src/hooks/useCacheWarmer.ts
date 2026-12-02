import { DataVault } from "@/lib/dataVault";
import { miniaturaDaSugestao } from "@/lib/imageUrl";
import { miniaturaDeCompra } from "@/lib/miniatura-de-compra";
import { conexaoDoNavegador, redeLenta } from "@/lib/rede-lenta";
import { useEffect } from "react";

const IDLE_TIMEOUT = 2000; // ms before starting warm

const CRITICAL_URLS = ["/"];

/**
 * useCacheWarmer v15.0
 * Pre-warms critical routes using requestIdleCallback when browser is idle.
 * Signals the SW to add them to the 'warmed-routes' cache.
 */
export function useCacheWarmer() {
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;

    const warmCache = async () => {
      try {
        const reg = await navigator.serviceWorker.getRegistration();
        if (!reg?.active) return;

        // Laudo do sócio r2 (Frente 1, 08/09/2026) + revisão Opus do PR: nada
        // RENDERIZA banner nem a foto 2..N de um produto no endereço original —
        // quem os mostra (BannerCarousel via LazyImage, galeria do ProductView)
        // pede a versão TRANSFORMADA (imageUrl.ts), que a gaveta do service
        // worker não casa por endereço exato (sw.ts:176). O único pedido cru de
        // banner é o preCarregarFotoDoTopo (banners-da-vitrine.ts), que passa pelo SW e
        // se auto-serve na gaveta — aquecê-lo aqui era um no-op. Só a 1ª foto
        // de cada produto tem consumidor no endereço que se aquece: a MINIATURA
        // das telas de compra (CartItemsList, OrderList, ShippingProgress, via
        // `miniaturaDeCompra`) e a MINIATURA da sugestão da busca (SearchBar,
        // via `miniaturaDaSugestao` — a mesma string que ela renderiza).
        // A ORIGINAL grande NÃO se aquece (02/12/2026): depois da pirâmide de
        // miniaturas, carrinho, pedidos, frete, busca, checkout e ofertas
        // pedem cópia reduzida, e baixar a original de 15 produtos custava
        // ~2,7 MB por aparelho novo. Foto sem cópia reduzida (antiga, sem
        // marca, em loja que não redimensiona) tem a miniatura IGUAL à
        // original: ela continua aquecida, uma vez só, porque é o que a tela
        // pede de fato.
        const vault = await DataVault.init();

        const products = await vault.getAll<any>("products");
        const productUrls = [
          ...new Set(
            products
              .slice(0, 15) // Limitar aos primeiros 15 produtos
              .map((p) => p.images?.[0] || p.imagem_url)
              .filter((url) => typeof url === "string" && url.trim() !== "")
              .flatMap((url: string) => [
                miniaturaDaSugestao(url),
                miniaturaDeCompra(url),
              ]),
          ),
        ];

        // Laudo 0109 (C5): guarda de rede lenta — o mesmo critério do
        // usePrefetchOnHover. Em 2G/slow-2g ou com economia de dados ligada,
        // aquece SÓ as rotas críticas; a 1ª foto de cada um dos 15 produtos
        // fica para uma rede que aguenta.
        const pularImagens = redeLenta(conexaoDoNavegador());

        // Collect critical routes and images
        const urls = pularImagens
          ? [...CRITICAL_URLS]
          : [...CRITICAL_URLS, ...productUrls];

        reg.active.postMessage({ type: "WARM_CACHE", urls });

        // Also cache directly from client side as fallback for critical routes
        const cache = await caches.open("warmed-routes");
        // Plano "primeira visita leve" (T12): cada pedido ao endereço da loja
        // conta na cota mensal da Vercel, e buscar `/` com `cache: "reload"`
        // a CADA abertura gastava um pedido só para regravar o que já estava
        // aqui. Só busca a rota que falta na gaveta. Ela não envelhece entre
        // versões: o `activate` do SW apaga "warmed-routes" (sw.ts,
        // `purgarCachesAntigos`), então versão nova busca uma vez de novo.
        // Falha ao ler a gaveta cai no comportamento antigo (busca).
        const faltando = (
          await Promise.all(
            CRITICAL_URLS.map((url) =>
              // Promise.resolve().then: erro síncrono de match também cai na busca.
              Promise.resolve()
                .then(() => cache.match(url))
                .then((guardada) => (guardada ? null : url))
                .catch(() => url),
            ),
          )
        ).filter((url): url is string => url !== null);
        await Promise.all(
          faltando.map((url) => {
            try {
              const parsedUrl = new URL(url, window.location.origin);
              if (parsedUrl.origin !== window.location.origin) {
                console.warn(
                  "[CacheWarmer] Blocked external URL warming:",
                  url,
                );
                return Promise.resolve();
              }
              return fetch(parsedUrl.toString(), { cache: "reload" })
                .then((res) => {
                  if (res.ok) cache.put(url, res);
                })
                .catch(() => null);
            } catch (e) {
              console.error("[CacheWarmer] Invalid URL:", url, e);
              return Promise.resolve();
            }
          }),
        );

        // Log to forensics
        const logs = JSON.parse(localStorage.getItem("pwa_forensics") || "[]");
        localStorage.setItem(
          "pwa_forensics",
          JSON.stringify(
            [
              { t: new Date().toISOString(), m: "Cache Warmed", d: { urls } },
              ...logs,
            ].slice(0, 20),
          ),
        );
      } catch (e) {
        console.warn("[CacheWarmer] Failed:", e);
      }
    };

    // Use requestIdleCallback if available, fallback to setTimeout
    let idleId: number | ReturnType<typeof setTimeout> | null = null;

    if ("requestIdleCallback" in window) {
      idleId = window.requestIdleCallback(warmCache, { timeout: 5000 });
    } else {
      idleId = setTimeout(warmCache, IDLE_TIMEOUT);
    }

    return () => {
      if (idleId === null) return;
      if ("cancelIdleCallback" in window) {
        window.cancelIdleCallback(idleId as number);
      } else {
        clearTimeout(idleId as ReturnType<typeof setTimeout>);
      }
    };
  }, []);
}
