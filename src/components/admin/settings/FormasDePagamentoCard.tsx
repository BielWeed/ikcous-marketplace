import {
  AlertTriangle,
  Banknote,
  CreditCard,
  KeyRound,
  Loader2,
  PackageCheck,
  XCircle,
} from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { toast } from "sonner";

import { CHAVE_DO_PAINEL } from "@/components/admin/chaveDoPainel";
import { IconePix } from "@/components/admin/primitivos/IconePix";
import { CampoDeEscolha } from "@/components/admin/primitivos/lista-de-escolha/CampoDeEscolha";
import type { OpcaoDaLista } from "@/components/admin/primitivos/lista-de-escolha/tipos";
import { Switch } from "@/components/ui/switch";
import {
  type ConfigDoCartao,
  PARCELAS_MAX_TETO,
  buscarConfigDoCartao,
  salvarConfigDoCartao,
} from "@/lib/config-do-cartao";
import {
  FORMAS_DE_PAGAMENTO_NA_ENTREGA_EM_ORDEM,
  type FormaDePagamentoNaEntrega,
} from "@/lib/formas-de-pagamento-na-entrega";
import {
  PAGAMENTO_AINDA_NAO_APARECE_PARA_AS_CLIENTES,
  confirmacaoAoSalvarOPagamento,
} from "@/lib/loja-pronta";
import { ehConsultaSemResposta } from "@/lib/prazo-da-requisicao";
import { haptic } from "@/utils/haptic";

import type { StoreConfig } from "@/types";

import { CARTAO_PELO_APP } from "./mercado-pago-conteudo";
import {
  CARTAO_AJUSTES,
  CARTAO_DESTAQUE_AJUSTES,
  IconeDeAjustes,
} from "./visual-ajustes";

/**
 * FORMAS DE PAGAMENTO POR LOJA (brief 25/09/2026, migration 20261174000000).
 *
 * A lojista liga/desliga, por loja, cada forma "na entrega/retirada"
 * (pix/card/cash) — independente do pagamento pelo app (PIX, que continua
 * morando na seção Mercado Pago e exige credencial, por isso NÃO ganha um
 * switch duplicado aqui: só um status + porta para a seção de verdade).
 *
 * REGRA DE RECUSA (síntese do brief + emenda do crítico de desenho,
 * 25/09/2026 — o trigger vivo `store_config_exige_forma_de_pagamento` é a
 * fonte da verdade, este componente só espelha a MESMA regra do lado do
 * cliente para não gastar uma chamada de rede num clique que o banco reprova de
 * qualquer forma):
 *   - Desligar a ÚLTIMA forma na entrega É PERMITIDO quando o pagamento pelo
 *     app já está ligado (a loja passa a vender só pelo app — o pedido
 *     original do dono: "vender só com pagamento pelo app"). Mostra um
 *     AVISO, não bloqueia.
 *   - Desligar a ÚLTIMA forma na entrega SEM o pagamento pelo app ligado
 *     deixaria a loja SEM NENHUMA forma de pagamento — o mesmo estado que o
 *     trigger do banco recusa com `LOJA_SEM_FORMA_DE_PAGAMENTO`. A UI recusa
 *     ANTES de gastar a chamada, com o texto explicando o porquê.
 */
interface FormasDePagamentoSectionProps {
  /** A mesma instância que alimenta o resumo no topo de Ajustes. */
  readonly cartaoPeloApp?: React.ReactNode;
  readonly formasNaEntrega: readonly FormaDePagamentoNaEntrega[];
  readonly pixLigado: boolean;
  readonly pixChaveOk: boolean;
  readonly isOffline: boolean;
  readonly updateConfig: (
    updates: Partial<StoreConfig>,
    options?: {
      readonly silentSuccess?: boolean;
      readonly vistos?: {
        readonly formasPagamentoEntrega?: readonly FormaDePagamentoNaEntrega[];
      };
    },
  ) => Promise<boolean>;
  readonly onDirtyMudou?: (dirty: boolean) => void;
  /**
   * A leitura da config da loja falhou e `formasNaEntrega` é a lista de
   * FÁBRICA, não a escolha da lojista: um toque gravaria a lista toda derivada
   * dela por cima da real. Trava os interruptores até a leitura funcionar.
   */
  readonly somenteLeitura?: boolean;
  /**
   * Loja pronta (20261652000000): `false` = a loja nova ainda não confirmou
   * as formas que vieram de fábrica; o próximo toque confirma junto. Ausente
   * (banco sem a coluna) ou `true`: o toque grava só a lista.
   */
  readonly pagamentoConfirmado?: boolean;
  /** Abre a seção Mercado Pago (a outra SecaoColapsavel, no hub) — ligar o
   * pagamento pelo app exige credencial, que mora só lá. */
  readonly onAbrirMercadoPago: () => void;
}

