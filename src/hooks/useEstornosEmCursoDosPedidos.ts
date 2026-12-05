import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { PRAZO_DA_CONSULTA_DO_PAINEL_MS } from "@/lib/prazo-da-requisicao";
import {
  RPC_DO_REEMBOLSO_R1,
  chamarRpcDoR1,
  lerReembolsosESaldo,
} from "@/lib/reembolso-em-duvida";
import { supabase } from "@/lib/supabase";
import { comPrazo } from "@/utils/com-prazo";

/**
 * L3e' (lacunas de pagamento, 02/10/2026): o balde "Devolver agora" pedia ao
 * lojista o TOTAL do pedido mesmo quando o próprio app já tinha pedido o
 * estorno ao Mercado Pago — cancelar um pedido pago que ainda não saiu grava
 * a linha `solicitado` em `order_refunds` na mesma transação, e o cron
 * `reconciliar-pagamentos` a executa em alguns minutos. Quem lia "devolver
 * R$ 100" e devolvia por fora pagava o cliente duas vezes.
 *
 * Este hook só LÊ o que já existe: as linhas de `order_refunds` dos pedidos
 * da lista — a mesma tabela e o mesmo vocabulário de `useEstornosDoPedido`
 * (o card de UM pedido), com a mesma permissão (RLS `order_refunds_admin_all`,
 * a mesma régua `is_admin()` da RPC que monta a lista). Nenhuma RPC nova,
 * nenhuma escrita.
 *
 * EM DÚVIDA (revisão de 29/11/2026, LOTE-753c): a ficha do pedido mostra o
 * `disponivel` do SERVIDOR (`pedido__saldo_a_estornar`, 20261241000000), que
 * desconta também (a) a linha `falhou`/`recusado` cujo dinheiro PODE ter saído
 * (`order_refund__pode_ter_saido`) e (b) o POR FORA parcial (linha com
 * `por_fora_liberado_em`, em qualquer status). Esta tela não tem como refazer
 * essa conta: a marca "por fora" mora em `order_refund_prova`, tabela fechada
 * a todo papel de aplicação. Sem ela, um pedido de R$ 100 com R$ 40 em dúvida
 * aparecia aqui como "R$ 100,00" enquanto a ficha dizia R$ 60,00 — quem
 * seguia a lista pagava R$ 40 a mais. A regra é segura e não calcula: o
 * pedido com alguma linha que já passou do `solicitado` é conferido no
 * SERVIDOR pela mesma RPC da ficha (`pedido_reembolsos_e_saldo`, só leitura);
 * `em_duvida > 0`, linha com `por_fora_liberado_em`, linha parada que o
 * servidor não julgou ou leitura que falhou = `emDuvida`. Pedido em dúvida
 * não ganha VALOR a devolver em tela nenhuma: o aviso manda abrir o pedido.
 *
 * Por que `concluido` também (rodada 2, revisão financeira): a linha que
 * conclui some do "em curso", mas `valor_estornado`/`payment_status` do
 * pedido na lista só mudam quando a lista recarrega (realtime). Sem ler a
 * concluída, um realtime perdido fazia a lista voltar a pedir o total sem
 * aviso nenhum — o mesmo PIX em dobro. A tela desconta
 * `max(0, Σconcluido − valorEstornado)`: `concluir_estorno`
 * (2026110000100) é o ÚNICO caminho que soma em `valor_estornado`, e soma
 * cada linha concluída exatamente uma vez.
 *
 * Três respostas por pedido, de propósito — "não sei" nunca vira "nada em
 * curso" calado (o fallback que protege é o mesmo que esconde):
 *   - `conferindo`: a primeira leitura deste pedido ainda não voltou;
 *   - `nao_conferido`: a leitura falhou;
 *   - `conferido`: os valores, em reais (0 = nenhum).
 *
 * SEM REALTIME (mesmo motivo de `useEstornosDoPedido`: `order_refunds` não
 * está na publication). No lugar (rodada 4, "a leitura velha"):
 *   - a CHAVE da leitura é `id:valorEstornado` de cada pedido, não só o id.
 *     Quando a lista recarrega e o `valorEstornado` de um pedido muda, a
 *     leitura antiga deixa de valer PARA ELE (volta a "conferindo") e uma
 *     nova sai sozinha — o retrato misturado ("30 estornado" da lista + "30
 *     em curso" da leitura velha = R$ 40) não chega a existir na tela. Mais
 *     robusto que reler na mudança de identidade da lista: não é uma corrida
 *     entre a releitura e o render, é um estado que não se representa;
 *   - `recarregar()`: quem mostra a lista relê ao ABRIR o painel — devolução
 *     que começa num pedido que já estava na lista (card "Devolver", outro
 *     admin) não muda `marketplace_orders`, então não há realtime nem chave
 *     nova que a denuncie;
 *   - `conferirAgora(id)`: leitura FRESCA de um pedido só, para o ponto de
 *     DECISÃO ("Já estornei"), com prazo de 8 s (passou = "não conferido",
 *     nunca um botão preso);
 *   - relê a cada 15s só ENQUANTO houver devolução em curso que ainda pode
 *     andar (linha travada não conta) ou a última leitura tiver falhado — e
 *     só com a tela ativa.
 */
