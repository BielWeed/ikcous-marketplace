import {
  AlertTriangle,
  Archive,
  ArrowDownToLine,
  ArrowUpFromLine,
  CircleCheck,
  Info,
} from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

import {
  LocalBufferedInput,
  LocalBufferedTextarea,
} from "@/components/admin/LocalBufferedInput";
import { CampoDeEscolha } from "@/components/admin/primitivos/lista-de-escolha/CampoDeEscolha";
import {
  RascunhosBufferizados,
  useRascunhosBufferizados,
} from "@/components/admin/rascunhos-bufferizados";
import {
  abrirCaixa,
  conferirCaixaDepoisDoReplay,
  fecharCaixa,
  movimentarCaixa,
} from "@/hooks/useFinanceiro";
import {
  VALOR_MAXIMO,
  diferencaDoFechamento,
  ehCaixaJaAberto,
  ehDivergenciaDoCaixa,
  fechamentoFoiDeAgora,
  formatarBRL,
  mensagemDeErroFinanceiro,
  paraCentavos,
  parseValorBR,
} from "@/lib/financeiro";
import { classeDoTexto } from "@/lib/tons-de-estado";
import { cn } from "@/lib/utils";
import {
  CONTA_BANCARIA,
  CONTA_CAIXA_DA_LOJA,
  type CaixaAtual,
  type ContaFinanceira,
  type FechamentoDeCaixa,
} from "@/types/financeiro";
import { FolhaFinanceira } from "./FolhaFinanceira";
import {
  CLASSE_BOTAO_PRIMARIO,
  CLASSE_CAMPO,
  CLASSE_ROTULO_DO_CARTAO,
  Campo,
  Dinheiro,
  EstadoDeErro,
  focarPrimeiroCampoComErro,
  useConfirmacaoFinanceira,
} from "./partes";
import { quandoPorExtenso } from "./partesDoCaixa";
import {
  chaveDaTentativaDoCaixa,
  esquecerTentativaDoCaixa,
  lembrarPedidoDeFechamento,
  pediuEsteFechamentoHaPouco,
} from "./tentativasDoCaixa";

function RodapeDeAcao({
  erro,
  rotulo,
  rotuloEnviando,
  enviando,
  bloqueado = false,
  aoConfirmar,
}: {
  readonly erro: string | null;
  readonly rotulo: string;
  readonly rotuloEnviando: string;
  readonly enviando: boolean;
  /** Falta algo que a tela não resolve sozinha: o botão não registra. */
  readonly bloqueado?: boolean;
  readonly aoConfirmar: () => void;
}) {
  return (
    <div className="flex flex-col gap-3">
      {erro ? <EstadoDeErro mensagem={erro} /> : null}
      <button
        type="button"
        disabled={enviando || bloqueado}
        onClick={aoConfirmar}
        className={CLASSE_BOTAO_PRIMARIO}
      >
        {enviando ? rotuloEnviando : rotulo}
      </button>
    </div>
  );
}

/** Estado de envio com trava síncrona contra toque duplo. */
function useEnvio(
  aoMudarEnviando?: (enviando: boolean) => void,
  aoDivergir?: (erro: unknown) => Promise<void>,
) {
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const trava = useRef(false);
  async function enviar(acao: () => Promise<void>) {
    if (trava.current) return;
    trava.current = true;
    aoMudarEnviando?.(true);
    setEnviando(true);
    setErro(null);
    try {
      await acao();
    } catch (falha) {
      if (
        aoDivergir &&
        (ehDivergenciaDoCaixa(falha) || ehCaixaJaAberto(falha))
      ) {
        try {
          await aoDivergir(falha);
        } catch (falhaDaRecarga) {
          setErro(
            `${mensagemDeErroFinanceiro(falha)} ${mensagemDeErroFinanceiro(falhaDaRecarga)}`,
          );
        }
      } else setErro(mensagemDeErroFinanceiro(falha));
    } finally {
      trava.current = false;
      setEnviando(false);
      aoMudarEnviando?.(false);
    }
  }
  return { enviando, erro, enviar };
}