const ROTULO_DA_FORMA = new Map<FormaDePagamentoNaEntrega, string>([
  ["pix", "Pix na entrega/retirada"],
  ["card", "Cartão na entrega/retirada"],
  ["cash", "Dinheiro na entrega/retirada"],
]);

const ARIA_DA_FORMA = new Map<FormaDePagamentoNaEntrega, string>([
  ["pix", "Pix na entrega ou retirada"],
  ["card", "Cartão na entrega ou retirada"],
  ["cash", "Dinheiro na entrega ou retirada"],
]);

export function FormasDePagamentoSection({
  cartaoPeloApp,
  formasNaEntrega,
  pixLigado,
  pixChaveOk,
  isOffline,
  updateConfig,
  onDirtyMudou,
  somenteLeitura = false,
  pagamentoConfirmado,
  onAbrirMercadoPago,
}: FormasDePagamentoSectionProps) {
  const formasNaEntregaId = useId();
  const [salvando, setSalvando] = useState<FormaDePagamentoNaEntrega | null>(
    null,
  );
  const [confirmando, setConfirmando] = useState(false);
  // Trava síncrona contra cliques no mesmo tick em dois switches da entrega
  // (evita duas chamadas concorrentes com a mesma lista `formasNaEntrega` antiga).
  const salvandoRef = useRef(false);

  const ligada = (forma: FormaDePagamentoNaEntrega) =>
    formasNaEntrega.includes(forma);

  async function confirmarPagamento() {
    if (somenteLeitura || salvandoRef.current) return;
    if (isOffline) {
      toast.error("Você está offline");
      return;
    }
    salvandoRef.current = true;
    setConfirmando(true);
    onDirtyMudou?.(true);
    try {
      haptic.light();
      // Mesma ação exata do "Está certo" no Início (AdminDashboardView):
      // grava só `{ pagamentoConfirmado: true }` pela porta única `updateConfig`.
      await updateConfig({ pagamentoConfirmado: true });
    } catch (err) {
      console.error(err);
      toast.error("Erro ao atualizar a configuração");
    } finally {
      salvandoRef.current = false;
      setConfirmando(false);
      onDirtyMudou?.(false);
    }
  }

  async function alternar(forma: FormaDePagamentoNaEntrega, ligar: boolean) {
    if (somenteLeitura || salvandoRef.current) return;
    // Ordem CANÔNICA sempre, nunca a ordem de clique (mesma fonte que o
    // fallback do checkout usa) — evita que a prioridade de
    // `primeiraFormaDePagamentoDisponivel` dependa de qual switch a lojista
    // tocou primeiro.
    const proxima = ligar
      ? FORMAS_DE_PAGAMENTO_NA_ENTREGA_EM_ORDEM.filter(
          (f) => f === forma || formasNaEntrega.includes(f),
        )
      : formasNaEntrega.filter((f) => f !== forma);

    if (proxima.length === 0 && !pixLigado) {
      toast.error(
        "Não dá para desligar a última forma sem o pagamento pelo app ligado. Ligue o Pix pelo app antes, ou deixe ao menos uma forma na entrega.",
      );
      return;
    }

    if (isOffline) {
      toast.error("Você está offline");
      return;
    }

    salvandoRef.current = true;
    setSalvando(forma);
    onDirtyMudou?.(true);
    try {
      haptic.light();
      // ANOTAÇÃO 3 da revisão Opus do commit 085282c3: `silentSuccess`
      // cala o "Configurações salvas" genérico — cada switch já mostra o
      // PRÓPRIO toast de sucesso, mais específico, logo abaixo. Sem isto,
      // cada clique mostrava DOIS toasts de sucesso ao mesmo tempo. O
      // toast de ERRO continua saindo de dentro do `updateConfig`
      // (ADMIN-010, #94; e a mensagem específica de FORMA_DE_PAGAMENTO
      // desligada quando o `pixLigado` local está stale) — aqui só não se
      // segue em frente se a gravação não confirmou.
      // Caça 27/11 (20261643000000): a lista que ESTA tela mostrava ao
      // montar a próxima. O banco recusa se outro aparelho já a mudou (o
      // aviso e a releitura saem de dentro do `updateConfig`), em vez de
      // apagar em silêncio a forma que o outro acabou de ligar ou desligar.
      const salvou = await updateConfig(
        {
          formasPagamentoEntrega: proxima,
          ...confirmacaoAoSalvarOPagamento({ pagamentoConfirmado }),
        },
        {
          silentSuccess: true,
          vistos: { formasPagamentoEntrega: [...formasNaEntrega] },
        },
      );
      if (!salvou) return;
      toast.success(
        ligar
          ? `${ROTULO_DA_FORMA.get(forma)} ligado`
          : `${ROTULO_DA_FORMA.get(forma)} desligado`,
      );
    } catch (err) {
      console.error(err);
      toast.error("Erro ao atualizar a configuração");
    } finally {
      salvandoRef.current = false;
      setSalvando(null);
      onDirtyMudou?.(false);
    }
  }

  const semNenhumaNaEntrega = formasNaEntrega.length === 0;
  // Loja nova que ainda não tocou "Está certo": o servidor recusa pagar na
  // entrega (20261655000000), então "disponível/Ligado" mentiria. Só o `false`
  // exato; ausente (banco sem a coluna) ou `true` valem como confirmado.
  const aConfirmar = pagamentoConfirmado === false;

  return (
    <div className="space-y-7">
      <p className="text-xs text-emerald-300">Alterações salvas na hora</p>
      {/* Pagamento pelo app — NUNCA um switch aqui: ligar exige credencial
          do Mercado Pago, que só é cadastrada na seção própria. Duplicar o
          switch permitiria "ligar" sem chave nenhuma. Desde H6 (painel
          simples) a linha também não repete o estado ("Ligado/Desligado"):
          o status do PIX é só o termômetro no topo de Pagamentos. Aqui fica
          o atalho para a seção do Mercado Pago. */}
      <div className={`${CARTAO_AJUSTES} space-y-4`}>
        <div className="flex items-center gap-3">
          <IconeDeAjustes icone={IconePix} matiz="verde" />
          <span className="min-w-0">
            <span className="block text-base font-bold text-white">
              Pagar pelo app (PIX)
            </span>
            <span className="block text-[11px] text-zinc-500">
              As chaves e o Pausar ficam na seção Mercado Pago.
            </span>
          </span>
        </div>
        <button
          type="button"
          onClick={onAbrirMercadoPago}
          className="ajustes-secundario min-h-11"
        >
          <KeyRound aria-hidden="true" className="size-4" />
          Configurar credenciais
        </button>
      </div>

      {cartaoPeloApp ?? (
        <CartaoPeloAppBloco
          pixLigado={pixLigado}
          isOffline={isOffline}
          onDirtyMudou={onDirtyMudou}
        />
      )}

      {/* Os 3 switches — cada um é a loja inteira, sempre, sem lote/rascunho
          (mesmo padrão imediato de AdminReviewsView: clique salva). */}
      <div className={`${CARTAO_AJUSTES} space-y-3`}>
        <div className="flex items-center gap-3">
          <IconeDeAjustes icone={PackageCheck} matiz="azul" />
          <div>
            <h3 className="text-base font-bold">Na entrega ou retirada</h3>
            <p className="text-xs text-zinc-400">
              {aConfirmar
                ? PAGAMENTO_AINDA_NAO_APARECE_PARA_AS_CLIENTES
                : `${formasNaEntrega.length} ${
                    formasNaEntrega.length === 1
                      ? "forma disponível"
                      : "formas disponíveis"
                  }`}
            </p>
          </div>
        </div>
        {FORMAS_DE_PAGAMENTO_NA_ENTREGA_EM_ORDEM.map((forma) => (
          <label
            key={forma}
            htmlFor={`${formasNaEntregaId}-${forma}`}
            className="flex min-h-11 cursor-pointer items-center justify-between gap-3 border-b border-admin-border py-3 last:border-0 has-[:disabled]:cursor-not-allowed"
          >
            <span className="flex min-w-0 items-center gap-3">
              <IconeDeAjustes
                icone={
                  forma === "card"
                    ? CreditCard
                    : forma === "cash"
                      ? Banknote
                      : IconePix
                }
                matiz={
                  forma === "card"
                    ? "roxo"
                    : forma === "cash"
                      ? "azul"
                      : "verde"
                }
              />
              <span>
                <span className="block text-sm text-white">
                  {ROTULO_DA_FORMA.get(forma)}
                </span>
                <span className="block text-xs text-zinc-400">
                  {ligada(forma)
                    ? aConfirmar
                      ? "Ainda não vale"
                      : "Ligado"
                    : "Desligado"}
                </span>
              </span>
            </span>
            <Switch
              id={`${formasNaEntregaId}-${forma}`}
              checked={ligada(forma)}
              disabled={salvando !== null || confirmando || somenteLeitura}
              aria-label={ARIA_DA_FORMA.get(forma)}
              onCheckedChange={(checked) => alternar(forma, checked)}
              className={CHAVE_DO_PAINEL}
            />
          </label>
        ))}
        {aConfirmar && (
          <button
            type="button"
            disabled={salvando !== null || confirmando || somenteLeitura}
            onClick={() => void confirmarPagamento()}
            className="ajustes-primario min-h-11"
          >
            {confirmando ? "Confirmando…" : "Está certo"}
          </button>
        )}
        <p className="text-xs leading-relaxed text-zinc-400">
          Sem pagamento pelo app, mantenha ao menos uma forma na entrega ligada.
        </p>
      </div>

      {/* Efeito de desligar tudo — visível o tempo todo que a loja estiver
          nesse estado, não só no instante do clique (a lojista pode voltar a
          esta tela dias depois e precisa continuar vendo o porquê). Emenda
          do crítico de desenho: o aviso tem de NOMEAR se o pagamento pelo
          app já está pronto de verdade (chave publicada) ou só ligado por
          fora — "ligado" sem chave é o mesmo estado quebrado que o
          termômetro do PIX, no topo de Pagamentos, já denuncia. Não é status
          repetido: é a consequência para quem compra (ninguém finaliza). */}
      {semNenhumaNaEntrega && (
        <div className="flex items-start gap-2.5 rounded-2xl border border-orange-500/20 bg-orange-500/[0.06] px-3.5 py-3">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-orange-400" />
          <p className="text-[11px] leading-relaxed text-orange-200/90">
            {pixLigado ? (
              pixChaveOk ? (
                <>
                  Nenhuma forma na entrega está ligada: o cliente só compra
                  pagando pelo app, e precisa ter conta para isso. O pagamento
                  pelo app está pronto (chave configurada).
                </>
              ) : (
                <>
                  Nenhuma forma na entrega está ligada e o pagamento pelo app
                  está LIGADO mas SEM a chave configurada — hoje ninguém
                  consegue finalizar pedido nesta loja. Configure a chave do
                  Mercado Pago ou ligue ao menos uma forma na entrega.
                </>
              )
            ) : (
              <>
                Nenhuma forma na entrega está ligada e o pagamento pelo app está
                desligado — hoje ninguém consegue finalizar pedido nesta loja.
                Ligue o Pix pelo app ou ao menos uma forma na entrega.
              </>
            )}
          </p>
        </div>
      )}
    </div>
  );
}

