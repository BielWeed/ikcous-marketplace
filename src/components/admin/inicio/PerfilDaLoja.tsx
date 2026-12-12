import { copiarParaClipboard } from "@/lib/copiar-para-clipboard";
import { primeiraLetra } from "@/lib/primeira-letra";
import {
  AlertCircle,
  CheckCircle2,
  MapPin,
  Share2,
  UserRound,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

/**
 * Primeira linha de "Sua loja" no Início: logo (ou a inicial), nome da loja,
 * cidade/UF, quem está no comando e o botão de compartilhar o link da loja
 * (WhatsApp/Instagram). O antigo "Ver loja" saiu: o botão Voltar do Perfil
 * já leva para a vitrine — dois botões para o mesmo lugar não fazem sentido.
 * É só uma linha: o cartão e o título "Sua loja" são da tela.
 * Componente puro — quem lê `useStore`/`useAuth` é a ponte em
 * `AdminDashboardView`.
 */
export function PerfilDaLoja({
  nome,
  logoUrl,
  cidade,
  uf,
  responsavel,
}: Readonly<{
  nome: string;
  logoUrl: string | null;
  cidade: string | null;
  uf: string | null;
  responsavel: string | null;
}>) {
  const [logoFalhou, setLogoFalhou] = useState(false);
  // Sem o menu do aparelho: o endereço fica na tela, copiado ou não.
  const [semMenu, setSemMenu] = useState<{
    url: string;
    copiou: boolean;
  } | null>(null);
  const inicial = primeiraLetra(nome, 1, "L");
  const local = [cidade, uf].filter(Boolean).join(" / ");

  // Copiar o link, mesma regra do `copiarParaClipboard` (só comemora quando
  // DEU CERTO). É o caminho de quem não tem menu de compartilhar e também o
  // de quem tem, mas o menu falhou.
  async function copiarOLink(url: string) {
    const copiou = await copiarParaClipboard(url);
    if (copiou) {
      toast.success("Link da loja copiado");
    } else {
      toast.error("Não foi possível compartilhar agora");
    }
    setSemMenu({ url, copiou });
  }

  async function compartilharLoja() {
    setSemMenu(null);
    const url = `${window.location.origin}/`;
    if (navigator.share) {
      try {
        await navigator.share({
          title: nome,
          text: `Conheça a ${nome} — compre pelo app:`,
          url,
        });
      } catch (erro) {
        // Cancelar o share (usuário fechou a folha) não é falha — é a pessoa
        // desistindo: silêncio. Qualquer outra falha do menu (sem permissão
        // etc.) cai na cópia do link, como na vitrine (ProductView).
        if ((erro as { name?: string } | null)?.name === "AbortError") return;
        await copiarOLink(url);
      }
      return;
    }
    // Desktop não tem Web Share API: cai para copiar o link.
    await copiarOLink(url);
  }

  return (
    <div className="min-w-0 py-3">
      {/* Em 320px ou com a fonte ampliada o botão desce de linha. */}
      <div className="flex min-w-0 flex-wrap items-center gap-3">
        <div className="flex min-w-0 flex-1 basis-40 items-center gap-3">
          <div className="flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-admin-border bg-admin-raised text-zinc-300">
            {logoUrl && !logoFalhou ? (
              <img
                src={logoUrl}
                alt={`Logo da ${nome}`}
                className="size-full object-cover"
                onError={() => setLogoFalhou(true)}
              />
            ) : (
              <span
                aria-hidden="true"
                className="text-xl font-bold text-zinc-300"
              >
                {inicial}
              </span>
            )}
          </div>

          <div className="relative min-w-0 flex-1">
            <h3 className="break-words text-base font-bold leading-snug text-white [overflow-wrap:anywhere]">
              {nome}
            </h3>
            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-zinc-400">
              {local ? (
                <span className="inline-flex min-w-0 items-center gap-1">
                  <MapPin className="size-3.5 shrink-0" aria-hidden="true" />
                  <span className="break-words [overflow-wrap:anywhere]">
                    {local}
                  </span>
                </span>
              ) : null}
              {responsavel ? (
                <span className="inline-flex min-w-0 items-center gap-1">
                  <UserRound className="size-3.5 shrink-0" aria-hidden="true" />
                  <span className="break-words [overflow-wrap:anywhere]">
                    {responsavel}
                  </span>
                </span>
              ) : null}
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={() => void compartilharLoja()}
          aria-label="Compartilhar o link da loja"
          className="ml-auto flex min-h-11 min-w-11 max-w-full items-center justify-center gap-1.5 rounded-full border border-solid border-admin-border bg-admin-raised px-3 text-sm font-semibold text-zinc-200 transition-colors hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300"
        >
          <Share2 className="size-4 shrink-0" aria-hidden="true" />
          <span aria-hidden="true" className="min-w-0 [overflow-wrap:anywhere]">
            Compartilhar
          </span>
        </button>
      </div>
      {semMenu ? (
        <div
          role="status"
          className="mt-3 space-y-2 border-t border-admin-border pt-3"
        >
          <p
            className={`flex items-center gap-2 text-sm font-semibold ${semMenu.copiou ? "text-emerald-400" : "text-amber-400"}`}
          >
            {semMenu.copiou ? (
              <CheckCircle2 className="size-5 shrink-0" aria-hidden="true" />
            ) : (
              <AlertCircle className="size-5 shrink-0" aria-hidden="true" />
            )}
            {semMenu.copiou
              ? "Endereço da loja copiado"
              : "Não deu para copiar sozinho"}
          </p>
          <p className="text-sm leading-relaxed text-zinc-400">
            {semMenu.copiou
              ? "O menu de compartilhar não abriu, então copiamos o endereço. Cole no WhatsApp ou na bio do Instagram."
              : "Toque e segure o endereço abaixo para copiar."}
          </p>
          <p
            data-endereco-da-loja=""
            className="select-all break-all rounded-lg border border-admin-border bg-admin-raised px-3 py-2 text-sm text-white"
          >
            {semMenu.url}
          </p>
        </div>
      ) : null}
    </div>
  );
}
