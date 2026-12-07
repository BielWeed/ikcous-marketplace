import type { ProvedorFrete } from "@/components/admin/settings/TransportadorasCard";
import { ChevronDown, ExternalLink, KeyRound } from "lucide-react";
import { useId, useState } from "react";
import { GuiaCredenciaisEtapas } from "./GuiaCredenciaisEtapas";

/**
 * "Como pegar a chave" — passo a passo curto para lojista leigo, um guia por
 * provedor (não compartilham texto: cada painel tem um caminho diferente).
 * Fontes oficiais lidas e verificadas ANTES de escrever (22–23/09/2026):
 *
 * - Melhor Envio: Central de Ajuda oficial, artigo "Integração Magento 1 -
 *   Inserção do Token" (seção "Geração do token", independente de Magento) —
 *   https://centraldeajuda.melhorenvio.com.br/hc/pt-br/articles/31220417726228
 *   Passos e nomes de botão confirmados ao pé da letra ("GERAR NOVO TOKEN",
 *   "Avançar", "Selecionar todos", "GERAR TOKEN", "COPIAR TOKEN") e reforçado
 *   por um segundo artigo da mesma Central ("O que é um token..."): "É
 *   crucial que você marque todas as caixas de seleção para garantir o
 *   funcionamento completo". Os nomes EXATOS de cada permissão individual
 *   (cotação/carrinho/checkout/etiqueta) não aparecem em nenhum artigo
 *   oficial encontrado — por isso o guia manda marcar TODAS, em vez de
 *   inventar nomes de caixa que ninguém confirmou.
 * - Frenet: Central de Ajuda oficial, artigo "Saiba como conseguir acesso a
 *   API Frenet" (atualizado 12/11/2025) —
 *   https://ajuda.frenet.com.br/knowledge-base/api-frenet
 *   Passos e nomes confirmados ao pé da letra ("ACESSAR MEU PAINEL", ícone
 *   de usuário no canto superior direito, "DADOS CADASTRAIS", seção "Chaves
 *   de acesso", campo "TOKEN").
 * - SuperFrete: o artigo que o dono apontou inicialmente
 *   (ajuda.superfrete.com/artigo/como-criar-token-superfrete-irroba) é
 *   ESPECÍFICO da integração com a plataforma Irroba (cadastro cruzado,
 *   popup de outra tela) — não serve para integração própria via API. O app
 *   chama `api.superfrete.com`/`sandbox.superfrete.com` direto com um
 *   Bearer token (`supabase/functions/calculate-shipping/provedores.ts`),
 *   então o caminho certo é o da documentação de API oficial da SuperFrete —
 *   https://superfrete.readme.io/reference/primeiros-passos — que descreve
 *   o token de PRODUÇÃO em `web.superfrete.com/#/integrations` e o de
 *   SANDBOX em `sandbox.superfrete.com/#/integrations`, cada um com
 *   "Integrar em Desenvolvedores" > confirmar > copiar. Os dois ambientes
 *   usam tokens DIFERENTES (mesma regra que a tela de Sandbox já aplica).
 *
 * Nomenclatura de tela: confirmada pelo TEXTO dos artigos oficiais acima
 * (datados); prints/telas atuais dos três painéis não foram abertos por
 * login exigir credencial do lojista — se o rótulo de um botão mudou desde
 * a data do artigo, este guia pode ficar um passo atrás até o dono avisar.
 */
interface GuiaDoProvedor {
  readonly passos: readonly string[];
  readonly urlOficial: string;
  readonly rotuloLink: string;
  readonly nota?: string;
}

