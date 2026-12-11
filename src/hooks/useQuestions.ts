import { useAuth } from "@/hooks/useAuth";
import { useLeaderElection } from "@/hooks/useLeaderElection";
import { marcarOperacaoSensivel } from "@/lib/atualizacao/operacao-sensivel";
import { aoVoltarAAba } from "@/lib/atualizar-ao-voltar-a-aba";
import {
  geracaoDoCacheDePerguntas,
  getQuestionsCache,
  updateQuestionsCache,
} from "@/lib/cache-de-perguntas";
import { criarCanalDeAbas } from "@/lib/canal-de-abas";
import {
  type OpcoesDaAssinaturaDoPainel,
  aoMudarOStatusDoCanalDoPainel,
  assinarEnquantoVisivel,
} from "@/lib/canal-do-painel-independente";
import { mensagemDeErroDeSessaoDoPainel } from "@/lib/erro-de-sessao-do-painel";
import { nomePublicoDe } from "@/lib/nome-publico";
import {
  PRAZO_DAS_ACOES_DO_PEDIDO_MS,
  PRAZO_DA_CONSULTA_DO_PAINEL_MS,
  aguardarComPrazo,
  ehConexaoCaiuSemResposta,
  ehConsultaSemResposta,
  erroDeConsultaSemResposta,
} from "@/lib/prazo-da-requisicao";
import {
  abrirAposSaidaDoCanal,
  registrarSaidaDoCanal,
} from "@/lib/realtime-saidas";
import { supabase } from "@/lib/supabase";
import { taxaDeResposta } from "@/lib/taxa-de-resposta";
import { TETO_DA_RESPOSTA_DA_LOJA } from "@/lib/teto-da-resposta-da-loja";
import { prepararTextoDeBuscaDoPainel } from "@/lib/texto-de-busca-do-painel";
import { criarThrottleLeadingTrailing } from "@/lib/throttle-realtime";
import { gerarUuidV4 } from "@/lib/uuid-v4";
import type { Database } from "@/types/database.types";
import {
  cachedQuestionsData,
  lerGeracaoDosCachesDeAdmin,
  setCachedQuestionsData,
} from "@/utils/admin_cache";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

export interface Question {
  id: string;
  // I-3 (brief hub-0809-g 08/09/2026): sem sessão, o autor não vem mais do
  // banco (`vw_questions_public` nunca teve `user_id`) — o visitante
  // continua vendo a pergunta, só sem o id de quem escreveu.
  userId?: string;
  productId: string;
  productName?: string;
  productImage?: string;
  customerName: string;
  customerAvatar?: string;
  question: string;
  createdAt: string;
  isVerified?: boolean;
  answers: Answer[];
}

export interface Answer {
  id: string;
  questionId: string;
  answer: string;
  createdAt: string;
  role?: string;
}

/**
 * Resultado de `getQAStats` com o estado da consulta explícito.
 *
 * O cliente do Supabase não lança exceção: quando a consulta falha, ele
 * devolve `{ count: null, error }`. Tratar essa falha com `|| 0` fazia o
 * "não sei" (erro) vestir a fantasia do "não há nenhum" (zero real) — e o
 * cartão de Perguntas anunciava "Fila Limpa" com cliente esperando resposta.
 * Os três estados (falha, com perguntas, vazia de verdade) precisam chegar
 * distinguíveis a quem consome.
 */
export type QAStatsResult =
  | {
      status: "ok";
      total: number;
      pending: number;
      answered: number;
      rate: number;
    }
  | { status: "error"; error: unknown };

const bc = criarCanalDeAbas("ikcous_questions_sync");

/**
 * C4 (laudo novos-ângulos 01/09): decide se um evento de resposta acorda a
 * página de produto aberta. A tabela `answers` não tem `product_id`, então
 * o filtro é pelas perguntas QUE A PÁGINA JÁ CARREGOU: resposta de pergunta
 * de fora não refaz a leitura.
 *
 * Passam de propósito (conservador — um refetch a mais é melhor que uma
 * resposta que não aparece):
 * - evento sem `question_id`: DELETE real replica só a PK no `old`;
 * - página que ainda não carregou as próprias perguntas (conjunto nulo).
 */
const respostaAcordaAPagina = (
  questionId: string | undefined,
  perguntasDoProduto: Set<string> | null,
): boolean => {
  if (questionId === undefined) return true;
  if (perguntasDoProduto === null) return true;
  return perguntasDoProduto.has(questionId);
};

/** Uma das duas contagens de `getQAStats`: todas, ou só as sem resposta. */
const contarPerguntas = (soPendentes: boolean) => {
  const consulta = supabase
    .from("vw_questions_with_answers_count" as any)
    .select("*", { count: "exact", head: true });
  return Promise.resolve(
    soPendentes ? consulta.eq("answers_count", 0) : consulta,
  ) as Promise<{ count: number | null; error: unknown }>;
};

// Loja grande (26/11/2026): a página do produto lê as perguntas em levas (as
// mais recentes primeiro), nunca o produto inteiro de uma vez. "Ver mais
// perguntas" sobe o teto em mais uma leva (`carregarMaisPerguntas`), como as
// avaliações; o painel lista todas, em páginas.
export const PERGUNTAS_POR_LEITURA = 20;

type ContextoDoProduto = { productId: string; conta: string | undefined };

type ListaDoProduto = {
  contexto: ContextoDoProduto;
  lidas: Question[];
  enviadasConfirmadas: ReadonlyMap<
    string,
    { pergunta: Question; ordemDaConfirmacao: number }
  >;
  listaLidaComSucesso: boolean | null;
  carregando: boolean;
  tentandoDeNovo: boolean;
};

