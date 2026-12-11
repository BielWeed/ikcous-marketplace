import { RascunhosBufferizados } from "@/components/admin/rascunhos-bufferizados";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  digitosComExcedenteVisivel,
  digitosDoTelefoneDoCampo,
} from "@/lib/telefone-br";
import { arredondarParaCentavos, cn } from "@/lib/utils";
import { AlertTriangle } from "lucide-react";
import type React from "react";
import {
  memo,
  useCallback,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";

interface LocalBufferedInputProps
  extends Omit<
    React.InputHTMLAttributes<HTMLInputElement>,
    "onChange" | "value"
  > {
  readonly value: string | number;
  readonly onFlush: (val: string) => void;
  /** Avisa a cada digitação com o valor já normalizado pela máscara, sem esperar `delay`. */
  readonly onValorVivo?: (val: string) => void;
  readonly useShadcn?: boolean;
  readonly delay?: number;
  readonly validate?: (val: string) => string | null;
  readonly mask?: "phone" | "currency";
  /** Mantém dígitos excedentes para o validador do WhatsApp recusar. */
  readonly preservarExcessoTelefone?: boolean;
  /** Na digitação, mantém o celular completo se só acrescentarem uma tecla no fim. */
  readonly ignorarTeclaExtraTelefone?: boolean;
  /** Só com `mask="currency"`: preserva o sinal na exibição e no onFlush. */
  readonly permiteNegativo?: boolean;
  /** Um separador digitado troca a máscara de centavos por edição em reais. */
  readonly decimalNaDigitacao?: boolean;
  /**
   * Só com `mask="currency"`: o zero DIGITADO vira campo vazio. A máscara nunca
   * deixa o campo vazio sozinha (apagar o "0,05" com backspace dá "0,0", lido
   * como "00" e mostrado como "0,00"), e onde vazio quer dizer "sem preço
   * próprio" esse "0,00" virava preço zero. No modo decimal, só esvazia na
   * tela ao sair, para permitir digitar "0,05". O valor que já veio salvo (prop
   * `value`) continua sendo mostrado como está, zero inclusive.
   */
  readonly zeroVazio?: boolean;
  /**
   * Só com `zeroVazio`: o zero que a pessoa ESCREVE (ou cola) vale e fica como
   * "0,00"; só APAGAR até sobrar zero esvazia o campo. É o custo do produto:
   * vazio = "sem custo", 0,00 = brinde. Sem `inputType` no evento (teste
   * sintético), vale o esvaziar de antes quando o texto bruto tem vírgula.
   */
  readonly zeroDigitadoVale?: boolean;
  /**
   * Ao sair do campo, escreve de volta o texto já normalizado (o mesmo que o
   * `onFlush` entrega ao pai). Sem isto, o campo seguia mostrando o que foi
   * digitado ("verão 10") enquanto outro texto ("VERAO10") era gravado.
   */
  readonly normalizarAoSair?: (val: string) => string;
  /** Quando muda, sincroniza o texto local com `value` mesmo com foco (ex.: limpar após Enter/Aplicar). */
  readonly versaoExterna?: number;
}

// Com erro, o campo aponta para a mensagem (leitor de tela a lê junto do
// campo), sem apagar um `aria-describedby` que o chamador já tenha passado.
const descritoPor = (
  existente: string | undefined,
  erroId: string,
  erro: string | null,
) => (erro ? [existente, erroId].filter(Boolean).join(" ") : existente);

// O envio atrasado pode sobreviver a uma troca de provedor. Tanto ele como os
// eventos do campo usam o registro da versão já montada, não o da tecla antiga.
function useRegistroDeRascunho(
  campo: string,
  descarregarPendente: () => boolean,
) {
  const informar = useContext(RascunhosBufferizados);
  const registroAtual = useRef(informar);
  const pendente = useRef(false);

  useEffect(() => {
    registroAtual.current = informar;
    if (pendente.current) informar?.(campo, true);
    const desregistrar = informar?.registrarDescarregador?.(
      campo,
      descarregarPendente,
    );

    return () => {
      desregistrar?.();
      if (pendente.current) informar?.(campo, false);
      registroAtual.current = null;
    };
  }, [campo, informar, descarregarPendente]);

  return useCallback(
    (valor: boolean) => {
      if (pendente.current === valor) return;
      pendente.current = valor;
      registroAtual.current?.(campo, valor);
    },
    [campo],
  );
}

const formatPhone = (
  val: string,
  anterior?: string,
  preservarExcesso = false,
  ignorarTeclaExtra = false,
) => {
  const digitos = digitosDoTelefoneDoCampo(val, anterior);
  // Não retire o +55 de um número longo demais: o restante poderia parecer
  // outro telefone com código de país e acabar aceito pelo validador. O zero
  // de tronco após +55 ("+55 (011) 99999-8888", 14 dígitos crus → 11 nacionais)
  // não conta como excesso.
  if (
    preservarExcesso &&
    val.trimStart().startsWith("+55") &&
    digitos.length > 11
  ) {
    return val.replace(/\D/g, "");
  }
  // Só para a tecla extra: o DDD 55 não pode virar código de país. A
  // colagem mantém o excedente para o validador, sem cortar dígitos.
  const clean =
    preservarExcesso && ignorarTeclaExtra && digitos.length === 12
      ? digitosComExcedenteVisivel(digitos, anterior)
      : digitos;
  if (preservarExcesso && clean.length > 11) return clean;
  if (clean.length === 0) return "";
  if (clean.length <= 2) return `(${clean}`;
  if (clean.length <= 6) return `(${clean.slice(0, 2)}) ${clean.slice(2)}`;
  if (clean.length <= 10)
    return `(${clean.slice(0, 2)}) ${clean.slice(2, 6)}-${clean.slice(6)}`;
  return `(${clean.slice(0, 2)}) ${clean.slice(2, 7)}-${clean.slice(7, 11)}`;
};

const sinalDaMoeda = (val: string, permiteNegativo: boolean) => {
  if (!permiteNegativo) return "";
  const texto = val.replace(/R\$/gi, "").replace(/\s/g, "");
  return /^[-−]|[-−]$/.test(texto) ||
    (texto.startsWith("(") && texto.endsWith(")"))
    ? "-"
    : "";
};

// Dígitos sem fim chegam a 1e21 (o `toFixed` devolveria "1e+21", lido depois
// como 121) e a Infinity (a tela mostraria "∞"). O número é limitado antes de
// virar texto; 1e18 continua acima de qualquer teto de preço.
const LIMITE_REAIS_DA_MASCARA = 1e18;

const reaisDosCentavos = (clean: string) =>
  Math.min(Number.parseFloat(clean) / 100, LIMITE_REAIS_DA_MASCARA);

const formatCurrency = (val: string, permiteNegativo = false) => {
  const sinal = sinalDaMoeda(val, permiteNegativo);
  const clean = val.replace(/\D/g, "");
  if (clean.length === 0) return sinal;
  const num = reaisDosCentavos(clean);
  return (
    sinal +
    num.toLocaleString("pt-BR", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })
  );
};

