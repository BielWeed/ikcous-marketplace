import { useAuth } from "@/hooks/useAuth";
import { useLeaderElection } from "@/hooks/useLeaderElection";
import { useLocalStorage } from "@/hooks/useLocalStorage";
import { useProducts } from "@/hooks/useProducts";
import { criarCanalDeAbas } from "@/lib/canal-de-abas";
import {
  aguardarComPrazo,
  ehConexaoCaiuSemResposta,
  ehConsultaSemResposta,
  erroDeConsultaSemResposta,
} from "@/lib/prazo-da-requisicao";
import {
  abrirAposSaidaDoCanal,
  registrarSaidaDoCanal,
} from "@/lib/realtime-saidas";
import { criarReligadorDaFila } from "@/lib/religar-fila-offline";
import { sessaoAindaEhDoDono } from "@/lib/sessao-ainda-e-do-dono";
import { supabase } from "@/lib/supabase";
import type { Product } from "@/types";
import React, {
  createContext,
  useState,
  useEffect,
  useCallback,
  useRef,
} from "react";
import { toast } from "sonner";

const FAVORITES_KEY = "ikcous_favorites";
const PRAZO_DA_LEITURA_MS = 15_000;
const PRAZO_DA_GRAVACAO_MS = 20_000;
const TAMANHO_LOTE_UPSERT_FAVORITOS = 100;
const DEBOUNCE_REALTIME_FAVORITOS_MS = 300;
const MENSAGEM_REDE_OU_TIMEOUT =
  /\b(timeout|timed?\s*out|network|failed to fetch|load failed|networkerror|econnreset|econnrefused|enotfound|etimedout|sem rede|rede caiu)\b/i;
const CODIGOS_SEM_FALLBACK = new Set([
  "57014",
  "53300",
  "53400",
  "PGRST000",
  "PGRST001",
  "PGRST002",
  "PGRST003",
  "PGRST301",
  "42501",
]);

function naoDeveFazerFallbackItemAItem(
  erro: unknown,
  status?: number,
): boolean {
  if (
    typeof status === "number" &&
    (status >= 500 || status === 429 || status === 401 || status === 403)
  ) {
    return true;
  }
  if (ehConsultaSemResposta(erro) || ehConexaoCaiuSemResposta(erro)) {
    return true;
  }
  if (typeof erro !== "object" || erro === null) return false;
  const {
    code,
    name,
    message,
    status: statusInterno,
  } = erro as {
    code?: unknown;
    name?: unknown;
    message?: unknown;
    status?: unknown;
  };
  if (
    typeof statusInterno === "number" &&
    (statusInterno >= 500 ||
      statusInterno === 429 ||
      statusInterno === 401 ||
      statusInterno === 403)
  ) {
    return true;
  }
  if (name === "AbortError") return true;
  if (
    typeof code === "string" &&
    CODIGOS_SEM_FALLBACK.has(code.toUpperCase())
  ) {
    return true;
  }
  return typeof message === "string" && MENSAGEM_REDE_OU_TIMEOUT.test(message);
}

// Limita a espera dentro da fila: a próxima escrita pode seguir mesmo sem
// resposta. A conclusão tardia não executa limpeza de pendências nem rollback.
async function aguardarGravacaoDeFavorito<T>(
  requisicao: PromiseLike<{ error: unknown; data?: T; status?: number }>,
): Promise<{ error: unknown; data?: T; status?: number }> {
  try {
    return await aguardarComPrazo(
      Promise.resolve(requisicao),
      PRAZO_DA_GRAVACAO_MS,
      erroDeConsultaSemResposta,
    );
  } catch (error) {
    return { error };
  }
}

// Achado 2 da revisão de contexto limpo (26/08/2026) — a chave anônima
// (FAVORITES_KEY) estava guardando DUAS coisas diferentes: (a) o favorito
// de um visitante sem conta, do aparelho, sem dono; e (b) a sincronização
// pendente de um usuário IDENTIFICADO que falhou ao subir. Num aparelho
// compartilhado (balcão da loja, tablet de casa), isso vazava o que o
// usuário A favoritou para o próximo visitante B, porque os dois liam a
// MESMA chave. A correção separa: o que falha ao gravar vai para uma
// chave POR USUÁRIO, nunca de volta para o balde anônimo.
//
// ⚠️ Nota para quem mexer em limpeza de dado pessoal no logout
// (`AuthContext.tsx`, a varredura por prefixo perto de `isCriticalTransition`):
// a chave que esta função gera (`ikcous_favorites_pendentes:<uuid>`) fica DE
// PROPÓSITO fora dessa varredura. Ela é uma escrita PENDENTE — apagá-la no
// logout perderia, para sempre, um favorito que só existe ali porque a rede
// falhou. Se um dia a varredura de aparelho compartilhado passar a incluir
// esse prefixo, o vazamento entre contas que este arquivo inteiro existe
// para evitar volta a acontecer, por outro caminho.
function getPendingFavoritesKey(userId: string): string {
  return `ikcous_favorites_pendentes:${userId}`;
}

function lerFavoritosPendentes(userId: string): Product[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(getPendingFavoritesKey(userId));
    const lista: unknown = raw ? JSON.parse(raw) : null;
    if (!Array.isArray(lista)) return [];
    return lista.filter(
      (entrada: unknown): entrada is Product =>
        typeof entrada !== "string" && entradaLocalValida(entrada),
    );
  } catch (err) {
    console.error("Failed to read pending favorites", err);
    return [];
  }
}

// Devolve `true` só se o disco aceitou a gravação. O login depende disso para
// decidir se pode apagar o balde do visitante (aparelho com o armazenamento no
// limite recusa o `setItem`, e a fila guarda o Product inteiro).
function gravarFavoritosPendentes(userId: string, items: Product[]): boolean {
  if (typeof window === "undefined") return true;
  try {
    if (items.length === 0) {
      localStorage.removeItem(getPendingFavoritesKey(userId));
    } else {
      localStorage.setItem(
        getPendingFavoritesKey(userId),
        JSON.stringify(items),
      );
    }
    return true;
  } catch (err) {
    console.error("Failed to write pending favorites", err);
    return false;
  }
}

// Fila só de ids: a gravação no servidor usa apenas `product_id`, então o
// retrato do Product (preço, fotos...) é peso morto na fila — e é ele que faz a
// gravação estourar o armazenamento de um aparelho quase cheio.
function soOsIds(items: Product[]): Product[] {
  return items.map((p) => ({ id: p.id }) as unknown as Product);
}

// Write-ahead do login: guarda `candidatos` na fila da conta e diz se
// conseguiu. Tenta o retrato completo, depois só os ids; por último, TROCA o
// balde do visitante pela fila de ids (o balde também é só de ids, então o que
// ele ocupa é o que a fila precisa) — tudo síncrono, sem janela em que a aba
// possa morrer entre as duas escritas. Se nada couber, restaura o balde.
function guardarFilaDoLogin(
  userId: string,
  candidatos: Product[],
  haBalde: boolean,
): boolean {
  if (gravarFavoritosPendentes(userId, candidatos)) return true;
  const ids = soOsIds(candidatos);
  if (gravarFavoritosPendentes(userId, ids)) return true;
  if (!haBalde || typeof window === "undefined") return false;
  let baldeAnterior: string | null = null;
  try {
    baldeAnterior = localStorage.getItem(FAVORITES_KEY);
    localStorage.removeItem(FAVORITES_KEY);
  } catch {
    return false;
  }
  if (gravarFavoritosPendentes(userId, ids)) return true;
  try {
    if (baldeAnterior !== null) {
      localStorage.setItem(FAVORITES_KEY, baldeAnterior);
    }
  } catch (err) {
    console.error("Failed to restore anonymous favorites", err);
  }
  return false;
}

// Correção (26/08/2026) — a fila pendente só sabia ENTRAR. `addToFavorites`
// e `removeFromFavorites` nunca a tocavam: um favorito que confirmava (ou
// era removido) por um desses dois caminhos — fora da retentativa — ficava
// "esquecido" em disco, e a próxima retentativa (evento `online`, ou
// simplesmente montar o Provider de novo — o efeito de sync lê a fila em
// TODA montagem, inclusive um F5) o ressuscitava, mesmo depois de a pessoa
// ter removido de propósito.
//
// Este helper faz LEIA-MODIFIQUE-ESCREVA sobre a fila em disco: nunca
// sobrescreve o arquivo inteiro a partir de um retrato antigo (`candidatos`
// capturado antes de um `await`) — isso reintroduziria a corrida que matou
// as rodadas 2 a 4 (ver o comentário grande acima do memo de `favorites`).
// Ele só remove os ids indicados do que estiver em disco NO INSTANTE da
// chamada, então uma retirada concorrente (o usuário removeu enquanto uma
// drenagem de outro caminho estava em voo) nunca é desfeita por uma escrita
// tardia: cada chamador relê o disco fresco, nunca um retrato antigo.
function retirarDaFilaPendentes(userId: string, ids: string[]): Product[] {
  const atual = lerFavoritosPendentes(userId);
  if (ids.length === 0) return atual;
  const restante = atual.filter((p) => !ids.includes(p.id));
  if (restante.length !== atual.length) {
    gravarFavoritosPendentes(userId, restante);
  }
  return restante;
}

// Intervalo mínimo entre duas leituras disparadas pelo "voltar ao app": quem
// alterna de aba/app em rajada não vira rajada de consultas (mesmo padrão do
// carrinho e da loja).
const INTERVALO_MIN_RELEITURA_VISIVEL_MS = 5_000;