export type EstornoEmCurso =
  | { tipo: "conferindo" }
  | { tipo: "nao_conferido" }
  | {
      tipo: "conferido";
      /** Tudo que está em curso (= pedidoPeloApp + sistema + semConfirmacao). */
      emCurso: number;
      /** Em curso, pedido pelo app (cancelamento, "Devolver", devolução). */
      pedidoPeloApp: number;
      /** Em curso, aberto pelo próprio Mercado Pago (`solicitado_por =
       * 'sistema'`, ex.: contestação em análise) — o app não pediu nada. */
      sistema: number;
      /** `em_processamento` com 5+ tentativas: o cron só consulta, nunca mais
       * posta (reconciliar-pagamentos, `tentativasAtuais >= 5`). */
      semConfirmacao: number;
      /** Soma das linhas `concluido` (já devolvido pelo Mercado Pago). */
      concluido: number;
      /** Há devolução deste pedido que PODE já ter saído e esta tela não
       * sabe quanto (linha parada que pode ter saído, ou devolvida "por
       * fora" em parte — ver o topo). A tela NÃO mostra valor a devolver:
       * manda abrir o pedido, onde o saldo vem pronto do servidor. */
      emDuvida: boolean;
    };

const ESTADOS_EM_CURSO = ["solicitado", "em_processamento"] as const;
/** Linha que parou sem o dinheiro confirmado: pode ter saído ou não — quem
 * decide é o servidor (`order_refund__pode_ter_saido`). */
const ESTADOS_PARADOS = ["falhou", "recusado"] as const;
const ESTADOS_LIDOS = [
  ...ESTADOS_EM_CURSO,
  "concluido",
  ...ESTADOS_PARADOS,
] as const;

/** O mesmo teto do cron: `if (tentativasAtuais >= 5)` em
 * supabase/functions/reconciliar-pagamentos/index.ts (o ramo que grava
 * `TEXTO_LIMITE_DE_TENTATIVAS` e para de postar). */
const TENTATIVAS_SEM_CONFIRMACAO = 5;

const INTERVALO_DE_RECARGA_MS = 15_000;

// Limite de ids por consulta: o filtro `in` vai na URL do PostgREST — 100
// uuids (~3,7 KB) cabem com folga em qualquer proxy.
const IDS_POR_CONSULTA = 100;

// Limite de concorrência para lotes de `order_refunds` e conferência de dúvida
// (`pedido_reembolsos_e_saldo`): sem teto, uma lista cheia disparava dezenas de
// RPCs simultâneas para o servidor.
const CONCORRENCIA_RPC_DUVIDA = 5;