const parseCurrencyToFloatString = (val: string, permiteNegativo = false) => {
  const sinal = sinalDaMoeda(val, permiteNegativo);
  const clean = val.replace(/\D/g, "");
  if (clean.length === 0) return sinal;
  const num = reaisDosCentavos(clean);
  return sinal + num.toFixed(2);
};

// O ponto pode ser decimal (12.5) ou de milhar (1.250), como na colagem.
const centavosDoDecimalDigitado = (texto: string): string | null => {
  const sinal = texto.startsWith("-") ? "-" : "";
  const semSinal = sinal ? texto.slice(1) : texto;
  const [inteira, depoisDaVirgula, sobra] = semSinal.split(",");
  let fracao = depoisDaVirgula ?? "";
  if (sobra !== undefined || !/^\d{0,2}$/.test(fracao)) return null;

  const [primeiro, ...grupos] = inteira.split(".");
  if (/\D/.test(primeiro)) return null;
  let reais = primeiro;
  if (grupos.length > 0) {
    const milhar =
      primeiro.length > 0 &&
      primeiro.length <= 3 &&
      grupos.every((grupo) => /^\d{3}$/.test(grupo));
    if (milhar) {
      reais = primeiro + grupos.join("");
    } else if (
      depoisDaVirgula === undefined &&
      grupos.length === 1 &&
      /^\d{0,2}$/.test(grupos[0])
    ) {
      fracao = grupos[0];
    } else {
      return null;
    }
  }
  return reais || fracao ? sinal + reais + fracao.padEnd(2, "0") : sinal;
};

