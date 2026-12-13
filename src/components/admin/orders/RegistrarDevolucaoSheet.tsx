// "Registrar devolução" na ficha do pedido pago na mão: o botão e a folha. A
// cliente voltou à loja com a peça; quem abre a devolução é a lojista, e o
// banco já a leva a "recebida" (migration 20261716000000). Concluir continua na
// devolução, onde sempre foi.
//
// NADA de regra de dinheiro aqui: itens disponíveis, prazos abertos e política
// vêm de `devolucao_elegibilidade`; o que a folha esconde é o espelho que a
// folha da cliente já usa (`src/lib/devolucao`), e o valor mostrado é o que o
// banco gravou. Quem decide, sempre, é o banco.

import { PerguntaDeDescarte } from "@/components/admin/atendimento/PerguntaDeDescarte";
import { FolhaInferior } from "@/components/admin/vitrines/FolhaInferior";
import { useRegistrarDevolucaoNaLoja } from "@/hooks/useRegistrarDevolucaoNaLoja";
import { useVoltarFechaAFolha } from "@/hooks/useVoltarFechaAFolha";
import { marcarOperacaoSensivel } from "@/lib/atualizacao/operacao-sensivel";
import {
  GRUPOS_DE_MOTIVO,
  avisoDasCategoriasSemTroca,
  ehStatusAberto,
  formatarReais,
  porqueMotivoIndisponivel,
  resolucoesPermitidas,
  rotuloMotivoNaLoja,
  rotuloResolucao,
  tipoPrevisto,
} from "@/lib/devolucao";
import {
  mensagemDaFalhaDoRegistroNaLoja,
  podeRegistrarDevolucaoNaLoja,
  registroPodeTerAcontecido,
} from "@/lib/devolucao-na-loja";
import { nomeTemConteudoVisivel } from "@/lib/nome-visivel";
import { rotuloDaVariacaoGuardada } from "@/lib/rotulo-da-variacao";
import { cn } from "@/lib/utils";
import type { Order } from "@/types";
import type {
  ElegibilidadeDevolucao,
  MotivoDevolucao,
  ResolucaoDevolucao,
  ResultadoSolicitacao,
  ResumoDevolucao,
} from "@/types/devolucao";
import { CheckCircle2, Minus, Plus, RotateCcw } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

const botaoSecundario =
  "min-h-11 rounded-xl border border-solid border-admin-border bg-white/5 px-4 text-sm font-medium text-zinc-200 transition-colors hover:bg-white/10 disabled:opacity-50";
const botaoPrincipal =
  "min-h-11 flex-1 rounded-xl border-0 bg-admin-gold px-4 text-sm font-bold text-zinc-950 disabled:opacity-40";
const tituloDaParte = "mb-2 text-sm font-semibold text-zinc-200";
const chip =
  "flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border border-solid border-admin-border px-3 text-sm text-zinc-200 has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-40";
// Marcado pelo estado, não por `has-[:checked]`: estas duas classes têm regra
// nos temas claros do painel.
const chipMarcado = "border-admin-gold bg-admin-gold/10";

interface Props {
  readonly order: Order;
  /** Devoluções já lidas pela ficha (`devolucoes_do_pedido`). */
  readonly devolucoes: readonly ResumoDevolucao[];
  readonly recarregarDevolucoes: () => void;
  readonly isOffline?: boolean;
  /** `false` com a ficha fora da tela: a folha não fica por cima das outras. */
  readonly active?: boolean;
  /** Cor/tamanho por variação, para pedido antigo sem o retrato na linha. */
  readonly variacoes?: Readonly<Record<string, string>>;
}

/** O botão e a folha. O pai monta com `key={order.id}`. */
export function RegistrarDevolucaoNaLoja(props: Props) {
  const { order, devolucoes, isOffline = false, active = true } = props;
  const [aberta, setAberta] = useState(false);
  // O estado `enviando` só vale no próximo render: dois toques rápidos
  // passariam os dois. O ref fecha a porta no mesmo instante.
  const emVoo = useRef(false);
  const pode = podeRegistrarDevolucaoNaLoja({
    status: order.status,
    paymentStatus: order.paymentStatus,
    paymentMethod: order.paymentMethod,
    gatewayPaymentId: order.gatewayPaymentId,
  });
  // O `fechar` da folha; `false` = ela fica (envio no ar ou pergunta).
  const sairDaFolha = useRef<() => boolean>(() => true);
  // Voltar do celular faz o mesmo que o X. O hook mora aqui, em quem continua
  // montado: só assim fechar pelo botão devolve a entrada do histórico (a folha
  // desmontada não devolveria).
  useVoltarFechaAFolha(
    active && aberta && pode,
    () => sairDaFolha.current(),
    true,
  );
  if (!pode) return null;
  // Com uma devolução em andamento o banco recusa outra: o card dela já está na
  // ficha. A folha aberta fica (é ela que mostra o "registrada").
  const emAndamento = devolucoes.some((d) => ehStatusAberto(d.status));
  if (emAndamento && !aberta) return null;
  return (
    <>
      {!emAndamento && (
        <button
          type="button"
          onClick={() => setAberta(true)}
          disabled={isOffline}
          className={cn(
            botaoSecundario,
            "flex w-full items-center justify-center gap-2",
          )}
        >
          <RotateCcw aria-hidden="true" className="size-4" />
          Registrar devolução
        </button>
      )}
      {aberta && (
        <RegistrarDevolucaoSheet
          {...props}
          emVoo={emVoo}
          sairDaFolha={sairDaFolha}
          aoFechar={() => setAberta(false)}
        />
      )}
    </>
  );
}

