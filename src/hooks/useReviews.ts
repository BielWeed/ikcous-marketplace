import { useAuth } from "@/hooks/useAuth";
import { useLeaderElection } from "@/hooks/useLeaderElection";
import { marcarOperacaoSensivel } from "@/lib/atualizacao/operacao-sensivel";
import { aoVoltarAAba } from "@/lib/atualizar-ao-voltar-a-aba";
import {
  geracaoAtualDoCache,
  getReviewsCache,
  updateReviewsCacheSeMesmaGeracao,
} from "@/lib/cache-de-avaliacoes";
import { criarCanalDeAbas } from "@/lib/canal-de-abas";
import {
  type OpcoesDaAssinaturaDoPainel,
  aoMudarOStatusDoCanalDoPainel,
  assinarEnquantoVisivel,
} from "@/lib/canal-do-painel-independente";
import {
  MENSAGEM_SESSAO_OU_PERMISSAO,
  mensagemDeErroDeSessaoDoPainel,
} from "@/lib/erro-de-sessao-do-painel";
import { EVENTO_AVALIACAO_EXCLUIDA } from "@/lib/evento-avaliacao-excluida";
import {
  PRAZO_DAS_ACOES_DO_PEDIDO_MS,
  PRAZO_DA_CONSULTA_DO_PAINEL_MS,
  aguardarComPrazo,
  ehConsultaSemResposta,
  erroDeConsultaSemResposta,
} from "@/lib/prazo-da-requisicao";
import {
  abrirAposSaidaDoCanal,
  registrarSaidaDoCanal,
} from "@/lib/realtime-saidas";
import { supabase } from "@/lib/supabase";
import { TETO_DA_RESPOSTA_DA_LOJA } from "@/lib/teto-da-resposta-da-loja";
import { prepararTextoDeBuscaDoPainel } from "@/lib/texto-de-busca-do-painel";
import { criarThrottleLeadingTrailing } from "@/lib/throttle-realtime";
import type { Review } from "@/types";
import {
  cachedReviewsData,
  lerGeracaoDosCachesDeAdmin,
  setCachedReviewsData,
} from "@/utils/admin_cache";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

export interface AdminReview extends Review {
  userId: string;
  productName: string;
  merchantReply?: string;
}

// O cache de avaliações por produto mora em `@/lib/cache-de-avaliacoes` (o
// `AuthContext` o esvazia no logout sem importar este hook).
const bc = criarCanalDeAbas("ikcous_reviews_sync");

// O cache é compartilhado entre montagens: só a última consulta de cada
// produto pode gravá-lo. Isso não invalida a tela de outra instância nem
// impede uma releitura silenciosa de terminar depois de fechar o formulário.
const ultimaConsultaDoCachePorProduto = new Map<string, symbol>();

// Loja grande (26/11/2026): a página do produto lê as avaliações em levas
// (as mais recentes primeiro), nunca o produto inteiro de uma vez. "Ver mais
// avaliações" sobe o teto em mais uma leva (`carregarMaisAvaliacoes`).
export const AVALIACOES_POR_LEITURA = 20;

// Produto com mais avaliações do que a lista trouxe: a nota, a contagem e as
// barras não podem sair da lista (seriam as das 20 mais recentes). `porNota`
// é quantas PUBLICADAS o banco conta de cada estrela (índice 0 = 1 estrela);
// `null` quando a contagem falhou ou ainda não chegou (a tela usa os números
// do catálogo). Sem `temMais`, a lista é o produto inteiro e a tela conta
// por ela, como sempre.
export interface ResumoDasAvaliacoes {
  productId: string;
  temMais: boolean;
  porNota: number[] | null;
}

// Último resumo do banco de cada produto: a lista guardada (SWR) volta à tela
// antes da rede, e sem ele a nota piscaria a das 20 guardadas. É contagem de
// avaliações PUBLICADAS (o que qualquer visitante vê), não dado de quem está
// logado: não precisa sumir no logout.
//
// T53-04: TTL curto (60 s) evita 5 queries HTTP `count: "exact", head: true`
// repetidas em "Ver mais avaliações", remontagem e volta à aba do visitante,
// preservando invalidação explícita em mutações/Realtime e mudança de geração
// ou perfil anônimo/logado.
const LIMITE_RESUMO_CACHE = 50;
const TTL_RESUMO_MS = 60_000;

interface EntradaResumoDoBanco {
  resumo: ResumoDasAvaliacoes;
  atualizadoEm: number | null;
  geracao: number;
  anonimo: boolean;
}

const resumoDoBancoPorProduto = new Map<string, EntradaResumoDoBanco>();
let versaoDeInvalidacaoDoResumo = 0;

const lerResumoDoBanco = (
  productId: string,
): EntradaResumoDoBanco | undefined => {
  const entrada = resumoDoBancoPorProduto.get(productId);
  if (entrada) {
    resumoDoBancoPorProduto.delete(productId);
    resumoDoBancoPorProduto.set(productId, entrada);
  }
  return entrada;
};

const gravarResumoDoBanco = (
  productId: string,
  entrada: EntradaResumoDoBanco,
) => {
  if (resumoDoBancoPorProduto.has(productId)) {
    resumoDoBancoPorProduto.delete(productId);
  }
  resumoDoBancoPorProduto.set(productId, entrada);
  while (resumoDoBancoPorProduto.size > LIMITE_RESUMO_CACHE) {
    const maisAntigo = resumoDoBancoPorProduto.keys().next().value;
    if (maisAntigo === undefined) break;
    resumoDoBancoPorProduto.delete(maisAntigo);
  }
};

const invalidarResumoDoBanco = (productId?: string) => {
  versaoDeInvalidacaoDoResumo += 1;
  if (productId) {
    const entrada = resumoDoBancoPorProduto.get(productId);
    if (entrada) entrada.atualizadoEm = null;
    return;
  }
  for (const entrada of resumoDoBancoPorProduto.values()) {
    entrada.atualizadoEm = null;
  }
};

const extrairProductIdDoPayload = (payload: unknown): string | undefined => {
  if (typeof payload !== "object" || payload === null) return undefined;
  const registro = payload as {
    new?: { product_id?: unknown };
    old?: { product_id?: unknown };
  };
  if (typeof registro.new?.product_id === "string" && registro.new.product_id) {
    return registro.new.product_id;
  }
  if (typeof registro.old?.product_id === "string" && registro.old.product_id) {
    return registro.old.product_id;
  }
  return undefined;
};

const extrairIdExcluidoDoPayload = (payload: unknown): string | undefined => {
  if (typeof payload !== "object" || payload === null) return undefined;
  const registro = payload as { old?: { id?: unknown } };
  return typeof registro.old?.id === "string" && registro.old.id
    ? registro.old.id
    : undefined;
};

const invalidarResumoDasLinhas = (linhas: unknown) => {
  if (!Array.isArray(linhas) || linhas.length === 0) {
    invalidarResumoDoBanco();
    return;
  }
  const productIds: string[] = [];
  for (const linha of linhas) {
    if (typeof linha !== "object" || linha === null) {
      invalidarResumoDoBanco();
      return;
    }
    const pid = (linha as { product_id?: unknown }).product_id;
    if (typeof pid !== "string" || pid.length === 0) {
      invalidarResumoDoBanco();
      return;
    }
    productIds.push(pid);
  }
  for (const pid of productIds) {
    invalidarResumoDoBanco(pid);
  }
};

const contarPublicadasPorNota = async (
  productId: string,
  anonimo: boolean,
): Promise<number[]> =>
  Promise.all(
    [1, 2, 3, 4, 5].map(async (nota) => {
      // A vitrine pública só tem publicadas; a tabela (quem está logado)
      // também devolve as pendentes da própria cliente, que não entram na nota.
      let consulta: any = supabase
        .from((anonimo ? "vw_reviews_public" : "reviews") as any)
        .select("id", { count: "exact", head: true })
        .eq("product_id", productId)
        .eq("rating", nota);
      if (!anonimo) consulta = consulta.eq("status", "publicada");
      const { count, error } = await aguardarComPrazo(
        Promise.resolve(consulta),
        15000,
        erroDeConsultaSemResposta,
      );
      if (error) throw error;
      if (typeof count !== "number") throw new Error("Contagem sem número.");
      return count;
    }),
  );

const mensagemDeAvaliacaoRecebida =
  "Recebemos sua avaliação! Ela aparece no produto após a aprovação da loja.";

const mensagemDeAvaliacaoRepetida = "Você já avaliou este produto.";
const mensagemDaConferenciaQueFalhou =
  "Não conseguimos conferir se você já avaliou este produto. Verifique sua internet e tente de novo.";