async function mapearComLimite<T, R>(
  itens: readonly T[],
  limite: number,
  fn: (item: T) => PromiseLike<R>,
  deveContinuar: () => boolean = () => true,
): Promise<R[]> {
  if (itens.length === 0 || !deveContinuar()) return [];
  const porIndice = new Map<number, R>();
  const entradas = itens.entries();
  const trabalhadores = Math.min(
    Math.max(1, Number.isFinite(limite) ? Math.trunc(limite) : 1),
    itens.length,
  );
  let abortado = false;
  const continuar = () => !abortado && deveContinuar();

  const trabalhar = async () => {
    while (continuar()) {
      const proximo = entradas.next();
      if (proximo.done) return;
      const [indice, item] = proximo.value;
      try {
        const resultado = await fn(item);
        if (!continuar()) return;
        porIndice.set(indice, resultado);
      } catch (erro) {
        abortado = true;
        throw erro;
      }
    }
  };

  await Promise.all(Array.from({ length: trabalhadores }, trabalhar));
  const ordenados: R[] = [];
  for (let i = 0; i < itens.length; i++) {
    if (porIndice.has(i)) ordenados.push(porIndice.get(i) as R);
  }
  return ordenados;
}

// Dinheiro sempre em CENTAVOS inteiros antes de somar (mesma régua de
// `useEstornosDoPedido`): `0.1 + 0.2` em ponto flutuante não é `0.3`.
const paraCentavos = (valor: number) => Math.round(valor * 100);

interface LinhaDoLedger {
  id: string;
  order_id: string;
  amount: number;
  status: string;
  solicitado_por: string | null;
  tentativas: number | null;
}

interface CentavosDoPedido {
  pedidoPeloApp: number;
  sistema: number;
  semConfirmacao: number;
  concluido: number;
  emDuvida: boolean;
}

const ZERADO: CentavosDoPedido = {
  pedidoPeloApp: 0,
  sistema: 0,
  semConfirmacao: 0,
  concluido: 0,
  emDuvida: false,
};

interface Leitura {
  /** As chaves `id:valorEstornado` que ESTA leitura cobriu. */
  chaves: ReadonlySet<string>;
  /** Centavos por pedido (só os com alguma linha); `null` = falhou. */
  porPedido: ReadonlyMap<string, CentavosDoPedido> | null;
}

function mesmosCentavos(a: CentavosDoPedido, b: CentavosDoPedido) {
  return (
    a.pedidoPeloApp === b.pedidoPeloApp &&
    a.sistema === b.sistema &&
    a.semConfirmacao === b.semConfirmacao &&
    a.concluido === b.concluido &&
    a.emDuvida === b.emDuvida
  );
}

function mesmaLeitura(a: Leitura | null, b: Leitura): boolean {
  if (!a || a.chaves.size !== b.chaves.size) return false;
  for (const chave of b.chaves) if (!a.chaves.has(chave)) return false;
  if (a.porPedido === null || b.porPedido === null) {
    return a.porPedido === b.porPedido;
  }
  if (a.porPedido.size !== b.porPedido.size) return false;
  for (const [id, centavos] of b.porPedido) {
    const antes = a.porPedido.get(id);
    if (!antes || !mesmosCentavos(antes, centavos)) return false;
  }
  return true;
}

function somarLinhas(
  linhas: readonly LinhaDoLedger[],
  cobertos: ReadonlySet<string>,
): Map<string, CentavosDoPedido> {
  const porPedido = new Map<string, CentavosDoPedido>();
  for (const linha of linhas) {
    // Filtros repetidos aqui de propósito: o que decide "em curso" é esta
    // tela, não a confiança de que o servidor filtrou.
    if (!cobertos.has(linha.order_id)) continue;
    const centavos = paraCentavos(Number(linha.amount) || 0);
    if (centavos <= 0) continue;
    const atual = { ...(porPedido.get(linha.order_id) ?? ZERADO) };
    if (linha.status === "concluido") {
      atual.concluido += centavos;
    } else if ((ESTADOS_EM_CURSO as readonly string[]).includes(linha.status)) {
      if (
        linha.status === "em_processamento" &&
        (Number(linha.tentativas) || 0) >= TENTATIVAS_SEM_CONFIRMACAO
      ) {
        atual.semConfirmacao += centavos;
      } else if (linha.solicitado_por === "sistema") {
        atual.sistema += centavos;
      } else {
        atual.pedidoPeloApp += centavos;
      }
    } else {
      continue;
    }
    porPedido.set(linha.order_id, atual);
  }
  return porPedido;
}