/** "Abrir caixa": o dinheiro CONTADO na gaveta vira o valor de abertura. */
export function AbrirCaixaFolha({
  contas,
  lerSaldoDoCaixa,
  aoReconciliar,
  aoMudarEnviando,
  aoFechar,
  aoSalvar,
  aoMudarSujo,
}: {
  readonly contas: readonly ContaFinanceira[];
  readonly lerSaldoDoCaixa?: () => Promise<number | null>;
  readonly aoReconciliar: (mensagem: string) => Promise<void>;
  readonly aoMudarEnviando?: (enviando: boolean) => void;
  readonly aoFechar: () => void;
  readonly aoSalvar: (mensagem: string) => void;
  readonly aoMudarSujo: (sujo: boolean) => void;
}) {
  const confirmarVisualmente = useConfirmacaoFinanceira();
  const contaDoCaixa = contas.find((c) => c.id === CONTA_CAIXA_DA_LOJA);
  const nomeDaConta = contaDoCaixa?.nome ?? "Caixa da loja";
  const [saldoRelido, setSaldoRelido] = useState<number | null | undefined>(
    undefined,
  );
  const [avisoDeMudanca, setAvisoDeMudanca] = useState<{
    readonly anterior: number | null;
    readonly novo: number;
  } | null>(null);
  const saldoDoSistema =
    saldoRelido !== undefined ? saldoRelido : (contaDoCaixa?.saldo ?? null);
  const [valor, setValor] = useState("");
  const valorRef = useRef("");
  const { registro: registroDeRascunhos, descarregarRascunhos } =
    useRascunhosBufferizados({ propagarAoPai: true });
  const atualizarValor = (proximo: string) => {
    valorRef.current = proximo;
    setValor(proximo);
  };
  const [tentou, setTentou] = useState(false);
  const montadoRef = useRef(true);
  useEffect(() => {
    montadoRef.current = true;
    return () => {
      montadoRef.current = false;
    };
  }, []);
  const { enviando, erro, enviar } = useEnvio(
    aoMudarEnviando,
    async (falha) => {
      // 23505 cai na frase genérica de "dados recusados"; aqui o motivo é um só.
      await aoReconciliar(
        ehCaixaJaAberto(falha)
          ? "Este caixa já está aberto."
          : mensagemDeErroFinanceiro(falha),
      );
    },
  );

  useLayoutEffect(() => {
    aoMudarSujo(valor !== "");
  }, [valor, aoMudarSujo]);

  const numero = parseValorBR(valor);
  const erroValor =
    tentou && (numero === null || numero < 0)
      ? "Conte o dinheiro da gaveta e informe o valor (pode ser 0,00)."
      : tentou && numero !== null && numero > VALOR_MAXIMO
        ? "Valor acima do limite."
        : undefined;
  const diferencaNaAbertura =
    saldoDoSistema !== null &&
    numero !== null &&
    numero >= 0 &&
    numero <= VALOR_MAXIMO
      ? diferencaDoFechamento(saldoDoSistema, numero)
      : null;

  function confirmar() {
    descarregarRascunhos();
    setTentou(true);
    const numeroAtual = parseValorBR(valorRef.current);
    if (numeroAtual === null || numeroAtual < 0 || numeroAtual > VALOR_MAXIMO) {
      focarPrimeiroCampoComErro(["fin-caixa-abertura"]);
      return;
    }
    void enviar(async () => {
      setAvisoDeMudanca(null);
      let saldoConferido = saldoDoSistema;
      if (lerSaldoDoCaixa) {
        try {
          const saldoAgora = await lerSaldoDoCaixa();
          if (!montadoRef.current) return;
          if (saldoAgora !== null) {
            const mudou =
              saldoDoSistema === null
                ? paraCentavos(saldoAgora) !== paraCentavos(numeroAtual)
                : paraCentavos(saldoAgora) !== paraCentavos(saldoDoSistema);
            if (mudou) {
              setAvisoDeMudanca({
                anterior: saldoDoSistema,
                novo: saldoAgora,
              });
              setSaldoRelido(saldoAgora);
              return;
            }
            saldoConferido = saldoAgora;
          }
        } catch {
          // Sem internet ou falha na consulta: mantém o comportamento atual
          // para não travar a abertura do caixa.
        }
      }
      await abrirCaixa({
        valorAbertura: numeroAtual,
        contaId: CONTA_CAIXA_DA_LOJA,
      });
      const diferencaFinal =
        saldoConferido !== null
          ? diferencaDoFechamento(saldoConferido, numeroAtual)
          : null;
      if (
        saldoConferido !== null &&
        diferencaFinal &&
        diferencaFinal.situacao !== "bateu"
      ) {
        const valorDiferenca = Math.abs(diferencaFinal.diferenca);
        const faltou = diferencaFinal.situacao === "quebra";
        confirmarVisualmente({
          titulo: "Caixa aberto com diferença.",
          descricao: nomeDaConta,
          valor: numeroAtual,
          rotuloValor: "Troco inicial",
          linhas: [
            {
              rotulo: "O sistema tinha na gaveta",
              texto: <Dinheiro valor={saldoConferido} />,
            },
            {
              rotulo: "Diferença lançada na abertura",
              texto: (
                <>
                  {faltou ? "Falta de " : "Sobra de "}
                  <Dinheiro valor={valorDiferenca} />
                </>
              ),
            },
          ],
          nota: faltou
            ? "A falta foi lançada automaticamente no sistema (como quebra de caixa se o caixa já foi fechado antes)."
            : "A sobra foi lançada automaticamente como entrada fora do lucro.",
        });
        aoSalvar(
          faltou
            ? `Caixa aberto com falta de ${formatarBRL(valorDiferenca)}.`
            : `Caixa aberto com sobra de ${formatarBRL(valorDiferenca)}.`,
        );
        return;
      }
      confirmarVisualmente({
        titulo: "Caixa aberto.",
        descricao: nomeDaConta,
        valor: numeroAtual,
        rotuloValor: "Troco inicial",
        linhas: [
          {
            rotulo: "Troco inicial",
            texto: "Notas e moedas contadas na abertura",
          },
        ],
      });
      aoSalvar("Caixa aberto.");
    });
  }

  return (
    <RascunhosBufferizados.Provider value={registroDeRascunhos}>
      <FolhaFinanceira
        titulo="Abrir caixa"
        icone={Archive}
        matiz="#2DD4BF"
        descricao="Antes de vender, conte o dinheiro da gaveta."
        aoFechar={aoFechar}
        fecharBloqueado={enviando}
        rodape={
          <RodapeDeAcao
            erro={erro}
            rotulo="Abrir caixa"
            rotuloEnviando="Abrindo…"
            enviando={enviando}
            aoConfirmar={confirmar}
          />
        }
      >
        <div className="flex flex-col gap-4">
          <Campo
            id="fin-caixa-abertura"
            rotulo="Dinheiro na gaveta (R$)"
            erro={erroValor}
            ajuda="Troco inicial: notas e moedas contadas. Pode ser 0,00."
          >
            <LocalBufferedInput
              id="fin-caixa-abertura"
              value={valor}
              mask="currency"
              // O servidor recusa abertura negativa, mas a máscara tem de CARREGAR o "-"
              // digitado/colado: sem isto ela o descartava e "-10,00" virava +10 gravado.
              // Com o sinal à vista, a validação recusa (`numero < 0`).
              permiteNegativo
              inputMode="numeric"
              placeholder="0,00"
              autoComplete="off"
              onFlush={atualizarValor}
              className={`${CLASSE_CAMPO} text-xl font-black tabular-nums`}
            />
          </Campo>
          <p className="text-xs text-zinc-400">
            Conta: <strong className="text-zinc-300">{nomeDaConta}</strong>
          </p>
          {avisoDeMudanca !== null ? (
            <p
              role="alert"
              className={cn(
                "flex items-start gap-2 rounded-xl border border-amber-400/30 bg-amber-500/10 p-3 text-xs",
                classeDoTexto("atencao"),
              )}
            >
              <AlertTriangle
                aria-hidden="true"
                className="mt-0.5 size-4 shrink-0"
              />
              <span>
                {avisoDeMudanca.anterior !== null ? (
                  <>
                    O valor que o sistema tem na gaveta mudou de{" "}
                    <Dinheiro valor={avisoDeMudanca.anterior} /> para{" "}
                    <Dinheiro valor={avisoDeMudanca.novo} /> enquanto esta tela
                    estava aberta. Confira o novo valor e toque em Abrir caixa
                    de novo para confirmar.
                  </>
                ) : (
                  <>
                    O sistema tem <Dinheiro valor={avisoDeMudanca.novo} /> na
                    gaveta agora — diferente do valor informado. Confira a
                    diferença abaixo e toque em Abrir caixa de novo para
                    confirmar.
                  </>
                )}
              </span>
            </p>
          ) : null}
          {saldoDoSistema !== null ? (
            <dl className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
              <dt className="text-zinc-400">O sistema tem na gaveta</dt>
              <dd className="text-xl font-bold">
                <Dinheiro valor={saldoDoSistema} />
              </dd>
            </dl>
          ) : null}
          {diferencaNaAbertura && diferencaNaAbertura.situacao !== "bateu" ? (
            <p
              role="status"
              className={cn(
                "flex items-start gap-2 rounded-xl p-3 text-xs",
                classeDoTexto("atencao"),
              )}
            >
              <AlertTriangle
                aria-hidden="true"
                className="mt-0.5 size-4 shrink-0"
              />
              <span>
                {diferencaNaAbertura.situacao === "quebra" ? (
                  <>
                    Faltam{" "}
                    <Dinheiro valor={Math.abs(diferencaNaAbertura.diferenca)} />{" "}
                    em relação ao sistema. Se o caixa já foi fechado antes, a
                    diferença fica registrada como quebra de caixa e pesa no
                    resultado. Se esse dinheiro foi para o banco ou outra conta,
                    registre antes uma transferência do Caixa para essa conta
                    (em Novo lançamento, escolha Transferência): isso evita a
                    quebra. Se saiu dinheiro da gaveta antes de abrir (uma
                    despesa ou um pagamento), registre a saída em Novo
                    lançamento antes de abrir o caixa.
                  </>
                ) : (
                  <>
                    Sobram{" "}
                    <Dinheiro valor={Math.abs(diferencaNaAbertura.diferenca)} />{" "}
                    em relação ao sistema. A sobra fica registrada como entrada
                    fora do lucro.
                  </>
                )}
              </span>
            </p>
          ) : null}
        </div>
      </FolhaFinanceira>
    </RascunhosBufferizados.Provider>
  );
}

