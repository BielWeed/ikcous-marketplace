import { GrupoDeOpcoes } from "@/components/admin/GrupoDeOpcoes";
import {
  CabecaDeSecao,
  Linha,
  PontoEstado,
} from "@/components/admin/shipping/primitivas-direcao-d";
import {
  transportadoraFicaSemPagamento,
  transportadoraVendeForaDaCidade,
} from "@/lib/aviso-transportadora-sem-pagamento";
import {
  cepEhLocal,
  perdeIntervaloDeCepLocal,
  temPrefixoDeSeteDigitos,
} from "@/lib/cep-local";
import { EXEMPLO_DE_INTERVALO_DE_CEP } from "@/lib/faixa-de-cep";
import { parseValorBR } from "@/lib/financeiro";
import type { ModoDaEntregaNaCidade } from "@/lib/guarda-de-frete";
import {
  alcanceEhSoPertoDaLoja,
  avisoDaFaixaDeCep,
  dicaDaFaixaVazia,
  incluirRegiaoNoAlcance,
  prefixoDoCepDaLoja,
  resumoDoAlcance,
} from "@/lib/loja-pronta";
import { cepCompleto } from "@/lib/loja-pronta";
import { reais } from "@/lib/status-da-entrega";
import type { View } from "@/types";
import { memo, useEffect, useRef, useState } from "react";

/**
 * O valor da entrega é digitado como TEXTO: o campo `type="number"` devolvia
 * vazio ao Safari do iPhone para o que ele não entendia como número ("7,50"),
 * e vazio vira 0 = entrega grátis, sem aviso. Aqui "7,50", "7.50" e "1.234,50"
 * valem (helper de moeda do app); vazio é grátis (a dica do campo diz isso); o
 * que não é dinheiro vira NaN — o pai recusa o Salvar em vez de gravar 0.
 */
function valorDoTexto(texto: string): number {
  if (texto.trim() === "") return 0;
  return parseValorBR(texto) ?? Number.NaN;
}

function textoDoValor(valor: number): string {
  return Number.isFinite(valor) && valor !== 0
    ? valor.toFixed(2).replace(".", ",")
    : "";
}

/** A dica do texto livre: os dois formatos que o servidor lê e o que "vazio" quer dizer. */
function dicaDoTexto(cepDaLoja: string | null | undefined): string {
  return `Escreva dois CEPs separados por vírgula (o primeiro e o último) e vale tudo o que está entre eles; ou os 5 primeiros números de cada região, separados por vírgula. ${dicaDaFaixaVazia(cepDaLoja)}. Fora dessa área, só há entrega se o frete nacional estiver disponível.`;
}

/** O que acontece com o cliente de outro bairro, conforme a regra pronta. */
const FRASE_DE_FORA = new Map<string, string>([
  ["sim", "compra com transportadora, se tiver conta."],
  ["nao", "não consegue comprar."],
  [
    "sem-pagamento",
    "não consegue comprar: a transportadora só vale com o pagamento pelo app ligado.",
  ],
]);

/** Uma das respostas grandes de "Até onde você entrega?": título e EFEITO. */
function OpcaoDeAlcance({
  ativa,
  titulo,
  efeito,
  desabilitado,
  onEscolher,
}: {
  readonly ativa: boolean;
  readonly titulo: string;
  readonly efeito: string;
  readonly desabilitado?: boolean;
  readonly onEscolher: () => void;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={ativa}
      disabled={desabilitado}
      onClick={onEscolher}
      className={`flex min-h-11 flex-col items-start gap-1 rounded-xl border border-solid p-4 text-left transition-colors active:scale-[0.99] disabled:opacity-50 ${ativa ? "border-admin-accent bg-admin-accent/10" : "border-admin-border bg-admin-surface hover:border-white/25"}`}
    >
      <span className="text-sm font-bold text-zinc-100">{titulo}</span>
      <span className="text-[12.5px] leading-snug text-zinc-400">{efeito}</span>
    </button>
  );
}

