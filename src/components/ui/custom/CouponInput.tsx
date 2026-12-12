import {
  codigoAlternativoDoCupom,
  codigoDigitadoDoCupom,
  normalizarCodigoDoCupom,
} from "@/lib/codigo-do-cupom";
import { formatCurrency } from "@/lib/utils";
import { Check, Tag, X } from "lucide-react";
import { memo, useEffect, useState } from "react";

interface CouponInputProps {
  /** `alternativo`: o mesmo código sem acento, sem espaço e sem aspas ou
   *  pontuação nas pontas, para tentar se o servidor não conhecer o digitado.
   *  Ausente quando seria igual. */
  onApply: (code: string, alternativo?: string) => void;
  onRemove: () => void;
  appliedCoupon?: { code: string; discount: number } | null;
  error?: string;
  /** O cupom aplicado ainda aguarda a resposta da conferência. */
  conferindo?: boolean;
  /** A conferência do cupom aplicado falhou por rede (para de dizer "Conferindo…"). */
  conferenciaFalhou?: boolean;
  /** Código pré-preenchido no campo (ex.: cupom removido na revalidação). */
  codigoSugerido?: string;
  /** Incrementa quando o mesmo código sugerido precisa voltar ao campo. */
  versaoCodigoSugerido?: number;
  /** Uma validação está em voo — o botão trava (toque duplo não valida duas vezes). */
  aplicando?: boolean;
  /** O pedido está saindo: aplicar e remover ficam apagados (diferente de
   *  `aplicando`, não escreve "Aplicando…"). */
  travado?: boolean;
  /** O número grande do cupom aplicado ("10%", "R$ 15"), quando a lista o conhece. */
  destaque?: string;
}

