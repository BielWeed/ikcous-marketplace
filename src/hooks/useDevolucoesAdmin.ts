import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { clearAnalyticsCache } from "@/hooks/useAnalytics";
import { formatarDataHoraBrasilia } from "@/lib/data-da-loja";
import { contarDesistenciasDoPainel } from "@/lib/desistencias-do-painel";
import {
  AVISO_RESGATE_ETIQUETA,
  corpoDoErroDaEdge,
  formatarReais,
  fraseDasPecasDeProdutoExcluido,
  lerDevolucaoDetalhe,
  lerListaAdmin,
  lerRegistroDesfeito,
  lerRespostaEtiquetaReversa,
  lerResultadoDeStatus,
  lerResultadoLiberacaoVinculo,
  marcarDesfeitasPelaLoja,
  mensagemDoErro,
  reaisComVirgula,
  totalAbertas,
} from "@/lib/devolucao";
import {
  fraseDasPecasEntregues,
  lerResultadoConclusaoDoPainel,
} from "@/lib/devolucao-troca";
import { fraseDasPecasSemTamanho } from "@/lib/pecas-sem-tamanho";
import {
  PRAZO_DA_CONSULTA_DO_PAINEL_MS,
  aguardarComPrazo,
  ehConexaoCaiuSemResposta,
  ehConsultaSemResposta,
  erroDeConsultaSemResposta,
} from "@/lib/prazo-da-requisicao";
import { supabase } from "@/lib/supabase";
import { prepararTextoDeBuscaDoPainel } from "@/lib/texto-de-busca-do-painel";
import { ehUuidValido } from "@/lib/uuid-valido";
import type {
  ContagemPorStatus,
  DevolucaoDetalhe,
  InspecaoDoItem,
  LinhaDevolucaoAdmin,
  OrigemDaSaida,
  PecaParaEntregar,
  ResolucaoDevolucao,
  ResultadoConclusaoDoPainel,
  StatusDevolucao,
} from "@/types/devolucao";

const PAGINA = 50;
/** Teto de `p_limite` na RPC (LEAST(..., 200)). */
const LIMITE_MAXIMO = 200;
const ERRO_GENERICO = "Não foi possível concluir agora. Tente de novo.";

// Prazos da ESPERA da tela (a gravação pode chegar ao servidor depois — por
// isso, no estouro, a ficha é relida e o aviso manda conferir, nunca diz que
// "não foi feito"). Rede pendurada conecta e não responde: sem prazo a ficha
// inteira ficava com os botões apagados, sem frase e sem saída.
/** RPC de gravação (decidir, registrar, reprovar, concluir, liberar vínculo). */
const PRAZO_DA_GRAVACAO_MS = 20_000;
/** Edge com provedor externo por trás (Melhor Envio, Mercado Pago). */
const PRAZO_DA_EDGE_MS = 30_000;
/** Releitura da ficha depois de uma ação. */
const PRAZO_DA_RELEITURA_MS = 15_000;

const TEXTO_SEM_RESPOSTA_DA_ACAO =
  "Sem resposta da rede. Confira na ficha se a mudança apareceu antes de tentar de novo.";
const TEXTO_SEM_RESPOSTA_DA_CONCLUSAO =
  "Sem resposta da rede. Confira na ficha se a devolução foi concluída e se o reembolso aparece antes de tentar de novo.";
/**
 * Dois aparelhos concluindo a mesma devolução (decisão do sócio, 28/11/2026):
 * o segundo é recusado pelo banco. A tela relê a ficha e, se ela já está
 * concluída, diz isso no lugar da frase crua da recusa — sem depender dela.
 */
export const TEXTO_CONCLUIDA_EM_OUTRO_APARELHO =
  "Essa devolução já foi concluída em outro aparelho";

/** Aviso fixo da ficha quando a geração do código de postagem é recusada. */
export interface AvisoDaEtiquetaReversa {
  readonly titulo: string;
  /** A frase da edge como veio (com o status do Melhor Envio), em texto menor. */
  readonly detalhe: string | null;
}

export const AVISO_COMPRA_REVERSA_NAO_CONCLUIDA =
  "O Melhor Envio não concluiu a compra: nada foi cobrado. Antes de tentar de novo, abra o carrinho do Melhor Envio e apague o envio desta devolução, se ele estiver lá. Depois confira o saldo e toque em Gerar código de postagem de novo.";

// As recusas DEFINIDAS do pagamento do envio reverso, sem `resgate` — a edge
// `melhor-envio-etiqueta` já diz "nada foi pago": checkout 2xx com status de
// não pago, checkout 4xx e a recusa em que o vínculo não soltou. A edge não
// manda um campo para isso, então casa pelo começo da frase dela.
const RE_COMPRA_REVERSA_RECUSADA =
  /^O Melhor Envio (?:não fechou a compra|recusou a compra|recusou o pagamento) do envio reverso/;

export function avisoDaRecusaDaEtiquetaReversa(
  erro: string,
): AvisoDaEtiquetaReversa {
  return RE_COMPRA_REVERSA_RECUSADA.test(erro)
    ? { titulo: AVISO_COMPRA_REVERSA_NAO_CONCLUIDA, detalhe: erro }
    : { titulo: erro, detalhe: null };
}

/** O AdminLayout escuta este evento e reconta a bolinha vermelha do sino. */
const EVENTO_RECONTAR_AVISOS = "admin:recontar-avisos";

function pedirRecontagemDoSino() {
  window.dispatchEvent(new Event(EVENTO_RECONTAR_AVISOS));
}

/** Mesmo texto do estorno do pedido (useEstornosDoPedido): a linha já existe
 * no ledger e o cron `reconciliar-pagamentos` a executa se o clique falhar. */
