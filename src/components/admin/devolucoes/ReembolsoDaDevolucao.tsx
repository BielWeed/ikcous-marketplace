import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import {
  corpoDoErroDaEdge,
  formatarReais,
  mensagemDoErro,
} from "@/lib/devolucao";
import {
  PRAZO_DAS_ACOES_DO_PEDIDO_MS,
  aguardarComPrazo,
  ehConexaoCaiuSemResposta,
  ehConsultaSemResposta,
  erroDeConsultaSemResposta,
} from "@/lib/prazo-da-requisicao";
import {
  AVISO_DE_DOBRO,
  BOTAO_POR_FORA_APOS_ESPERA,
  type LinhaDoSaldo,
  RPC_DO_REEMBOLSO_R1,
  TEXTO_CONFIRMANDO,
  TEXTO_JA_POR_FORA,
  acoesDaLinha,
  chamarRpcDoR1,
  confirmouPorForaAposEspera,
  lerReembolsosESaldo,
  lerSaidaAposEspera,
  linhaViva,
  parametrosPorForaAposEspera,
  textoReservado,
} from "@/lib/reembolso-em-duvida";
import { supabase } from "@/lib/supabase";
import type { DevolucaoDetalhe, OrigemDaSaida } from "@/types/devolucao";

import { BOTAO_SECUNDARIO } from "./AcoesDaDevolucao";
import { FolhaDaOrigemDoReembolso } from "./FolhaDaOrigemDoReembolso";

const ERRO = "Não foi possível concluir agora. Tente de novo.";
const MUDOU = "A devolução mudou. Os dados foram atualizados.";
const lerHistoricoDoCaixa = () =>
  supabase.rpc("fin_caixa_historico", { p_limite: 1 });

// Prazos da ESPERA da tela (a gravação pode chegar ao servidor depois). Rede
// "pendurada" conecta e não responde: sem prazo, "Tentar de novo" e "Já devolvi
// por fora" ficavam apagados para sempre, sem aviso, e a ficha nunca relia.
// Mesmos valores da ficha (useDevolucoesAdmin): RPC de gravação 20 s, edge com
// o Mercado Pago por trás 30 s, releitura 15 s.
const PRAZO_DA_EDGE_MS = 30_000;
const PRAZO_DA_RELEITURA_MS = 15_000;
const SEM_RESPOSTA =
  "Sem resposta da rede. Não dá para saber se o pedido foi feito. Confira o reembolso na ficha, que foi atualizada, antes de tentar de novo.";

/**
 * O `use_por_fora` do servidor traz um `detalhe` (migration 20261241000000):
 * em `devolvido_pelo_painel_do_mp` o dinheiro JÁ saiu pelo painel do Mercado
 * Pago — mandar "devolver por PIX ou dinheiro" ali induz pagamento em dobro.
 * Detalhe ausente ou desconhecido cai no aviso conservador, sem ordem de pagar.
 */
const CONFIRME_PENDENTE =
  "Confirme que o valor continua pendente antes de devolver por fora.";
const TEXTO_DO_USE_POR_FORA = new Map<string, string>([
  [
    "devolvido_pelo_painel_do_mp",
    "Já existe um reembolso concluído pelo painel do Mercado Pago. Não repita esse valor; confira lá se falta alguma diferença.",
  ],
  [
    "sem_prova_de_que_nao_saiu",
    "Não foi possível confirmar se o dinheiro saiu. Confira no Mercado Pago antes de devolver por fora.",
  ],
  [
    "pedido_nao_entregue",
    `O pedido ainda não foi entregue. ${CONFIRME_PENDENTE}`,
  ],
  [
    "sem_pagamento_pelo_app",
    `O pagamento não foi feito pelo app. ${CONFIRME_PENDENTE}`,
  ],
  [
    "fora_do_prazo_ou_da_forma",
    `O reembolso está fora do prazo ou da forma aceita pelo Mercado Pago. ${CONFIRME_PENDENTE}`,
  ],
]);
const USE_POR_FORA_CONSERVADOR =
  "O Mercado Pago não refez o reembolso. Confira o valor no Mercado Pago antes de devolver por fora.";

