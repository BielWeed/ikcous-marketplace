import { useAuth } from "@/hooks/useAuth";
import { useDiaDeSaoPaulo } from "@/hooks/useDiaDeSaoPaulo";
import {
  lerAssinaturaDaLoja,
  lerPainelInicio,
  mensagemDeErroDoPainel,
} from "@/lib/crm";
import { contarDesistenciasDoPainel } from "@/lib/desistencias-do-painel";
import { hojeEmSaoPaulo } from "@/lib/financeiro";
import {
  type ResumoDePendencia,
  lerProdutosParaVoltar,
  lerReembolsosParados,
  resumoDa,
} from "@/lib/pendencias-do-painel";
import {
  abrirAposSaidaDoCanal,
  registrarSaidaDoCanal,
} from "@/lib/realtime-saidas";
import { lerSituacaoDasVendas } from "@/lib/situacao-das-vendas";
import { supabase } from "@/lib/supabase";
import type {
  AssinaturaDaLoja,
  PainelInicio,
  SituacaoDasVendas,
} from "@/types/painel";
import {
  lerGeracaoDosCachesDeAdmin,
  registrarLimpadorDeCachesDeAdmin,
} from "@/utils/admin-cache-generation";
import { PrazoEsgotado, comPrazo } from "@/utils/com-prazo";
import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Números do Início do painel: `painel_inicio()` + `assinatura_da_loja_ler()`
 * + `situacao_das_vendas_da_loja()` (se a loja aceita pedido novo: só com ela o
 * cartão da assinatura diz "pausadas").
 *
 * - Cache de MÓDULO (stale-while-revalidate): voltar ao Início mostra na hora
 *   o último retrato e revalida em segundo plano; o hover da barra
 *   (`AdminLayout`) aquece o mesmo cache por `prefetchPainelInicio`.
 * - Só busca com a tela ATIVA e sessão presente (o painel fica montado
 *   atrás das outras abas).
 * - Tempo real: um canal em `marketplace_orders` enquanto a tela está ativa;
 *   rajada de eventos vira UMA recarga (espera de 1,5 s), e aba escondida só
 *   marca "sujo" — recarrega quando volta a ficar visível. Sem evento, voltar
 *   a ficar visível também recarrega se o retrato tem mais de 30 s (o "Hoje"
 *   de uma tela aberta de um dia para o outro).
 * - O "Hoje" não envelhece: um retrato lido em OUTRO dia de São Paulo nunca é
 *   fresco (mesmo com menos de 30 s de idade, ao cruzar a meia-noite), voltar
 *   a ver o app (visível/foco/restaurado da memória) revalida pelo cache, e a
 *   virada do dia com a tela aberta recarrega sozinha.
 */

interface RetratoDoPainel {
  readonly painel: PainelInicio | null;
  readonly erroPainel: string | null;
  readonly assinatura: AssinaturaDaLoja | null;
  /** A leitura da assinatura terminou sem erro (mesmo que tenha vindo `null`). */
  readonly assinaturaLida: boolean;
  readonly erroAssinatura: string | null;
  /**
   * Resposta da última busca, ou `null` ("não sei": loja sem a função, rede,
   * forma torta). Não herda a anterior: na dúvida o cartão não afirma pausa.
   */
  readonly situacaoDasVendas: SituacaoDasVendas | null;
  /**
   * Desistências por contato a conferir (`admin_desistencias_listar` sem
   * itens), ou `null` quando a leitura falhou/não respondeu.
   */
  readonly desistenciasPorContato: number | null;
  /** Reembolso de devolução concluída parado; `null` = a leitura falhou. */
  readonly reembolsosParados: ResumoDePendencia | null;
  /** Cancelado que saiu e não voltou; `null` = a leitura falhou. */
  readonly produtosParaVoltar: ResumoDePendencia | null;
  readonly lidoEm: number;
  /** `geracaoDoPainel` quando a busca SAIU: se mudou, o retrato não é fresco. */
  readonly geracao: number;
  /**
   * Uma releitura silenciosa falhou e este retrato (de hoje, mas de horas atrás)
   * foi mantido no lugar dela: o selo não pode dizer "Ao vivo". Some quando uma
   * leitura nova chega (ela vem sem a marca).
   */
  readonly releituraFalhou?: boolean;
}

