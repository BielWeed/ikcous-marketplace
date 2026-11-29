import { rotuloDoDocumentoDaLoja } from "@/lib/dados-publicos-da-loja";
import {
  type ConfigComIdentidadeLegal,
  identidadeLegalDaLoja,
} from "@/lib/identidade-legal-da-loja";

export function VendidoPor({
  config,
  onNavigate,
  posicao = "inicio",
}: {
  readonly config?: ConfigComIdentidadeLegal | null;
  readonly onNavigate?: (view: "about-store") => void;
  readonly posicao?: "inicio" | "busca" | "produto";
}) {
  const identidade = identidadeLegalDaLoja(config);
  const documento = rotuloDoDocumentoDaLoja(identidade);
  const quem = [identidade?.razaoSocial, documento].filter(Boolean).join(" · ");
  if (!quem) return null;

  const margem =
    posicao === "produto"
      ? "-mx-1 lg:mx-0"
      : posicao === "busca"
        ? "mx-3 lg:mx-auto lg:w-full lg:max-w-screen-xl lg:px-8 2xl:max-w-[1440px]"
        : "mx-3";

  return (
    <p
      className={`break-words text-xs leading-4 text-muted-foreground ${margem}`}
    >
      Vendido por {quem} ·{" "}
      <a
        href="/about-store"
        className="inline-flex min-h-11 items-center font-semibold text-foreground underline underline-offset-2"
        onClick={
          onNavigate
            ? (event) => {
                if (
                  event.ctrlKey ||
                  event.metaKey ||
                  event.shiftKey ||
                  event.altKey
                )
                  return;
                event.preventDefault();
                onNavigate("about-store");
              }
            : undefined
        }
      >
        Informações da loja
      </a>
    </p>
  );
}
