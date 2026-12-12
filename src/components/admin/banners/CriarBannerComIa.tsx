import { OpcoesDaBusca } from "@/components/admin/BarraDeBusca";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  OBJETIVOS,
  type ObjetivoDoBanner,
  PASSOS_DA_IA,
  ROTULOS_DOS_OBJETIVOS,
  gerarPromptDeBanner,
} from "@/lib/prompt-de-banner";
import {
  ehHeic,
  ehImagem,
  prepararFoto,
  recusaDeFoto,
} from "@/lib/recusa-de-foto";
import { Copy, Upload } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";

interface CriarBannerComIaProps {
  nomeDaLoja?: string;
  produtoInicial?: string;
  aoEscolherImagem(file: File): void;
  /** `true` enquanto o texto montado aqui difere do inicial: fechar perderia. */
  aoTerAlgoParaPerder?(valor: boolean): void;
}

export function CriarBannerComIa({
  nomeDaLoja,
  produtoInicial = "",
  aoEscolherImagem,
  aoTerAlgoParaPerder,
}: CriarBannerComIaProps) {
  const id = useId();
  const [objetivo, definirObjetivo] = useState<ObjetivoDoBanner>("promocao");
  const [produto, definirProduto] = useState(produtoInicial);
  const [estilo, definirEstilo] = useState<"escuro" | "claro">("escuro");
  const [copiando, definirCopiando] = useState(false);
  const [erroDaImagem, definirErroDaImagem] = useState<string | null>(null);
  const [aviso, definirAviso] = useState({ texto: "", mensagem: "" });
  const caixaDeTexto = useRef<HTMLTextAreaElement>(null);
  const entradaDeImagem = useRef<HTMLInputElement>(null);
  const geracaoDaImagem = useRef(0);
  const aoEscolherImagemRef = useRef(aoEscolherImagem);
  useEffect(() => {
    aoEscolherImagemRef.current = aoEscolherImagem;
  }, [aoEscolherImagem]);
  useEffect(
    () => () => {
      geracaoDaImagem.current += 1;
    },
    [],
  );
  const texto = gerarPromptDeBanner({
    objetivo,
    nomeDoProduto: produto,
    nomeDaLoja,
    estilo,
  });
  // O texto a copiar nasce destas três escolhas: mexer em qualquer uma é o
  // que Esc/Voltar jogariam fora.
  const temAlgoParaPerder =
    produto.trim() !== produtoInicial.trim() ||
    objetivo !== "promocao" ||
    estilo !== "escuro";
  useEffect(() => {
    if (!temAlgoParaPerder || !aoTerAlgoParaPerder) return;
    aoTerAlgoParaPerder(true);
    return () => aoTerAlgoParaPerder(false);
  }, [temAlgoParaPerder, aoTerAlgoParaPerder]);

  async function copiarTexto() {
    if (copiando) return;
    definirCopiando(true);
    definirAviso({ texto, mensagem: "" });
    let copiou = false;
    try {
      await navigator.clipboard.writeText(texto);
      copiou = true;
    } catch {
      const caixa = caixaDeTexto.current;
      const focoAnterior = document.activeElement;
      try {
        if (caixa) {
          caixa.focus({ preventScroll: true });
          caixa.select();
          copiou = document.execCommand("copy");
        }
      } catch {
        copiou = false;
      } finally {
        if (copiou && focoAnterior instanceof HTMLElement) {
          focoAnterior.focus({ preventScroll: true });
        }
      }
    } finally {
      definirCopiando(false);
      definirAviso({
        texto,
        mensagem: copiou
          ? "Texto copiado"
          : "Não deu para copiar. Selecione o texto e copie.",
      });
    }
  }

  return (
    <div className="mx-auto w-full min-w-0 max-w-2xl space-y-6 text-zinc-100">
      {/* Sem "Voltar" próprio: o da barra superior do painel já volta uma etapa
          (e pergunta antes se há texto a perder), como no resto do editor. */}
      <header>
        <h1 className="text-2xl font-bold">Criar a imagem com IA</h1>
        <p className="mt-2 text-sm leading-relaxed text-zinc-400">
          Copie o texto e cole no ChatGPT ou no Gemini para criar a imagem.
        </p>
      </header>

      <section aria-labelledby={`${id}-objetivo`} className="space-y-4">
        <h2 id={`${id}-objetivo`} className="text-base font-semibold">
          1. O que você quer divulgar?
        </h2>
        <div
          className="flex flex-wrap gap-2"
          role="group"
          aria-label="Objetivo do banner"
        >
          <OpcoesDaBusca
            opcoes={OBJETIVOS.map((valor) => ({
              valor,
              rotulo: ROTULOS_DOS_OBJETIVOS.get(valor) ?? valor,
              selecionada: objetivo === valor,
              onClick: () => definirObjetivo(valor),
            }))}
          />
        </div>
        <div className="space-y-2">
          <label
            htmlFor={`${id}-produto`}
            className="block text-sm text-zinc-300"
          >
            Nome do produto (opcional)
          </label>
          <Input
            id={`${id}-produto`}
            type="text"
            value={produto}
            maxLength={100}
            onChange={(evento) => definirProduto(evento.target.value)}
            className="min-h-11 border-admin-border-strong bg-admin-raised text-zinc-100"
            placeholder="Ex.: Camiseta azul"
          />
        </div>
        <fieldset className="space-y-2">
          <legend className="text-sm text-zinc-400">Fundo da imagem</legend>
          <div className="flex flex-wrap gap-2">
            <OpcoesDaBusca
              opcoes={(["escuro", "claro"] as const).map((valor) => ({
                valor,
                rotulo: valor === "escuro" ? "Escuro" : "Claro",
                selecionada: estilo === valor,
                onClick: () => definirEstilo(valor),
              }))}
            />
          </div>
        </fieldset>
      </section>

      <section aria-labelledby={`${id}-copiar`} className="space-y-3">
        <h2 id={`${id}-copiar`} className="text-base font-semibold">
          <label htmlFor={`${id}-texto`}>2. Copie este texto</label>
        </h2>
        <Textarea
          ref={caixaDeTexto}
          id={`${id}-texto`}
          value={texto}
          readOnly
          rows={8}
          className="w-full resize-y rounded-2xl border-admin-border-strong bg-admin-raised p-4 text-sm leading-relaxed text-zinc-200"
        />
        <Button
          type="button"
          onClick={copiarTexto}
          className="min-h-11 w-full whitespace-normal bg-foreground font-bold text-background hover:opacity-90"
        >
          <Copy aria-hidden="true" />
          {copiando ? "Copiando…" : "Copiar texto"}
        </Button>
        <p role="status" aria-atomic="true" className="text-sm text-zinc-300">
          {aviso.texto === texto ? aviso.mensagem : ""}
        </p>
      </section>

      <section aria-labelledby={`${id}-enviar`} className="space-y-4">
        <h2 id={`${id}-enviar`} className="text-base font-semibold">
          3. Cole e traga a imagem pronta
        </h2>
        <ol className="list-decimal space-y-3 pl-5 text-sm leading-relaxed text-zinc-300">
          {PASSOS_DA_IA.map((passo) => (
            <li key={passo}>{passo}</li>
          ))}
        </ol>
        <input
          ref={entradaDeImagem}
          type="file"
          accept="image/*"
          aria-label="Escolher imagem pronta"
          hidden
          onChange={(evento) => {
            const arquivo = evento.target.files?.[0];
            evento.target.value = "";
            if (!arquivo) return;
            const geracao = ++geracaoDaImagem.current;
            if (ehHeic(arquivo)) {
              void prepararFoto(arquivo).then((preparada) => {
                if (geracaoDaImagem.current !== geracao) return;
                if (preparada.recusa !== null) {
                  definirErroDaImagem(preparada.recusa);
                  return;
                }
                definirErroDaImagem(null);
                aoEscolherImagemRef.current(preparada.arquivo);
              });
              return;
            }
            const recusa = recusaDeFoto(arquivo);
            if (recusa) {
              definirErroDaImagem(
                !ehImagem(arquivo)
                  ? "Escolha um arquivo de imagem (JPG, PNG ou WebP)."
                  : recusa,
              );
              return;
            }
            definirErroDaImagem(null);
            aoEscolherImagem(arquivo);
          }}
        />
        <Button
          type="button"
          variant="outline"
          onClick={() => entradaDeImagem.current?.click()}
          className="min-h-11 w-full whitespace-normal border-solid border-admin-border-strong bg-admin-raised text-zinc-100"
        >
          <Upload aria-hidden="true" /> Já criei, enviar a imagem
        </Button>
        {erroDaImagem && (
          <p role="alert" className="text-sm text-zinc-300">
            {erroDaImagem}
          </p>
        )}
      </section>
    </div>
  );
}
