import { useAuth } from "@/hooks/useAuth";
import { useSyncListener } from "@/hooks/useDataVault";
import { useTelaDeComputador } from "@/hooks/useTelaDeComputador";
import { rotaDoBackupDaArte } from "@/lib/backup-da-arte-do-banner";
import {
  acompanharBannersDoRealtime,
  bannersEmCache,
  consultaDeBannersEmVoo,
  geracaoDasMutacoesDeBanners,
  gravarBannersLocais,
  horaDaUltimaConsultaDeBanners,
  pedirBanners,
  semearBannersDoCofre,
} from "@/lib/banners-da-vitrine";
import { DataVault } from "@/lib/dataVault";
import { destinoDoBanner } from "@/lib/destino-do-banner";
import { mensagemDeErroDeSessaoDoPainel } from "@/lib/erro-de-sessao-do-painel";
import { extensaoDaFoto } from "@/lib/extensao-da-foto";
import {
  type OpcoesDoEnvioDeFoto,
  gravarFotoComPiramide,
} from "@/lib/gravar-foto-com-piramide";
import { imagemAbre } from "@/lib/imagem-abre";
import {
  imagemDoBannerEmUso,
  imagemDoBannerParaTela,
  imagensDoBanner,
} from "@/lib/imagens-do-banner";
import { arquivoJpegSemExif } from "@/lib/jpeg-sem-exif";
import { marcaDe, nomesDasCopias } from "@/lib/piramide-da-foto-nomes";
import {
  PRAZO_DA_CONSULTA_DOS_BANNERS_MS,
  aguardarComPrazo,
  ehConsultaSemResposta,
  ehGravacaoIncerta,
  erroDeConsultaSemResposta,
} from "@/lib/prazo-da-requisicao";
import { converterHeicParaJpeg, ehHeic } from "@/lib/recusa-de-foto";
import { redimensionarImagem } from "@/lib/redimensiona-imagem";
import { supabase } from "@/lib/supabase";
import type { Banner } from "@/types";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

const FETCH_THROTTLE = 60000; // 1 minute throttle for network checks
const FETCH_BACKOFF_MAX_MS = 300_000; // teto de 5 min em erros consecutivos

function atrasoDaReleituraDeBannersMs(falhasConsecutivas: number): number {
  if (falhasConsecutivas <= 0) return FETCH_THROTTLE;
  return Math.min(
    FETCH_THROTTLE * 2 ** Math.min(falhasConsecutivas, 4),
    FETCH_BACKOFF_MAX_MS,
  );
}

function navegadorEstaOffline(): boolean {
  try {
    return typeof navigator !== "undefined" && navigator.onLine === false;
  } catch {
    return false;
  }
}

// Prazo da ESPERA da tela numa gravação de banner (mesmos 20 s das demais
// gravações do painel). Rede pendurada conecta e não responde: sem prazo o
// editor ficava em "Salvando…" e a lista com todos os botões apagados. O prazo
// só encerra a espera — o servidor pode ter gravado —, por isso a frase NÃO diz
// que falhou: diz que não houve resposta e manda conferir a lista.
const PRAZO_DA_GRAVACAO_DO_BANNER_MS = 20_000;
const SEM_RESPOSTA_DO_BANNER = "Sem resposta da rede. Não sabemos se";
const CONFIRA_A_LISTA = "Confira na lista de banners antes de tentar de novo.";
const TEXTO_SEM_RESPOSTA_AO_ADICIONAR = `${SEM_RESPOSTA_DO_BANNER} o banner foi salvo. ${CONFIRA_A_LISTA}`;
const TEXTO_SEM_RESPOSTA_AO_EDITAR = `${SEM_RESPOSTA_DO_BANNER} a mudança foi salva. ${CONFIRA_A_LISTA}`;
const TEXTO_SEM_RESPOSTA_AO_REORDENAR = `${SEM_RESPOSTA_DO_BANNER} a nova ordem foi salva. ${CONFIRA_A_LISTA}`;
const TEXTO_SEM_RESPOSTA_AO_EXCLUIR = `${SEM_RESPOSTA_DO_BANNER} o banner foi excluído. ${CONFIRA_A_LISTA}`;
// O banner sumiu do banco entre a leitura da tela e a gravação (editar,
// excluir ou trocar a ordem): mesma frase nos três caminhos.
const TEXTO_BANNER_EXCLUIDO_EM_OUTRO_APARELHO =
  "Este banner foi excluído em outro aparelho ou você não tem mais acesso a ele.";
// A resposta do INSERT se perdeu (erro sem código): o banco pode ter gravado.
const TEXTO_QUEDA_AO_ADICIONAR =
  "A conexão caiu e não sabemos se o banner foi salvo. Conferimos a lista.";
// A repetição provou que o banner existe (chave primária), mas a leitura dele
// não voltou: a lista relida mostra como ficou.
const TEXTO_JA_SALVO_SEM_LEITURA = `O banner já estava salvo. ${CONFIRA_A_LISTA}`;

// FILA DA ORDEM NO BANCO. Arrumar as posições (`normalizeBannersOrder`) e
// trocar dois banners de lugar são, hoje, uma RPC cada, sob a trava da página
// no banco (migration 20261651000000), o que vale também ENTRE aparelhos. A
// fila abaixo continua: numa loja sem as RPCs novas, arrumar volta a LER a
// ordem e gravar cada posição numa gravação separada. As duas mexem na mesma
// coluna, e a tela não espera pela arrumação (excluir, criar e editar a
// disparam em segundo plano): com rede lenta, a troca feita logo em seguida
// era desfeita quando a arrumação antiga terminava por último, e a lista
// voltava à ordem de antes na próxima leitura.
//
// Um contador de geração não resolve aqui: as gravações da arrumação saem de
// uma vez e, depois de enviadas, não dá para recolher. O que resolve é uma
// operação de ordem começar só quando a anterior terminou — e cada vaga é
// limitada pelo mesmo prazo das gravações do painel, para uma rede pendurada
// não prender a troca para sempre (estourou: solta a vaga e segue, como as
// demais gravações da tela fazem com a trava local).
let vagaAnteriorDaOrdem: Promise<unknown> = Promise.resolve();

function naFilaDaOrdem<T>(operacao: () => Promise<T>): Promise<T> {
  const anterior = vagaAnteriorDaOrdem;
  const execucao = anterior.then(operacao);
  vagaAnteriorDaOrdem = anterior
    .then(() =>
      aguardarComPrazo(execucao, PRAZO_DA_GRAVACAO_DO_BANNER_MS, () =>
        erroDeConsultaSemResposta(),
      ),
    )
    .catch(() => {});
  return execucao;
}

export function normalizeBannersOrder(
  pos: "home_top" | "home_middle" | "home_bottom",
  prioritarioId?: string,
  salvoDepoisDoEmpate = false,
): Promise<void> {
  // Contrato público: registra falhas, mas não rejeita quem dispara em fundo.
  return normalizarOrdemOuFalhar(pos, prioritarioId, salvoDepoisDoEmpate).catch(
    () => {},
  );
}

function normalizarOrdemOuFalhar(
  pos: "home_top" | "home_middle" | "home_bottom",
  prioritarioId?: string,
  salvoDepoisDoEmpate = false,
): Promise<void> {
  return naFilaDaOrdem(() =>
    arrumarAOrdemNoBanco(pos, prioritarioId, salvoDepoisDoEmpate),
  );
}

