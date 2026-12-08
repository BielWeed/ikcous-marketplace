import type { ProvedorFrete } from "@/components/admin/settings/TransportadorasCard";
import { ExternalLink } from "lucide-react";
import type { ReactNode } from "react";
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
  readonly nome: string;
  readonly producao: string;
  readonly teste: string | null;
  readonly caminho: string;
  readonly passos: readonly string[];
  readonly urlOficial: string;
  readonly rotuloLink: string;
  readonly nota?: string;
}

const GUIA_POR_PROVEDOR: ReadonlyMap<ProvedorFrete, GuiaDoProvedor> = new Map([
  [
    "melhor_envio",
    {
      nome: "Melhor Envio",
      producao:
        "https://app.melhorenvio.com.br/integracoes/permissoes-de-acesso",
      teste: "https://sandbox.melhorenvio.com.br/",
      caminho:
        "Em Integrações, abra Permissões de Acesso e toque em Gerar novo token. Aceite os termos, dê um nome e use Selecionar todos. Gere e copie antes de fechar a tela.",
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
      nome: "SuperFrete",
      producao: "https://web.superfrete.com/#/integrations",
      teste: "https://sandbox.superfrete.com/#/integrations",
      caminho:
        "Em Integrações, escolha Integrar em Desenvolvedores. Confirme e copie o token que aparecer.",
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
      nome: "Frenet",
      producao: "https://www.frenet.com.br/",
      teste: null,
      caminho:
        "Acesse Meu painel. No ícone de usuário, abra Dados Cadastrais. Na seção Chaves de acesso, copie o campo Token.",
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

export function GuiaDaChaveDoProvedor({
  provider,
  modoTeste = false,
  controlesDeAmbiente,
  credenciais,
  cotacao,
  servicos,
}: {
  readonly provider: ProvedorFrete;
  readonly modoTeste?: boolean;
  readonly controlesDeAmbiente?: ReactNode;
  readonly credenciais: ReactNode;
  readonly cotacao: ReactNode;
  readonly servicos: ReactNode;
}) {
  const guia = GUIA_POR_PROVEDOR.get(provider);
  if (!guia) return null;

  const painelDeTeste = modoTeste ? guia.teste : null;
  const painel = painelDeTeste ?? guia.producao;

  return (
    <GuiaCredenciaisEtapas
      id={`guia-frete-${provider}`}
      nome={guia.nome}
      tom="frete"
      passos={[
        {
          rotulo: "Chave",
          titulo: "Pegue e cole a chave",
          rotuloAvanco: "Continuar para o teste",
          conteudo: (
            <>
              {controlesDeAmbiente}
              <a
                className="guia-credenciais-link"
                href={painel}
                target="_blank"
                rel="noopener noreferrer"
              >
                Abrir {guia.nome}
                {painelDeTeste ? " de teste" : ""}
                <ExternalLink aria-hidden="true" className="size-3.5" />
              </a>
              <div>{guia.caminho}</div>
              <div>
                Depois de copiar a chave na outra aba, volte para colar aqui.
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
                  <p className="guia-credenciais-aviso">{guia.nota}</p>
                )}
                <a
                  data-doc-guia
                  className="guia-credenciais-link"
                  href={guia.urlOficial}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <span>{guia.rotuloLink}</span>
                  <ExternalLink aria-hidden="true" className="size-3.5" />
                </a>
              </details>
              {credenciais}
            </>
          ),
        },
        {
          rotulo: "Cotação",
          titulo: "Teste a cotação",
          rotuloAvanco: "Continuar para os serviços",
          conteudo: cotacao,
        },
        {
          rotulo: "Serviços",
          titulo: "Escolha os serviços e salve",
          conteudo: servicos,
        },
      ]}
    />
  );
}