// Só o 1x leva a linha de baixo. Nada de "sem juros": os juros das parcelas
// ficam com o cliente (`CARTAO_PELO_APP.parcelas`).
const OPCOES_DE_PARCELAS: readonly OpcaoDaLista[] = Array.from(
  { length: PARCELAS_MAX_TETO },
  (_, i) => ({
    valor: String(i + 1),
    rotulo: `${i + 1}x`,
    ...(i === 0 ? { subinfo: "à vista" } : {}),
  }),
);

type LeituraDoCartao =
  | { readonly estado: "carregando" }
  | { readonly estado: "falhou" }
  | { readonly estado: "ok"; readonly config: ConfigDoCartao };

/**
 * CARTÃO PELO APP (Fase 3.5, 26/09/2026) — crédito, débito e o teto de
 * parcelas, gravados pela RPC de admin `salvar_config_pagamento_cartao` e
 * lidos da tabela `config_pagamento_cartao` (contrato no plano
 * 2026-09-26-painel-cartao-e-devolucoes.md).
 *
 * Mesmo padrão imediato dos switches da entrega: cada toque lê a linha de
 * agora, troca só o campo tocado e salva, e a tela mostra o que o BANCO
 * devolveu (nunca o que o clique pediu). Sem o PIX pelo app ligado (a mesma credencial do Mercado Pago),
 * ligar fica travado com o porquê na tela — desligar continua possível, para
 * a lojista nunca ficar presa com o cartão ligado.
 */
