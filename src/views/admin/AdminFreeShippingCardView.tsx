import { AvisoDaLojaSemDados } from "@/components/admin/AvisoDaLojaSemDados";
import { Button } from "@/components/ui/button";
import { NOMES_DO_PAINEL } from "@/config/nomes-do-painel";
import { useStore } from "@/contexts/StoreContext";
import { useOnlineStatus } from "@/hooks/useOnlineStatus";
import {
  cardDeFreteSemEntrega,
  semMetaDeFreteGratis,
} from "@/lib/estrategias-de-frete";
import { modoDaEntregaNaCidade } from "@/lib/guarda-de-frete";
import type { StoreConfig } from "@/types";
import { Truck } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { toast } from "sonner";
import "./portas-de-ajustes-desktop.css";
import "./ajustes-venda-desktop.css";

type Estilo = StoreConfig["freeShippingCardStyle"];
interface AdminFreeShippingCardViewProps {
  active?: boolean;
  onSetDirty?: (dirty: boolean) => void;
}

function Previa({ compacto }: { compacto: boolean }) {
  return (
    <div
      aria-hidden="true"
      data-ajuste-frete-gratis-previa=""
      className="rounded-2xl bg-zinc-950 p-3.5 text-left text-white"
    >
      {!compacto && (
        <p className="text-[11px] text-zinc-400">Entrega grátis na cidade</p>
      )}
      <p className="text-[13px] font-bold leading-[18px]">
        {compacto ? (
          <>
            Faltam <span className="text-emerald-400">R$ 20,10</span> p/ frete
            grátis na cidade
          </>
        ) : (
          <>
            Falta pouquinho pro{" "}
            <span className="text-emerald-400">Frete Grátis!</span>
          </>
        )}
      </p>
      {!compacto && (
        <p className="mt-2 text-xs text-zinc-300">
          Adicione mais R$ 20,10 para garantir.
        </p>
      )}
      <div className="mt-3 flex items-center gap-3">
        <div className="h-1.5 min-w-0 flex-1 rounded-full bg-zinc-800">
          <div className="h-full w-[86.6%] rounded-full bg-emerald-500" />
        </div>
        <span className="shrink-0 text-[11px] tabular-nums text-zinc-300">
          129,90 / 150,00
        </span>
      </div>
    </div>
  );
}