const FRESCOR_MS = 30_000;
const ESPERA_DO_TEMPO_REAL_MS = 1500;
const ESPERA_DA_ABERTURA_MS = 200;
// Quanto a tela espera as duas leituras do Início antes de mostrar o erro com
// "Tentar de novo" (mesma ordem de grandeza do prazo de login, 15 s).
const PRAZO_DA_BUSCA_MS = 20_000;
// Menor que o da busca: pendência pendurada vira "não deu para conferir" sem
// derrubar os números do Início junto.
const PRAZO_DA_PENDENCIA_MS = 15_000;

let retratoEmCache: RetratoDoPainel | null = null;

// Sobe quando a lojista SAI do Início: ela pode mexer em produto e estoque nas
// outras telas, e o Início não tem como saber. Retrato lido antes da saída
// (ou busca que saiu antes dela) fica na tela, mas deixa de contar como fresco
// e a volta ao Início busca de novo, em vez de repetir por até 30 s o número
// de "estoque baixo" de antes da reposição.
let geracaoDoPainel = 0;

function invalidarRetratoDoPainel(): void {
  geracaoDoPainel += 1;
}

/** O dia de São Paulo (`YYYY-MM-DD`) em que o retrato foi lido. */
function diaDaLeitura(retrato: RetratoDoPainel): string {
  return hojeEmSaoPaulo(new Date(retrato.lidoEm));
}

/**
 * Fresco = sem erro, lido há menos de 30 s E no DIA de hoje de São Paulo. Os
 * números do painel são "de hoje": um retrato de ontem não vale nem com 1 s de
 * idade, e um retrato com erro nunca bloqueia nova tentativa quando a rede volta.
 */
function retratoFresco(retrato: RetratoDoPainel | null): boolean {
  return (
    retrato !== null &&
    retrato.erroPainel === null &&
    retrato.erroAssinatura === null &&
    retrato.releituraFalhou !== true &&
    retrato.geracao === geracaoDoPainel &&
    Date.now() - retrato.lidoEm < FRESCOR_MS &&
    diaDaLeitura(retrato) === hojeEmSaoPaulo()
  );
}
let buscaEmVoo: Promise<RetratoDoPainel> | null = null;
let geracaoDaBuscaEmVoo = 0;
// Recarga FORÇADA pedida com uma busca em voo: roda uma busca depois dela.
let buscaForcadaSeguinte: Promise<RetratoDoPainel> | null = null;

registrarLimpadorDeCachesDeAdmin(() => {
  retratoEmCache = null;
  buscaEmVoo = null;
  buscaForcadaSeguinte = null;
  geracaoDoPainel += 1;
});

/** Falha ou prazo = `null` ("não sei"), nunca zero. */
function lerPendencia<R>(leitura: Promise<R>): Promise<R | null> {
  return comPrazo(leitura, PRAZO_DA_PENDENCIA_MS).catch(() => null);
}

/**
 * A leitura nova falhou: o que o último retrato de hoje já tinha PENDENTE
 * continua na tela. Um "zero" antigo não vale como resposta: vira "não sei".
 */
function ouPendenteDeAntes<R>(
  nova: R | null,
  anterior: R | null | undefined,
  total: (valor: R) => number,
): R | null {
  if (nova !== null) return nova;
  return anterior != null && total(anterior) > 0 ? anterior : null;
}

// O prazo vale POR leitura: a que estoura vira o erro DELA (`error`) e a outra
// continua valendo — a assinatura pendurada não apaga os números de hoje.
function comPrazoDaLeitura<R>(leitura: PromiseLike<R>) {
  return comPrazo(Promise.resolve(leitura), PRAZO_DA_BUSCA_MS).catch(
    (erro: unknown) => {
      if (erro instanceof PrazoEsgotado) return { data: null, error: erro };
      throw erro;
    },
  );
}

/**
 * `iniciadaEm` é o instante em que a busca SAIU, não o em que voltou: os
 * números refletem o servidor naquele momento. Uma busca que sai às 23:59:59 e
 * volta depois da meia-noite traz números de ontem — carimbada com a hora do
 * fim, ela passaria por fresca de hoje e o "Hoje" ficaria com eles.
 */