export const CouponInput = memo(function CouponInput({
  onApply,
  onRemove,
  appliedCoupon,
  error,
  conferindo = false,
  conferenciaFalhou = false,
  codigoSugerido,
  versaoCodigoSugerido,
  aplicando = false,
  travado = false,
  destaque,
}: CouponInputProps) {
  const [code, setCode] = useState(codigoSugerido ?? "");
  const [isFocused, setIsFocused] = useState(false);

  useEffect(() => {
    if (codigoSugerido) {
      setCode(codigoSugerido);
    }
  }, [codigoSugerido, versaoCodigoSugerido]);

  const digitado = codigoDigitadoDoCupom(code);
  const temCodigo = Boolean(normalizarCodigoDoCupom(code));

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (aplicando || travado) return;
    if (temCodigo && digitado) {
      // O painel grava o código SEM acento e SEM espaço; quem digita
      // "verão10", "VERAO 10" ou cola `"BEMVINDA10"` / `BEMVINDA10.` de uma
      // mensagem tem o cupom, só que escrito diferente. Vai primeiro como
      // digitado (um cupom antigo pode ter sido gravado com acento ou
      // pontuação e não pode quebrar) e a versão normalizada (já sem aspas ou
      // pontuação nas pontas) segue de reserva — quem aplica só a usa se o
      // servidor disser que o código não existe.
      const alternativo = codigoAlternativoDoCupom(code);
      if (alternativo && alternativo !== digitado) {
        onApply(digitado, alternativo);
      } else {
        onApply(digitado);
      }
    }
  };

  if (appliedCoupon) {
    // Frente B (28/09/2026): cores AA — o verde do desconto é emerald-700
    // sobre branco (5,2:1). A espera depende da conferência, não do valor:
    // um cupom válido também pode arredondar o desconto para R$ 0,00.
    // PASSO A3 (22/10/2026): o cupom aplicado é o cartão SELECIONADO — borda
    // forte + bolinha escura com check, no mesmo desenho dos cartões da lista.
    return (
      <div
        data-testid="cupom-aplicado"
        className="flex items-center gap-3 rounded-2xl border-2 border-zinc-900 bg-white p-3"
      >
        <span
          aria-hidden="true"
          className="flex min-h-16 min-w-16 shrink-0 flex-col items-center justify-center rounded-xl bg-zinc-100 p-2 text-center text-zinc-900"
        >
          {destaque ? (
            <>
              <span className="text-base font-black leading-none tracking-tight">
                {destaque}
              </span>
              <span className="mt-1 text-[11px] font-bold uppercase tracking-widest text-zinc-600">
                OFF
              </span>
            </>
          ) : (
            <Tag className="size-5" />
          )}
        </span>
        <div className="min-w-0 flex-1">
          <p className="break-words text-sm font-bold text-zinc-900">
            {appliedCoupon.code}{" "}
            <span className="font-medium text-emerald-700">aplicado</span>
          </p>
          <p
            className={
              conferenciaFalhou
                ? "text-xs font-semibold text-amber-800"
                : "text-xs font-semibold text-emerald-700"
            }
          >
            {conferindo
              ? "Conferindo o desconto…"
              : conferenciaFalhou
                ? "Desconto não conferido"
                : appliedCoupon.discount > 0
                  ? `Você economiza ${formatCurrency(appliedCoupon.discount)}`
                  : "Cupom aplicado"}
          </p>
          {/* Laudo de acessibilidade 03/09, achado 2: o botão diz o que faz.
              Frente B: o X virou a palavra "Remover" (alvo de 44px). */}
          <button
            type="button"
            onClick={onRemove}
            disabled={travado}
            aria-label="Remover cupom"
            className="-ml-2 min-h-11 rounded-lg px-2 text-sm font-semibold text-zinc-700 underline underline-offset-2 transition-colors hover:bg-zinc-100 disabled:cursor-not-allowed disabled:opacity-60"
          >
            Remover
          </button>
        </div>
        <span
          data-testid="selo-de-escolhida"
          aria-hidden="true"
          className="flex size-6 shrink-0 items-center justify-center rounded-full bg-zinc-900 text-white"
        >
          <Check className="size-3.5" strokeWidth={3} />
        </span>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-1.5">
      {/* Frente B: o campo ganhou rótulo de verdade (antes só placeholder). */}
      <label htmlFor="coupon-code-input" className="sr-only">
        Tem um código de cupom?
      </label>
      {/* Uma classe de borda/fundo por estado (sem duas brigando na mesma
          string — a ordem do CSS gerado decidia, e o erro não aparecia). */}
      <div
        className={`flex items-center gap-2 rounded-xl border p-1.5 transition-all ${
          error
            ? "border-red-600 bg-red-50"
            : isFocused
              ? "border-zinc-900 bg-white ring-2 ring-black/5"
              : "border-zinc-400 bg-white"
        }`}
      >
        <Tag
          aria-hidden="true"
          className={`ml-2 size-4 shrink-0 ${error ? "text-red-700" : "text-zinc-500"}`}
        />
        <input
          id="coupon-code-input"
          name="couponCode"
          type="text"
          value={code}
          onChange={(e) => setCode(e.target.value)}
          onFocus={() => setIsFocused(true)}
          onBlur={() => setIsFocused(false)}
          placeholder="Digite o código"
          autoComplete="off"
          autoCapitalize="characters"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="done"
          // Laudo de acessibilidade 03/09, achado 9: com erro, o campo se
          // declara inválido e aponta a mensagem (id abaixo).
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? "erro-cupom" : undefined}
          // Laudo 05/09, M3: o override que apagava o anel de foco global
          // morreu — anel só para teclado, padrão do BottomNav.
          className="min-w-0 flex-1 rounded-md bg-transparent text-base outline-none focus-visible:ring-2 focus-visible:ring-zinc-900/50 md:text-sm"
        />
        <button
          type="submit"
          // "Aplicando…" é passageiro: `aria-disabled` mantém o botão focado
          // (com `disabled` o foco caía no body e a recusa o deixava lá). O
          // clique repetido para na guarda de `handleSubmit`.
          disabled={!temCodigo || travado}
          aria-disabled={aplicando && !travado && temCodigo ? true : undefined}
          className="flex min-h-[44px] min-w-[70px] shrink-0 items-center justify-center rounded-lg bg-zinc-900 p-2 text-sm font-semibold text-white transition-colors hover:bg-black disabled:cursor-not-allowed disabled:bg-zinc-200 disabled:text-zinc-600 aria-disabled:cursor-not-allowed aria-disabled:bg-zinc-200 aria-disabled:text-zinc-600"
        >
          {aplicando ? "Aplicando…" : "Aplicar"}
        </button>
      </div>
      {error && (
        // Laudo de acessibilidade 03/09, achado 9: a recusa do cupom era
        // silenciosa para leitor de tela — role="alert" fala na hora, o
        // mesmo tratamento da recusa do pedido (SaidaDaRecusa.tsx).
        // Frente B: red-500 media 3,76:1 no branco; red-700 passa de 6:1.
        <p
          id="erro-cupom"
          role="alert"
          className="flex items-center gap-1 text-xs text-red-700"
        >
          <X aria-hidden="true" className="size-3 shrink-0" />
          {error}
        </p>
      )}
    </form>
  );
});