export function AdminFreeShippingCardView({
  active = true,
  onSetDirty,
}: AdminFreeShippingCardViewProps) {
  const {
    config,
    isLoaded: configLoaded,
    updateConfig,
    configIndisponivel,
    refresh,
  } = useStore();
  // A leitura da config falhou e não há cópia no aparelho: `config` é a de
  // fábrica, e o estilo mostrado não é o da loja. Gravar dali mesclaria o
  // resultado na fábrica e o guardaria no cofre do aparelho como se fosse a
  // config de verdade. `=== true`: contexto sem o campo lê como "não falhou".
  const configFalhou = configIndisponivel === true;
  const offline = useOnlineStatus();
  // As mesmas guardas do card na loja (FreeShippingBlock): por que ele sumiu.
  let aviso: string | undefined;
  if (configLoaded && !configFalhou) {
    // Sem entrega vem antes: ligar a regra não faria o card aparecer.
    if (
      semMetaDeFreteGratis(config) ||
      (config.freeShippingMin > 0 && cardDeFreteSemEntrega(config))
    )
      aviso =
        "A loja só faz retirada na cidade, então o card não aparece na loja.";
    else if (!(config.freeShippingMin > 0))
      aviso =
        modoDaEntregaNaCidade(config) === "so_retiro"
          ? `Sem frete grátis por valor de compra, o card não aparece na loja. Como a loja só faz retirada na cidade, ligue em ${NOMES_DO_PAINEL["admin-shipping"]} o mesmo valor na sua região e fora da região.`
          : `Sem frete grátis por valor de compra na sua região, o card não aparece na loja. Ligue em ${NOMES_DO_PAINEL["admin-shipping"]}.`;
  }
  const estilo = config.freeShippingCardStyle ?? "completo";
  const [edicao, setEdicao] = useState({
    origem: estilo,
    base: estilo,
    valor: estilo,
  });
  const [salvando, setSalvando] = useState(false);
  const [salvo, setSalvo] = useState(false);
  const trava = useRef(false);
  // Uma leitura tardia acompanha a loja sem apagar uma escolha ainda não salva.
  if (edicao.origem !== estilo) {
    setEdicao({
      origem: estilo,
      base: estilo,
      valor: edicao.valor === edicao.base ? estilo : edicao.valor,
    });
  }
  const dirty = edicao.valor !== edicao.base;
  const onSetDirtyRef = useRef(onSetDirty);
  useLayoutEffect(() => {
    onSetDirtyRef.current = onSetDirty;
  }, [onSetDirty]);
  const wasActiveRef = useRef(active);
  useEffect(() => {
    if (active) {
      wasActiveRef.current = true;
      onSetDirtyRef.current?.(dirty);
    } else if (wasActiveRef.current) {
      wasActiveRef.current = false;
      onSetDirtyRef.current?.(false);
    }
  }, [active, dirty]);
  useEffect(
    () => () => {
      if (wasActiveRef.current) onSetDirtyRef.current?.(false);
    },
    [],
  );

  async function salvar() {
    if (
      trava.current ||
      offline ||
      !active ||
      !configLoaded ||
      configFalhou ||
      !dirty
    )
      return;
    trava.current = true;
    setSalvando(true);
    const valor = edicao.valor;
    try {
      const ok = await updateConfig(
        { freeShippingCardStyle: valor },
        { silent: true },
      );
      if (!ok) throw new Error("Gravação não confirmada");
      setEdicao((atual) => ({ ...atual, base: valor }));
      setSalvo(true);
      toast.success("Card de frete grátis salvo.");
    } catch {
      toast.error(
        "Não foi possível confirmar que o card foi salvo. Confira se a mudança apareceu antes de tentar de novo.",
      );
    } finally {
      trava.current = false;
      setSalvando(false);
    }
  }

  return (
    <div
      data-porta-ajustes="frete-gratis"
      className="pb-admin mx-auto max-w-lg space-y-4 px-4 pt-4 text-zinc-50 xl:max-w-4xl 2xl:max-w-6xl"
    >
      <header data-ajuste-topo="">
        <span data-quatro-so-desktop="" data-quatro-sobretitulo="">
          Aparência da loja
        </span>
        <h1 className="text-[22px] font-bold leading-7">
          Card de frete grátis
        </h1>
        <p className="mt-1 text-[13px] leading-[18px] text-zinc-400">
          {aviso ?? "Escolha como o aviso aparece na página inicial da loja."}
        </p>
      </header>
      {/* Fora do fieldset de propósito: ele fica travado com a leitura falha,
          e o "Tentar de novo" do aviso tem de seguir ativo. */}
      {configLoaded && configFalhou && (
        <AvisoDaLojaSemDados
          onTentarDeNovo={() => void refresh({ onlyConfig: true })}
        />
      )}
      <fieldset
        data-ajuste-frete-gratis-comparacao=""
        className="space-y-3 xl:grid xl:grid-cols-2 xl:items-start xl:gap-4 xl:space-y-0"
        disabled={!active || !configLoaded || configFalhou || salvando}
      >
        <legend className="sr-only">Estilo do card de frete grátis</legend>
        <div data-ajuste-so-desktop="" data-ajuste-frete-gratis-titulo="">
          <h2>Compare os dois formatos</h2>
          <p>
            A escolha muda a aparência do card, não a regra do frete grátis.
          </p>
        </div>
        {(["completo", "compacto"] as const).map((opcao) => (
          <label
            key={opcao}
            className={`block cursor-pointer space-y-3 rounded-[20px] border bg-admin-card p-4 focus-within:ring-2 focus-within:ring-zinc-400 ${edicao.valor === opcao ? "border-zinc-50" : "border-admin-border"}`}
          >
            <span className="flex min-h-11 flex-wrap items-center gap-2">
              <input
                type="radio"
                name="estilo-card-frete"
                value={opcao}
                checked={edicao.valor === opcao}
                className="size-5 accent-foreground"
                onChange={() => {
                  setEdicao((atual) => ({ ...atual, valor: opcao as Estilo }));
                  setSalvo(false);
                }}
              />
              <span className="text-[15px] font-bold">
                {opcao === "completo" ? "Completo" : "Compacto"}
              </span>
              {configLoaded &&
                !configFalhou &&
                !aviso &&
                edicao.base === opcao && (
                  <span
                    data-ajuste-so-desktop=""
                    data-ajuste-frete-gratis-em-uso=""
                  >
                    Em uso
                  </span>
                )}
              <span
                data-quatro-card-detalhe=""
                className="text-xs text-zinc-400"
              >
                {opcao === "completo" ? (
                  <>
                    <span data-quatro-detalhe-movel="">
                      O atual, com título e explicação
                    </span>
                    <span data-quatro-so-desktop="">
                      Título e explicação para orientar o cliente.
                    </span>
                  </>
                ) : (
                  "Uma faixa só, ocupa menos espaço"
                )}
              </span>
            </span>
            <Previa compacto={opcao === "compacto"} />
          </label>
        ))}
      </fieldset>
      {offline && (
        <p role="alert" className="text-sm text-red-400">
          Sem conexão com a internet. Você pode ver a prévia, mas precisa estar
          online para salvar.
        </p>
      )}
      {!configLoaded && (
        <p role="status" className="text-sm text-zinc-400">
          Carregando a escolha da loja…
        </p>
      )}
      <div data-ajuste-frete-gratis-rodape="" className="space-y-4">
        <Button
          data-ajuste-frete-gratis-salvar=""
          disabled={
            offline ||
            !active ||
            !configLoaded ||
            configFalhou ||
            salvando ||
            !dirty
          }
          onClick={() => void salvar()}
          className="h-[52px] w-full rounded-full bg-zinc-50 font-bold text-zinc-950 hover:bg-zinc-200 2xl:ml-auto 2xl:flex 2xl:w-72"
        >
          <Truck aria-hidden="true" className="size-4" />
          {salvando ? "Salvando…" : "Salvar"}
        </Button>
        <p
          data-ajuste-frete-gratis-estado=""
          role="status"
          className="text-center text-xs text-zinc-400"
        >
          {dirty ? "Ainda não salvo" : salvo ? "Salvo" : "Sem alterações"}
        </p>
        <p className="text-center text-xs text-zinc-400">
          A escolha vale para esta loja, no celular de todos os clientes. Só
          muda a aparência do card, não a regra do frete grátis.
        </p>
      </div>
    </div>
  );
}
