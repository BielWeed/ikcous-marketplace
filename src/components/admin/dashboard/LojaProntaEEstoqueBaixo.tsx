import { IconeWhatsapp } from "@/components/icons/IconeWhatsapp";
import type { DashboardStats } from "@/hooks/useAnalytics";
import type { FormaDePagamentoNaEntrega } from "@/lib/formas-de-pagamento-na-entrega";
import { modoDaEntregaNaCidade } from "@/lib/guarda-de-frete";
import {
  type ChaveDosSeisPassos,
  type ConfigDosSeisPassos,
  type PassoDaLoja,
  type ProdutoDoPrimeiroPasso,
  avisoDaFaixaDeCep,
  contagemDosPassos,
  entradaDosSeisPassos,
  estadoDaEntrega,
  proximoPasso,
  seisPassosDaLojaPronta,
} from "@/lib/loja-pronta";
import type {
  ChaveDoRecomendado,
  PassoRecomendado,
} from "@/lib/passos-recomendados";
import { classeDoTexto } from "@/lib/tons-de-estado";
import type { View } from "@/types";
import {
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CircleDashed,
  Mail,
  MapPin,
  Package,
  Store,
  Truck,
  Wallet,
} from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import {
  BOTAO_INICIO,
  CARTAO_INICIO,
  FalhaDoInicio,
  LINHA_INICIO,
  TileDoInicio,
} from "../inicio/visualDoInicio";

/** Checklist e estoque do Início, sem novas leituras de dados.
 * A prontidão continua nas funções de loja-pronta; a apresentação completa
 * deixa reabrir os seis passos e recolhe a lista ao concluir o cadastro.
 * O modo de boas-vindas reaproveita o mesmo próximo passo e seu destino.
 *
 * No modo completo são LINHAS (um fragmento): "Loja pronta" e o estoque baixo
 * moram dentro do cartão "Sua loja" do Início, que desenha o cartão e o título.
 */

type ProdutoMinimo = ProdutoDoPrimeiroPasso;

interface LojaProntaEEstoqueBaixoProps {
  readonly somenteBoasVindas?: boolean;
  /** `stats` do painel (estoque baixo). `null`/ausente = "não sei" (nunca 0). */
  readonly stats: Pick<DashboardStats, "inventoryAlerts"> | null;
  /** Só o que os seis passos leem da config da loja (StoreContext). */
  readonly config: ConfigDosSeisPassos;
  /** Flag de pagamento online do build (mesma fonte de AdminSettingsView). */
  readonly ligado: boolean;
  /** Chave pública do Mercado Pago presente no deploy. */
  readonly chaveOk: boolean;
  /** `config.formasPagamentoEntrega`: o que a loja aceita receber na entrega. */
  readonly formasNaEntrega: readonly FormaDePagamentoNaEntrega[];
  /** Catálogo da loja — só o campo que este bloco precisa. */
  readonly produtos: readonly ProdutoMinimo[];
  /** A config da loja (CEP, flags) ainda não terminou de carregar. */
  readonly configCarregando: boolean;
  /** A lista de produtos ainda não terminou de carregar. */
  readonly produtosCarregando: boolean;
  /**
   * A busca de `stats` (RPC de analytics) ainda está em andamento — ainda
   * não é falha, é "não sei ainda". Sem isso, o card de estoque confundia
   * "ainda estou buscando" com "busquei e não consegui": em toda abertura do
   * Início sem cache, `stats` nasce `null` e a busca só começa depois de
   * um atraso proposital, então o lojista lia o alarme de falha antes de a
   * busca sequer ter começado. Número em mãos sempre ganha do carregando.
   */
  readonly estoqueCarregando?: boolean;
  /**
   * Passos RECOMENDADOS ainda pendentes (e-mail, pagamento pelo app,
   * transportadora — `pendentesRecomendados`). Não entram na conta "N de 6" e
   * não bloqueiam nada: viram linhas com atalho para o ajuste. Ausente = nada.
   */
  readonly recomendados?: readonly PassoRecomendado[];
  readonly onNavigate: (view: View, id?: string) => void;
  /** Tenta buscar `stats` de novo (Início em estado "não sei"). */
  readonly onTentarDeNovo: () => void;
  /**
   * "Está certo" de um passo que só espera a lojista confirmar o que veio de
   * fábrica (`PassoDaLoja.aConfirmar`). Devolve se gravou. Ausente = o cartão
   * só oferece "Mudar".
   */
  readonly onConfirmar?: (
    chave: Extract<ChaveDosSeisPassos, "recebe" | "entrega">,
  ) => Promise<boolean>;
  /**
   * A faixa do topo do Início pediu os seis passos: cada número novo (> 0) abre
   * a lista e leva a tela até ela.
   */
  readonly abrirListaGatilho?: number;
}

