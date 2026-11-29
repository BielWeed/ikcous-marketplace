import {
  TIPOS_DE_POLITICA,
  nomeDaPolitica,
  viewDaPolitica,
} from "@/lib/nomes-das-politicas";
import type { View } from "@/types";
import { haptic } from "@/utils/haptic";

import {
  AVISO_DE_RESPONSABILIDADE_DA_LOJA,
  linkDoWhatsappDaLoja,
  rotuloDoDocumentoDaLoja,
} from "@/lib/dados-publicos-da-loja";
import type { IdentidadeLegalDaLoja } from "@/lib/identidade-legal-da-loja";

/**
 * Os três links das políticas, mais o "Sobre a loja", no fim da vitrine. Aqui é navegação mesmo (a cliente não
 * está no meio de nada): leva à página, e o voltar do app traz de volta.
 * Arquivo próprio e leve (só botões): a Home não carrega a folha de leitura.
 *
 * Os dados públicos preenchidos aparecem abaixo dos links, sem texto de políticas.
 */
export function RodapeDasPoliticas({
  onNavigate,
  identidade,
  endereco,
  whatsapp,
}: {
  readonly onNavigate: (view: View) => void;
  readonly identidade?: IdentidadeLegalDaLoja | null;
  readonly endereco?: string | null;
  readonly whatsapp?: string | null;
}) {
  const quem = [identidade?.razaoSocial, rotuloDoDocumentoDaLoja(identidade)]
    .filter(Boolean)
    .join(" · ");
  const email = identidade?.email;
  const enderecoVisivel = endereco?.trim();
  const linkWhatsapp = linkDoWhatsappDaLoja(whatsapp);

  return (
    <>
      <nav
        aria-label="Políticas da loja"
        data-testid="rodape-das-politicas"
        className="relative z-10 mt-8 flex flex-wrap items-center justify-center gap-x-1 border-t border-border pt-2"
      >
        {TIPOS_DE_POLITICA.map((tipo) => (
          <button
            key={tipo}
            type="button"
            onClick={() => {
              haptic.light();
              onNavigate(viewDaPolitica(tipo));
            }}
            className="flex min-h-11 items-center px-2 text-xs font-semibold text-muted-foreground underline underline-offset-2"
          >
            {nomeDaPolitica(tipo)}
          </button>
        ))}
        {/* Quem não tem conta não chega em "Sobre a loja" pelo Perfil. */}
        <button
          type="button"
          onClick={() => {
            haptic.light();
            onNavigate("about-store");
          }}
          className="flex min-h-11 items-center px-2 text-xs font-semibold text-muted-foreground underline underline-offset-2"
        >
          Sobre a loja
        </button>
      </nav>
      {(quem || email || enderecoVisivel || linkWhatsapp) && (
        <div
          data-testid="rodape-identidade-legal"
          className="relative z-10 flex flex-col items-center px-4 pb-2 text-center text-xs text-muted-foreground"
        >
          {quem && <p className="break-words">{quem}</p>}
          {enderecoVisivel && (
            <p className="mt-2 break-words">{enderecoVisivel}</p>
          )}
          <div className="flex flex-wrap justify-center gap-x-4">
            {email && (
              <a
                href={`mailto:${email.replaceAll("%", "%25")}`}
                className="flex min-h-11 items-center break-all font-semibold underline underline-offset-2"
              >
                {email}
              </a>
            )}
            {linkWhatsapp && (
              <a
                href={linkWhatsapp}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-11 items-center font-semibold underline underline-offset-2"
              >
                WhatsApp {whatsapp}
              </a>
            )}
          </div>
        </div>
      )}
      <p className="relative z-10 mx-3 mt-8 border-t border-border px-4 pt-4 text-center text-xs leading-4 text-muted-foreground">
        {AVISO_DE_RESPONSABILIDADE_DA_LOJA}
      </p>
    </>
  );
}