// A lista de quem tem conta segue a ordem em que a pessoa SALVOU (a tela
// promete isso em "Ordem original"). Ordenação estável: empate ou linha sem
// `created_at` mantém a ordem em que o servidor respondeu.
function ordenarPorQuandoFoiSalvo<T extends { created_at?: string | null }>(
  linhas: readonly T[],
): T[] {
  return [...linhas].sort((a, b) => {
    const ta = a.created_at ? Date.parse(a.created_at) : Number.NaN;
    const tb = b.created_at ? Date.parse(b.created_at) : Number.NaN;
    if (Number.isNaN(ta) || Number.isNaN(tb)) return 0;
    return ta - tb;
  });
}

function mesclarSemDuplicar(listas: Product[][]): Product[] {
  const mapa = new Map<string, Product>();
  for (const lista of listas) {
    for (const p of lista) mapa.set(p.id, p);
  }
  return Array.from(mapa.values());
}

// FavoritesContext-535 — a chave anônima ("ikcous_favorites", balde do
// visitante SEM conta) guardava o `Product` INTEIRO, congelado no instante
// do toque no coração: preço e estoque nunca eram revalidados contra o
// catálogo (diferente do cliente logado, que sempre filtra `allProducts`
// vivo pelos ids confirmados — ver o memo de `favorites` abaixo). A partir
// desta correção a chave guarda só o ID; uma entrada ainda pode chegar como
// `Product` inteiro num aparelho que favoritou ANTES desta correção — a
// migração (efeito logo abaixo, no Provider) resolve isso UMA vez.
type EntradaFavoritoLocal = string | Product;

// Quanto tempo o aviso de remoção oferece "Desfazer" (mesmo tempo do carrinho).
const DURACAO_DO_DESFAZER_MS = 6_000;

function idDaEntradaLocal(entrada: EntradaFavoritoLocal): string {
  return typeof entrada === "string" ? entrada : entrada.id;
}

// A chave anônima é lida do disco como ele estiver (versão velha, edição à
// mão) e a recuperação do app a preserva (prefixo `ikcous_`): uma entrada
// `null`, número ou objeto sem `id` fazia `idDaEntradaLocal` lançar dentro do
// provedor que envolve a loja inteira. Só vale string não vazia ou objeto com
// `id` string não vazio; o resto é descartado sem lançar.
function entradaLocalValida(entrada: unknown): entrada is EntradaFavoritoLocal {
  if (typeof entrada === "string") return entrada !== "";
  if (typeof entrada !== "object" || entrada === null) return false;
  const id = (entrada as { id?: unknown }).id;
  return typeof id === "string" && id !== "";
}

function normalizarEntradasLocais(lista: unknown): EntradaFavoritoLocal[] {
  return Array.isArray(lista) ? lista.filter(entradaLocalValida) : [];
}

interface FavoritesContextType {
  favorites: Product[];
  toggleFavorite: (product: Product) => void;
  isFavorite: (productId: string) => boolean;
  loading: boolean;
  // Falha de fetch ≠ lista vazia: sem este estado, a tela de Favoritos
  // dizia "sua lista tá tão vazia" para uma lista que a consulta não
  // conseguiu trazer — e o refresh dá à cliente o tentar de novo.
  erro: string | null;
  refresh: () => void;
  // Redesenho subtrativo (26/08/2026, revisão de contexto limpo) — quantos
  // favoritos estão retidos na fila write-ahead esperando a rede voltar.
  // Este número NUNCA soma à contagem de favoritos confirmados
  // (`favorites.length`) e não descreve itens tocáveis: é só o material
  // para uma linha informativa ("N favoritos ainda estão sendo salvos") em
  // quem consumir este contexto. Ver o comentário grande abaixo, antes do
  // memo de `favorites`, sobre por que os pendentes pararam de entrar nele.
  pendingCount: number;
  // Tenta gravar AGORA a fila retida (o mesmo caminho do evento `online`).
  // Existe para o botão "Tentar agora" da tela de Favoritos: falha do servidor
  // com a rede de pé nunca dispara `online`. Resolve quando a tentativa acabou.
  retentarPendentes: (opcoes?: { avisarFalha?: boolean }) => Promise<void>;
  limparIndisponiveis: () => Promise<void>;
  // Favoritos cujo produto não aparece na lista (pausado ou
  // fora do catálogo). Só conta com catálogo confirmado pela rede, sem erro —
  // antes disso "ausente" pode ser só atraso ou cópia velha. A tela usa para avisar em vez de
  // fingir que a pessoa nunca favoritou nada.
  favoritosIndisponiveis: number;
  // Quantos favoritos estão guardados (ids da conta ou do aparelho), com ou
  // sem produto à venda. Só para a tela não afirmar "você ainda não tem
  // favoritos" quando o catálogo vazio não confirma nada; não decide limpeza.
  favoritosSalvos: number;
}

export const FavoritesContext = createContext<FavoritesContextType | undefined>(
  undefined,
);