/** O banco recusou a segunda avaliação da mesma conta para o mesmo produto (23505, migration 20261641000000). */
const ehAvaliacaoRepetida = (error: unknown): boolean => {
  const detalhes = (error ?? {}) as { code?: unknown; message?: unknown };
  const codigo = typeof detalhes.code === "string" ? detalhes.code : "";
  const texto =
    typeof detalhes.message === "string" ? detalhes.message.toLowerCase() : "";
  return codigo === "23505" || texto.includes("duplicate key");
};

/**
 * Sinal de sessão inválida ou expirada ao avaliar (PGRST301, PGRST303, HTTP 401
 * ou texto de JWT). Não inclui 42501: a policy de reviews usa 42501 para regras
 * de negócio (pedido não entregue ou avaliações desligadas).
 */
const ehErroDeSessaoNaAvaliacao = (error: unknown): boolean => {
  const detalhes = (error ?? {}) as {
    code?: unknown;
    message?: unknown;
    status?: unknown;
  };
  const codigo = typeof detalhes.code === "string" ? detalhes.code : "";
  const textoOriginal =
    typeof detalhes.message === "string" ? detalhes.message : "";
  const pista = `${codigo} ${textoOriginal}`.toLowerCase();
  return (
    codigo === "PGRST301" ||
    codigo === "PGRST303" ||
    detalhes.status === 401 ||
    pista.includes("jwt")
  );
};

/**
 * Traduz a recusa crua do Postgres/PostgREST numa mensagem que o comprador
 * entende. Toda saída é string ESTÁTICA: nenhum trecho de error.message pode
 * chegar à tela, porque nome de tabela, política ou restrição descreve a
 * estrutura interna do banco para quem está sondando a loja de fora. O erro
 * completo segue vivo no console.error de quem chamou.
 */
const mensagemAmigavelErroAvaliacao = (error: unknown): string => {
  if (ehConsultaSemResposta(error))
    return "A conexão está lenta. Sua avaliação pode ter sido recebida. Confira antes de tentar de novo.";
  const detalhes = (error ?? {}) as { code?: unknown; message?: unknown };
  const codigo = typeof detalhes.code === "string" ? detalhes.code : "";
  const textoOriginal =
    typeof detalhes.message === "string" ? detalhes.message : "";
  const pista = `${codigo} ${textoOriginal}`.toLowerCase();

  // A rede caiu antes de a gravação chegar ao banco.
  //
  // Estreitado às substrings de rede — sem `error instanceof TypeError` solto
  // (achado de revisão): o try inteiro também cobre o refresh que roda DEPOIS
  // da gravação já ter dado certo (getReviewsByProduct, chamado logo abaixo),
  // e um `TypeError` genérico ali (por exemplo um bug futuro de acesso a
  // propriedade) seria rotulado erradamente como "sem conexão". As três
  // checagens de substring abaixo já cobrem o caso real de rede — mensagem de
  // rede sempre carrega um desses textos — então a condição não precisa do
  // tipo do objeto lançado.
  if (
    pista.includes("failed to fetch") ||
    pista.includes("networkerror") ||
    pista.includes("network request failed") ||
    pista.includes("load failed")
  ) {
    return "Sem conexão com o servidor. Verifique sua internet e tente novamente.";
  }

  // Já existe avaliação desta pessoa para este produto: o gatilho da
  // migration 20261641000000 (tr_avaliacao_uma_por_cliente_e_produto) recusa a
  // segunda com 23505 — é o caso de dois aparelhos que enviam juntos e passam
  // os dois pela conferência de addReview. addReview trata esse código antes
  // de chegar aqui; o ramo fica para qualquer outro chamador.
  if (ehAvaliacaoRepetida(error)) {
    return mensagemDeAvaliacaoRepetida;
  }

  // Sessão inválida ou expirada: só aqui é seguro instruir novo login, porque
  // só aqui reautenticar tem chance real de resolver. PGRST301 = token
  // inválido; PGRST303 = token vencido (PostgREST 13+); 401 = sem sessão.
  if (ehErroDeSessaoNaAvaliacao(error)) {
    return "Não foi possível registrar sua avaliação. Faça login novamente e tente de novo.";
  }

  // Recusa de política de acesso (RLS) ou permissão SEM sinal específico de
  // sessão (42501, "row-level security", "permission denied"): o Postgres
  // devolve este código e esta família de mensagem para qualquer cláusula do
  // WITH CHECK de reviews_insert_policy (20261682000000): (1) auth.uid() !=
  // user_id; (2) enable_reviews desligado pelo lojista; (3) nenhum pedido
  // próprio ENTREGUE com o produto. A policy não diz qual falhou, então nada
  // de "faça login" (nunca resolve 2 e 3) nem de "tente em instantes" (a
  // regra não passa com o tempo): a frase diz a regra.
  if (
    codigo === "42501" ||
    pista.includes("row-level security") ||
    pista.includes("permission denied")
  ) {
    return "Não foi possível enviar sua avaliação. Só dá para avaliar produtos de pedidos entregues, enquanto a loja estiver recebendo avaliações.";
  }

  // Qualquer outra recusa: frase honesta e genérica, sem texto do banco.
  return "Não foi possível enviar sua avaliação agora. Tente novamente em instantes.";
};