const PRECO_DIGITADO_INVALIDO = "NaN";

// Colagem: lê o texto como número brasileiro (vírgula decimal, ponto de milhar;
// prefixo "R$" e espaços nas pontas aceitos) e devolve os centavos, ou "" se inválido.
// Ponto sem vírgula: 1-2 dígitos depois é decimal ("12.5"), 3 é milhar ("1.234").
const centavosDaColagem = (texto: string, permiteNegativo: boolean) => {
  let t = texto.trim().replace(/^R\$/i, "").trimStart();
  // Só retira um sinal reconhecido para ler a magnitude. O sinal original
  // continua na exibição/onFlush, para o formulário recusar sem virar positivo.
  if (permiteNegativo) {
    if (/^[-−]/.test(t)) t = t.slice(1).trimStart();
    else if (/[-−]$/.test(t)) t = t.slice(0, -1).trimEnd();
    else if (t.startsWith("(") && t.endsWith(")")) t = t.slice(1, -1).trim();
  }
  if (/[^\d.,]/.test(t) || !/\d/.test(t)) return "";
  const [inteira, decimal = "", ...resto] = t.split(",");
  const grupos = inteira.split(".");
  const milhar =
    grupos.length > 1 &&
    grupos[0].length > 0 &&
    grupos[0].length <= 3 &&
    grupos.slice(1).every((g) => g.length === 3);
  let n = "";
  if (resto.length === 0 && /^\d*$/.test(decimal)) {
    if (grupos.length === 1 || milhar)
      n = `${grupos.join("") || 0}.${decimal || 0}`;
    else if (t === inteira && /^\d+\.\d{1,2}$/.test(t)) n = t;
  }
  if (!n) return "";
  // O mesmo limite da digitação mantém o valor acima do teto do formulário,
  // sem deixar o expoente virar dígitos de outro preço.
  const reais = Math.min(Number(n), LIMITE_REAIS_DA_MASCARA);
  const arredondado =
    decimal.length > 2 ? arredondarParaCentavos(reais) : reais;
  return (arredondado * 100).toFixed(0);
};

// O valor que chega pela prop `value` já está em reais (ex.: 100 ou "100.00"),
// diferente do que o usuário digita, que é interpretado em centavos.
// Converter para centavos antes de formatar, senão R$ 100,00 é exibido como R$ 1,00.
const decimalToCurrencyDisplay = (val: string, permiteNegativo = false) => {
  if (val.trim() === "") return "";
  if (permiteNegativo && val.trim() === "-") return "-";
  const floatVal = Number.parseFloat(val);
  if (Number.isNaN(floatVal)) return "";
  return formatCurrency(Math.round(floatVal * 100).toString(), permiteNegativo);
};