/** Sangria (tira dinheiro da gaveta) ou suprimento (coloca troco). */
export function MovimentarCaixaFolha({
  autorId,
  aoReconciliar,
  aoMudarEnviando,
  sessaoId,
  movimento,
  esperado,
  contas,
  contaDoCaixa,
  aoFechar,
  aoSalvar,
  aoMudarSujo,
}: {
  readonly autorId: string | null;
  readonly aoReconciliar: (mensagem: string) => Promise<void>;
  readonly aoMudarEnviando: (enviando: boolean) => void;
  readonly sessaoId: string;
  readonly movimento: "sangria" | "suprimento";
  /**
   * O esperado de quando a folha abriu. É só informação: outro aparelho pode
   * ter registrado venda ou sangria depois, então ele NUNCA trava o botão (o
   * servidor confere o dinheiro de agora ao registrar e recusa o que passa dele).
   * `null` = a leitura do caixa falhou e o valor guardado pode estar velho: a
   * tela nem o mostra.
   */
  readonly esperado: number | null;
  readonly contas: readonly ContaFinanceira[];
  readonly contaDoCaixa: string | null;
  readonly aoFechar: () => void;
  readonly aoSalvar: (mensagem: string, tom?: "sucesso" | "informacao") => void;
  readonly aoMudarSujo: (sujo: boolean) => void;
}) {
  const confirmarVisualmente = useConfirmacaoFinanceira();
  const sangria = movimento === "sangria";
  const [valor, setValor] = useState("");
  const [descricao, setDescricao] = useState("");
  const valorRef = useRef("");
  const descricaoRef = useRef("");
  const { registro: registroDeRascunhos, descarregarRascunhos } =
    useRascunhosBufferizados({ propagarAoPai: true });
  const atualizarValor = (proximo: string) => {
    valorRef.current = proximo;
    setValor(proximo);
  };
  const atualizarDescricao = (proxima: string) => {
    descricaoRef.current = proxima;
    setDescricao(proxima);
  };
  // null = a lojista ainda não mexeu: vale o padrão (Conta bancária).
  const [contaEscolhida, setContaEscolhida] = useState<string | null>(null);
  const chave = useRef<string | null>(null);
  const [tentou, setTentou] = useState(false);
  function esquecer() {
    esquecerTentativaDoCaixa(autorId, sessaoId, movimento, chave.current);
    chave.current = null;
  }
  const { enviando, erro, enviar } = useEnvio(
    aoMudarEnviando,
    async (falha) => {
      await aoReconciliar(mensagemDeErroFinanceiro(falha));
      esquecer();
    },
  );

  // O servidor, sem conta, lançaria a contrapartida na Conta bancária: a tela
  // não oferece "nenhuma" e mostra de antemão para onde o dinheiro vai.
  const outrasContas = contas.filter((c) => c.ativa && c.id !== contaDoCaixa);
  const contaPadrao = outrasContas.some((c) => c.id === CONTA_BANCARIA)
    ? CONTA_BANCARIA
    : "";
  const contrapartida = contaEscolhida ?? contaPadrao;
  const contrapartidaValida = outrasContas.some((c) => c.id === contrapartida);
  // Lista vazia = ainda não chegou (ou falhou): toda loja tem as duas contas
  // de sistema. Só com a lista carregada "nenhuma outra conta" é verdade.
  const contasChegaram = contas.length > 0;
  const semContaDeDestino = contasChegaram && outrasContas.length === 0;
  const semOpcaoDeConta = outrasContas.length === 0;

  useLayoutEffect(() => {
    aoMudarSujo(
      valor !== "" ||
        descricao.trim() !== "" ||
        (contaEscolhida !== null && contaEscolhida !== contaPadrao),
    );
  }, [valor, descricao, contaEscolhida, contaPadrao, aoMudarSujo]);

  const numero = parseValorBR(valor);
  const erroValor =
    tentou && (numero === null || numero <= 0)
      ? "Informe um valor maior que zero."
      : tentou && numero !== null && numero > VALOR_MAXIMO
        ? "Valor acima do limite."
        : undefined;
  // Aviso, não trava: o esperado é o da abertura da folha (ver a prop).
  const passaDoEsperado =
    sangria &&
    esperado !== null &&
    numero !== null &&
    Math.round(numero * 100) > Math.round(esperado * 100);
  const esperadoIncerto = sangria && esperado === null;

  const erroConta = !contasChegaram
    ? "As contas ainda não carregaram. Aguarde um instante ou atualize a página."
    : semContaDeDestino
      ? `Não há outra conta ativa ${sangria ? "para receber" : "de onde tirar"} esse dinheiro. Crie ou reative uma conta em Contas e categorias antes de registrar.`
      : tentou && !contrapartidaValida
        ? `Escolha a conta de ${sangria ? "destino" : "origem"}.`
        : undefined;

  function confirmar() {
    descarregarRascunhos();
    setTentou(true);
    const numeroAtual = parseValorBR(valorRef.current);
    if (
      numeroAtual === null ||
      numeroAtual <= 0 ||
      numeroAtual > VALOR_MAXIMO
    ) {
      focarPrimeiroCampoComErro(["fin-caixa-mov-valor"]);
      return;
    }
    if (!contrapartidaValida) {
      focarPrimeiroCampoComErro(["fin-caixa-mov-conta"]);
      return;
    }
    const descricaoAtual = descricaoRef.current.trim();
    void enviar(async () => {
      // Campos podem mudar, identidade não: o servidor devolve o original
      // ou recusa a divergência, sem gravar uma segunda transferência.
      chave.current ??= chaveDaTentativaDoCaixa(autorId, sessaoId, movimento);
      const enviada = {
        sessaoId,
        chave: chave.current,
        tipo: movimento,
        valor: numeroAtual,
        descricao:
          descricaoAtual ||
          (sangria ? "Sangria do caixa" : "Suprimento do caixa"),
        contaContrapartida: contrapartida,
      };
      const resultado = await movimentarCaixa(enviada);
      esquecer();
      if (resultado.status !== "realizado") {
        aoSalvar(
          "Operação localizada no histórico. Confira a situação do lançamento antes de tentar de novo.",
          "informacao",
        );
        return;
      }
      if (resultado.replay) {
        aoSalvar(
          sangria
            ? "Esta sangria já estava registrada por uma tentativa anterior; nada novo foi gravado. Se esta é outra sangria, registre de novo."
            : "Este suprimento já estava registrado por uma tentativa anterior; nada novo foi gravado. Se este é outro suprimento, registre de novo.",
          "informacao",
        );
        return;
      }
      confirmarVisualmente({
        titulo: sangria ? "Sangria registrada." : "Suprimento registrado.",
        descricao: enviada.descricao,
        valor: enviada.valor,
        sentido: sangria ? -1 : 1,
        linhas: [
          {
            rotulo: sangria ? "Saiu de" : "Entrou em",
            texto:
              contas.find((c) => c.id === contaDoCaixa)?.nome ??
              "Caixa da loja",
          },
          {
            rotulo: "Contrapartida",
            texto:
              contas.find((c) => c.id === enviada.contaContrapartida)?.nome ??
              "Conta da loja",
          },
        ],
      });
      aoSalvar(sangria ? "Sangria registrada." : "Suprimento registrado.");
    });
  }

  return (
    <RascunhosBufferizados.Provider value={registroDeRascunhos}>
      <FolhaFinanceira
        titulo={sangria ? "Sangria" : "Suprimento"}
        icone={sangria ? ArrowUpFromLine : ArrowDownToLine}
        matiz={sangria ? "#FF9F5A" : "#2DD4BF"}
        descricao={
          sangria
            ? "Tirar dinheiro da gaveta: banco ou cofre."
            : "Colocar troco na gaveta."
        }
        aoFechar={aoFechar}
        fecharBloqueado={enviando}
        rodape={
          <RodapeDeAcao
            erro={erro}
            rotulo={sangria ? "Registrar sangria" : "Registrar suprimento"}
            rotuloEnviando="Registrando…"
            enviando={enviando}
            bloqueado={semOpcaoDeConta}
            aoConfirmar={confirmar}
          />
        }
      >
        <div className="flex flex-col gap-4">
          <Campo id="fin-caixa-mov-valor" rotulo="Valor (R$)" erro={erroValor}>
            <LocalBufferedInput
              id="fin-caixa-mov-valor"
              value={valor}
              mask="currency"
              // O servidor recusa valor <= 0, mas a máscara tem de CARREGAR o "-": sem isto
              // "-10,00" virava +10 registrado (sangria ou suprimento de +10). Com o sinal
              // à vista, a validação recusa (`numero <= 0`).
              permiteNegativo
              inputMode="numeric"
              placeholder="0,00"
              autoComplete="off"
              onFlush={atualizarValor}
              className={`${CLASSE_CAMPO} text-xl font-black tabular-nums`}
            />
          </Campo>
          {sangria && esperado !== null ? (
            <dl className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
              <dt className="text-zinc-400">Esperado na gaveta</dt>
              <dd className="text-xl font-bold">
                <Dinheiro valor={esperado} />
              </dd>
            </dl>
          ) : null}
          {esperadoIncerto ? (
            <p
              className={cn(
                "flex items-start gap-2 rounded-xl p-3 text-xs",
                classeDoTexto("atencao"),
              )}
            >
              <AlertTriangle
                aria-hidden="true"
                className="mt-0.5 size-4 shrink-0"
              />
              <span>
                Não deu para atualizar o esperado na gaveta, então o valor pode
                estar desatualizado. Se puder, feche esta tela e atualize o
                caixa antes de registrar. Você ainda pode registrar a retirada;
                o sistema confere o valor ao registrar.
              </span>
            </p>
          ) : null}
          {passaDoEsperado && esperado !== null ? (
            <p
              className={cn(
                "flex items-start gap-2 rounded-xl p-3 text-xs",
                classeDoTexto("atencao"),
              )}
            >
              <AlertTriangle
                aria-hidden="true"
                className="mt-0.5 size-4 shrink-0"
              />
              <span>
                É mais do que o esperado na gaveta (
                <Dinheiro valor={esperado} />) quando esta tela abriu. Se outro
                aparelho registrou venda em dinheiro depois, o sistema considera
                o dinheiro de agora ao registrar e só recusa se não houver o
                suficiente. Confira a contagem.
              </span>
            </p>
          ) : null}
          <Campo id="fin-caixa-mov-descricao" rotulo="Descrição">
            <LocalBufferedInput
              id="fin-caixa-mov-descricao"
              value={descricao}
              maxLength={140}
              placeholder={
                sangria ? "Ex.: depósito no banco" : "Ex.: troco para o dia"
              }
              onFlush={atualizarDescricao}
              className={CLASSE_CAMPO}
            />
          </Campo>
          <CampoDeEscolha
            id="fin-caixa-mov-conta"
            rotulo={sangria ? "Para onde foi" : "De onde veio"}
            erro={erroConta}
            ajuda={
              sangria
                ? "Escolha a conta que recebeu o dinheiro. O valor muda de conta, sem virar despesa."
                : "Escolha a conta de onde veio o dinheiro. O valor muda de conta, sem virar despesa."
            }
            valor={contrapartida}
            aoMudar={setContaEscolhida}
            // Contrapartida fora da lista (sem Conta bancária ativa) mostra o
            // placeholder: o vazio não é opção, a conta é obrigatória. Sem
            // nenhuma outra conta, não há o que abrir; com a lista ainda por
            // chegar, não se afirma que falta conta.
            desabilitado={semOpcaoDeConta}
            placeholder={
              semContaDeDestino
                ? "Nenhuma outra conta ativa"
                : "Escolha uma conta"
            }
            opcoes={outrasContas.map((c) => ({ valor: c.id, rotulo: c.nome }))}
          />
        </div>
      </FolhaFinanceira>
    </RascunhosBufferizados.Provider>
  );
}

