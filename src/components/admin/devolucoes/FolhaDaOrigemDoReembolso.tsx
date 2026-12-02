import { Banknote, CreditCard, Landmark, Smartphone, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { FolhaDoPainel } from "@/components/admin/primitivos/FolhaDoPainel";
import { formatarReais } from "@/lib/devolucao";
import { numeroDoPedido } from "@/lib/numero-do-pedido";
import { supabase } from "@/lib/supabase";
import type { OrigemDaSaida } from "@/types/devolucao";

const OPCOES = [
  { origem: "gaveta", rotulo: "Dinheiro do caixa (gaveta)", Icone: Banknote },
  {
    origem: "banco_pix",
    rotulo: "PIX ou transferência da conta da loja",
    Icone: Landmark,
  },
  { origem: "maquininha", rotulo: "Estorno na maquininha", Icone: CreditCard },
  {
    origem: "mp_painel",
    rotulo: "Pelo Mercado Pago (no site ou app dele)",
    Icone: Smartphone,
  },
] as const;

export function rotuloDaOrigemDoReembolso(origem: string | null) {
  return (
    OPCOES.find((o) => o.origem === origem)?.rotulo ??
    "Devolução registrada pela loja"
  );
}

/** Só registra o que a lojista já devolveu. Nunca aciona o Mercado Pago. */
export function FolhaDaOrigemDoReembolso({
  valor,
  pedidoId,
  cliente,
  onFechar,
  onEscolher,
}: Readonly<{
  valor: number;
  pedidoId: string;
  cliente?: string | null;
  onFechar: () => void;
  onEscolher: (origem: OrigemDaSaida) => Promise<unknown>;
}>) {
  const [usouCaixa, setUsouCaixa] = useState<boolean | null>(null);
  const [enviando, setEnviando] = useState(false);
  const enviandoRef = useRef(false);
  const [origemSemRede, setOrigemSemRede] = useState<OrigemDaSaida | null>(
    null,
  );

  // Basta a existência de uma sessão, aberta ou fechada. Falha não é
  // evidência de que a loja nunca usou caixa; mantém o rótulo padrão.
  useEffect(() => {
    let vale = true;
    async function conferirCaixa() {
      try {
        const { data, error } = await supabase.rpc("fin_caixa_historico", {
          p_limite: 1,
        });
        if (vale && !error && Array.isArray(data))
          setUsouCaixa(data.length > 0);
      } catch {
        // A consulta é só para o rótulo; nunca impede o registro.
      }
    }
    void conferirCaixa();
    return () => {
      vale = false;
    };
  }, []);

  async function escolher(origem: OrigemDaSaida) {
    if (enviandoRef.current) return;
    if (!navigator.onLine) {
      setOrigemSemRede(origem);
      return;
    }
    enviandoRef.current = true;
    setEnviando(true);
    setOrigemSemRede(null);
    try {
      await onEscolher(origem);
    } finally {
      // Os chamadores tratam recusas e respostas incertas e relêem a ficha.
      // A tentativa offline acima é a única que sabemos não ter sido enviada.
      onFechar();
    }
  }

  function fecharSemGravar() {
    if (!enviandoRef.current) onFechar();
  }

  return (
    <FolhaDoPainel
      aberta
      variante="escolha"
      titulo="Como você devolveu o dinheiro?"
      descricao={`${formatarReais(valor)}${cliente ? ` para ${cliente}` : ""} — pedido #${numeroDoPedido(pedidoId)}`}
      onFechar={fecharSemGravar}
    >
      {origemSemRede !== null && (
        <div
          role="alert"
          className="rounded-xl border border-amber-400/40 bg-amber-400/10 p-3"
        >
          <p>Você está sem conexão. Nada foi registrado.</p>
          <button
            type="button"
            className="min-h-11 underline"
            onClick={() => void escolher(origemSemRede)}
          >
            Tentar de novo
          </button>
        </div>
      )}
      <div className="space-y-2.5" aria-busy={enviando}>
        {OPCOES.map(({ origem, rotulo, Icone }) => (
          <button
            key={origem}
            type="button"
            disabled={enviando}
            onClick={() => void escolher(origem)}
            className="flex min-h-[72px] w-full items-center gap-3.5 rounded-2xl border border-solid border-admin-border-strong bg-admin-raised px-3 py-2 text-left text-base font-bold text-zinc-100 hover:bg-admin-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-300 disabled:opacity-50"
          >
            <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-zinc-700">
              <Icone aria-hidden="true" className="size-6" />
            </span>
            {origem === "gaveta" && usouCaixa === false
              ? "Dinheiro em espécie"
              : rotulo}
          </button>
        ))}
      </div>
      <button
        type="button"
        disabled={enviando}
        onClick={fecharSemGravar}
        className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl text-base font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-300 disabled:opacity-50"
      >
        <X aria-hidden="true" className="size-5" />
        Cancelar
      </button>
    </FolhaDoPainel>
  );
}