/**
 * Este pedido está EM DÚVIDA? Pergunta ao servidor pela MESMA RPC da ficha
 * (`pedido_reembolsos_e_saldo`, 20261241000000), que aplica as duas parcelas
 * de `pedido__saldo_a_estornar` que esta tela não enxerga:
 *   - `em_duvida > 0`: linha `falhou`/`recusado` que pode ter saído
 *     (`order_refund__pode_ter_saido`), não substituída nem liberada por fora;
 *   - linha com `por_fora_liberado_em` (o por fora PARCIAL, qualquer status).
 * E o lado seguro do que ela não responde: leitura que falhou ou de forma
 * inesperada, e linha parada que a leitura de `order_refunds` trouxe mas o
 * servidor não julgou (leituras em instantes diferentes) = em dúvida.
 */
async function pedidoEmDuvida(
  orderId: string,
  parados: readonly LinhaDoLedger[],
): Promise<boolean> {
  try {
    const resposta = await chamarRpcDoR1(supabase, RPC_DO_REEMBOLSO_R1.saldo, {
      p_order_id: orderId,
    });
    const saldo = resposta.error ? null : lerReembolsosESaldo(resposta.data);
    if (!saldo) return true;
    if (paraCentavos(saldo.em_duvida) > 0) return true;
    if (saldo.linhas.some((linha) => linha.por_fora_liberado_em !== null)) {
      return true;
    }
    const julgadas = new Set(saldo.linhas.map((linha) => linha.id));
    return parados.some((linha) => !julgadas.has(linha.id));
  } catch {
    return true;
  }
}

/**
 * Marca `emDuvida` nos pedidos que o servidor diz estarem em dúvida. Só vai ao
 * servidor o pedido com alguma linha que já passou do `solicitado`: linha só
 * `solicitado` nunca saiu nem pode ser liberada por fora (a porta dos 7 dias
 * recusa com `use_ja_estornei`), e quase toda loja não tem linha nenhuma.
 */
async function marcarEmDuvida(
  linhas: readonly LinhaDoLedger[],
  cobertos: ReadonlySet<string>,
  porPedido: Map<string, CentavosDoPedido>,
  deveContinuar: () => boolean = () => true,
): Promise<void> {
  if (!deveContinuar()) return;
  const aConferir = new Map<string, LinhaDoLedger[]>();
  for (const linha of linhas) {
    if (!cobertos.has(linha.order_id) || linha.status === "solicitado") {
      continue;
    }
    const parados = aConferir.get(linha.order_id) ?? [];
    if ((ESTADOS_PARADOS as readonly string[]).includes(linha.status)) {
      parados.push(linha);
    }
    aConferir.set(linha.order_id, parados);
  }
  const vereditos = await mapearComLimite(
    [...aConferir],
    CONCORRENCIA_RPC_DUVIDA,
    async ([orderId, parados]) => ({
      orderId,
      emDuvida: await pedidoEmDuvida(orderId, parados),
    }),
    deveContinuar,
  );
  if (!deveContinuar()) return;
  for (const { orderId, emDuvida } of vereditos) {
    if (!emDuvida) continue;
    porPedido.set(orderId, {
      ...(porPedido.get(orderId) ?? ZERADO),
      emDuvida: true,
    });
  }
}

/** Lê o ledger dos pedidos; `null` = a leitura falhou (erro ou exceção). */
async function lerLedger(
  ids: readonly string[],
  deveContinuar: () => boolean = () => true,
): Promise<Map<string, CentavosDoPedido> | null> {
  try {
    if (!deveContinuar()) return null;
    const lotes: string[][] = [];
    for (let i = 0; i < ids.length; i += IDS_POR_CONSULTA) {
      lotes.push(ids.slice(i, i + IDS_POR_CONSULTA));
    }
    let loteComErro = false;
    const respostas = await mapearComLimite(
      lotes,
      CONCORRENCIA_RPC_DUVIDA,
      async (lote) => {
        const resposta = await supabase
          .from("order_refunds")
          .select("id, order_id, amount, status, solicitado_por, tentativas")
          .in("order_id", lote)
          .in("status", [...ESTADOS_LIDOS]);
        if (resposta.error) loteComErro = true;
        return resposta;
      },
      () => !loteComErro && deveContinuar(),
    );
    if (!deveContinuar() || loteComErro) return null;
    if (respostas.some((resposta) => resposta.error)) return null;
    const linhas = respostas.flatMap(
      (resposta) => (resposta.data ?? []) as LinhaDoLedger[],
    );
    const cobertos = new Set(ids);
    const porPedido = somarLinhas(linhas, cobertos);
    await marcarEmDuvida(linhas, cobertos, porPedido, deveContinuar);
    if (!deveContinuar()) return null;
    return porPedido;
  } catch {
    return null;
  }
}