export function textoDoUsePorFora(detalhe: unknown): string {
  return (
    (typeof detalhe === "string"
      ? TEXTO_DO_USE_POR_FORA.get(detalhe)
      : undefined) ?? USE_POR_FORA_CONSERVADOR
  );
}

/**
 * Aviso de cada `resultado` da reemissão (edge `estornar-pagamento`, ação
 * `reemitir`) e do "por fora" (RPC `admin_devolucao_reembolso_por_fora`) —
 * contrato da migration 20261226. `ja_existia`, `ja_concluido`,
 * `em_andamento` e `reembolso_mudou` = a devolução mudou; a ficha relê.
 * Sem `resultado` = erro (mensagem da edge, ou a genérica).
 */
const AVISOS = new Map<string, (corpo: Record<string, unknown>) => unknown>([
  [
    "reemitido",
    () =>
      toast.success(
        "Nova tentativa de reembolso registrada. Confira o andamento nesta ficha.",
      ),
  ],
  [
    "use_por_fora",
    (c) => toast.warning(textoDoUsePorFora(c.detalhe), { duration: 20_000 }),
  ],
  [
    "sem_saldo_para_reemitir",
    () => toast.error("O pedido não tem saldo para refazer."),
  ],
  [
    "indeterminado",
    () =>
      toast.warning(
        "O Mercado Pago não confirmou. Nada foi feito; tente mais tarde.",
      ),
  ],
  ["combinado", () => toast.success("Registrado como devolvido por fora.")],
]);

/** Avisa o resultado; devolve o corpo quando ele é um objeto. */
function avisar(corpo: unknown): Record<string, unknown> {
  const c =
    typeof corpo === "object" && corpo !== null
      ? (corpo as Record<string, unknown>)
      : {};
  const aviso = AVISOS.get(String(c.resultado));
  if (aviso) aviso(c);
  else if (typeof c.resultado === "string") toast.info(MUDOU);
  else toast.error(typeof c.erro === "string" ? c.erro : ERRO);
  if (c.risco_de_dobro === true) toast.warning(AVISO_DE_DOBRO);
  return c;
}

/**
 * Lote R1 (15/10/2026): o reembolso de uma devolução concluída que NÃO se
 * resolveu sozinho. Antes não existia botão nenhum aqui — o servidor já
 * sabia reemitir e registrar "devolvido por fora", mas a tela não chamava.
 *
 * Os botões seguem o veredito do SERVIDOR (`pedido_reembolsos_e_saldo`):
 * linha parada em que nada saiu → "Tentar de novo" e "Já devolvi por fora";
 * linha que PODE ter saído → só "não repita"; e, quando o servidor libera,
 * a saída dos 7 dias com confirmação forte.
 */