export function CartaoPeloAppBloco({
  pixLigado,
  pixChaveOk = true,
  isOffline,
  onDirtyMudou,
  children,
  relerGatilho = 0,
}: {
  readonly pixLigado: boolean;
  readonly pixChaveOk?: boolean;
  readonly isOffline: boolean;
  readonly onDirtyMudou?: (dirty: boolean) => void;
  /** Só apresentação: compartilha a leitura existente entre resumo e controles. */
  readonly children?: (
    resumo: React.ReactNode,
    controles: React.ReactNode,
    estado: LeituraDoCartao["estado"],
    ligado: boolean,
    /** Crédito ou débito ligado na última leitura CONFIRMADA; `null` antes
     * da primeira. Não volta a `null` durante uma releitura. */
    ligadoConfirmado: boolean | null,
  ) => React.ReactNode;
  readonly relerGatilho?: number;
}) {
  const [leitura, setLeitura] = useState<LeituraDoCartao>({
    estado: "carregando",
  });
  // Stale-while-revalidate: a releitura (reabrir a seção, voltar à aba) põe
  // `leitura` em "carregando" e, sem isto, o aviso de "ao ligar" e o "+ cartão"
  // do subtítulo piscavam até a resposta. Só muda com resposta do banco; uma
  // releitura que FALHA mantém o último confirmado (o servidor confere de novo
  // na hora de cobrar).
  const [confirmada, setConfirmada] = useState<ConfigDoCartao | null>(null);
  const [salvando, setSalvando] = useState(false);
  // Trava síncrona contra cliques no mesmo tick em Crédito/Débito/Parcelas
  // (evita duas leituras+gravações concorrentes causando lost-update).
  const salvandoRef = useRef(false);
  const geracaoRef = useRef(0);
  const montadoRef = useRef(true);
  const [avisoDeGravacao, setAvisoDeGravacao] = useState<string | null>(null);
  const idDasParcelas = useId();
  const idDoCredito = useId();
  const idDoDebito = useId();

  useEffect(() => {
    montadoRef.current = true;
    return () => {
      montadoRef.current = false;
    };
  }, []);

  useEffect(() => {
    let vivo = true;
    const geracao = ++geracaoRef.current;
    setLeitura({ estado: "carregando" });
    buscarConfigDoCartao().then((resultado) => {
      if (!vivo || geracao !== geracaoRef.current) return;
      setLeitura(
        resultado.ok
          ? { estado: "ok", config: resultado.config }
          : { estado: "falhou" },
      );
      if (resultado.ok) setConfirmada(resultado.config);
    });
    return () => {
      vivo = false;
    };
  }, [relerGatilho]);

  /**
   * Grava SÓ o campo em que a lojista tocou, sobre a linha de AGORA: a tela
   * pode estar aberta há horas e outro aparelho ter mudado crédito, débito ou
   * parcelas desde então, e a RPC regrava os três de uma vez. Sem conseguir
   * ler a linha, não grava nada (gravar por cima do que não se viu é o defeito).
   */
  async function salvar(mudanca: Partial<ConfigDoCartao>, sucesso: string) {
    if (salvandoRef.current) return;
    if (isOffline) {
      toast.error("Você está offline");
      return;
    }
    salvandoRef.current = true;
    geracaoRef.current += 1;
    setSalvando(true);
    onDirtyMudou?.(true);
    try {
      haptic.light();
      // Não compõe os três campos enquanto uma gravação anterior pode chegar.
      const atual = await buscarConfigDoCartao(true);
      if (!atual.ok) {
        toast.error(CARTAO_PELO_APP.conferirFalhou);
        return;
      }
      const gravada = await salvarConfigDoCartao({
        ...atual.config,
        ...mudanca,
      });
      geracaoRef.current += 1;
      if (montadoRef.current) {
        setLeitura({ estado: "ok", config: gravada });
        setConfirmada(gravada);
        setAvisoDeGravacao(null);
      }
      toast.success(sucesso);
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : "Não foi possível salvar o cartão pelo app. Tente de novo.",
      );
      if (ehConsultaSemResposta(err) && err instanceof Error) {
        if (!montadoRef.current) return;
        setAvisoDeGravacao(err.message);
        // O valor anterior deixou de ser confirmação. Solta o botão já, e
        // confere o banco sem esperar a resposta da gravação pendurada.
        setLeitura({ estado: "falhou" });
        setConfirmada(null);
        const geracaoDaReleitura = ++geracaoRef.current;
        buscarConfigDoCartao().then((resultado) => {
          if (
            !montadoRef.current ||
            geracaoDaReleitura !== geracaoRef.current
          ) {
            return;
          }
          if (resultado.ok) {
            setLeitura({ estado: "ok", config: resultado.config });
            setConfirmada(resultado.config);
          }
        });
      }
    } finally {
      salvandoRef.current = false;
      onDirtyMudou?.(false);
      if (montadoRef.current) setSalvando(false);
    }
  }

  const config = leitura.estado === "ok" ? leitura.config : null;
  const podeMexer = config !== null && !salvando;

  const controles = (
    <div className={`${CARTAO_DESTAQUE_AJUSTES} space-y-4`}>
      <div className="flex items-center gap-2.5">
        <IconeDeAjustes icone={CreditCard} matiz="roxo" />
        <span className="min-w-0">
          <span className="block text-base font-bold text-white">
            {CARTAO_PELO_APP.titulo}
          </span>
          <span className="block text-[11px] text-zinc-500">
            {CARTAO_PELO_APP.subtitulo}
          </span>
        </span>
        {salvando && (
          <Loader2 className="ml-auto size-3.5 shrink-0 animate-spin text-zinc-500" />
        )}
      </div>

      {avisoDeGravacao && (
        <p role="alert" className="text-[11px] text-orange-200">
          {avisoDeGravacao}
        </p>
      )}
      {leitura.estado === "carregando" && (
        <p className="text-[11px] text-zinc-500">Lendo a configuração...</p>
      )}
      {leitura.estado === "falhou" && (
        <p role="alert" className="text-[11px] text-red-300">
          {CARTAO_PELO_APP.leituraFalhou}
        </p>
      )}

      {config && (
        <>
          <label
            htmlFor={idDoCredito}
            className="flex min-h-11 cursor-pointer items-center justify-between gap-2 has-[:disabled]:cursor-not-allowed"
          >
            <span>
              <span className="block text-sm text-white">Crédito</span>
              <span className="block text-xs text-zinc-400">
                {!pixLigado && !config.credito
                  ? "Indisponível: libere o pagamento pelo app."
                  : config.credito
                    ? "Ligado"
                    : "Desligado"}
              </span>
            </span>
            <Switch
              id={idDoCredito}
              checked={config.credito}
              disabled={!podeMexer || (!pixLigado && !config.credito)}
              aria-label="Cartão de crédito pelo app"
              onCheckedChange={(checked) =>
                salvar(
                  { credito: checked },
                  checked
                    ? "Cartão de crédito pelo app ligado"
                    : "Cartão de crédito pelo app desligado",
                )
              }
              className={CHAVE_DO_PAINEL}
            />
          </label>
          <label
            htmlFor={idDoDebito}
            className="flex min-h-11 cursor-pointer items-center justify-between gap-2 has-[:disabled]:cursor-not-allowed"
          >
            <span>
              <span className="block text-sm text-white">Débito</span>
              <span className="block text-xs text-zinc-400">
                {!pixLigado && !config.debito
                  ? "Indisponível: libere o pagamento pelo app."
                  : config.debito
                    ? "Ligado"
                    : "Desligado"}
              </span>
            </span>
            <Switch
              id={idDoDebito}
              checked={config.debito}
              disabled={!podeMexer || (!pixLigado && !config.debito)}
              aria-label="Cartão de débito pelo app"
              onCheckedChange={(checked) =>
                salvar(
                  { debito: checked },
                  checked
                    ? "Cartão de débito pelo app ligado"
                    : "Cartão de débito pelo app desligado",
                )
              }
              className={CHAVE_DO_PAINEL}
            />
          </label>
          {config.debito && (
            <p className="text-[11px] leading-relaxed text-zinc-500">
              {CARTAO_PELO_APP.debito}
            </p>
          )}
          {config.credito && (
            <div className="space-y-1">
              {/* Sem busca, como a tela 2 aprovada (lista premium, 26/11). */}
              <CampoDeEscolha
                id={idDasParcelas}
                rotulo="Parcelar em até"
                opcoes={OPCOES_DE_PARCELAS}
                busca={false}
                valor={String(config.parcelasMax)}
                desabilitado={!podeMexer}
                aoMudar={(valor) => {
                  const parcelasMax = Number(valor);
                  salvar(
                    { parcelasMax },
                    parcelasMax === 1
                      ? "Crédito só à vista"
                      : `Crédito em até ${parcelasMax}x`,
                  );
                }}
              />
              <p className="text-[11px] leading-relaxed text-zinc-500">
                {CARTAO_PELO_APP.parcelas}
              </p>
            </div>
          )}
        </>
      )}

      {!pixLigado && (
        <p className="flex items-start gap-2 text-[11px] leading-relaxed text-zinc-400">
          <XCircle className="mt-0.5 size-3.5 shrink-0 text-zinc-500" />
          {CARTAO_PELO_APP.semPix}
        </p>
      )}
      {/* Só sai quando a leitura CONFIRMA crédito ou débito ligado (pedido
          do dono, 26/11/2026). Sem nenhuma confirmação ainda (carregando ou
          com a leitura falha) não se sabe se o cartão está no ar: o aviso
          continua. Numa releitura vale o último confirmado, sem piscar. */}
      {(!confirmada || (!confirmada.credito && !confirmada.debito)) && (
        <p className="flex items-start gap-2 rounded-xl border border-orange-500/20 bg-orange-500/[0.06] px-3 py-2 text-[11px] leading-relaxed text-orange-200/90">
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-orange-400" />
          {CARTAO_PELO_APP.testeAntes}
        </p>
      )}
    </div>
  );

  if (!children) return controles;
  const indisponivel = !pixLigado || !pixChaveOk;
  const tipos =
    config?.credito && config.debito
      ? "Crédito e débito"
      : config?.credito
        ? "Crédito"
        : "Débito";
  const titulo =
    leitura.estado !== "ok"
      ? "Cartão"
      : indisponivel
        ? "Cartão indisponível"
        : config?.credito || config?.debito
          ? config.credito && config.debito
            ? "Cartão ligado"
            : `Cartão · ${tipos} ligado`
          : "Cartão desligado";
  const detalhe =
    leitura.estado === "carregando"
      ? "Consultando…"
      : leitura.estado === "falhou"
        ? "Não foi possível consultar"
        : indisponivel
          ? "Libere o pagamento pelo app"
          : !config?.credito && !config?.debito
            ? "Crédito e débito desligados"
            : `${config.credito && config.debito ? tipos : config.credito ? "Débito desligado" : "Crédito desligado"} · ${config.credito && config.parcelasMax > 1 ? `até ${config.parcelasMax}x` : "à vista"}`;

  return children(
    <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)] items-start gap-3">
      <dt className="flex items-center gap-2 text-sm font-bold text-white">
        <IconeDeAjustes icone={CreditCard} matiz="roxo" />
        {titulo}
      </dt>
      <dd className="pt-1 text-right text-xs leading-relaxed text-zinc-400">
        {detalhe}
      </dd>
    </div>,
    controles,
    leitura.estado,
    Boolean(config?.credito || config?.debito),
    confirmada === null ? null : confirmada.credito || confirmada.debito,
  );
}
