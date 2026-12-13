import { MiniaturaDoItemDevolvido } from "@/components/devolucao/MiniaturaDoItemDevolvido";
import { IconeWhatsapp } from "@/components/icons/IconeWhatsapp";
import {
  ChevronLeft,
  ChevronRight,
  Copy,
  Loader2,
  RefreshCw,
  X,
} from "lucide-react";
import { type ReactNode, useCallback, useMemo, useState } from "react";
import { toast } from "sonner";

import { clearAnalyticsCache } from "@/hooks/useAnalytics";
import { useDevolucaoAdmin } from "@/hooks/useDevolucoesAdmin";
import { useItensDaDevolucaoQueEsperamTamanho } from "@/hooks/usePecasSemTamanho";
import { useItensDeProdutoExcluido } from "@/hooks/useProdutosExcluidosDaDevolucao";
import { useRotulosDasVariacoes } from "@/hooks/useRotulosDasVariacoes";
import { copiarParaClipboard } from "@/lib/copiar-para-clipboard";
import { formatarDataHoraBrasilia } from "@/lib/data-da-loja";
import {
  TEXTO_ITEM_DE_PRODUTO_EXCLUIDO,
  foiDesfeitaPelaLoja,
  formatarDia,
  formatarReais,
  notaDoEventoParaLoja,
  pedidoDentroDoPrazo,
  rotuloAtor,
  rotuloCondicao,
  rotuloMetodoNaLoja,
  rotuloModalidade,
  rotuloMotivoNaLoja,
  rotuloResolucao,
  rotuloStatus,
} from "@/lib/devolucao";
import { linkDeRastreio } from "@/lib/link-de-rastreio";
import { numeroDoPedido } from "@/lib/numero-do-pedido";
import {
  TEXTO_ITEM_ESPERANDO_TAMANHO,
  itemEsperaTamanho,
} from "@/lib/pecas-sem-tamanho";
import { cn } from "@/lib/utils";
import { linkWhatsappDoCliente } from "@/lib/whatsapp-do-cliente";
import type { ItemDevolvido, ResolucaoDevolucao } from "@/types/devolucao";

import {
  AcoesDaDevolucao,
  BOTAO_SECUNDARIO,
  pagoPeloApp,
} from "./AcoesDaDevolucao";
import { ReembolsoDaDevolucao } from "./ReembolsoDaDevolucao";
import { SeloDoStatus, SeloDoTipo } from "./SelosDaDevolucao";

const SECAO =
  "admin-glass space-y-3 rounded-2xl border border-admin-border p-4 shadow-2xl sm:p-6";
const TITULO_SECAO =
  "text-[11px] font-black uppercase tracking-[0.2em] text-zinc-500";

function Linha({
  rotulo,
  children,
}: Readonly<{ rotulo: string; children: ReactNode }>) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-x-3 text-xs">
      <dt className="shrink-0 text-zinc-500">{rotulo}</dt>
      <dd className="min-w-0 grow basis-32 text-right font-semibold text-zinc-200 [overflow-wrap:anywhere]">
        {children}
      </dd>
    </div>
  );
}

/**
 * Uma foto que o cliente mandou. Se o aparelho não consegue abrir a imagem
 * (arquivo estragado, formato que o navegador não lê), o quadrado diz isso em
 * vez de mostrar o ícone de imagem quebrada. O link continua: dá para tentar
 * abrir ou baixar o arquivo por fora.
 */
function FotoDoCliente({
  url,
  numero,
}: Readonly<{ url: string; numero: number }>) {
  const [naoAbriu, setNaoAbriu] = useState(false);
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      className="block aspect-square overflow-hidden rounded-xl border border-admin-border bg-zinc-900"
    >
      {naoAbriu ? (
        <span className="flex size-full items-center justify-center p-2 text-center text-[11px] text-zinc-500">
          Não foi possível abrir esta foto
        </span>
      ) : (
        <img
          src={url}
          alt={`Foto ${numero} enviada pelo cliente`}
          className="size-full object-cover"
          onError={() => setNaoAbriu(true)}
        />
      )}
    </a>
  );
}

/**
 * A ficha de UMA devolução no painel: o que o cliente pediu, as fotos (URL
 * assinada de 10 min — o bucket é privado), a trilha de eventos e o
 * próximo passo. No celular ocupa a tela inteira (folha); a partir de
 * 1024px é o painel da direita, ao lado da lista.
 */
