/**
 * Atalho do ícone (Carrinho, Favoritos) com o app instalado JÁ ABERTO.
 *
 * O manifesto declara `launch_handler: focus-existing` (de propósito: tocar no
 * ícone não pode fazer a lojista perder o estado da tela). Nesse modo o
 * navegador NÃO abre a URL do atalho: só traz a janela para a frente e entrega
 * o destino pela fila `launchQueue`. Sem consumidor, o atalho escolhido não
 * fazia nada. Com o app fechado a URL abre direto, o que escondia o defeito.
 *
 * Aqui o app consome a fila uma vez, no boot, e decide:
 * - sem `launchQueue` (Safari, Firefox): nada;
 * - destino malformado, de outra origem ou que o roteador não conhece: ignora;
 * - abertura normal pelo ícone (`start_url`): ignora, a página não muda;
 * - o app já está nessa tela: ignora (abertura a frio já caiu no endereço);
 * - o resto: navega pelo roteador do app (`navegar`), sem recarregar a página.
 *
 * O nome da tela sai do caminho do mesmo jeito que o `syncWithUrl` do App.tsx
 * lê o endereço (minúsculas, sem barra final, `admin/x` vira `admin-x`).
 */
import { TELAS_COM_ID_NA_URL, TELAS_DE_ENTRADA } from "@/config/rotas";
import type { View } from "@/types";

/**
 * Mesmo valor de `start_url` em `src/config/manifestoBase.ts`
 * (tests/front/atalho-do-icone-com-o-app-ja-aberto.test.ts prende os dois).
 * Não importamos o manifesto: ele carregaria os atalhos inteiros no bundle.
 */
export const START_URL_DO_ICONE = "/?source=pwa";

interface ParametrosDeAbertura {
  targetURL?: string;
}

interface FilaDeAbertura {
  setConsumer: (consumidor: (params: ParametrosDeAbertura) => void) => void;
}

export interface OpcoesDeNavegacaoDoAtalho {
  readonly category?: string;
}

interface OpcoesDoConsumidor {
  navegar: (
    view: View,
    id?: string,
    opcoes?: OpcoesDeNavegacaoDoAtalho,
  ) => void;
}

interface DestinoDoAtalho {
  readonly tela: View;
  readonly id?: string;
  readonly category?: string;
}

function telaDoCaminho(pathname: string): View | null {
  let caminho = (pathname.slice(1) || "home").toLowerCase();
  caminho = caminho.replace(/\/$/, "");
  if (caminho.startsWith("admin/"))
    caminho = caminho.replace("admin/", "admin-");
  if (!caminho) caminho = "home";
  return (TELAS_DE_ENTRADA as readonly string[]).includes(caminho)
    ? (caminho as View)
    : null;
}

function idDaBusca(
  tela: View | null,
  params: URLSearchParams,
): string | undefined {
  if (tela === null || !TELAS_COM_ID_NA_URL.has(tela)) return undefined;
  return params.get("id") || undefined;
}

function categoriaDaBusca(
  tela: View | null,
  params: URLSearchParams,
): string | undefined {
  if (tela !== "home") return undefined;
  const valor = params.get("category");
  if (!valor || valor === "Todas") return undefined;
  return valor;
}

/** Destino para onde o link/atalho aponta, ou `null` quando não há o que fazer. */
function destinoDoAtalho(targetURL: unknown): DestinoDoAtalho | null {
  if (typeof targetURL !== "string" || targetURL === "") return null;
  let destino: URL;
  try {
    destino = new URL(targetURL, globalThis.location.origin);
  } catch {
    return null;
  }
  if (destino.origin !== globalThis.location.origin) return null;
  if (destino.pathname + destino.search === START_URL_DO_ICONE) return null;

  const tela = telaDoCaminho(destino.pathname);
  if (tela === null) return null;

  const id = idDaBusca(tela, destino.searchParams);
  const category = categoriaDaBusca(tela, destino.searchParams);

  const telaAtual = telaDoCaminho(globalThis.location.pathname);
  const paramsAtuais = new URLSearchParams(globalThis.location.search);
  const idAtual = idDaBusca(telaAtual, paramsAtuais);
  const categoryAtual = categoriaDaBusca(telaAtual, paramsAtuais);

  if (tela === telaAtual && id === idAtual && category === categoryAtual) {
    return null;
  }

  // Ao abrir a Home sem categoria específica (`/` ou `/?category=Todas`),
  // informa `"Todas"` explicitamente para limpar um filtro guardado na vitrine
  // (inclusive quando a cliente vem de outra tela como `/cart`).
  const categoriaParaNavegar =
    tela === "home" ? (category ?? "Todas") : undefined;

  return { tela, id, category: categoriaParaNavegar };
}

/** Devolve a função que desliga o consumidor (a fila não tem "remover"). */
export function instalarConsumidorDoAtalhoDoIcone({
  navegar,
}: OpcoesDoConsumidor): () => void {
  const fila = (globalThis as { launchQueue?: FilaDeAbertura }).launchQueue;
  if (typeof fila?.setConsumer !== "function") return () => {};

  let ativo = true;
  fila.setConsumer((params) => {
    if (!ativo) return;
    const destino = destinoDoAtalho(params?.targetURL);
    if (destino === null) return;
    try {
      if (destino.category !== undefined) {
        navegar(destino.tela, destino.id, { category: destino.category });
      } else if (destino.id !== undefined) {
        navegar(destino.tela, destino.id);
      } else {
        navegar(destino.tela);
      }
    } catch (err) {
      console.error("[AtalhoDoIcone] Falha ao abrir a tela do atalho:", err);
    }
  });
  return () => {
    ativo = false;
  };
}