export const LocalBufferedInput = memo(function LocalBufferedInput({
  value,
  onFlush,
  onValorVivo,
  useShadcn = false,
  delay = 200,
  className,
  validate,
  mask,
  preservarExcessoTelefone = false,
  ignorarTeclaExtraTelefone = false,
  permiteNegativo = false,
  decimalNaDigitacao = false,
  zeroVazio = false,
  zeroDigitadoVale = false,
  normalizarAoSair,
  versaoExterna,
  ...props
}: LocalBufferedInputProps) {
  const formatValue = useCallback(
    (val: string | number) => {
      const str = val !== undefined && val !== null ? val.toString() : "";
      if (mask === "phone") {
        // O próprio onFlush já entrega dígitos nacionais. Não ler novamente
        // o 55 excedente como país quando o pai devolve esse valor pela prop.
        return formatPhone(
          str,
          preservarExcessoTelefone ? str : undefined,
          preservarExcessoTelefone,
        );
      }
      if (mask === "currency") {
        return decimalToCurrencyDisplay(str, permiteNegativo);
      }
      return str;
    },
    [mask, permiteNegativo, preservarExcessoTelefone],
  );

  const [localVal, setLocalVal] = useState(() => formatValue(value));
  const [error, setError] = useState<string | null>(null);
  const erroId = useId();
  const onFlushRef = useRef(onFlush);
  const pendenteParaEntregarRef = useRef<(() => void) | null>(null);
  const descarregarPendente = useCallback(() => {
    const entregar = pendenteParaEntregarRef.current;
    if (!entregar) return false;
    entregar();
    return true;
  }, []);
  const informarRascunho = useRegistroDeRascunho(erroId, descarregarPendente);
  const isFocusedRef = useRef(false);
  const editandoDecimal = useRef(false);
  const digitouNestaEdicao = useRef(false);
  const zeroDecimalSemValor = useRef(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const versaoExternaAnteriorRef = useRef(versaoExterna);

  useEffect(() => {
    onFlushRef.current = onFlush;
  }, [onFlush]);

  useEffect(() => {
    if (versaoExterna === versaoExternaAnteriorRef.current) return;
    versaoExternaAnteriorRef.current = versaoExterna;
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    pendenteParaEntregarRef.current = null;
    editandoDecimal.current = false;
    digitouNestaEdicao.current = false;
    zeroDecimalSemValor.current = false;
    setLocalVal(formatValue(value));
    informarRascunho(false);
  }, [versaoExterna, value, formatValue, informarRascunho]);

  useEffect(() => {
    if (
      !isFocusedRef.current &&
      !(editandoDecimal.current && value === PRECO_DIGITADO_INVALIDO)
    ) {
      editandoDecimal.current = false;
      digitouNestaEdicao.current = false;
      setLocalVal(formatValue(value));
      if (validate) {
        let rawVal = value.toString();
        if (mask === "phone") {
          rawVal = rawVal.replace(/\D/g, "");
        } else if (mask === "currency") {
          // `value` já vem em reais: normalizar sem reinterpretar como centavos.
          const floatVal = Number.parseFloat(rawVal);
          rawVal = Number.isNaN(floatVal) ? "" : floatVal.toFixed(2);
        }
        setError(validate(rawVal));
      }
    }
  }, [value, validate, mask, formatValue]);

  useEffect(() => {
    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
      }
      pendenteParaEntregarRef.current = null;
    };
  }, []);

  const entregarValor = (val: string) => {
    onFlushRef.current(val);
    informarRascunho(false);
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    let val = e.target.value;
    let rawVal = val;

    if (mask === "phone") {
      const { inputType } = e.nativeEvent as InputEvent;
      val = formatPhone(
        val,
        localVal.toString(),
        preservarExcessoTelefone,
        ignorarTeclaExtraTelefone && inputType === "insertText",
      );
      rawVal = val.replace(/\D/g, "");
    } else if (mask === "currency") {
      const { inputType: tipo, data } = e.nativeEvent as InputEvent;
      let centavosDigitados: string | null = null;
      if (tipo === "insertFromPaste" || tipo === "insertFromDrop") {
        // Colar/soltar não é "máscara de centavos": o texto vale como número e
        // substitui o campo. `data` é só o trecho inserido (o campo já vem
        // misturado com o que havia); sem ele, vale o campo inteiro.
        const colado = data ?? val;
        const centavos = centavosDaColagem(colado, permiteNegativo);
        if (!centavos) {
          setError(validate?.(colado) ?? "Valor inválido");
          return; // ignora sem alterar o valor nem agendar sua gravação
        }
        val = sinalDaMoeda(colado, permiteNegativo) + centavos;
        editandoDecimal.current = false;
      } else if (decimalNaDigitacao) {
        if (tipo?.startsWith("delete") || (data && /\d/.test(data))) {
          digitouNestaEdicao.current = true;
        }
        if ((data === "," || data === ".") && !editandoDecimal.current) {
          const fim = e.currentTarget.selectionEnd ?? val.length;
          // Não releia um preço já preenchido como reais só por acrescentar
          // um separador. Substituir uma seleção continua sendo uma edição.
          if (
            !digitouNestaEdicao.current &&
            fim === val.length &&
            localVal.includes(",") &&
            /[1-9]/.test(localVal) &&
            val === localVal + data
          ) {
            return;
          }
          // A vírgula que a máscara mostrou NÃO foi digitada. Ex.: em
          // "0,12" + "," só a última vírgula separa reais de centavos.
          const posicao = fim - 1;
          const antes = val.slice(0, posicao);
          const reais = antes.replace(/\D/g, "").replace(/^0+(?=\d)/, "");
          const fracao = val.slice(posicao + 1).replace(/\D/g, "");
          const sinal = sinalDaMoeda(val, permiteNegativo);
          const parteInteira = reais || (zeroVazio ? "0" : "");
          val = `${sinal}${parteInteira}${data}${fracao}`;
          editandoDecimal.current = true;
        } else if (val === "") {
          // Sem o separador, um rascunho em reais continua em reais até
          // esvaziar ou sair do campo. "12," → "12" nunca vira R$ 0,12.
          editandoDecimal.current = false;
        }

        // Não transforma um menos fora de posição em outro preço positivo.
        if (permiteNegativo && /[-−]/.test(val)) {
          val = `-${val.replace(/[-−]/g, "")}`;
        }
        // Uma substituição inteira também pode trazer separadores explícitos.
        const substituicaoComSeparador =
          /[,.]/.test(val) &&
          ((!data && (!tipo || tipo === "insertText")) ||
            (data?.length ?? 0) > 1);
        if (editandoDecimal.current || substituicaoComSeparador) {
          centavosDigitados = centavosDoDecimalDigitado(val);
          if (centavosDigitados === null) editandoDecimal.current = true;
        }
      }
      const textoBruto = val;
      const centavosOuTexto = centavosDigitados ?? val;
      if (!editandoDecimal.current) {
        val = formatCurrency(centavosOuTexto, permiteNegativo);
      }
      rawVal =
        editandoDecimal.current && centavosDigitados === null
          ? PRECO_DIGITADO_INVALIDO
          : parseCurrencyToFloatString(
              editandoDecimal.current ? centavosOuTexto : val,
              permiteNegativo,
            );
      const zeroEscrito =
        zeroDigitadoVale &&
        (tipo === undefined
          ? !textoBruto.includes(",")
          : !tipo.startsWith("delete"));
      const zeroViraVazio =
        zeroVazio && !zeroEscrito && Number.parseFloat(rawVal) === 0;
      zeroDecimalSemValor.current = zeroViraVazio && editandoDecimal.current;
      if (zeroViraVazio) {
        // Mantém "0,0" até a próxima tecla, sem salvar preço zero.
        if (!zeroDecimalSemValor.current) val = "";
        rawVal = "";
      } else if (
        permiteNegativo &&
        !editandoDecimal.current &&
        rawVal === "-0.00" &&
        (tipo ? tipo.startsWith("delete") : textoBruto.length < localVal.length)
      ) {
        // Apagar dígitos até zerar um valor negativo não pode prender o campo
        // em "-0,00": fica só o sinal "-" (que o próximo Backspace apaga).
        val = "-";
        rawVal = "-";
      }
    }

    setLocalVal(val);
    onValorVivo?.(rawVal);
    setError(validate?.(rawVal) ?? null);

    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    pendenteParaEntregarRef.current = null;
    if (
      decimalNaDigitacao &&
      (editandoDecimal.current || rawVal.startsWith("-"))
    ) {
      // Não deixa o preço anterior publicável durante o debounce.
      entregarValor(rawVal);
      return;
    }

    informarRascunho(val.trim() !== formatValue(value).trim());
    const entregarPendente = () => {
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      pendenteParaEntregarRef.current = null;
      entregarValor(rawVal);
    };
    pendenteParaEntregarRef.current = entregarPendente;
    timerRef.current = setTimeout(entregarPendente, delay);
  };

  const handleFocus = (e: React.FocusEvent<HTMLInputElement>) => {
    isFocusedRef.current = true;
    digitouNestaEdicao.current = false;
    if (props.onFocus) {
      props.onFocus(e);
    }
  };

  const flushBufferedValue = () => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    pendenteParaEntregarRef.current = null;
    const val =
      localVal !== undefined && localVal !== null ? localVal.toString() : "";
    let rawVal = val;
    if (mask === "phone") {
      rawVal = val.replace(/\D/g, "");
    } else if (mask === "currency") {
      const centavos = editandoDecimal.current
        ? centavosDoDecimalDigitado(val)
        : null;
      rawVal =
        editandoDecimal.current && centavos === null
          ? PRECO_DIGITADO_INVALIDO
          : parseCurrencyToFloatString(centavos ?? val, permiteNegativo);
      if (centavos !== null) {
        if (zeroDecimalSemValor.current) rawVal = "";
        if (!isFocusedRef.current) {
          setLocalVal(
            zeroDecimalSemValor.current
              ? ""
              : formatCurrency(centavos, permiteNegativo),
          );
          editandoDecimal.current = false;
          zeroDecimalSemValor.current = false;
        }
      }
    }
    entregarValor(rawVal);
  };

  const handleBlur = (e: React.FocusEvent<HTMLInputElement>) => {
    isFocusedRef.current = false;
    flushBufferedValue();
    if (!validate) setError(null);
    if (normalizarAoSair) setLocalVal(normalizarAoSair(String(localVal)));
    if (props.onBlur) {
      props.onBlur(e);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (
      e.key === "Enter" &&
      !e.nativeEvent.isComposing &&
      timerRef.current !== null
    ) {
      if (pendenteParaEntregarRef.current) {
        pendenteParaEntregarRef.current();
      } else {
        flushBufferedValue();
      }
    }
    if (props.onKeyDown) {
      props.onKeyDown(e);
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLInputElement>) => {
    if (props.type === "number" && document.activeElement === e.currentTarget) {
      e.currentTarget.blur();
    }
    props.onWheel?.(e);
  };

  // Teclado do celular: a máscara roda por JS sobre um input de texto, então o
  // aparelho não sabe que só entram dígitos. Moeda com sinal fica sem dica (o
  // teclado numérico do iPhone não tem o "-"). O `inputMode` do chamador vence.
  let modoDoTeclado = props.inputMode;
  if (modoDoTeclado === undefined) {
    if (mask === "phone") modoDoTeclado = "tel";
    else if (mask === "currency" && !permiteNegativo) modoDoTeclado = "numeric";
  }

  return (
    <div className="flex w-full flex-col gap-1.5">
      {useShadcn ? (
        <Input
          {...(props as any)}
          // Um `type` explícito do chamador vence a máscara (ex.: type="tel"
          // no WhatsApp do Atendimento — teclado numérico no celular). A
          // máscara funciona por JS sobre o valor, não pelo tipo do input.
          type={props.type ?? (mask ? "text" : undefined)}
          inputMode={modoDoTeclado}
          value={localVal}
          onChange={handleChange}
          onFocus={handleFocus}
          onBlur={handleBlur}
          onKeyDown={handleKeyDown}
          onWheel={handleWheel}
          aria-invalid={error ? true : props["aria-invalid"]}
          aria-describedby={descritoPor(
            props["aria-describedby"],
            erroId,
            error,
          )}
          className={cn(
            className,
            error &&
              "border-red-500/50 focus-visible:ring-red-500/30 focus-visible:border-red-500",
          )}
        />
      ) : (
        <input
          {...props}
          type={props.type ?? (mask ? "text" : undefined)}
          inputMode={modoDoTeclado}
          value={localVal}
          onChange={handleChange}
          onFocus={handleFocus}
          onBlur={handleBlur}
          onKeyDown={handleKeyDown}
          onWheel={handleWheel}
          aria-invalid={error ? true : props["aria-invalid"]}
          aria-describedby={descritoPor(
            props["aria-describedby"],
            erroId,
            error,
          )}
          className={cn(
            className,
            error &&
              "border-red-500/50 focus:ring-red-500/30 focus:border-red-500",
          )}
        />
      )}
      {error && (
        <p
          id={erroId}
          role="alert"
          className="ml-1 flex items-center gap-1 text-[11px] font-bold text-red-400 duration-200 animate-in slide-in-from-top-1"
        >
          <AlertTriangle className="size-3.5 text-red-500" />
          {error}
        </p>
      )}
    </div>
  );
});