export function DetalheDaDevolucao({
  id,
  onFechar,
  onMudou,
  onSujoMudou,
  onAbrirPedido,
}: Readonly<{
  id: string;
  onFechar: () => void;
  onMudou: () => void;
  onSujoMudou: (sujo: boolean) => void;
  onAbrirPedido: (orderId: string) => void;
}>) {
  const ficha = useDevolucaoAdmin(id, onMudou);
  const { detalhe, fotos, carregando, erro } = ficha;
  const naoEncontrada = Boolean(ficha.naoEncontrada);
  const aoSujar = useCallback((s: boolean) => onSujoMudou(s), [onSujoMudou]);
  const [resolucaoEmConclusao, setResolucaoEmConclusao] = useState<{
    id: string;
    valor: ResolucaoDevolucao;
  } | null>(null);
  const detalheId = detalhe?.id ?? null;
  const aoMudarResolucao = useCallback(
    (valor: ResolucaoDevolucao | null) => {
      setResolucaoEmConclusao(
        valor && detalheId ? { id: detalheId, valor } : null,
      );
    },
    [detalheId],
  );
  // Qual cor/tamanho cada linha devolvida é (duas linhas do mesmo produto não
  // podem aparecer idênticas): o item só guarda o id da variação.
  const itensDaFicha = detalhe?.itens;
  const itensParaRotular = useMemo(
    () =>
      itensDaFicha?.map((item) => ({
        id: item.order_item_id ?? undefined,
        variantId: item.variant_id ?? undefined,
      })),
    [itensDaFicha],
  );
  const rotulosDasVariacoes = useRotulosDasVariacoes(itensParaRotular, true);
  // A peça que voltou e não foi ao estoque espera a lojista escolher o
  // tamanho: vendida sem tamanho de produto que hoje tem tamanho ligado
  // (20261642000000), ou de um tamanho que estava desligado (20261653000000).
  // O banco diz QUAIS itens, pelo que gravou na conclusão (não pelo que a
  // variação é hoje). Só pergunta quando algum item voltou.
  const reestocados = (itensDaFicha ?? [])
    .filter((i) => i.reestocado_em != null)
    .map((i) => `${i.id}:${i.reestocado_em}`)
    .join(",");
  const pecasQueEsperam = useItensDaDevolucaoQueEsperamTamanho(
    reestocados ? detalhe?.order_id : undefined,
    reestocados,
  );
  const esperaTamanho = useCallback(
    (item: ItemDevolvido) => itemEsperaTamanho(item, pecasQueEsperam),
    [pecasQueEsperam],
  );
  // A peça de produto que JÁ estava excluído na volta não foi ao estoque
  // (20261659000000): o carimbo da volta é gravado, o estoque não.
  const deProdutoExcluido = useItensDeProdutoExcluido(itensDaFicha);

  const whatsapp = linkWhatsappDoCliente(detalhe?.pedido?.whatsapp);
  const assuntoWhatsapp = detalhe?.tipo === "troca" ? "troca" : "devolução";
  const textoWhatsapp = detalhe
    ? `Olá! Sobre a sua ${assuntoWhatsapp} ${detalhe.protocolo}:`
    : "";
  const linkWhatsapp = whatsapp
    ? `${whatsapp}?text=${encodeURIComponent(textoWhatsapp)}`
    : null;
  const dentroDoPrazo = detalhe?.prazo_ate
    ? pedidoDentroDoPrazo(detalhe.created_at, detalhe.prazo_ate)
    : null;

  async function copiar(valor: string) {
    const ok = await copiarParaClipboard(valor);
    if (ok) toast.success("Copiado!");
    else toast.error("Não foi possível copiar.");
  }

  return (
    <div
      className="flex h-full min-h-0 flex-col"
      data-testid="detalhe-devolucao"
    >
      <div
        data-devolucoes-ficha-cabecalho=""
        className="flex shrink-0 items-center gap-2 border-b border-admin-border bg-admin-bg/95 px-3 pb-3 pt-[calc(0.75rem+env(safe-area-inset-top,0px))] backdrop-blur-md lg:rounded-t-2xl lg:pt-3"
      >
        <button
          type="button"
          onClick={onFechar}
          aria-label="Fechar devolução"
          data-fechar-ficha=""
          className="flex size-11 shrink-0 items-center justify-center rounded-xl border border-solid border-admin-border bg-admin-surface text-zinc-300 hover:text-white active:scale-95"
        >
          <ChevronLeft className="size-4 lg:hidden" />
          <X className="hidden size-4 lg:block" />
        </button>
        <div className="min-w-0 flex-1">
          <h2
            data-devolucoes-protocolo=""
            className="truncate font-mono text-sm font-black tracking-wide text-white"
          >
            {detalhe?.protocolo ?? "Devolução"}
          </h2>
          {detalhe && (
            <div className="mt-0.5 flex flex-wrap gap-1">
              <SeloDoStatus
                status={detalhe.status}
                desfeita={foiDesfeitaPelaLoja(detalhe)}
              />
              <SeloDoTipo tipo={detalhe.tipo} />
            </div>
          )}
        </div>
        <button
          type="button"
          onClick={() => void ficha.recarregar()}
          aria-label="Atualizar devolução"
          className="flex size-11 shrink-0 items-center justify-center rounded-xl border border-solid border-admin-border bg-admin-surface text-zinc-400 hover:text-white active:scale-95"
        >
          <RefreshCw className={cn("size-4", carregando && "animate-spin")} />
        </button>
      </div>

      <div
        data-devolucoes-ficha-corpo=""
        className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain p-3 pb-[calc(2rem+var(--safe-area-bottom-fixed,env(safe-area-inset-bottom,0px)))] sm:p-4 lg:space-y-0"
      >
        {!detalhe && carregando && (
          <div
            role="status"
            className="flex items-center justify-center gap-2 py-16 text-xs font-bold text-zinc-500"
          >
            <Loader2 className="size-4 animate-spin" />
            Carregando devolução…
          </div>
        )}

        {!detalhe && naoEncontrada && (
          <div data-devolucoes-secao="nao-encontrada" className={SECAO}>
            <p className="text-xs font-bold text-zinc-200">
              Devolução não encontrada
            </p>
          </div>
        )}

        {!detalhe && !naoEncontrada && erro && (
          <div data-devolucoes-secao="erro" className={SECAO}>
            <p className="text-xs font-bold text-red-300">
              Não consegui carregar esta devolução.
            </p>
            <button
              type="button"
              onClick={() => void ficha.recarregar()}
              className={BOTAO_SECUNDARIO}
            >
              Tentar de novo
            </button>
          </div>
        )}

        {detalhe && (
          <>
            <AcoesDaDevolucao
              key={`${detalhe.id}:${detalhe.status}`}
              ficha={ficha}
              detalhe={detalhe}
              onSujoMudou={aoSujar}
              onResolucaoMudou={aoMudarResolucao}
              esperaTamanho={esperaTamanho}
            />

            <ReembolsoDaDevolucao
              detalhe={detalhe}
              aoMudar={() => {
                clearAnalyticsCache();
                void ficha.recarregar();
                onMudou();
              }}
            />

            {detalhe.status === "concluida" && detalhe.reembolso_manual && (
              <p className="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs font-bold leading-relaxed text-amber-200">
                Reembolso manual de{" "}
                {formatarReais(detalhe.valor_reembolso ?? 0)}.{" "}
                {detalhe.eventos.some(
                  (evento) =>
                    evento.ator === "loja" &&
                    evento.de_status === "concluida" &&
                    evento.para_status === "concluida" &&
                    evento.nota?.startsWith(
                      "Reembolso resolvido manualmente (fora do app)",
                    ),
                )
                  ? "Você registrou que já devolveu este valor por fora. Não pague novamente."
                  : pagoPeloApp(detalhe)
                    ? "O reembolso não saiu pelo Mercado Pago — combine a devolução com o cliente, em mãos ou por PIX."
                    : "Este pedido não foi pago pelo app — devolva ao cliente em mãos ou por PIX."}
              </p>
            )}

            <section data-devolucoes-secao="pedido" className={SECAO}>
              <h3 className={TITULO_SECAO}>Pedido do cliente</h3>
              <dl className="space-y-1.5">
                <Linha rotulo="Cliente">
                  {(detalhe.pedido?.customer_name ?? "").trim() || "—"}
                </Linha>
                <Linha rotulo="Motivo">
                  {rotuloMotivoNaLoja(detalhe.motivo)}
                </Linha>
                <Linha rotulo="Quer">
                  {rotuloResolucao(detalhe.resolucao_desejada)}
                </Linha>
                <Linha rotulo="Devolve por">
                  {rotuloMetodoNaLoja(detalhe.metodo_retorno)} ·{" "}
                  {rotuloModalidade(detalhe.modalidade)}
                </Linha>
                <Linha rotulo="Pedido em">
                  {formatarDataHoraBrasilia(detalhe.created_at)}
                </Linha>
                {detalhe.prazo_ate && (
                  // `prazo_ate` é o limite para o CLIENTE pedir; na troca ele vem
                  // da política da loja, não da lei.
                  <Linha
                    rotulo={
                      detalhe.tipo === "troca"
                        ? "Prazo da política da loja"
                        : "Prazo legal"
                    }
                  >
                    <span className="tabular-nums">
                      {formatarDia(detalhe.prazo_ate)}
                      {dentroDoPrazo !== null &&
                        ` · pedido feito ${dentroDoPrazo ? "dentro do" : "depois do"} prazo`}
                    </span>
                  </Linha>
                )}
              </dl>
              {detalhe.detalhe && (
                <p className="whitespace-pre-line break-words rounded-xl bg-zinc-950/60 p-3 text-xs leading-relaxed text-zinc-300">
                  “{detalhe.detalhe}”
                </p>
              )}
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => onAbrirPedido(detalhe.order_id)}
                  className={BOTAO_SECUNDARIO}
                >
                  Pedido #{numeroDoPedido(detalhe.order_id)}
                  <ChevronRight aria-hidden="true" className="size-4" />
                </button>
                {linkWhatsapp && (
                  <a
                    href={linkWhatsapp}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={cn(BOTAO_SECUNDARIO, "text-emerald-300")}
                  >
                    <IconeWhatsapp className="size-4" />
                    WhatsApp
                  </a>
                )}
              </div>
            </section>

            <section data-devolucoes-secao="itens" className={SECAO}>
              <h3 className={TITULO_SECAO}>Itens</h3>
              <ul className="space-y-2">
                {detalhe.itens.map((item) => (
                  <li key={item.id} className="flex items-center gap-3">
                    <div className="size-12 shrink-0 overflow-hidden rounded-xl border border-admin-border bg-zinc-900">
                      {item.image_url && (
                        <MiniaturaDoItemDevolvido
                          key={item.image_url}
                          url={item.image_url}
                          className="size-full object-cover"
                        />
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-bold text-white">
                        {item.product_name || "Produto"}
                      </p>
                      {item.variant_id &&
                        rotulosDasVariacoes[
                          item.order_item_id || item.variant_id
                        ] && (
                          <p
                            data-testid="variacao-do-item-devolvido"
                            className="break-words text-[11px] text-zinc-300"
                          >
                            {
                              rotulosDasVariacoes[
                                item.order_item_id || item.variant_id
                              ]
                            }
                          </p>
                        )}
                      <p className="text-[11px] tabular-nums text-zinc-400">
                        {item.quantidade} × {formatarReais(item.valor_unitario)}{" "}
                        un.
                        {item.condicao && ` · ${rotuloCondicao(item.condicao)}`}
                        {item.reestocado_em &&
                          (deProdutoExcluido(item)
                            ? ` · ${TEXTO_ITEM_DE_PRODUTO_EXCLUIDO}`
                            : esperaTamanho(item)
                              ? ` · ${TEXTO_ITEM_ESPERANDO_TAMANHO}`
                              : " · voltou ao estoque")}
                      </p>
                      {item.ja_pedido_e_nao_veio && (
                        <p
                          data-testid="item-ja-pedido-e-nao-veio"
                          className="text-[11px] font-semibold text-amber-200"
                        >
                          Este item já foi pedido antes e não veio.
                        </p>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
              <dl className="space-y-1.5 border-t border-admin-border pt-3">
                <Linha rotulo="Itens">
                  <span className="tabular-nums">
                    {formatarReais(detalhe.valor_itens)}
                  </span>
                </Linha>
                {(detalhe.resolucao_final ??
                  (resolucaoEmConclusao?.id === detalhe.id
                    ? resolucaoEmConclusao.valor
                    : null) ??
                  detalhe.resolucao_desejada) === "reembolso" &&
                  detalhe.valor_frete_ida > 0 && (
                    <Linha rotulo="Frete de ida">
                      <span className="tabular-nums">
                        {formatarReais(detalhe.valor_frete_ida)}
                      </span>
                    </Linha>
                  )}
                {detalhe.valor_reembolso !== null && (
                  <Linha rotulo="Reembolso">
                    <span className="tabular-nums text-admin-gold">
                      {formatarReais(detalhe.valor_reembolso)}
                      {detalhe.reembolso_manual
                        ? " (manual)"
                        : " (Mercado Pago)"}
                    </span>
                  </Linha>
                )}
                {detalhe.resolucao_final && (
                  <Linha rotulo="Resolvido com">
                    {rotuloResolucao(detalhe.resolucao_final)}
                  </Linha>
                )}
              </dl>
            </section>

            {detalhe.fotos.length > 0 && (
              <section data-devolucoes-secao="fotos" className={SECAO}>
                <h3 className={TITULO_SECAO}>
                  Fotos do cliente ({detalhe.fotos.length})
                </h3>
                <div className="grid grid-cols-3 gap-2">
                  {detalhe.fotos.map((caminho, indice) => {
                    const url = fotos.get(caminho);
                    return url ? (
                      <FotoDoCliente
                        key={`${caminho}|${url}`}
                        url={url}
                        numero={indice + 1}
                      />
                    ) : (
                      <div
                        key={caminho}
                        className="flex aspect-square items-center justify-center rounded-xl border border-admin-border bg-zinc-900 p-2 text-center text-[11px] text-zinc-500"
                      >
                        {fotos.has(caminho)
                          ? "Foto indisponível"
                          : "Carregando…"}
                      </div>
                    );
                  })}
                </div>
              </section>
            )}

            {(detalhe.codigo_postagem ||
              detalhe.codigo_rastreio ||
              detalhe.coleta_em ||
              detalhe.mensagem_loja ||
              detalhe.observacao_inspecao) && (
              <section data-devolucoes-secao="logistica" className={SECAO}>
                <h3 className={TITULO_SECAO}>Logística e mensagens</h3>
                <dl className="space-y-1.5">
                  {detalhe.codigo_postagem && (
                    <Linha rotulo="Código de postagem">
                      <button
                        type="button"
                        onClick={() =>
                          void copiar(detalhe.codigo_postagem ?? "")
                        }
                        className="inline-flex min-h-11 items-center gap-1.5 font-mono"
                      >
                        {detalhe.codigo_postagem}
                        <Copy className="size-3 text-zinc-500" />
                      </button>
                    </Linha>
                  )}
                  {detalhe.etiqueta_url && (
                    <Linha rotulo="Etiqueta">
                      <a
                        href={detalhe.etiqueta_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-admin-gold underline-offset-2 hover:underline"
                      >
                        Abrir
                      </a>
                    </Linha>
                  )}
                  {linkDeRastreio(detalhe.codigo_rastreio ?? "") && (
                    <Linha rotulo="Rastreio">
                      <a
                        href={linkDeRastreio(detalhe.codigo_rastreio ?? "")}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-mono text-admin-gold underline-offset-2 hover:underline"
                      >
                        {detalhe.codigo_rastreio}
                      </a>
                    </Linha>
                  )}
                  {detalhe.coleta_em && (
                    <Linha rotulo="Coleta">
                      {formatarDataHoraBrasilia(detalhe.coleta_em)}
                    </Linha>
                  )}
                </dl>
                {detalhe.mensagem_loja && (
                  <div className="rounded-xl bg-zinc-950/60 p-3">
                    <p className={TITULO_SECAO}>Sua mensagem ao cliente</p>
                    <p className="mt-1 whitespace-pre-line break-words text-xs leading-relaxed text-zinc-300">
                      {detalhe.mensagem_loja}
                    </p>
                  </div>
                )}
                {detalhe.observacao_inspecao && (
                  <div className="rounded-xl bg-zinc-950/60 p-3">
                    <p className={TITULO_SECAO}>Inspeção</p>
                    <p className="mt-1 whitespace-pre-line break-words text-xs leading-relaxed text-zinc-300">
                      {detalhe.observacao_inspecao}
                    </p>
                  </div>
                )}
              </section>
            )}

            <section data-devolucoes-secao="historico" className={SECAO}>
              <h3 className={TITULO_SECAO}>Histórico</h3>
              <ol className="space-y-3 border-l border-admin-border pl-4">
                {detalhe.eventos.map((evento) => {
                  const nota = notaDoEventoParaLoja(evento);
                  return (
                    <li key={evento.id} className="relative">
                      <span className="absolute left-[-21px] top-1 size-2.5 rounded-full border border-admin-gold/60 bg-zinc-950" />
                      <p className="text-xs font-bold text-white">
                        {rotuloStatus(evento.para_status)}
                        <span className="font-normal text-zinc-500">
                          {" "}
                          · {rotuloAtor(evento.ator)} ·{" "}
                          <span className="tabular-nums">
                            {formatarDataHoraBrasilia(evento.created_at)}
                          </span>
                        </span>
                      </p>
                      {nota !== null && (
                        <p className="mt-0.5 whitespace-pre-line break-words text-[11px] leading-relaxed text-zinc-400">
                          {nota}
                        </p>
                      )}
                    </li>
                  );
                })}
              </ol>
            </section>
          </>
        )}
      </div>
    </div>
  );
}