export const TEXTO_REEMBOLSO_NA_FILA =
  "Devolução concluída. O reembolso ficou registrado e o Mercado Pago é acionado em até 10 minutos.";

/** O `status` que a edge `estornar-pagamento` devolve numa resposta 2xx:
 * `concluido` (200), `falhou`/`recusado` (200) ou `em_processamento` (202).
 * Nenhum deles chega como `error` no supabase-js — só o corpo diz o que houve. */
function statusDaEdge(data: unknown): string | null {
  if (typeof data !== "object" || data === null) return null;
  const status = (data as { status?: unknown }).status;
  return typeof status === "string" ? status : null;
}

/** O aviso do reembolso conta o que o Mercado Pago de fato respondeu: só
 * `concluido` diz "enviado". Sem status legível, não afirma nada. */
function avisarDesfechoDoReembolso(
  status: string | null,
  valor: string,
  estoque: string,
) {
  switch (status) {
    case "concluido":
      toast.success(
        `Devolução concluída. Reembolso de ${valor} enviado ao Mercado Pago.${estoque}`,
      );
      return;
    case "em_processamento":
      toast.info(
        `Devolução concluída. O reembolso de ${valor} está em andamento no Mercado Pago. Acompanhe logo abaixo, nesta devolução.${estoque}`,
      );
      return;
    case "falhou":
      toast.warning(
        `Devolução concluída, mas o Mercado Pago não conseguiu devolver ${valor}. Logo abaixo, nesta devolução, veja a situação do reembolso e, se aparecer o botão Tentar de novo, toque nele.${estoque}`,
        { duration: 15_000 },
      );
      return;
    case "recusado":
      toast.warning(
        `Devolução concluída, mas o Mercado Pago recusou o reembolso de ${valor}. Logo abaixo, nesta devolução, veja a situação do reembolso e, se aparecer o botão Tentar de novo, toque nele.${estoque}`,
        { duration: 15_000 },
      );
      return;
    default:
      toast.info(
        `Devolução concluída. Não consegui confirmar o reembolso de ${valor} agora. Veja a situação logo abaixo, nesta devolução.${estoque}`,
      );
  }
}

// ---------------------------------------------------------------------------
// Lista do painel
// ---------------------------------------------------------------------------

export interface ListaDoPainel {
  itens: LinhaDevolucaoAdmin[];
  total: number;
  contagem: ContagemPorStatus | null;
  carregando: boolean;
  erro: boolean;
  temMais: boolean;
  carregarMais: () => void;
  recarregar: () => void;
}

/**
 * `admin_devolucoes_listar` com filtro por status e busca (protocolo, nome do
 * cliente ou começo do id do pedido — a busca é do servidor). A contagem por
 * status vem sempre inteira, independente do filtro: é ela que pinta os chips.
 */
export function useDevolucoesAdmin(args: {
  status: StatusDevolucao | null;
  busca: string;
  ativo?: boolean;
}): ListaDoPainel {
  const { status, busca, ativo = true } = args;
  const [itens, setItens] = useState<LinhaDevolucaoAdmin[]>([]);
  const [total, setTotal] = useState(0);
  const [contagem, setContagem] = useState<ContagemPorStatus | null>(null);
  // Começa carregando quando ativo: o primeiro render não pode afirmar
  // "Nenhuma devolução ainda" antes de o efeito disparar a busca.
  const [carregando, setCarregando] = useState(ativo);
  const [erro, setErro] = useState(false);
  const ativoRef = useRef(ativo);
  const rodadaRef = useRef(0);
  // Offset do SERVIDOR: soma das linhas cruas recebidas. `itens.length` fica
  // menor depois do dedupe e faria "Mostrar mais" repetir a mesma página.
  const [lidas, setLidas] = useState(0);
  const lidasRef = useRef(0);
  // Total visto na última leitura aceita: se ele muda durante o "Mostrar
  // mais", entrou/saiu devolução no servidor e o offset já não aponta onde
  // apontava (a página repete uma linha e a nova nunca seria alcançada).
  const totalRef = useRef(0);
  const chaveRef = useRef(`${status ?? ""}|${busca}`);

  const buscar = useCallback(
    async (offset: number, limite = PAGINA) => {
      if (!ativoRef.current) return;
      const rodada = ++rodadaRef.current;
      const valeAinda = () => ativoRef.current && rodada === rodadaRef.current;
      setCarregando(true);
      try {
        const { data, error } = await aguardarComPrazo(
          Promise.resolve(
            supabase.rpc("admin_devolucoes_listar", {
              p_status: status,
              p_busca: prepararTextoDeBuscaDoPainel(busca) || null,
              p_limite: limite,
              p_offset: offset,
            }),
          ),
          PRAZO_DA_CONSULTA_DO_PAINEL_MS,
          () => erroDeConsultaSemResposta(),
        );
        if (!valeAinda()) return;
        const lista = error ? null : lerListaAdmin(data);
        if (!lista) {
          setErro(true);
          return;
        }
        if (offset > 0 && lista.total !== totalRef.current) {
          // A lista andou sob nós: relê do início, com o que já estava na
          // tela mais uma página, em vez de anexar a um offset deslocado.
          void buscar(0, Math.min(LIMITE_MAXIMO, lidasRef.current + PAGINA));
          return;
        }
        const itens = await marcarDesfeitasPelaLoja(lista.itens, (ids) =>
          supabase.rpc("devolucoes_desfeitas_pela_loja", { p_ids: ids }),
        );
        if (!valeAinda()) return;
        setItens((antes) => {
          if (offset === 0) return itens;
          // Item novo no servidor desloca a paginação: não repete id.
          const vistos = new Set(antes.map((i) => i.id));
          return [...antes, ...itens.filter((i) => !vistos.has(i.id))];
        });
        lidasRef.current = offset + lista.itens.length;
        setLidas(lidasRef.current);
        totalRef.current = lista.total;
        setTotal(lista.total);
        setContagem(lista.contagem);
        setErro(false);
      } catch {
        if (valeAinda()) setErro(true);
      } finally {
        if (valeAinda()) setCarregando(false);
      }
    },
    [status, busca],
  );

  useEffect(() => {
    if (!ativo) {
      ativoRef.current = false;
      rodadaRef.current += 1;
      setCarregando(false);
      return;
    }
    ativoRef.current = true;
    // Filtro novo: as linhas do filtro anterior não ficam à mostra (nem
    // clicáveis) e o "Mostrar mais" dele não anexaria página errada.
    const chave = `${status ?? ""}|${busca}`;
    if (chave !== chaveRef.current) {
      chaveRef.current = chave;
      setItens([]);
      setTotal(0);
      setLidas(0);
      lidasRef.current = 0;
      totalRef.current = 0;
    }
    // Volta a ativa com a lista paginada: relê tudo, não encolhe a 50.
    void buscar(0, Math.min(LIMITE_MAXIMO, Math.max(PAGINA, lidasRef.current)));
    return () => {
      ativoRef.current = false;
      rodadaRef.current += 1;
    };
  }, [ativo, buscar, status, busca]);

  return {
    itens,
    total,
    contagem,
    carregando,
    erro,
    temMais: lidas < total,
    carregarMais: () => void buscar(lidasRef.current),
    // Releitura no lugar: mantém o que já foi paginado (até o teto da RPC).
    recarregar: () =>
      void buscar(
        0,
        Math.min(LIMITE_MAXIMO, Math.max(PAGINA, lidasRef.current)),
      ),
  };
}