/** O que a folha mostra depois da resposta do banco. */
interface ResultadoDoFechamento {
  readonly fechamento: FechamentoDeCaixa;
  /** `null` = fechou agora. Senão, o caixa já estava fechado antes. */
  readonly jaEstavaFechado: {
    readonly fechadoEm: string | null;
    /** `undefined` = não deu para conferir o caixa de agora. */
    readonly caixaAbertoAgora: string | null | undefined;
    /**
     * Esta folha (ou uma anterior deste aparelho, há poucos minutos) já tinha
     * pedido antes (a 1ª resposta pode ter se perdido). Sem conferir o caixa
     * de agora, aí não dá para dizer se foi ela mesma.
     */
    readonly estaFolhaJaPediu: boolean;
  } | null;
}

/**
 * Como o fechamento terminou, para o aviso da tela: `agora`, `antes` (o caixa
 * já estava fechado) ou `sem-confirmar` (está fechado, mas não deu para saber
 * se foi este pedido ou um de antes).
 */
type ComoFechou = "agora" | "antes" | "sem-confirmar";

const TRAVA_CONFIRMAR_DIFERENCA_MS = 700;

interface ConfirmacaoDeDiferenca {
  readonly contadoCentavos: number;
  readonly esperadoCentavos: number;
  readonly contado: number;
  readonly esperado: number;
  readonly diferencaAbsoluta: number;
  readonly situacao: "quebra" | "sobra";
  readonly armadaEm: number;
}

