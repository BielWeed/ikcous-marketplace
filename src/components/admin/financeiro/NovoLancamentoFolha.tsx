import { gerarUuidV4 as gerarChaveDaTentativa } from "@/lib/uuid-v4";
import { AlertTriangle } from "lucide-react";

import { useLayoutEffect, useMemo, useRef, useState } from "react";

import {
  LocalBufferedInput,
  LocalBufferedTextarea,
} from "@/components/admin/LocalBufferedInput";
import { CampoDeEscolha } from "@/components/admin/primitivos/lista-de-escolha/CampoDeEscolha";
import type { OpcaoDaLista } from "@/components/admin/primitivos/lista-de-escolha/tipos";
import {
  RascunhosBufferizados,
  useRascunhosBufferizados,
} from "@/components/admin/rascunhos-bufferizados";
import { salvarLancamento } from "@/hooks/useFinanceiro";
import {
  FORMAS_DO_LANCAMENTO,
  type FormularioDoLancamento,
  MAXIMO_DE_PARCELAS,
  TAMANHO_MAXIMO_DA_DESCRICAO,
  comMesQueAcompanhaODinheiro,
  ehDataIso,
  ehFalhaDeRedeSemCodigo,
  formatarBRL,
  formatarData,
  formularioInicialDoLancamento,
  mensagemDeErroFinanceiro,
  mesDeReferenciaVeioPronto,
  parseValorBR,
  rotuloDaForma,
  validarLancamento,
  valorDaParcela,
} from "@/lib/financeiro";
import { aguardarComPrazo } from "@/lib/prazo-da-requisicao";
import { classeDoTexto } from "@/lib/tons-de-estado";
import { cn } from "@/lib/utils";
import {
  CONTA_BANCARIA,
  CONTA_CAIXA_DA_LOJA,
  type CategoriaFinanceira,
  type ContaFinanceira,
  type DataIso,
  type TipoDeLancamento,
} from "@/types/financeiro";
import { FolhaFinanceira } from "./FolhaFinanceira";
import {
  CLASSE_BOTAO_PRIMARIO,
  CLASSE_CAMPO,
  Campo,
  Dinheiro,
  EstadoDeErro,
  Segmentado,
  focarPrimeiroCampoComErro,
  useConfirmacaoFinanceira,
} from "./partes";
import {
  chaveEmAbertoDoConteudo,
  esquecerChaveEmAberto,
  guardarChaveEmAberto,
} from "./tentativasEmAberto";

const ID_FORM = "fin-novo-lancamento";

/** O campo vazio mostra isto; não é uma opção que se possa escolher. */
const PLACEHOLDER_DA_ESCOLHA = "Escolha…";

// 48 opções: a lista liga a busca sozinha (10 ou mais). O rótulo usa o sinal de vezes
// ("12×"), que ninguém digita: os `termos` acham por "12x", "12 x" e "12 vezes".
export const OPCOES_DE_PARCELAS: readonly OpcaoDaLista[] = Array.from(
  { length: MAXIMO_DE_PARCELAS },
  (_, i) => ({
    valor: String(i + 1),
    rotulo: i === 0 ? "À vista (1×)" : `${i + 1}×`,
    termos: `${i + 1}x ${i + 1} x ${i + 1} vezes`,
  }),
);

// "Não informar" (`""`) é uma opção de verdade: a forma é opcional.
const OPCOES_DE_FORMA: readonly OpcaoDaLista[] = [
  { valor: "", rotulo: "Não informar" },
  ...FORMAS_DO_LANCAMENTO.map((forma) => ({
    valor: forma,
    rotulo: rotuloDaForma(forma),
  })),
];

/** Conta sugerida: o banco para receita/despesa (o comum numa loja), senão a primeira ativa. */
function contaSugerida(contas: readonly ContaFinanceira[]): string {
  return (
    contas.find((c) => c.id === CONTA_BANCARIA)?.id ?? contas.at(0)?.id ?? ""
  );
}