async function buscarRetrato(
  iniciadaEm: number,
  geracao: number,
): Promise<RetratoDoPainel> {
  const [
    respostaPainel,
    respostaAssinatura,
    respostaSituacao,
    desistenciasPorContato,
    reembolsosParados,
    produtosParaVoltar,
  ] = await Promise.all([
    comPrazoDaLeitura(supabase.rpc("painel_inicio")),
    comPrazoDaLeitura(supabase.rpc("assinatura_da_loja_ler")),
    comPrazoDaLeitura(supabase.rpc("situacao_das_vendas_da_loja")),
    lerPendencia(contarDesistenciasDoPainel()),
    lerPendencia(lerReembolsosParados(1).then(resumoDa)),
    lerPendencia(lerProdutosParaVoltar(1).then(resumoDa)),
  ]);

  let painel: PainelInicio | null = null;
  let erroPainel: string | null = null;
  if (respostaPainel.error) {
    console.error(
      "[usePainelInicio] painel_inicio falhou:",
      respostaPainel.error,
    );
    erroPainel = mensagemDeErroDoPainel(
      respostaPainel.error,
      "carregar os números da loja",
    );
  } else {
    painel = lerPainelInicio(respostaPainel.data);
    if (!painel) {
      erroPainel =
        "Os números da loja chegaram num formato inesperado. Tente de novo em instantes.";
    }
  }

  let assinatura: AssinaturaDaLoja | null = null;
  let erroAssinatura: string | null = null;
  if (respostaAssinatura.error) {
    console.error(
      "[usePainelInicio] assinatura_da_loja_ler falhou:",
      respostaAssinatura.error,
    );
    erroAssinatura = mensagemDeErroDoPainel(
      respostaAssinatura.error,
      "ler a assinatura",
    );
  } else {
    assinatura = lerAssinaturaDaLoja(respostaAssinatura.data);
  }

  // A falha aqui não é erro de ninguém na tela: loja que ainda não tem a função
  // (migration 20261600000000) cai sempre aqui, e o cartão só deixa de afirmar
  // pausa.
  let situacaoDasVendas: SituacaoDasVendas | null = null;
  if (respostaSituacao.error) {
    console.warn(
      "[usePainelInicio] situacao_das_vendas_da_loja falhou:",
      respostaSituacao.error,
    );
  } else {
    situacaoDasVendas = lerSituacaoDasVendas(respostaSituacao.data);
  }

  return {
    painel,
    erroPainel,
    assinatura,
    assinaturaLida: erroAssinatura === null,
    erroAssinatura,
    situacaoDasVendas,
    desistenciasPorContato,
    reembolsosParados,
    produtosParaVoltar,
    lidoEm: iniciadaEm,
    geracao,
  };
}

/**
 * Uma busca por vez: chamadas simultâneas (hover + abertura + tempo real)
 * compartilham a mesma promessa em voo. A falha de rede vira retrato com
 * erro — nunca uma promessa rejeitada solta.
 */