function paraSituacao(c: CentavosDoPedido): EstornoEmCurso {
  return {
    tipo: "conferido",
    emCurso: (c.pedidoPeloApp + c.sistema + c.semConfirmacao) / 100,
    pedidoPeloApp: c.pedidoPeloApp / 100,
    sistema: c.sistema / 100,
    semConfirmacao: c.semConfirmacao / 100,
    concluido: c.concluido / 100,
    emDuvida: c.emDuvida,
  };
}

/**
 * A MESMA leitura do hook, fora do React, para quem precisa do retrato uma
 * vez só — o aviso "pago depois do cancelamento" do sino
 * (`@/lib/pagos-depois-do-cancelamento`), que precisa da mesma régua da lista
 * "Devolver ao cliente". Todo id pedido volta no mapa (sem linha = zeros).
 * `null` = a leitura falhou: "não sei", nunca "nada em curso". Sem prazo
 * próprio: quem chama já corre sob o prazo da sua fonte.
 */
export async function lerEstornosDosPedidos(
  ids: readonly string[],
): Promise<ReadonlyMap<string, EstornoEmCurso> | null> {
  const porPedido = await lerLedger(ids);
  if (porPedido === null) return null;
  return new Map(
    ids.map((id) => [id, paraSituacao(porPedido.get(id) ?? ZERADO)]),
  );
}

/** Prazo da leitura fresca do "Já estornei": passou, vira "não conferido". */
const PRAZO_DA_CONFERENCIA_MS = 8_000;

interface PedidoDaLeitura {
  readonly id: string;
  readonly valorEstornado?: number | null;
}

interface EstornosDosPedidos {
  porPedido: ReadonlyMap<string, EstornoEmCurso>;
  /** Relê a lista inteira agora (ex.: ao abrir o painel). */
  recarregar: () => void;
  /** Leitura FRESCA de um pedido só, para o ponto de decisão. */
  conferirAgora: (orderId: string) => Promise<EstornoEmCurso>;
}