// A RPC nova não existe nesta loja (o front sobe antes do banco numa loja
// atrasada): PGRST202 no PostgREST, 42883 no Postgres. Só aí vale o caminho
// antigo; qualquer outro erro é erro.
function rpcAusente(error: { code?: string } | null | undefined): boolean {
  return error?.code === "PGRST202" || error?.code === "42883";
}

async function arrumarAOrdemNoBanco(
  pos: "home_top" | "home_middle" | "home_bottom",
  prioritarioId: string | undefined,
  salvoDepoisDoEmpate: boolean,
) {
  try {
    // Uma transação só, sob a trava da página no banco: duas arrumações (de
    // dois aparelhos, ou excluir seguido de trocar) esperam uma pela outra.
    const { data: regravados, error: erroDaRpc } = await supabase.rpc(
      "normalize_banners_atomic",
      {
        p_position: pos,
        p_prioritario: prioritarioId,
        p_prioritario_depois: salvoDepoisDoEmpate,
      },
    );
    if (!erroDaRpc) {
      if (regravados) {
        console.log(
          `[Banners] Normalized ${regravados} orders for position: ${pos}`,
        );
      }
      return;
    }
    if (!rpcAusente(erroDaRpc)) throw erroDaRpc;
    await arrumarBannerABanner(pos, prioritarioId, salvoDepoisDoEmpate);
  } catch (err) {
    console.error("[Banners] Error normalizing banners order:", err);
    throw err;
  }
}

/** O caminho antigo (loja sem `normalize_banners_atomic`): lê a ordem e grava
 * cada posição numa gravação separada. */
async function arrumarBannerABanner(
  pos: "home_top" | "home_middle" | "home_bottom",
  prioritarioId: string | undefined,
  salvoDepoisDoEmpate: boolean,
) {
  const { data, error } = await supabase
    .from("banners")
    .select("id, order")
    .eq("position", pos)
    .order("order", { ascending: true })
    .order("id", { ascending: true });

  if (error) throw error;
  if (!data || data.length === 0) return;

  // Subir/criar entra antes do empate; descer entra depois, na posição pedida.
  const updates = data
    .sort(
      (a, b) =>
        (a.order ?? 0) - (b.order ?? 0) ||
        (salvoDepoisDoEmpate ? -1 : 1) *
          (Number(b.id === prioritarioId) - Number(a.id === prioritarioId)) ||
        a.id.localeCompare(b.id),
    )
    .map((b: any, idx: number) => {
      const targetOrder = idx + 1;
      if (b.order !== targetOrder) {
        return supabase
          .from("banners")
          .update({ order: targetOrder })
          .eq("id", b.id);
      }
      return null;
    })
    .filter(Boolean);

  if (updates.length > 0) {
    const results = await Promise.all(updates);
    for (const result of results) {
      if (result?.error) throw result.error;
    }
    console.log(
      `[Banners] Normalized ${updates.length} orders for position: ${pos}`,
    );
  }
}

/**
 * Troca um banner de lugar no banco. Com a direção, o vizinho é achado DENTRO
 * do banco, sob a trava da página (`move_banner_atomic`), e volta o id de com
 * quem trocou (null: já estava na ponta). Sem a direção — ou numa loja que
 * ainda não tem a RPC nova — troca com o vizinho que a tela mandou
 * (`reorder_banners_atomic`) e `vizinhoNoBanco` volta undefined.
 */
async function trocarAOrdemNoBanco(
  posicao: "home_top" | "home_middle" | "home_bottom",
  bannerId: string,
  vizinhoDaTela: string,
  direcao: "cima" | "baixo" | undefined,
): Promise<{ error: unknown; vizinhoNoBanco?: string | null }> {
  if (direcao) {
    const { data, error } = await supabase.rpc("move_banner_atomic", {
      p_position: posicao,
      p_banner_id: bannerId,
      p_direcao: direcao,
    });
    if (!rpcAusente(error)) {
      return error ? { error } : { error: null, vizinhoNoBanco: data ?? null };
    }
  }
  const { error } = await supabase.rpc("reorder_banners_atomic", {
    p_position: posicao,
    p_banner_id_1: bannerId,
    p_banner_id_2: vizinhoDaTela,
  });
  return { error };
}

/** Conexão do cofre fechada (saída cancelada, outra aba)? Dublês de teste não
 * implementam `isClosed` e contam como abertos. */
function cofreFechado(vault: DataVault): boolean {
  return typeof vault.isClosed === "function" && vault.isClosed();
}

// Um id malformado faria o banco recusar o lote todo. Aceita exatamente o que
// o Postgres aceita como uuid (hífen opcional depois de cada 4 dígitos, chaves
// opcionais) e leva à forma com hífens.
const SO_HEX = /^[0-9a-f]+$/;

type SnapshotDeOrdem = Map<string, { order: Banner["order"]; indice: number }>;

function capturarSnapshotDeOrdem(
  lista: readonly Banner[],
  posicoes: ReadonlySet<Banner["position"]>,
): SnapshotDeOrdem {
  const snap: SnapshotDeOrdem = new Map();
  for (const pos of posicoes) {
    let idx = 0;
    for (const b of lista) {
      if (b.position === pos) {
        snap.set(b.id, { order: b.order, indice: idx++ });
      }
    }
  }
  return snap;
}

function restaurarOrdemDasPosicoes(
  listaAtual: readonly Banner[],
  posicoes: ReadonlySet<Banner["position"]>,
  snapshot: SnapshotDeOrdem,
): Banner[] {
  let resultado = listaAtual.map((b) => {
    if (!posicoes.has(b.position)) return b;
    const item = snapshot.get(b.id);
    return item !== undefined ? { ...b, order: item.order } : b;
  });

  for (const pos of posicoes) {
    const ordenados = resultado
      .filter((b) => b.position === pos)
      .sort((a, b) => {
        const diff = (a.order ?? 0) - (b.order ?? 0);
        if (diff !== 0) return diff;
        const idxA = snapshot.get(a.id)?.indice;
        const idxB = snapshot.get(b.id)?.indice;
        if (idxA !== undefined && idxB !== undefined) return idxA - idxB;
        if (idxA !== undefined) return -1;
        if (idxB !== undefined) return 1;
        return 0;
      });
    let cursor = 0;
    resultado = resultado.map((b) =>
      b.position === pos ? (ordenados[cursor++] ?? b) : b,
    );
  }
  return resultado;
}