function buscarCoalescido(forcar = false): Promise<RetratoDoPainel> {
  if (buscaEmVoo) {
    // Busca que saiu antes de a lojista deixar o Início também não serve a quem
    // pede agora: vale como forçada.
    if (!forcar && geracaoDaBuscaEmVoo === geracaoDoPainel) return buscaEmVoo;
    // A busca em voo pode ter começado ANTES da mudança que motivou a recarga
    // (pedido novo no tempo real): reaproveitá-la gravaria no cache, como
    // fresco, um retrato anterior à mudança. Enfileira UMA busca nova para
    // depois dela; forçadas simultâneas compartilham essa mesma busca.
    if (!buscaForcadaSeguinte) {
      const geracaoAdminSeguinte = lerGeracaoDosCachesDeAdmin();
      const seguinte: Promise<RetratoDoPainel> = buscaEmVoo.then((retrato) => {
        if (buscaForcadaSeguinte === seguinte) buscaForcadaSeguinte = null;
        if (geracaoAdminSeguinte !== lerGeracaoDosCachesDeAdmin()) {
          return retrato;
        }
        return buscarCoalescido();
      });
      buscaForcadaSeguinte = seguinte;
    }
    return buscaForcadaSeguinte;
  }
  const iniciadaEm = Date.now();
  const geracao = geracaoDoPainel;
  const geracaoAdmin = lerGeracaoDosCachesDeAdmin();
  geracaoDaBuscaEmVoo = geracao;
  // Rede que conecta e não responde: sem prazo, esta promessa ficaria em
  // `buscaEmVoo` por minutos e toda recarga (Sincronizar, volta ao Início, aviso
  // de conexão restabelecida) entraria na fila atrás dela, com o Início em
  // esqueleto e sem "Tentar de novo". Estourou: vira o erro de sempre (o
  // `.catch` abaixo) e o `.finally` libera a vaga para a próxima busca. A
  // resposta que chegar depois é descartada pelo `comPrazo` — o cache só é
  // gravado no `.then` abaixo, nunca por `buscarRetrato`.
  const busca = comPrazo(buscarRetrato(iniciadaEm, geracao), PRAZO_DA_BUSCA_MS)
    .catch((erro: unknown): RetratoDoPainel => {
      console.error("[usePainelInicio] busca falhou:", erro);
      const mensagem = mensagemDeErroDoPainel(erro, "carregar o Início");
      return {
        painel: null,
        erroPainel: mensagem,
        assinatura: null,
        assinaturaLida: false,
        erroAssinatura: mensagem,
        situacaoDasVendas: null,
        desistenciasPorContato: null,
        reembolsosParados: null,
        produtosParaVoltar: null,
        lidoEm: iniciadaEm,
        geracao,
      };
    })
    .then((retrato) => {
      // Logout/troca de conta/revogação durante o voo: não regrava o cache.
      if (geracaoAdmin !== lerGeracaoDosCachesDeAdmin()) {
        return retrato;
      }
      // Falha não apaga o último retrato bom: os números anteriores ficam
      // na tela, com o aviso de erro por cima — mas só os DE HOJE: o "Hoje"
      // de ontem nunca fica na tela como se fosse o de agora.
      const anteriorDeHoje =
        retratoEmCache !== null &&
        diaDaLeitura(retratoEmCache) === diaDaLeitura(retrato)
          ? retratoEmCache
          : null;
      retratoEmCache = {
        painel: retrato.painel ?? anteriorDeHoje?.painel ?? null,
        erroPainel: retrato.erroPainel,
        assinatura: retrato.assinaturaLida
          ? retrato.assinatura
          : (retratoEmCache?.assinatura ?? null),
        assinaturaLida:
          retrato.assinaturaLida || (retratoEmCache?.assinaturaLida ?? false),
        erroAssinatura: retrato.erroAssinatura,
        situacaoDasVendas: retrato.situacaoDasVendas,
        desistenciasPorContato: ouPendenteDeAntes(
          retrato.desistenciasPorContato,
          anteriorDeHoje?.desistenciasPorContato,
          (total) => total,
        ),
        reembolsosParados: ouPendenteDeAntes(
          retrato.reembolsosParados,
          anteriorDeHoje?.reembolsosParados,
          (resumo) => resumo.total,
        ),
        produtosParaVoltar: ouPendenteDeAntes(
          retrato.produtosParaVoltar,
          anteriorDeHoje?.produtosParaVoltar,
          (resumo) => resumo.total,
        ),
        lidoEm: retrato.lidoEm,
        geracao: retrato.geracao,
      };
      return retratoEmCache;
    })
    .finally(() => {
      if (buscaEmVoo === busca) buscaEmVoo = null;
    });
  buscaEmVoo = busca;
  return busca;
}

/**
 * A consulta de abertura (200 ms depois de a tela ficar ativa) ainda vai SAIR
 * depois do canal confirmar? Só então ela já enxerga o que o canal não ouviu:
 * não pede busca em voo (saiu antes) nem retrato fresco (ela nem buscaria).
 */
function aberturaVaiLerDepois(aberturaPendente: boolean): boolean {
  return (
    aberturaPendente && buscaEmVoo === null && !retratoFresco(retratoEmCache)
  );
}

/** Aquece o cache no hover da barra — não faz nada se ele ainda está fresco. */
export function prefetchPainelInicio(): void {
  if (retratoFresco(retratoEmCache)) return;
  void buscarCoalescido();
}

interface EstadoDoPainelInicio {
  readonly painel: PainelInicio | null;
  readonly assinatura: AssinaturaDaLoja | null;
  readonly assinaturaLida: boolean;
  readonly situacaoDasVendas: SituacaoDasVendas | null;
  readonly desistenciasPorContato: number | null;
  readonly reembolsosParados: ResumoDePendencia | null;
  readonly produtosParaVoltar: ResumoDePendencia | null;
  readonly carregando: boolean;
  readonly erro: string | null;
  readonly erroAssinatura: string | null;
  /** A consulta de fundo falhou e os números da busca anterior foram mantidos. */
  readonly releituraFalhou: boolean;
  /**
   * O canal não está confirmado, a releitura após a queda ainda não terminou,
   * ou a última releitura de fundo falhou. O selo deixa de dizer "Ao vivo"
   * sem apagar os números nem mostrar uma faixa vermelha.
   */
  readonly desatualizado: boolean;
  readonly atualizar: () => Promise<void>;
}