function RegistrarDevolucaoSheet({
  order,
  devolucoes,
  recarregarDevolucoes,
  isOffline = false,
  active = true,
  variacoes,
  emVoo,
  sairDaFolha,
  aoFechar,
}: Props & {
  /** Envio no ar: mora em quem continua montado, junto do Voltar. */
  readonly emVoo: { current: boolean };
  readonly sairDaFolha: { current: () => boolean };
  readonly aoFechar: () => void;
}) {
  const { conferirPedido, registrar } = useRegistrarDevolucaoNaLoja();
  const [pedidoNoBanco, setPedidoNoBanco] =
    useState<ElegibilidadeDevolucao | null>(null);
  const [falhaNaConferencia, setFalhaNaConferencia] = useState<string | null>(
    null,
  );
  const [quantidades, setQuantidades] = useState<ReadonlyMap<string, number>>(
    () => new Map(),
  );
  const [motivo, setMotivo] = useState<MotivoDevolucao | null>(null);
  const [detalhe, setDetalhe] = useState("");
  const [resolucao, setResolucao] = useState<ResolucaoDevolucao | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [registrada, setRegistrada] = useState<ResultadoSolicitacao | null>(
    null,
  );

  const conferir = useCallback(async () => {
    setFalhaNaConferencia(null);
    try {
      setPedidoNoBanco(await conferirPedido(order.id));
    } catch (e) {
      setFalhaNaConferencia(
        registroPodeTerAcontecido(e)
          ? "Não consegui conferir este pedido. Veja a internet e tente de novo."
          : mensagemDaFalhaDoRegistroNaLoja(e),
      );
    }
  }, [conferirPedido, order.id]);
  useEffect(() => {
    void conferir();
  }, [conferir]);

  const preenchido =
    !registrada && (quantidades.size > 0 || motivo !== null || detalhe !== "");
  useEffect(() => {
    if (!preenchido) return;
    return marcarOperacaoSensivel("devolucao-registrada-na-loja");
  }, [preenchido]);

  const [perguntando, setPerguntando] = useState(false);
  function fechar(): boolean {
    if (emVoo.current) return false;
    // Com a pergunta já na tela, Esc/véu/Voltar = "continuar preenchendo".
    // Preenchido, pergunta antes: um toque que escapa do "+" para o X ou o véu
    // não leva o que foi digitado.
    if (perguntando || preenchido) {
      setPerguntando(!perguntando);
      return false;
    }
    aoFechar();
    return true;
  }
  useEffect(() => {
    sairDaFolha.current = fechar;
  });

  const janelas = pedidoNoBanco?.janelas;
  const politica = pedidoNoBanco?.politica;
  const tipo = motivo && janelas ? tipoPrevisto(motivo, janelas) : null;
  const permitidas =
    janelas && politica ? resolucoesPermitidas(motivo, janelas, politica) : [];
  // Trocar de motivo pode tirar a opção já marcada: ela deixa de valer.
  const escolhida =
    resolucao && permitidas.includes(resolucao) ? resolucao : null;
  const itens = pedidoNoBanco?.itens.filter((i) => i.disponivel > 0) ?? [];
  const marcados = itens.flatMap((item) => {
    const quantidade = Math.min(
      quantidades.get(item.order_item_id) ?? 0,
      item.disponivel,
    );
    return quantidade > 0
      ? [{ order_item_id: item.order_item_id, quantidade }]
      : [];
  });
  const formulario = !registrada && pedidoNoBanco?.pode === true;
  // "Outro" sem explicação gravaria a devolução sem dizer o porquê.
  const faltaDetalhe = motivo === "outro" && !nomeTemConteudoVisivel(detalhe);
  const pronto =
    formulario &&
    marcados.length > 0 &&
    tipo !== null &&
    escolhida !== null &&
    !faltaDetalhe;

  async function confirmar(): Promise<void> {
    if (!pronto || !motivo || !escolhida || emVoo.current) return;
    emVoo.current = true;
    setEnviando(true);
    setErro(null);
    try {
      setRegistrada(
        await registrar(order.id, {
          itens: marcados,
          motivo,
          detalhe: detalhe.trim(),
          resolucao: escolhida,
        }),
      );
      recarregarDevolucoes();
    } catch (e) {
      setErro(mensagemDaFalhaDoRegistroNaLoja(e));
      // Sem resposta pode ter gravado: a ficha relê e mostra.
      if (registroPodeTerAcontecido(e)) recarregarDevolucoes();
    } finally {
      emVoo.current = false;
      setEnviando(false);
    }
  }

  function mudarQuantidade(id: string, quantidade: number): void {
    setQuantidades((atual) => {
      const proxima = new Map(atual);
      if (quantidade > 0) proxima.set(id, quantidade);
      else proxima.delete(id);
      return proxima;
    });
  }

  function nomeDoItem(id: string, nome: string | null): string {
    const linha = order.items.find((i) => i.id === id);
    const variacao = linha
      ? rotuloDaVariacaoGuardada(linha) ||
        (linha.variantId ? variacoes?.[linha.variantId] : "")
      : "";
    const produto = nome ?? linha?.name ?? "Produto";
    return variacao ? `${produto} (${variacao})` : produto;
  }

  const porQueDesligados =
    janelas && pedidoNoBanco
      ? [
          ...new Set(
            GRUPOS_DE_MOTIVO.flatMap((g) => g.motivos)
              .filter((m) => !tipoPrevisto(m, janelas))
              .map((m) => porqueMotivoIndisponivel(m, pedidoNoBanco.prazos)),
          ),
        ]
      : [];
  const semDefeitoViraTroca =
    !!janelas && !janelas.arrependimento && janelas.troca;
  const avisoDeCategorias = politica
    ? avisoDasCategoriasSemTroca(tipo, politica)
    : null;
  const valorNoBanco = devolucoes.find(
    (d) => d.id === registrada?.id,
  )?.valor_itens;

  return (
    <FolhaInferior
      aberta={active}
      titulo="Registrar devolução"
      sobretitulo={null}
      descricao="Use quando a peça já voltou para a loja."
      aoFechar={fechar}
      pergunta={
        perguntando && (
          <PerguntaDeDescarte
            titulo="Descartar o que foi preenchido?"
            rotuloDeContinuar="Continuar preenchendo"
            classeDeContinuar={cn(botaoPrincipal, "min-h-12 flex-none")}
            contraToqueDuplo
            aoContinuar={() => setPerguntando(false)}
            aoDescartar={aoFechar}
          />
        )
      }
      aviso={
        erro && (
          <p role="alert" className="text-sm text-red-400">
            {erro}
          </p>
        )
      }
      rodape={
        <>
          <button
            type="button"
            onClick={fechar}
            disabled={enviando}
            className={cn(botaoSecundario, !formulario && "flex-1")}
          >
            {formulario ? "Cancelar" : "Fechar"}
          </button>
          {formulario && (
            <button
              type="button"
              data-testid="confirmar-devolucao-na-loja"
              onClick={() => void confirmar()}
              disabled={!pronto || enviando || isOffline}
              className={botaoPrincipal}
            >
              {enviando ? "Registrando…" : "Registrar devolução"}
            </button>
          )}
        </>
      }
    >
      {registrada ? (
        <div role="status" className="space-y-3 py-4 text-sm text-zinc-300">
          <p className="flex items-center gap-2 text-base font-bold text-white">
            <CheckCircle2
              aria-hidden="true"
              className="size-5 text-emerald-400"
            />
            Devolução {registrada.protocolo} registrada
          </p>
          {valorNoBanco !== undefined && (
            <p>
              Valor dos itens:{" "}
              <span className="font-semibold tabular-nums text-white">
                {formatarReais(valorNoBanco)}
              </span>
            </p>
          )}
          <p>
            A peça consta como recebida. Falta concluir: feche esta janela e
            toque na devolução que aparece na ficha do pedido.
          </p>
        </div>
      ) : falhaNaConferencia ? (
        <div className="space-y-3 py-4">
          <p role="alert" className="text-sm text-red-400">
            {falhaNaConferencia}
          </p>
          <button
            type="button"
            onClick={() => void conferir()}
            className={botaoSecundario}
          >
            Tentar de novo
          </button>
        </div>
      ) : !pedidoNoBanco ? (
        <p role="status" className="py-4 text-sm text-zinc-400">
          Conferindo o pedido…
        </p>
      ) : !pedidoNoBanco.pode ? (
        <p role="status" className="py-4 text-sm text-zinc-300">
          {pedidoNoBanco.motivo_bloqueio ??
            "Este pedido não aceita devolução agora."}
        </p>
      ) : (
        <fieldset
          disabled={enviando}
          className="m-0 min-w-0 space-y-5 border-0 p-0 pt-2"
        >
          <section>
            <h3 className={tituloDaParte}>O que voltou?</h3>
            <ul className="m-0 list-none space-y-2 p-0">
              {itens.map((item) => {
                const nome = nomeDoItem(item.order_item_id, item.product_name);
                const qtd = quantidades.get(item.order_item_id) ?? 0;
                return (
                  <li
                    key={item.order_item_id}
                    className="flex items-center gap-3 rounded-xl border border-solid border-admin-border p-3"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="break-words text-sm text-zinc-100">
                        {nome}
                      </p>
                      <p className="text-xs text-zinc-500">
                        Até {item.disponivel}
                      </p>
                    </div>
                    <button
                      type="button"
                      aria-label={`Devolver menos uma: ${nome}`}
                      onClick={() =>
                        mudarQuantidade(item.order_item_id, qtd - 1)
                      }
                      disabled={qtd <= 0}
                      className={cn(botaoSecundario, "w-11 shrink-0 px-0")}
                    >
                      <Minus aria-hidden="true" className="mx-auto size-4" />
                    </button>
                    <span className="w-6 text-center text-base font-bold tabular-nums">
                      {qtd}
                    </span>
                    <button
                      type="button"
                      aria-label={`Devolver mais uma: ${nome}`}
                      onClick={() =>
                        mudarQuantidade(item.order_item_id, qtd + 1)
                      }
                      disabled={qtd >= item.disponivel}
                      className={cn(botaoSecundario, "w-11 shrink-0 px-0")}
                    >
                      <Plus aria-hidden="true" className="mx-auto size-4" />
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>

          <section>
            <h3 className={tituloDaParte}>Por que voltou?</h3>
            {semDefeitoViraTroca && (
              <p className="mb-3 rounded-xl border border-solid border-amber-500/40 px-3 py-2 text-xs leading-relaxed text-amber-300">
                Sem defeito no produto, esta devolução entra como troca, mesmo
                que a cliente diga que desistiu: o reembolso não é aceito. Com
                defeito, é.
              </p>
            )}
            <div
              role="radiogroup"
              aria-label="Motivo"
              className="flex flex-wrap gap-2"
            >
              {GRUPOS_DE_MOTIVO.flatMap((g) => g.motivos).map((m) => (
                <label
                  key={m}
                  className={cn(chip, motivo === m && chipMarcado)}
                >
                  <input
                    type="radio"
                    name="motivo"
                    value={m}
                    checked={motivo === m}
                    disabled={!janelas || !tipoPrevisto(m, janelas)}
                    onChange={() => setMotivo(m)}
                  />
                  {rotuloMotivoNaLoja(m)}
                </label>
              ))}
            </div>
            {porQueDesligados.map((frase) => (
              <p key={frase} className="mt-2 text-xs text-zinc-500">
                {frase}
              </p>
            ))}
            <label className="mt-3 block text-xs text-zinc-400">
              {motivo === "outro"
                ? "Detalhe (obrigatório)"
                : "Detalhe (se quiser)"}
              <textarea
                value={detalhe}
                maxLength={1000}
                rows={2}
                onChange={(e) => setDetalhe(e.target.value)}
                className="mt-1 block w-full rounded-xl border border-solid border-admin-border bg-zinc-900 p-3 text-base text-white"
              />
            </label>
            {faltaDetalhe && (
              <p className="mt-2 text-xs text-amber-300">
                Escreva em poucas palavras por que a peça voltou.
              </p>
            )}
          </section>

          <section>
            <h3 className={tituloDaParte}>Como resolver?</h3>
            {permitidas.length === 0 ? (
              <p className="text-xs text-zinc-500">
                Escolha o motivo para ver as opções.
              </p>
            ) : (
              <div
                role="radiogroup"
                aria-label="Como resolver"
                className="flex flex-wrap gap-2"
              >
                {permitidas.map((r) => (
                  <label
                    key={r}
                    className={cn(chip, escolhida === r && chipMarcado)}
                  >
                    <input
                      type="radio"
                      name="resolucao"
                      value={r}
                      checked={escolhida === r}
                      onChange={() => setResolucao(r)}
                    />
                    {rotuloResolucao(r)}
                  </label>
                ))}
              </div>
            )}
            {avisoDeCategorias && (
              <p className="mt-2 text-xs text-amber-300">{avisoDeCategorias}</p>
            )}
          </section>
        </fieldset>
      )}
    </FolhaInferior>
  );
}