export function useQuestions(produtoDaTela?: string) {
  const { user, isAdmin, profile } = useAuth();
  const temSessao = !!user;
  const { isLeader } = useLeaderElection();
  const exclusoesEmVooRef = useRef(new Map<string, Promise<boolean | null>>());
  const [questions, setQuestions] = useState<Question[]>(() => {
    return isAdmin && cachedQuestionsData ? cachedQuestionsData : [];
  });
  const [loading, setLoading] = useState(() => isAdmin && !cachedQuestionsData);
  const [listaDoProduto, setListaDoProduto] = useState<ListaDoProduto | null>(
    null,
  );
  const contextoDoProdutoRef = useRef<ContextoDoProduto | null>(null);
  const tentativaManualRef = useRef(false);
  // Relógio local: leitura e confirmação ocorridas no mesmo milissegundo
  // ainda têm uma ordem inequívoca.
  const ordemDaConfirmacaoRef = useRef(0);
  // Mesmo contrato do `erroDaListagemAdmin` de useReviews: a busca da LISTA do
  // painel falhou. Sem isto a tela mostrava a lista da busca anterior, ou
  // "Fila de perguntas limpa" com pergunta esperando resposta.
  const [erroDaListagemAdmin, setErroDaListagemAdmin] = useState<string | null>(
    null,
  );
  // Quantas perguntas a página do produto aberto pede ao banco: volta a uma
  // leva ao trocar de produto ou de conta e sobe a cada "Ver mais perguntas".
  const limiteDaListaRef = useRef(PERGUNTAS_POR_LEITURA);
  const [haMaisPerguntas, setHaMaisPerguntas] = useState(false);
  // O ref barra o segundo toque do mesmo instante (o estado ainda não mudou);
  // o símbolo é o do "ver mais" em voo, e só ele pode encerrar o carregando.
  const carregandoMaisRef = useRef<symbol | null>(null);
  const [carregandoMaisPerguntas, setCarregandoMaisPerguntas] = useState(false);
  // C4 (laudo 0109): ids das perguntas do produto que ESTA instância
  // carregou por último — é o conjunto contra o qual o canal de `answers`
  // é filtrado. `null` = página ainda não carregou (deixa passar).
  const questionIdsDoProdutoRef = useRef<Set<string> | null>(null);
  // Espelho síncrono das perguntas confirmadas localmente (id -> ordem) para
  // preservar seus ids em `questionIdsDoProdutoRef` quando uma leitura em voo
  // termina antes de trazê-las do banco.
  const enviadasConfirmadasRef = useRef(new Map<string, number>());
  const productQuestionsAbortControllerRef = useRef<AbortController | null>(
    null,
  );
  const allQuestionsAbortControllerRef = useRef<AbortController | null>(null);

  const conta = user?.id;
  const abrirListaDoProduto = useCallback(
    (productId: string, carregarSemCopia: boolean) => {
      const anterior = contextoDoProdutoRef.current;
      if (anterior?.productId === productId && anterior.conta === conta)
        return anterior;

      const contexto = { productId, conta };
      contextoDoProdutoRef.current = contexto;
      enviadasConfirmadasRef.current = new Map();
      tentativaManualRef.current = false;
      limiteDaListaRef.current = PERGUNTAS_POR_LEITURA;
      carregandoMaisRef.current = null;
      setCarregandoMaisPerguntas(false);
      setHaMaisPerguntas(false);

      const copia = getQuestionsCache(productId, conta);
      setListaDoProduto({
        contexto,
        lidas: copia ?? [],
        enviadasConfirmadas: new Map(),
        listaLidaComSucesso: null,
        carregando: carregarSemCopia && copia === null,
        tentandoDeNovo: false,
      });
      return contexto;
    },
    [conta],
  );

  const alterarListaDoProduto = useCallback(
    (
      contexto: ContextoDoProduto,
      alterar: (anterior: ListaDoProduto) => ListaDoProduto,
    ) => {
      setListaDoProduto((anterior) =>
        anterior?.contexto === contexto ? alterar(anterior) : anterior,
      );
    },
    [],
  );

  const getQuestionsByProduct = useCallback(
    // `mensagemDaFalha`: o "Ver mais" é silencioso para a lista (a que está
    // na tela fica), mas a cliente tocou no botão e precisa saber que falhou.
    async (
      productId: string,
      opcoes?: {
        silencioso?: boolean;
        mensagemDaFalha?: string;
        tentativaManual?: boolean;
        marcarErroNaFalha?: boolean;
      },
    ) => {
      const contexto = abrirListaDoProduto(productId, !opcoes?.silencioso);
      if (opcoes?.tentativaManual) {
        if (tentativaManualRef.current) return;
        tentativaManualRef.current = true;
        alterarListaDoProduto(contexto, (anterior) => ({
          ...anterior,
          tentandoDeNovo: true,
        }));
      }
      const limite = limiteDaListaRef.current;
      // Ressalva 1 da revisão da frente C4: durante a recarga o conjunto é
      // o ANTIGO — uma resposta a pergunta criada depois da última carga
      // seria descartada e ficaria invisível até o próximo evento. Anulando
      // o conjunto, a janela de carga inteira vira "passa tudo": a mesma
      // semântica conservadora de página que ainda não carregou.
      questionIdsDoProdutoRef.current = null;

      if (productQuestionsAbortControllerRef.current) {
        productQuestionsAbortControllerRef.current.abort();
      }
      productQuestionsAbortControllerRef.current = new AbortController();
      const signal = productQuestionsAbortControllerRef.current.signal;
      const ultimaConfirmacaoNoInicio = ordemDaConfirmacaoRef.current;
      const geracaoDaLeitura = geracaoDoCacheDePerguntas();

      const registrarLeitura = (lidas: Question[], temMais: boolean) => {
        if (
          signal.aborted ||
          contextoDoProdutoRef.current !== contexto ||
          geracaoDaLeitura !== geracaoDoCacheDePerguntas()
        )
          return;
        const idsLidos = new Set(lidas.map((q) => q.id));
        const proximasConfirmadas = new Map<string, number>();
        for (const [id, ordem] of enviadasConfirmadasRef.current) {
          if (
            !idsLidos.has(id) &&
            (temMais || ordem > ultimaConfirmacaoNoInicio)
          ) {
            proximasConfirmadas.set(id, ordem);
          }
        }
        enviadasConfirmadasRef.current = proximasConfirmadas;
        questionIdsDoProdutoRef.current = new Set([
          ...idsLidos,
          ...proximasConfirmadas.keys(),
        ]);
        tentativaManualRef.current = false;
        alterarListaDoProduto(contexto, (anterior) => ({
          ...anterior,
          lidas,
          listaLidaComSucesso: true,
          carregando: false,
          tentandoDeNovo: false,
          enviadasConfirmadas: new Map(
            [...anterior.enviadasConfirmadas].filter(
              ([id, enviada]) =>
                !idsLidos.has(id) &&
                (temMais ||
                  enviada.ordemDaConfirmacao > ultimaConfirmacaoNoInicio),
            ),
          ),
        }));
        setHaMaisPerguntas(temMais);
        updateQuestionsCache(productId, contexto.conta, lidas);
      };

      // I-3 (brief hub-0809-g 08/09/2026): sem sessão, a leitura vai pela
      // vitrine pública (`vw_questions_public`, migration 20261110000000) —
      // ela nunca teve `user_id` para vazar. O selo "Comprador" NÃO vem da
      // view (correção B2 do laudo Opus PR#484, 08/09/2026): calculá-lo lá
      // dentro exigia um `EXISTS` sobre `marketplace_orders`/
      // `marketplace_order_items` rodando com o crachá do dono da view — e
      // isso atravessava a RLS de pedidos, que hoje NEGA `anon` nas duas
      // tabelas (sem policy para o papel). O visitante nunca via o selo
      // antes desta frente (a consulta que o calcula sempre devolvia zero
      // linhas para ele); o selo sem sessão fica sempre `false`, mesmo
      // comportamento de hoje. As respostas da loja vêm de uma segunda
      // consulta em `answers` (tabela já 100% pública, inalterada nesta
      // frente). Quem está logado (inclusive admin) continua na tabela, sem
      // mudança — o selo dele segue calculado pelo caminho de sempre.
      const anonimo = !user;

      try {
        if (anonimo) {
          // Uma a mais que o teto: se ela vier, há mais no banco.
          const { data: lidas, error } = await aguardarComPrazo(
            Promise.resolve(
              supabase
                .from("vw_questions_public" as any)
                .select("*")
                .eq("product_id", productId)
                .order("created_at", { ascending: false })
                .limit(limite + 1)
                .abortSignal(signal),
            ),
            15000,
            erroDeConsultaSemResposta,
          );

          if (error) throw error;
          if (!lidas) return;
          const temMais = lidas.length > limite;
          const data = lidas.slice(0, limite);

          const questionIds = data.map((q: any) => q.id);
          const answersByQuestion = new Map<string, any[]>();
          // Cada endereço leva no máximo cem ids.
          for (let i = 0; i < questionIds.length; i += 100) {
            const { data: answersData, error: answersError } =
              await aguardarComPrazo(
                Promise.resolve(
                  supabase
                    .from("answers" as any)
                    .select("id, question_id, answer, created_at")
                    .in("question_id", questionIds.slice(i, i + 100))
                    .abortSignal(signal),
                ),
                15000,
                erroDeConsultaSemResposta,
              );
            if (answersError) throw answersError;
            if (answersData) {
              for (const ans of answersData as any[]) {
                const lista = answersByQuestion.get(ans.question_id) || [];
                lista.push(ans);
                answersByQuestion.set(ans.question_id, lista);
              }
            }
          }

          const formattedQuestions: Question[] = data.map((item: any) => ({
            id: item.id,
            userId: undefined,
            productId: item.product_id,
            customerName: item.author_name || "Cliente",
            customerAvatar: item.author_avatar_url || undefined,
            question: item.question,
            createdAt: item.created_at,
            // B2 (laudo Opus PR#484, 08/09/2026): `vw_questions_public` não
            // tem `is_verified_buyer` — o selo do visitante fica sempre
            // desligado, reproduzindo o que a RLS de pedidos já nega hoje
            // ao anônimo (ver o comentário acima da bifurcação `anonimo`).
            isVerified: false,
            answers: (answersByQuestion.get(item.id) || [])
              .map((ans: any) => ({
                id: ans.id,
                questionId: ans.question_id,
                answer: ans.answer,
                createdAt: ans.created_at,
              }))
              .sort(
                (a: any, b: any) =>
                  new Date(a.createdAt).getTime() -
                  new Date(b.createdAt).getTime(),
              ),
          }));

          registrarLeitura(formattedQuestions, temMais);
          return;
        }

        const selectQuery = isAdmin
          ? `
          *,
          user:public_profiles(nome_publico, avatar_url),
          product:produtos(nome, imagem_url),
          answers:answers(*)
        `
          : `
          *,
          user:public_profiles(nome_publico, avatar_url),
          answers:answers(*)
        `;

        const { data: lidas, error } = await aguardarComPrazo(
          Promise.resolve(
            supabase
              .from("questions" as any)
              .select(selectQuery)
              .eq("product_id", productId)
              .order("created_at", { ascending: false })
              .limit(limite + 1)
              .abortSignal(signal),
          ),
          15000,
          erroDeConsultaSemResposta,
        );

        if (error) throw error;
        if (!lidas) return;
        const temMais = lidas.length > limite;
        const data = lidas.slice(0, limite);

        const formattedQuestions: Question[] = data.map((item: any) => ({
          id: item.id,
          userId: item.user_id,
          productId: item.product_id,
          productName: isAdmin ? item.product?.nome : undefined,
          productImage: isAdmin ? item.product?.imagem_url : undefined,
          customerName: item.user?.nome_publico || "Cliente",
          customerAvatar: item.user?.avatar_url || undefined,
          question: item.question,
          createdAt: item.created_at,
          isVerified: false,
          answers: (item.answers || [])
            .map((ans: any) => ({
              id: ans.id,
              questionId: ans.question_id,
              answer: ans.answer,
              createdAt: ans.created_at,
            }))
            .sort(
              (a: any, b: any) =>
                new Date(a.createdAt).getTime() -
                new Date(b.createdAt).getTime(),
            ),
        }));

        // Publica as perguntas e encerra o carregamento antes de consultar o
        // selo "Comprador": falha ou demora em `marketplace_orders` não pode
        // esconder as perguntas nem prender a tela.
        registrarLeitura(formattedQuestions, temMais);

        // Fetch verified status for these users/product em paralelo por lote.
        const userIds = [
          ...new Set(data.map((q: any) => q.user_id).filter(Boolean)),
        ] as string[];
        if (userIds.length > 0 && !signal.aborted) {
          const lotesDeUsuarios: string[][] = [];
          for (let i = 0; i < userIds.length; i += 100) {
            lotesDeUsuarios.push(userIds.slice(i, i + 100));
          }
          const resultados = await Promise.all(
            lotesDeUsuarios.map(async (lote) => {
              try {
                const query = supabase
                  .from("marketplace_orders")
                  .select(
                    "user_id, status, marketplace_order_items!inner(product_id)",
                  )
                  .in("user_id", lote)
                  .eq("status", "delivered")
                  .eq("marketplace_order_items.product_id", productId);
                const { data: ordersData, error: ordersError } =
                  await aguardarComPrazo(
                    Promise.resolve((query as any).abortSignal(signal)),
                    15000,
                    erroDeConsultaSemResposta,
                  );

                if (ordersError) throw ordersError;
                return (ordersData || []) as Array<{ user_id: string }>;
              } catch (erro) {
                const ordersError = erro as {
                  name?: string;
                  message?: string;
                  hint?: string;
                  details?: string;
                };
                const isAbort =
                  signal.aborted ||
                  ordersError?.name === "AbortError" ||
                  ordersError?.message?.includes("aborted") ||
                  ordersError?.hint?.includes("aborted") ||
                  ordersError?.details?.includes("aborted");
                if (!isAbort) {
                  console.error("Error fetching verified status:", ordersError);
                }
                return [] as Array<{ user_id: string }>;
              }
            }),
          );
          if (
            signal.aborted ||
            contextoDoProdutoRef.current !== contexto ||
            geracaoDaLeitura !== geracaoDoCacheDePerguntas()
          )
            return;

          const verifiedUsers = new Set(
            resultados.flatMap((lote) => lote.map((o) => o.user_id)),
          );
          if (verifiedUsers.size > 0) {
            const comSelos = formattedQuestions.map((q) =>
              q.userId && verifiedUsers.has(q.userId)
                ? { ...q, isVerified: true }
                : q,
            );
            alterarListaDoProduto(contexto, (anterior) => {
              let mudou = false;
              const lidasAtualizadas = anterior.lidas.map((q) => {
                if (q.userId && verifiedUsers.has(q.userId) && !q.isVerified) {
                  mudou = true;
                  return { ...q, isVerified: true };
                }
                return q;
              });
              return mudou
                ? { ...anterior, lidas: lidasAtualizadas }
                : anterior;
            });
            updateQuestionsCache(productId, contexto.conta, comSelos);
          }
        }
      } catch (error: any) {
        if (
          signal.aborted ||
          error?.name === "AbortError" ||
          error?.message === "Fetch is aborted" ||
          error?.message?.includes("aborted")
        ) {
          return;
        }
        console.error("Error fetching questions:", error);
        if (!opcoes?.silencioso) toast.error("Erro ao carregar perguntas.");
        if (contextoDoProdutoRef.current === contexto) {
          questionIdsDoProdutoRef.current = null;
          // Paginação já tem seu próprio aviso.
          if (opcoes?.mensagemDaFalha) toast.error(opcoes.mensagemDaFalha);
          else
            alterarListaDoProduto(contexto, (anterior) =>
              // Releitura silenciosa (tempo real ou após responder) com a lista
              // já carregada mantém o que está na tela quando a rede falha.
              opcoes?.silencioso &&
              !opcoes.tentativaManual &&
              !opcoes.marcarErroNaFalha &&
              anterior.listaLidaComSucesso === true
                ? anterior
                : {
                    ...anterior,
                    listaLidaComSucesso: false,
                  },
            );
        }
      } finally {
        // A recarga do mesmo produto também cancela a consulta anterior.
        // Só a consulta ainda ativa pode encerrar o carregamento.
        if (!signal.aborted && contextoDoProdutoRef.current === contexto) {
          if (productQuestionsAbortControllerRef.current?.signal === signal) {
            productQuestionsAbortControllerRef.current = null;
          }
          tentativaManualRef.current = false;
          alterarListaDoProduto(contexto, (anterior) =>
            anterior.carregando || anterior.tentandoDeNovo
              ? { ...anterior, carregando: false, tentandoDeNovo: false }
              : anterior,
          );
        }
      }
    },
    // B1 (laudo Opus PR#484, 08/09/2026): `user?.id`, não `user`. O ramo só
    // lê `!user`; o objeto `user` do AuthContext ganha identidade nova a
    // cada `setUser` (login/logout, mas também renovação de token), o que
    // dava a `getQuestionsByProduct` uma identidade nova a cada render —
    // derrubando e recriando à toa o canal de realtime do consumidor
    // (`ProductQA.tsx`) e quebrando o duble de teste que usa um objeto
    // literal novo por chamada. `user?.id` é a chave estável; incluir
    // `user` inteiro reintroduziria o bug (mesma disciplina de
    // `useDataVault.ts:35`).
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [isAdmin, user?.id, abrirListaDoProduto, alterarListaDoProduto],
  );

  // "Ver mais perguntas": relê o produto aberto com uma leva a mais (a mesma
  // leitura de sempre, com prazo e cache). Trocar de produto ou de conta
  // cancela a leitura em voo e zera o teto (`getQuestionsByProduct`); o
  // segundo toque, com uma leva já em voo, não pede de novo.
  const carregarMaisPerguntas = useCallback(
    async (productId: string) => {
      if (contextoDoProdutoRef.current?.productId !== productId) return;
      if (carregandoMaisRef.current) return;
      const vez = Symbol();
      carregandoMaisRef.current = vez;
      setCarregandoMaisPerguntas(true);
      limiteDaListaRef.current += PERGUNTAS_POR_LEITURA;
      try {
        await getQuestionsByProduct(productId, {
          silencioso: true,
          mensagemDaFalha:
            "Não foi possível carregar mais perguntas. Tente de novo.",
        });
      } finally {
        if (carregandoMaisRef.current === vez) {
          carregandoMaisRef.current = null;
          setCarregandoMaisPerguntas(false);
        }
      }
    },
    [getQuestionsByProduct],
  );

  const perguntasSemConfirmacaoRef = useRef(new Map<string, string>());

  const addQuestion = useCallback(
    async (question: { productId: string; question: string }) => {
      const desmarcar = marcarOperacaoSensivel("envio-de-pergunta");
      const pendentes = perguntasSemConfirmacaoRef.current;
      const chave = JSON.stringify([
        user?.id,
        question.productId,
        question.question,
      ]);
      let idDaPergunta: string | undefined;
      let contextoDoEnvio: ContextoDoProduto | null = null;
      try {
        // ZENITH v21.7: Rely on AuthContext's verified user
        if (!user) {
          toast.error("Você precisa estar logado para perguntar.");
          return null;
        }

        const atual = contextoDoProdutoRef.current;
        if (
          !atual ||
          (atual.productId === question.productId && atual.conta === user.id)
        )
          contextoDoEnvio = abrirListaDoProduto(question.productId, false);

        // A chave primária decide qual envio grava, mesmo se os dois chegarem juntos.
        idDaPergunta = pendentes.get(chave) ?? gerarUuidV4();
        const { data, error } = await aguardarComPrazo(
          Promise.resolve(
            supabase
              .from("questions" as any)
              .insert({
                id: idDaPergunta,
                product_id: question.productId,
                user_id: user.id,
                question: question.question,
              })
              .select()
              .single(),
          ),
          15000,
          erroDeConsultaSemResposta,
        );

        if (error) throw error;

        pendentes.delete(chave);
        toast.success("Pergunta enviada com sucesso!");
        // A gravação já foi confirmada: mostre-a mesmo sem rede para reler.
        const gravada =
          data as unknown as Database["public"]["Tables"]["questions"]["Row"];
        const nova: Question = {
          id: gravada.id,
          userId: user.id,
          productId: question.productId,
          customerName: nomePublicoDe(profile?.full_name),
          question: gravada.question,
          createdAt: gravada.created_at,
          answers: [],
        };
        if (
          contextoDoEnvio &&
          contextoDoProdutoRef.current === contextoDoEnvio
        ) {
          const ordemDaConfirmacao = ++ordemDaConfirmacaoRef.current;
          enviadasConfirmadasRef.current.set(nova.id, ordemDaConfirmacao);
          questionIdsDoProdutoRef.current?.add(nova.id);
          alterarListaDoProduto(contextoDoEnvio, (anterior) => {
            if (anterior.lidas.some((q) => q.id === nova.id)) return anterior;
            const enviadasConfirmadas = new Map(anterior.enviadasConfirmadas);
            enviadasConfirmadas.set(nova.id, {
              pergunta: nova,
              ordemDaConfirmacao,
            });
            return { ...anterior, enviadasConfirmadas };
          });
          // Não cancele uma leitura que já está em voo: se ela for anterior
          // à confirmação, sua resposta não pode descartar a pergunta nova.
          if (!productQuestionsAbortControllerRef.current)
            void getQuestionsByProduct(question.productId, {
              silencioso: true,
              marcarErroNaFalha: true,
            });
        }
        return data;
      } catch (error: any) {
        console.error("Error adding question:", error);
        // A conexão que CAI no meio (iPhone trocando de app) é tão incerta
        // quanto o prazo esgotado: o servidor pode ter gravado. Sem guardar o
        // id, o reenvio saía com id novo e a pergunta entrava duas vezes.
        const conexaoCaiu = ehConexaoCaiuSemResposta(error);
        const semResposta = ehConsultaSemResposta(error) || conexaoCaiu;
        const repetiuId =
          error?.code === "23505" &&
          error?.message?.includes('"questions_pkey"');
        const avisoDeDemora =
          "A conexão está lenta. Sua pergunta pode ter sido recebida. Confira antes de tentar de novo.";
        if (semResposta)
          toast.error(
            conexaoCaiu
              ? "A conexão caiu. Sua pergunta pode ter sido recebida. Confira antes de tentar de novo."
              : avisoDeDemora,
          );
        if (idDaPergunta && (semResposta || repetiuId)) {
          pendentes.set(chave, idDaPergunta);
          if (
            contextoDoEnvio &&
            contextoDoProdutoRef.current === contextoDoEnvio
          )
            await getQuestionsByProduct(question.productId, {
              silencioso: true,
              marcarErroNaFalha: true,
            });
          const confirmada = getQuestionsCache(
            question.productId,
            user?.id,
          )?.find(
            (q) =>
              q.id === idDaPergunta &&
              q.userId === user?.id &&
              q.question === question.question,
          );
          if (confirmada) {
            pendentes.delete(chave);
            if (repetiuId) toast.success("Pergunta enviada com sucesso!");
            return confirmada;
          }
        }
        if (semResposta) return null;
        toast.error(
          repetiuId
            ? avisoDeDemora
            : mensagemDeErroDeSessaoDoPainel(error)
              ? "Sua sessão expirou ou esta conta não tem permissão para enviar a pergunta. Se a pergunta ainda estiver na tela, copie o texto antes de sair da conta. Entre de novo e tente enviar a pergunta outra vez."
              : "Erro ao enviar pergunta.",
        );
        return null;
      } finally {
        desmarcar();
      }
    },
    [
      getQuestionsByProduct,
      user,
      profile?.full_name,
      abrirListaDoProduto,
      alterarListaDoProduto,
    ],
  );

  const addAnswer = useCallback(
    async (
      answer: {
        questionId: string;
        answer: string;
        versaoVista?: Pick<Answer, "id" | "createdAt" | "answer"> | null;
      },
      options?: {
        silent?: boolean;
        onError?: (error: unknown) => void;
        onConflict?: () => void;
      },
    ) => {
      if (!isAdmin) {
        if (!options?.silent) toast.error("Permissão negada");
        return false;
      }
      try {
        // ZENITH v21.7: Rely on AuthContext's verified user
        if (!user?.id) {
          if (!options?.silent) toast.error("Login necessário.");
          return false;
        }

        // A resposta vira texto público: o teto vale aqui também, porque o
        // `maxLength` do campo não segura texto colado nem resposta antiga
        // maior. Recusa sem chamar o servidor — e avisa até no modo
        // silencioso, onde a tela só diria "confira na lista" (o problema é o
        // texto, não a rede).
        if (answer.answer.length > TETO_DA_RESPOSTA_DA_LOJA) {
          toast.error(
            `A resposta passou de ${TETO_DA_RESPOSTA_DA_LOJA} caracteres. Encurte o texto e envie de novo.`,
          );
          return false;
        }

        // undefined mantém a chamada do painel; null quer dizer que a
        // vitrine abriu o editor sem resposta e também exige comparação.
        const versaoVista = answer.versaoVista;
        const args = {
          p_question_id: answer.questionId,
          p_answer: answer.answer,
        };
        const { data, error } = await aguardarComPrazo(
          Promise.resolve<{ data: unknown; error: unknown }>(
            versaoVista === undefined
              ? supabase.rpc("answer_question_atomic", args)
              : supabase.rpc("answer_question_if_current", {
                  ...args,
                  p_versao_vista: versaoVista,
                }),
          ),
          PRAZO_DAS_ACOES_DO_PEDIDO_MS,
          erroDeConsultaSemResposta,
        );

        if (error) throw error;
        if (versaoVista !== undefined && data !== true) {
          if (data !== false)
            throw new Error("Resposta do banco não confirmada");
          options?.onConflict?.();
          return false;
        }
        if (!options?.silent) toast.success("Resposta enviada!");
        return true;
      } catch (err: any) {
        console.error(err);
        options?.onError?.(err);
        // Mesmo no modo silencioso, o prazo exige avisar que a gravação
        // pode ter ocorrido; não é seguro oferecer apenas "tente de novo".
        if (ehConsultaSemResposta(err))
          toast.error(
            "Sem resposta da rede. Confira na lista antes de tentar de novo.",
          );
        else if (!options?.silent) toast.error("Erro ao responder");
        return false;
      }
    },
    [user?.id, isAdmin],
  );

  const getAllQuestions = useCallback(
    async (
      page = 0,
      pageSize = 20,
      filter: "all" | "pending" = "all",
      search?: string,
      silent = false,
    ): Promise<{ questions: Question[]; total: number; falhou?: boolean }> => {
      if (allQuestionsAbortControllerRef.current) {
        allQuestionsAbortControllerRef.current.abort();
      }
      const controlador = new AbortController();
      allQuestionsAbortControllerRef.current = controlador;
      const signal = controlador.signal;
      const geracao = lerGeracaoDosCachesDeAdmin();
      const falhaVazia = { questions: [], total: 0, falhou: true };
      const foiSuperada = () =>
        signal.aborted ||
        allQuestionsAbortControllerRef.current !== controlador;

      try {
        if (!silent) {
          setLoading(true);
        }

        // High Optimization: If Admin, run single unified RPC on Supabase
        if (isAdmin) {
          // Prazo (13/11/2026): rede que conecta e não responde deixava o
          // `loading` ligado para sempre. Estourou = cai no `catch` abaixo
          // (erro + "Tentar de novo"); só encerra a ESPERA, a leitura não grava.
          // O `abortSignal` segue valendo: a carga seguinte ainda cancela esta.
          const { data, error } = await aguardarComPrazo(
            Promise.resolve(
              (supabase.rpc as any)("get_admin_questions_paged", {
                // ILIKE com escape padrão (\) no banco: `%` e `_` vão escapados, igual às outras buscas do painel.
                p_search: prepararTextoDeBuscaDoPainel(search || ""),
                p_filter: filter,
                p_page: page,
                p_page_size: pageSize,
              }).abortSignal(signal),
            ) as Promise<{ data: unknown; error: unknown }>,
            PRAZO_DA_CONSULTA_DO_PAINEL_MS,
            erroDeConsultaSemResposta,
          );

          if (foiSuperada() || geracao !== lerGeracaoDosCachesDeAdmin()) {
            return falhaVazia;
          }
          if (error) throw error;

          const rpcData = data as any;
          const questionsList = rpcData?.data || [];
          const totalCount = rpcData?.total_count || 0;

          const formatted: Question[] = questionsList.map((item: any) => ({
            id: item.id,
            userId: item.user_id,
            productId: item.product_id,
            productName: item.product?.nome || "Produto removido",
            productImage: item.product?.imagem_url,
            customerName: item.user?.full_name || "Usuário Anônimo",
            customerAvatar: item.user?.avatar_url || undefined,
            question: item.question,
            createdAt: item.created_at,
            isVerified: item.is_verified ?? false,
            answers: (item.answers || [])
              .map((ans: any) => ({
                id: ans.id,
                questionId: ans.question_id,
                answer: ans.answer,
                createdAt: ans.created_at,
              }))
              .sort(
                (a: any, b: any) =>
                  new Date(a.createdAt).getTime() -
                  new Date(b.createdAt).getTime(),
              ),
          }));

          if (isAdmin) {
            setCachedQuestionsData(formatted);
          }
          setQuestions(formatted);
          setErroDaListagemAdmin(null);
          return { questions: formatted, total: totalCount };
        }

        // Guest/Non-admin fallback flow (original) com prazo único e checagem de abort entre etapas.
        const respostaNaoAdmin = await aguardarComPrazo(
          (async () => {
            let query: any = supabase.from(
              "vw_questions_with_answers_count" as any,
            );

            if (search) {
              // Sanitizar a query para remover caracteres que quebram o parser do PostgREST no .or()
              const sanitizedSearch = search.replace(/[()[\],.:\\]/g, "");
              const q = `%${sanitizedSearch}%`;

              // Pre-fetch profiles and products matching the search query to bypass PostgREST join OR limitation
              // Limited to 25 to prevent URL length overflow (HTTP 414) in PostgREST
              const { data: profiles } = await supabase
                .from("public_profiles")
                .select("id")
                .ilike("nome_publico", q)
                .limit(25)
                .abortSignal(signal);
              if (signal.aborted) return null;
              const profileIds = profiles?.map((p: any) => p.id) || [];
              const profileFilter =
                profileIds.length > 0
                  ? profileIds
                  : ["00000000-0000-0000-0000-000000000000"];

              const { data: products } = await supabase
                .from("vw_produtos_public" as any)
                .select("id")
                .ilike("nome", q)
                .limit(25)
                .abortSignal(signal);
              if (signal.aborted) return null;
              const productIds = products?.map((p: any) => p.id) || [];
              const productFilter =
                productIds.length > 0
                  ? productIds
                  : ["00000000-0000-0000-0000-000000000000"];

              const selectFields = `
                  *,
                  user:public_profiles(nome_publico, avatar_url),
                  answers:answers(*)
                `;

              query = query
                .select(selectFields, { count: "exact" })
                .or(
                  `question.ilike.${q},user_id.in.(${profileFilter.join(",")}),product_id.in.(${productFilter.join(",")})`,
                );
            } else {
              const selectFields = `
                  *,
                  user:public_profiles(nome_publico, avatar_url),
                  answers:answers(*)
                `;

              query = query.select(selectFields, { count: "exact" });
            }

            if (filter === "pending") {
              query = query.eq("answers_count", 0);
            }

            const { data, error, count } = await query
              .order("created_at", { ascending: false })
              .range(page * pageSize, (page + 1) * pageSize - 1)
              .abortSignal(signal);

            if (signal.aborted) return null;
            if (error) throw error;

            const productMap = new Map<
              string,
              { nome: string; imagem_url: string }
            >();
            if (data && data.length > 0) {
              const productIds = Array.from(
                new Set(data.map((q: any) => q.product_id)),
              );
              const { data: prodData } = await supabase
                .from("vw_produtos_public" as any)
                .select("id, nome, imagem_url")
                .in("id", productIds)
                .abortSignal(signal);
              if (signal.aborted) return null;
              if (prodData) {
                prodData.forEach((p: any) => {
                  productMap.set(p.id, {
                    nome: p.nome,
                    imagem_url: p.imagem_url,
                  });
                });
              }
            }

            const formatted: Question[] = (data || []).map((item: any) => {
              const prod = productMap.get(item.product_id);
              return {
                id: item.id,
                userId: item.user_id,
                productId: item.product_id,
                productName: prod?.nome || "Produto removido",
                productImage: prod?.imagem_url,
                customerName: item.user?.nome_publico || "Usuário Anônimo",
                customerAvatar: item.user?.avatar_url || undefined,
                question: item.question,
                createdAt: item.created_at,
                answers: (item.answers || [])
                  .map((ans: any) => ({
                    id: ans.id,
                    questionId: ans.question_id,
                    answer: ans.answer,
                    createdAt: ans.created_at,
                  }))
                  .sort(
                    (a: any, b: any) =>
                      new Date(a.createdAt).getTime() -
                      new Date(b.createdAt).getTime(),
                  ),
              };
            });

            return { formatted, total: count || 0 };
          })(),
          PRAZO_DA_CONSULTA_DO_PAINEL_MS,
          erroDeConsultaSemResposta,
        );

        if (
          !respostaNaoAdmin ||
          foiSuperada() ||
          geracao !== lerGeracaoDosCachesDeAdmin()
        ) {
          return falhaVazia;
        }

        setQuestions(respostaNaoAdmin.formatted);
        setErroDaListagemAdmin(null);
        return {
          questions: respostaNaoAdmin.formatted,
          total: respostaNaoAdmin.total,
        };
      } catch (error: any) {
        if (ehConsultaSemResposta(error)) {
          // Prazo vencido numa carga que a próxima já havia superado: é só
          // cancelamento, quem decide a tela é a nova. Vencido sem ninguém ter
          // superado: cancela a requisição abandonada e segue para o erro.
          const superada = foiSuperada();
          controlador.abort();
          if (superada) return falhaVazia;
        } else if (
          // Carga cancelada (a próxima já saiu) não é falha: a que a substituiu
          // é quem decide o que a tela mostra.
          foiSuperada() ||
          error?.name === "AbortError" ||
          error?.message === "Fetch is aborted" ||
          error?.message?.includes("aborted")
        ) {
          return falhaVazia;
        }
        console.error("Error fetching all questions:", error);
        // Releitura de bastidor: a última lista boa continua na tela e no cache.
        if (silent) return falhaVazia;
        toast.error("Erro ao carregar perguntas.");
        // A lista e o cache da leitura anterior saem, para a falha não parecer
        // o resultado de outro filtro/busca (contrato do useReviews).
        setQuestions([]);
        if (isAdmin) setCachedQuestionsData(null);
        setErroDaListagemAdmin("Não foi possível carregar as perguntas.");
        return falhaVazia;
      } finally {
        if (allQuestionsAbortControllerRef.current === controlador) {
          setLoading(false);
        }
      }
    },
    [isAdmin],
  );

  const deleteQuestion = useCallback(
    async (questionId: string, options?: { silent?: boolean }) => {
      if (!isAdmin) {
        if (!options?.silent) toast.error("Permissão negada");
        return false;
      }
      const emVoo = exclusoesEmVooRef.current.get(questionId);
      if (emVoo) return emVoo;
      const operacao = (async () => {
        try {
          // A ausência sem erro também encerra a exclusão: outra chamada pode ter apagado.
          const { data: apagadas, error } = await aguardarComPrazo(
            Promise.resolve(
              supabase
                .from("questions" as any)
                .delete()
                .eq("id", questionId)
                .select("id"),
            ),
            PRAZO_DAS_ACOES_DO_PEDIDO_MS,
            () => erroDeConsultaSemResposta(),
          );

          if (error) throw error;
          if (!apagadas?.length) {
            if (!options?.silent)
              toast.info(
                "A pergunta já foi excluída ou não está mais acessível.",
              );
            return null;
          }

          setQuestions((prev) => prev.filter((q) => q.id !== questionId));
          // Ressalva 2 da revisão C4: pergunta excluída sai do conjunto —
          // resposta futura a ela (excluída em cascata ou órfã) não gera
          // refetch inútil.
          enviadasConfirmadasRef.current.delete(questionId);
          questionIdsDoProdutoRef.current?.delete(questionId);
          if (!options?.silent) toast.success("Pergunta removida.");
          return true;
        } catch (error) {
          console.error("Error deleting question:", error);
          if (ehConsultaSemResposta(error))
            toast.error(
              "Sem resposta da rede. Confira na lista antes de tentar de novo.",
            );
          else if (!options?.silent) toast.error("Erro ao remover pergunta.");
          return false;
        }
      })();
      exclusoesEmVooRef.current.set(questionId, operacao);
      try {
        return await operacao;
      } finally {
        exclusoesEmVooRef.current.delete(questionId);
      }
    },
    [isAdmin],
  );

  const removerPerguntaDaListaDoProduto = useCallback(
    (productId: string | undefined, id: unknown) => {
      const contexto = contextoDoProdutoRef.current;
      if (
        !productId ||
        contexto?.productId !== productId ||
        typeof id !== "string"
      )
        return;
      enviadasConfirmadasRef.current.delete(id);
      questionIdsDoProdutoRef.current?.delete(id);
      alterarListaDoProduto(contexto, (anterior) => {
        if (
          !anterior.enviadasConfirmadas.has(id) &&
          !anterior.lidas.some((q) => q.id === id)
        )
          return anterior;
        const enviadasConfirmadas = new Map(anterior.enviadasConfirmadas);
        enviadasConfirmadas.delete(id);
        return {
          ...anterior,
          enviadasConfirmadas,
          lidas: anterior.lidas.filter((q) => q.id !== id),
        };
      });
    },
    [alterarListaDoProduto],
  );

  const subscribeToQuestions = useCallback(
    (
      onChange?: () => void,
      productId?: string,
      opcoes?: OpcoesDaAssinaturaDoPainel,
    ) => {
      const channelId = productId
        ? `questions_prod_${productId}`
        : "questions_all";

      // Visitante SEM LOGIN não abre canal de tempo real (teto de conexões do
      // plano na Black Friday): vê a pergunta nova ao voltar à aba, com
      // intervalo mínimo entre leituras. Vale para toda aba, líder ou não: sem
      // canal, a líder não tem o que repassar às outras.
      if (!temSessao) {
        return aoVoltarAAba(() => {
          if (onChange) {
            return onChange();
          }
          if (productId) {
            return getQuestionsByProduct(productId, { silencioso: true });
          }
          return getAllQuestions(
            undefined,
            undefined,
            undefined,
            undefined,
            true,
          );
        });
      }

      // Tela do PAINEL (lista de todas as perguntas) numa aba SEGUIDORA: abre o
      // próprio canal em vez de esperar o repasse da líder, que pode ser a
      // vitrine (na página de um produto ela assina com filtro de produto e o
      // aviso não serve a este painel). Só admin, só sem produto, só com a aba
      // visível; a líder segue pelo ramo de baixo (um canal só por aba). Nome
      // próprio: não colide com o `questions_all` da líder quando a aba vira
      // líder e o canal velho ainda está sendo fechado.
      if (
        opcoes?.independenteDaLideranca &&
        isAdmin &&
        !productId &&
        !isLeader
      ) {
        return assinarEnquantoVisivel((reabertura) => {
          const nomeDoCanal = "questions_all_painel";
          let encerrado = false;
          let canalDoPainel: ReturnType<typeof supabase.channel> | null = null;
          const reler = () => {
            if (encerrado) return;
            if (onChange) {
              onChange();
            } else {
              void getAllQuestions(
                undefined,
                undefined,
                undefined,
                undefined,
                true,
              );
            }
          };
          const throttleReler = criarThrottleLeadingTrailing(reler);
          abrirAposSaidaDoCanal(
            nomeDoCanal,
            () => !encerrado,
            () => {
              const novoCanal = supabase
                .channel(nomeDoCanal)
                .on(
                  "postgres_changes",
                  { event: "*", schema: "public", table: "questions" },
                  () => throttleReler.disparar(),
                )
                .on(
                  "postgres_changes",
                  { event: "*", schema: "public", table: "answers" },
                  () => throttleReler.disparar(),
                );
              novoCanal.subscribe(
                aoMudarOStatusDoCanalDoPainel(nomeDoCanal, reler, reabertura),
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
          void getQuestionsByProduct(productId, { silencioso: true });
        } else {
          void getAllQuestions(
            undefined,
            undefined,
            undefined,
            undefined,
            true,
          );
        }
      };

      type MensagemBroadcastPerguntas = {
        type: "questions_change";
        productId?: string;
        questionId?: string;
        perguntaExcluidaId?: string;
        payload?: unknown;
      };

      const throttleNotificar = criarThrottleLeadingTrailing(notificarMudanca);
      const throttleBroadcast = criarThrottleLeadingTrailing<
        [MensagemBroadcastPerguntas]
      >(
        (msg) => {
          if (encerrado) return;
          bc?.postMessage(msg);
        },
        undefined,
        ([atual], [proximo]) => {
          if (
            atual.productId === proximo.productId &&
            atual.questionId === proximo.questionId &&
            !atual.perguntaExcluidaId &&
            !proximo.perguntaExcluidaId
          ) {
            return [proximo];
          }
          return [{ type: "questions_change", productId: undefined }];
        },
      );
      const throttleSeguidora = criarThrottleLeadingTrailing(notificarMudanca);

      if (isLeader) {
        abrirAposSaidaDoCanal(
          channelId,
          () => !encerrado,
          () => {
            console.log(
              `[Realtime-Questions] Leader tab subscribing to: ${channelId}`,
            );
            const novoCanal = supabase
              .channel(channelId)
              .on(
                "postgres_changes",
                {
                  event: "*",
                  schema: "public",
                  table: "questions",
                  ...(productId
                    ? { filter: `product_id=eq.${productId}` }
                    : {}),
                },
                (payload) => {
                  if (encerrado) return;
                  console.log(
                    "[Realtime-Questions] Question change:",
                    payload.eventType,
                  );
                  if (payload.eventType === "DELETE") {
                    // No produto, o ouvinte sem filtro abaixo cuida da exclusão.
                    if (productId) return;
                    throttleBroadcast.disparar({
                      type: "questions_change",
                      perguntaExcluidaId: payload.old?.id,
                    });
                  } else {
                    throttleBroadcast.disparar({
                      type: "questions_change",
                      productId,
                      payload,
                    });
                  }
                  throttleNotificar.disparar();
                },
              )
              .on(
                "postgres_changes",
                {
                  event: "*",
                  schema: "public",
                  table: "answers",
                },
                (payload) => {
                  if (encerrado) return;
                  console.log(
                    "[Realtime-Questions] Answer change:",
                    payload.eventType,
                  );
                  // PAINEL-11: canal de answers SEM filtro de produto — resposta
                  // de QUALQUER produto chega aqui. O broadcast anterior etiquetava
                  // com o productId LOCAL (errado para outros produtos); agora vai
                  // sem productId (sinal genérico que todas as abas aceitam), com
                  // o question_id do evento para cada aba aplicar a guarda.
                  const questionIdDoEvento =
                    (payload as any).new?.question_id ??
                    (payload as any).old?.question_id ??
                    undefined;
                  throttleBroadcast.disparar({
                    type: "questions_change",
                    questionId: questionIdDoEvento,
                    payload,
                  });
                  // C4 (laudo 0109): página de produto só refaz a leitura quando
                  // a resposta é de pergunta DESTE produto.
                  if (
                    !respostaAcordaAPagina(
                      questionIdDoEvento,
                      questionIdsDoProdutoRef.current,
                    )
                  ) {
                    return;
                  }
                  throttleNotificar.disparar();
                },
              );

            if (productId) {
              // Com replica identity default, o DELETE traz só a PK. O filtro por
              // produto acima não identifica a linha: confira o id na lista local.
              novoCanal.on(
                "postgres_changes",
                { event: "DELETE", schema: "public", table: "questions" },
                (payload: { old?: { id?: string } }) => {
                  if (encerrado) return;
                  const perguntaExcluidaId = payload.old?.id;
                  if (typeof perguntaExcluidaId !== "string") return;
                  removerPerguntaDaListaDoProduto(
                    productId,
                    perguntaExcluidaId,
                  );
                  // Sem etiqueta de produto: a aba seguidora pode estar em outro.
                  bc?.postMessage({
                    type: "questions_change",
                    perguntaExcluidaId,
                  });
                },
              );
            }

            // Só o socket cai e volta (a rede segue): a resposta que entrou no
            // intervalo não chega por evento. Voltando de uma queda, relê UMA vez
            // e avisa as outras abas; a 1ª confirmação não relê (já foi lida).
            let caiu = false;
            novoCanal.subscribe((status: any, err?: any) => {
              if (encerrado) return;
              if (status !== "SUBSCRIBED") caiu = true;
              if (status === "SUBSCRIBED") {
                console.log("[Realtime-Questions] Active: %s", channelId);
                if (caiu) {
                  caiu = false;
                  bc?.postMessage({ type: "questions_change", productId });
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
                    "[Realtime-Questions] Channel closed normally in %s (socket closed: 1000)",
                    channelId,
                  );
                } else if (isAbnormalClose) {
                  console.warn(
                    "[Realtime-Questions] Channel closed abnormally in %s (socket closed: 1006). SDK will auto-reconnect.",
                    channelId,
                  );
                } else {
                  console.error(
                    "[Realtime-Questions] Error in %s:",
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
          "[Realtime-Questions] Secondary tab listening via BroadcastChannel: %s",
          channelId,
        );
        if (bc) {
          listener = (event: MessageEvent) => {
            if (
              productId &&
              event.data?.type === "questions_change" &&
              typeof event.data.perguntaExcluidaId === "string"
            ) {
              removerPerguntaDaListaDoProduto(
                productId,
                event.data.perguntaExcluidaId,
              );
              return;
            }
            if (
              (event.data?.type === "questions_change" &&
                // PAINEL-11: answers chegam SEM productId (canal sem filtro) —
                // aceitar tanto com (questions, filtrado) quanto sem (answers)
                event.data?.productId === undefined) ||
              event.data?.productId === productId
            ) {
              // C4 (laudo 0109): a MESMA guarda do canal do líder vale na aba
              // secundária — respostas de perguntas de outro produto não
              // acordam esta página. Mensagens sem question_id (canal de
              // questions, DELETE real) passam como sempre.
              if (
                productId &&
                !respostaAcordaAPagina(
                  event.data?.questionId,
                  questionIdsDoProdutoRef.current,
                )
              ) {
                return;
              }
              console.log(
                "[Realtime-Questions-Secondary] Received change signal from Leader tab",
              );
              throttleSeguidora.disparar();
            }
          };
          bc.addEventListener("message", listener);
        }
      }

      return () => {
        encerrado = true;
        throttleNotificar.cancelar();
        throttleBroadcast.cancelar();
        throttleSeguidora.cancelar();
        if (channel) {
          console.log(`[Realtime-Questions] Cleaning up channel: ${channelId}`);
          void registrarSaidaDoCanal(channelId, channel);
          channel = null;
        }
        if (listener && bc) {
          console.log(
            `[Realtime-Questions] Cleaning up BroadcastChannel listener: ${channelId}`,
          );
          bc.removeEventListener("message", listener);
        }
      };
    },
    [
      temSessao,
      isLeader,
      isAdmin,
      getQuestionsByProduct,
      getAllQuestions,
      removerPerguntaDaListaDoProduto,
    ],
  );

  useEffect(() => {
    return () => {
      contextoDoProdutoRef.current = null;
      enviadasConfirmadasRef.current = new Map();
      if (productQuestionsAbortControllerRef.current) {
        productQuestionsAbortControllerRef.current.abort();
        productQuestionsAbortControllerRef.current = null;
      }
      if (allQuestionsAbortControllerRef.current) {
        allQuestionsAbortControllerRef.current.abort();
      }
    };
  }, []);

  const getQAStats = useCallback(async (): Promise<QAStatsResult> => {
    // Prazo (13/11/2026): uma contagem pendurada segurava a tela em "Nenhuma
    // pergunta ainda" e mantinha a leitura em voo para sempre. Estourou = erro,
    // nunca zero: a tela marca "números indisponíveis".
    let totalRes: Awaited<ReturnType<typeof contarPerguntas>>;
    let pendingRes: Awaited<ReturnType<typeof contarPerguntas>>;
    try {
      [totalRes, pendingRes] = await aguardarComPrazo(
        Promise.all([contarPerguntas(false), contarPerguntas(true)]),
        PRAZO_DA_CONSULTA_DO_PAINEL_MS,
        erroDeConsultaSemResposta,
      );
    } catch (error) {
      if (ehConsultaSemResposta(error)) return { status: "error", error };
      throw error;
    }

    // Falha de consulta NÃO é zero: sem este guarda, `{ count: null, error }`
    // virava `total = 0` e `pending = 0` — "Fila Limpa" mentirosa na tela.
    if (totalRes.error) return { status: "error", error: totalRes.error };
    if (pendingRes.error) return { status: "error", error: pendingRes.error };

    // Aqui só chega consulta que respondeu; count nulo sem error não ocorre
    // no supabase-js, e `??` mantém o zero legítimo exatamente como era.
    const total = totalRes.count ?? 0;
    const pending = pendingRes.count ?? 0;
    const answered = Math.max(0, total - pending);
    const { width: rate } = taxaDeResposta(answered, total);

    return {
      status: "ok",
      total,
      pending,
      answered,
      rate,
    };
  }, []);

  const listaDaTela =
    listaDoProduto?.contexto.conta === conta &&
    (!produtoDaTela || listaDoProduto?.contexto.productId === produtoDaTela)
      ? listaDoProduto
      : null;
  const lidas = listaDaTela?.lidas;
  const enviadasConfirmadas = listaDaTela?.enviadasConfirmadas;
  const perguntasVisiveis = useMemo(() => {
    if (!lidas) return produtoDaTela ? [] : questions;
    if (!enviadasConfirmadas?.size) return lidas;
    const locais = Array.from(
      enviadasConfirmadas.values(),
      ({ pergunta }) => pergunta,
    );
    return locais.reverse().concat(lidas);
  }, [lidas, enviadasConfirmadas, produtoDaTela, questions]);

  return {
    questions: perguntasVisiveis,
    loading: listaDaTela
      ? listaDaTela.carregando && perguntasVisiveis.length === 0
      : produtoDaTela
        ? true
        : loading,
    error:
      listaDaTela?.listaLidaComSucesso === false
        ? "Não conseguimos carregar as perguntas deste produto."
        : null,
    tentandoDeNovo: listaDaTela?.tentandoDeNovo ?? false,
    erroDaListagemAdmin,
    haMaisPerguntas,
    carregandoMaisPerguntas,
    getQuestionsByProduct,
    carregarMaisPerguntas,
    getAllQuestions,
    addQuestion,
    addAnswer,
    deleteQuestion,
    subscribeToQuestions,
    getQAStats,
  };
}