interface LocalBufferedTextareaProps
  extends Omit<
    React.TextareaHTMLAttributes<HTMLTextAreaElement>,
    "onChange" | "value"
  > {
  readonly value: string;
  readonly onFlush: (val: string) => void;
  readonly useShadcn?: boolean;
  readonly delay?: number;
  readonly validate?: (val: string) => string | null;
}

export const LocalBufferedTextarea = memo(function LocalBufferedTextarea({
  value,
  onFlush,
  useShadcn = false,
  delay = 200,
  className,
  validate,
  ...props
}: LocalBufferedTextareaProps) {
  const [localVal, setLocalVal] = useState(value);
  const [error, setError] = useState<string | null>(null);
  const erroId = useId();
  const onFlushRef = useRef(onFlush);
  const pendenteParaEntregarRef = useRef<(() => void) | null>(null);
  const descarregarPendente = useCallback(() => {
    const entregar = pendenteParaEntregarRef.current;
    if (!entregar) return false;
    entregar();
    return true;
  }, []);
  const informarRascunho = useRegistroDeRascunho(erroId, descarregarPendente);
  const isFocusedRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    onFlushRef.current = onFlush;
  }, [onFlush]);

  useEffect(() => {
    if (!isFocusedRef.current) {
      setLocalVal(value);
      if (validate) {
        setError(validate(value));
      }
    }
  }, [value, validate]);

  useEffect(() => {
    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
      }
      pendenteParaEntregarRef.current = null;
    };
  }, []);

  const entregarValor = (val: string) => {
    onFlushRef.current(val);
    informarRascunho(false);
  };

  const handleChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const val = e.target.value;
    setLocalVal(val);

    if (validate) {
      setError(validate(val));
    }

    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    pendenteParaEntregarRef.current = null;

    informarRascunho(val.trim() !== value.trim());
    const entregarPendente = () => {
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      pendenteParaEntregarRef.current = null;
      entregarValor(val);
    };
    pendenteParaEntregarRef.current = entregarPendente;
    timerRef.current = setTimeout(entregarPendente, delay);
  };

  const handleFocus = (e: React.FocusEvent<HTMLTextAreaElement>) => {
    isFocusedRef.current = true;
    if (props.onFocus) {
      props.onFocus(e);
    }
  };

  const handleBlur = (e: React.FocusEvent<HTMLTextAreaElement>) => {
    isFocusedRef.current = false;
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    pendenteParaEntregarRef.current = null;
    const val =
      localVal !== undefined && localVal !== null ? localVal.toString() : "";
    entregarValor(val);
    if (props.onBlur) {
      props.onBlur(e);
    }
  };

  return (
    <div className="flex w-full flex-col gap-1.5">
      {useShadcn ? (
        <Textarea
          {...(props as any)}
          value={localVal}
          onChange={handleChange}
          onFocus={handleFocus}
          onBlur={handleBlur}
          aria-invalid={error ? true : props["aria-invalid"]}
          aria-describedby={descritoPor(
            props["aria-describedby"],
            erroId,
            error,
          )}
          className={cn(
            className,
            error &&
              "border-red-500/50 focus-visible:ring-red-500/30 focus-visible:border-red-500",
          )}
        />
      ) : (
        <textarea
          {...props}
          value={localVal}
          onChange={handleChange}
          onFocus={handleFocus}
          onBlur={handleBlur}
          aria-invalid={error ? true : props["aria-invalid"]}
          aria-describedby={descritoPor(
            props["aria-describedby"],
            erroId,
            error,
          )}
          className={cn(
            className,
            error &&
              "border-red-500/50 focus:ring-red-500/30 focus:border-red-500",
          )}
        />
      )}
      {error && (
        <p
          id={erroId}
          role="alert"
          className="ml-1 flex items-center gap-1 text-[11px] font-bold text-red-400 duration-200 animate-in slide-in-from-top-1"
        >
          <AlertTriangle className="size-3.5 text-red-500" />
          {error}
        </p>
      )}
    </div>
  );
});