/** Quantas devoluções estão em andamento e desistências por contato a conferir (botão da tela de Pedidos). */
export function useDevolucoesAbertas(ativo = true): {
  abertas: number | null;
  solicitadas: number;
  desistencias: number | null;
} {
  const [contagem, setContagem] = useState<ContagemPorStatus | null>(null);
  const [desistencias, setDesistencias] = useState<number | null>(null);

  useEffect(() => {
    if (!ativo) return;
    let vivo = true;
    // Leitura mais nova atropela a mais velha: resposta atrasada não volta o
    // número no tempo (mesmo padrão do `useAvisosDoLojista`).
    let rodadaAtual = 0;
    const ler = () => {
      const rodada = ++rodadaAtual;
      void (async () => {
        try {
          const { data, error } = await supabase.rpc(
            "admin_devolucoes_listar",
            {
              p_limite: 1,
            },
          );
          const lista = error ? null : lerListaAdmin(data);
          if (vivo && rodada === rodadaAtual && lista) {
            setContagem(lista.contagem);
          }
        } catch {
          // Botão continua existindo, só sem o número: a tela de Devoluções
          // diz a verdade quando aberta. Na releitura, o número anterior fica.
        }
      })();
      void contarDesistenciasDoPainel()
        .then((total) => {
          if (vivo && rodada === rodadaAtual) {
            setDesistencias(total);
          }
        })
        .catch(() => {
          // Falha em desistências não derruba a contagem de devoluções. Na
          // releitura, o número anterior fica.
        });
    };
    ler();
    // A tela de Pedidos fica aberta no balcão: relê quando a página volta ao
    // foco (celular desbloqueado) e quando o painel pede recontagem (prazo de
    // devolução salvo), os mesmos gatilhos do sino. Sem apagar o número.
    const aoMudarAVisibilidade = () => {
      if (document.visibilityState === "visible") ler();
    };
    const aoPedirRecontagem = () => ler();
    document.addEventListener("visibilitychange", aoMudarAVisibilidade);
    window.addEventListener(EVENTO_RECONTAR_AVISOS, aoPedirRecontagem);
    return () => {
      vivo = false;
      document.removeEventListener("visibilitychange", aoMudarAVisibilidade);
      window.removeEventListener(EVENTO_RECONTAR_AVISOS, aoPedirRecontagem);
    };
  }, [ativo]);

  return {
    abertas: contagem ? totalAbertas(contagem) : null,
    solicitadas: contagem?.solicitada ?? 0,
    desistencias,
  };
}

// ---------------------------------------------------------------------------
// Ficha de UMA devolução + ações do lojista
// ---------------------------------------------------------------------------

export type AcaoEmVoo =
  | "decidir"
  | "registrar"
  | "etiqueta"
  | "concluir"
  | "reprovar"
  | "liberar_vinculo"
  | "desfazer_registro";