function semConfirmarQuando(
  jaEstavaFechado: ResultadoDoFechamento["jaEstavaFechado"],
): boolean {
  return (
    jaEstavaFechado !== null &&
    jaEstavaFechado.caixaAbertoAgora === undefined &&
    jaEstavaFechado.estaFolhaJaPediu
  );
}

/**
 * "Fechar caixa": a lojista conta a gaveta, a tela compara com o esperado
 * na hora e explica o que acontece com a diferença. Depois de fechado, a
 * folha mostra o resultado que o SERVIDOR calculou (pode ter entrado venda
 * em dinheiro enquanto ela contava).
 *
 * Tela velha (o caixa já fechou em outro aparelho, mesmo valor): o banco
 * devolve aquele fechamento antigo com `replay`. A folha diz a verdade (nada
 * fechou agora) e a tela relê o caixa, para aparecer o que está aberto hoje.
 */
export function FecharCaixaFolha({
  lerCaixaAtual,
  aoReconciliar,
  aoMudarEnviando,
  autorId,
  caixa,
  aoFechar,
  aoFechado,
  aoMudarSujo,
}: {
  readonly lerCaixaAtual?: () => Promise<CaixaAtual | null>;
  readonly aoReconciliar: (mensagem: string) => Promise<void>;
  readonly aoMudarEnviando: (enviando: boolean) => void;
  /** Conta de quem fecha: o pedido lembrado entre aberturas da folha é dela. */
  readonly autorId: string | null;
  readonly caixa: CaixaAtual;
  readonly aoFechar: () => void;
  /**
   * Chamado assim que o servidor responde (a tela atualiza por baixo).
   * `antes`: o caixa já estava fechado, nada fechou agora. `sem-confirmar`:
   * está fechado, mas não deu para saber se foi agora ou antes.
   */
  readonly aoFechado: (como: ComoFechou) => void;
  readonly aoMudarSujo: (sujo: boolean) => void;
}) {
  const [valor, setValor] = useState("");
  const [observacao, setObservacao] = useState("");
  const valorRef = useRef("");
  const observacaoRef = useRef("");
  const { registro: registroDeRascunhos, descarregarRascunhos } =
    useRascunhosBufferizados({ propagarAoPai: true });
  const [confirmacaoDiferenca, setConfirmacaoDiferenca] =
    useState<ConfirmacaoDeDiferenca | null>(null);
  const [diferencaLiberada, setDiferencaLiberada] = useState(false);
  // Espelho síncrono do estado acima: o campo avisa a digitação entre duas
  // renderizações, e o toque em "Fechar" precisa ler o par já armado. Só se
  // escreve junto de `setConfirmacaoDiferenca` (arma e desarma), nunca no render.
  const confirmacaoDiferencaRef = useRef<ConfirmacaoDeDiferenca | null>(null);

  const desarmarDiferenca = () => {
    confirmacaoDiferencaRef.current = null;
    setConfirmacaoDiferenca(null);
    setDiferencaLiberada(false);
  };

  const desarmarSeValorMudou = (proximo: string) => {
    const atual = confirmacaoDiferencaRef.current;
    if (!atual) return;
    const numero = parseValorBR(proximo);
    if (numero !== null && paraCentavos(numero) === atual.contadoCentavos) {
      return;
    }
    desarmarDiferenca();
  };

  const atualizarValor = (proximo: string) => {
    valorRef.current = proximo;
    setValor(proximo);
    desarmarSeValorMudou(proximo);
  };
  const atualizarObservacao = (proxima: string) => {
    observacaoRef.current = proxima;
    setObservacao(proxima);
  };
  const [tentou, setTentou] = useState(false);
  const [esperadoAtual, setEsperadoAtual] = useState(caixa.esperado);
  const [avisoDeMudanca, setAvisoDeMudanca] = useState<{
    readonly anterior: number;
    readonly novo: number;
  } | null>(null);
  const [resultado, setResultado] = useState<ResultadoDoFechamento | null>(
    null,
  );
  const montadoRef = useRef(true);
  useEffect(() => {
    montadoRef.current = true;
    return () => {
      montadoRef.current = false;
    };
  }, []);
  useEffect(() => {
    if (!confirmacaoDiferenca) {
      setDiferencaLiberada(false);
      return;
    }
    const timer = setTimeout(() => {
      setDiferencaLiberada(true);
    }, TRAVA_CONFIRMAR_DIFERENCA_MS);
    return () => clearTimeout(timer);
  }, [confirmacaoDiferenca]);
  // Esta folha já mandou um fechamento (a resposta pode ter se perdido): só
  // então um `replay` pode ser a repetição legítima do pedido dela. Fechar a
  // folha e abrir de novo não apaga isso: o pedido fica lembrado na aba
  // (`pediuEsteFechamentoHaPouco`), da mesma conta, caixa e valor.
  const jaPediu = useRef(false);
  const { enviando, erro, enviar } = useEnvio(
    aoMudarEnviando,
    async (falha) => {
      await aoReconciliar(mensagemDeErroFinanceiro(falha));
    },
  );

  useLayoutEffect(() => {
    aoMudarSujo(
      resultado === null && (valor !== "" || observacao.trim() !== ""),
    );
  }, [valor, observacao, resultado, aoMudarSujo]);

  const contado = parseValorBR(valor);
  const erroValor =
    tentou && (contado === null || contado < 0)
      ? "Conte a gaveta e informe o valor (pode ser 0,00)."
      : tentou && contado !== null && contado > VALOR_MAXIMO
        ? "Valor acima do limite."
        : undefined;
  const previa =
    contado !== null && contado >= 0
      ? diferencaDoFechamento(esperadoAtual, contado)
      : null;

  function confirmar() {
    descarregarRascunhos();
    setTentou(true);
    const contadoAtual = parseValorBR(valorRef.current);
    if (
      contadoAtual === null ||
      contadoAtual < 0 ||
      contadoAtual > VALOR_MAXIMO
    ) {
      desarmarDiferenca();
      focarPrimeiroCampoComErro(["fin-caixa-contado"]);
      return;
    }
    const contadoCentavos = paraCentavos(contadoAtual);
    const esperadoCentavos = paraCentavos(esperadoAtual);
    if (contadoCentavos !== esperadoCentavos) {
      const armada = confirmacaoDiferencaRef.current;
      const mesmoParArmado =
        armada !== null &&
        armada.contadoCentavos === contadoCentavos &&
        armada.esperadoCentavos === esperadoCentavos;
      if (!mesmoParArmado) {
        const { diferenca, situacao } = diferencaDoFechamento(
          esperadoAtual,
          contadoAtual,
        );
        const novaConfirmacao: ConfirmacaoDeDiferenca = {
          contadoCentavos,
          esperadoCentavos,
          contado: contadoAtual,
          esperado: esperadoAtual,
          diferencaAbsoluta: Math.abs(diferenca),
          situacao: situacao === "sobra" ? "sobra" : "quebra",
          armadaEm: Date.now(),
        };
        setAvisoDeMudanca(null);
        confirmacaoDiferencaRef.current = novaConfirmacao;
        setConfirmacaoDiferenca(novaConfirmacao);
        setDiferencaLiberada(false);
        return;
      }
      if (
        !diferencaLiberada &&
        Date.now() - armada.armadaEm < TRAVA_CONFIRMAR_DIFERENCA_MS
      ) {
        return;
      }
    } else if (confirmacaoDiferencaRef.current !== null) {
      desarmarDiferenca();
    }
    const observacaoAtual = observacaoRef.current.trim() || null;
    void enviar(async () => {
      setAvisoDeMudanca(null);
      if (lerCaixaAtual) {
        try {
          const caixaAgora = await lerCaixaAtual();
          if (!montadoRef.current) return;
          if (
            caixaAgora &&
            caixaAgora.id === caixa.id &&
            paraCentavos(caixaAgora.esperado) !== paraCentavos(esperadoAtual)
          ) {
            desarmarDiferenca();
            setAvisoDeMudanca({
              anterior: esperadoAtual,
              novo: caixaAgora.esperado,
            });
            setEsperadoAtual(caixaAgora.esperado);
            return;
          }
        } catch {
          // Sem internet ou falha na consulta: mantém o comportamento atual
          // para não travar o fechamento do caixa.
        }
      }
      const estaFolhaJaPediu =
        jaPediu.current ||
        pediuEsteFechamentoHaPouco(autorId, caixa.id, contadoAtual);
      jaPediu.current = true;
      lembrarPedidoDeFechamento(autorId, caixa.id, contadoAtual);
      const fechamento = await fecharCaixa({
        sessaoId: caixa.id,
        valorContado: contadoAtual,
        observacao: observacaoAtual,
      });
      let conferido: Awaited<
        ReturnType<typeof conferirCaixaDepoisDoReplay>
      > | null = null;
      if (fechamento.replay) {
        try {
          conferido = await conferirCaixaDepoisDoReplay(fechamento.id);
        } catch {
          // Sem conferir, a folha não afirma que fechou agora: manda conferir.
          conferido = null;
        }
      }
      const caixaAbertoAgora = conferido ? conferido.caixaAbertoId : undefined;
      const deAgora = fechamentoFoiDeAgora({
        fechamento,
        estaFolhaJaPediu,
        caixaAbertoAgora,
      });
      const jaEstavaFechado = deAgora
        ? null
        : {
            fechadoEm: conferido?.fechadoEm ?? null,
            caixaAbertoAgora,
            estaFolhaJaPediu,
          };
      setResultado({ fechamento, jaEstavaFechado });
      aoFechado(
        deAgora
          ? "agora"
          : semConfirmarQuando(jaEstavaFechado)
            ? "sem-confirmar"
            : "antes",
      );
    });
  }

  // Conferência falhou e esta folha já tinha pedido: pode ter sido ela mesma,
  // segundos antes (resposta perdida), ou outro aparelho. Não afirma nenhum.
  if (resultado && semConfirmarQuando(resultado.jaEstavaFechado)) {
    const { fechamento } = resultado;
    return (
      <FolhaFinanceira
        titulo="Caixa fechado"
        icone={AlertTriangle}
        matiz="#FF9F5A"
        aoFechar={aoFechar}
        rodape={
          <button
            type="button"
            onClick={aoFechar}
            className={CLASSE_BOTAO_PRIMARIO}
          >
            Concluir
          </button>
        }
      >
        <div className="flex flex-col gap-4">
          <p className="text-sm leading-relaxed text-zinc-300">
            {"O caixa está fechado ("}
            <Dinheiro valor={fechamento.contado} />
            {
              " contados). Não deu para confirmar se foi agora ou antes. Confira o histórico."
            }
          </p>
        </div>
      </FolhaFinanceira>
    );
  }

  if (resultado?.jaEstavaFechado) {
    const { fechamento } = resultado;
    const { fechadoEm, caixaAbertoAgora } = resultado.jaEstavaFechado;
    const quando = quandoPorExtenso(fechadoEm);
    return (
      <FolhaFinanceira
        titulo="Caixa já estava fechado"
        icone={AlertTriangle}
        matiz="#FF9F5A"
        aoFechar={aoFechar}
        rodape={
          <button
            type="button"
            onClick={aoFechar}
            className={CLASSE_BOTAO_PRIMARIO}
          >
            Concluir
          </button>
        }
      >
        <div className="flex flex-col gap-4">
          <div className="flex items-center gap-2 text-amber-300">
            <AlertTriangle aria-hidden="true" className="size-5" />
            <p className="text-sm font-bold">Nada foi fechado agora.</p>
          </div>
          <p className="text-sm leading-relaxed text-zinc-300">
            {`Esse caixa já tinha sido fechado${quando ? ` ${quando}` : ""} (`}
            <Dinheiro valor={fechamento.contado} />
            {" contados). A tela estava desatualizada."}
          </p>
          <p className="text-sm leading-relaxed text-zinc-300">
            {caixaAbertoAgora === null
              ? "Nenhum caixa está aberto agora."
              : caixaAbertoAgora !== undefined &&
                  caixaAbertoAgora !== fechamento.id
                ? "Há outro caixa aberto agora, e ele continua aberto. Toque em Concluir para ver o caixa de agora."
                : "Não deu para conferir o caixa de agora. Toque em Concluir e confira o caixa antes de fechar de novo."}
          </p>
        </div>
      </FolhaFinanceira>
    );
  }

  if (resultado) {
    const { fechamento } = resultado;
    const final = diferencaDoFechamento(
      fechamento.esperado,
      fechamento.contado,
    );
    return (
      <FolhaFinanceira
        titulo="Caixa fechado"
        icone={CircleCheck}
        matiz="#2DD4BF"
        aoFechar={aoFechar}
        rodape={
          <button
            type="button"
            onClick={aoFechar}
            className={CLASSE_BOTAO_PRIMARIO}
          >
            Concluir
          </button>
        }
      >
        <div className="flex flex-col gap-4">
          <div className="flex items-center gap-2 text-emerald-300">
            <CircleCheck aria-hidden="true" className="size-5" />
            <p className="text-sm font-bold">Fechamento registrado.</p>
          </div>
          <ComparativoDoFechamento
            esperado={fechamento.esperado}
            contado={fechamento.contado}
            diferenca={fechamento.diferenca}
            situacao={final.situacao}
          />
        </div>
      </FolhaFinanceira>
    );
  }

  const rotuloBotaoFechar =
    confirmacaoDiferenca === null
      ? "Fechar caixa"
      : confirmacaoDiferenca.situacao === "quebra"
        ? `Fechar com falta de ${formatarBRL(confirmacaoDiferenca.diferencaAbsoluta)}`
        : `Fechar com sobra de ${formatarBRL(confirmacaoDiferenca.diferencaAbsoluta)}`;

  return (
    <RascunhosBufferizados.Provider value={registroDeRascunhos}>
      <FolhaFinanceira
        titulo="Fechar caixa"
        icone={Archive}
        matiz="#2DD4BF"
        descricao={`${caixa.contaNome} — conte a gaveta e informe o total.`}
        aoFechar={aoFechar}
        fecharBloqueado={enviando}
        rodape={
          <RodapeDeAcao
            erro={erro}
            rotulo={rotuloBotaoFechar}
            rotuloEnviando="Fechando…"
            enviando={enviando}
            aoConfirmar={confirmar}
          />
        }
      >
        <div className="flex flex-col gap-4">
          <Campo
            id="fin-caixa-contado"
            rotulo="Dinheiro contado (R$)"
            erro={erroValor}
          >
            <LocalBufferedInput
              id="fin-caixa-contado"
              value={valor}
              mask="currency"
              // O servidor recusa contagem negativa, mas a máscara tem de CARREGAR o "-":
              // sem isto "-10,00" virava +10 contado. Com o sinal à vista, a validação
              // recusa (`contado < 0`).
              permiteNegativo
              inputMode="numeric"
              placeholder="0,00"
              autoComplete="off"
              onFlush={atualizarValor}
              onValorVivo={desarmarSeValorMudou}
              className={`${CLASSE_CAMPO} text-xl font-black tabular-nums`}
            />
          </Campo>
          <p className="text-xs leading-relaxed text-zinc-400">
            O servidor confirma os valores ao fechar. A prévia pode mudar
            durante a contagem.
          </p>
          {avisoDeMudanca !== null ? (
            <p
              role="alert"
              className={cn(
                "flex items-start gap-2 rounded-xl border border-amber-400/30 bg-amber-500/10 p-3 text-xs",
                classeDoTexto("atencao"),
              )}
            >
              <AlertTriangle
                aria-hidden="true"
                className="mt-0.5 size-4 shrink-0"
              />
              <span>
                O esperado na gaveta mudou de{" "}
                <Dinheiro valor={avisoDeMudanca.anterior} /> para{" "}
                <Dinheiro valor={avisoDeMudanca.novo} /> enquanto esta tela
                estava aberta. Confira o novo valor e a diferença abaixo e toque
                em Fechar caixa de novo para confirmar.
              </span>
            </p>
          ) : null}
          {confirmacaoDiferenca !== null ? (
            <p
              role="alert"
              className={cn(
                "flex items-start gap-2 rounded-xl border border-amber-400/30 bg-amber-500/10 p-3 text-xs",
                classeDoTexto("atencao"),
              )}
            >
              <AlertTriangle
                aria-hidden="true"
                className="mt-0.5 size-4 shrink-0"
              />
              <span>
                {confirmacaoDiferenca.situacao === "quebra"
                  ? "Faltam "
                  : "Sobram "}
                <Dinheiro valor={confirmacaoDiferenca.diferencaAbsoluta} /> na
                gaveta: o sistema esperava{" "}
                <Dinheiro valor={confirmacaoDiferenca.esperado} /> e você contou{" "}
                <Dinheiro valor={confirmacaoDiferenca.contado} />. Isso entra
                como{" "}
                {confirmacaoDiferenca.situacao === "quebra"
                  ? "Quebra de caixa"
                  : "Sobra de caixa"}{" "}
                no resultado do mês, e caixa fechado não se reabre nem se
                corrige depois. Conte de novo. Se estiver certo, toque em{" "}
                {`"${rotuloBotaoFechar}"`}.
              </span>
            </p>
          ) : null}
          <ComparativoDoFechamento
            esperado={esperadoAtual}
            contado={previa ? (contado ?? 0) : null}
            diferenca={previa?.diferenca ?? null}
            situacao={previa?.situacao ?? null}
          />
          <p className="flex items-start gap-2 rounded-xl border border-admin-border bg-admin-surface p-3 text-xs text-zinc-400">
            <Info aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            <span>
              A diferença gera um lançamento automático:{" "}
              <strong className="text-zinc-200">Quebra de caixa</strong> (faltou
              dinheiro) ou{" "}
              <strong className="text-zinc-200">Sobra de caixa</strong>{" "}
              (sobrou). O saldo passa a ser o contado.
            </span>
          </p>
          <Campo id="fin-caixa-observacao" rotulo="Observação (opcional)">
            <LocalBufferedTextarea
              id="fin-caixa-observacao"
              value={observacao}
              maxLength={500}
              rows={2}
              placeholder="Ex.: troco dado a mais na venda das 15h"
              onFlush={atualizarObservacao}
              className={CLASSE_CAMPO}
            />
          </Campo>
        </div>
      </FolhaFinanceira>
    </RascunhosBufferizados.Provider>
  );
}