const GUIA_POR_PROVEDOR: ReadonlyMap<ProvedorFrete, GuiaDoProvedor> = new Map([
  [
    "melhor_envio",
    {
      passos: [
        "Acesse o painel do Melhor Envio e faça login.",
        'No menu à esquerda, clique em "Integrações" e depois em "Permissões de Acesso".',
        'Clique no botão "GERAR NOVO TOKEN".',
        'Marque "Li e concordo com as condições descritas acima" e clique em "Avançar".',
        'Dê um nome para o token (ex.: o nome da sua loja) no campo "Nome".',
        'Clique em "Selecionar todos" — garante que cotação e etiqueta funcionem juntas.',
        'Clique em "GERAR TOKEN".',
        'Clique em "COPIAR TOKEN" e cole aqui embaixo. Ele só aparece nesta tela, uma vez só — se sair sem copiar, precisa gerar outro.',
      ],
      urlOficial:
        "https://centraldeajuda.melhorenvio.com.br/hc/pt-br/articles/31220417726228-Integra%C3%A7%C3%A3o-Magento-1-Inser%C3%A7%C3%A3o-do-Token",
      rotuloLink: "Ver a instrução oficial do Melhor Envio",
      nota: 'Com o "Modo de teste" ligado aqui, gere o token no Melhor Envio de testes ("sandbox.melhorenvio.com.br"). Um token do ambiente errado não funciona.',
    },
  ],
  [
    "superfrete",
    {
      passos: [
        'Faça login na SuperFrete e abra a página de integrações: "web.superfrete.com/#/integrations" (com o Modo de teste ligado: "sandbox.superfrete.com/#/integrations").',
        'Clique em "Integrar em Desenvolvedores".',
        "Confirme a ação quando a tela pedir.",
        "Copie o token mostrado e cole aqui embaixo.",
      ],
      urlOficial: "https://superfrete.readme.io/reference/primeiros-passos",
      rotuloLink: "Ver a documentação oficial da SuperFrete",
      nota: 'Produção e modo de teste usam tokens DIFERENTES — gere o token no mesmo ambiente que está marcado em "Modo de teste" acima. Um token do ambiente errado não cota.',
    },
  ],
  [
    "frenet",
    {
      passos: [
        'No site da Frenet, clique em "ACESSAR MEU PAINEL" e faça login.',
        "No canto superior direito, clique no ícone de usuário.",
        'Selecione "DADOS CADASTRAIS".',
        'Na seção "Chaves de acesso", copie o token do campo "TOKEN".',
        "Cole aqui embaixo.",
      ],
      urlOficial: "https://ajuda.frenet.com.br/knowledge-base/api-frenet",
      rotuloLink: "Ver a instrução oficial da Frenet",
    },
  ],
]);

const ACESSO_POR_PROVEDOR = {
  melhor_envio: {
    nome: "Melhor Envio",
    producao: "https://app.melhorenvio.com.br/integracoes/permissoes-de-acesso",
    teste: "https://sandbox.melhorenvio.com.br/",
    caminho:
      "Em Integrações, abra Permissões de Acesso e toque em Gerar novo token. Aceite os termos, dê um nome e use Selecionar todos. Gere e copie antes de fechar a tela.",
    pedeEmail: true,
  },
  superfrete: {
    nome: "SuperFrete",
    producao: "https://web.superfrete.com/#/integrations",
    teste: "https://sandbox.superfrete.com/#/integrations",
    caminho:
      "Em Integrações, escolha Integrar em Desenvolvedores. Confirme e copie o token que aparecer.",
    pedeEmail: true,
  },
  frenet: {
    nome: "Frenet",
    producao: "https://www.frenet.com.br/",
    teste: null,
    caminho:
      "Acesse Meu painel. No ícone de usuário, abra Dados Cadastrais. Na seção Chaves de acesso, copie o campo Token.",
    pedeEmail: false,
  },
} as const;

/**
 * Disclosure independente do cartão do provedor (fica dentro dele, mas
 * fechado por padrão mesmo quando o cartão nasce aberto) — passo a passo
 * curto para quem nunca gerou uma chave de API. `<button aria-expanded
 * aria-controls>` + painel com `hidden` (mesmo padrão do cartão, ver
 * `TransportadorasCard.tsx`): Enter/Espaço funcionam nativamente porque o
 * cabeçalho é um `<button>` de verdade.
 */