export interface FichaDaDevolucao {
  detalhe: DevolucaoDetalhe | null;
  /** URL assinada (10 min) por caminho de foto; `null` = não abriu. */
  fotos: ReadonlyMap<string, string | null>;
  carregando: boolean;
  erro: boolean;
  naoEncontrada: boolean;
  emVoo: AcaoEmVoo | null;
  recarregar: () => Promise<void>;
  aprovar: (args: {
    mensagem: string;
    coletaEm: string | null;
  }) => Promise<boolean>;
  recusar: (mensagem: string) => Promise<boolean>;
  marcarEmTransito: (codigo: string) => Promise<boolean>;
  marcarRecebida: () => Promise<boolean>;
  gerarEtiquetaReversa: () => Promise<boolean>;
  /**
   * A última recusa do "Gerar código de postagem", fixa na ficha até a próxima
   * tentativa (o toast some; a lojista precisa da orientação enquanto confere
   * o carrinho do Melhor Envio). `null` sem recusa.
   */
  avisoDaEtiqueta: AvisoDaEtiquetaReversa | null;
  /**
   * Achado 1 (rodada 6b, revisão de risco): a "saída" de painel para um
   * vínculo real preso sem código de postagem —
   * `admin_devolucao_liberar_vinculo_reverso` (20261179000000). SEMPRE com
   * `p_conferi_no_melhor_envio: true` — a RPC nega por padrão para qualquer
   * id real, então quem chama aqui já passou pela confirmação explícita no
   * componente (o "Conferi em Meus envios..."); a RPC ainda recusa sozinha
   * se um marcador de pagamento CONFIRMADO existir (sem exceção possível).
   */
  liberarVinculoReverso: () => Promise<boolean>;
  concluir: (args: {
    resolucao: ResolucaoDevolucao;
    itens: InspecaoDoItem[];
    valorReembolso: number | null;
    observacao: string;
    origemSaida?: OrigemDaSaida;
    /**
     * Na TROCA, a peça que a loja entregou (sai do estoque na conclusão,
     * 20261683000000). Ignorado no reembolso e no vale.
     */
    entregues?: readonly PecaParaEntregar[];
  }) => Promise<ResultadoConclusaoDoPainel | null>;
  registrarReembolsoPorFora: (
    refundEsperado: string,
    origemSaida?: OrigemDaSaida,
  ) => Promise<unknown>;
  reprovar: (motivo: string) => Promise<boolean>;
  /** "Registrei errado": só a devolução que a loja abriu e em que nada andou. */
  desfazerRegistro: () => Promise<boolean>;
}

/** Renova as fotos antes dos 10 min (600 s) da assinatura vencerem. */
const RENOVAR_FOTOS_MS = 8 * 60 * 1000;

async function assinarFotos(
  caminhos: readonly string[],
): Promise<Map<string, string | null>> {
  const pares = await Promise.all(
    caminhos.map(async (caminho) => {
      try {
        const { data, error } = await aguardarComPrazo(
          supabase.storage.from("devolucoes").createSignedUrl(caminho, 600),
          PRAZO_DA_CONSULTA_DO_PAINEL_MS,
          erroDeConsultaSemResposta,
        );
        return [caminho, error ? null : (data?.signedUrl ?? null)] as const;
      } catch {
        return [caminho, null] as const;
      }
    }),
  );
  return new Map(pares);
}

/**
 * Lê `devolucao_detalhe` e executa as ações do lojista. Cada ação chama a
 * RPC (que valida a máquina de estados com FOR UPDATE — nunca o status da
 * tela), avisa o resultado e relê a ficha. A trava `emVoo` é por ref E por
 * estado: o ref impede o clique duplo no mesmo tick; o estado pinta o botão.
 */
