import { Mail, MapPin, RefreshCw } from "lucide-react";
import { useMemo } from "react";

import { AvisoDadosDaLojaIndisponiveis } from "@/components/ui/custom/AvisoDadosDaLojaIndisponiveis";
import { BotaoWhatsapp } from "@/components/ui/custom/BotaoWhatsapp";
import { useStore } from "@/contexts/StoreContext";
import { usePoliticaDeTrocasDaLoja } from "@/hooks/usePoliticaDeTrocasDaLoja";
import { abrirWhatsapp } from "@/lib/abrir-whatsapp";
import { enderecoEmUmaFrase } from "@/lib/endereco-da-loja";
import {
  hrefMailtoDoEmail,
  identidadeLegalDaLoja,
  linhaDoResponsavel,
} from "@/lib/identidade-legal-da-loja";
import { lojaTemWhatsapp } from "@/lib/loja-tem-whatsapp";
import { nomeDaLoja } from "@/lib/nome-da-loja";
import type { TipoDePolitica } from "@/lib/nomes-das-politicas";
import {
  limparTelefoneBrasileiro,
  telefoneDaLojaParaExibicao,
} from "@/lib/telefone-br";
import {
  type DocumentoDePolitica,
  montarPolitica,
  rotuloDaVersao,
} from "@/lib/textos-das-politicas";

/**
 * O documento da política (Termos, Privacidade ou Trocas) em tela: resumo,
 * seções e o contato da loja. Serve a página inteira (`PoliticaDaLojaView`)
 * e a folha que abre no checkout, no produto e no cadastro — por isso o
 * título fica por conta de quem o usa (h1 na página, título da folha lá).
 *
 * Só `trocas` consulta o banco (a política que a lojista configurou); os
 * outros dois textos são fixos. Cores pelos tokens do tema (`foreground`,
 * `muted-foreground`, `border`), nunca zinc fixo: vale no claro e no escuro.
 */
export function ConteudoDaPolitica({
  tipo,
}: { readonly tipo: TipoDePolitica }) {
  const { config } = useStore();
  const nome = nomeDaLoja(config);
  const trocas = usePoliticaDeTrocasDaLoja(tipo === "trocas");
  // "Responsável: razão social — CNPJ — contato" só existe se a lojista
  // declarou; sem isso o texto é exatamente o de sempre.
  const responsavel = linhaDoResponsavel(identidadeLegalDaLoja(config));
  // O endereço físico entra na linha do responsável dos Termos (a mesma fonte
  // do bloco de contato: Minha loja › Endereço). Sem endereço, nada a mais.
  const endereco = enderecoEmUmaFrase(config.storeAddress);

  const documento: DocumentoDePolitica = useMemo(
    () =>
      montarPolitica(tipo, { nome, responsavel, endereco }, trocas.politica),
    [tipo, nome, responsavel, endereco, trocas.politica],
  );

  return (
    <div data-testid={`politica-${tipo}`} className="space-y-6">
      {/* Termos e Privacidade são texto-base do app, com versão; Trocas é a
          política que a lojista configura e não tem. */}
      {tipo !== "trocas" && (
        <p
          data-testid="politica-versao"
          data-politica-versao=""
          className="-mb-3 text-xs font-semibold text-muted-foreground"
        >
          {rotuloDaVersao()}
        </p>
      )}
      <p className="text-sm leading-relaxed text-muted-foreground">
        {documento.resumo}
      </p>

      {tipo === "trocas" && trocas.estado === "indisponivel" && (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-3 rounded-2xl border border-border p-4"
        >
          <p className="min-w-0 flex-1 text-sm leading-relaxed text-foreground">
            Não conseguimos carregar as regras desta loja agora. Abaixo está o
            mínimo previsto em lei.
          </p>
          <button
            type="button"
            onClick={trocas.tentarDeNovo}
            className="flex min-h-11 items-center gap-2 rounded-xl border border-border px-4 text-sm font-bold text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <RefreshCw aria-hidden="true" className="size-4" />
            Tentar de novo
          </button>
        </div>
      )}

      {tipo === "trocas" && trocas.estado === "carregando" ? (
        <p
          role="status"
          className="rounded-2xl border border-border p-4 text-sm text-muted-foreground"
        >
          Carregando as regras da loja…
        </p>
      ) : (
        documento.secoes.map((secao) => (
          <section key={secao.id} aria-labelledby={`politica-${secao.id}`}>
            <h2
              id={`politica-${secao.id}`}
              className="mb-1.5 text-sm font-black tracking-tight text-foreground"
            >
              {secao.titulo}
            </h2>
            {secao.paragrafos.map((p) => (
              <p
                key={p}
                className="mb-2 break-words text-sm leading-relaxed text-muted-foreground last:mb-0"
              >
                {p}
              </p>
            ))}
          </section>
        ))
      )}

      <ContatoDaLoja />
    </div>
  );
}

/**
 * O contato que a lojista cadastrou (WhatsApp, e-mail de atendimento e
 * endereço). Sem nenhum dos três o bloco diz isso com todas as letras em vez
 * de apontar para um canal que não existe.
 */
function ContatoDaLoja() {
  const { config, configIndisponivel, refresh } = useStore();
  const nome = nomeDaLoja(config);
  const temWhatsapp = lojaTemWhatsapp(config.whatsappNumber);
  const endereco = config.storeAddress?.trim() || "";
  const email = identidadeLegalDaLoja(config)?.email ?? null;

  function falarComALoja() {
    let fone = limparTelefoneBrasileiro(config.whatsappNumber);
    if (fone.length === 10 || fone.length === 11) fone = `55${fone}`;
    abrirWhatsapp(
      `https://wa.me/${fone}?text=${encodeURIComponent("Olá! Vim pelo app da loja.")}`,
    );
  }

  return (
    <section
      aria-labelledby="politica-contato-da-loja"
      className="rounded-2xl border border-border p-4"
    >
      <h2
        id="politica-contato-da-loja"
        className="mb-2 text-sm font-black tracking-tight text-foreground"
      >
        Contato da {nome}
      </h2>
      {temWhatsapp && (
        <BotaoWhatsapp onClick={falarComALoja} className="mb-1">
          WhatsApp {telefoneDaLojaParaExibicao(config.whatsappNumber)}
        </BotaoWhatsapp>
      )}
      {email && (
        <a
          href={hrefMailtoDoEmail(email)}
          className="flex min-h-11 w-full items-center gap-2 break-all text-sm font-semibold text-foreground underline underline-offset-2"
        >
          <Mail className="size-4 shrink-0" aria-hidden="true" />
          {email}
        </a>
      )}
      {endereco && (
        <p className="mt-1 flex items-start gap-2 text-sm text-muted-foreground">
          <MapPin className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <span className="min-w-0 break-words">{endereco}</span>
        </p>
      )}
      {configIndisponivel ? (
        <AvisoDadosDaLojaIndisponiveis
          semBorda
          onTentarDeNovo={() => {
            void refresh?.({ onlyConfig: true });
          }}
        />
      ) : (
        !temWhatsapp &&
        !endereco &&
        !email && (
          <p className="text-sm text-muted-foreground">
            A loja ainda não cadastrou um contato neste app. Procure a loja
            pelos canais em que você a conheceu.
          </p>
        )
      )}
    </section>
  );
}