export function GuiaDaChaveDoProvedor({
  provider,
  modoTeste = false,
  abertoInicial = false,
  progresso,
}: {
  readonly provider: ProvedorFrete;
  readonly modoTeste?: boolean;
  readonly abertoInicial?: boolean;
  readonly progresso?: {
    readonly temChaveSalva: boolean;
    readonly chaveDigitada: boolean;
    readonly chaveDeOutroAmbiente?: boolean;
    readonly emailPronto: boolean;
    readonly cotacao: boolean | null;
  };
}) {
  const [aberto, setAberto] = useState(abertoInicial);
  const idCorpo = useId();
  const guia = GUIA_POR_PROVEDOR.get(provider);
  if (!guia || !Object.hasOwn(ACESSO_POR_PROVEDOR, provider)) return null;

  const acesso =
    ACESSO_POR_PROVEDOR[provider as keyof typeof ACESSO_POR_PROVEDOR];
  const modoSandbox = modoTeste && acesso.teste !== null;
  const painel = (modoSandbox && acesso.teste) || acesso.producao;
  const focoChave = () => document.getElementById(`chave-${provider}`)?.focus();
  const focoEmail = () =>
    document.getElementById(`email-contato-${provider}`)?.focus();
  const focoServicos = () =>
    document.getElementById(`servicos-guia-${provider}`)?.focus();
  const estadoChave = progresso?.chaveDeOutroAmbiente
    ? "Esta chave pertence ao outro ambiente. Cole a chave do ambiente selecionado ou volte ao anterior."
    : progresso?.chaveDigitada
      ? "Chave digitada. Falta salvar."
      : progresso?.temChaveSalva
        ? "Chave salva. Se ela continua a mesma, deixe o campo vazio."
        : "Falta colar a chave desta transportadora.";
  const faltaEmail = acesso.pedeEmail && progresso?.emailPronto === false;

  return (
    <div className="rounded-lg border border-admin-border bg-zinc-900/30">
      <button
        type="button"
        id={`guia-frete-${provider}`}
        aria-expanded={aberto}
        aria-controls={idCorpo}
        onClick={() => setAberto((v) => !v)}
        className="flex min-h-11 w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[11px] font-bold text-zinc-300 transition-colors hover:text-admin-gold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-admin-gold/60"
      >
        <KeyRound
          aria-hidden="true"
          className="size-3.5 shrink-0 text-admin-gold"
        />
        <span className="flex-1">Como pegar a chave</span>
        <ChevronDown
          className={`size-3.5 shrink-0 transition-transform ${aberto ? "rotate-180" : ""}`}
        />
      </button>
      <div id={idCorpo} hidden={!aberto} className="px-2.5 pb-2.5">
        <GuiaCredenciaisEtapas
          nome={acesso.nome}
          tom="frete"
          acaoFinal={{
            rotulo: "Ir para os serviços",
            executar: focoServicos,
          }}
          passos={[
            {
              rotulo: "Chave",
              titulo: "Pegue a chave de acesso",
              rotuloAvanco:
                progresso?.temChaveSalva &&
                !progresso.chaveDigitada &&
                !progresso.chaveDeOutroAmbiente
                  ? "Usar a chave salva"
                  : "Já copiei a chave",
              conteudo: (
                <>
                  {acesso.teste && (
                    <div className="guia-credenciais__aviso">
                      {modoSandbox ? "Modo de teste" : "Produção"} · use a chave
                      deste ambiente.
                    </div>
                  )}
                  <a
                    className="guia-credenciais__link"
                    href={painel}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Abrir {acesso.nome}
                    {modoSandbox ? " de teste" : ""}{" "}
                    <ExternalLink aria-hidden="true" className="size-3.5" />
                  </a>
                  <div>{acesso.caminho}</div>
                  <div>
                    O painel abre em outra aba. Depois de copiar, volte a esta
                    tela.
                  </div>
                  <details className="space-y-2">
                    <summary className="min-h-8 cursor-pointer font-semibold">
                      Ver instruções detalhadas
                    </summary>
                    <ol className="list-decimal space-y-1 pl-5">
                      {guia.passos.map((passo) => (
                        <li key={passo}>{passo}</li>
                      ))}
                    </ol>
                    {guia.nota && (
                      <p className="guia-credenciais__aviso">{guia.nota}</p>
                    )}
                    <a
                      data-doc-guia
                      className="guia-credenciais__link"
                      href={guia.urlOficial}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      <span>{guia.rotuloLink}</span>
                      <ExternalLink aria-hidden="true" className="size-3.5" />
                    </a>
                  </details>
                </>
              ),
            },
            {
              rotulo: "Cotação",
              titulo: "Cole a chave e teste a cotação",
              conteudo: (
                <>
                  <div role="status" className="guia-credenciais__aviso">
                    {progresso
                      ? estadoChave
                      : "Cole o token no campo Chave de acesso."}
                    {faltaEmail && (
                      <div>
                        Preencha um e-mail de contato válido para testar a
                        cotação.
                      </div>
                    )}
                  </div>
                  {acesso.pedeEmail && (
                    <div>
                      O e-mail é o contato da loja com a transportadora.
                    </div>
                  )}
                  <div className="guia-credenciais__aviso">
                    O botão Testar consulta um valor de frete. Nenhuma etiqueta
                    é comprada.
                  </div>
                  <button
                    className="guia-credenciais__link"
                    type="button"
                    onClick={focoChave}
                  >
                    Ir para a chave
                  </button>
                  {acesso.pedeEmail && (
                    <button
                      className="guia-credenciais__link"
                      type="button"
                      onClick={focoEmail}
                    >
                      Ir para o e-mail
                    </button>
                  )}
                  {progresso?.cotacao === true && (
                    <div>
                      A cotação de teste passou. Você já pode conferir os
                      serviços.
                    </div>
                  )}
                  {progresso?.cotacao === false && (
                    <div>
                      Confira a mensagem do teste. Se o provedor recusou a
                      chave, verifique se ela veio do ambiente escolhido.
                    </div>
                  )}
                </>
              ),
            },
            {
              rotulo: "Serviços",
              titulo: "Escolha os serviços e salve",
              conteudo: (
                <>
                  <div>
                    Use Ver serviços da conta para ver as opções do provedor e
                    escolha as que quer oferecer.
                  </div>
                  <div>
                    Toque em Salvar transportadora. A opção de ligar no checkout
                    fica no painel de frete.
                  </div>
                </>
              ),
            },
          ]}
        />
      </div>
    </div>
  );
}