function ComparativoDoFechamento({
  esperado,
  contado,
  diferenca,
  situacao,
}: {
  readonly esperado: number | null;
  readonly contado: number | null;
  readonly diferenca: number | null;
  readonly situacao: "bateu" | "sobra" | "quebra" | null;
}) {
  const rotuloDiferenca =
    situacao === "sobra"
      ? "Sobra"
      : situacao === "quebra"
        ? "Quebra"
        : situacao === "bateu"
          ? "Bateu"
          : "Diferença";
  return (
    <dl
      className="flex flex-col gap-3 rounded-3xl border border-admin-border bg-admin-raised p-4"
      aria-label="Esperado, contado e diferença"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2 py-2">
        <dt className={CLASSE_ROTULO_DO_CARTAO}>Esperado</dt>
        <dd className="text-2xl font-bold text-white">
          {esperado === null ? "—" : <Dinheiro valor={esperado} />}
        </dd>
      </div>
      <div className="flex flex-wrap items-baseline justify-between gap-2 py-2">
        <dt className={CLASSE_ROTULO_DO_CARTAO}>Contado</dt>
        <dd className="text-2xl font-bold text-white">
          {contado === null ? "—" : <Dinheiro valor={contado} />}
        </dd>
      </div>
      <div
        className={
          situacao === null
            ? "flex flex-wrap items-baseline justify-between gap-2 border-t border-admin-border py-3"
            : cn(
                "flex flex-wrap items-baseline justify-between gap-2 border-t border-admin-border py-3",
              )
        }
      >
        <dt className={CLASSE_ROTULO_DO_CARTAO}>{rotuloDiferenca}</dt>
        <dd
          className={cn(
            "text-2xl font-bold",
            situacao === "quebra" && classeDoTexto("negativo"),
            situacao === "sobra" && classeDoTexto("atencao"),
            situacao === "bateu" && classeDoTexto("neutro"),
          )}
        >
          {diferenca === null ? "—" : <Dinheiro valor={diferenca} comSinal />}
        </dd>
      </div>
    </dl>
  );
}