export function useDevolucaoAdmin(
  id: string | null,
  aoMudar?: () => void,
): FichaDaDevolucao {
  const [detalhe, setDetalhe] = useState<DevolucaoDetalhe | null>(null);
  const [fotos, setFotos] = useState<ReadonlyMap<string, string | null>>(
    () => new Map(),
  );
  const [carregando, setCarregando] = useState(false);
  const [erro, setErro] = useState(false);
  const [naoEncontrada, setNaoEncontrada] = useState(false);
  const [emVoo, setEmVoo] = useState<AcaoEmVoo | null>(null);
  const [avisoDaEtiqueta, setAvisoDaEtiqueta] =
    useState<AvisoDaEtiquetaReversa | null>(null);
  const montadoRef = useRef(true);
  const emVooRef = useRef(false);
  const idRef = useRef(id);
  const aoMudarRef = useRef(aoMudar);
  const rodadaRef = useRef(0);
  const acaoAtualRef = useRef(0);
  /** A ficha da ÚLTIMA leitura que valeu (a que foi para a tela); `null` antes de ler. */
  const ultimaLidaRef = useRef<DevolucaoDetalhe | null>(null);

  useEffect(() => {
    montadoRef.current = true;
    return () => {
      montadoRef.current = false;
      rodadaRef.current += 1;
      acaoAtualRef.current += 1;
    };
  }, []);

  useEffect(() => {
    idRef.current = id;
    aoMudarRef.current = aoMudar;
  }, [id, aoMudar]);

  const carregar = useCallback(async () => {
    if (!montadoRef.current || id === null || idRef.current !== id) return;
    const rodada = ++rodadaRef.current;
    if (!ehUuidValido(id)) {
      ultimaLidaRef.current = null;
      setDetalhe(null);
      setFotos(new Map());
      setErro(false);
      setNaoEncontrada(true);
      setCarregando(false);
      return;
    }
    const valeAinda = () =>
      montadoRef.current &&
      idRef.current === id &&
      rodada === rodadaRef.current;
    setCarregando(true);
    setErro(false);
    setNaoEncontrada(false);
    try {
      const { data, error } = await aguardarComPrazo(
        Promise.resolve(supabase.rpc("devolucao_detalhe", { p_id: id })),
        PRAZO_DA_CONSULTA_DO_PAINEL_MS,
        () => erroDeConsultaSemResposta(),
      );
      if (!valeAinda()) return;
      const codigoErro =
        error && typeof error === "object" && "code" in error
          ? (error as { code?: unknown }).code
          : undefined;
      if (codigoErro === "P0002" || (!error && data == null)) {
        ultimaLidaRef.current = null;
        setDetalhe(null);
        setFotos(new Map());
        setErro(false);
        setNaoEncontrada(true);
        return;
      }
      const lida = error ? null : lerDevolucaoDetalhe(data);
      if (!lida) {
        setErro(true);
        return;
      }
      ultimaLidaRef.current = lida;
      setDetalhe(lida);
      setErro(false);
      setNaoEncontrada(false);
      const assinadas = await assinarFotos(lida.fotos);
      if (valeAinda()) setFotos(assinadas);
    } catch {
      if (valeAinda()) setErro(true);
    } finally {
      if (valeAinda()) setCarregando(false);
    }
  }, [id]);

  // A trava em voo, o aviso da etiqueta e a ficha pertencem a este `id`:
  // trocar de devolução começa limpo e invalida ações/leituras da anterior.
  useEffect(() => {
    acaoAtualRef.current += 1;
    emVooRef.current = false;
    ultimaLidaRef.current = null;
    setEmVoo(null);
    setAvisoDaEtiqueta(null);
    setDetalhe(null);
    setFotos(new Map());
    setErro(false);
    setNaoEncontrada(false);
    setCarregando(false);
    if (id !== null) void carregar();
    return () => {
      rodadaRef.current += 1;
    };
  }, [id, carregar]);

  // O endereço assinado vale 10 min (600 s, política da casa): com a ficha
  // aberta por mais tempo, o link e a miniatura da foto da cliente morreriam.
  // Renova SÓ as fotos (sem reler a ficha) a cada 8 min e quando a aba
  // volta ao primeiro plano (o navegador congela o intervalo em aba escondida).
  // Depende do array de caminhos: cada `carregar()` troca o array, o que
  // reinicia o relógio junto com a assinatura recém-feita.
  const caminhosDasFotos = detalhe?.fotos ?? null;
  useEffect(() => {
    if (!caminhosDasFotos || caminhosDasFotos.length === 0) return;
    let ativo = true;
    let renovando = false;
    const renovar = async () => {
      if (renovando) return;
      renovando = true;
      const rodada = rodadaRef.current;
      // Vale enquanto a ficha for a mesma e nenhuma releitura tiver começado.
      const valeAinda = () => ativo && rodada === rodadaRef.current;
      try {
        const novas = await assinarFotos(caminhosDasFotos);
        if (!valeAinda()) return;
        // Falha na renovação não apaga o que já está na tela: mantém o
        // endereço antigo daquele caminho e tenta de novo na próxima.
        setFotos((atuais) => {
          const mescladas = new Map<string, string | null>();
          for (const caminho of caminhosDasFotos) {
            mescladas.set(
              caminho,
              novas.get(caminho) ?? atuais.get(caminho) ?? null,
            );
          }
          return mescladas;
        });
      } finally {
        renovando = false;
      }
    };
    const aoMudarAba = () => {
      if (document.visibilityState === "visible") void renovar();
    };
    const intervalo = setInterval(() => void renovar(), RENOVAR_FOTOS_MS);
    document.addEventListener("visibilitychange", aoMudarAba);
    return () => {
      ativo = false;
      clearInterval(intervalo);
      document.removeEventListener("visibilitychange", aoMudarAba);
    };
  }, [caminhosDasFotos]);

  /**
   * Relê a ficha SEM poder prender a trava: a leitura também pode ficar
   * pendurada, e quem espera por ela (a ação em voo) soltaria os botões só
   * depois. O prazo limita a espera; a leitura segue e, se chegar, ainda vale
   * (`carregar` descarta o que ficou velho pela rodada).
   */
  const relerFicha = useCallback(async () => {
    try {
      await aguardarComPrazo(carregar(), PRAZO_DA_RELEITURA_MS, () =>
        erroDeConsultaSemResposta(),
      );
    } catch {
      // Sem resposta: a ficha segue como estava e o aviso da ação já disse
      // para conferir. `carregar` em si nunca rejeita.
    }
  }, [carregar]);

  /**
   * Envelope comum: trava, RPC, aviso, releitura.
   *
   * `explicarRecusa` (opcional): na recusa do banco, a ficha é relida ANTES do
   * aviso e a função recebe o que essa releitura trouxe (`null` se ela não
   * chegou). Se devolver uma frase, ela substitui a do erro e a lista/sino são
   * avisados (a devolução mudou de situação noutro lugar).
   */
  const executar = useCallback(
    async <T>(
      qual: AcaoEmVoo,
      chamada: () => PromiseLike<{ data: unknown; error: unknown }>,
      ler: (data: unknown) => T | null,
      textoDoPrazo: string = TEXTO_SEM_RESPOSTA_DA_ACAO,
      explicarRecusa?: (relida: DevolucaoDetalhe | null) => string | null,
      aposSucesso?: (
        lido: T,
        ehAcaoAtual: () => boolean,
      ) => Promise<void> | void,
    ): Promise<T | null> => {
      if (emVooRef.current) return null;
      emVooRef.current = true;
      const acao = ++acaoAtualRef.current;
      const ehAcaoAtual = () =>
        montadoRef.current && acaoAtualRef.current === acao;
      setEmVoo(qual);
      try {
        let lido: T | null = null;
        try {
          const { data, error } = await aguardarComPrazo(
            Promise.resolve(chamada()),
            PRAZO_DA_GRAVACAO_MS,
            () => erroDeConsultaSemResposta(),
          );
          // A conexão que CAI no meio (iPhone trocando de app) é tão incerta
          // quanto o prazo — a RPC pode ter gravado: segue o ramo do `catch`.
          if (ehConexaoCaiuSemResposta(error)) throw error;
          if (error) {
            if (explicarRecusa) {
              // Só vale a leitura feita DEPOIS da recusa: a da tela pode ser velha.
              let explicacao: string | null = null;
              if (ehAcaoAtual()) {
                ultimaLidaRef.current = null;
                await relerFicha();
                if (ehAcaoAtual()) {
                  explicacao = explicarRecusa(ultimaLidaRef.current);
                }
              }
              if (explicacao) {
                toast.info(explicacao);
                aoMudarRef.current?.();
                pedirRecontagemDoSino();
                return null;
              }
              toast.error(
                reaisComVirgula(mensagemDoErro(error, ERRO_GENERICO)),
              );
              return null;
            }
            // O servidor escreve valores crus ("R$ 120.00"): vira real brasileiro.
            toast.error(reaisComVirgula(mensagemDoErro(error, ERRO_GENERICO)));
            if (ehAcaoAtual()) await relerFicha();
            return null;
          }
          lido = ler(data);
          if (lido === null) toast.error(ERRO_GENERICO);
          if (ehAcaoAtual()) await relerFicha();
          aoMudarRef.current?.();
          pedirRecontagemDoSino();
        } catch (e) {
          if (ehConsultaSemResposta(e) || ehConexaoCaiuSemResposta(e)) {
            // A gravação pode ter chegado ao servidor: nunca dizer "não foi
            // feito", nunca repetir sozinho. A trava só solta depois da
            // releitura, para a repetição só ser possível olhando a ficha real.
            // A resposta que chegar tarde foi descartada pelo prazo: não vira
            // aviso de sucesso.
            toast.warning(textoDoPrazo, { duration: 12_000 });
            if (ehAcaoAtual()) await relerFicha();
            aoMudarRef.current?.();
            pedirRecontagemDoSino();
            return null;
          }
          toast.error(reaisComVirgula(mensagemDoErro(e, ERRO_GENERICO)));
          return null;
        }
        if (lido !== null && aposSucesso) {
          await aposSucesso(lido, ehAcaoAtual);
        }
        return lido;
      } finally {
        if (ehAcaoAtual()) {
          emVooRef.current = false;
          setEmVoo(null);
        }
      }
    },
    [relerFicha],
  );

  const aprovar = useCallback(
    async ({
      mensagem,
      coletaEm,
    }: {
      mensagem: string;
      coletaEm: string | null;
    }) => {
      if (!id) return false;
      const r = await executar(
        "decidir",
        () =>
          supabase.rpc("admin_devolucao_decidir", {
            p_id: id,
            p_aprovar: true,
            p_mensagem: mensagem.trim() || null,
            p_coleta_em: coletaEm,
          }),
        lerResultadoDeStatus,
      );
      if (r) toast.success("Devolução aprovada.");
      return r !== null;
    },
    [id, executar],
  );

  const recusar = useCallback(
    async (mensagem: string) => {
      if (!id) return false;
      const r = await executar(
        "decidir",
        () =>
          supabase.rpc("admin_devolucao_decidir", {
            p_id: id,
            p_aprovar: false,
            p_mensagem: mensagem.trim(),
          }),
        lerResultadoDeStatus,
      );
      if (r) toast.success("Devolução recusada. O cliente vê o seu motivo.");
      return r !== null;
    },
    [id, executar],
  );

  const marcarEmTransito = useCallback(
    async (codigo: string) => {
      if (!id) return false;
      const r = await executar(
        "registrar",
        () =>
          supabase.rpc("admin_devolucao_registrar", {
            p_id: id,
            p_evento: "em_transito",
            p_codigo: codigo.trim() || null,
          }),
        lerResultadoDeStatus,
      );
      if (r) toast.success("Marcada como a caminho.");
      return r !== null;
    },
    [id, executar],
  );

  const marcarRecebida = useCallback(async () => {
    if (!id) return false;
    const r = await executar(
      "registrar",
      () =>
        supabase.rpc("admin_devolucao_registrar", {
          p_id: id,
          p_evento: "recebida",
        }),
      lerResultadoDeStatus,
    );
    if (r) toast.success("Produto recebido. Agora confira e conclua.");
    return r !== null;
  }, [id, executar]);

  const reprovar = useCallback(
    async (motivo: string) => {
      if (!id) return false;
      const r = await executar(
        "reprovar",
        () =>
          supabase.rpc("admin_devolucao_reprovar", {
            p_id: id,
            p_motivo: motivo.trim(),
          }),
        lerResultadoDeStatus,
      );
      if (r) toast.success("Devolução reprovada. O cliente vê o seu motivo.");
      return r !== null;
    },
    [id, executar],
  );

  const desfazerRegistro = useCallback(async () => {
    if (!id) return false;
    const r = await executar(
      "desfazer_registro",
      () => supabase.rpc("admin_devolucao_desfazer_registro", { p_id: id }),
      lerRegistroDesfeito,
    );
    if (r?.ja_desfeita) toast.info("Esse registro já estava desfeito.");
    else if (r) {
      toast.success(
        "Registro desfeito. Pode registrar de novo na ficha do pedido.",
      );
    }
    return r !== null;
  }, [id, executar]);

  const gerarEtiquetaReversa = useCallback(async () => {
    if (!id || emVooRef.current) return false;
    emVooRef.current = true;
    const acao = ++acaoAtualRef.current;
    const ehAcaoAtual = () =>
      montadoRef.current && acaoAtualRef.current === acao;
    setEmVoo("etiqueta");
    setAvisoDaEtiqueta(null);
    try {
      const { data, error } = await aguardarComPrazo(
        supabase.functions.invoke("melhor-envio-etiqueta", {
          body: { action: "gerar_devolucao_reversa", devolucao_id: id },
        }),
        PRAZO_DA_EDGE_MS,
        () => erroDeConsultaSemResposta(),
      );
      // A conexão que CAI no meio (FunctionsFetchError: iPhone trocando de
      // app) é tão incerta quanto o prazo: segue o mesmo ramo, no `catch`.
      if (ehConexaoCaiuSemResposta(error)) throw error;
      // Fora de 2xx o corpo vem em `error.context`; em 2xx, em `data`. Os
      // dois passam pelo mesmo leitor — `resgate` pode vir em qualquer um.
      const corpo = error ? await corpoDoErroDaEdge(error) : data;
      const resposta = lerRespostaEtiquetaReversa(corpo);
      if (!resposta.ok) {
        const base =
          error && !corpo
            ? "Não consegui gerar o código de postagem. Tente de novo em instantes."
            : resposta.erro;
        if (resposta.resgate) {
          // A cobrança pode ter saído: o lojista confere antes de repetir,
          // e a ficha relê (o código pode ter sido gravado mesmo assim).
          toast.error(`${base} ${AVISO_RESGATE_ETIQUETA}`, {
            duration: 15_000,
          });
          if (ehAcaoAtual()) await relerFicha();
        } else {
          // Recusa com resposta: fica FIXA na ficha (e o toast, 15 s). A da
          // compra recusada diz o que fazer antes de repetir.
          const aviso = avisoDaRecusaDaEtiquetaReversa(base);
          if (ehAcaoAtual()) setAvisoDaEtiqueta(aviso);
          toast.error(aviso.titulo, { duration: 15_000 });
        }
        return false;
      }
      const { codigo_postagem, ja_existia, validade_ate, aviso } =
        resposta.dados;
      const validade = formatarDataHoraBrasilia(validade_ate);
      // Achado N1 (revisão de risco, rodada 2): "o cliente já vê no pedido"
      // é falso quando o `aviso` diz que a devolução deixou de estar
      // aprovada durante o checkout (achado A1) — o cliente pode nem ver
      // mais a etiqueta na tela dele. Só entra quando não há aviso nenhum.
      toast.success(
        ja_existia
          ? `Este pedido já tinha código de postagem: ${codigo_postagem}.`
          : `Código de postagem gerado: ${codigo_postagem}${validade ? ` (vale até ${validade})` : ""}.${aviso ? "" : " O cliente já vê no pedido."}`,
      );
      // Achado A2 (revisão de risco de 26/09/2026): a edge nunca devolve
      // `ok: true` mudo — DC-e pendente (R6), código vencido (R8) ou a
      // devolução ter mudado de status durante o checkout (A1) chegam aqui.
      // Antes este campo era lido e descartado; o painel só via o toast de
      // sucesso e o lojista nunca sabia que faltava buscar a DC-e ou avisar
      // o cliente do código vencido.
      if (aviso) toast.warning(aviso, { duration: 15_000 });
      if (ehAcaoAtual()) await relerFicha();
      aoMudarRef.current?.();
      return true;
    } catch (e) {
      if (ehConsultaSemResposta(e) || ehConexaoCaiuSemResposta(e)) {
        // A compra do código pode ter saído (e ter sido cobrada): a ficha é
        // relida (o código pode ter sido gravado) e o lojista confere antes
        // de repetir. Nunca "não foi feito".
        toast.warning(
          `Sem resposta da rede. Confira na ficha se o código de postagem apareceu. ${AVISO_RESGATE_ETIQUETA}`,
          { duration: 15_000 },
        );
        if (ehAcaoAtual()) await relerFicha();
        return false;
      }
      toast.error(mensagemDoErro(e, ERRO_GENERICO));
      return false;
    } finally {
      if (ehAcaoAtual()) {
        emVooRef.current = false;
        setEmVoo(null);
      }
    }
  }, [id, relerFicha]);

  const liberarVinculoReverso = useCallback(async () => {
    if (!id) return false;
    // Achado 1 (rodada 6b): SEMPRE `true` — quem chegou até aqui já marcou
    // a confirmação explícita no componente. A RPC nega por padrão qualquer
    // id real sem esse parâmetro (achado 1, rodada 5) e continua recusando
    // sozinha, sem exceção nenhuma, se o marcador de pagamento CONFIRMADO
    // existir (achado R5, rodada 3) — a mensagem dela chega ao toast como
    // veio, sem esconder o motivo.
    const r = await executar(
      "liberar_vinculo",
      () =>
        supabase.rpc("admin_devolucao_liberar_vinculo_reverso", {
          p_id: id,
          p_conferi_no_melhor_envio: true,
        }),
      lerResultadoLiberacaoVinculo,
    );
    if (r) {
      toast.success(
        "Vínculo liberado. A devolução pode ser cancelada, ou uma nova etiqueta pode ser gerada.",
      );
    }
    return r !== null;
  }, [id, executar]);

  const concluir = useCallback(
    async ({
      resolucao,
      itens,
      valorReembolso,
      observacao,
      origemSaida,
      entregues,
    }: {
      resolucao: ResolucaoDevolucao;
      itens: InspecaoDoItem[];
      valorReembolso: number | null;
      observacao: string;
      origemSaida?: OrigemDaSaida;
      entregues?: readonly PecaParaEntregar[];
    }) => {
      if (!id) return null;
      return executar(
        "concluir",
        () => {
          const argumentos = {
            p_id: id,
            p_resolucao: resolucao,
            p_itens: itens.map((i) => ({
              item_id: i.item_id,
              condicao: i.condicao,
              reestocar: i.reestocar,
            })),
            p_valor_reembolso:
              resolucao === "reembolso" ? valorReembolso : null,
            p_observacao: observacao.trim() || null,
            // Só na troca (20261683000000): no reembolso e no vale a chamada
            // segue igual à de antes, sem o campo novo.
            ...(resolucao === "troca"
              ? {
                  p_entregues: (entregues ?? []).map((peca) => ({
                    product_id: peca.product_id,
                    variant_id: peca.variant_id,
                    quantidade: peca.quantidade,
                  })),
                }
              : {}),
          };
          return origemSaida === undefined
            ? supabase.rpc("admin_devolucao_concluir", argumentos)
            : supabase.rpc("admin_devolucao_concluir_com_origem", {
                ...argumentos,
                p_origem_saida: origemSaida,
              });
        },
        lerResultadoConclusaoDoPainel,
        TEXTO_SEM_RESPOSTA_DA_CONCLUSAO,
        // Recusa com a devolução já concluída: outro aparelho concluiu antes.
        // Não depende do texto do erro — só da situação relida.
        (relida) =>
          relida?.status === "concluida"
            ? TEXTO_CONCLUIDA_EM_OUTRO_APARELHO
            : null,
        async (r, ehAcaoAtual) => {
          // A devolução concluída muda os números de venda do painel
          // (Relatórios, Clientes, o topo de Pedidos): sem isto eles serviriam
          // o resultado guardado em cache de módulo por até 30 s.
          clearAnalyticsCache();
          // A peça sem tamanho (20261642000000) e a de produto excluído
          // (20261659000000) não estão à venda: cada uma conta à parte.
          const estoque =
            (r.reestocados > 0
              ? ` ${r.reestocados} ${r.reestocados === 1 ? "unidade voltou" : "unidades voltaram"} ao estoque.`
              : "") +
            (r.sem_tamanho > 0
              ? ` ${fraseDasPecasSemTamanho(r.sem_tamanho)}`
              : "") +
            (r.fora_do_estoque > 0
              ? ` ${fraseDasPecasDeProdutoExcluido(r.fora_do_estoque)}`
              : "");
          const valor = formatarReais(r.valor_reembolso ?? 0);

          if (r.refund_id) {
            // Ledger primeiro, execução depois — o mesmo caminho do EstornoCard.
            // Falha aqui NÃO é falha da devolução: a linha está em
            // `order_refunds` e o cron a executa com a mesma idempotência.
            try {
              const { data, error } = await aguardarComPrazo(
                supabase.functions.invoke("estornar-pagamento", {
                  body: { refund_id: r.refund_id },
                }),
                PRAZO_DA_EDGE_MS,
                () => erroDeConsultaSemResposta(),
              );
              if (error) toast.info(TEXTO_REEMBOLSO_NA_FILA + estoque);
              else
                avisarDesfechoDoReembolso(statusDaEdge(data), valor, estoque);
            } catch (e) {
              if (ehConsultaSemResposta(e)) {
                // O Mercado Pago pode ter devolvido o dinheiro: nada de "não
                // saiu" nem de repetir às cegas. A ficha é relida logo abaixo e
                // mostra a situação real do reembolso.
                toast.info(
                  `Devolução concluída. O Mercado Pago não respondeu a tempo: o reembolso de ${valor} pode já ter saído. Veja a situação logo abaixo, nesta devolução, antes de tentar de novo.${estoque}`,
                  { duration: 15_000 },
                );
              } else {
                toast.info(TEXTO_REEMBOLSO_NA_FILA + estoque);
              }
            }
            // A conclusão do reembolso muda estoque e lucro: limpa o cache de
            // novo depois da chamada ao Mercado Pago.
            clearAnalyticsCache();
            if (ehAcaoAtual()) await relerFicha();
          } else if (r.reembolso_manual && origemSaida !== undefined) {
            toast.success(
              `Devolução concluída. Reembolso de ${valor} registrado.${estoque}`,
            );
          } else if (r.reembolso_manual) {
            toast.warning(
              `Devolução concluída. O reembolso não saiu pelo Mercado Pago: combine com o cliente a devolução de ${valor}, em mãos ou por PIX.${estoque}`,
              { duration: 12_000 },
            );
          } else {
            // Na troca, a peça entregue que saiu do estoque (20261683000000).
            const saiu = fraseDasPecasEntregues(r.entregues);
            toast.success(
              `Devolução concluída.${saiu ? ` ${saiu}` : ""}${estoque}`,
            );
          }
        },
      );
    },
    [id, executar, relerFicha],
  );

  const registrarReembolsoPorFora = useCallback(
    async (refundEsperado: string, origemSaida?: OrigemDaSaida) => {
      if (!id) return null;
      const argumentos = {
        p_devolucao_id: id,
        p_refund_esperado: refundEsperado,
      };
      const { data, error } = await aguardarComPrazo(
        Promise.resolve(
          origemSaida === undefined
            ? supabase.rpc("admin_devolucao_reembolso_por_fora", argumentos)
            : supabase.rpc("admin_devolucao_reembolso_por_fora_com_origem", {
                ...argumentos,
                p_origem_saida: origemSaida,
              }),
        ),
        PRAZO_DA_GRAVACAO_MS,
        () => erroDeConsultaSemResposta(),
      );
      if (error) throw error;
      // O reembolso por fora fecha a devolução: mesmo motivo do `concluir`.
      clearAnalyticsCache();
      return data;
    },
    [id],
  );

  return {
    detalhe,
    fotos,
    carregando,
    erro,
    naoEncontrada,
    emVoo,
    recarregar: carregar,
    aprovar,
    recusar,
    marcarEmTransito,
    marcarRecebida,
    gerarEtiquetaReversa,
    avisoDaEtiqueta,
    liberarVinculoReverso,
    concluir,
    registrarReembolsoPorFora,
    reprovar,
    desfazerRegistro,
  };
}