export function FavoritesProvider({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  const { user } = useAuth();
  const userId = user?.id;
  const { isLeader } = useLeaderElection();
  const {
    products: allProducts,
    loading: carregandoCatalogo,
    catalogoDaRedeAplicado,
    catalogoErro,
  } = useProducts();
  // O StoreContext também confirma uma resposta vazia pela rede. Para o
  // visitante isso basta; quem tem conta mantém a regra de limpeza anterior.
  const catalogoConfirmado =
    catalogoDaRedeAplicado &&
    !catalogoErro &&
    !carregandoCatalogo &&
    (!user || allProducts.length > 0);
  // Tipado como "pode ser string OU Product" (ver `EntradaFavoritoLocal`
  // acima) porque o primeiro render lê o disco como ele estiver — um
  // aparelho antigo ainda tem o `Product` inteiro aqui, e a migração
  // (efeito abaixo) só tem chance de agir DEPOIS desse primeiro render.
  // `entreAbas`: o visitante pode ter duas abas abertas; sem isso uma apaga o
  // favorito da outra, e o login subiria para a conta o que o aparelho já
  // não tem (o login lê esta lista, que o evento `storage` mantém em dia).
  const [favoritosGuardados, setFavoritosGuardados] = useLocalStorage<
    EntradaFavoritoLocal[]
  >(FAVORITES_KEY, [], { entreAbas: true });
  // O que o disco trouxe passa pelo filtro ANTES de qualquer uso (ver
  // `entradaLocalValida`); o setter normaliza o `prev` pelo mesmo motivo, e a
  // primeira gravação já deixa o disco limpo.
  const localFavoritesRaw = React.useMemo(
    () => normalizarEntradasLocais(favoritosGuardados),
    [favoritosGuardados],
  );
  const setLocalFavoritesRaw = useCallback(
    (
      valor:
        | EntradaFavoritoLocal[]
        | ((prev: EntradaFavoritoLocal[]) => EntradaFavoritoLocal[]),
    ) =>
      setFavoritosGuardados((prev) =>
        valor instanceof Function
          ? valor(normalizarEntradasLocais(prev))
          : valor,
      ),
    [setFavoritosGuardados],
  );
  // Cache EM MEMÓRIA (nunca em disco — o disco só guarda id, de propósito)
  // do último retrato conhecido de cada favorito do visitante. Só cobre a
  // ausência enquanto o catálogo não estiver confirmado; o dado vivo sempre
  // tem prioridade.
  const snapshotsSemCatalogoRef = useRef<Map<string, Product>>(new Map());
  const [dbFavoriteIds, setDbFavoriteIds] = useState<string[]>([]);
  // Escrita pendente de um usuário IDENTIFICADO que falhou ao sincronizar
  // — chave por usuário, nunca a chave anônima (ver getPendingFavoritesKey
  // acima). Inicializa direto do localStorage para não piscar `pendingCount`
  // errado no primeiro render de quem já tinha pendência de uma sessão
  // anterior. Esta fila é só um BUFFER DE RETENTATIVA: ela não entra em
  // `favorites`, `isFavorite` nem `toggleFavorite` (ver o comentário grande
  // mais abaixo) — só alimenta `pendingCount`.
  const [pendingFavorites, setPendingFavorites] = useState<Product[]>(() =>
    user ? lerFavoritosPendentes(user.id) : [],
  );
  const [loading, setLoading] = useState(true);
  const [erro, setErro] = useState<string | null>(null);
  // Detecta troca de conta SEM passar por `null` (AuthContext.tsx:579-583,
  // `isCriticalTransition`) — é o gatilho real do vazamento entre A e B: sem
  // isto, o efeito de sync abaixo só sabe que `user` MUDOU, nunca se o
  // usuário anterior era outra pessoa (troca) ou ninguém (login normal).
  const previousUserIdRef = useRef<string | null>(user?.id ?? null);

  // Forma normalizada (só ids) de `localFavoritesRaw`, usada em todo lugar
  // que só precisa SABER QUAL produto está favoritado (memo de `favorites`,
  // `isFavorite`, `toggleFavorite`) — nenhum deles decide nada a partir do
  // retrato antigo que uma entrada no formato anterior possa carregar.
  const localFavoriteIds = React.useMemo(
    () => localFavoritesRaw.map(idDaEntradaLocal),
    [localFavoritesRaw],
  );

  // Migração (FavoritesContext-535): um aparelho que favoritou ANTES desta
  // correção tem o `Product` inteiro gravado sob `FAVORITES_KEY`. Só roda
  // para o VISITANTE (`!user`) — é o único dono legítimo desta chave; se a
  // pessoa já está logada, o efeito de sync abaixo já resolve cada entrada
  // (formato antigo ou novo) para o servidor e zera o balde de qualquer
  // jeito, então não há necessidade de migrar aqui, e rodar mesmo assim só
  // criaria uma corrida gratuita com aquele efeito.
  //
  // Guarda o retrato de cada entrada antiga no cache de fallback ANTES de
  // regravar a chave só com ids — depois desta linha, o retrato original só
  // existe em memória (ver `snapshotsSemCatalogoRef` acima).
  useEffect(() => {
    if (user) return;
    const temFormatoAntigo = localFavoritesRaw.some(
      (entrada): entrada is Product => typeof entrada !== "string",
    );
    if (!temFormatoAntigo) return;
    for (const entrada of localFavoritesRaw) {
      if (typeof entrada !== "string") {
        snapshotsSemCatalogoRef.current.set(entrada.id, entrada);
      }
    }
    setLocalFavoritesRaw((prev) => prev.map(idDaEntradaLocal));
  }, [user, localFavoritesRaw, setLocalFavoritesRaw]);

  // Varredura 12/10/2026 — a resposta do `select` de A podia chegar DEPOIS da
  // troca direta A->B e gravar os favoritos de A em `dbFavoriteIds` de B.
  // Cada consulta pega um número de rodada e, ao voltar, só grava se ainda é a
  // mais nova E se o usuário atual continua o mesmo que a disparou.
  const rodadaRef = useRef(0);
  // Quando a última leitura começou (qualquer origem): o "voltar ao app" não
  // relê se ela foi há menos de `INTERVALO_MIN_RELEITURA_VISIVEL_MS`.
  const ultimaLeituraEmRef = useRef(0);
  // Leitura que voltou vazia sem a sessão da dona: o religador espera o aviso
  // de sessão renovada DESTA conta e relê uma vez. Só ouve depois de uma
  // recusa -- o SIGNED_IN reanunciado a cada volta ao app não vira leitura
  // extra por cima da releitura ao voltar.
  const religadorDaLeituraRef = useRef<{
    dono: string;
    religador: ReturnType<typeof criarReligadorDaFila>;
  } | null>(null);
  // Leituras anteriores ou durante uma gravação podem trazer um retrato velho.
  // O controle pertence à sessão: terminar uma escrita de A não invalida B.
  const gravacoesRef = useRef({
    pendentes: 0,
    ultimaLeitura: 0,
    reconsultar: false,
  });
  const usuarioAtualIdRef = useRef<string | null>(user?.id ?? null);
  useEffect(() => {
    const userId = user?.id ?? null;
    if (usuarioAtualIdRef.current !== userId) {
      gravacoesRef.current = {
        pendentes: 0,
        ultimaLeitura: 0,
        reconsultar: false,
      };
    }
    usuarioAtualIdRef.current = userId;
  }, [user]);

  const fetchDbFavorites = useCallback(
    async function consultarFavoritos(mostrarCarregamento = false) {
      if (!userId || usuarioAtualIdRef.current !== userId) return;
      if (mostrarCarregamento) setLoading(true);
      const rodada = ++rodadaRef.current;
      ultimaLeituraEmRef.current = Date.now();
      const donoDaRodada = userId;
      const gravacoes = gravacoesRef.current;
      gravacoes.ultimaLeitura = rodada;
      const ehVelha = () => {
        if (
          usuarioAtualIdRef.current !== donoDaRodada ||
          gravacoes !== gravacoesRef.current ||
          rodada !== gravacoes.ultimaLeitura
        )
          return true;
        if (rodada !== rodadaRef.current || gravacoes.pendentes > 0) {
          // Só a leitura mais recente pede reposição. As anteriores não criam
          // um ciclo de consultas; se a escrita já terminou, repõe agora.
          gravacoes.reconsultar = true;
          if (gravacoes.pendentes === 0) {
            gravacoes.reconsultar = false;
            void consultarFavoritos();
          }
          return true;
        }
        return false;
      };
      try {
        const { data, error } = await aguardarComPrazo(
          Promise.resolve(
            supabase
              .from("favorites")
              .select("product_id, created_at")
              .eq("user_id", userId),
          ),
          PRAZO_DA_LEITURA_MS,
          erroDeConsultaSemResposta,
        );

        // Vazia sem a sessão da dona (caça 28/11/2026): na janela em que a
        // renovação do token falhou a consulta sai com a chave anônima e a RLS
        // devolve `[]`. Não é "a conta não tem favorito": segue como falha (a
        // lista fica) e relê quando a sessão desta conta voltar.
        const semSessaoDaDona =
          !error &&
          Array.isArray(data) &&
          data.length === 0 &&
          !(await aguardarComPrazo(
            sessaoAindaEhDoDono(donoDaRodada),
            PRAZO_DA_LEITURA_MS,
            erroDeConsultaSemResposta,
          ).catch(() => false));
        if (ehVelha()) return;
        if (error) {
          console.error("Error fetching favorites", error);
          setErro("Não conseguimos carregar seus favoritos.");
        } else if (semSessaoDaDona) {
          console.error("Favorites came back empty without the owner session");
          setErro("Não conseguimos carregar seus favoritos.");
          if (religadorDaLeituraRef.current?.dono === donoDaRodada) {
            religadorDaLeituraRef.current.religador.aoFimDaPassada(true);
          }
        } else if (data) {
          const newIds = ordenarPorQuandoFoiSalvo(data).map(
            (f) => f.product_id,
          );
          setDbFavoriteIds(newIds);
          setErro(null);
          if (religadorDaLeituraRef.current?.dono === donoDaRodada) {
            religadorDaLeituraRef.current.religador.aoFimDaPassada(false);
          }
        }
      } catch (err) {
        if (ehVelha()) return;
        console.error("Fetch favorites failed", err);
        setErro("Não conseguimos carregar seus favoritos.");
      } finally {
        if (
          usuarioAtualIdRef.current === donoDaRodada &&
          gravacoes === gravacoesRef.current &&
          rodada === gravacoes.ultimaLeitura &&
          gravacoes.pendentes === 0
        )
          setLoading(false);
      }
    },
    [userId],
  );

  // Um religador por conta (ver `religadorDaLeituraRef`). A releitura sai fora
  // do aviso: o supabase-js o entrega segurando a própria trava de sessão, e a
  // leitura confere a sessão. Troca de conta e desmonte encerram a espera.
  const fetchDbFavoritesRef = useRef(fetchDbFavorites);
  useEffect(() => {
    fetchDbFavoritesRef.current = fetchDbFavorites;
  });
  useEffect(() => {
    if (!userId) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const religador = criarReligadorDaFila(userId, () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        void fetchDbFavoritesRef.current();
      }, 0);
    });
    religadorDaLeituraRef.current = { dono: userId, religador };
    return () => {
      clearTimeout(timer);
      religador.encerrar();
      if (religadorDaLeituraRef.current?.religador === religador) {
        religadorDaLeituraRef.current = null;
      }
    };
  }, [userId]);

  // Fila serializada de gravações por produto de cada conta: toque do usuário
  // E drenagem da fila pendente passam por ela, para uma gravação em voo nunca
  // terminar depois de outra do mesmo produto e desfazê-la.
  const gravacoesPorProdutoRef = useRef(new Map<string, Promise<unknown>>());
  const enfileirarGravacoes = useCallback(
    async <T,>(
      chaves: readonly string[],
      donoDaConta: string | null,
      gravar: () => PromiseLike<T>,
    ) => {
      const filas = gravacoesPorProdutoRef.current;
      const gravacoes =
        donoDaConta && usuarioAtualIdRef.current === donoDaConta
          ? gravacoesRef.current
          : null;
      if (gravacoes) {
        gravacoes.pendentes++;
        ++rodadaRef.current;
      }
      const anteriores = chaves
        .map((chave) => filas.get(chave))
        .filter((p): p is Promise<unknown> => p !== undefined);
      // Cada produto de cada conta segue a ordem dos toques, inclusive após uma falha.
      const gravacao = (
        anteriores.length > 0
          ? Promise.allSettled(anteriores)
          : Promise.resolve()
      ).then(gravar);
      for (const chave of chaves) {
        filas.set(chave, gravacao);
      }
      try {
        const resultado = await gravacao;
        const ultima = chaves.length === 1 && filas.get(chaves[0]) === gravacao;
        return { resultado, ultima };
      } finally {
        for (const chave of chaves) {
          if (filas.get(chave) === gravacao) filas.delete(chave);
        }
        if (gravacoes && gravacoes === gravacoesRef.current) {
          gravacoes.pendentes--;
          ++rodadaRef.current;
          if (gravacoes.pendentes === 0 && gravacoes.reconsultar) {
            gravacoes.reconsultar = false;
            // Deixa o chamador concluir seu rollback antes de aplicar a releitura.
            void Promise.resolve().then(() => fetchDbFavoritesRef.current());
          }
        }
      }
    },
    [],
  );
  // Último toque explícito da pessoa (`addToFavorites` / `removeFromFavorites`)
  // por produto de cada conta. A drenagem da fila pendente (`enfileirarGravacoes`)
  // continua serializada na mesma fila `gravacoesPorProdutoRef`, mas não entra
  // aqui: uma retentativa em segundo plano enfileirada atrás de um remover vai
  // desistir pelo contador `remocoesConcluidasRef` e não pode fazer o remover
  // achar que a pessoa re-adicionou o produto.
  const ultimoToquePorProdutoRef = useRef(new Map<string, symbol>());
  const enfileirarGravacao = useCallback(
    async <T,>(chave: string, gravar: () => PromiseLike<T>) => {
      const toque = Symbol();
      ultimoToquePorProdutoRef.current.set(chave, toque);
      try {
        const { resultado } = await enfileirarGravacoes(
          [chave],
          user?.id ?? null,
          gravar,
        );
        const ultima = ultimoToquePorProdutoRef.current.get(chave) === toque;
        return { resultado, ultima };
      } finally {
        if (ultimoToquePorProdutoRef.current.get(chave) === toque) {
          ultimoToquePorProdutoRef.current.delete(chave);
        }
      }
    },
    [user?.id, enfileirarGravacoes],
  );
  // Quantas remoções JÁ CONCLUÍDAS (com sucesso) cada produto de cada conta
  // teve. A drenagem anota o número ao entrar na fila e, quando chega a vez
  // dela, desiste do upsert se o número mudou: uma remoção terminou no meio
  // tempo e repor o favorito desfaria o que a pessoa pediu.
  const remocoesConcluidasRef = useRef(new Map<string, number>());

  // Tenta gravar `candidatos` no servidor para `userId`, grava o que
  // falhar na fila PENDENTE daquele usuário (nunca no balde anônimo) e
  // atualiza o estado em memória. Usada tanto no login (mesclando o balde
  // anônimo com uma pendência que já existia) quanto na retentativa.
  //
  // Redesenho subtrativo (26/08/2026) — esta função tinha uma segunda
  // responsabilidade: desfazer, com um DELETE compensatório, um upsert que
  // aterrissasse DEPOIS que a pessoa já tivesse cancelado o mesmo produto
  // pendente (via um `Set` de marcas, `canceladosRef`, checado aqui dentro
  // depois do `await`). Essa marca não distinguia DE QUEM era o
  // cancelamento — era um `Set<productId>` só, vivo pelo tempo de vida do
  // Provider inteiro, nunca esvaziado na troca de conta. Se o produto p1
  // fosse cancelado enquanto o upsert de A ainda estava em voo, e DEPOIS —
  // antes desse upsert resolver — outra conta B (mesmo aparelho, sem
  // logout) sincronizasse com sucesso o MESMO product_id p1 (coincidência
  // de catálogo, não de dono), o sucesso de B também consumia a marca
  // deixada por A e disparava um DELETE usando o `userId` de B — apagando
  // o favorito de B por uma ação que nunca foi dele. Esse mecanismo saiu
  // inteiro: a razão de existir dele (permitir cancelar um favorito ainda
  // pendente) também saiu — ver o comentário grande antes do memo de
  // `favorites` sobre por que pendente deixou de ser tocável.
  const tentarSincronizarComServidor = useCallback(
    async (userId: string, candidatos: Product[]) => {
      if (candidatos.length === 0) {
        gravarFavoritosPendentes(userId, []);
        setPendingFavorites([]);
        return {
          total: 0,
          sincronizados: 0,
          naoSincronizadosIds: [] as string[],
        };
      }

      // O cliente do Supabase não rejeita a promessa em falha
      // (shouldThrowOnError=false por padrão), então o `{ error }` do lote
      // (e do fallback, quando aplicável) precisa ser lido explicitamente.
      // Deduplica preservando a ordem e captura as remoções antes de esperar:
      // retirar um item durante a espera cancela sua sincronização.
      const vistos = new Set<string>();
      const fila: Array<{
        produto: Product;
        chave: string;
        remocoesAntes: number;
      }> = [];
      for (const p of candidatos) {
        if (vistos.has(p.id)) continue;
        vistos.add(p.id);
        const chave = `${userId}:${p.id}`;
        fila.push({
          produto: p,
          chave,
          remocoesAntes: remocoesConcluidasRef.current.get(chave) ?? 0,
        });
      }

      const resultados: Array<{ produto: Product; error: unknown }> = [];
      for (let i = 0; i < fila.length; i += TAMANHO_LOTE_UPSERT_FAVORITOS) {
        const chunk = fila.slice(i, i + TAMANHO_LOTE_UPSERT_FAVORITOS);
        const { resultado: resultadosChunk } = await enfileirarGravacoes(
          chunk.map((item) => item.chave),
          userId,
          async () => {
            const ativos: typeof chunk = [];
            const saida = new Map<string, unknown>();

            for (const item of chunk) {
              // Uma remoção terminou depois de esta drenagem entrar na fila:
              // o favorito não é mais desejado e já saiu da fila pendente.
              if (
                (remocoesConcluidasRef.current.get(item.chave) ?? 0) !==
                item.remocoesAntes
              ) {
                saida.set(item.produto.id, null);
              } else {
                ativos.push(item);
              }
            }

            if (ativos.length > 0) {
              const payload =
                ativos.length === 1
                  ? { user_id: userId, product_id: ativos[0].produto.id }
                  : ativos.map((item) => ({
                      user_id: userId,
                      product_id: item.produto.id,
                    }));
              const { error, status } = await aguardarGravacaoDeFavorito(
                supabase.from("favorites").upsert(payload, {
                  onConflict: "user_id,product_id",
                  ignoreDuplicates: true,
                }),
              );

              if (
                !error ||
                ativos.length === 1 ||
                naoDeveFazerFallbackItemAItem(error, status)
              ) {
                for (const item of ativos) {
                  saida.set(item.produto.id, error ?? null);
                }
              } else {
                // Erro isolado de item (ex.: FK inválida) num lote com múltiplos
                // itens: isola item a item, mas interrompe na hora se surgir
                // erro de infra/sessão no meio.
                for (const [j, item] of ativos.entries()) {
                  if (
                    (remocoesConcluidasRef.current.get(item.chave) ?? 0) !==
                    item.remocoesAntes
                  ) {
                    saida.set(item.produto.id, null);
                    continue;
                  }
                  const { error: erroItem, status: statusItem } =
                    await aguardarGravacaoDeFavorito(
                      supabase.from("favorites").upsert(
                        { user_id: userId, product_id: item.produto.id },
                        {
                          onConflict: "user_id,product_id",
                          ignoreDuplicates: true,
                        },
                      ),
                    );
                  if (
                    erroItem &&
                    naoDeveFazerFallbackItemAItem(erroItem, statusItem)
                  ) {
                    for (const restante of ativos.slice(j)) {
                      if (
                        (remocoesConcluidasRef.current.get(restante.chave) ??
                          0) !== restante.remocoesAntes
                      ) {
                        saida.set(restante.produto.id, null);
                      } else {
                        saida.set(restante.produto.id, erroItem);
                      }
                    }
                    break;
                  }
                  saida.set(item.produto.id, erroItem ?? null);
                }
              }
            }

            return chunk.map((item) => ({
              produto: item.produto,
              error: saida.get(item.produto.id) ?? null,
            }));
          },
        );
        resultados.push(...resultadosChunk);
      }

      const naoSincronizados = resultados
        .filter((r) => r.error)
        .map((r) => r.produto);

      if (naoSincronizados.length > 0) {
        console.error(
          "Sync parcial de favoritos falhou",
          resultados.filter((r) => r.error),
        );
      }

      // Armadilha (26/08/2026): a versão anterior desta linha era
      // `gravarFavoritosPendentes(userId, naoSincronizados)` — sobrescrevia o
      // disco inteiro com um retrato calculado ANTES do `await Promise.all`
      // acima. Se, enquanto os upserts estavam em voo, `addToFavorites` ou
      // `removeFromFavorites` retirasse um item da fila (ver
      // `retirarDaFilaPendentes`), essa sobrescrita cega o devolvia — "o
      // último que escreve ganha" contra uma retirada que já tinha
      // acontecido. Retirar só os ids que SINCRONIZARAM AGORA, de cima do
      // que estiver em disco no instante em que este `await` termina, evita
      // isso: uma retirada concorrente já não está mais lá para ser
      // retirada de novo, e não é reintroduzida.
      const idsSincronizadosAgora = resultados
        .filter((r) => !r.error)
        .map((r) => r.produto.id);
      const restante = retirarDaFilaPendentes(userId, idsSincronizadosAgora);
      // A fila EM DISCO acima é da conta que drenou e é sempre atualizada.
      // Já o estado visível só pode receber a fila de `userId` se ele ainda é
      // a conta atual: numa troca direta A->B com o upsert de A em voo, a
      // fila de A não pode aparecer (nem zerar a contagem) na tela de B.
      if (usuarioAtualIdRef.current === userId) {
        setPendingFavorites(restante);
      }

      return {
        total: resultados.length,
        sincronizados: resultados.length - naoSincronizados.length,
        naoSincronizadosIds: naoSincronizados.map((p) => p.id),
      };
    },
    [enfileirarGravacoes],
  );

  // 1. Sync Logic: When User logs in, merge Local -> DB
  useEffect(() => {
    const userIdAnterior = previousUserIdRef.current;
    const userIdAtual = user?.id ?? null;
    const trocouDeConta = userIdAnterior !== userIdAtual;
    previousUserIdRef.current = userIdAtual;

    if (!user) {
      setDbFavoriteIds([]);
      setPendingFavorites([]);
      setLoading(false);
      // `erro` descreve a falha de UMA consulta logada, então ele morre junto
      // com a sessão que o produziu. Sem esta linha o estado tinha ciclo de
      // vida maior do que a sessão: quem deslogasse depois de um fetch que
      // falhou deixava "Não conseguimos carregar" grudado na aba Favoritos
      // para o VISITANTE seguinte no mesmo aparelho — e para sempre, porque
      // `fetchDbFavorites` retorna cedo sem sessão e o botão "Tentar de novo"
      // não tinha como limpar nada. Regressão introduzida por mim em bd79351
      // e apontada pela revisão cruzada do parceiro (laudo da rodada 2, #4).
      setErro(null);
      return;
    }

    // Achado 1 da revisão de contexto limpo (26/08/2026) — troca de conta
    // SEM passar por `null` (AuthContext.tsx:579-583, `isCriticalTransition`)
    // deixava `dbFavoriteIds`/`pendingFavorites` com os dados do usuário
    // ANTERIOR na tela até este efeito assíncrono terminar (fetchDbFavorites
    // + tentativa de sync). Zera os dois ANTES de qualquer `await`: a pessoa
    // que acabou de entrar não pode ver, nem por um instante mais longo do
    // que o necessário, o que a anterior favoritou no mesmo aparelho — e,
    // com o redesenho abaixo, `pendingFavorites` só alimenta `pendingCount`,
    // então isto também impede o CONTADOR de A aparecer, mesmo que só por um
    // instante, na tela de B.
    if (trocouDeConta) {
      setDbFavoriteIds([]);
      setPendingFavorites([]);
      // Mesma razão do bloco acima, no caminho que NÃO passa por `null`: a
      // falha da consulta de A não pode aparecer na tela de B.
      setErro(null);
    }

    const syncFavorites = async () => {
      setLoading(true);

      try {
        // A lista anônima ("ikcous_favorites") muda de dono no login —
        // SEMPRE, com sucesso ou com falha na gravação. Se ela ficasse
        // parada esperando confirmação, o próximo visitante no mesmo
        // aparelho (balcão da loja, tablet de casa) herdaria o favorito de
        // quem acabou de sair. O que não gravar vai para a fila deste
        // usuário, nunca de volta para o balde anônimo.
        const pendentesDaSessaoAnterior = lerFavoritosPendentes(user.id);
        // `localFavoritesRaw` pode trazer as duas formas (ver
        // `EntradaFavoritoLocal`/migração acima): uma entrada no formato
        // antigo já É o retrato a usar; uma entrada nova (só o id) resolve
        // contra o catálogo vivo e, na falta dele, contra o cache de
        // fallback. Isto é só o retrato que vai para a fila DESTE usuário
        // (`ikcous_favorites_pendentes:<uuid>`) se o upsert falhar — nunca
        // decide o que aparece em `favorites` (isso é sempre o memo abaixo).
        const candidatosLocais = localFavoritesRaw.map((entrada) =>
          typeof entrada !== "string"
            ? entrada
            : (allProducts.find((p) => p.id === entrada) ??
              snapshotsSemCatalogoRef.current.get(entrada) ??
              ({ id: entrada } as unknown as Product)),
        );
        const candidatos = mesclarSemDuplicar([
          candidatosLocais,
          pendentesDaSessaoAnterior,
        ]);

        // Achado 2 (26/08/2026) — WRITE-AHEAD, e correção da MINHA instrução
        // original ("a chave anônima muda de dono SEMPRE"): implementada ao
        // pé da letra, o balde anônimo era apagado ANTES do `await` da
        // gravação no servidor, e a fila por usuário só era escrita DEPOIS
        // que a rede respondia — entre os dois instantes os favoritos
        // existiam só na memória do React. A aba morrendo nessa janela
        // (fechar, recarregar, o navegador matando a aba, ou o próprio
        // GlobalErrorBoundary chamando `window.location.reload()`) perdia
        // tudo para sempre — uma perda que o balde anônimo, sozinho, não
        // tinha. Gravar `candidatos` na fila deste usuário AQUI, antes de
        // tocar no balde anônimo (abaixo) e antes de qualquer tentativa de
        // rede, garante que o disco NUNCA fica sem os favoritos: o pior caso
        // vira "sobrou fila que já sincronizou" (recuperável na próxima
        // retentativa), nunca "sumiu" (irrecuperável). O resultado do upsert
        // só ENCOLHE esta fila — `tentarSincronizarComServidor` retira (não
        // sobrescreve) o que sincronizou ao final, e `addToFavorites` /
        // `removeFromFavorites` também retiram pontualmente (ver
        // `retirarDaFilaPendentes`). Isto continua valendo palavra por
        // palavra no redesenho: só MUDOU o que a fila alimenta na tela.
        // Achado (11/11/2026) — `gravarFavoritosPendentes` engolia o erro do
        // `setItem` (aparelho com o armazenamento no limite) e o balde do
        // visitante era apagado do mesmo jeito: com o servidor falhando
        // também, a fila em disco ficava vazia e os favoritos sumiam, com o
        // aviso dizendo "continuam salvos". Agora o balde só sai depois que a
        // fila da conta FOI para o disco (completa, só de ids, ou trocando o
        // balde pela fila — ver `guardarFilaDoLogin`). Se nada couber, o balde
        // fica até o servidor confirmar (abaixo) e é o que a próxima abertura
        // do app (`F5` ou novo login) volta a sincronizar.
        const haBalde = localFavoritesRaw.length > 0;
        const filaNoDisco = guardarFilaDoLogin(user.id, candidatos, haBalde);
        setPendingFavorites(candidatos);

        if (haBalde && filaNoDisco) {
          setLocalFavoritesRaw([]);
          if (typeof window !== "undefined") {
            try {
              localStorage.removeItem(FAVORITES_KEY);
            } catch {
              // Armazenamento bloqueado (ex.: modo privado): a fila da conta já foi salva e o estado em memória foi limpo.
            }
          }
        }

        // Achado (11/11/2026) — a lista da conta é lida ANTES da drenagem: a
        // drenagem sobe os favoritos do visitante um a um (até 20 s cada) e,
        // com N favoritos locais e rede lenta, a aba Favoritos ficava só
        // esqueleto por até N x 20 s lendo uma lista que já estava pronta no
        // servidor. A leitura de baixo (depois da drenagem) mescla o que subiu.
        await fetchDbFavorites();
        // A conta mudou (A->B) ou saiu durante a leitura: não dispara upsert
        // órfão com o JWT da conta seguinte/anônima. A fila em disco de A já
        // ficou guardada pelo write-ahead acima.
        if (usuarioAtualIdRef.current !== user.id) return;
        setLoading(false);

        if (candidatos.length > 0) {
          const { total, sincronizados, naoSincronizadosIds } =
            await tentarSincronizarComServidor(user.id, candidatos);

          // O aviso é da conta que drenou: se a pessoa já trocou (A->B) ou
          // saiu, o toast de A não aparece na tela de quem está agora. A fila
          // em disco de A já foi atualizada lá dentro, incondicionalmente.
          if (usuarioAtualIdRef.current !== user.id) return;

          if (!filaNoDisco) {
            // Sem fila em disco o balde do visitante segue sendo o único
            // dono. Tudo subiu: agora sim ele pode sair (e não vaza para o
            // próximo visitante). Algo falhou: ele fica e NÃO se promete
            // retentativa automática (`online` só lê a fila em disco).
            if (naoSincronizadosIds.length === 0) {
              setLocalFavoritesRaw([]);
              if (typeof window !== "undefined") {
                try {
                  localStorage.removeItem(FAVORITES_KEY);
                } catch {
                  // Armazenamento bloqueado (ex.: modo privado): segue para o aviso de sucesso e a releitura.
                }
              }
              toast.success(
                total === 1
                  ? "Seu favorito foi sincronizado."
                  : "Seus favoritos locais foram sincronizados!",
              );
            } else {
              toast.error(
                "Não conseguimos sincronizar todos os seus favoritos e o aparelho está sem espaço para guardá-los. Eles continuam neste aparelho: abra o app de novo com a conexão boa para tentar outra vez.",
              );
            }
          } else if (sincronizados < total) {
            if (sincronizados > 0) {
              toast.error(
                `${sincronizados} de ${total} favoritos ${sincronizados === 1 ? "foi sincronizado" : "foram sincronizados"}. Os demais continuam salvos e vamos tentar de novo quando a conexão voltar.`,
              );
            } else {
              toast.error(
                "Não conseguimos sincronizar seus favoritos agora. Vamos tentar de novo quando a conexão voltar.",
              );
            }
          } else {
            toast.success(
              total === 1
                ? "Seu favorito foi sincronizado."
                : "Seus favoritos locais foram sincronizados!",
            );
          }

          // Relê para mesclar o que a drenagem subiu (se subiu algo).
          if (sincronizados > 0) await fetchDbFavorites();
        }
      } catch (err) {
        console.error("Sync failed", err);
      } finally {
        // `loading` é da sessão atual: o fim da drenagem de A não pode
        // apagar o "carregando" de B com o `select` de B ainda em voo. Quem
        // saiu (`!user`) já zerou `loading` no ramo acima; B zera o próprio.
        if (usuarioAtualIdRef.current === user.id) setLoading(false);
      }
    };

    syncFavorites();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, fetchDbFavorites]);

  const sincronizarPendentesDoDisco = useCallback((dono: string) => {
    if (usuarioAtualIdRef.current !== dono) return;
    const filaNoDisco = lerFavoritosPendentes(dono);
    setPendingFavorites((atual) =>
      atual.length === filaNoDisco.length &&
      atual.every((item, indice) => item.id === filaNoDisco.at(indice)?.id)
        ? atual
        : filaNoDisco,
    );
  }, []);

  const retentarPendentes = useCallback(
    async (opcoes?: { avisarFalha?: boolean }) => {
      if (!user) return;
      // Achado 1 (26/08/2026) — a fila é lida do DISCO, pelo `user.id` deste
      // fechamento, NO INSTANTE da chamada — nunca do `pendingFavorites` do
      // render. `user` e `pendingFavorites` mudam em COMMITS diferentes (troca
      // de conta A->B sem passar por `null`, AuthContext.tsx:579-583,
      // `isCriticalTransition`): ler do estado podia gravar os favoritos de A na
      // conta de B quando `online` disparasse (o gatilho real: rede instável é
      // a mesma causa que gerou a pendência). Ler do disco aqui dentro elimina
      // essa janela: a fila é sempre a de quem está logado AGORA, porque
      // `gravarFavoritosPendentes` só grava sob a chave deste usuário.
      const filaAtual = lerFavoritosPendentes(user.id);
      if (filaAtual.length === 0) {
        if (usuarioAtualIdRef.current === user.id) {
          setPendingFavorites((atual) => (atual.length === 0 ? atual : []));
        }
        return;
      }

      const { total, sincronizados } = await tentarSincronizarComServidor(
        user.id,
        filaAtual,
      );
      // Achado 1 da revisão de contexto limpo (26/08/2026) — a retentativa
      // bem-sucedida não relia o servidor: o aviso dizia "foram sincronizados!"
      // e `favorites` continuava com o retrato antigo de `dbFavoriteIds`.
      if (sincronizados > 0) {
        fetchDbFavorites();
      }
      if (
        total > 0 &&
        sincronizados === total &&
        usuarioAtualIdRef.current === user.id
      ) {
        toast.success(
          total === 1
            ? "Seu favorito foi sincronizado."
            : "Seus favoritos pendentes foram sincronizados!",
        );
      } else if (
        opcoes?.avisarFalha &&
        total > sincronizados &&
        usuarioAtualIdRef.current === user.id
      ) {
        toast.error(
          sincronizados === 0
            ? "Não conseguimos salvar agora. Tente de novo em instantes."
            : `${sincronizados} dos ${total} favoritos ${sincronizados === 1 ? "foi salvo" : "foram salvos"}. Tente de novo para salvar o restante.`,
        );
      }
    },
    [user, tentarSincronizarComServidor, fetchDbFavorites],
  );

  // RELER A LISTA AO RECONECTAR (13/11/2026): `retentarPendentes` sai na hora
  // quando a fila está vazia (o caso comum), então quem ficava sem rede e voltava
  // seguia com o retrato de antes: favorito removido em outro aparelho continuava
  // marcado e o novo não aparecia. `online` e a VOLTA do canal de tempo real
  // (`SUBSCRIBED` outra vez, abaixo) agora relêem a lista da conta pelo mesmo
  // `fetchDbFavorites`, que já descarta resposta velha (número de rodada) e
  // resposta que atravessa uma gravação em voo (toque ainda não confirmado não é
  // pisado; a fila de pendentes em disco só sai quando o servidor confirma).
  // UMA releitura de reconexão por vez e por conta: enquanto a anterior não
  // termina (consulta e eventual conferência da sessão, ambas com prazo),
  // outro gatilho não abre uma segunda -- `online` e o canal costumam vir juntos.
  const releituraDeReconexaoEmVooRef = useRef<string | null>(null);
  const relerAoReconectar = useCallback(() => {
    if (!userId || releituraDeReconexaoEmVooRef.current === userId) return;
    releituraDeReconexaoEmVooRef.current = userId;
    void fetchDbFavorites().finally(() => {
      if (releituraDeReconexaoEmVooRef.current === userId) {
        releituraDeReconexaoEmVooRef.current = null;
      }
    });
  }, [userId, fetchDbFavorites]);

  // Retentativa da fila pendente: a promessa que o toast do login faz
  // ("vamos tentar de novo quando a conexão voltar") só é verdadeira se algo
  // de fato tentar de novo nesta mesma sessão. `online` é o sinal mais direto
  // de "a conexão voltou" para o cenário que gerou a pendência (escrita feita
  // sem rede); o botão "Tentar agora" da tela cobre a falha sem queda de rede.
  useEffect(() => {
    if (!user || typeof window === "undefined") return;
    const aoVoltarARede = () => {
      void retentarPendentes();
      relerAoReconectar();
    };
    window.addEventListener("online", aoVoltarARede);
    return () => window.removeEventListener("online", aoVoltarARede);
  }, [user, retentarPendentes, relerAoReconectar]);

  // Voltar ao app (aba volta a ficar visível): outro aparelho pode ter mudado
  // os favoritos enquanto este estava em segundo plano, e `online` só cobre
  // quem ficou sem rede. `fetchDbFavorites` já respeita as gravações em voo.
  useEffect(() => {
    if (!user || typeof document === "undefined") return;
    const aoFicarVisivel = () => {
      if (document.visibilityState !== "visible") return;
      if (
        Date.now() - ultimaLeituraEmRef.current <
        INTERVALO_MIN_RELEITURA_VISIVEL_MS
      ) {
        return;
      }
      void fetchDbFavorites();
    };
    document.addEventListener("visibilitychange", aoFicarVisivel);
    return () =>
      document.removeEventListener("visibilitychange", aoFicarVisivel);
  }, [user, fetchDbFavorites]);

  // Realtime Sync for Favorites
  useEffect(() => {
    const bc = criarCanalDeAbas("ikcous_favorites_sync");
    let channel: any = null;
    let bcListener: ((event: MessageEvent) => void) | null = null;
    let cancelado = false;
    let debounceTimer: ReturnType<typeof setTimeout> | null = null;
    let avisarAbasNaRajada = false;
    // O `SUBSCRIBED` da PRIMEIRA inscrição não relê (a lista acabou de ser lida);
    // os seguintes são o canal voltando de uma queda, e o que mudou enquanto ele
    // esteve fora não chega por evento nenhum.
    let jaFoiInscrito = false;
    const nomeDoCanal = userId ? `favorites:${userId}` : null;

    const agendarReleituraRealtime = (avisarOutrasAbas: boolean) => {
      if (cancelado) return;
      if (avisarOutrasAbas) {
        avisarAbasNaRajada = true;
      }
      if (debounceTimer !== null) {
        clearTimeout(debounceTimer);
      }
      debounceTimer = setTimeout(() => {
        debounceTimer = null;
        if (cancelado) return;
        const avisar = avisarAbasNaRajada;
        avisarAbasNaRajada = false;
        void fetchDbFavorites();
        if (avisar) {
          bc?.postMessage({ type: "favorites_update" });
        }
      }, DEBOUNCE_REALTIME_FAVORITOS_MS);
    };

    if (userId && nomeDoCanal) {
      const donoDoCanal = userId;
      if (isLeader) {
        console.log(
          "[Favorites] Leader tab subscribing to database favorites...",
        );
        abrirAposSaidaDoCanal(
          nomeDoCanal,
          () => !cancelado,
          () => {
            if (cancelado) return;
            channel = supabase
              .channel(nomeDoCanal)
              .on(
                "postgres_changes",
                {
                  event: "*",
                  schema: "public",
                  table: "favorites",
                  filter: `user_id=eq.${donoDoCanal}`,
                },
                () => {
                  if (cancelado) return;
                  console.log(
                    "[Favorites-Leader] Favorites change detected in database",
                  );
                  agendarReleituraRealtime(true);
                },
              )
              .subscribe((status: any, err?: any) => {
                if (cancelado) return;
                if (status === "SUBSCRIBED") {
                  if (jaFoiInscrito) {
                    relerAoReconectar();
                    // As outras abas não têm canal (só a líder): avisa para
                    // relerem também, como no evento de mudança acima.
                    bc?.postMessage({ type: "favorites_update" });
                  }
                  jaFoiInscrito = true;
                }
                if (status === "CHANNEL_ERROR") {
                  const errMessage =
                    err?.message || (typeof err === "string" ? err : "");
                  const isNormalClose =
                    errMessage.includes("1000") ||
                    errMessage.includes("normal");
                  const isAbnormalClose =
                    errMessage.includes("1006") ||
                    errMessage.includes("abnormal");
                  if (isNormalClose) {
                    console.log(
                      "[Favorites] Channel closed normally (socket closed: 1000)",
                    );
                  } else if (isAbnormalClose) {
                    console.warn(
                      "[Favorites] Channel closed abnormally (socket closed: 1006). SDK will auto-reconnect.",
                    );
                  } else {
                    console.error(
                      "[Favorites] Channel error:",
                      err?.message || err,
                    );
                  }
                }
              });
          },
        );
      } else {
        console.log(
          "[Favorites] Secondary tab listening via BroadcastChannel...",
        );
        if (bc) {
          bcListener = (event: MessageEvent) => {
            if (cancelado) return;
            if (event.data?.type === "favorites_update") {
              console.log(
                "[Favorites-Secondary] Favorites update received via BroadcastChannel",
              );
              sincronizarPendentesDoDisco(donoDoCanal);
              agendarReleituraRealtime(false);
            }
          };
          bc.addEventListener("message", bcListener);
        }
      }
    }

    return () => {
      cancelado = true;
      if (debounceTimer !== null) {
        clearTimeout(debounceTimer);
        debounceTimer = null;
      }
      avisarAbasNaRajada = false;
      if (channel && nomeDoCanal) {
        void registrarSaidaDoCanal(nomeDoCanal, channel);
        channel = null;
      }
      if (bcListener && bc) {
        bc.removeEventListener("message", bcListener);
      }
      bc?.close();
    };
  }, [
    userId,
    isLeader,
    fetchDbFavorites,
    relerAoReconectar,
    sincronizarPendentesDoDisco,
  ]);

  // Aviso entre abas pelo `storage`: se outra aba sincronizou ou esvaziou a
  // fila pendente desta conta em disco, o contador exibido aqui acompanha.
  useEffect(() => {
    if (!userId || typeof window === "undefined") return;
    const chaveDaFila = getPendingFavoritesKey(userId);
    const aoMudarArmazenamento = (event: StorageEvent) => {
      if (event.key !== null && event.key !== chaveDaFila) return;
      sincronizarPendentesDoDisco(userId);
    };
    window.addEventListener("storage", aoMudarArmazenamento);
    return () => window.removeEventListener("storage", aoMudarArmazenamento);
  }, [userId, sincronizarPendentesDoDisco]);

  // 2. Computed Favorites List
  //
  // Redesenho subtrativo (26/08/2026, revisão de contexto limpo) — até aqui,
  // `pendingFavorites` entrava nesta lista (`mesclarSemDuplicar([pendingFavorites,
  // daBase])`) para a pessoa não ver a lista encolher enquanto a gravação não
  // confirmava. Essa decisão foi a raiz de TRÊS defeitos, todos com teste
  // reproduzindo antes desta correção: (1) o cancelamento de um pendente
  // vazava entre contas, porque o mecanismo que permitia "desfavoritar um
  // pendente" (canceladosRef, removido acima) não sabia de quem era o
  // cancelamento; (2) o mesmo cancelamento, no caminho de erro comum (rede
  // lenta, não caída), podia perder a corrida contra o upsert em voo e o
  // favorito removido "ressuscitava" na tela; (3) a fila de um usuário podia
  // aparecer, mesmo que por um instante, na tela do usuário seguinte no
  // mesmo aparelho. Os três só existiam porque havia um item PENDENTE
  // renderizado como favorito, com um coração para tocar.
  //
  // A fila continua existindo (ela é o que garante que o favorito não se
  // perde — ver `pendingFavorites` acima e o write-ahead no efeito de sync),
  // mas vira um BUFFER DE RETENTATIVA INVISÍVEL: não entra em `favorites`,
  // não entra em `isFavorite` nem em `toggleFavorite` (abaixo). Isso tem um
  // custo aceito conscientemente — enquanto um favorito está pendente, ele
  // não aparece como favoritado em lugar nenhum da interface, então a pessoa
  // pode achar que perdeu o favorito e tentar de novo — mas o disco nunca
  // perde o dado (write-ahead) e a retentativa (efeito de `online` acima)
  // resolve sozinha assim que a rede volta. O contrato para pagar esse custo
  // sem reintroduzir os três defeitos é informar SEM criar superfície: o
  // número de pendentes sai por `pendingCount`, nunca por um item da lista.
  //
  // FavoritesContext-535 — o ramo do visitante (`!user`) tinha uma raiz de
  // defeito PARALELA a esta, sem nenhuma relação com a fila pendente: ele
  // devolvia `localFavorites` cru, o `Product` congelado no instante do
  // toque no coração, e nunca revalidava preço/estoque contra o catálogo.
  // Agora ele faz o MESMO que o cliente logado faz uma linha abaixo —
  // resolve cada id contra `allProducts` (dado vivo). Produto pausado não
  // aparece. Se o id está ausente, só usa o retrato enquanto não houver
  // confirmação da rede; depois disso o aviso de indisponível explica a falta.
  const favorites = React.useMemo(() => {
    if (!user) {
      return localFavoriteIds
        .map((id) => {
          const vivo = allProducts.find((p) => p.id === id);
          if (vivo) return vivo.isActive === false ? undefined : vivo;
          return catalogoConfirmado
            ? undefined
            : snapshotsSemCatalogoRef.current.get(id);
        })
        .filter((p): p is Product => p !== undefined);
    }
    // Ordem em que a pessoa salvou (`dbFavoriteIds` já vem ordenada e o toque
    // acrescenta no fim), não a do catálogo.
    const porId = new Map(allProducts.map((p) => [p.id, p]));
    const salvos: Product[] = [];
    for (const id of new Set(dbFavoriteIds)) {
      const produto = porId.get(id);
      if (produto && produto.isActive !== false) salvos.push(produto);
    }
    return salvos;
  }, [user, allProducts, catalogoConfirmado, dbFavoriteIds, localFavoriteIds]);

  // Favorito (da conta, ou do aparelho de quem não tem conta) que não aparece em
  // `favorites` (produto pausado ou fora do catálogo). O catálogo é lido
  // inteiro, todas as páginas, antes de chegar aqui; ainda assim só conta após
  // confirmação segura: a cópia local pode ser velha e faria um favorito
  // parecer indisponível. O visitante já tem a lista
  // no aparelho (`localFavoriteIds`): nenhuma consulta nova ao servidor.
  const favoritosIndisponiveis = React.useMemo(() => {
    if (!catalogoConfirmado) return 0;
    const visiveis = new Set(favorites.map((p) => p.id));
    let indisponiveis = 0;
    for (const id of new Set(user ? dbFavoriteIds : localFavoriteIds)) {
      if (!visiveis.has(id)) indisponiveis++;
    }
    return indisponiveis;
  }, [user, catalogoConfirmado, dbFavoriteIds, localFavoriteIds, favorites]);
  const favoritosSalvos = new Set(user ? dbFavoriteIds : localFavoriteIds).size;

  // 3. Actions
  const addToFavorites = useCallback(
    async (product: Product, posicao?: number) => {
      if (user) {
        // Optimistic
        setDbFavoriteIds((prev) => [...prev, product.id]);
        // `upsert` com `ignoreDuplicates`, não `insert` — desde que
        // `isFavorite` deixou de considerar `pendingFavorites` (ver o
        // comentário grande acima do memo de `favorites`), um produto ainda
        // pendente de sincronizar aparece como NÃO favoritado, e tocar o
        // coração de novo chama esta função em cima de um produto que já
        // tem uma gravação em voo. `insert` faria essa segunda tentativa
        // colidir (chave única `user_id,product_id`) e devolver erro para
        // um favorito que, na verdade, está indo pro ar sem problema.
        const {
          resultado: { error },
          ultima,
        } = await enfileirarGravacao(`${user.id}:${product.id}`, async () => {
          const resposta = await aguardarGravacaoDeFavorito(
            supabase
              .from("favorites")
              .upsert(
                { user_id: user.id, product_id: product.id },
                { onConflict: "user_id,product_id", ignoreDuplicates: true },
              ),
          );
          // A fila em DISCO é da conta que gravou: limpa mesmo que a pessoa
          // já tenha trocado de conta (senão a retentativa dela, no próximo
          // login, regravaria o que já está no servidor).
          if (!resposta.error) {
            retirarDaFilaPendentes(user.id, [product.id]);
            // Uma remoção anterior na fila pode ter desmarcado o coração
            // depois da atualização otimista deste novo toque.
            if (usuarioAtualIdRef.current === user.id) {
              setDbFavoriteIds((prev) =>
                prev.includes(product.id) ? prev : [...prev, product.id],
              );
            }
          }
          return resposta;
        });
        if (usuarioAtualIdRef.current !== user.id) return;

        if (error) {
          console.error(error);
          toast.error("Erro ao salvar favorito");
          if (ultima) {
            setDbFavoriteIds((prev) => prev.filter((id) => id !== product.id));
          } else {
            void fetchDbFavorites();
          }
        } else {
          // Correção (26/08/2026) — aposenta este id da fila pendente se ele
          // estiver lá (ex.: uma tentativa anterior tinha falhado e ficado
          // retida). Sem isto, a próxima retentativa lia o disco, achava o
          // id de novo e refazia um upsert redundante mas, pior, mantinha o
          // registro vivo além da hora certa de morrer — ver o comentário
          // grande em `retirarDaFilaPendentes`.
          setPendingFavorites(retirarDaFilaPendentes(user.id, [product.id]));
          toast.success("Adicionado aos favoritos");
        }
      } else {
        // Guarda só o id (ver `EntradaFavoritoLocal`/migração acima) — o
        // retrato completo vem do catálogo vivo, no memo de `favorites`.
        // Ainda assim alimenta o cache de fallback com o que o chamador já
        // tem em mãos, para manter o favorito se o catálogo atrasar ou falhar.
        snapshotsSemCatalogoRef.current.set(product.id, product);
        setLocalFavoritesRaw((prev) => {
          if (
            prev.some((entrada) => idDaEntradaLocal(entrada) === product.id)
          ) {
            return prev;
          }
          // "Desfazer" devolve o item onde estava; o toque normal acrescenta.
          if (posicao === undefined || posicao >= prev.length) {
            return [...prev, product.id];
          }
          return [
            ...prev.slice(0, posicao),
            product.id,
            ...prev.slice(posicao),
          ];
        });
        toast.success("Adicionado aos favoritos");
      }
    },
    [user, setLocalFavoritesRaw, enfileirarGravacao, fetchDbFavorites],
  );

  // "Desfazer" do aviso de remoção (o carrinho já ensina esse gesto). Quem
  // tem conta volta ao fim da lista (a gravação é nova); o visitante volta ao
  // índice.
  const avisarRemovido = useCallback(
    (produto?: Product, posicao?: number) => {
      if (!produto) {
        toast.success("Removido dos favoritos");
        return;
      }
      // Quem removeu: se a conta mudou até o toque em "Desfazer", não devolve
      // o item à lista de outra pessoa.
      const dono = usuarioAtualIdRef.current;
      toast.success("Removido dos favoritos", {
        duration: DURACAO_DO_DESFAZER_MS,
        action: {
          label: "Desfazer",
          onClick: () => {
            if (usuarioAtualIdRef.current !== dono) return;
            void addToFavorites(produto, posicao);
          },
        },
      });
    },
    [addToFavorites],
  );

  const remocoesEmCursoRef = useRef(new Map<string, symbol>());
  const removeFromFavorites = useCallback(
    async (
      productId: string,
      produto?: Product,
      posicao?: number,
      silencioso = false,
    ) => {
      if (user) {
        const chave = `${user.id}:${productId}`;
        const emCurso = remocoesEmCursoRef.current;
        if (emCurso.has(chave)) return false;
        const pedido = Symbol();
        emCurso.set(chave, pedido);
        let resultadoGravacao: {
          resultado: {
            error: unknown;
            confirmou: boolean;
            jaAusente: boolean;
            precisaEntrar: boolean;
          };
          ultima: boolean;
        };
        try {
          resultadoGravacao = await enfileirarGravacao(chave, async () => {
            const resposta = await aguardarGravacaoDeFavorito(
              supabase
                .from("favorites")
                .delete()
                .eq("user_id", user.id)
                .eq("product_id", productId)
                .select("product_id"),
            );
            const apagou =
              !resposta.error &&
              resposta.data?.some((linha) => linha.product_id === productId);
            let jaAusente = false;
            let precisaEntrar = false;
            if (
              !resposta.error &&
              resposta.data?.length === 0 &&
              usuarioAtualIdRef.current === user.id
            ) {
              precisaEntrar = !(await aguardarComPrazo(
                sessaoAindaEhDoDono(user.id),
                PRAZO_DA_LEITURA_MS,
                erroDeConsultaSemResposta,
              ).catch(() => false));
              if (!precisaEntrar && usuarioAtualIdRef.current === user.id) {
                // A sessão pode ter sido renovada depois do DELETE. Confere o
                // item antes de aposentar a remoção na fila da conta.
                const leitura = await aguardarGravacaoDeFavorito(
                  supabase
                    .from("favorites")
                    .select("product_id")
                    .eq("user_id", user.id)
                    .eq("product_id", productId),
                );
                jaAusente =
                  usuarioAtualIdRef.current === user.id &&
                  !leitura.error &&
                  leitura.data?.length === 0;
              }
            }
            const confirmou = apagou || jaAusente;
            if (confirmou) {
              // Dentro da fila, antes de a próxima gravação do produto começar
              // (a drenagem confere este contador) e mesmo que a pessoa já
              // tenha trocado de conta: a fila em disco é da conta que removeu.
              remocoesConcluidasRef.current.set(
                chave,
                (remocoesConcluidasRef.current.get(chave) ?? 0) + 1,
              );
              retirarDaFilaPendentes(user.id, [productId]);
            }
            return {
              error: resposta.error,
              confirmou,
              jaAusente,
              precisaEntrar,
            };
          });
        } finally {
          if (emCurso.get(chave) === pedido) emCurso.delete(chave);
        }
        const {
          resultado: { error, confirmou, jaAusente, precisaEntrar },
          ultima,
        } = resultadoGravacao;
        // A resposta de quem saiu não pode alterar os favoritos da conta atual.
        if (usuarioAtualIdRef.current !== user.id) return false;

        if (error) {
          console.error(error);
          if (!silencioso) {
            toast.error("Erro ao remover favorito");
            void fetchDbFavorites();
          }
          return false;
        }
        if (!confirmou) {
          if (!silencioso) {
            toast.error(
              precisaEntrar
                ? "Não foi possível remover o favorito. Entre de novo e tente."
                : "Não foi possível confirmar a remoção do favorito. Tente de novo.",
            );
            void fetchDbFavorites();
          }
          return false;
        }
        // Atualiza também a cópia em memória da fila pendente.
        setPendingFavorites(retirarDaFilaPendentes(user.id, [productId]));
        // Se uma re-adição já foi enfileirada à frente (`!ultima`), não pisca
        // tirando do estado nem avisa "Removido dos favoritos".
        if (ultima) {
          setDbFavoriteIds((prev) => prev.filter((id) => id !== productId));
          if (!silencioso) {
            avisarRemovido(produto, posicao);
            // A limpeza em lote já relê a lista no fim.
            if (jaAusente) void fetchDbFavorites();
          }
        }
        return true;
      }
      setLocalFavoritesRaw((prev) =>
        prev.filter((entrada) => idDaEntradaLocal(entrada) !== productId),
      );
      // O produto acabou de ser removido de propósito — não faz sentido
      // continuar oferecendo o retrato antigo dele como fallback (ver o
      // cache acima).
      snapshotsSemCatalogoRef.current.delete(productId);
      if (!silencioso) avisarRemovido(produto, posicao);
      return true;
    },
    [
      user,
      setLocalFavoritesRaw,
      enfileirarGravacao,
      avisarRemovido,
      fetchDbFavorites,
    ],
  );

  const limpandoIndisponiveisRef = useRef(
    new Map<string | null, Promise<void>>(),
  );
  const limparIndisponiveis = useCallback(async () => {
    if (!catalogoConfirmado) return;
    // Visitante: `dono` é `null` (igual ao `usuarioAtualIdRef` sem conta) e a
    // remoção é só do aparelho — `removeFromFavorites` já tem o ramo local.
    const dono = user?.id ?? null;
    const emVoo = limpandoIndisponiveisRef.current.get(dono);
    if (emVoo) return emVoo;
    const visiveis = new Set(favorites.map((p) => p.id));
    const ids = [...new Set(user ? dbFavoriteIds : localFavoriteIds)].filter(
      (id) => !visiveis.has(id),
    );
    // Usa a mesma fila por produto e a mesma proteção contra ressurreição
    // da remoção pelo coração; nunca apaga favoritos disponíveis.
    if (ids.length === 0) return;
    const executar = async () => {
      let removidos = 0;
      try {
        for (const id of ids) {
          if (usuarioAtualIdRef.current !== dono) return;
          if (await removeFromFavorites(id, undefined, undefined, true))
            removidos++;
        }
      } catch (err) {
        console.error(err);
      }
      if (usuarioAtualIdRef.current !== dono) return;
      if (removidos === ids.length) {
        toast.success(
          `${removidos} ${removidos === 1 ? "favorito removido" : "favoritos removidos"}`,
        );
      } else {
        toast.error(
          "Não foi possível remover todos os favoritos indisponíveis",
        );
      }
      await fetchDbFavorites();
    };
    const promessa = executar().finally(() => {
      if (limpandoIndisponiveisRef.current.get(dono) === promessa) {
        limpandoIndisponiveisRef.current.delete(dono);
      }
    });
    limpandoIndisponiveisRef.current.set(dono, promessa);
    return promessa;
  }, [
    user,
    catalogoConfirmado,
    favorites,
    dbFavoriteIds,
    localFavoriteIds,
    removeFromFavorites,
    fetchDbFavorites,
  ]);

  const toggleFavorite = useCallback(
    (product: Product) => {
      // Enquanto a remoção espera confirmação, o coração ainda está marcado,
      // mas um novo toque inverte a intenção anterior na mesma fila.
      if (
        user &&
        remocoesEmCursoRef.current.delete(`${user.id}:${product.id}`)
      ) {
        void addToFavorites(product);
        return;
      }
      const isFav = user
        ? dbFavoriteIds.includes(product.id)
        : localFavoriteIds.includes(product.id);
      if (isFav) {
        removeFromFavorites(
          product.id,
          product,
          user ? undefined : localFavoriteIds.indexOf(product.id),
        );
      } else {
        addToFavorites(product);
      }
    },
    [
      user,
      dbFavoriteIds,
      localFavoriteIds,
      removeFromFavorites,
      addToFavorites,
    ],
  );

  const isFavorite = useCallback(
    (productId: string) => {
      if (user) {
        return dbFavoriteIds.includes(productId);
      }
      return localFavoriteIds.includes(productId);
    },
    [user, dbFavoriteIds, localFavoriteIds],
  );

  const contextValue = React.useMemo(
    () => ({
      favorites,
      toggleFavorite,
      isFavorite,
      loading,
      erro,
      refresh: () => void fetchDbFavorites(true),
      pendingCount: pendingFavorites.length,
      retentarPendentes,
      limparIndisponiveis,
      favoritosIndisponiveis,
      favoritosSalvos,
    }),
    [
      favorites,
      favoritosIndisponiveis,
      favoritosSalvos,
      toggleFavorite,
      isFavorite,
      loading,
      erro,
      fetchDbFavorites,
      pendingFavorites,
      retentarPendentes,
      limparIndisponiveis,
    ],
  );

  return (
    <FavoritesContext.Provider value={contextValue}>
      {children}
    </FavoritesContext.Provider>
  );
}