export function useEstornosEmCursoDosPedidos(
  pedidos: readonly PedidoDaLeitura[],
  { ativo = true }: { ativo?: boolean } = {},
): EstornosDosPedidos {
  // A identidade do array muda a cada render do chamador; a CHAVE só muda
  // quando o conjunto de pedidos — ou o `valorEstornado` de algum — muda.
  const chave = [
    ...new Set(
      pedidos.map(
        (pedido) => `${pedido.id}:${paraCentavos(pedido.valorEstornado ?? 0)}`,
      ),
    ),
  ]
    .sort()
    .join(",");
  const [leitura, setLeitura] = useState<Leitura | null>(null);
  const ativoRef = useRef(true);
  // Só a resposta do voo MAIS RECENTE vale: uma releitura lenta da lista
  // antiga não pode sobrescrever a da lista nova.
  const vooRef = useRef(0);
  const emVooRef = useRef<{ chave: string; voo: number } | null>(null);

  // `forcar`: o toque do lojista (abrir o painel, "Já estornei") e a leitura
  // da montagem/mudança de lista SEMPRE lançam uma leitura nova e invalidam a
  // pendente (`vooRef`): a resposta antiga é descartada e vale a nova — senão
  // o retrato de ANTES do toque ("devolva R$ 100") ficava na tela. Só o ciclo
  // do intervalo e o gatilho de aba visível respeitam a leitura em andamento
  // (não empilham); fila não existe, só toque do lojista força.
  const carregar = useCallback(
    async (forcar = false) => {
      const chaves = chave === "" ? [] : chave.split(",");
      if (chaves.length === 0) return;
      if (!forcar && emVooRef.current?.chave === chave) return;
      const voo = ++vooRef.current;
      emVooRef.current = { chave, voo };
      let expirou = false;
      const deveContinuar = () =>
        ativoRef.current && voo === vooRef.current && !expirou;
      try {
        const ids = [
          ...new Set(chaves.map((c) => c.slice(0, c.lastIndexOf(":")))),
        ];
        const porPedido = await comPrazo(
          lerLedger(ids, deveContinuar),
          PRAZO_DA_CONSULTA_DO_PAINEL_MS,
          () => {
            expirou = true;
          },
        ).catch(() => null);
        if (!ativoRef.current || voo !== vooRef.current) return;
        const nova: Leitura = { chaves: new Set(chaves), porPedido };
        // Releitura igual à anterior não re-renderiza a tela de pedidos.
        setLeitura((antes) => (mesmaLeitura(antes, nova) ? antes : nova));
      } finally {
        // Uma resposta da lista antiga não destrava o voo da lista nova.
        if (emVooRef.current?.voo === voo) emVooRef.current = null;
      }
    },
    [chave],
  );

  useEffect(() => {
    ativoRef.current = true;
    void carregar(true);
    return () => {
      ativoRef.current = false;
      vooRef.current += 1;
    };
  }, [carregar]);

  const recarregar = useCallback(() => {
    void carregar(true);
  }, [carregar]);

  const conferirAgora = useCallback(
    async (orderId: string): Promise<EstornoEmCurso> => {
      let prazo: ReturnType<typeof setTimeout> | undefined;
      const estourou = new Promise<"prazo">((resolve) => {
        prazo = setTimeout(() => resolve("prazo"), PRAZO_DA_CONFERENCIA_MS);
      });
      try {
        const resultado = await Promise.race([lerLedger([orderId]), estourou]);
        if (resultado === "prazo" || resultado === null) {
          return { tipo: "nao_conferido" };
        }
        return paraSituacao(resultado.get(orderId) ?? ZERADO);
      } finally {
        clearTimeout(prazo);
      }
    },
    [],
  );

  // Relê só o que ainda pode mudar sozinho: devolução em curso que o cron
  // ainda movimenta (linha travada com 5+ tentativas não segura o
  // intervalo), ou uma leitura que falhou. Lista vazia ou tela inativa:
  // nenhum intervalo.
  let precisaReler = false;
  if (ativo && chave !== "" && leitura !== null) {
    if (leitura.porPedido === null) {
      precisaReler = true;
    } else {
      for (const centavos of leitura.porPedido.values()) {
        if (centavos.pedidoPeloApp > 0 || centavos.sistema > 0) {
          precisaReler = true;
          break;
        }
      }
    }
  }

  useEffect(() => {
    if (!precisaReler) return;
    const relerSeVisivel = () => {
      if (document.visibilityState === "hidden") return;
      void carregar();
    };
    const id = setInterval(relerSeVisivel, INTERVALO_DE_RECARGA_MS);
    document.addEventListener("visibilitychange", relerSeVisivel);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", relerSeVisivel);
    };
  }, [precisaReler, carregar]);

  const porPedido = useMemo(() => {
    const mapa = new Map<string, EstornoEmCurso>();
    if (chave === "") return mapa;
    for (const entrada of chave.split(",")) {
      const id = entrada.slice(0, entrada.lastIndexOf(":"));
      if (!leitura || !leitura.chaves.has(entrada)) {
        mapa.set(id, { tipo: "conferindo" });
      } else if (leitura.porPedido === null) {
        mapa.set(id, { tipo: "nao_conferido" });
      } else {
        mapa.set(id, paraSituacao(leitura.porPedido.get(id) ?? ZERADO));
      }
    }
    return mapa;
  }, [chave, leitura]);

  return useMemo(
    () => ({ porPedido, recarregar, conferirAgora }),
    [porPedido, recarregar, conferirAgora],
  );
}