export function usePainelInicio(active: boolean): EstadoDoPainelInicio {
  const { session } = useAuth();
  const temSessao = Boolean(session);
  const [retrato, setRetrato] = useState<RetratoDoPainel | null>(
    retratoEmCache,
  );
  const [carregando, setCarregando] = useState(false);
  const [canalVivo, setCanalVivo] = useState(false);
  const montadoRef = useRef(true);
  // O respiro da abertura ainda não terminou: a consulta inicial não saiu.
  const aberturaPendenteRef = useRef(false);

  useEffect(() => {
    montadoRef.current = true;
    return () => {
      montadoRef.current = false;
    };
  }, []);

  // `silenciosa`: leitura de fundo que ninguém pediu (voltar a ficar visível).
  // Se falhar e já houver números DE HOJE em mãos, não fala com a lojista: o
  // celular saindo da tela bloqueada ainda pode estar sem rede, e a faixa
  // vermelha por cima de números bons seria alerta falso. O retrato bom volta
  // para o cache com a idade de antes, então a próxima volta tenta de novo.
  // Sem nada em mãos (ou só com números de ontem, que nunca valem como
  // "Hoje"), a falha aparece como sempre.
  const carregar = useCallback(async (forcar: boolean, silenciosa = false) => {
    const geracaoAdmin = lerGeracaoDosCachesDeAdmin();
    if (!forcar && retratoEmCache && retratoFresco(retratoEmCache)) {
      setRetrato(retratoEmCache);
      return;
    }
    const anterior = retratoEmCache;
    if (!silenciosa) setCarregando(true);
    try {
      let novo = await buscarCoalescido(forcar);
      if (geracaoAdmin !== lerGeracaoDosCachesDeAdmin()) return;
      // A busca saiu num dia e voltou em outro (virou a meia-noite durante o
      // voo): o retrato é de ontem. Refaz UMA vez — a nova já sai no dia de
      // hoje — em vez de deixar a tela em esqueleto até alguém mexer. Sem
      // `forcar`: quem esperava a mesma busca entra na MESMA busca nova.
      if (diaDaLeitura(novo) !== hojeEmSaoPaulo()) {
        novo = await buscarCoalescido();
        if (geracaoAdmin !== lerGeracaoDosCachesDeAdmin()) return;
      }
      // Só o painel decide: com o painel novo bom, ele entra mesmo que a
      // assinatura tenha falhado (o erro dela segue o caminho de sempre).
      if (
        silenciosa &&
        anterior?.painel &&
        diaDaLeitura(anterior) === hojeEmSaoPaulo() &&
        novo.erroPainel !== null
      ) {
        // O retrato bom volta com a idade de antes, mas marcado: o selo passa a
        // dizer "Sem atualizar" em vez de "Ao vivo" por cima de números velhos
        // (sem faixa vermelha). A próxima leitura que der certo vem sem a marca.
        if (retratoEmCache === novo) {
          const mantido = { ...anterior, releituraFalhou: true };
          retratoEmCache = mantido;
          if (montadoRef.current) setRetrato(mantido);
        }
        return;
      }
      if (montadoRef.current) setRetrato(novo);
    } finally {
      if (!silenciosa && montadoRef.current) setCarregando(false);
    }
  }, []);

  const atualizar = useCallback(() => carregar(true), [carregar]);

  // Sair do Início (outra aba, ou sair do painel): o retrato de agora deixa de
  // ser fresco, ver `geracaoDoPainel`. Não depende de `temSessao`: o cache é de
  // módulo e vale para a próxima abertura.
  useEffect(() => {
    if (!active) return;
    return invalidarRetratoDoPainel;
  }, [active]);

  // Abertura: um respiro curto deixa a transição de aba terminar antes da
  // rede (mesma ideia do atraso do dashboard antigo).
  useEffect(() => {
    if (!active || !temSessao) return;
    aberturaPendenteRef.current = true;
    const timer = setTimeout(() => {
      aberturaPendenteRef.current = false;
      void carregar(false);
    }, ESPERA_DA_ABERTURA_MS);
    return () => {
      clearTimeout(timer);
      aberturaPendenteRef.current = false;
    };
  }, [active, temSessao, carregar]);

  // Tempo real em marketplace_orders — só com a tela ativa.
  useEffect(() => {
    setCanalVivo(false);
    if (!active || !temSessao) return;
    let espera: ReturnType<typeof setTimeout> | null = null;
    let sujoEscondido = false;
    let encerrado = false;
    let conectado = false;
    let canalJaCaiu = false;
    let geracaoDoCanal = 0;

    const recarregarJa = (silenciosa = canalJaCaiu) => {
      if (encerrado) return;
      if (espera) clearTimeout(espera);
      espera = setTimeout(() => {
        if (encerrado) return;
        espera = null;
        const geracao = geracaoDoCanal;
        void carregar(true, silenciosa).then(() => {
          if (!encerrado && conectado && geracao === geracaoDoCanal) {
            canalJaCaiu = false;
            setCanalVivo(true);
          }
        });
      }, ESPERA_DO_TEMPO_REAL_MS);
    };

    const aoMudarPedido = () => {
      if (encerrado) return;
      if (
        typeof document !== "undefined" &&
        document.visibilityState === "hidden"
      ) {
        sujoEscondido = true;
        return;
      }
      recarregarJa();
    };

    const aoMudarVisibilidade = () => {
      if (document.visibilityState !== "visible") return;
      if (sujoEscondido) {
        // Chegou pedido enquanto estava escondida: uma recarga forçada só.
        sujoEscondido = false;
        recarregarJa();
        return;
      }
      // Sem evento de pedido, a tela aberta de manhã ainda mostra o "Hoje" de
      // ontem. Voltar a ficar visível busca de novo se o retrato é velho
      // (`carregar(false)` respeita o frescor de 30 s e a busca em voo), a
      // menos que uma recarga por evento já esteja marcada. Silenciosa: ver
      // `carregar`.
      if (!espera) void carregar(false, true);
    };

    let canal: ReturnType<typeof supabase.channel> | null = null;
    const assinar = () => {
      if (encerrado) return;
      canal = supabase
        .channel("admin-inicio-pedidos")
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "marketplace_orders" },
          aoMudarPedido,
        )
        .subscribe(aoMudarStatus);
    };
    const aoMudarStatus = (status: string) => {
      if (encerrado) return;
      if (status === "SUBSCRIBED") {
        const voltou = !conectado;
        conectado = true;
        // Mesmo padrão das notificações: abertura já lê, reconexão relê.
        if (canalJaCaiu) {
          if (voltou) aoMudarPedido();
        } else {
          setCanalVivo(true);
          // Primeira confirmação: a consulta de abertura é independente do
          // canal e, com conexão lenta, pode ter lido o banco ANTES de ele
          // começar a ouvir — uma venda confirmada nesse intervalo não chega
          // por evento. Uma releitura silenciosa fecha o buraco, a menos que
          // a abertura ainda vá sair depois daqui (aí ela já lê o novo).
          if (voltou && !aberturaVaiLerDepois(aberturaPendenteRef.current)) {
            if (document.visibilityState === "hidden") sujoEscondido = true;
            else recarregarJa(true);
          }
        }
      } else if (
        status === "CHANNEL_ERROR" ||
        status === "TIMED_OUT" ||
        status === "CLOSED"
      ) {
        conectado = false;
        canalJaCaiu = true;
        geracaoDoCanal += 1;
        setCanalVivo(false);
      }
    };
    // Voltou à tela (ou remontou) antes de o servidor confirmar a saída do
    // canal de antes: `supabase.channel(nome)` devolveria o canal ANTIGO (o
    // realtime-js devolve o que ainda está na lista com o mesmo nome) e o
    // `.subscribe()` dele não faria nada (só entra canal fechado) — os números
    // paravam até a próxima entrada. Espera a saída no registro do módulo e
    // só assina se este efeito ainda estiver ativo.
    abrirAposSaidaDoCanal("admin-inicio-pedidos", () => !encerrado, assinar);
    document.addEventListener("visibilitychange", aoMudarVisibilidade);

    return () => {
      encerrado = true;
      if (espera) {
        clearTimeout(espera);
        espera = null;
      }
      document.removeEventListener("visibilitychange", aoMudarVisibilidade);
      if (canal) {
        void registrarSaidaDoCanal("admin-inicio-pedidos", canal);
        canal = null;
      }
    };
  }, [active, temSessao, carregar]);

  // Voltou a ver o app (foco ou restaurado da memória; o "ficou visível" já é
  // tratado no efeito do tempo real, acima): revalida pelo cache — não busca
  // se o retrato é fresco E de hoje, busca se passou de 30 s ou se o dia de
  // São Paulo virou. Sem isto, abrir o app de manhã mostrava os números de
  // ontem como "Hoje" até chegar um pedido novo. Silenciosa, como lá.
  useEffect(() => {
    if (!active || !temSessao) return;
    const aoVoltar = () => {
      if (document.visibilityState === "visible") void carregar(false, true);
    };
    window.addEventListener("focus", aoVoltar);
    window.addEventListener("pageshow", aoVoltar);
    return () => {
      window.removeEventListener("focus", aoVoltar);
      window.removeEventListener("pageshow", aoVoltar);
    };
  }, [active, temSessao, carregar]);

  // O dia virou com a tela aberta (meia-noite de São Paulo, sem ninguém
  // mexer): recarrega sozinha — o retrato de ontem já não é fresco.
  const dia = useDiaDeSaoPaulo(active && temSessao);
  const diaVistoRef = useRef(dia);
  useEffect(() => {
    if (diaVistoRef.current === dia) return;
    diaVistoRef.current = dia;
    if (active && temSessao) void carregar(false);
  }, [dia, active, temSessao, carregar]);

  // Retrato lido em outro dia nunca aparece como "Hoje": enquanto a recarga
  // não chega, a tela mostra o esqueleto em vez dos números de ontem. O dia é
  // lido do relógio NA HORA do desenho (não do `dia` do estado): com a tela
  // inativa a noite toda, esse estado fica velho até o efeito de ativação
  // rodar, e o primeiro desenho da manhã mostraria o número de ontem.
  const retratoDeHoje =
    retrato && diaDaLeitura(retrato) === hojeEmSaoPaulo() ? retrato : null;
  const releituraFalhou = retratoDeHoje?.releituraFalhou === true;

  return {
    painel: retratoDeHoje?.painel ?? null,
    assinatura: retrato?.assinatura ?? null,
    assinaturaLida: retrato?.assinaturaLida ?? false,
    situacaoDasVendas: retrato?.situacaoDasVendas ?? null,
    desistenciasPorContato: retratoDeHoje?.desistenciasPorContato ?? null,
    reembolsosParados: retratoDeHoje?.reembolsosParados ?? null,
    produtosParaVoltar: retratoDeHoje?.produtosParaVoltar ?? null,
    // "Carregando" de verdade é não ter número nenhum ainda: com retrato em
    // mãos, a revalidação acontece por baixo sem esqueleto.
    carregando: carregando || (retratoDeHoje === null && active && temSessao),
    erro: retrato?.erroPainel ?? null,
    erroAssinatura: retrato?.erroAssinatura ?? null,
    releituraFalhou,
    desatualizado: !canalVivo || releituraFalhou,
    atualizar,
  };
}