/** As três respostas de "Como o cliente da sua região recebe?" e o EFEITO de cada. */
const RESPOSTAS_DE_ENTREGA: readonly {
  readonly modo: ModoDaEntregaNaCidade;
  readonly titulo: string;
  readonly efeito: string;
}[] = [
  {
    modo: "entrego",
    titulo: "Eu entrego",
    efeito: "Você leva o pedido até a casa do cliente.",
  },
  {
    modo: "entrego_e_retiro",
    titulo: "Eu entrego ou ele retira",
    efeito:
      "O cliente escolhe: recebe em casa ou busca na loja, sem pagar frete.",
  },
  {
    modo: "so_retiro",
    titulo: "Só retirada",
    efeito:
      "Ninguém recebe em casa. Qualquer cliente, de qualquer lugar, busca na loja.",
  },
];

/**
 * "Só retirada" não entrega na cidade, mas o servidor segue cotando a
 * transportadora para o CEP de fora: com ela ligada (ou sem saber ainda), a
 * frase de `RESPOSTAS_DE_ENTREGA` ("qualquer lugar busca na loja") seria falsa.
 */
const EFEITO_SO_RETIRADA_COM_TRANSPORTADORA =
  "Na sua região, todo mundo busca na loja. Quem é de outra cidade ainda pode comprar pela transportadora, se ela estiver ligada.";