/** Ícone de cada passo — a função pura não conhece React. */
const ICONE_DO_PASSO: Record<
  ChaveDosSeisPassos,
  typeof Wallet | typeof IconeWhatsapp
> = {
  marca: Store,
  endereco: MapPin,
  whatsapp: IconeWhatsapp,
  recebe: Wallet,
  entrega: Truck,
  produto: Package,
};

const NOME_DA_FORMA_NA_ENTREGA = new Map<FormaDePagamentoNaEntrega, string>([
  ["pix", "Pix"],
  ["card", "Cartão"],
  ["cash", "Dinheiro"],
]);

/** Ícone de cada passo recomendado. */
const ICONE_DO_RECOMENDADO: Record<ChaveDoRecomendado, typeof Wallet> = {
  email: Mail,
  pagamentoApp: Wallet,
  transportadora: Truck,
};

export function LojaProntaEEstoqueBaixo({
  stats,
  config,
  ligado,
  chaveOk,
  formasNaEntrega,
  produtos,
  configCarregando,
  produtosCarregando,
  estoqueCarregando = false,
  recomendados = [],
  onNavigate,
  onTentarDeNovo,
  somenteBoasVindas = false,
  onConfirmar,
  abrirListaGatilho = 0,
}: LojaProntaEEstoqueBaixoProps) {
  const abrirPasso = (passo: PassoDaLoja) =>
    passo.chave === "recebe"
      ? onNavigate(passo.destino, "pagamentos")
      : onNavigate(passo.destino);
  const idDaLista = useId();
  const [listaAberta, setListaAberta] = useState(false);
  const titulo = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (abrirListaGatilho === 0) return;
    setListaAberta(true);
    titulo.current?.focus({ preventScroll: true });
    titulo.current?.scrollIntoView?.({ block: "start" });
  }, [abrirListaGatilho]);
  // O passo cuja confirmação está indo ao banco: "Está certo" fica travado até
  // a resposta (dois toques não mandam duas gravações).
  const [confirmando, setConfirmando] = useState<ChaveDosSeisPassos | null>(
    null,
  );
  const confirmar = async (passo: PassoDaLoja) => {
    if (!onConfirmar || confirmando) return;
    if (passo.chave !== "recebe" && passo.chave !== "entrega") return;
    setConfirmando(passo.chave);
    try {
      await onConfirmar(passo.chave);
    } finally {
      setConfirmando(null);
    }
  };
  /** O que vale hoje + "Está certo" e "Mudar" (o mesmo destino do passo). */
  const confirmacaoDoPasso = (passo: PassoDaLoja) => (
    <div className="space-y-2">
      <p className="text-sm leading-relaxed text-zinc-300">
        {passo.aConfirmar}
      </p>
      {passo.enquantoNaoConfirmar ? (
        <p className="text-sm leading-relaxed text-zinc-400">
          {passo.enquantoNaoConfirmar}
        </p>
      ) : null}
      {onConfirmar ? (
        <button
          type="button"
          onClick={() => void confirmar(passo)}
          disabled={confirmando !== null}
          className={BOTAO_INICIO}
        >
          <CheckCircle2 className="size-4 shrink-0" aria-hidden="true" />
          Está certo
        </button>
      ) : null}
      <button
        type="button"
        onClick={() => abrirPasso(passo)}
        className="min-h-11 font-semibold text-admin-gold underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-admin-gold"
      >
        Mudar
      </button>
    </div>
  );

  // `typeof … === "number"` + `Number.isFinite`, nunca `??`/`||`: "não sei"
  // (stats nulo, ou inventoryAlerts que não veio como número) tem de virar
  // texto explícito, nunca o número 0.
  const numeroDeAlertasValido =
    typeof stats?.inventoryAlerts === "number" &&
    Number.isFinite(stats.inventoryAlerts);

  // Número em mãos ganha do carregando: se a busca terminou com um número
  // válido, mostra o número mesmo que `estoqueCarregando` ainda esteja true
  // (ex.: um refresh em segundo plano com o número anterior em cache).
  const estoqueEstaCarregando = estoqueCarregando && !numeroDeAlertasValido;

  const passos = seisPassosDaLojaPronta(
    entradaDosSeisPassos(config, {
      pixOk: ligado && chaveOk,
      formasNaEntrega,
      produtos,
      configCarregando,
      produtosCarregando,
      entrega: estadoDaEntrega(config, configCarregando),
    }),
  );
  const { feitos, total } = contagemDosPassos(passos);
  const proximo = proximoPasso(passos);
  const conferindo = passos.some((passo) => passo.estado === "carregando");
  const lojaPronta = feitos === total;
  useEffect(() => {
    if (lojaPronta) setListaAberta(false);
  }, [lojaPronta]);
  // O texto do aviso amarelo. Desde 15/10/2026 o MESMO aviso também deixa o
  // passo "entrega" pendente (`estadoDaEntrega`), então ele nunca convive com
  // "Loja pronta"; aqui ele só detalha o que o passo pede e leva ao Frete.
  const avisoDaFaixa =
    configCarregando || modoDaEntregaNaCidade(config) === "so_retiro"
      ? null
      : avisoDaFaixaDeCep(config);

  if (somenteBoasVindas) {
    if (conferindo || lojaPronta || !proximo) return null;
    const Icone = ICONE_DO_PASSO[proximo.chave];
    return (
      <section
        aria-label="Boas-vindas"
        className={`${CARTAO_INICIO} space-y-4`}
      >
        <h2 className="text-[22px] font-bold text-white">
          Próximo passo da sua loja
        </h2>
        <p className="text-base leading-relaxed text-zinc-400">
          Complete sua loja. Próximo passo: {proximo.rotuloPendente}.
        </p>
        {proximo.aConfirmar ? (
          confirmacaoDoPasso(proximo)
        ) : (
          <button
            type="button"
            onClick={() => abrirPasso(proximo)}
            className={BOTAO_INICIO}
          >
            <Icone className="size-5 shrink-0" aria-hidden="true" />
            {proximo.rotuloPendente}
          </button>
        )}
      </section>
    );
  }

  return (
    <>
      <section
        aria-labelledby="inicio-checklist-titulo"
        className="min-w-0 space-y-3 py-3"
      >
        <div className="flex items-center gap-3">
          <TileDoInicio
            icone={Store}
            tom={lojaPronta ? "positivo" : "neutro"}
          />
          <div className="min-w-0 flex-1">
            <h3
              id="inicio-checklist-titulo"
              ref={titulo}
              tabIndex={-1}
              className="scroll-mt-4 text-base font-semibold leading-snug text-white"
            >
              Loja pronta
            </h3>
            <p className="mt-0.5 text-sm text-zinc-400">
              {conferindo
                ? "Conferindo sua loja…"
                : `${feitos} de ${total} passos concluídos`}
            </p>
          </div>
          {lojaPronta ? (
            <CheckCircle2
              className={`size-5 shrink-0 ${classeDoTexto("positivo")}`}
              aria-label="Seis passos concluídos"
            />
          ) : null}
        </div>
        <div
          aria-hidden="true"
          className="h-1.5 overflow-hidden rounded-full bg-white/10"
        >
          <div
            className="h-full rounded-full bg-emerald-400 transition-[width] motion-reduce:transition-none"
            style={{
              width: `${conferindo ? 0 : (feitos / total) * 100}%`,
            }}
          />
        </div>
        {lojaPronta ? (
          <p className="text-sm text-zinc-400">Cadastro completo</p>
        ) : null}
        {proximo && !conferindo && proximo.aConfirmar ? (
          <div className="space-y-2">
            <p className="text-sm font-semibold text-white">
              Próximo passo: {proximo.rotuloPendente}
            </p>
            {confirmacaoDoPasso(proximo)}
          </div>
        ) : proximo && !conferindo ? (
          <>
            <button
              type="button"
              onClick={() => abrirPasso(proximo)}
              className={BOTAO_INICIO}
            >
              <span className="min-w-0">
                Próximo passo: {proximo.rotuloPendente}
              </span>
              <ArrowRight className="size-4 shrink-0" aria-hidden="true" />
            </button>
            {proximo.explicacaoPendente ? (
              <p className="text-sm text-zinc-400">
                {proximo.explicacaoPendente}
              </p>
            ) : null}
          </>
        ) : null}
        {avisoDaFaixa ? (
          <button
            type="button"
            onClick={() => onNavigate("admin-shipping")}
            className={`${LINHA_INICIO} border-0 border-t border-solid border-admin-border`}
          >
            <TileDoInicio icone={Truck} tom="atencao" />
            <span
              className={`min-w-0 flex-1 text-sm leading-relaxed ${classeDoTexto("atencao")}`}
            >
              {avisoDaFaixa}
              <span className="mt-1 block text-zinc-400">Entrega e frete</span>
            </span>
            <ChevronRight
              className="size-5 shrink-0 text-zinc-400"
              aria-hidden="true"
            />
          </button>
        ) : null}
        {recomendados.length > 0 ? (
          <div
            role="group"
            aria-label="Recomendado para vender"
            className="inicio-recomendados border-t border-admin-border"
          >
            <p className="pt-3 text-sm font-semibold text-zinc-300">
              Recomendado para vender
            </p>
            {recomendados.map((passo) => (
              <button
                key={passo.chave}
                type="button"
                onClick={() =>
                  passo.destinoId
                    ? onNavigate(passo.destino, passo.destinoId)
                    : onNavigate(passo.destino)
                }
                className={LINHA_INICIO}
              >
                <TileDoInicio
                  icone={ICONE_DO_RECOMENDADO[passo.chave]}
                  tom="atencao"
                />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold text-white">
                    {passo.rotuloPendente}
                  </span>
                  <span className="mt-0.5 block text-sm text-zinc-400">
                    {passo.explicacaoPendente}
                  </span>
                </span>
                <ChevronRight
                  className="size-5 shrink-0 text-zinc-400"
                  aria-hidden="true"
                />
              </button>
            ))}
          </div>
        ) : null}
        {listaAberta ? (
          <ul
            id={idDaLista}
            className="divide-y divide-admin-border border-t border-admin-border"
          >
            {passos.map((passo) => {
              const Icone = ICONE_DO_PASSO[passo.chave];
              return (
                <li key={passo.chave} className="min-h-11">
                  {passo.estado === "carregando" ? (
                    <span className="flex min-h-11 items-center gap-3 py-3">
                      <CircleDashed
                        className="size-5 shrink-0 animate-spin text-zinc-300 motion-reduce:animate-none"
                        aria-hidden="true"
                      />
                      <span className="text-sm text-zinc-400">
                        Conferindo {passo.rotulo}…
                      </span>
                    </span>
                  ) : passo.estado === "feito" ? (
                    <span className="flex min-h-11 items-center gap-3 py-3">
                      <TileDoInicio icone={Icone} tom="positivo" />
                      <span className="min-w-0 text-sm text-zinc-300">
                        Concluído · {passo.rotuloFeito}
                      </span>
                      <CheckCircle2
                        className={`ml-auto size-4 shrink-0 ${classeDoTexto("positivo")}`}
                        aria-hidden="true"
                      />
                    </span>
                  ) : passo.aConfirmar ? (
                    <div className="space-y-2 py-3">
                      <span className="flex items-center gap-3">
                        <TileDoInicio icone={Icone} tom="atencao" />
                        <span className="min-w-0 flex-1 text-sm font-semibold text-white">
                          {passo.rotuloPendente}
                        </span>
                      </span>
                      <div className="pl-12">{confirmacaoDoPasso(passo)}</div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => abrirPasso(passo)}
                      className={LINHA_INICIO}
                    >
                      <TileDoInicio icone={Icone} tom="atencao" />
                      <span className="min-w-0 flex-1 text-sm font-semibold text-white">
                        {passo.rotuloPendente}
                      </span>
                      <ChevronRight
                        className="size-5 shrink-0 text-zinc-400"
                        aria-hidden="true"
                      />
                    </button>
                  )}
                  {passo.chave === "recebe" &&
                    passo.estado === "feito" &&
                    formasNaEntrega.length > 0 && (
                      <div className="pb-3 pl-12 text-sm text-zinc-300">
                        <p>
                          Ativos na entrega:{" "}
                          {formasNaEntrega
                            .map((forma) => NOME_DA_FORMA_NA_ENTREGA.get(forma))
                            .join(", ")}
                        </p>
                        {formasNaEntrega.includes("card") && (
                          <p>
                            Sem maquininha? Desligue Cartão na entrega/retirada.
                          </p>
                        )}
                        <button
                          type="button"
                          onClick={() => abrirPasso(passo)}
                          className="min-h-11 font-semibold text-admin-gold underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-admin-gold"
                        >
                          Formas de pagamento
                        </button>
                      </div>
                    )}
                </li>
              );
            })}
          </ul>
        ) : null}
        <button
          type="button"
          aria-expanded={listaAberta}
          aria-controls={listaAberta ? idDaLista : undefined}
          onClick={() => setListaAberta((aberta) => !aberta)}
          className={BOTAO_INICIO}
        >
          <ChevronDown
            className={`size-5 shrink-0 ${listaAberta ? "rotate-180" : ""}`}
            aria-hidden="true"
          />
          {listaAberta ? "Esconder os seis passos" : "Ver os seis passos"}
        </button>
      </section>
      {numeroDeAlertasValido ? (
        <button
          type="button"
          onClick={() => onNavigate("admin-notifications")}
          className={LINHA_INICIO}
        >
          <TileDoInicio
            icone={Package}
            tom={stats!.inventoryAlerts > 0 ? "atencao" : "neutro"}
          />
          <span className="min-w-0 flex-1">
            <span className="block text-base font-semibold text-white">
              Estoque baixo: {stats!.inventoryAlerts}{" "}
              {stats!.inventoryAlerts === 1 ? "produto" : "produtos"}
            </span>
            <span className="mt-0.5 block text-sm text-zinc-400">
              Abrir Notificações
            </span>
          </span>
          <ChevronRight
            className="size-5 shrink-0 text-zinc-400"
            aria-hidden="true"
          />
        </button>
      ) : estoqueEstaCarregando ? (
        <div className="flex items-center gap-3 py-3">
          <CircleDashed
            className="size-5 shrink-0 animate-spin text-zinc-300 motion-reduce:animate-none"
            aria-hidden="true"
          />
          <span className="text-sm text-zinc-400">
            Estoque baixo · Conferindo estoque…
          </span>
        </div>
      ) : (
        <section aria-label="Estoque baixo" className="py-3">
          <FalhaDoInicio onTentarDeNovo={onTentarDeNovo}>
            Não foi possível conferir o estoque agora. A quantidade está
            indisponível.
          </FalhaDoInicio>
        </section>
      )}
    </>
  );
}