function idDeProduto(bruto: string): string | undefined {
  let texto = bruto.toLowerCase();
  if (texto.startsWith("{")) texto = texto.slice(1);
  if (texto.endsWith("}")) texto = texto.slice(0, -1);
  // Cada trecho entre hífens tem de ter dígitos em múltiplos de 4: assim o
  // hífen só cai depois de um bloco de 4, nunca duplo, no início ou no fim.
  const trechos = texto.split("-");
  if (trechos.some((t) => t.length % 4 !== 0 || !SO_HEX.test(t))) return;
  const hex = trechos.join("");
  if (hex.length !== 32) return;
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function produtoDoDestino(link: Banner["link"]): string | undefined {
  try {
    const destino = destinoDoBanner(link);
    if (!destino) return;
    const origem = window.location.origin;
    const url = new URL(destino, origem);
    // Mesma leitura do roteador (App.tsx): sem barra final e sem maiúsculas.
    const caminho = url.pathname.toLowerCase().replace(/\/$/, "");
    if (url.origin !== origem || caminho !== "/product-detail") return;
    const id = url.searchParams.get("id");
    if (id) return idDeProduto(id);
  } catch {
    // Link inválido não impede a checagem dos outros banners.
  }
}

export function useBanners(adminMode = false) {
  const computador = useTelaDeComputador();
  const { isAdmin } = useAuth();
  const vaultRef = useRef<DataVault | null>(null);
  const [banners, setBanners] = useState<Banner[]>(bannersEmCache() || []);
  const bannersRef = useRef<Banner[]>(banners);
  const mutacoesEmVooPorIdRef = useRef(new Set<string>());
  const [isLoaded, setIsLoaded] = useState(!!bannersEmCache());
  // A ÚLTIMA leitura na rede falhou. Sem isto a tela não distinguia "a loja
  // não tem banner" de "não deu para ler": com a leitura marcada como
  // concluída, a lista vazia sugeria criar o primeiro e saíam duplicados.
  // Volta a false assim que uma leitura funciona.
  const [erroDeLeitura, setErroDeLeitura] = useState(false);
  const isFetchingRef = useRef(false);
  const falhasConsecutivasRef = useRef(0);
  const reagendarPollingAposSucessoRef = useRef<(() => void) | null>(null);

  // Persist to DataVault (non-blocking helper)
  const persistToVault = useCallback((items: Banner[]) => {
    // Cofre fechado (saída da página cancelada, outra aba subiu a versão):
    // a conexão que o mount guardou está morta — reabre antes de gravar.
    if (vaultRef.current && cofreFechado(vaultRef.current)) {
      DataVault.init()
        .then((vault) => {
          vaultRef.current = vault;
          return vault.replaceAll("banners", items).then(() => {
            vault.setLastSync("banners");
          });
        })
        .catch(() => {});
      return;
    }
    vaultRef.current
      ?.replaceAll("banners", items)
      .then(() => {
        vaultRef.current?.setLastSync("banners");
      })
      .catch(() => {});
  }, []);

  // Toda mutação local (criar, editar, reordenar, excluir, reverter) atualiza
  // estado e vault — e TEM de atualizar o cache de módulo junto: o próximo
  // mount (a Home abrindo depois do painel) nasce dele, e o throttle de 60s
  // confia que ele reflete a última verdade conhecida. Sem isto, um banner
  // criado agora não aparecia na Home por até 1 minuto — e um excluído
  // ressuscitaria nela no mesmo intervalo.
  //
  // `gravacaoConfirmada`: o servidor acabou de aceitar a gravação (criar e
  // excluir). Aí a lista local é a verdade conhecida e o erro de leitura
  // anterior deixa de valer -- sem isto, excluir o último banner depois de uma
  // leitura falha mostrava "Não foi possível carregar" em vez de "Nenhum
  // Banner". Atualização otimista e reversão NÃO passam por aqui: nada foi
  // confirmado (e a reversão de uma gravação que falhou não prova leitura).
  const applyLocalBanners = useCallback(
    (items: Banner[], gravacaoConfirmada = false) => {
      gravarBannersLocais(items);
      persistToVault(items);
      bannersRef.current = items;
      setBanners(items);
      if (gravacaoConfirmada) setErroDeLeitura(false);
    },
    [persistToVault],
  );

  const normalizeLocalBannersOrder = useCallback(
    (
      pos: "home_top" | "home_middle" | "home_bottom",
      currentList: Banner[],
      prioritarioId?: string,
      salvoDepoisDoEmpate = false,
    ): Banner[] => {
      const samePosBanners = currentList
        .filter((b) => b.position === pos)
        .sort(
          (a, b) =>
            (a.order ?? 0) - (b.order ?? 0) ||
            (salvoDepoisDoEmpate ? -1 : 1) *
              (Number(b.id === prioritarioId) -
                Number(a.id === prioritarioId)) ||
            a.id.localeCompare(b.id),
        );

      const orderMap = new Map(samePosBanners.map((b, idx) => [b.id, idx + 1]));

      return currentList.map((b) =>
        b.position === pos ? { ...b, order: orderMap.get(b.id) ?? b.order } : b,
      );
    },
    [],
  );

  const deleteStorageFileByUrl = useCallback(async (imageUrl: string) => {
    try {
      if (!imageUrl || imageUrl.includes("placeholder")) return;
      const url = new URL(imageUrl);
      const fileName = url.pathname.split("/").pop();
      if (fileName) {
        // Banner MARCADO: as 3 cópias reduzidas moram ao lado e saem junto
        // (nunca fica cópia órfã, nem endereço marcado sem cópia). A guarda
        // "outro banner ainda usa esta imagem" é de quem chama, pela URL
        // inteira -- e as cópias são função dela. Na dúvida, só o arquivo.
        const copias =
          marcaDe(imageUrl) &&
          url.pathname.startsWith("/storage/v1/object/public/banners/")
            ? (nomesDasCopias(fileName) ?? [])
            : [];
        await supabase.storage.from("banners").remove([fileName, ...copias]);
      }
    } catch (err) {
      console.warn(
        "[useBanners] Failed to delete storage file from URL:",
        imageUrl,
        err,
      );
    }
  }, []);

  // Arte que SAI de um banner (banner excluído, ou arte trocada ao editar):
  // guarda uma cópia em `backup/` ANTES de apagar, como o produto faz. A cópia
  // que falha (erro ou exceção) SEGURA o apagar: sobrar um arquivo custa
  // espaço, apagar sem cópia custa a arte da lojista. Quem decide se a arte
  // ainda é usada por outro banner é de quem chama (`imagemDoBannerEmUso`).
  // O envio que a lojista cancelou segue em `deleteStorageFileByUrl`: aquela
  // arte nunca foi de banner nenhum.
  const apagarArteGuardandoCopia = useCallback(
    async (imageUrl: string) => {
      const rota = rotaDoBackupDaArte(imageUrl, Date.now());
      if (rota.tipo === "backup") return;
      if (rota.tipo === "copiar") {
        try {
          const { error } = await supabase.storage
            .from("banners")
            .copy(rota.origem, rota.destino);
          if (error) throw error;
        } catch (err) {
          console.warn(
            "[useBanners] Sem cópia de segurança da arte; o arquivo fica onde está:",
            rota.origem,
            err,
          );
          return;
        }
      }
      await deleteStorageFileByUrl(imageUrl);
    },
    [deleteStorageFileByUrl],
  );

  // Load from DataVault on mount (instant, <5ms)
  useEffect(() => {
    let cancelled = false;
    const initVaultAndLoad = async () => {
      try {
        const vault = await DataVault.init();
        vaultRef.current = vault;
        if (!bannersEmCache()) {
          const cached = await vault.getAll<Banner>("banners");
          // A rede pode ter confirmado uma lista vazia durante a leitura.
          if (cached.length > 0 && !cancelled && semearBannersDoCofre(cached)) {
            bannersRef.current = cached;
            setBanners(cached);
            setIsLoaded(true);
          }
        }
      } catch (err) {
        console.error("[useBanners] DataVault load failed:", err);
      }
    };
    initVaultAndLoad();
    return () => {
      cancelled = true;
    };
  }, []);

  // `doBanco`: releitura depois que a seta ou o editor do painel desfez uma
  // mudança otimista e o banco pode ter gravado outra coisa. Sai como consulta
  // nova, sem carona na que já estava em voo (começou antes da mudança e
  // devolveria o cache local).
  const executarFetchBanners = useCallback(
    async (
      _onlyActive = false,
      forceRefresh = false,
      doBanco = false,
    ): Promise<"ok" | "erro" | "pulado"> => {
      const geracao = geracaoDasMutacoesDeBanners();
      // If a network fetch is already active (a da tela ou a do boot), wait for
      // it (never duplicate parallel fetches)
      const emVoo = doBanco ? null : consultaDeBannersEmVoo();
      if (emVoo) {
        try {
          const data = await emVoo;
          const proximos =
            geracao === geracaoDasMutacoesDeBanners()
              ? data
              : bannersEmCache() || [];
          bannersRef.current = proximos;
          setBanners(proximos);
          setErroDeLeitura(false);
          setIsLoaded(true);
          const estavaEmBackoff = falhasConsecutivasRef.current > 0;
          falhasConsecutivasRef.current = 0;
          if (estavaEmBackoff) {
            reagendarPollingAposSucessoRef.current?.();
          }
          return "ok";
        } catch {
          /* fallback */
          // A consulta que esta tela pegou carona falhou: sem isto a loja
          // sem banner ficava com o esqueleto ligado para sempre.
          setErroDeLeitura(true);
          setIsLoaded(true);
          return "erro";
        }
      }

      // Prevent duplicate concurrent fetches
      if (isFetchingRef.current && !forceRefresh) return "pulado";

      isFetchingRef.current = true;

      try {
        const mappedBanners = await (doBanco
          ? pedirBanners({ nova: true })
          : pedirBanners());
        const proximos =
          geracao === geracaoDasMutacoesDeBanners()
            ? mappedBanners
            : bannersEmCache() || [];
        bannersRef.current = proximos;
        setBanners(proximos);
        setErroDeLeitura(false);
        const estavaEmBackoff = falhasConsecutivasRef.current > 0;
        falhasConsecutivasRef.current = 0;
        if (estavaEmBackoff) {
          reagendarPollingAposSucessoRef.current?.();
        }
        return "ok";
      } catch (error: any) {
        console.error("[Banners] Error fetching banners:", error.message);
        setErroDeLeitura(true);
        return "erro";
      } finally {
        setIsLoaded(true);
        isFetchingRef.current = false;
      }
    },
    [],
  );

  const fetchBanners = useCallback(
    async (_onlyActive = false, forceRefresh = false, doBanco = false) => {
      await executarFetchBanners(_onlyActive, forceRefresh, doBanco);
    },
    [executarFetchBanners],
  );

  // Gravação que estourou o prazo: a tela é solta com o aviso da operação e a
  // lista é relida (sem esperar) para mostrar o que o servidor de fato guardou.
  // `doBanco`: a seta do painel, que relê sem carona (ver `fetchBanners`).
  const aoFicarSemResposta = (erro: unknown, doBanco = false): boolean => {
    if (!ehConsultaSemResposta(erro)) return false;
    toast.warning((erro as Error).message, { duration: 12_000 });
    void fetchBanners(false, true, doBanco);
    return true;
  };

  // Painel: o cache pode ter sido semeado pelo pedido do boot ANTES do login,
  // e sem sessão o banco só devolve os banners públicos (pausados, agendados e
  // vencidos ficam de fora). O throttle de 60 s tratava isso como fresco e a
  // lojista que entrou logo e abriu a tela de Banners via só os públicos. Por
  // isso o painel revalida UMA vez a cada montagem, sem throttle. A ref impede
  // a segunda consulta quando `isLoaded` vira true logo depois da primeira.
  const revalidouNoPainelRef = useRef(false);

  useEffect(() => {
    // Only fetch from network if DataVault didn't have cached data
    if (!isLoaded) {
      revalidouNoPainelRef.current = true;
      fetchBanners(false, true);
    } else if (adminMode && !revalidouNoPainelRef.current) {
      // Mostra o cache já e confirma na rede em segundo plano; a geração das
      // mutações (em `fetchBanners`) impede que a resposta desfaça uma edição.
      revalidouNoPainelRef.current = true;
      fetchBanners(false, true);
    } else if (Date.now() - horaDaUltimaConsultaDeBanners() > FETCH_THROTTLE) {
      // Stale-While-Revalidate: cached data is shown, fetch fresh in background if throttled out
      fetchBanners(false, true);
    }
  }, [fetchBanners, isLoaded, adminMode]);

  // A leitura pública omite banners futuros: o relógio local não consegue
  // exibir um banner que ainda não recebeu. Usa `setTimeout` recursivo com
  // recuo exponencial em erro consecutivo (60s -> 120s -> 240s -> 300s) e
  // pausa quando `navigator.onLine === false`.
  useEffect(() => {
    if (adminMode) return;
    let cancelado = false;
    let timer: number | undefined;
    let ciclo = 0;

    const cancelarTimer = () => {
      if (timer !== undefined) {
        window.clearTimeout(timer);
        timer = undefined;
      }
    };

    const podeAgendar = () =>
      !cancelado &&
      document.visibilityState === "visible" &&
      !navegadorEstaOffline();

    const agendar = () => {
      cancelarTimer();
      if (!podeAgendar()) return;
      const cicloAtual = ++ciclo;
      const atraso = atrasoDaReleituraDeBannersMs(
        falhasConsecutivasRef.current,
      );
      timer = window.setTimeout(() => {
        timer = undefined;
        if (cicloAtual !== ciclo || !podeAgendar()) return;
        void executarFetchBanners().then((resultado) => {
          if (cancelado || cicloAtual !== ciclo) return;
          if (resultado === "erro") {
            falhasConsecutivasRef.current += 1;
          } else if (resultado === "ok") {
            falhasConsecutivasRef.current = 0;
          }
          agendar();
        });
      }, atraso);
    };

    const acompanharVisibilidade = () => {
      if (document.visibilityState !== "visible") {
        ciclo++;
        cancelarTimer();
        return;
      }
      agendar();
    };

    const aoFicarOffline = () => {
      ciclo++;
      cancelarTimer();
    };

    const aoVoltarOnline = () => {
      falhasConsecutivasRef.current = 0;
      agendar();
    };

    reagendarPollingAposSucessoRef.current = agendar;
    acompanharVisibilidade();
    document.addEventListener("visibilitychange", acompanharVisibilidade);
    window.addEventListener("offline", aoFicarOffline);
    window.addEventListener("online", aoVoltarOnline);
    return () => {
      cancelado = true;
      ciclo++;
      cancelarTimer();
      reagendarPollingAposSucessoRef.current = null;
      document.removeEventListener("visibilitychange", acompanharVisibilidade);
      window.removeEventListener("offline", aoFicarOffline);
      window.removeEventListener("online", aoVoltarOnline);
    };
  }, [adminMode, executarFetchBanners]);

  // Para banners já conhecidos, acerta a troca no horário exato.
  const [agora, setAgora] = useState(Date.now);
  useEffect(() => {
    if (adminMode) return;
    const atualizarRelogio = () => setAgora(Date.now());
    const aoVoltar = () => {
      if (!document.hidden) atualizarRelogio();
    };
    const instante = Date.now();
    let proxima = Number.POSITIVE_INFINITY;
    for (const banner of banners) {
      if (!banner.active) continue;
      for (const limite of [
        banner.startDate ? new Date(banner.startDate).getTime() : Number.NaN,
        // O fim é inclusivo, como na regra de exibição abaixo.
        banner.endDate ? new Date(banner.endDate).getTime() + 1 : Number.NaN,
      ]) {
        if (limite > instante) proxima = Math.min(proxima, limite);
      }
    }
    const timer = Number.isFinite(proxima)
      ? window.setTimeout(
          atualizarRelogio,
          Math.min(proxima - instante, 2147483647),
        )
      : undefined;
    document.addEventListener("visibilitychange", aoVoltar);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", aoVoltar);
    };
  }, [banners, adminMode, agora]);

  // Só a lista que alimenta os carrosséis é filtrada. O cache e o cofre
  // continuam com todos os banners para o painel mostrar seus avisos.
  const produtosDosBanners = useMemo(() => {
    const porBanner = new Map<string, string>();
    if (!adminMode) {
      for (const banner of banners) {
        if (!banner.active) continue;
        const id = produtoDoDestino(banner.link);
        if (id) porBanner.set(banner.id, id);
      }
    }
    return porBanner;
  }, [adminMode, banners]);
  const [consultaDeProdutos, setConsultaDeProdutos] = useState<{
    destinos: ReadonlyMap<string, string>;
    indisponiveis: ReadonlySet<string>;
  } | null>(null);

  useEffect(() => {
    if (!produtosDosBanners.size) return;
    let cancelada = false;
    const ids = [...new Set(produtosDosBanners.values())];
    const concluir = (indisponiveis: ReadonlySet<string>) => {
      if (!cancelada) {
        setConsultaDeProdutos({ destinos: produtosDosBanners, indisponiveis });
      }
    };
    // StrictMode pode desmontar o primeiro efeito antes da consulta sair.
    void Promise.resolve().then(async () => {
      if (cancelada) return;
      try {
        const { data, error } = await aguardarComPrazo(
          Promise.resolve(
            supabase.from("vw_produtos_public").select("id").in("id", ids),
          ),
          PRAZO_DA_CONSULTA_DOS_BANNERS_MS,
          () => erroDeConsultaSemResposta(),
        );
        // Se falhar, não esconda banners por falta de resposta do catálogo.
        if (error || !data) {
          concluir(new Set());
          return;
        }
        const encontrados = new Set(data.map((p) => p.id));
        concluir(new Set(ids.filter((id) => !encontrados.has(id))));
      } catch {
        concluir(new Set());
      }
    });
    return () => {
      cancelada = true;
    };
  }, [produtosDosBanners]);

  const agoraNaTela = Date.now();
  const bannerElegivel = useCallback(
    (b: Banner) => {
      if (!b.active || !imagemDoBannerParaTela(b, computador)) return false;
      if (b.startDate && agoraNaTela < Date.parse(b.startDate)) return false;
      if (b.endDate && agoraNaTela > Date.parse(b.endDate)) return false;
      return true;
    },
    [agoraNaTela, computador],
  );
  const aguardandoProdutos =
    consultaDeProdutos?.destinos !== produtosDosBanners;
  // A reserva pertence à posição e só vale para banners que poderiam aparecer
  // agora: um banner futuro, vencido ou sem foto não deve ocupar espaço.
  const posicoesComBannerPendente =
    aguardandoProdutos && produtosDosBanners.size > 0
      ? new Set(
          banners
            .filter((b) => produtosDosBanners.has(b.id) && bannerElegivel(b))
            .map((b) => b.position),
        )
      : undefined;

  const getBannersByPosition = useCallback(
    (position: Banner["position"]) => {
      return banners
        .filter((b) => {
          if (b.position !== position) return false;
          if (adminMode) return true;
          if (!bannerElegivel(b)) return false;
          const produto = produtosDosBanners.get(b.id);
          // Uma resposta anterior não libera os destinos da lista atual.
          return (
            !produto ||
            (!aguardandoProdutos &&
              !consultaDeProdutos?.indisponiveis.has(produto))
          );
        })
        .sort(
          (a, b) =>
            (a.order ?? 0) - (b.order ?? 0) ||
            (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
        );
    },
    [
      banners,
      adminMode,
      bannerElegivel,
      aguardandoProdutos,
      produtosDosBanners,
      consultaDeProdutos,
    ],
  );

  const uploadBannerImage = async (
    file: File,
    opcoes?: OpcoesDoEnvioDeFoto,
  ): Promise<string> => {
    if (!isAdmin) {
      throw new Error(
        "Acesso negado: Apenas administradores podem fazer upload de imagens de banners.",
      );
    }
    try {
      const veioDeHeic = ehHeic(file);
      let entrada = file;
      if (veioDeHeic) {
        const convertida = await converterHeicParaJpeg(file);
        if (!convertida) {
          const ilegivel = new Error("A imagem não abre neste aparelho.");
          ilegivel.name = "FotoIlegivel";
          throw ilegivel;
        }
        entrada = convertida;
      }
      // A loja IKCOUS não tem redimensionamento no servidor (imageUrl.ts):
      // a foto crua do celular (vários MB) iria inteira a toda cliente na
      // tela inicial. Reduz ANTES do envio, como a foto de produto — o
      // utilitário é fail-open (falha ou formato intocável = o original).
      const redimensionada = await redimensionarImagem(entrada);
      // Reduzida de verdade = a imagem abriu. Se voltou o mesmo arquivo, nada
      // provou isso (o redimensionamento falha em silêncio): confere aqui, em
      // vez de publicar um banner quebrado como "enviado com sucesso".
      if (
        !veioDeHeic &&
        redimensionada === entrada &&
        !(await imagemAbre(entrada))
      ) {
        const ilegivel = new Error("A imagem não abre neste aparelho.");
        ilegivel.name = "FotoIlegivel";
        throw ilegivel;
      }
      const pronto = await arquivoJpegSemExif(redimensionada);
      const fileExt = extensaoDaFoto(pronto);
      // Com `opcoes.piramide` (só o painel a entrega), as 3 cópias reduzidas
      // sobem antes e a original ganha nome marcado; sem ela, ou em qualquer
      // falha das cópias, `<epoch>-<aleatório>.<ext>` como sempre.
      const filePath = await gravarFotoComPiramide({
        bucket: supabase.storage.from("banners"),
        base: `${Date.now()}-${Math.random().toString(36).substring(2)}`,
        ext: fileExt,
        foto: pronto,
        piramide: opcoes?.piramide,
      });

      const { data } = supabase.storage.from("banners").getPublicUrl(filePath);

      return data.publicUrl;
    } catch (error) {
      console.error("Error uploading banner:", error);
      throw error;
    }
  };

  // `idDoFormulario`: id gerado no aparelho quando o editor abriu em modo
  // novo, o MESMO em toda nova tentativa. Se a conexão cai depois de o banco
  // gravar, a repetição bate na chave primária (23505 `banners_pkey`) em vez
  // de criar uma cópia que todas as clientes veriam. Mesmo molde do produto.
  const addBanner = async (
    banner: Omit<Banner, "id">,
    { idDoFormulario }: { idDoFormulario?: string } = {},
  ) => {
    if (!isAdmin)
      throw new Error(
        "Acesso negado: Apenas administradores podem adicionar banners.",
      );
    try {
      let { data, error } = await aguardarComPrazo(
        Promise.resolve(
          supabase
            .from("banners")
            .insert([
              {
                ...(idDoFormulario ? { id: idDoFormulario } : {}),
                image_url: banner.imageUrl,
                ...(banner.desktopImageUrl !== undefined
                  ? { desktop_image_url: banner.desktopImageUrl || null }
                  : {}),
                title: banner.title,
                link: banner.link,
                position: banner.position,
                active: banner.active,
                order: banner.order,
                subtitle: banner.subtitle,
                title_color: banner.titleColor,
                subtitle_color: banner.subtitleColor,
                button_text: banner.buttonText,
                button_bg_color: banner.buttonBgColor,
                button_text_color: banner.buttonTextColor,
                font_family: banner.fontFamily,
                overlay_color: banner.overlayColor,
                overlay_opacity: banner.overlayOpacity,
                badge_text: banner.badgeText,
                template_type: banner.templateType,
                product_id: banner.productId || null,
                start_date: banner.startDate || null,
                end_date: banner.endDate || null,
                show_text_overlay: banner.showTextOverlay ?? true,
              },
            ])
            .select()
            .single(),
        ),
        PRAZO_DA_GRAVACAO_DO_BANNER_MS,
        () => erroDeConsultaSemResposta(TEXTO_SEM_RESPOSTA_AO_ADICIONAR),
      );

      let recuperadoAposConflito = false;
      if (
        idDoFormulario &&
        error?.code === "23505" &&
        error.message?.includes('"banners_pkey"')
      ) {
        // A tentativa anterior gravou e a resposta é que se perdeu. Só leia a
        // linha: regravar poderia desfazer o que está no ar.
        const relido = await aguardarComPrazo(
          Promise.resolve(
            supabase
              .from("banners")
              .select("*")
              .eq("id", idDoFormulario)
              .maybeSingle(),
          ),
          PRAZO_DA_GRAVACAO_DO_BANNER_MS,
          () => erroDeConsultaSemResposta(TEXTO_JA_SALVO_SEM_LEITURA),
        );
        if (relido.error || !relido.data) {
          throw erroDeConsultaSemResposta(TEXTO_JA_SALVO_SEM_LEITURA);
        }
        data = relido.data;
        error = null;
        recuperadoAposConflito = true;
      }

      if (error) throw error;
      if (!data)
        throw erroDeConsultaSemResposta(TEXTO_SEM_RESPOSTA_AO_ADICIONAR);

      const newBanner: Banner = {
        id: data.id,
        imageUrl: data.image_url,
        desktopImageUrl: data.desktop_image_url || null,
        title: data.title || "",
        link: data.link || undefined,
        position: data.position as "home_top" | "home_middle" | "home_bottom",
        active: data.active ?? true,
        order: data.order || 0,
        subtitle: data.subtitle || "",
        titleColor: data.title_color || "",
        subtitleColor: data.subtitle_color || "",
        buttonText: data.button_text || "",
        buttonBgColor: data.button_bg_color || "",
        buttonTextColor: data.button_text_color || "",
        fontFamily: data.font_family || "",
        overlayColor: data.overlay_color || "",
        overlayOpacity:
          data.overlay_opacity !== null && data.overlay_opacity !== undefined
            ? Number(data.overlay_opacity)
            : undefined,
        badgeText: data.badge_text || "",
        templateType: data.template_type || "default",
        productId: data.product_id || undefined,
        startDate: data.start_date || null,
        endDate: data.end_date || null,
        showTextOverlay: data.show_text_overlay ?? true,
      };

      // A lista relida depois da queda pode já trazer o banner recuperado.
      const updatedBanners = normalizeLocalBannersOrder(
        data.position as "home_top" | "home_middle" | "home_bottom",
        [...bannersRef.current.filter((b) => b.id !== newBanner.id), newBanner],
        data.id,
      );
      // Criar um banner não prova que a leitura funciona: o aviso de leitura
      // que falhou continua até uma leitura bem-sucedida.
      applyLocalBanners(updatedBanners);

      // Async normalization of position order in DB
      normalizeBannersOrder(
        data.position as "home_top" | "home_middle" | "home_bottom",
        data.id,
      ).catch(() => {});

      toast.success(
        recuperadoAposConflito
          ? "O banner já estava salvo."
          : "Banner adicionado com sucesso!",
      );
      // `bannerGravado`: o que o banco guardou. Na recuperação pode diferir do
      // que esta tentativa mandou (a lojista mexeu depois da queda).
      return { ...data, recuperadoAposConflito, bannerGravado: newBanner };
    } catch (error) {
      console.error("Error adding banner:", error);
      if (aoFicarSemResposta(error)) throw error;
      const sessao = mensagemDeErroDeSessaoDoPainel(error);
      if (!sessao && ehGravacaoIncerta(error)) {
        toast.warning(TEXTO_QUEDA_AO_ADICIONAR, { duration: 12_000 });
        void fetchBanners(false, true);
      } else {
        toast.error(
          sessao
            ? "Sua sessão expirou ou esta conta não tem permissão para salvar o banner. Se os dados do banner ainda estiverem na tela, copie o que digitou antes de sair da conta. Entre de novo e tente salvar o banner outra vez."
            : "Erro ao adicionar banner.",
        );
      }
      throw error;
    }
  };

  const updateBanner = async (id: string, updates: Partial<Banner>) => {
    if (!isAdmin)
      throw new Error(
        "Acesso negado: Apenas administradores podem atualizar banners.",
      );
    if (mutacoesEmVooPorIdRef.current.has(id)) return;
    mutacoesEmVooPorIdRef.current.add(id);

    let oldBanner: Banner | undefined;
    const posicoesAfetadas = new Set<Banner["position"]>();
    let snapshotDaPosicao: SnapshotDeOrdem = new Map();
    let mudouPosicaoOuOrdem = false;
    let salvandoOrdem = false;

    try {
      const atuais = bannersRef.current;
      oldBanner = atuais.find((b) => b.id === id);
      mudouPosicaoOuOrdem = Boolean(
        oldBanner &&
          ((updates.position !== undefined &&
            updates.position !== oldBanner.position) ||
            updates.order !== undefined),
      );
      if (oldBanner && mudouPosicaoOuOrdem) {
        posicoesAfetadas.add(oldBanner.position);
        if (updates.position) posicoesAfetadas.add(updates.position);
        snapshotDaPosicao = capturarSnapshotDeOrdem(atuais, posicoesAfetadas);
      }
      const salvoDepoisDoEmpate =
        !!oldBanner &&
        (!updates.position || updates.position === oldBanner.position) &&
        typeof updates.order === "number" &&
        updates.order > (oldBanner.order ?? 0);

      // Optimistic Update sobre a lista viva em ref (preserva mutações paralelas de outros IDs)
      let updated = atuais.map((b) => (b.id === id ? { ...b, ...updates } : b));

      if (
        updates.position &&
        oldBanner &&
        updates.position !== oldBanner.position
      ) {
        updated = normalizeLocalBannersOrder(oldBanner.position, updated);
        updated = normalizeLocalBannersOrder(updates.position, updated, id);
      } else if (updates.order !== undefined && oldBanner) {
        updated = normalizeLocalBannersOrder(
          oldBanner.position,
          updated,
          id,
          salvoDepoisDoEmpate,
        );
      }

      applyLocalBanners(updated);
      const dbUpdates: any = {};
      if (updates.imageUrl !== undefined)
        dbUpdates.image_url = updates.imageUrl;
      if (updates.desktopImageUrl !== undefined)
        dbUpdates.desktop_image_url = updates.desktopImageUrl || null;
      if (updates.title !== undefined) dbUpdates.title = updates.title;
      if (updates.link !== undefined) dbUpdates.link = updates.link;
      if (updates.position !== undefined) dbUpdates.position = updates.position;
      if (updates.active !== undefined) dbUpdates.active = updates.active;
      if (updates.order !== undefined) dbUpdates.order = updates.order;
      if (updates.subtitle !== undefined) dbUpdates.subtitle = updates.subtitle;
      if (updates.titleColor !== undefined)
        dbUpdates.title_color = updates.titleColor;
      if (updates.subtitleColor !== undefined)
        dbUpdates.subtitle_color = updates.subtitleColor;
      if (updates.buttonText !== undefined)
        dbUpdates.button_text = updates.buttonText;
      if (updates.buttonBgColor !== undefined)
        dbUpdates.button_bg_color = updates.buttonBgColor;
      if (updates.buttonTextColor !== undefined)
        dbUpdates.button_text_color = updates.buttonTextColor;
      if (updates.fontFamily !== undefined)
        dbUpdates.font_family = updates.fontFamily;
      if (updates.overlayColor !== undefined)
        dbUpdates.overlay_color = updates.overlayColor;
      if (updates.overlayOpacity !== undefined)
        dbUpdates.overlay_opacity = updates.overlayOpacity;
      if (updates.badgeText !== undefined)
        dbUpdates.badge_text = updates.badgeText;
      if (updates.templateType !== undefined)
        dbUpdates.template_type = updates.templateType;
      if (updates.productId !== undefined)
        dbUpdates.product_id = updates.productId || null;
      if (updates.startDate !== undefined)
        dbUpdates.start_date = updates.startDate || null;
      if (updates.endDate !== undefined)
        dbUpdates.end_date = updates.endDate || null;
      if (updates.showTextOverlay !== undefined)
        dbUpdates.show_text_overlay = updates.showTextOverlay;

      // `.select("id")`: o banco responde sucesso com 0 linhas quando a
      // política de acesso barra o UPDATE (ou o banner não existe mais).
      const { data: gravadas, error } = await aguardarComPrazo(
        Promise.resolve(
          supabase.from("banners").update(dbUpdates).eq("id", id).select("id"),
        ),
        PRAZO_DA_GRAVACAO_DO_BANNER_MS,
        () => erroDeConsultaSemResposta(TEXTO_SEM_RESPOSTA_AO_EDITAR),
      );

      if (error) throw error;
      if (!gravadas?.length) {
        const indisponivel = new Error("Nenhum banner foi alterado.");
        indisponivel.name = "BannerIndisponivel";
        throw indisponivel;
      }

      // Uma versão (ou outra campanha) ainda pode usar a imagem substituída.
      if (oldBanner) {
        for (const url of imagensDoBanner(oldBanner)) {
          if (!imagemDoBannerEmUso(url, bannersRef.current)) {
            apagarArteGuardandoCopia(url).catch(() => {});
          }
        }
      }

      // Só confirmar depois de gravar também as posições dos outros banners.
      if (
        oldBanner &&
        (updates.order !== undefined || updates.position !== undefined)
      ) {
        salvandoOrdem = true;
        await aguardarComPrazo(
          (async () => {
            if (updates.position && updates.position !== oldBanner.position) {
              await normalizarOrdemOuFalhar(oldBanner.position);
              await normalizarOrdemOuFalhar(updates.position, id);
            } else {
              await normalizarOrdemOuFalhar(
                oldBanner.position,
                id,
                salvoDepoisDoEmpate,
              );
            }
          })(),
          PRAZO_DA_GRAVACAO_DO_BANNER_MS,
          () => new Error("Sem resposta ao salvar a ordem dos banners."),
        );
        salvandoOrdem = false;
      }

      toast.success("Banner atualizado com sucesso!");
    } catch (error) {
      console.error("Error updating banner:", error);
      if (salvandoOrdem) {
        // A gravação principal já foi confirmada; a foto antiga pode ter sido
        // apagada. Desfaz só a arrumação otimista, nunca o conteúdo salvo nem
        // mutações confirmadas de outros banners.
        const comBannerRevertido = bannersRef.current.map((b) =>
          b.id === id && oldBanner
            ? { ...b, order: oldBanner.order, position: oldBanner.position }
            : b,
        );
        applyLocalBanners(
          restaurarOrdemDasPosicoes(
            comBannerRevertido,
            posicoesAfetadas,
            snapshotDaPosicao,
          ),
        );
        toast.error(
          "Não foi possível salvar a nova ordem dos banners. Tente de novo.",
        );
        const falhaDaOrdem = new Error(
          "A edição foi salva, mas a ordem não foi confirmada.",
          { cause: error },
        );
        falhaDaOrdem.name = "BannerOrdemNaoSalva";
        // Sem carona: a leitura em voo devolveria o retrato desfeito.
        void fetchBanners(false, true, true);
        throw falhaDaOrdem;
      }
      // Rollback cirúrgico: restaura só o banner afetado sem desfazer
      // mutações paralelas bem-sucedidas (ou exclusões) de outros banners.
      const comOldBanner = bannersRef.current.map((b) =>
        b.id === id && oldBanner ? oldBanner : b,
      );
      applyLocalBanners(
        mudouPosicaoOuOrdem
          ? restaurarOrdemDasPosicoes(
              comOldBanner,
              posicoesAfetadas,
              snapshotDaPosicao,
            )
          : comOldBanner,
      );
      // Sem carona: a leitura em voo devolveria o retrato desfeito.
      if (aoFicarSemResposta(error, true)) {
        // Aviso e releitura já saíram: nada a acrescentar.
      } else if (
        error instanceof Error &&
        error.name === "BannerIndisponivel"
      ) {
        toast.error(TEXTO_BANNER_EXCLUIDO_EM_OUTRO_APARELHO);
        await fetchBanners(false, true, true);
      } else {
        toast.error(
          mensagemDeErroDeSessaoDoPainel(error) ?? "Erro ao atualizar banner.",
        );
      }
      throw error;
    } finally {
      mutacoesEmVooPorIdRef.current.delete(id);
    }
  };

  // `direcao`: o lado para onde a lojista mandou (setas do painel). Com ela o
  // banco acha o vizinho de agora; `overBannerId` é o que a tela mostra.
  const reorderBanners = async (
    activeBannerId: string,
    overBannerId: string,
    direcao?: "cima" | "baixo",
  ) => {
    if (!isAdmin) {
      toast.error(
        "Acesso negado: Apenas administradores podem reordenar banners.",
      );
      return;
    }

    if (activeBannerId === overBannerId) return;

    const atuais = bannersRef.current;
    const activeBanner = atuais.find((b) => b.id === activeBannerId);
    const overBanner = atuais.find((b) => b.id === overBannerId);
    if (!activeBanner || !overBanner) return;
    if (activeBanner.position !== overBanner.position) return;

    const activePosition = activeBanner.position;
    const samePosBanners = atuais.filter((b) => b.position === activePosition);
    const idsEnvolvidos = Array.from(new Set(samePosBanners.map((b) => b.id)));
    if (idsEnvolvidos.some((id) => mutacoesEmVooPorIdRef.current.has(id))) {
      return;
    }
    for (const id of idsEnvolvidos) {
      mutacoesEmVooPorIdRef.current.add(id);
    }

    const posicoesAfetadas = new Set<Banner["position"]>([activePosition]);
    const snapshotDaPosicao = capturarSnapshotDeOrdem(atuais, posicoesAfetadas);
    let newBanners = [...atuais];

    try {
      // Resolve clashing orders locally before the optimistic swap
      const hasOrderCollision = samePosBanners.some((b, idx) => {
        const matchIndex = samePosBanners.findIndex((x) => x.order === b.order);
        return matchIndex !== idx;
      });

      if (hasOrderCollision) {
        console.log(
          `[Banners] Collision detected in ${activePosition}. Normalizing before swap.`,
        );
        const sorted = [...samePosBanners].sort((a, b) => {
          if ((a.order ?? 0) !== (b.order ?? 0))
            return (a.order ?? 0) - (b.order ?? 0);
          return a.id.localeCompare(b.id);
        });
        const normalized = sorted.map((b, idx) => ({ ...b, order: idx + 1 }));
        newBanners = newBanners.map(
          (b) => normalized.find((item) => item.id === b.id) ?? b,
        );
      }

      // 1. Optimistic Update
      const activeIndex = newBanners.findIndex((b) => b.id === activeBannerId);
      const overIndex = newBanners.findIndex((b) => b.id === overBannerId);

      if (activeIndex !== -1 && overIndex !== -1) {
        const activeB = { ...newBanners[activeIndex] };
        const overB = { ...newBanners[overIndex] };

        // Swap the 'order' values
        const tempOrder = activeB.order;
        activeB.order = overB.order;
        overB.order = tempOrder;

        newBanners[activeIndex] = overB;
        newBanners[overIndex] = activeB;

        // Sort by order
        const cachedBanners = [...newBanners];
        cachedBanners[activeIndex] = overB;
        cachedBanners[overIndex] = activeB;
        cachedBanners.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));

        applyLocalBanners(cachedBanners);
      }

      // Na fila da ordem: se uma arrumação de posições ainda está gravando,
      // a troca espera por ela (o prazo conta só a partir da RPC).
      const { error, vizinhoNoBanco } = await naFilaDaOrdem(() =>
        aguardarComPrazo(
          trocarAOrdemNoBanco(
            activePosition,
            activeBannerId,
            overBannerId,
            direcao,
          ),
          PRAZO_DA_GRAVACAO_DO_BANNER_MS,
          () => erroDeConsultaSemResposta(TEXTO_SEM_RESPOSTA_AO_REORDENAR),
        ),
      );

      if (error) throw error;
      // O banco trocou com outro vizinho (outro aparelho mudou a lista) ou com
      // nenhum (já estava na ponta): a troca otimista da tela não é a gravada,
      // então a lista é relida do banco — de verdade, sem carona numa leitura
      // que começou antes da troca e devolveria a troca otimista.
      if (vizinhoNoBanco !== undefined && vizinhoNoBanco !== overBannerId) {
        void fetchBanners(false, true, true);
      }
    } catch (error) {
      // Rollback restrito à posição ativa: restaura `.order` e ordem relativa
      // original (inclusive em empate) sem tocar outras posições nem descartar
      // banners novos.
      applyLocalBanners(
        restaurarOrdemDasPosicoes(
          bannersRef.current,
          posicoesAfetadas,
          snapshotDaPosicao,
        ),
      );
      console.error("Error reordering banners:", error);
      // Sem resposta: o aviso e a releitura já saíram por `aoFicarSemResposta`.
      if (aoFicarSemResposta(error, true)) return;
      // A RPC recusa com "Banner não encontrado." quando outro aparelho excluiu
      // um dos dois: o retrato desfeito ainda o mostra, então a lista é relida
      // do banco para ele sair da tela e do cofre local.
      const mensagem = (error as { message?: unknown } | null)?.message;
      toast.error(
        typeof mensagem === "string" && mensagem.includes("não encontrado")
          ? TEXTO_BANNER_EXCLUIDO_EM_OUTRO_APARELHO
          : "Erro ao reordenar banners.",
      );
      void fetchBanners(false, true, true);
    } finally {
      for (const id of idsEnvolvidos) {
        mutacoesEmVooPorIdRef.current.delete(id);
      }
    }
  };

  const deleteBanner = async (id: string, imageUrl?: string) => {
    if (!isAdmin)
      throw new Error(
        "Acesso negado: Apenas administradores podem excluir banners.",
      );
    if (mutacoesEmVooPorIdRef.current.has(id)) return;
    mutacoesEmVooPorIdRef.current.add(id);
    try {
      // `.select("id")`: 0 linhas apagadas também vem como sucesso.
      const { data: apagadas, error } = await aguardarComPrazo(
        Promise.resolve(
          supabase.from("banners").delete().eq("id", id).select("id"),
        ),
        PRAZO_DA_GRAVACAO_DO_BANNER_MS,
        () => erroDeConsultaSemResposta(TEXTO_SEM_RESPOSTA_AO_EXCLUIR),
      );

      if (error) throw error;
      if (!apagadas?.length) {
        const indisponivel = new Error("Nenhum banner foi apagado.");
        indisponivel.name = "BannerIndisponivel";
        throw indisponivel;
      }

      const atuais = bannersRef.current;
      const deletedBanner = atuais.find((b) => b.id === id);

      let updated = atuais.filter((b) => b.id !== id);
      for (const url of imagensDoBanner(deletedBanner ?? { imageUrl })) {
        if (!imagemDoBannerEmUso(url, updated)) {
          apagarArteGuardandoCopia(url).catch(() => {});
        }
      }
      if (deletedBanner) {
        updated = normalizeLocalBannersOrder(deletedBanner.position, updated);
        normalizeBannersOrder(deletedBanner.position).catch(() => {});
      }

      applyLocalBanners(updated, true);
      toast.success("Banner excluído com sucesso!");
    } catch (error) {
      console.error("Error deleting banner:", error);
      if (aoFicarSemResposta(error)) {
        // Aviso e releitura já saíram: nada a acrescentar.
      } else if (
        error instanceof Error &&
        error.name === "BannerIndisponivel"
      ) {
        toast.error(TEXTO_BANNER_EXCLUIDO_EM_OUTRO_APARELHO);
        await fetchBanners(false, true, true);
      } else {
        toast.error("Erro ao excluir banner.");
      }
      throw error;
    } finally {
      mutacoesEmVooPorIdRef.current.delete(id);
    }
  };

  // Realtime sync: re-read from DataVault when RealtimeSyncEngine updates banners
  useSyncListener(
    ["banners"],
    useCallback(async () => {
      if (vaultRef.current) {
        // SEM guarda de "lista vazia": ela engolia o caso em que a lista
        // ficou vazia, e a tela seguia mostrando o banner excluído até
        // alguém recarregar a página.
        //
        // Mas lista vazia tem DOIS significados: pode ser a lojista
        // excluindo o ÚLTIMO banner em outro dispositivo (esvaziar é o
        // certo) OU uma leitura que falhou (conexão fechada por outra aba
        // durante um purge, store ausente...) -- o `catch` de `getAll`
        // resolve `[]` nos dois casos. Por isso `getAllOrThrow`, que
        // REJEITA em vez de mascarar a falha como "vazio de verdade".
        try {
          if (cofreFechado(vaultRef.current)) {
            vaultRef.current = await DataVault.init();
          }
          const fresh = await vaultRef.current.getAllOrThrow<Banner>("banners");
          acompanharBannersDoRealtime(fresh);
          bannersRef.current = fresh;
          setBanners(fresh);
        } catch (err) {
          // Leitura do cofre falhou -- manter o que já está na tela é
          // melhor que esvaziar a lista por causa de uma falha de leitura.
          console.warn(
            "[useBanners] Falha ao reler o cofre; mantendo a lista atual:",
            err,
          );
        }
      }
    }, []),
  );

  // O banner como o banco o guarda AGORA, lido sem carona numa consulta em voo.
  // Para o editor conferir a data que a lojista não mexeu contra o que outro
  // aparelho pode ter gravado depois que a tela abriu. `null`: o banner não
  // está mais lá (excluído em outro aparelho). Falha de rede rejeita: quem
  // chama decide se segue sem a conferência.
  const lerBannerAtual = async (id: string): Promise<Banner | null> => {
    const lista = await pedirBanners({ nova: true });
    return lista.find((b) => b.id === id) ?? null;
  };

  return {
    banners,
    isLoaded,
    erroDeLeitura,
    lerBannerAtual,
    getBannersByPosition,
    posicoesComBannerPendente,
    uploadBannerImage,
    addBanner,
    updateBanner,
    deleteBanner,
    deleteStorageFile: deleteStorageFileByUrl,
    reorderBanners,
    refreshBanners: fetchBanners,
  };
}