/**
 * A loja aceita pedido novo agora? Só a pergunta, para telas que não são o
 * Início (hoje, "Avisar clientes"): a mesma `situacao_das_vendas_da_loja()` e
 * a mesma leitura do cartão da assinatura, sem puxar o resto do painel nem o
 * canal de tempo real. Lê uma vez ao abrir. Falha, prazo, rede ou resposta
 * torta viram `null` ("não sei"): a tela que usa isto nunca afirma pausa sem o
 * banco dizer.
 */
export function useSituacaoDasVendas(ativo: boolean): SituacaoDasVendas | null {
  const [situacao, setSituacao] = useState<SituacaoDasVendas | null>(null);

  useEffect(() => {
    if (!ativo) return;
    let cancelado = false;
    void (async () => {
      try {
        const resposta = await comPrazoDaLeitura(
          supabase.rpc("situacao_das_vendas_da_loja"),
        );
        if (cancelado) return;
        setSituacao(
          resposta.error ? null : lerSituacaoDasVendas(resposta.data),
        );
      } catch (erro) {
        console.warn("[useSituacaoDasVendas] leitura falhou:", erro);
        if (!cancelado) setSituacao(null);
      }
    })();
    return () => {
      cancelado = true;
    };
  }, [ativo]);

  return situacao;
}