/** Configuração local: os mesmos campos e guardas, sem a cobertura de fora. */
export const FreteLocalBloco = memo(function FreteLocalBloco({
  valor,
  onValor,
  faixa,
  faixaRecusada,
  onFaixa,
  coverage,
  semOrigem,
  cepDaLoja,
  desabilitado,
  modo = "entrego",
  onModo,
  dias = "1",
  onDias,
  enderecoDaLoja,
  onNavigate,
  mostrarCabecalho = true,
  nomesLigados,
  pagamentoPeloAppLigado,
  promocaoNacionalComPagamento = false,
}: {
  readonly valor: number;
  readonly onValor: (valor: number) => void;
  readonly faixa: string;
  readonly faixaRecusada?: string;
  readonly onFaixa: (faixa: string) => void;
  readonly coverage: "local" | "national";
  readonly onCoverage?: (coverage: "local" | "national") => void;
  readonly cidade?: string | null;
  readonly uf?: string | null;
  /** A loja ainda não definiu o CEP de origem — a entrega está parada. */
  readonly semOrigem?: boolean;
  /** CEP de origem da loja — a dica da faixa vazia cita os 5 primeiros números. */
  readonly cepDaLoja?: string | null;
  readonly desabilitado?: boolean;
  /** Como a loja entrega na cidade, no formulário. */
  readonly modo?: ModoDaEntregaNaCidade;
  /** Ausente = a tela não oferece as três respostas (nada é exibido). */
  readonly onModo?: (modo: ModoDaEntregaNaCidade) => void;
  /** Prazo da entrega própria, como o texto do campo (0 a 30; vazio = 1). */
  readonly dias?: string;
  /** Ausente = sem campo de prazo. Devolver `false` = o texto foi recusado
   * (fora de 0 a 30): o campo explica o limite em vez de ignorar em silêncio. */
  readonly onDias?: (dias: string) => boolean | undefined;
  /** `store_address` salvo — sem ele a retirada não se escolhe. */
  readonly enderecoDaLoja?: string | null;
  /** Leva a Minha loja (`admin-about-store`), onde o endereço se cadastra.
   * Ausente = sem botão (nada de botão morto). */
  readonly onNavigate?: (view: View) => void;
  /** `false` quando um `PainelRecolhivel` externo já mostra o título e o
   * estado (tela de Frete unificada, 23/09/2026) — evita cabeçalho em
   * dobro. Default `true` preserva o uso isolado (e os testes). */
  readonly mostrarCabecalho?: boolean;
  /** Nomes das transportadoras com cotação REAL ligada (a mesma régua da
   * faixa-resumo). `null`/ausente = a leitura ainda não chegou ou falhou: a
   * tela não afirma nada sobre o cliente de outro bairro. */
  readonly nomesLigados?: readonly string[] | null;
  /** Pagamento pelo app ligado (a transportadora só vende com ele). `null`/
   * ausente = não se sabe: a tela não promete a compra. */
  readonly pagamentoPeloAppLigado?: boolean | null;
  readonly promocaoNacionalComPagamento?: boolean;
}) {
  // O que está escrito no campo do valor. Só é reescrito quando o valor muda
  // POR FORA (config chegou, salvou) e o texto já não o produz — "7," digitado
  // não vira "7" sob o dedo.
  const [textoDaEntrega, setTextoDaEntrega] = useState(() =>
    textoDoValor(valor),
  );
  useEffect(() => {
    setTextoDaEntrega((atual) =>
      Object.is(valorDoTexto(atual), valor) ? atual : textoDoValor(valor),
    );
  }, [valor]);
  const entregaInvalida = Number.isNaN(valorDoTexto(textoDaEntrega));
  // "7," no meio da digitação ainda não é erro: ela vai digitar o 50. Com o
  // campo em foco, só o separador pendente ("7," / "7.") é perdoado; ao sair,
  // ou ao salvar, vale a regra de sempre.
  const [campoEmFoco, setCampoEmFoco] = useState(false);
  const digitandoDecimal =
    campoEmFoco &&
    /[.,]$/.test(textoDaEntrega) &&
    !Number.isNaN(valorDoTexto(textoDaEntrega.slice(0, -1)));
  const mostrarErroDaEntrega = entregaInvalida && !digitandoDecimal;
  const [prazoRecusado, setPrazoRecusado] = useState(false);
  const [semEnderecoAoEscolher, setSemEnderecoAoEscolher] = useState(false);
  const [semCepAoEscolher, setSemCepAoEscolher] = useState(false);
  const soRetiro = modo === "so_retiro";
  const prefixo = prefixoDoCepDaLoja(cepDaLoja);
  const soPerto = alcanceEhSoPertoDaLoja(cepDaLoja, faixa);
  const faixaEscrita = faixa.trim() !== "";
  // Quem já tem alcance escrito (lista, faixa) está em "Em mais lugares" — lido
  // do valor de AGORA, não de um estado inicial: a config pode chegar depois do
  // primeiro desenho. `maisLugares` só guarda o clique de quem ainda não
  // escreveu nada.
  const [cliqueEmMais, setCliqueEmMais] = useState(false);
  const faixaPropria = faixaEscrita && !soPerto;
  const maisLugares = cliqueEmMais || faixaPropria;
  const [cepDeTeste, setCepDeTeste] = useState("");
  const campoDeTesteRef = useRef<HTMLInputElement>(null);
  // O painel do texto livre NÃO é controlado pelo que ela digita: o valor
  // ("38400" = só perto da loja) mudava `faixaPropria` no meio da digitação e o
  // painel fechava com o campo em foco. Ele só abre sozinho para quem já tem
  // alcance escrito e ainda não mexeu nele; depois disso, só ela abre e fecha.
  const detalhesRef = useRef<HTMLDetailsElement>(null);
  const [mexeuNoPainel, setMexeuNoPainel] = useState(false);
  useEffect(() => {
    if (faixaPropria && !mexeuNoPainel && detalhesRef.current)
      detalhesRef.current.open = true;
  }, [faixaPropria, mexeuNoPainel]);
  const temEndereco = (enderecoDaLoja ?? "").trim() !== "";

  // UM aviso só sobre o endereço (nunca dois empilhados, nem repetido na dica):
  // o estado salvo/escolhido sem endereço ganha o texto do que isso causa; o
  // clique recusado só explica por que a escolha não valeu.
  const avisoDoEndereco: string | null =
    temEndereco || !onModo
      ? null
      : soRetiro
        ? "Sem endereço cadastrado, ninguém consegue comprar: cadastre o endereço em Minha loja ou volte a entregar."
        : modo !== "entrego"
          ? "A retirada está ligada, mas a loja está sem endereço: a opção não aparece para o cliente até você cadastrar o endereço em Minha loja."
          : semEnderecoAoEscolher
            ? "Para escolher a retirada, cadastre o endereço da loja em Minha loja. O cliente precisa saber onde buscar."
            : null;
  // "Só retiro" sem o CEP completo da loja: a edge e as RPCs recusam toda compra
  // (origin_cep vazio), então a escolha não vale e o estado salvo avisa. A
  // régua de "CEP completo" é a MESMA da loja pronta.
  const semCepDaLoja = !cepCompleto(cepDaLoja);
  const avisoDoCep: string | null =
    onModo && semCepDaLoja && (soRetiro || semCepAoEscolher)
      ? "Para vender só com retirada, cadastre o CEP da loja em Minha loja."
      : null;
  // UM alerta só: a falta do CEP vem antes da falta do endereço.
  const alertaDoModo = avisoDoCep ?? avisoDoEndereco;
  const entraNoTeste =
    prefixo !== null && cepDeTeste.replace(/\D/g, "").length === 8
      ? cepEhLocal(cepDaLoja ?? "", cepDeTeste, faixa)
      : null;
  // Outro bairro compra? A MESMA regra do aviso fixo da tela: a transportadora
  // precisa vender fora (ligada, fora do "só entregar na cidade") E o
  // pagamento pelo app estar ligado — o checkout recusa transportadora sem
  // ele. Sem saber (leitura em andamento ou falha), a frase some.
  const vendeFora =
    nomesLigados == null
      ? null
      : transportadoraVendeForaDaCidade({ cobertura: coverage, nomesLigados });
  const comprarDeFora =
    vendeFora === null
      ? null
      : !vendeFora
        ? "nao"
        : pagamentoPeloAppLigado == null
          ? null
          : transportadoraFicaSemPagamento({
                transportadoraVende: true,
                pagamentoPeloAppLigado,
              })
            ? "sem-pagamento"
            : "sim";
  const erroDaFaixa = faixaRecusada === faixa;
  const perdeuIntervalo = perdeIntervaloDeCepLocal(faixa);
  const prefixoDeSete = temPrefixoDeSeteDigitos(faixa);
  const dicaDaFaixaManual = erroDaFaixa ? (
    <span id="erro-faixa-de-cep" role="alert">
      Digite os números do CEP (sem letras) ou os números iniciais da região.
      Para um intervalo, separe o primeiro e o último CEP por vírgula:{" "}
      {EXEMPLO_DE_INTERVALO_DE_CEP}. Para entregar perto da loja, deixe o campo
      vazio.
    </span>
  ) : (
    <>
      {dicaDoTexto(cepDaLoja)}
      {(perdeuIntervalo || prefixoDeSete) && (
        <>
          <br />
          <span role="note" className="text-xs text-amber-300">
            {perdeuIntervalo &&
              "Com três ou mais itens, os dois primeiros CEPs completos deixam de indicar uma faixa: cada um cobre só o próprio CEP. Para manter a faixa, escreva cada limite com 8 dígitos, sem hífen dentro do CEP. Separe os limites com um hífen e os demais itens com vírgula. Exemplo: 01310100-01310200, 01310300. Um item avulso com menos de 8 dígitos vale como prefixo e cobre todos os CEPs que começam com esses números. O botão «Incluir a região» inclui todos os CEPs que começam com os 5 números mostrados no botão."}
            {perdeuIntervalo && prefixoDeSete && <br />}
            {prefixoDeSete &&
              "Você digitou 7 números. Se for um CEP completo, confira se faltou um zero no começo. Esse item é um prefixo e cobre todos os CEPs que começam com esses 7 números."}
          </span>
        </>
      )}
    </>
  );
  const campoDaFaixa = (
    <input
      id="local-cep-range"
      aria-label="CEPs da entrega"
      aria-invalid={erroDaFaixa || undefined}
      aria-describedby={erroDaFaixa ? "erro-faixa-de-cep" : undefined}
      type="text"
      value={faixa}
      onChange={(e) => onFaixa(e.target.value)}
      placeholder="Ex: 00000-000, 00000-999"
      disabled={desabilitado}
      className="h-11 w-full rounded-xl border border-admin-border bg-admin-surface px-3.5 font-mono text-[13px] text-zinc-100 placeholder-zinc-600 transition-colors focus:border-admin-accent focus:outline-none disabled:opacity-50 md:w-56"
    />
  );
  const avisoDaFaixa = avisoDaFaixaDeCep({
    originCep: cepDaLoja,
    localCepRange: faixa,
  });

  return (
    <section
      id="bloco-frete-local"
      aria-label="Entrega na sua cidade"
      className="scroll-mt-24"
    >
      {mostrarCabecalho && (
        <CabecaDeSecao
          titulo="Entrega na sua cidade"
          estado={
            semOrigem ? (
              <>
                <PontoEstado tom="atencao" />
                <span className="text-amber-300">
                  parada — falta o CEP da loja
                </span>
              </>
            ) : (
              <>
                <PontoEstado tom="positivo" />
                <span>
                  <b className="font-semibold text-zinc-200">ligada</b> ·{" "}
                  {soRetiro ? "só retirada" : "entrega própria"}
                </span>
              </>
            )
          }
        />
      )}

      {onModo && (
        <div className="py-4" data-como-entrego="">
          <p className="text-sm font-bold text-zinc-100">
            Como o cliente da sua região recebe?
          </p>
          <GrupoDeOpcoes
            aria-label="Como o cliente da sua região recebe"
            className="mt-3 grid gap-3"
          >
            {RESPOSTAS_DE_ENTREGA.map((r) => (
              <OpcaoDeAlcance
                key={r.modo}
                ativa={modo === r.modo}
                titulo={r.titulo}
                efeito={
                  r.modo !== "so_retiro"
                    ? r.efeito
                    : promocaoNacionalComPagamento
                      ? "Na sua região, só retirada. Fora dela, pedidos com produto marcado também podem ter entrega grátis."
                      : coverage !== "local" && vendeFora !== false
                        ? EFEITO_SO_RETIRADA_COM_TRANSPORTADORA
                        : r.efeito
                }
                desabilitado={desabilitado}
                onEscolher={() => {
                  // Só retiro sem CEP da loja: ninguém consegue comprar.
                  if (r.modo === "so_retiro" && semCepDaLoja) {
                    setSemCepAoEscolher(true);
                    setSemEnderecoAoEscolher(false);
                    return;
                  }
                  // Retirada sem endereço seria promessa vazia: a escolha não
                  // vale e a tela manda cadastrar o endereço.
                  if (r.modo !== "entrego" && !temEndereco) {
                    setSemEnderecoAoEscolher(true);
                    setSemCepAoEscolher(false);
                    return;
                  }
                  setSemEnderecoAoEscolher(false);
                  setSemCepAoEscolher(false);
                  onModo(r.modo);
                }}
              />
            ))}
          </GrupoDeOpcoes>
          {alertaDoModo && (
            // Colado nos cartões: no celular um aviso lá embaixo ficava fora
            // da tela e parecia que o toque não tinha feito nada.
            <p
              role="alert"
              className="mt-3 text-[12.5px] leading-snug text-amber-300"
            >
              {alertaDoModo}
            </p>
          )}
          {alertaDoModo && onNavigate && (
            <button
              type="button"
              onClick={() => onNavigate("admin-about-store")}
              className="mt-2 flex min-h-11 shrink-0 items-center rounded-lg border border-solid border-admin-border px-3.5 py-2 text-[12px] font-bold text-zinc-300 transition-colors hover:border-white/25 hover:text-white active:scale-95"
            >
              Abrir Minha loja
            </button>
          )}
        </div>
      )}

      {!soRetiro && (
        <Linha
          nome="Valor da entrega"
          dica={
            mostrarErroDaEntrega ? (
              <span id="erro-valor-da-entrega" className="text-amber-300">
                Escreva só números, como 7,50.
              </span>
            ) : prazoRecusado ? (
              <span id="erro-prazo-da-entrega" className="text-amber-300">
                O prazo vai de 0 a 30 dias.
              </span>
            ) : (
              "Valor vazio = entrega grátis. Prazo de 0 a 30 dias; 0 = no mesmo dia, só para pedidos feitos dentro do seu horário de atendimento (fora dele, use 1)."
            )
          }
        >
          {/* Mesma mecânica da tela anterior (o campo vazio lê 0 = grátis na
            cidade) — mudou a casca, não o comportamento. */}
          <label
            htmlFor="local-delivery-fee"
            className="flex min-h-11 cursor-text items-center gap-1.5 rounded-xl border border-admin-border bg-admin-surface px-4 py-2 lg:focus-within:ring-2 lg:focus-within:ring-sky-300"
          >
            <span className="text-xs font-semibold text-zinc-400">R$</span>
            <input
              aria-label="Valor da entrega"
              id="local-delivery-fee"
              type="text"
              inputMode="decimal"
              aria-invalid={mostrarErroDaEntrega}
              aria-describedby={
                mostrarErroDaEntrega ? "erro-valor-da-entrega" : undefined
              }
              value={textoDaEntrega}
              onFocus={() => setCampoEmFoco(true)}
              onBlur={() => setCampoEmFoco(false)}
              onChange={(e) => {
                setTextoDaEntrega(e.target.value);
                onValor(valorDoTexto(e.target.value));
              }}
              placeholder="0"
              disabled={desabilitado}
              className="w-20 bg-transparent text-right text-xl font-bold tabular-nums text-zinc-100 placeholder-zinc-600 focus:outline-none focus:ring-0 disabled:opacity-50 [&::-webkit-inner-spin-button]:appearance-none"
            />
          </label>
          {onDias && (
            <label
              htmlFor="local-delivery-days"
              className="flex min-h-11 cursor-text items-center gap-1.5 rounded-xl border border-admin-border bg-admin-surface px-4 py-2 lg:focus-within:ring-2 lg:focus-within:ring-sky-300"
            >
              <input
                id="local-delivery-days"
                type="text"
                inputMode="numeric"
                aria-label="Prazo da entrega própria em dias"
                value={dias}
                onChange={(e) =>
                  setPrazoRecusado(onDias(e.target.value) === false)
                }
                onBlur={() => setPrazoRecusado(false)}
                aria-invalid={prazoRecusado}
                aria-describedby={
                  prazoRecusado ? "erro-prazo-da-entrega" : undefined
                }
                placeholder="1"
                disabled={desabilitado}
                className="w-10 bg-transparent text-right text-xl font-bold tabular-nums text-zinc-100 placeholder-zinc-600 focus:outline-none focus:ring-0 disabled:opacity-50"
              />
              <span className="text-xs font-semibold text-zinc-400">
                {Number(dias) === 1 ? "dia" : "dias"}
              </span>
            </label>
          )}
        </Linha>
      )}

      {soRetiro && faixaRecusada === undefined ? null : soRetiro ||
        prefixo === null ? (
        // Em "Só retirada", o campo só reaparece para corrigir uma edição
        // inválida feita antes de trocar o modo. Sem CEP de origem, só há texto.
        <Linha nome="Escrever a faixa de CEP à mão" dica={dicaDaFaixaManual}>
          {campoDaFaixa}
        </Linha>
      ) : (
        <div className="py-4" data-ate-onde-entrega="">
          <p className="text-sm font-bold text-zinc-100">
            Até onde você entrega?
          </p>
          <p className="mt-1 text-[13px] text-zinc-400">
            Hoje: {resumoDoAlcance(cepDaLoja, faixa)}.
          </p>
          <GrupoDeOpcoes
            aria-label="Até onde você entrega"
            className="mt-3 grid gap-3 sm:grid-cols-2"
          >
            <OpcaoDeAlcance
              ativa={!maisLugares && soPerto}
              titulo="Perto da loja"
              efeito={`CEPs que começam com ${prefixo}, normalmente um pedaço do seu bairro.${
                comprarDeFora === null
                  ? ""
                  : ` Cliente de outro bairro: ${FRASE_DE_FORA.get(comprarDeFora)}`
              }${
                faixaPropria
                  ? " Troca o que está escrito em “Escrever faixa de CEP”."
                  : ""
              }`}
              desabilitado={desabilitado}
              onEscolher={() => {
                setCliqueEmMais(false);
                onFaixa(prefixo);
              }}
            />
            <OpcaoDeAlcance
              ativa={maisLugares}
              titulo="Escolher CEPs"
              efeito="Você escolhe quais CEPs entram. Teste o CEP de um cliente e veja na hora."
              desabilitado={desabilitado}
              onEscolher={() => setCliqueEmMais(true)}
            />
          </GrupoDeOpcoes>

          {maisLugares && (
            <div className="mt-4">
              <label
                htmlFor="cep-de-teste"
                className="text-[13px] font-semibold text-zinc-300"
              >
                Teste o CEP de um cliente
              </label>
              <input
                id="cep-de-teste"
                type="text"
                inputMode="numeric"
                autoComplete="off"
                ref={campoDeTesteRef}
                value={cepDeTeste}
                onChange={(e) => {
                  const d = e.target.value.replace(/\D/g, "").slice(0, 8);
                  setCepDeTeste(
                    d.length > 5 ? `${d.slice(0, 5)}-${d.slice(5)}` : d,
                  );
                }}
                placeholder="Ex: 00000-123"
                disabled={desabilitado}
                className="mt-1.5 flex h-11 w-full rounded-xl border border-admin-border bg-admin-surface px-3.5 font-mono text-[13px] text-zinc-100 placeholder-zinc-600 transition-colors focus:border-admin-accent focus:outline-none disabled:opacity-50 md:w-56"
              />
              <div role="status" aria-live="polite">
                {entraNoTeste !== null && (
                  <p
                    className={`mt-2 text-[13px] font-semibold ${entraNoTeste ? "text-emerald-300" : "text-amber-300"}`}
                  >
                    {entraNoTeste
                      ? `Entra na sua entrega — ${entregaInvalida ? "confira o valor da entrega" : valor > 0 ? `a entrega custa R$ ${reais(valor)} quando nenhuma regra de frete grátis se aplica` : "entrega grátis"}`
                      : "Fica de fora da sua entrega"}
                  </p>
                )}
              </div>
              {entraNoTeste === false && (
                <button
                  type="button"
                  disabled={desabilitado}
                  onClick={() => {
                    onFaixa(
                      incluirRegiaoNoAlcance(faixa, cepDaLoja, cepDeTeste),
                    );
                    // O botão some (a região entrou): o foco volta ao campo.
                    campoDeTesteRef.current?.focus();
                  }}
                  className="mt-2 flex min-h-11 items-center rounded-lg border border-solid border-admin-border px-3.5 py-2 text-[12px] font-bold text-zinc-200 transition-colors hover:border-white/25 hover:text-white active:scale-95 disabled:opacity-50"
                >
                  Incluir a região {cepDeTeste.replace(/\D/g, "").slice(0, 5)}
                </button>
              )}
            </div>
          )}

          <details ref={detalhesRef} className="group mt-2">
            <summary
              onClick={() => setMexeuNoPainel(true)}
              className="flex min-h-11 cursor-pointer list-none items-center text-[13px] font-semibold text-zinc-300 before:mr-2 before:inline-block before:text-base before:text-zinc-300 before:transition-transform before:content-['▸'] group-open:before:rotate-90 [&::-webkit-details-marker]:hidden"
            >
              Escrever a faixa de CEP à mão
            </summary>
            <Linha nome="CEPs da entrega" dica={dicaDaFaixaManual}>
              {campoDaFaixa}
            </Linha>
          </details>
        </div>
      )}

      {!soRetiro && !erroDaFaixa && avisoDaFaixa && (
        <p role="note" className="mt-2 text-xs text-amber-300">
          {avisoDaFaixa}
        </p>
      )}

      {/* Em "Entrego" a cliente NÃO pode retirar: com endereço cadastrado a
          linha afirmaria o contrário, então só aparece sem endereço (o botão
          de cadastrar é o caminho para ligar a retirada depois). */}
      {onModo && modo !== "entrego" && (
        <Linha
          nome="Endereço da retirada"
          dica={
            temEndereco
              ? `${soRetiro ? "Todo cliente" : "Quem é da mesma área da entrega local"} pode buscar o pedido de graça em: ${(enderecoDaLoja ?? "").trim()}`
              : alertaDoModo
                ? undefined
                : "Para oferecer a retirada, cadastre o endereço da loja em Minha loja — o cliente precisa saber onde buscar o pedido."
          }
        >
          {onNavigate && (
            <button
              type="button"
              onClick={() => onNavigate("admin-about-store")}
              className="flex min-h-11 shrink-0 items-center rounded-lg border border-solid border-admin-border px-3.5 py-2 text-[12px] font-bold text-zinc-300 transition-colors hover:border-white/25 hover:text-white active:scale-95"
            >
              Alterar em Minha loja
            </button>
          )}
        </Linha>
      )}
    </section>
  );
});