const naturezaDoTipo = (tipo: TipoDeLancamento) =>
  tipo === "entrada" ? "receita" : "despesa";

/**
 * "Novo lançamento": despesa, receita ou transferência entre contas. Valida
 * TUDO antes de chamar `fin_lancamento_salvar` e mostra a recusa do servidor
 * na própria folha (a folha só fecha quando o banco confirma).
 */
export function NovoLancamentoFolha({
  autorId,
  hoje,
  contas,
  categorias,
  inicial,
  aviso,
  diaDoCaixaAberto,
  aoFechar,
  aoSalvar,
  aoMudarSujo,
  aoMudarEnviando,
}: {
  /** Conta de quem lança: a chave de uma tentativa sem resposta é só dela. */
  readonly autorId: string | null;
  readonly hoje: DataIso;
  readonly contas: readonly ContaFinanceira[];
  readonly categorias: readonly CategoriaFinanceira[];
  readonly inicial?: Partial<FormularioDoLancamento>;
  /** Contas/categorias não carregaram: a folha diz por que as listas estão vazias. */
  readonly aviso?: string | null;
  /**
   * Dia (Brasília) em que o caixa ainda aberto abriu; `null`/ausente = sem caixa
   * aberto conhecido. Decide a janela do aviso da conferência do caixa.
   */
  readonly diaDoCaixaAberto?: DataIso | null;
  readonly aoFechar: () => void;
  readonly aoSalvar: (mensagem: string) => void;
  readonly aoMudarSujo: (sujo: boolean) => void;
  readonly aoMudarEnviando?: (enviando: boolean) => void;
}) {
  const confirmarVisualmente = useConfirmacaoFinanceira();
  const contasAtivas = useMemo(() => contas.filter((c) => c.ativa), [contas]);
  // Tocado = a lojista escolheu o mês (ou ele veio pronto): daí ele não se mexe sozinho.
  const mesTocado = useRef(mesDeReferenciaVeioPronto(inicial));
  const [formInicial] = useState<FormularioDoLancamento>(() => {
    const base = formularioInicialDoLancamento(hoje, {
      contaId: contaSugerida(contasAtivas),
      ...inicial,
    });
    return mesTocado.current ? base : comMesQueAcompanhaODinheiro(base);
  });
  const [form, setForm] = useState<FormularioDoLancamento>(formInicial);
  // O campo do formulário mantém o nome do contrato; a tela só fala "mês de referência".
  const { dataCompetencia: mesDeReferencia } = form;
  const formRef = useRef(formInicial);
  const [chaveInicial] = useState(gerarChaveDaTentativa);
  const chaveDaTentativa = useRef(chaveInicial);
  // Conta dona da chave em memória: se a conta da aba trocar com a folha aberta
  // (outra aba entrou), a chave da pessoa anterior não vai no próximo envio.
  const autorDaChave = useRef(autorId);
  // "Sujo" = diferente do que abriu (desfazer à mão limpa o aviso). Tocar e
  // sair de um campo sem mudar nada não conta.
  const sujo = JSON.stringify(form) !== JSON.stringify(formInicial);
  useLayoutEffect(() => {
    aoMudarSujo(sujo);
  }, [sujo, aoMudarSujo]);
  const [tentouSalvar, setTentouSalvar] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [erroDoServidor, setErroDoServidor] = useState<string | null>(null);
  const enviandoRef = useRef(false);
  const { registro: registroDeRascunhos, descarregarRascunhos } =
    useRascunhosBufferizados({ propagarAoPai: true });

  const validacao = useMemo(() => validarLancamento(form, hoje), [form, hoje]);
  const erros = tentouSalvar && !validacao.ok ? validacao.erros : {};

  const transferencia = form.tipo === "transferencia";
  const previsto = !transferencia && form.situacao === "previsto";
  const receita = form.tipo === "entrada";
  // O caixa pertence ao dia em que abriu (20261654000000): o servidor liga à sessão
  // aberta o que foi pago/recebido numa conta Caixa (na transferência, em qualquer das
  // duas pontas) entre o dia da ABERTURA e hoje; com data anterior o valor mexe no
  // saldo, mas fica fora da conferência. Caixa aberto hoje (ou com o relógio do
  // aparelho atrasado): a janela é só hoje, como sempre foi. SEM caixa aberto conhecido
  // (fechado, leitura carregando ou com erro: a tela manda null) não há conferência
  // nenhuma e não avisa: o aviso empurrava para hoje um pagamento antigo legítimo. Só
  // avisa (lançar coisa antiga é legítimo); `ehDataIso` ignora o campo apagado.
  const caixaConhecido =
    diaDoCaixaAberto && ehDataIso(diaDoCaixaAberto) ? diaDoCaixaAberto : null;
  const caixaDeDiaAnterior =
    caixaConhecido && caixaConhecido < hoje ? caixaConhecido : null;
  const inicioDaJanela = caixaDeDiaAnterior ?? hoje;
  const dataAntesDaJanela =
    caixaConhecido !== null &&
    form.situacao === "realizado" &&
    ehDataIso(form.dataRealizacao) &&
    form.dataRealizacao < inicioDaJanela;
  const oQueFazer = caixaDeDiaAnterior
    ? ` em ${formatarData(caixaDeDiaAnterior)}. Se o dinheiro saiu ou entrou na gaveta depois que esse caixa abriu, use a data de ${formatarData(caixaDeDiaAnterior)} ou uma mais recente.`
    : ". Se o dinheiro saiu ou entrou na gaveta hoje, use a data de hoje.";
  const avisoDaConferenciaDoCaixa = !dataAntesDaJanela
    ? null
    : transferencia
      ? form.contaId === CONTA_CAIXA_DA_LOJA ||
        form.contaDestinoId === CONTA_CAIXA_DA_LOJA
        ? `Esta transferência com a conta Caixa não entra na conferência do caixa aberto${oQueFazer}`
        : null
      : form.contaId === CONTA_CAIXA_DA_LOJA
        ? `Este valor não entra na conferência do caixa aberto${oQueFazer}`
        : null;
  // O banco só soma ao saldo o que tem data a partir do saldo inicial da conta
  // (regra intencional): antes disso o lançamento aparece no extrato, mas o saldo
  // não muda. Só avisa, nunca trava. Na transferência vale qualquer das pontas; com
  // as duas antes, cita a data mais tardia (a que resolve as duas).
  const pontaAntesDoSaldoInicial =
    form.situacao === "realizado" && ehDataIso(form.dataRealizacao)
      ? contas
          .flatMap((c) =>
            (c.id === form.contaId ||
              (transferencia && c.id === form.contaDestinoId)) &&
            c.saldoInicialEm !== null &&
            form.dataRealizacao < c.saldoInicialEm
              ? [{ nome: c.nome, desde: c.saldoInicialEm }]
              : [],
          )
          .sort((a, b) => (a.desde < b.desde ? 1 : a.desde > b.desde ? -1 : 0))
          .at(0)
      : undefined;
  const avisoDoSaldoInicial = !pontaAntesDoSaldoInicial
    ? null
    : transferencia
      ? `Esta data é anterior ao saldo inicial da conta ${pontaAntesDoSaldoInicial.nome} (${formatarData(pontaAntesDoSaldoInicial.desde)}). A transferência aparece no extrato, mas não muda o saldo dessa conta. Para o saldo contar, ajuste a data do saldo inicial em Contas.`
      : `Esta data é anterior ao saldo inicial da conta (${formatarData(pontaAntesDoSaldoInicial.desde)}). O lançamento aparece no extrato e no resultado, mas não muda o saldo da conta. Para o saldo contar, ajuste a data do saldo inicial em Contas.`;

  const categoriasDoTipo = useMemo(
    () =>
      categorias.filter(
        (c) =>
          c.natureza === naturezaDoTipo(form.tipo) &&
          (c.ativa || c.id === form.categoriaId),
      ),
    [categorias, form.tipo, form.categoriaId],
  );
  const opcoesDeCategoria = useMemo<readonly OpcaoDaLista[]>(
    () => categoriasDoTipo.map((c) => ({ valor: c.id, rotulo: c.nome })),
    [categoriasDoTipo],
  );
  // "Sai de" e "Entra em" listam as mesmas contas; cada campo tem o seu id
  // (e a sua lista), então um nunca escreve no valor do outro.
  const opcoesDeConta = useMemo<readonly OpcaoDaLista[]>(
    () => contasAtivas.map((c) => ({ valor: c.id, rotulo: c.nome })),
    [contasAtivas],
  );

  function atualizar(parcial: Partial<FormularioDoLancamento>) {
    const juntado = { ...formRef.current, ...parcial };
    const proximo = mesTocado.current
      ? juntado
      : comMesQueAcompanhaODinheiro(juntado);
    // Blur/debounce sem mudança não cria outra tentativa. A ref muda no evento,
    // antes de um submit no mesmo tique; nenhum efeito/updater regenera a chave.
    if (JSON.stringify(proximo) !== JSON.stringify(formRef.current)) {
      chaveDaTentativa.current = gerarChaveDaTentativa();
      formRef.current = proximo;
      setForm(proximo);
    }
    setErroDoServidor(null);
  }

  function mudarTipo(tipo: TipoDeLancamento) {
    const categoria = categorias.find((c) => c.id === form.categoriaId);
    atualizar({
      tipo,
      categoriaId:
        categoria && categoria.natureza === naturezaDoTipo(tipo)
          ? form.categoriaId
          : "",
      ...(tipo === "transferencia"
        ? { situacao: "realizado", parcelas: "1", formaPagamento: "" }
        : {}),
    });
  }

  function fechar() {
    if (!enviandoRef.current) aoFechar();
  }

  async function salvar(evento?: { preventDefault: () => void }) {
    evento?.preventDefault();
    if (enviandoRef.current) return;
    descarregarRascunhos();
    setTentouSalvar(true);
    const resultado = validarLancamento(formRef.current, hoje);
    if (!resultado.ok) {
      const { erros: faltando } = resultado;
      // O id de cada campo sai do nome dele: dataX -> x, contaDestinoId ->
      // conta-destino. A ordem de foco é a da tela, decidida pelo ajudante.
      const ids = Object.entries(faltando)
        .filter(([, mensagem]) => mensagem)
        .map(([campo]) => {
          const nome = campo.replace(/^data|Id$/g, "");
          return `fin-lanc-${nome.replace(/(?!^)([A-Z])/g, "-$1").toLowerCase()}`;
        });
      focarPrimeiroCampoComErro(ids);
      return;
    }
    enviandoRef.current = true;
    aoMudarEnviando?.(true);
    setEnviando(true);
    setErroDoServidor(null);
    const erroDePrazo = new Error(
      "A internet demorou demais. O lançamento pode ter sido salvo; se salvar de novo sem mudar os campos, não duplica.",
    );
    // Mesmo conteúdo de uma tentativa que não deu resposta (mesmo em outra
    // abertura do formulário) reaproveita a chave dela: se aquela gravação ainda
    // estiver viva no servidor, esta devolve o mesmo lançamento em vez de somar.
    const conteudo = JSON.stringify(resultado.payload);
    if (autorDaChave.current !== autorId) {
      autorDaChave.current = autorId;
      chaveDaTentativa.current = gerarChaveDaTentativa();
    }
    const chave =
      chaveEmAbertoDoConteudo(autorId, conteudo) ?? chaveDaTentativa.current;
    guardarChaveEmAberto(autorId, conteudo, chave);
    try {
      // O prazo solta a tela, mas não cancela a gravação no servidor.
      const ids = await aguardarComPrazo(
        salvarLancamento({
          ...resultado.payload,
          chave_idempotencia: chave,
        }),
        30_000,
        () => erroDePrazo,
      );
      esquecerChaveEmAberto(autorId, conteudo);
      confirmarVisualmente({
        titulo:
          ids.length > 1
            ? `${ids.length} parcelas lançadas.`
            : "Lançamento salvo.",
        descricao: resultado.payload.descricao,
        valor: resultado.payload.valor,
        sentido:
          resultado.payload.tipo === "transferencia"
            ? 0
            : resultado.payload.tipo === "entrada"
              ? 1
              : -1,
        linhas: [
          {
            rotulo: transferencia ? "Sai de" : "Conta",
            texto:
              contas.find((c) => c.id === resultado.payload.conta_id)?.nome ??
              "—",
          },
          ...(transferencia
            ? [
                {
                  rotulo: "Entra em",
                  texto:
                    contas.find(
                      (c) => c.id === resultado.payload.conta_destino_id,
                    )?.nome ?? "—",
                },
              ]
            : []),
          {
            rotulo: previsto ? "Vencimento" : "Data",
            texto: formatarData(
              resultado.payload.data_realizacao ??
                resultado.payload.data_vencimento ??
                "",
            ),
          },
          {
            rotulo: "Mês de referência",
            texto: formatarData(resultado.payload.data_competencia),
          },
        ],
        ...(transferencia
          ? {
              nota: "O dinheiro muda de conta. O saldo total da loja continua o mesmo; esta transferência fica fora do resultado.",
            }
          : {}),
      });
      aoSalvar(
        ids.length > 1
          ? `${ids.length} parcelas lançadas.`
          : "Lançamento salvo.",
      );
    } catch (erro) {
      // A conexão que cai sem resposta é tão incerta quanto o prazo: o
      // servidor pode ter gravado. A chave da tentativa fica guardada (só o
      // sucesso a esquece), então salvar de novo igual não duplica.
      setErroDoServidor(
        erro === erroDePrazo
          ? erroDePrazo.message
          : ehFalhaDeRedeSemCodigo(erro)
            ? "A conexão caiu antes da resposta. O lançamento pode ter sido salvo; se salvar de novo sem mudar os campos, não duplica."
            : mensagemDeErroFinanceiro(erro),
      );
    } finally {
      enviandoRef.current = false;
      aoMudarEnviando?.(false);
      setEnviando(false);
    }
  }

  const valorDigitado = parseValorBR(form.valor);
  const parcelas = Number(form.parcelas) || 1;
  const parcela =
    valorDigitado !== null && valorDigitado > 0 && parcelas > 1
      ? valorDaParcela(valorDigitado, parcelas)
      : null;

  const rotuloSituacao = receita
    ? { feito: "Já recebido", pendente: "A receber" }
    : { feito: "Já pago", pendente: "A pagar" };

  return (
    <RascunhosBufferizados.Provider value={registroDeRascunhos}>
      <FolhaFinanceira
        titulo="Novo lançamento"
        descricao="Receitas e despesas que não vêm de pedido: aluguel, fornecedor, taxa, conta de luz."
        aoFechar={fechar}
        fecharBloqueado={enviando}
        rodape={
          <div className="flex flex-col gap-3">
            {erroDoServidor ? <EstadoDeErro mensagem={erroDoServidor} /> : null}
            <button
              type="submit"
              form={ID_FORM}
              disabled={enviando}
              className={CLASSE_BOTAO_PRIMARIO}
            >
              {enviando ? "Salvando…" : "Salvar lançamento"}
            </button>
          </div>
        }
      >
        <form
          id={ID_FORM}
          noValidate
          onSubmit={(evento) => {
            void salvar(evento);
          }}
          className="flex flex-col gap-4"
        >
          {aviso ? <EstadoDeErro mensagem={aviso} /> : null}
          <Segmentado<TipoDeLancamento>
            rotulo="Tipo do lançamento"
            valor={form.tipo}
            aoMudar={mudarTipo}
            opcoes={[
              { valor: "saida", rotulo: "Despesa", desabilitada: enviando },
              { valor: "entrada", rotulo: "Receita", desabilitada: enviando },
              {
                valor: "transferencia",
                rotulo: "Transferência",
                desabilitada: enviando,
              },
            ]}
          />

          <Campo
            id="fin-lanc-valor"
            rotulo={parcelas > 1 ? "Valor total (R$)" : "Valor (R$)"}
            erro={erros.valor}
          >
            <LocalBufferedInput
              id="fin-lanc-valor"
              disabled={enviando}
              value={form.valor}
              mask="currency"
              // O valor aqui é sempre positivo (o tipo diz se entra ou sai), mas a
              // máscara tem de CARREGAR o "-" digitado/colado: sem isto ela o
              // descartava e "-10,00" virava +10 gravado. Com o sinal à vista,
              // `validarLancamento` recusa ("Informe um valor maior que zero").
              permiteNegativo
              inputMode="numeric"
              placeholder="0,00"
              autoComplete="off"
              aria-invalid={erros.valor ? true : undefined}
              onFlush={(valor) => atualizar({ valor })}
              className={`${CLASSE_CAMPO} text-xl font-black tabular-nums`}
            />
          </Campo>

          <Campo
            id="fin-lanc-descricao"
            rotulo="Descrição"
            erro={erros.descricao}
          >
            <LocalBufferedInput
              id="fin-lanc-descricao"
              disabled={enviando}
              value={form.descricao}
              maxLength={TAMANHO_MAXIMO_DA_DESCRICAO}
              placeholder={
                transferencia
                  ? "Ex.: depósito do caixa no banco"
                  : receita
                    ? "Ex.: aluguel da vitrine"
                    : "Ex.: aluguel de setembro"
              }
              aria-invalid={erros.descricao ? true : undefined}
              onFlush={(descricao) => atualizar({ descricao })}
              className={CLASSE_CAMPO}
            />
          </Campo>

          {transferencia ? null : (
            <CampoDeEscolha
              id="fin-lanc-categoria"
              rotulo="Categoria"
              placeholder={PLACEHOLDER_DA_ESCOLHA}
              opcoes={opcoesDeCategoria}
              valor={form.categoriaId}
              aoMudar={(categoriaId) => atualizar({ categoriaId })}
              desabilitado={enviando}
              erro={erros.categoriaId}
              ajuda="É a categoria que coloca o valor na linha certa do resultado."
            />
          )}

          <div className={transferencia ? "grid grid-cols-1 gap-5" : ""}>
            <CampoDeEscolha
              id="fin-lanc-conta"
              rotulo={transferencia ? "Sai de" : "Conta"}
              placeholder={PLACEHOLDER_DA_ESCOLHA}
              opcoes={opcoesDeConta}
              valor={form.contaId}
              aoMudar={(contaId) => atualizar({ contaId })}
              desabilitado={enviando}
              erro={erros.contaId}
            />
            {transferencia ? (
              <CampoDeEscolha
                id="fin-lanc-conta-destino"
                rotulo="Entra em"
                placeholder={PLACEHOLDER_DA_ESCOLHA}
                opcoes={opcoesDeConta}
                valor={form.contaDestinoId}
                aoMudar={(contaDestinoId) => atualizar({ contaDestinoId })}
                desabilitado={enviando}
                erro={erros.contaDestinoId}
              />
            ) : null}
          </div>

          {transferencia ? null : (
            <Segmentado<"realizado" | "previsto">
              rotulo="Situação"
              valor={form.situacao}
              aoMudar={(situacao) =>
                atualizar(
                  situacao === "realizado"
                    ? { situacao, parcelas: "1" }
                    : { situacao },
                )
              }
              opcoes={[
                {
                  valor: "realizado",
                  rotulo: rotuloSituacao.feito,
                  desabilitada: enviando,
                },
                {
                  valor: "previsto",
                  rotulo: rotuloSituacao.pendente,
                  desabilitada: enviando,
                },
              ]}
            />
          )}

          <div className="grid grid-cols-1 gap-5">
            {previsto ? (
              <Campo
                id="fin-lanc-vencimento"
                rotulo={parcelas > 1 ? "1º vencimento" : "Vencimento"}
                erro={erros.dataVencimento}
              >
                <input
                  id="fin-lanc-vencimento"
                  disabled={enviando}
                  type="date"
                  value={form.dataVencimento}
                  onChange={(e) =>
                    atualizar({ dataVencimento: e.target.value })
                  }
                  className={CLASSE_CAMPO}
                />
              </Campo>
            ) : (
              <Campo
                id="fin-lanc-realizacao"
                rotulo={
                  transferencia ? "Data" : receita ? "Recebido em" : "Pago em"
                }
                erro={erros.dataRealizacao}
              >
                <input
                  id="fin-lanc-realizacao"
                  disabled={enviando}
                  type="date"
                  value={form.dataRealizacao}
                  max={hoje}
                  onChange={(e) =>
                    atualizar({ dataRealizacao: e.target.value })
                  }
                  className={CLASSE_CAMPO}
                />
              </Campo>
            )}
            <Campo
              id="fin-lanc-competencia"
              rotulo="Mês de referência"
              erro={erros.dataCompetencia}
            >
              <input
                id="fin-lanc-competencia"
                disabled={enviando}
                type="date"
                value={mesDeReferencia}
                onChange={(e) => {
                  mesTocado.current = true;
                  atualizar({ dataCompetencia: e.target.value });
                }}
                className={CLASSE_CAMPO}
              />
            </Campo>
          </div>
          {transferencia ? (
            <p className="-mt-2 text-xs leading-relaxed text-zinc-400">
              Referência do registro. Transferências entre contas ficam fora do
              resultado; não alteram o lucro.
            </p>
          ) : (
            <p className="-mt-2 text-xs leading-relaxed text-zinc-400">
              Mês de referência é o mês a que o valor pertence (o resultado
              conta por ele); pode ser diferente do dia em que o dinheiro se
              mexe. Qualquer dia do mês serve; nos filtros por dia, vale a data
              escolhida.
            </p>
          )}
          {avisoDaConferenciaDoCaixa ? (
            <p
              role="status"
              className={cn(
                "-mt-2 flex items-start gap-2 rounded-xl p-3 text-xs",
                classeDoTexto("atencao"),
              )}
            >
              <AlertTriangle
                aria-hidden="true"
                className="mt-0.5 size-4 shrink-0"
              />
              <span>{avisoDaConferenciaDoCaixa}</span>
            </p>
          ) : null}
          {avisoDoSaldoInicial ? (
            <p
              role="status"
              className={cn(
                "-mt-2 flex items-start gap-2 rounded-xl p-3 text-xs",
                classeDoTexto("atencao"),
              )}
            >
              <AlertTriangle
                aria-hidden="true"
                className="mt-0.5 size-4 shrink-0"
              />
              <span>{avisoDoSaldoInicial}</span>
            </p>
          ) : null}

          {previsto ? (
            <CampoDeEscolha
              id="fin-lanc-parcelas"
              rotulo="Parcelas"
              opcoes={OPCOES_DE_PARCELAS}
              valor={form.parcelas}
              aoMudar={(parcelasEscolhidas) =>
                atualizar({ parcelas: parcelasEscolhidas })
              }
              desabilitado={enviando}
              erro={erros.parcelas}
              ajuda={
                parcela
                  ? `${parcelas}× de ${parcela.exata ? "" : "cerca de "}${formatarBRL(parcela.parcela)} — uma por mês a partir de ${formatarData(form.dataVencimento)}${parcela.exata ? "" : `; a soma fecha em ${formatarBRL(valorDigitado ?? 0)}`}.`
                  : "À vista: um vencimento só."
              }
            />
          ) : null}

          {transferencia ? null : (
            <CampoDeEscolha
              id="fin-lanc-forma"
              rotulo="Forma de pagamento (opcional)"
              opcoes={OPCOES_DE_FORMA}
              valor={form.formaPagamento}
              aoMudar={(formaPagamento) => atualizar({ formaPagamento })}
              desabilitado={enviando}
            />
          )}

          <Campo
            id="fin-lanc-observacao"
            rotulo="Observação (opcional)"
            erro={erros.observacao}
          >
            <LocalBufferedTextarea
              id="fin-lanc-observacao"
              disabled={enviando}
              value={form.observacao}
              maxLength={500}
              rows={2}
              onFlush={(observacao) => atualizar({ observacao })}
              className={`${CLASSE_CAMPO} min-h-[72px] py-2`}
            />
          </Campo>
          <section
            aria-label="Confira antes de salvar"
            className="mt-3 rounded-3xl border border-admin-border bg-admin-raised p-4"
          >
            <h3 className="text-base font-bold text-white">
              Confira antes de salvar
            </h3>
            <dl className="mt-4 flex flex-col gap-4 text-sm">
              <div className="flex flex-wrap justify-between gap-2">
                <dt className="text-zinc-400">Valor total</dt>
                <dd className="text-2xl font-bold">
                  {valorDigitado === null ? (
                    "—"
                  ) : (
                    <Dinheiro valor={valorDigitado} />
                  )}
                </dd>
              </div>
              <div className="flex flex-wrap justify-between gap-2">
                <dt className="text-zinc-400">
                  {previsto
                    ? parcelas > 1
                      ? "1º vencimento"
                      : "Vencimento"
                    : transferencia
                      ? "Data"
                      : receita
                        ? "Recebido em"
                        : "Pago em"}
                </dt>
                <dd className="font-bold">
                  {formatarData(
                    previsto ? form.dataVencimento : form.dataRealizacao,
                  )}
                </dd>
              </div>
              <div className="flex flex-wrap justify-between gap-2">
                <dt className="text-zinc-400">Mês de referência</dt>
                <dd className="font-bold">{formatarData(mesDeReferencia)}</dd>
              </div>
              {transferencia ? (
                <>
                  <div className="flex flex-wrap justify-between gap-2">
                    <dt className="text-zinc-400">Sai de</dt>
                    <dd className="break-words font-bold">
                      {contas.find((c) => c.id === form.contaId)?.nome ?? "—"}
                    </dd>
                  </div>
                  <div className="flex flex-wrap justify-between gap-2">
                    <dt className="text-zinc-400">Entra em</dt>
                    <dd className="break-words font-bold">
                      {contas.find((c) => c.id === form.contaDestinoId)?.nome ??
                        "—"}
                    </dd>
                  </div>
                </>
              ) : null}
              {previsto ? (
                <div className="flex justify-between gap-2">
                  <dt className="text-zinc-400">Parcelas</dt>
                  <dd className="font-bold">{parcelas}×</dd>
                </div>
              ) : null}
            </dl>
          </section>
          {transferencia ? (
            <p className="rounded-2xl bg-violet-400/5 p-3 text-xs leading-relaxed text-zinc-400">
              Sempre realizada, entre contas da loja. Não muda o total da loja e
              fica fora do resultado. Sem categoria, forma ou parcelas.
            </p>
          ) : null}
          {enviando ? (
            <p
              role="status"
              className="rounded-2xl bg-sky-400/5 p-3 text-xs leading-relaxed text-zinc-300"
            >
              Salvando… Os campos e o fechamento estão bloqueados durante o
              envio.
            </p>
          ) : null}
        </form>
      </FolhaFinanceira>
    </RascunhosBufferizados.Provider>
  );
}
