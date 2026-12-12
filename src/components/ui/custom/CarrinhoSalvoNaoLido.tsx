import { ShoppingBag } from "lucide-react";
import { useRef, useState } from "react";

interface CarrinhoSalvoNaoLidoProps {
  /** Relê o carrinho salvo da conta (`relerCarrinhoSalvo` do CartContext). */
  onTentarDeNovo: () => Promise<void> | void;
  /** O caminho para fora da tela (loja, ou carrinho) -- nunca um beco. */
  onSair: () => void;
  rotuloDoSair: string;
}

interface FaixaCarrinhoSalvoNaoLidoProps {
  /** Relê o carrinho salvo da conta (`relerCarrinhoSalvo` do CartContext). */
  onTentarDeNovo: () => Promise<void> | void;
}

function useTentarDeNovo(onTentarDeNovo: () => Promise<void> | void) {
  const [tentando, setTentando] = useState(false);
  const tentandoRef = useRef(false);
  const tentar = async () => {
    if (tentandoRef.current) return;
    tentandoRef.current = true;
    setTentando(true);
    try {
      await onTentarDeNovo();
    } finally {
      tentandoRef.current = false;
      setTentando(false);
    }
  };
  return { tentando, tentar };
}

/**
 * O carrinho salvo na conta não carregou (sem internet, erro do banco ou
 * demora). Lista vazia aqui NÃO é carrinho vazio: dizer "vazio" fazia a cliente
 * achar que perdeu o carrinho. A tela cai sozinha quando a leitura dá certo
 * (`carrinhoSalvoNaoLido` do CartContext volta a falso).
 */
export function CarrinhoSalvoNaoLido({
  onTentarDeNovo,
  onSair,
  rotuloDoSair,
}: CarrinhoSalvoNaoLidoProps) {
  const { tentando, tentar } = useTentarDeNovo(onTentarDeNovo);
  return (
    <div className="flex flex-col items-center justify-center gap-4 px-8 py-10 text-center">
      <div className="flex size-16 items-center justify-center rounded-[20px] bg-muted/60 text-muted-foreground">
        <ShoppingBag className="size-8" strokeWidth={1.5} aria-hidden="true" />
      </div>
      <p
        role="status"
        className="mx-auto max-w-[280px] text-[15px] leading-snug text-foreground"
      >
        Não conseguimos carregar seu carrinho salvo agora. Estamos tentando de
        novo.
      </p>
      <button
        type="button"
        onClick={tentar}
        disabled={tentando}
        className="flex min-h-11 items-center justify-center rounded-2xl bg-foreground px-8 text-[15px] font-semibold text-background transition-colors hover:bg-foreground/90 active:scale-[0.98] disabled:opacity-60"
      >
        {tentando ? "Tentando…" : "Tentar de novo"}
      </button>
      <button
        type="button"
        onClick={onSair}
        className="min-h-11 px-4 text-[15px] font-semibold text-foreground underline underline-offset-4"
      >
        {rotuloDoSair}
      </button>
    </div>
  );
}

/**
 * Versão compacta para quando já existem peças locais no carrinho ou no
 * checkout, mas o carrinho salvo da conta ainda não carregou: avisa sem
 * esconder os itens nem travar o botão Finalizar.
 */
export function FaixaCarrinhoSalvoNaoLido({
  onTentarDeNovo,
}: Readonly<FaixaCarrinhoSalvoNaoLidoProps>) {
  const { tentando, tentar } = useTentarDeNovo(onTentarDeNovo);
  return (
    <div
      role="status"
      data-testid="faixa-carrinho-salvo-nao-lido"
      className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-solid border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950 dark:border-amber-500/40 dark:bg-amber-950/40 dark:text-amber-100"
    >
      <div className="flex min-w-0 flex-1 items-start gap-2.5">
        <ShoppingBag
          className="mt-0.5 size-4 shrink-0 text-amber-700 dark:text-amber-300"
          strokeWidth={1.75}
          aria-hidden="true"
        />
        <p className="leading-snug">
          Seu carrinho salvo na conta ainda não carregou. As peças que você
          guardou antes podem não aparecer aqui.
        </p>
      </div>
      <button
        type="button"
        onClick={tentar}
        disabled={tentando}
        className="flex min-h-11 shrink-0 items-center justify-center rounded-xl bg-foreground px-4 text-sm font-semibold text-background transition-colors hover:bg-foreground/90 active:scale-[0.98] disabled:opacity-60"
      >
        {tentando ? "Tentando…" : "Tentar de novo"}
      </button>
    </div>
  );
}