export function useReviews() {
  const { user, isAdmin } = useAuth();
  const temSessao = !!user;
  const { isLeader } = useLeaderElection();
  const [reviews, setReviews] = useState<Review[]>([]);
  // Voto é da pessoa, não do produto: não vai para o cache compartilhado.
  const [votosUteis, setVotosUteis] = useState<Set<string>>(() => new Set());
  const votosEmVooRef = useRef(new Set<string>());
  const exclusoesEmVooRef = useRef(new Map<string, Promise<boolean | null>>());
  const [adminReviews, setAdminReviews] = useState<AdminReview[]>(() => {
    return isAdmin && cachedReviewsData ? cachedReviewsData : [];
  });
  const [loading, setLoading] = useState(() => isAdmin && !cachedReviewsData);
  const [erroDaListagemAdmin, setErroDaListagemAdmin] = useState<string | null>(
    null,
  );
  const [erroDaListagemProduto, setErroDaListagemProduto] = useState<
    string | null
  >(null);
  // Produto cuja lista a rede JÁ devolveu (vazia ou não): só então a contagem
  // da tela vem da lista, não da contagem guardada no produto.
  const [produtoRespondido, setProdutoRespondido] = useState<string | null>(
    null,
  );
  const [resumoDasAvaliacoes, setResumoDasAvaliacoes] =
    useState<ResumoDasAvaliacoes | null>(null);
  // Quantas avaliações a página do produto aberto pede ao banco: volta a uma
  // leva ao trocar de produto e sobe a cada "Ver mais avaliações".
  const limiteDaListaRef = useRef(AVALIACOES_POR_LEITURA);
  // O ref barra o segundo toque do mesmo instante (o estado ainda não mudou);
  // o símbolo é o do "ver mais" em voo, e só ele pode encerrar o carregando.
  const carregandoMaisRef = useRef<symbol | null>(null);
  const [carregandoMaisAvaliacoes, setCarregandoMaisAvaliacoes] =
    useState(false);
  const latestProductIdRef = useRef<string | null>(null);
  const produtoRespondidoRef = useRef<{
    productId: string;
    geracao: number;
  } | null>(null);
  const leituraVisivelEmVooRef = useRef(false);
  const reviewsDoProdutoRef = useRef<Review[]>([]);
  const resumoDoProdutoRef = useRef<ResumoDasAvaliacoes | null>(null);
  const rodadaAdminRef = useRef(0);
  const consultaDoProdutoRef = useRef(0);
  const usuarioAtualRef = useRef(user?.id);
  const [donoDasAvaliacoes, setDonoDasAvaliacoes] = useState(user?.id);

  useEffect(() => {
    if (usuarioAtualRef.current === user?.id) return;
    usuarioAtualRef.current = user?.id;
    consultaDoProdutoRef.current++;
    latestProductIdRef.current = null;
    produtoRespondidoRef.current = null;
    leituraVisivelEmVooRef.current = false;
    reviewsDoProdutoRef.current = [];
    resumoDoProdutoRef.current = null;
    setReviews([]);
    setVotosUteis(new Set());
    setAdminReviews([]);
    setErroDaListagemAdmin(null);
    setErroDaListagemProduto(null);
    setProdutoRespondido(null);
    setResumoDasAvaliacoes(null);
    carregandoMaisRef.current = null;
    setCarregandoMaisAvaliacoes(false);
    setLoading(false);
    setDonoDasAvaliacoes(user?.id);
  }, [user?.id]);

  const getReviewsByProduct = useCallback(
    // `silencioso`: releitura de bastidor (depois de gravar a avaliação). Se
    // falhar, não avisa a cliente nem marca a lista como com erro: ela só
    // queria a lista fresca, e o que importava (a gravação) já deu certo.
    // `mensagemDaFalha`: o "Ver mais" é silencioso para a lista (a que está
    // na tela fica), mas a cliente tocou no botão e precisa saber que falhou.
    async (
      productId: string,
      opcoes?: { silencioso?: boolean; mensagemDaFalha?: string },
    ) => {
      if (usuarioAtualRef.current !== user?.id) return;
      const tokenDoCache = Symbol();
      ultimaConsultaDoCachePorProduto.set(productId, tokenDoCache);
      const mudouDeProduto = latestProductIdRef.current !== productId;
      if (mudouDeProduto) {
        setVotosUteis(new Set());
        limiteDaListaRef.current = AVALIACOES_POR_LEITURA;
        carregandoMaisRef.current = null;
        setCarregandoMaisAvaliacoes(false);
        produtoRespondidoRef.current = null;
        setProdutoRespondido(null);
        leituraVisivelEmVooRef.current = false;
      }
      latestProductIdRef.current = productId;
      const limite = limiteDaListaRef.current;
      const consulta = ++consultaDoProdutoRef.current;
      if (!opcoes?.silencioso) {
        leituraVisivelEmVooRef.current = true;
      }
      if (!opcoes?.silencioso || mudouDeProduto) {
        setErroDaListagemProduto(null);
      }
      // Geração do cache ao COMEÇAR: se uma limpeza (Sair, troca de conta)
      // acontecer enquanto a resposta viaja, ela não pode regravar a lista.
      const geracao = geracaoAtualDoCache();
      const jaLidoComSucesso =
        produtoRespondidoRef.current?.productId === productId &&
        produtoRespondidoRef.current.geracao === geracao;
      const atual = () =>
        consulta === consultaDoProdutoRef.current &&
        geracao === geracaoAtualDoCache() &&
        usuarioAtualRef.current === user?.id;

      // 1. SWR Cache Sync
      const cached = getReviewsCache(productId);
      if (cached?.length) {
        const resumoDoCache =
          lerResumoDoBanco(productId)?.resumo ??
          (cached.length >= AVALIACOES_POR_LEITURA
            ? { productId, temMais: true, porNota: null }
            : null);
        reviewsDoProdutoRef.current = cached;
        resumoDoProdutoRef.current = resumoDoCache;
        setReviews(cached);
        // Lista guardada cheia, sem resumo conhecido: pode haver mais no
        // banco. Até a rede responder, a tela usa os números do catálogo.
        setResumoDasAvaliacoes(resumoDoCache);
        setLoading(false);
      } else if (!jaLidoComSucesso && (!opcoes?.silencioso || mudouDeProduto)) {
        reviewsDoProdutoRef.current = [];
        resumoDoProdutoRef.current = null;
        setReviews([]); // Clear previous product reviews if not cached
        setResumoDasAvaliacoes(null);
        setLoading(true);
      }

      try {
        // I-3 (brief hub-0809-g 08/09/2026): sem sessão, a leitura vai pela
        // vitrine pública (`vw_reviews_public`, migration 20261110000000) —
        // ela nunca teve `user_id` para vazar (a RLS de `reviews`, depois da
        // 20261111000000, nem devolveria linha ao visitante). Quem está
        // logado continua lendo a tabela direto, comportamento inalterado.
        const anonimo = !user;

        // Uma a mais que o teto: se ela vier, há mais no banco.
        const { data, error } = await aguardarComPrazo(
          Promise.resolve(
            anonimo
              ? supabase
                  .from("vw_reviews_public" as any)
                  .select("*")
                  .eq("product_id", productId)
                  .order("created_at", { ascending: false })
                  .limit(limite + 1)
              : supabase
                  .from("reviews" as any)
                  .select(`
          *,
          user:public_profiles(nome_publico, avatar_url)
        `)
                  .eq("product_id", productId)
                  .order("created_at", { ascending: false })
                  .limit(limite + 1),
          ),
          15000,
          erroDeConsultaSemResposta,
        );

        if (!atual()) return;
        if (error) throw error;

        const temMais = data.length > limite;
        let porNota: number[] | null = null;
        let veioDaRede = false;
        let versaoAntesDaContagem = versaoDeInvalidacaoDoResumo;
        if (temMais) {
          const entrada = lerResumoDoBanco(productId);
          const agora = Date.now();
          const ttlValido =
            entrada !== undefined &&
            entrada.resumo.porNota !== null &&
            entrada.atualizadoEm !== null &&
            entrada.geracao === geracaoAtualDoCache() &&
            entrada.anonimo === anonimo &&
            agora >= entrada.atualizadoEm &&
            agora - entrada.atualizadoEm < TTL_RESUMO_MS;

          if (ttlValido) {
            porNota = entrada.resumo.porNota;
          } else {
            versaoAntesDaContagem = versaoDeInvalidacaoDoResumo;
            // Falha aqui não derruba a lista, que já chegou: a tela cai nos
            // números do catálogo em vez de mostrar a nota das 20.
            try {
              porNota = await contarPublicadasPorNota(productId, anonimo);
              veioDaRede = true;
            } catch (erroDaContagem) {
              if (atual())
                console.error("Error counting reviews:", erroDaContagem);
            }
            if (!atual()) return;
          }
        }
        // A contagem que falha numa releitura (o "Ver mais", por exemplo) não
        // apaga as barras: vale a última contagem certa do mesmo produto. Sem
        // nenhuma guardada (primeira carga), segue vazia e a tela usa o catálogo.
        if (temMais && !porNota) {
          porNota =
            resumoDoBancoPorProduto.get(productId)?.resumo.porNota ?? null;
        }
        const resumo: ResumoDasAvaliacoes | null = temMais
          ? { productId, temMais, porNota }
          : null;
        if (resumo?.porNota && veioDaRede) {
          gravarResumoDoBanco(productId, {
            resumo,
            atualizadoEm:
              versaoDeInvalidacaoDoResumo === versaoAntesDaContagem
                ? Date.now()
                : null,
            geracao,
            anonimo,
          });
        } else if (!resumo) {
          resumoDoBancoPorProduto.delete(productId);
        }

        const formattedReviews: Review[] = data
          .slice(0, limite)
          .map((item: any) =>
            anonimo
              ? {
                  id: item.id,
                  productId: item.product_id,
                  customerName: item.author_name || "Cliente",
                  customerAvatar: item.author_avatar_url || undefined,
                  rating: item.rating,
                  comment: item.comment,
                  verified: item.verified,
                  helpful: item.helpful,
                  createdAt: item.created_at,
                  merchantReply: item.merchant_reply,
                }
              : {
                  id: item.id,
                  productId: item.product_id,
                  userId: item.user_id,
                  customerName: item.user?.nome_publico || "Cliente",
                  customerAvatar: item.user?.avatar_url || undefined,
                  rating: item.rating,
                  comment: item.comment,
                  verified: item.verified,
                  status: item.status,
                  helpful: item.helpful,
                  createdAt: item.created_at,
                  merchantReply: item.merchant_reply,
                },
          );

        if (latestProductIdRef.current === productId) {
          reviewsDoProdutoRef.current = formattedReviews;
          resumoDoProdutoRef.current = resumo;
          produtoRespondidoRef.current = { productId, geracao };
          leituraVisivelEmVooRef.current = false;
          setReviews(formattedReviews);
          setResumoDasAvaliacoes(resumo);
          setErroDaListagemProduto(null);
          setProdutoRespondido(productId);
        }
        if (ultimaConsultaDoCachePorProduto.get(productId) === tokenDoCache) {
          updateReviewsCacheSeMesmaGeracao(
            productId,
            formattedReviews,
            geracao,
          );
        }
        // A lista já chegou: o "Carregando" não espera a leitura dos votos.
        if (latestProductIdRef.current === productId) setLoading(false);

        // A RPC é void inclusive no voto repetido. Só os próprios registros
        // dizem quais botões já devem nascer marcados, numa consulta em lote.
        if (user && formattedReviews.length > 0) {
          try {
            const votos: { review_id: string }[] = [];
            // Cem ids por endereço, sem ultrapassar o limite do gateway.
            for (let i = 0; i < formattedReviews.length; i += 100) {
              const { data: lote, error: erroDosVotos } =
                await aguardarComPrazo(
                  Promise.resolve(
                    supabase
                      .from("review_votes")
                      .select("review_id")
                      .eq("user_id", user.id)
                      .in(
                        "review_id",
                        formattedReviews
                          .slice(i, i + 100)
                          .map((review) => review.id),
                      ),
                  ),
                  15000,
                  erroDeConsultaSemResposta,
                );
              if (!atual()) return;
              if (erroDosVotos) throw erroDosVotos;
              votos.push(...(lote || []));
            }
            setVotosUteis((atuais) => {
              if (!atual()) return atuais;
              // Não existe desvoto: uma leitura iniciada antes do clique não
              // pode apagar o voto que a RPC acabou de confirmar nesta tela.
              return new Set([
                ...atuais,
                ...(votos || []).map((voto) => voto.review_id),
              ]);
            });
          } catch (erroDosVotos) {
            if (atual())
              console.error("Error fetching review votes:", erroDosVotos);
          }
        }
      } catch (error: any) {
        if (!atual()) return;
        console.error("Error fetching reviews:", error);
        const leituraVisivelEmVoo = leituraVisivelEmVooRef.current;
        leituraVisivelEmVooRef.current = false;
        // Com lista guardada ou já lida com sucesso (inclusive vazia), a
        // releitura que falha não a troca por erro: só vale o erro sem nada
        // confirmado na tela.
        const temListaConfirmada = Boolean(cached?.length) || jaLidoComSucesso;
        if (
          !temListaConfirmada &&
          (!opcoes?.silencioso || leituraVisivelEmVoo)
        ) {
          setErroDaListagemProduto("Não foi possível carregar as avaliações.");
          if (!opcoes?.silencioso) toast.error("Erro ao carregar avaliações.");
        }
        if (opcoes?.mensagemDaFalha) toast.error(opcoes.mensagemDaFalha);
      } finally {
        // Não restaura o token anterior: mesmo uma sucessora que falhou
        // impede a consulta antiga de devolver seu resultado ao cache.
        if (ultimaConsultaDoCachePorProduto.get(productId) === tokenDoCache) {
          ultimaConsultaDoCachePorProduto.delete(productId);
        }
        if (atual() && latestProductIdRef.current === productId) {
          setLoading(false);
        }
      }
    },
    // B1 (laudo Opus PR#484, 08/09/2026): `user?.id`, não `user`. Em
    // produção o `user` do AuthContext vem de `useState` e ganha identidade
    // nova a cada `setUser` (renovação de token, ~1x/h) — isso derrubava e
    // recriava o canal de realtime de avaliações da página de produto e
    // refazia a leitura sem motivo nenhum ter mudado. `user?.id` é estável
    // entre renders e só muda em login/logout de verdade (mesma disciplina
    // de `useDataVault.ts:35`).
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [user?.id],
  );

  // "Ver mais avaliações" depois da última que chegou: relê o produto com
  // uma leva a mais (a mesma leitura de sempre, com prazo, cache e votos).
  // O segundo toque, com uma leva já em voo, não pede de novo.
  const carregarMaisAvaliacoes = useCallback(
    async (productId: string) => {
      if (latestProductIdRef.current !== productId) return;
      if (carregandoMaisRef.current) return;
      const vez = Symbol();
      carregandoMaisRef.current = vez;
      setCarregandoMaisAvaliacoes(true);
      limiteDaListaRef.current += AVALIACOES_POR_LEITURA;
      try {
        await getReviewsByProduct(productId, {
          silencioso: true,
          mensagemDaFalha:
            "Não foi possível carregar mais avaliações. Tente de novo.",
        });
      } finally {
        if (carregandoMaisRef.current === vez) {
          carregandoMaisRef.current = null;
          setCarregandoMaisAvaliacoes(false);
        }
      }
    },
    [getReviewsByProduct],
  );

  const addReview = useCallback(
    async (review: { productId: string; rating: number; comment: string }) => {
      const desmarcar = marcarOperacaoSensivel("envio-de-avaliacao");
      try {
        // ZENITH v21.7: Rely on AuthContext's verified user
        if (!user) {
          toast.error("Você precisa estar logado para avaliar.");
          return null;
        }

        // A conferência "já avaliou?" tem de RESPONDER antes de gravar. Se ela
        // falha (rede caiu, prazo, erro do banco), a tela NÃO grava às cegas:
        // avisa e deixa tentar de novo. O banco também recusa a repetida
        // (20261641000000), mas a conferência evita o envio inútil.
        let conferiu = false;
        let erroDaPreConsulta: unknown = null;
        try {
          const { data: existentes, error: erroDaConsulta } =
            await aguardarComPrazo(
              Promise.resolve(
                supabase
                  .from("reviews" as any)
                  .select("id")
                  .eq("product_id", review.productId)
                  .eq("user_id", user.id)
                  .limit(1),
              ),
              15000,
              erroDeConsultaSemResposta,
            );
          if (!erroDaConsulta && existentes?.length) {
            toast.error(mensagemDeAvaliacaoRepetida);
            // Resultado distinto de falha: o formulário pode concluir sem inserir.
            return { jaAvaliado: true };
          }
          if (erroDaConsulta) {
            erroDaPreConsulta = erroDaConsulta;
            console.error("Error checking existing review:", erroDaConsulta);
          } else {
            conferiu = true;
          }
        } catch (erroDaConferencia) {
          erroDaPreConsulta = erroDaConferencia;
          console.error("Error checking existing review:", erroDaConferencia);
        }
        if (!conferiu) {
          // Sessão vencida na pré-consulta: orienta novo login em vez de culpar a internet.
          toast.error(
            ehErroDeSessaoNaAvaliacao(erroDaPreConsulta)
              ? mensagemAmigavelErroAvaliacao(erroDaPreConsulta)
              : mensagemDaConferenciaQueFalhou,
          );
          return null;
        }

        const { data, error } = await aguardarComPrazo(
          Promise.resolve(
            supabase
              .from("reviews" as any)
              .insert({
                product_id: review.productId,
                user_id: user.id,
                rating: review.rating,
                comment: review.comment,
                // Item 8 do laudo de 29/08: a "Moderação Ativa" é real — toda
                // avaliação nova nasce PENDENTE e só vai ao ar quando a loja
                // aprova (migration 20261031000000: o público não lê pendente;
                // o próprio autor vê a sua). O selo "Verificado" é derivado da
                // compra pelas triggers da 20261030000000, independentemente do
                // status de moderação.
                status: "pendente",
              })
              .select()
              .single(),
          ),
          15000,
          erroDeConsultaSemResposta,
        );

        if (error) throw error;

        invalidarResumoDoBanco(review.productId);
        toast.success(mensagemDeAvaliacaoRecebida);

        // Refresh reviews, em segundo plano e sem aviso de erro: a avaliação
        // já está gravada. Esperar a releitura segurava a folha de avaliar
        // aberta (dava para fechar, reabrir e avaliar o produto de novo) e,
        // se ela falhasse, o aviso vermelho vinha logo depois do de sucesso.
        void getReviewsByProduct(review.productId, { silencioso: true });

        return data;
      } catch (error: any) {
        console.error("Error adding review:", error);
        // O banco recusou a segunda avaliação (dois aparelhos ao mesmo tempo
        // passaram juntos pela conferência): o mesmo resultado dela.
        if (ehAvaliacaoRepetida(error)) {
          toast.error(mensagemDeAvaliacaoRepetida);
          return { jaAvaliado: true };
        }
        if (ehConsultaSemResposta(error) && user) {
          try {
            const { data: conferida, error: erroDaConferencia } =
              await aguardarComPrazo(
                Promise.resolve(
                  supabase
                    .from("reviews" as any)
                    .select("id")
                    .eq("product_id", review.productId)
                    .eq("user_id", user.id)
                    .limit(1)
                    .maybeSingle(),
                ),
                15000,
                erroDeConsultaSemResposta,
              );
            // ReviewForm usa a confirmação para fechar a folha e marcar o item
            // como Avaliado no pedido, sem permitir reenviar o mesmo rascunho.
            if (!erroDaConferencia && conferida) {
              invalidarResumoDoBanco(review.productId);
              toast.success(
                "Já existe uma avaliação sua para este produto. Não conseguimos confirmar este envio.",
              );
              return conferida;
            }
          } catch {
            // Sem confirmação, ainda não sabemos se a avaliação foi recebida.
          }
        }
        toast.error(mensagemAmigavelErroAvaliacao(error));
        return null;
      } finally {
        desmarcar();
      }
    },
    [getReviewsByProduct, user],
  );

  const markHelpful = useCallback(
    async (reviewId: string): Promise<boolean> => {
      if (!user) {
        toast.error("Faça login para marcar como útil.");
        return false;
      }
      const productId = latestProductIdRef.current;
      const geracao = geracaoAtualDoCache();
      const atual = () =>
        geracao === geracaoAtualDoCache() &&
        usuarioAtualRef.current === user.id &&
        latestProductIdRef.current === productId;
      const chave = `${geracao}:${user.id}:${productId}:${reviewId}`;
      if (!productId || !atual() || votosEmVooRef.current.has(chave))
        return false;
      votosEmVooRef.current.add(chave);
      try {
        // Rede "pendurada" conecta e não responde: sem prazo o botão Útil
        // ficava travado para sempre. Estourou = a espera da tela acaba, o
        // servidor pode ter gravado; repetir o toque é seguro (a RPC aceita
        // voto repetido sem somar) e o contador só muda pela releitura.
        const { error } = await aguardarComPrazo(
          Promise.resolve(
            supabase.rpc("increment_helpful" as any, {
              review_id: reviewId,
            }),
          ),
          15000,
          erroDeConsultaSemResposta,
        );
        if (!atual()) return false;
        if (error) throw error;
        setVotosUteis((atuais) =>
          atual() ? new Set([...atuais, reviewId]) : atuais,
        );

        // Sucesso void também significa "já votou". Persistir local + 1
        // inventava um voto; o contador confirmado vem sempre do servidor.
        try {
          // Sem prazo, a releitura segurava a espera do card mesmo com o voto
          // já gravado. Estourou cai no catch abaixo: o voto vale.
          const { data, error: erroDaReleitura } = await aguardarComPrazo(
            Promise.resolve(
              supabase
                .from("reviews")
                .select("helpful")
                .eq("id", reviewId)
                .single(),
            ),
            15000,
            erroDeConsultaSemResposta,
          );
          if (!atual()) return false;
          if (erroDaReleitura) throw erroDaReleitura;
          if (!data) throw new Error("Avaliação indisponível na releitura.");
          setReviews((current) => {
            if (!atual()) return current;
            const updated = current.map((review) =>
              review.id === reviewId
                ? { ...review, helpful: data.helpful ?? 0 }
                : review,
            );
            reviewsDoProdutoRef.current = updated;
            updateReviewsCacheSeMesmaGeracao(productId, updated, geracao);
            return updated;
          });
        } catch (erroDaReleitura) {
          if (!atual()) return false;
          // O voto já foi aceito: falha de leitura mantém o último número
          // confirmado, sem anunciar recusa nem destravar um voto já dado.
          console.error("Error refreshing helpful count:", erroDaReleitura);
        }
        return true;
      } catch (error) {
        if (!atual()) return false;
        console.error("Error marking helpful:", error);
        if (ehConsultaSemResposta(error)) {
          toast.error("Não deu para confirmar seu voto. Tente de novo.");
        } else {
          toast.error("Erro ao marcar como útil.");
        }
        return false;
      } finally {
        votosEmVooRef.current.delete(chave);
      }
    },
    [user],
  );

  const getAllReviews = useCallback(
    async (
      page = 0,
      pageSize = 20,
      filters?: {
        rating?: number | "all";
        search?: string;
        // "pendente" = só a fila de moderação (20261399700000); "sem_resposta" = só as sem resposta da loja
        // (20261399996000); "todas" ou ausente = sem filtro de situação.
        status?: "todas" | "pendente" | "sem_resposta";
        silent?: boolean;
      },
    ) => {
      const rodada = ++rodadaAdminRef.current;
      const geracaoAdmin = lerGeracaoDosCachesDeAdmin();
      const geracao = geracaoAtualDoCache();
      const atual = () =>
        rodada === rodadaAdminRef.current &&
        geracaoAdmin === lerGeracaoDosCachesDeAdmin() &&
        geracao === geracaoAtualDoCache() &&
        usuarioAtualRef.current === user?.id;
      if (!atual()) return;
      try {
        if (!filters?.silent) {
          setLoading(true);
        }

        // High Optimization: If Admin, run single unified RPC on Supabase
        if (isAdmin) {
          // Prazo (13/11/2026): rede que conecta e não responde deixava o
          // `loading` ligado para sempre. Estourou = cai no `catch` abaixo
          // (erro + "Tentar de novo"); só encerra a ESPERA, a leitura não grava.
          const { data, error } = await aguardarComPrazo(
            Promise.resolve(
              (supabase.rpc as any)("get_admin_reviews_paged", {
                // ILIKE com escape padrão (\) no banco: `%` e `_` vão escapados, igual às outras buscas do painel.
                p_search: prepararTextoDeBuscaDoPainel(filters?.search || ""),
                p_rating:
                  filters?.rating !== undefined
                    ? filters.rating.toString()
                    : "all",
                p_page: page,
                p_page_size: pageSize,
                // Só manda p_status com um filtro de situação LIGADO: a lista sem filtro segue chamando com os 4
                // parâmetros de sempre, então a loja que ainda não recebeu a migration 20261399700000 continua abrindo.
                ...(filters?.status === "pendente" ||
                filters?.status === "sem_resposta"
                  ? { p_status: filters.status }
                  : {}),
              }),
            ) as Promise<{ data: unknown; error: unknown }>,
            PRAZO_DA_CONSULTA_DO_PAINEL_MS,
            erroDeConsultaSemResposta,
          );

          if (rodada !== rodadaAdminRef.current) return;
          if (error) throw error;

          const rpcData = data as any;
          const reviewsList = rpcData?.data || [];
          const totalCount = rpcData?.total_count || 0;
          const averageRating = Number(rpcData?.average_rating) || 0;
          // Globais de VERDADE (achado 5 + migration 20261002000000): os
          // cartões "Global/no total" não seguem o filtro. Os campos
          // total_verified/total_replied antigos eram FILTRADOS vestindo
          // nome de global — o par RPC+front corrige a fonte.
          // CORRIGE 2 da revisao 2305: a PRESENCA da chave e o unico sinal de
          // que a RPC nova esta no ar. Number(undefined) || 0 devolve o MESMO
          // zero de loja vazia — zero antes do apply seria lido como "a loja
          // nao tem avaliacao NENHUMA" com a lista cheia embaixo.
          const globaisDisponiveis =
            rpcData != null && "global_total_count" in rpcData;
          const globalTotal = Number(rpcData?.global_total_count) || 0;
          const globalAverageRating =
            Number(rpcData?.global_average_rating) || 0;
          const globalVerifiedCount =
            Number(rpcData?.global_total_verified) || 0;
          const globalRepliedCount = Number(rpcData?.global_total_replied) || 0;

          const formatted: AdminReview[] = reviewsList.map((item: any) => ({
            id: item.id,
            productId: item.product_id,
            userId: item.user_id,
            customerName: item.user?.full_name || "Anônimo",
            productName: item.product?.nome || "Produto removido",
            rating: item.rating,
            comment: item.comment || "",
            verified: item.verified ?? false,
            status: item.status ?? "publicada",
            helpful: item.helpful ?? 0,
            createdAt: item.created_at,
            merchantReply: item.merchant_reply,
          }));

          if (!atual()) return;
          if (isAdmin) {
            setCachedReviewsData(formatted);
          }
          setAdminReviews(formatted);
          setErroDaListagemAdmin(null);
          return {
            reviews: formatted,
            total: totalCount,
            averageRating,
            globalVerifiedCount,
            globalRepliedCount,
            globalTotal,
            globalAverageRating,
            globaisDisponiveis,
          };
        }

        // Guest/Non-admin fallback flow (original)
        let query: any = supabase.from("reviews" as any);

        let profileFilter: string[] = [];
        let productFilter: string[] = [];

        if (filters?.search) {
          // Sanitizar a query para remover caracteres que quebram o parser do PostgREST no .or()
          const sanitizedSearch = filters.search.replace(/[()[\],.:\\]/g, "");
          const q = `%${sanitizedSearch}%`;

          // Pre-fetch profiles and products matching the search query to bypass PostgREST join OR limitation
          // Limited to 25 to prevent URL length overflow (HTTP 414) in PostgREST
          const { data: profiles } = await supabase
            .from("public_profiles")
            .select("id")
            .ilike("nome_publico", q)
            .limit(25);
          const profileIds = profiles?.map((p: any) => p.id) || [];
          profileFilter =
            profileIds.length > 0
              ? profileIds
              : ["00000000-0000-0000-0000-000000000000"];

          const { data: products } = await supabase
            .from("vw_produtos_admin")
            .select("id")
            .ilike("nome", q)
            .limit(25);
          const productIds = products?.map((p: any) => p.id) || [];
          productFilter =
            productIds.length > 0
              ? productIds
              : ["00000000-0000-0000-0000-000000000000"];

          query = query
            .select(
              `
          *,
          user:public_profiles(nome_publico),
          product:produtos(nome)
        `,
              { count: "exact" },
            )
            .or(
              `comment.ilike.${q},user_id.in.(${profileFilter.join(",")}),product_id.in.(${productFilter.join(",")})`,
            );
        } else {
          query = query.select(
            `
          *,
          user:public_profiles(nome_publico),
          product:produtos(nome)
        `,
            { count: "exact" },
          );
        }

        if (filters?.rating && filters.rating !== "all") {
          query = query.eq("rating", filters.rating);
        }

        const { data, error, count } = await query
          .order("created_at", { ascending: false })
          .range(page * pageSize, (page + 1) * pageSize - 1);

        if (error) throw error;

        // Compute dynamic average rating and global statistics for matching filters using optimized database-side RPC
        let averageRating = 0;
        let globalVerifiedCount = 0;
        let globalRepliedCount = 0;

        const { data: metricsData, error: metricsError } = await (
          supabase.rpc as any
        )("get_reviews_metrics", {
          p_search: filters?.search || null,
          p_rating:
            filters?.rating && filters.rating !== "all"
              ? Number(filters.rating)
              : null,
        });

        if (!metricsError && metricsData && metricsData.length > 0) {
          const metrics = metricsData[0];
          averageRating = Number(metrics.average_rating) || 0;
          globalVerifiedCount = Number(metrics.total_verified) || 0;
          globalRepliedCount = Number(metrics.total_replied) || 0;
        } else if (metricsError) {
          console.error(
            "[useReviews] Failed to fetch aggregate metrics via RPC:",
            metricsError,
          );
        }

        const formatted: AdminReview[] = (data || []).map((item: any) => ({
          id: item.id,
          productId: item.product_id,
          userId: item.user_id,
          customerName: item.user?.nome_publico || "Anônimo",
          productName: item.product?.nome || "Produto removido",
          rating: item.rating,
          comment: item.comment || "",
          verified: item.verified ?? false,
          // Item 8: o fallback (rota quando a RPC falha) NÃO pode perder a
          // fila — sem isto, pendente chega undefined e o painel anuncia
          // "nenhuma avaliação na fila" em plena fila.
          status: item.status ?? "publicada",
          helpful: item.helpful ?? 0,
          createdAt: item.created_at,
          merchantReply: item.merchant_reply,
        }));

        if (!atual()) return;
        setAdminReviews(formatted);
        setErroDaListagemAdmin(null);
        return {
          reviews: formatted,
          total: count || 0,
          averageRating,
          globalVerifiedCount,
          globalRepliedCount,
        };
      } catch (error) {
        if (!atual()) return;
        console.error("Error fetching all reviews:", error);
        // Releitura de bastidor: a última lista boa continua na tela e no cache.
        if (filters?.silent) return;
        toast.error("Erro ao carregar avaliações.");
        // Contrato da B2: a lista e o cache da leitura anterior saem, para a
        // falha não parecer o resultado de outro filtro/busca.
        setAdminReviews([]);
        if (isAdmin) setCachedReviewsData([]);
        setErroDaListagemAdmin("Não foi possível carregar as avaliações.");
        return;
      } finally {
        if (atual()) setLoading(false);
      }
    },
    [isAdmin, user?.id],
  );

  const deleteReview = useCallback(
    async (reviewId: string): Promise<boolean | null> => {
      // Laudo 0109 (A-10): devolve booleano — true só quando o banco
      // confirmou; false em falha; null se ausente ou sem acesso (aviso neutro).
      // Sem o retorno, o chamador vibrava "sucesso" em falha igual.
      if (!isAdmin) {
        toast.error("Permissão negada");
        return false;
      }
      const emVoo = exclusoesEmVooRef.current.get(reviewId);
      if (emVoo) return emVoo;
      const operacao = (async () => {
        try {
          // A ausência sem erro também encerra a exclusão: outra chamada pode ter apagado.
          const { data: apagadas, error } = await aguardarComPrazo(
            Promise.resolve(
              supabase
                .from("reviews" as any)
                .delete()
                .eq("id", reviewId)
                .select("id, product_id"),
            ),
            PRAZO_DAS_ACOES_DO_PEDIDO_MS,
            () => erroDeConsultaSemResposta(),
          );

          if (error) throw error;
          if (!apagadas?.length) {
            toast.info(
              "A avaliação já foi excluída ou não está mais acessível.",
            );
            return null;
          }

          invalidarResumoDasLinhas(apagadas);
          setAdminReviews((prev) => prev.filter((r) => r.id !== reviewId));
          // O sino do painel conta avaliações sem resposta e não tem canal.
          window.dispatchEvent(new Event("admin:recontar-avisos"));
          toast.success("Avaliação removida.");
          return true;
        } catch (error) {
          console.error("Error deleting review:", error);
          toast.error(
            ehConsultaSemResposta(error)
              ? "Sem resposta da rede. Confira na lista antes de tentar de novo."
              : "Erro ao remover avaliação.",
          );
          return false;
        }
      })();
      exclusoesEmVooRef.current.set(reviewId, operacao);
      try {
        return await operacao;
      } finally {
        exclusoesEmVooRef.current.delete(reviewId);
      }
    },
    [isAdmin],
  );

  // toggleVerified REMOVIDO (item 7 do laudo de 29/08): o selo "Verificado"
  // é derivado da compra com dinheiro reconhecido pelas triggers da
  // 20261030000000 — interruptor manual significava "alguém clicou".

  // Item 8 do laudo de 29/08: a fila de moderação é REAL — aprovar publica
  // a avaliação pendente (a recusa continua sendo o apagar de sempre).
  const aprovarReview = useCallback(
    async (reviewId: string): Promise<boolean> => {
      // Devolve true só quando o banco confirmou a publicação; false em falha
      // (o toast de erro sai daqui). Sem o retorno, a tela vibrava "sucesso".
      if (!isAdmin) {
        toast.error("Permissão negada");
        return false;
      }
      try {
        // `.select("id, product_id")`: 0 linhas publicadas (política de acesso) vem como sucesso.
        const { data: publicadas, error } = await aguardarComPrazo(
          Promise.resolve(
            supabase
              .from("reviews" as any)
              .update({ status: "publicada" })
              .eq("id", reviewId)
              .select("id, product_id"),
          ),
          PRAZO_DAS_ACOES_DO_PEDIDO_MS,
          () => erroDeConsultaSemResposta(),
        );

        if (error) throw error;
        if (!publicadas?.length)
          throw new Error("Nenhuma avaliação publicada.");

        invalidarResumoDasLinhas(publicadas);
        setAdminReviews((prev) =>
          prev.map((r) =>
            r.id === reviewId ? { ...r, status: "publicada" as const } : r,
          ),
        );
        // O aviso "aguardando aprovação" do sino sai quando a avaliação é publicada.
        window.dispatchEvent(new Event("admin:recontar-avisos"));
        toast.success("Avaliação publicada.");
        return true;
      } catch (error) {
        console.error("Error approving review:", error);
        toast.error(
          ehConsultaSemResposta(error)
            ? "Sem resposta da rede. Confira na lista antes de tentar de novo."
            : "Erro ao publicar avaliação.",
        );
        return false;
      }
    },
    [isAdmin],
  );

  const addMerchantReply = useCallback(
    async (reviewId: string, reply: string) => {
      if (!isAdmin) {
        toast.error("Permissão negada");
        return false;
      }
      try {
        // ZENITH v21.7: Rely on AuthContext's verified user
        if (!user?.id) {
          toast.error("Administrador não autenticado.");
          return false;
        }

        // A resposta vira texto público: o teto vale aqui também, porque o
        // `maxLength` do campo não segura texto colado. Recusa sem chamar o
        // servidor; o problema é o texto, não a rede.
        if (reply.length > TETO_DA_RESPOSTA_DA_LOJA) {
          toast.error(
            `A resposta passou de ${TETO_DA_RESPOSTA_DA_LOJA} caracteres. Encurte o texto e envie de novo.`,
          );
          return false;
        }

        // 1. Execute Atomic Reply & Log via RPC
        const { error } = await aguardarComPrazo(
          Promise.resolve(
            (supabase.rpc as any)("reply_review_atomic", {
              p_review_id: reviewId,
              p_reply: reply,
            }),
          ) as Promise<{ error: unknown }>,
          PRAZO_DAS_ACOES_DO_PEDIDO_MS,
          () => erroDeConsultaSemResposta(),
        );

        if (error) throw error;

        // A função do banco devolve vazio mesmo quando não achou a avaliação
        // (excluída em outro aparelho): confere que ela ainda existe. Se esta
        // conferência falhar, vale o que o banco aceitou — só uma lista vazia
        // e sem erro prova que nada foi gravado.
        let aindaExiste: unknown = null;
        let erroDaConferencia: unknown = null;
        try {
          ({ data: aindaExiste, error: erroDaConferencia } =
            await aguardarComPrazo(
              Promise.resolve(
                supabase
                  .from("reviews" as any)
                  .select("id")
                  .eq("id", reviewId),
              ),
              PRAZO_DAS_ACOES_DO_PEDIDO_MS,
              () => erroDeConsultaSemResposta(),
            ));
        } catch {
          erroDaConferencia = true;
        }
        if (
          !erroDaConferencia &&
          Array.isArray(aindaExiste) &&
          !aindaExiste.length
        ) {
          setAdminReviews((prev) => prev.filter((r) => r.id !== reviewId));
          window.dispatchEvent(new Event("admin:recontar-avisos"));
          // A tela de avaliações descarta o rascunho desta avaliação.
          window.dispatchEvent(
            new CustomEvent(EVENTO_AVALIACAO_EXCLUIDA, {
              detail: { id: reviewId },
            }),
          );
          toast.error(
            "Esta avaliação já foi excluída. A resposta não foi enviada.",
          );
          return false;
        }

        // 2. Optimistic Update
        setAdminReviews((prev) =>
          prev.map((r) =>
            r.id === reviewId ? { ...r, merchantReply: reply } : r,
          ),
        );

        window.dispatchEvent(new Event("admin:recontar-avisos"));
        toast.success("Resposta enviada com sucesso!");
        return true;
      } catch (error) {
        console.error("Error adding merchant reply:", error);
        const erro = error as { code?: unknown; status?: unknown } | null;
        toast.error(
          erro?.code === "42501" || erro?.status === 403
            ? MENSAGEM_SESSAO_OU_PERMISSAO
            : mensagemDeErroDeSessaoDoPainel(error)
              ? "Sua sessão expirou. Se a resposta ainda estiver na tela, copie o texto antes de entrar de novo. Depois, publique a resposta."
              : ehConsultaSemResposta(error)
                ? "Sem resposta da rede. Confira na lista antes de tentar de novo."
                : "Erro ao enviar resposta.",
        );
        return false;
      }
    },
    [user?.id, isAdmin],
  );

  const removerAvaliacaoDaListaDoProduto = useCallback(
    (productId: string | undefined, id: unknown): boolean => {
      if (
        !productId ||
        latestProductIdRef.current !== productId ||
        typeof id !== "string"
      )
        return false;
      const geracao = geracaoAtualDoCache();
      const estavaNaLista = reviewsDoProdutoRef.current.some(
        (r) => r.id === id,
      );
      if (estavaNaLista) {
        const filtrada = reviewsDoProdutoRef.current.filter((r) => r.id !== id);
        reviewsDoProdutoRef.current = filtrada;
        updateReviewsCacheSeMesmaGeracao(productId, filtrada, geracao);
        invalidarResumoDoBanco(productId);
      } else if (
        resumoDoProdutoRef.current?.productId === productId &&
        resumoDoProdutoRef.current.temMais
      ) {
        // Lista parcial (ex.: 20 mais recentes): exclusão fora da leva pode
        // ser deste produto e muda nota média e barras do resumo.
        invalidarResumoDoBanco(productId);
      }
      setReviews((atuais) => {
        if (
          latestProductIdRef.current !== productId ||
          geracao !== geracaoAtualDoCache()
        )
          return atuais;
        if (!atuais.some((r) => r.id === id)) return atuais;
        const filtrada = atuais.filter((r) => r.id !== id);
        reviewsDoProdutoRef.current = filtrada;
        updateReviewsCacheSeMesmaGeracao(productId, filtrada, geracao);
        return filtrada;
      });
      setVotosUteis((atuais) => {
        if (!atuais.has(id)) return atuais;
        const proximo = new Set(atuais);
        proximo.delete(id);
        return proximo;
      });
      return estavaNaLista;
    },
    [],
  );

  const subscribeToReviews = useCallback(
    (
      onChange?: () => void,
      productId?: string,
      opcoes?: OpcoesDaAssinaturaDoPainel,
    ) => {
      const channelId = productId ? `reviews_prod_${productId}` : "reviews_all";

      // Visitante SEM LOGIN não abre canal de tempo real (teto de conexões do
      // plano na Black Friday): vê a avaliação nova ao voltar à aba, com
      // intervalo mínimo entre leituras. Vale para toda aba, líder ou não: sem
      // canal, a líder não tem o que repassar às outras.
      if (!temSessao) {
        return aoVoltarAAba(() => {
          if (onChange) {
            return onChange();
          }
          if (productId) {
            return getReviewsByProduct(productId, { silencioso: true });
          }
          return getAllReviews(0, 20, { silent: true });
        });
      }

      // Tela do PAINEL (todas as avaliações) numa aba SEGUIDORA: abre o próprio
      // canal em vez de esperar o repasse da líder (que pode ser a vitrine; o
      // AdminLayout não tem canal de avaliações). Só admin, só sem produto, só
      // com a aba visível; a líder segue pelo ramo de baixo (um canal só por
      // aba). Nome próprio: não colide com o `reviews_all` da líder quando a
      // aba vira líder e o canal velho ainda está sendo fechado.
      if (
        opcoes?.independenteDaLideranca &&
        isAdmin &&
        !productId &&
        !isLeader
      ) {
        return assinarEnquantoVisivel((reabertura) => {
          const nomeDoCanal = "reviews_all_painel";
          let encerrado = false;
          let canalDoPainel: ReturnType<typeof supabase.channel> | null = null;
          const reler = () => {
            if (encerrado) return;
            if (onChange) {
              onChange();
            } else {
              getAllReviews(0, 20, { silent: true });
            }
          };
          const throttleReler = criarThrottleLeadingTrailing<
            [string | undefined]
          >(
            (alvo) => {
              if (encerrado) return;
              invalidarResumoDoBanco(alvo);
              reler();
            },
            undefined,
            ([atual], [proximo]) => [atual === proximo ? atual : undefined],
          );
          abrirAposSaidaDoCanal(
            nomeDoCanal,
            () => !encerrado,
            () => {
              const novoCanal = supabase
                .channel(nomeDoCanal)
                .on(
                  "postgres_changes",
                  { event: "*", schema: "public", table: "reviews" },
                  (payload) => {
                    if (encerrado) return;
                    const alvo = extrairProductIdDoPayload(payload);
                    invalidarResumoDoBanco(alvo);
                    throttleReler.disparar(alvo);
                  },
                );
              novoCanal.subscribe(
                aoMudarOStatusDoCanalDoPainel(
                  nomeDoCanal,
                  () => {
                    invalidarResumoDoBanco();
                    reler();
                  },
                  reabertura,
                ),
              );
              canalDoPainel = novoCanal;
            },
          );
          return () => {
            encerrado = true;
            throttleReler.cancelar();
            if (canalDoPainel) {
              void registrarSaidaDoCanal(nomeDoCanal, canalDoPainel);
              canalDoPainel = null;
            }
          };
        });
      }

      let encerrado = false;
      let channel: ReturnType<typeof supabase.channel> | null = null;
      let listener: any = null;

      const notificarMudanca = () => {
        if (encerrado) return;
        if (onChange) {
          onChange();
        } else if (productId) {
          getReviewsByProduct(productId, { silencioso: true });
        } else {
          getAllReviews(0, 20, { silent: true });
        }
      };

      const throttleEvento = criarThrottleLeadingTrailing<
        [unknown, string | undefined, boolean]
      >(
        (payload, alvoInvalidacao, repassarNoBc) => {
          if (encerrado) return;
          invalidarResumoDoBanco(alvoInvalidacao);
          if (repassarNoBc) {
            bc?.postMessage({ type: "reviews_change", productId, payload });
          }
          notificarMudanca();
        },
        undefined,
        (
          [payloadAtual, alvoAtual, repassarAtual],
          [proxPayload, proxAlvo, proxRepassar],
        ) => [
          proxRepassar ? proxPayload : payloadAtual,
          alvoAtual === proxAlvo ? alvoAtual : undefined,
          repassarAtual || proxRepassar,
        ],
      );
      const throttleSeguidora = criarThrottleLeadingTrailing<
        [string | undefined]
      >(
        (alvo) => {
          if (encerrado) return;
          invalidarResumoDoBanco(alvo);
          notificarMudanca();
        },
        undefined,
        ([atual], [proximo]) => [atual === proximo ? atual : undefined],
      );

      if (isLeader) {
        abrirAposSaidaDoCanal(
          channelId,
          () => !encerrado,
          () => {
            console.log(
              `[Realtime-Reviews] Leader tab subscribing to: ${channelId}`,
            );
            const novoCanal = supabase.channel(channelId).on(
              "postgres_changes",
              {
                event: "*",
                schema: "public",
                table: "reviews",
                ...(productId ? { filter: `product_id=eq.${productId}` } : {}),
              },
              (payload) => {
                if (encerrado) return;
                console.log(
                  "[Realtime-Reviews] Review change:",
                  payload.eventType,
                );
                if (payload.eventType === "DELETE") {
                  // No produto, o ouvinte sem filtro abaixo cuida da exclusão.
                  if (productId) return;
                  const avaliacaoExcluidaId =
                    extrairIdExcluidoDoPayload(payload);
                  const alvo = extrairProductIdDoPayload(payload);
                  invalidarResumoDoBanco(alvo);
                  if (avaliacaoExcluidaId) {
                    bc?.postMessage({
                      type: "reviews_change",
                      avaliacaoExcluidaId,
                    });
                  }
                  throttleEvento.disparar(payload, alvo, !avaliacaoExcluidaId);
                  return;
                }
                const alvo = productId ?? extrairProductIdDoPayload(payload);
                invalidarResumoDoBanco(alvo);
                throttleEvento.disparar(payload, alvo, true);
              },
            );

            if (productId) {
              // Com replica identity default, o DELETE traz só a PK. O filtro
              // por produto acima não identifica a linha: confira o id na lista
              // local; quando há mais avaliações além da leva carregada
              // (`temMais`), uma exclusão fora dela ainda pode ser deste
              // produto e precisa invalidar e reler o resumo.
              novoCanal.on(
                "postgres_changes",
                { event: "DELETE", schema: "public", table: "reviews" },
                (payload: {
                  eventType?: string;
                  old?: { id?: unknown; product_id?: unknown };
                }) => {
                  if (encerrado) return;
                  if (payload.eventType && payload.eventType !== "DELETE")
                    return;
                  const avaliacaoExcluidaId =
                    extrairIdExcluidoDoPayload(payload);
                  if (!avaliacaoExcluidaId) return;
                  const alvo = extrairProductIdDoPayload(payload);
                  if (alvo && alvo !== productId) {
                    invalidarResumoDoBanco(alvo);
                    bc?.postMessage({
                      type: "reviews_change",
                      avaliacaoExcluidaId,
                    });
                    return;
                  }
                  const removeu = removerAvaliacaoDaListaDoProduto(
                    productId,
                    avaliacaoExcluidaId,
                  );
                  if (!removeu) {
                    invalidarResumoDoBanco(alvo);
                  }
                  if (
                    resumoDoProdutoRef.current?.productId === productId &&
                    resumoDoProdutoRef.current.temMais
                  ) {
                    throttleEvento.disparar(payload, productId, false);
                  }
                  // Sem etiqueta de produto: a aba seguidora pode estar em
                  // outro produto ou no painel.
                  bc?.postMessage({
                    type: "reviews_change",
                    avaliacaoExcluidaId,
                  });
                },
              );
            }

            // Só o socket cai e volta (a rede segue): a avaliação que entrou no
            // intervalo não chega por evento. Voltando de uma queda, relê UMA vez
            // e avisa as outras abas; a 1ª confirmação não relê (já foi lida).
            let caiu = false;
            novoCanal.subscribe((status: any, err?: any) => {
              if (encerrado) return;
              if (status !== "SUBSCRIBED") caiu = true;
              if (status === "SUBSCRIBED") {
                console.log("[Realtime-Reviews] Active: %s", channelId);
                if (caiu) {
                  caiu = false;
                  invalidarResumoDoBanco(productId);
                  bc?.postMessage({ type: "reviews_change", productId });
                  notificarMudanca();
                }
              } else if (status === "CHANNEL_ERROR") {
                const errMessage =
                  err?.message || (typeof err === "string" ? err : "");
                const isNormalClose =
                  errMessage.includes("1000") || errMessage.includes("normal");
                const isAbnormalClose =
                  errMessage.includes("1006") ||
                  errMessage.includes("abnormal");
                if (isNormalClose) {
                  console.log(
                    "[Realtime-Reviews] Channel closed normally in %s (socket closed: 1000)",
                    channelId,
                  );
                } else if (isAbnormalClose) {
                  console.warn(
                    "[Realtime-Reviews] Channel closed abnormally in %s (socket closed: 1006). SDK will auto-reconnect.",
                    channelId,
                  );
                } else {
                  console.error(
                    "[Realtime-Reviews] Error in %s:",
                    channelId,
                    err?.message || err,
                  );
                }
              }
            });
            channel = novoCanal;
          },
        );
      } else {
        console.log(
          "[Realtime-Reviews] Secondary tab listening via BroadcastChannel: %s",
          channelId,
        );
        if (bc) {
          listener = (event: MessageEvent) => {
            if (event.data?.type !== "reviews_change") return;
            if (
              productId &&
              typeof event.data?.avaliacaoExcluidaId === "string" &&
              event.data.avaliacaoExcluidaId
            ) {
              const removeu = removerAvaliacaoDaListaDoProduto(
                productId,
                event.data.avaliacaoExcluidaId,
              );
              if (!removeu) {
                invalidarResumoDoBanco();
              }
              if (
                resumoDoProdutoRef.current?.productId === productId &&
                resumoDoProdutoRef.current.temMais
              ) {
                throttleSeguidora.disparar(productId);
              }
              return;
            }
            const produtoDoAviso =
              typeof event.data?.productId === "string" && event.data.productId
                ? event.data.productId
                : extrairProductIdDoPayload(event.data?.payload);
            invalidarResumoDoBanco(produtoDoAviso);
            // Sem produto = painel (todas as avaliações): aceita o aviso de
            // QUALQUER produto, porque o líder pode ser a aba de um produto e
            // o aviso dele carrega só o id desse produto. Com produto, só o
            // aviso do próprio produto acorda a página.
            if (!productId || produtoDoAviso === productId) {
              console.log(
                "[Realtime-Reviews-Secondary] Received change signal from Leader tab",
              );
              throttleSeguidora.disparar(productId ?? produtoDoAviso);
            }
          };
          bc.addEventListener("message", listener);
        }
      }

      return () => {
        encerrado = true;
        throttleEvento.cancelar();
        throttleSeguidora.cancelar();
        if (channel) {
          console.log(`[Realtime-Reviews] Cleaning up channel: ${channelId}`);
          void registrarSaidaDoCanal(channelId, channel);
          channel = null;
        }
        if (listener && bc) {
          console.log(
            `[Realtime-Reviews] Cleaning up BroadcastChannel listener: ${channelId}`,
          );
          bc.removeEventListener("message", listener);
        }
      };
    },
    [
      temSessao,
      isLeader,
      isAdmin,
      getReviewsByProduct,
      getAllReviews,
      removerAvaliacaoDaListaDoProduto,
    ],
  );

  return {
    userIdAtual: user?.id,
    reviews: donoDasAvaliacoes === user?.id ? reviews : [],
    resumoDasAvaliacoes:
      donoDasAvaliacoes === user?.id ? resumoDasAvaliacoes : null,
    votosUteis:
      donoDasAvaliacoes === user?.id && user ? votosUteis : new Set<string>(),
    adminReviews: donoDasAvaliacoes === user?.id && isAdmin ? adminReviews : [],
    loading,
    erroDaListagemAdmin,
    erroDaListagemProduto,
    produtoRespondido,
    getReviewsByProduct,
    carregandoMaisAvaliacoes,
    carregarMaisAvaliacoes,
    addReview,
    markHelpful,
    getAllReviews,
    deleteReview,
    aprovarReview,
    addMerchantReply,
    subscribeToReviews,
  };
}
