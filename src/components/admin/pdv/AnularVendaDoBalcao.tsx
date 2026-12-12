// "Anular venda do balcão" — só no mesmo dia e com motivo obrigatório (decisão
// do dono, 08/10/2026). Quem decide de verdade é a RPC `anular_venda_presencial`
// (migration 20261204000000): esta peça só pergunta, pede o motivo, chama
// `aoAnular` e conta o que aconteceu. Usada no recibo da tela Vender e na
// ficha do pedido.
//
// Não chama Supabase: o chamador entrega `aoAnular` (hook
// `useAnularVendaDoBalcao`). A confirmação é um passo à parte: o primeiro
// botão só ABRE a pergunta ("Anular esta venda de R$ X?" com o que acontece);
// a venda só é anulada no segundo, "Confirmar anulação", com o motivo escrito.

import { Button } from "@/components/ui/button";
import type { ResultadoDaAnulacao } from "@/hooks/useAnularVendaDoBalcao";
import { useVoltarFechaAFolha } from "@/hooks/useVoltarFechaAFolha";
import {
  FRASE_DO_ESTOQUE_NA_ANULACAO,
  FRASE_MOTIVO_OBRIGATORIO,
  MOTIVO_MAXIMO_DA_ANULACAO,
  mensagemDaFalhaDaAnulacao,
  motivoTemTexto,
  orientacaoDeDevolucao,
} from "@/lib/anulacao-do-balcao";
import { marcarOperacaoSensivel } from "@/lib/atualizacao/operacao-sensivel";
import { formatCurrency } from "@/lib/utils";
import { Ban, CheckCircle2 } from "lucide-react";
import {
  type KeyboardEvent,
  type ReactElement,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import "./pdv.css";

interface PropsDoAnularVendaDoBalcao {
  readonly total: number;
  /** `cash` | `pix` | `card`: decide a frase de "como devolver". */
  readonly forma: string;
  /** Venda ligada a uma conta de cliente: ela pode ver o motivo no app. */
  readonly clienteComConta?: boolean;
  readonly prazoEncerrado?: boolean;
  /** Nasce com a pergunta já aberta (e o foco no motivo): o recibo divergente
   * do balcão só monta esta peça depois de a lojista dizer que as peças da
   * venda gravada NÃO saíram da loja — ela já escolheu anular. */
  readonly abrirAoMontar?: boolean;
  /** O Voltar do celular fecha só a pergunta. Só a tela Vender liga: na ficha e
   * na lista de pedidos o formulário segue sem entrada própria no histórico. */
  readonly voltarFechaAPergunta?: boolean;
  // Controle opcional para o recibo fechar a pergunta antes de desmontá-la.
  readonly aberto?: boolean;
  readonly aoMudarAberto?: (aberto: boolean) => void;
  /** Chama a RPC; lança o erro CRU em caso de recusa (a tela traduz). */
  readonly aoAnular: (motivo: string) => Promise<ResultadoDaAnulacao>;
  readonly aoConcluir?: (resultado: ResultadoDaAnulacao) => void;
}

export function AnularVendaDoBalcao({
  total,
  forma,
  clienteComConta = false,
  prazoEncerrado = false,
  abrirAoMontar = false,
  voltarFechaAPergunta = false,
  aberto: abertoProp,
  aoMudarAberto,
  aoAnular,
  aoConcluir,
}: PropsDoAnularVendaDoBalcao): ReactElement | null {
  const [abertoInterno, setAbertoInterno] = useState(
    abrirAoMontar && !prazoEncerrado,
  );
  const controlado = abertoProp !== undefined;
  const aberto = controlado ? abertoProp : abertoInterno;
  function definirAberto(proximo: boolean): void {
    if (!controlado) setAbertoInterno(proximo);
    aoMudarAberto?.(proximo);
  }
  const [motivo, setMotivo] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [resultado, setResultado] = useState<ResultadoDaAnulacao | null>(null);
  // O estado `enviando` só vale no próximo render: dois cliques rápidos
  // passariam os dois. O ref fecha a porta no mesmo instante.
  const emVoo = useRef(false);
  const idMotivo = useId();
  // Foco: ao abrir a pergunta o botão some e o foco cairia no corpo da página;
  // vai para o campo do motivo e, ao fechar, volta para o botão.
  const campoRef = useRef<HTMLTextAreaElement>(null);
  const botaoRef = useRef<HTMLButtonElement>(null);
  const devolverFoco = useRef(false);

  useEffect(() => {
    if (aberto) {
      campoRef.current?.focus();
    } else if (devolverFoco.current) {
      devolverFoco.current = false;
      botaoRef.current?.focus();
    }
  }, [aberto]);

  // Motivo digitado (ou anulação em andamento) é trabalho que recarregar o app
  // apagaria: a atualização espera. Com o aviso de "venda anulada" na tela, ou
  // a pergunta sem motivo, não há mais nada a perder.
  const protegido =
    resultado === null && ((aberto && motivo.trim() !== "") || enviando);
  useEffect(() => {
    if (!protegido) return;
    return marcarOperacaoSensivel("anulacao-da-venda-do-balcao");
  }, [protegido]);

  function fechar(): void {
    devolverFoco.current = true;
    definirAberto(false);
    setErro(null);
  }

  // Voltar do celular fecha só a pergunta "Anular venda" em vez de sair do
  // recibo; com a anulação em voo, devolve `false` para manter o formulário
  // aberto.
  useVoltarFechaAFolha(
    voltarFechaAPergunta && aberto && resultado === null,
    () => {
      if (emVoo.current) return false;
      fechar();
    },
    true,
  );

  if (resultado) {
    return (
      <p role="status" className="pdv-notice">
        <CheckCircle2 aria-hidden="true" className="pdv-icon pdv-green" />
        {resultado.jaAnulada ? (
          <span>
            Esta venda já estava anulada. Nada foi mexido de novo. O app não
            devolve o dinheiro. {orientacaoDeDevolucao(forma, total, true)}
          </span>
        ) : (
          <span>
            Venda anulada: o Financeiro já descontou.{" "}
            {FRASE_DO_ESTOQUE_NA_ANULACAO} O app não devolve o dinheiro.{" "}
            {orientacaoDeDevolucao(forma, total)}
          </span>
        )}
      </p>
    );
  }

  if (!aberto) {
    if (prazoEncerrado) return null;
    return (
      <Button
        ref={botaoRef}
        type="button"
        variant="outline"
        onClick={() => definirAberto(true)}
        className="pdv-secondary pdv-annul-trigger"
      >
        <Ban aria-hidden="true" className="pdv-red size-5" />
        Anular venda
      </Button>
    );
  }

  // Esc fecha a pergunta, menos com a anulação em andamento (ela segue).
  function aoTeclar(evento: KeyboardEvent<HTMLDivElement>): void {
    if (evento.key === "Escape" && !emVoo.current) {
      evento.stopPropagation();
      fechar();
    }
  }

  async function confirmar(): Promise<void> {
    const texto = motivo.trim();
    if (prazoEncerrado || texto === "" || emVoo.current) return;
    // Só invisíveis (ex.: espaço de largura zero) não é motivo; o banco também recusa.
    if (!motivoTemTexto(texto)) {
      setErro(FRASE_MOTIVO_OBRIGATORIO);
      return;
    }
    emVoo.current = true;
    setEnviando(true);
    setErro(null);
    try {
      const resposta = await aoAnular(texto);
      setResultado(resposta);
      aoConcluir?.(resposta);
    } catch (e) {
      setErro(mensagemDaFalhaDaAnulacao(e, clienteComConta));
    } finally {
      emVoo.current = false;
      setEnviando(false);
    }
  }

  return (
    // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- o Esc vem da bolha das teclas do campo e dos botões filhos; o grupo em si não é um controle.
    <div
      role="group"
      aria-label="Anular venda"
      onKeyDown={aoTeclar}
      className="pdv-notice"
    >
      <p className="pdv-heading">
        <Ban aria-hidden="true" className="pdv-icon pdv-red" />
        Anular venda
      </p>
      <p className="text-xl font-bold">
        Anular esta venda de {formatCurrency(total)}?
      </p>
      <p className="pdv-muted">
        {prazoEncerrado
          ? "O prazo terminou. Você ainda pode copiar o motivo que escreveu."
          : `Só vale no mesmo dia. O Financeiro e o caixa descontam o valor. ${FRASE_DO_ESTOQUE_NA_ANULACAO} O app não devolve o dinheiro ao cliente: isso você faz na mão. Use para engano no caixa ou desistência na hora.`}
      </p>
      <label htmlFor={idMotivo} className="pdv-muted">
        Motivo (obrigatório)
      </label>
      <textarea
        ref={campoRef}
        id={idMotivo}
        value={motivo}
        maxLength={MOTIVO_MAXIMO_DA_ANULACAO}
        rows={2}
        disabled={enviando}
        readOnly={prazoEncerrado}
        onChange={(e) => setMotivo(e.target.value)}
        placeholder="Ex.: forma de pagamento errada, cliente desistiu"
        className="pdv-field"
      />
      <p className="pdv-muted">
        {motivo.length}/500 caracteres · obrigatório para anular
      </p>
      {clienteComConta && (
        <p className="pdv-muted">
          Esta venda está na conta de um cliente: ele pode ler o motivo no
          histórico do pedido. Escreva algo que possa ser lido por ele.
        </p>
      )}
      {erro && (
        <p role="alert" className="text-xs text-red-400">
          {erro}
        </p>
      )}
      <div className="pdv-annul-actions">
        <Button
          type="button"
          variant="outline"
          className="pdv-secondary"
          disabled={enviando}
          onClick={fechar}
        >
          Voltar
        </Button>
        <Button
          type="button"
          className="pdv-danger"
          disabled={prazoEncerrado || motivo.trim() === "" || enviando}
          onClick={() => void confirmar()}
        >
          {enviando ? "Anulando…" : "Confirmar anulação"}
        </Button>
      </div>
      <p className="pdv-muted">Esc também fecha esta confirmação.</p>
    </div>
  );
}