export function ReembolsoDaDevolucao({
  detalhe,
  aoMudar,
}: Readonly<{ detalhe: DevolucaoDetalhe; aoMudar: () => void }>) {
  const { id, order_id, refund_id } = detalhe;
  const ativo =
    detalhe.status === "concluida" &&
    detalhe.resolucao_final === "reembolso" &&
    !detalhe.reembolso_manual &&
    refund_id !== null;

  const [linha, setLinha] = useState<LinhaDoSaldo | null>(null);
  const [erroRefundId, setErroRefundId] = useState<string | null>(null);
  const [emVoo, setEmVoo] = useState(false);
  const [escolhaPara, setEscolhaPara] = useState<string | null>(null);
  const montadoRef = useRef(true);
  const emVooRef = useRef(false);
  const rodadaRef = useRef(0);

  useEffect(() => {
    montadoRef.current = true;
    return () => {
      montadoRef.current = false;
      rodadaRef.current += 1;
    };
  }, []);

  const carregar = useCallback(async () => {
    if (!ativo || !montadoRef.current) return;
    const rodada = ++rodadaRef.current;
    let desta: LinhaDoSaldo | null = null;
    try {
      const { data, error } = await aguardarComPrazo(
        Promise.resolve(
          chamarRpcDoR1(supabase, RPC_DO_REEMBOLSO_R1.saldo, {
            p_order_id: order_id,
          }),
        ),
        PRAZO_DA_RELEITURA_MS,
        () => erroDeConsultaSemResposta(),
      );
      if (!error) {
        desta =
          lerReembolsosESaldo(data)?.linhas.find((l) => l.id === refund_id) ??
          null;
      }
    } catch {
      // Sem leitura: erro honesto abaixo.
    }
    if (!montadoRef.current || rodada !== rodadaRef.current) return;
    setLinha(desta);
    setErroRefundId(desta === null ? refund_id : null);
  }, [ativo, order_id, refund_id]);

  // Relê sempre que a ficha relê (objeto `detalhe` novo).
  useEffect(() => {
    if (!ativo) {
      rodadaRef.current += 1;
      setLinha(null);
      setErroRefundId(null);
      setEscolhaPara(null);
      return;
    }
    void carregar();
    return () => {
      rodadaRef.current += 1;
    };
  }, [ativo, carregar, detalhe]);

  if (!ativo) return null;

  async function executar(passo: () => Promise<unknown>): Promise<boolean> {
    if (emVooRef.current) return false;
    emVooRef.current = true;
    setEmVoo(true);
    try {
      return (await passo()) === true;
    } catch (e) {
      // A gravação pode ter chegado ao servidor: nunca dizer "não foi feito".
      // A resposta que chegar tarde foi descartada pelo prazo: não vira aviso.
      // O `finally` solta os botões e a ficha relê, para repetir só olhando
      // a situação real. A conexão que CAI no meio (iPhone trocando de app) é
      // tão incerta quanto o prazo: o mesmo aviso, nunca "tente de novo".
      if (ehConsultaSemResposta(e) || ehConexaoCaiuSemResposta(e)) {
        toast.warning(SEM_RESPOSTA, { duration: 12_000 });
      } else {
        toast.error(mensagemDoErro(e, ERRO));
      }
      return false;
    } finally {
      emVooRef.current = false;
      if (montadoRef.current) {
        setEmVoo(false);
        // A ficha relê, e o `detalhe` novo relê este bloco.
        aoMudar();
      }
    }
  }

  if (erroRefundId === refund_id) {
    return (
      <p role="alert" className="text-xs font-bold text-zinc-300">
        Não consegui ler o reembolso desta devolução. Toque em atualizar, no
        topo.
      </p>
    );
  }

  // Nunca exibe botões de um `refund_id` anterior enquanto lê o atual.
  const linhaAtual = linha && linha.id === refund_id ? linha : null;
  // Ainda lendo, ou dinheiro já confirmado: nada a decidir aqui.
  if (!linhaAtual || linhaAtual.status === "concluido") return null;

  const valor = formatarReais(linhaAtual.amount);
  const { podeRepetir, confirmando, porForaAposEspera, jaPorFora, reservada } =
    acoesDaLinha(linhaAtual);

  const tentarDeNovo = () =>
    globalThis.confirm(
      `Pedir de novo ao Mercado Pago o reembolso de ${valor}? O app confere antes se o anterior não saiu.`,
    ) &&
    executar(async () => {
      const { data, error } = await aguardarComPrazo(
        Promise.resolve(
          supabase.functions.invoke("estornar-pagamento", {
            body: {
              acao: "reemitir",
              devolucao_id: id,
              refund_esperado: linhaAtual.id,
            },
          }),
        ),
        PRAZO_DA_EDGE_MS,
        () => erroDeConsultaSemResposta(),
      );
      // Sem corpo para ler: segue o ramo do prazo, no `catch`.
      if (ehConexaoCaiuSemResposta(error)) throw error;
      const c = avisar(error ? await corpoDoErroDaEdge(error) : data);
      if (c.resultado !== "reemitido") return false;
      // A tentativa nova nasce `solicitado`; o clique a executa (o mesmo
      // caminho do EstornoCard). Falhar aqui não é falha: o cron
      // `reconciliar-pagamentos` a executa em até 10 minutos.
      // Sem prazo, esta espera segurava os botões apagados.
      await aguardarComPrazo(
        Promise.resolve(
          supabase.functions.invoke("estornar-pagamento", {
            body: { refund_id: c.refund_id },
          }),
        ),
        PRAZO_DA_EDGE_MS,
        () => erroDeConsultaSemResposta(),
      ).catch(() => null);
      return true;
    });

  const porFora = (origem: OrigemDaSaida) =>
    executar(async () => {
      const { data, error } = await aguardarComPrazo(
        Promise.resolve(
          supabase.rpc(RPC_DO_REEMBOLSO_R1.porForaDaDevolucao, {
            p_devolucao_id: id,
            p_refund_esperado: linhaAtual.id,
            p_origem_saida: origem,
          }),
        ),
        PRAZO_DAS_ACOES_DO_PEDIDO_MS,
        () => erroDeConsultaSemResposta(),
      );
      if (error) throw error;
      // O SQL retorna null explícito COM "combinado" e origem mp_painel só
      // quando vinculou. Campo ausente não prova que o dinheiro saiu.
      if (
        origem === "mp_painel" &&
        data !== null &&
        typeof data === "object" &&
        !Array.isArray(data) &&
        data.resultado === "combinado" &&
        data.aviso_origem_saida === null
      ) {
        toast.success(
          `Pronto, o Mercado Pago já tinha avisado que devolveu ${valor}.`,
        );
        if (data.risco_de_dobro === true) toast.warning(AVISO_DE_DOBRO);
        return true;
      }
      return avisar(data).resultado === "combinado";
    });

  const porForaAposEspera7 = () =>
    confirmouPorForaAposEspera(valor) &&
    executar(async () => {
      const { data, error } = await aguardarComPrazo(
        Promise.resolve(
          chamarRpcDoR1(
            supabase,
            RPC_DO_REEMBOLSO_R1.porForaAposEsperaDaDevolucao,
            parametrosPorForaAposEspera.devolucao(id, linhaAtual.id),
          ),
        ),
        PRAZO_DAS_ACOES_DO_PEDIDO_MS,
        () => erroDeConsultaSemResposta(),
      );
      if (error) throw error;
      // Recusa do servidor vem SEM erro (`resultado` no jsonb).
      const saida = lerSaidaAposEspera(data);
      if (!saida.gravou) {
        toast.info(saida.aviso);
        return false;
      }
      // Linha ainda viva no MP: o servidor passa a mantê-la reservada.
      const reserva = linhaViva(linhaAtual.status)
        ? ` O app mantém ${textoReservado(valor)}`
        : "";
      toast.warning(
        `Registrado como devolvido por fora.${reserva} ${AVISO_DE_DOBRO}`,
      );
      return true;
    });

  return (
    <section
      className="admin-glass space-y-3 rounded-2xl border border-admin-border p-4"
      data-testid="reembolso-da-devolucao"
    >
      <p className="text-xs font-bold text-zinc-200">
        {jaPorFora
          ? reservada
            ? `${TEXTO_JA_POR_FORA} ${textoReservado(valor)}`
            : TEXTO_JA_POR_FORA
          : podeRepetir
            ? `O reembolso de ${valor} não foi concluído pelo Mercado Pago.`
            : confirmando
              ? `O reembolso de ${valor} não teve resposta certa do Mercado Pago. ${TEXTO_CONFIRMANDO}`
              : `Reembolso de ${valor} em andamento no Mercado Pago.`}
      </p>
      {podeRepetir && (
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={emVoo}
            onClick={() => void tentarDeNovo()}
            className={BOTAO_SECUNDARIO}
          >
            Tentar de novo
          </button>
          <button
            type="button"
            disabled={emVoo}
            onClick={() => setEscolhaPara(linhaAtual.id)}
            className={BOTAO_SECUNDARIO}
          >
            Já devolvi por fora
          </button>
        </div>
      )}
      {porForaAposEspera && (
        <button
          type="button"
          disabled={emVoo}
          onClick={() => void porForaAposEspera7()}
          className={BOTAO_SECUNDARIO}
        >
          {BOTAO_POR_FORA_APOS_ESPERA}
        </button>
      )}
      <FolhaDaOrigemDoReembolso
        aberta={
          podeRepetir &&
          linhaAtual.id === refund_id &&
          escolhaPara === linhaAtual.id
        }
        valor={linhaAtual.amount}
        pedidoId={order_id}
        cliente={detalhe.pedido?.customer_name}
        lerHistoricoDoCaixa={lerHistoricoDoCaixa}
        onFechar={() => {
          if (montadoRef.current) setEscolhaPara(null);
        }}
        onEscolher={porFora}
      />
    </section>
  );
}
