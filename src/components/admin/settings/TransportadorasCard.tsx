import { CHAVE_DO_PAINEL } from "@/components/admin/chaveDoPainel";
import { FolhaDoPainel } from "@/components/admin/primitivos/FolhaDoPainel";
import { GuiaDaChaveDoProvedor } from "@/components/admin/settings/GuiaDaChaveDoProvedor";
import {
  registrarServicosQueNaoCotaram,
  textoDoServicoQueNaoCotou,
} from "@/components/admin/settings/transportadoras-conteudo";
import { Chave } from "@/components/admin/shipping/primitivas-direcao-d";
import { LogoDaTransportadora } from "@/components/shipping/MarcaDoFrete";
import { Switch } from "@/components/ui/switch";
import { useVoltarFechaAFolha } from "@/hooks/useVoltarFechaAFolha";
import { logoDoAgregador, marcaDoFrete } from "@/lib/marca-do-frete";
import { mensagemAmigavelErroEdgeFunction } from "@/lib/mensagens-erro";
import { pluralizar } from "@/lib/pluralizar";
import {
  PRAZO_DA_CONSULTA_DO_PAINEL_MS,
  aguardarComPrazo,
  ehConsultaSemResposta,
  erroDeConsultaSemResposta,
} from "@/lib/prazo-da-requisicao";
import { supabase } from "@/lib/supabase";
import { haptic } from "@/utils/haptic";
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  KeyRound,
  Mail,
  RefreshCw,
  Save,
  Truck,
} from "lucide-react";
import {
  type ReactNode,
  memo,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { toast } from "sonner";
import { MODO_PREVIA_GUIAS } from "./previa-guias";

/**
 * RELEASE 1.5.7 v2 — FRETE COM VÁRIOS PROVEDORES (ME + SuperFrete + Frenet).
 *
 * MUDANÇA DE ARQUITETURA (CONTRATO-1.5.7.md, EMENDA R2): esta seção deixa de
 * ser "escolha UM provedor" (radiogroup) e vira "configure CADA provedor, e
 * escolha quais estão LIGADOS na loja". As duas metades são independentes:
 * salvar a chave de um provedor NUNCA liga/desliga nada sozinho.
 *
 * TODA leitura e gravação passa pela edge (`calculate-shipping`). O
 * navegador NUNCA mais faz `select`/`upsert` direto em
 * `store_shipping_credentials` — nem para ler "tem chave", nem para gravar
 * `{token}`. Quem decide o que existe e o que é ligado é o servidor
 * (service role), inclusive a linha especial `_ligados` (R2-1) que guarda o
 * conjunto ligado da loja — este componente só enxerga o resultado já
 * pronto de `ler_configuracao_frete`.
 *
 * `servicos`: a lista de serviços reais da conta (ids do Melhor Envio/
 * SuperFrete, `ServiceCode` da Frenet) vem de `list_services`. Ela só entra
 * no pedido de salvar quando CARREGOU e a lojista MEXEU nela (regra 3 do
 * despacho) — sem isso, uma falha de rede na listagem nunca apaga o filtro
 * legado que já funcionava.
 */

export type ProvedorFrete = "melhor_envio" | "superfrete" | "frenet";

export interface ServicoDoProvedor {
  readonly codigo: string;
  readonly transportadora: string;
  readonly servico: string;
  readonly ausenteDaListaDaApi?: boolean;
}

export interface ConfigDoProvedor {
  readonly tem_chave: boolean;
  readonly sandbox: boolean;
  readonly servicos: readonly string[] | null;
  readonly seguro?: "valor_dos_produtos" | "sem_seguro";
  readonly contato_email?: string;
  readonly precisa_salvar_de_novo?: boolean;
}

export interface ConfiguracaoDeFrete {
  readonly modo: "legado" | "multi";
  readonly ligados: readonly ProvedorFrete[];
  readonly provedores: ReadonlyMap<ProvedorFrete, ConfigDoProvedor>;
}

// `Map`, não `Record` indexado por variável — `provider` é uma UNIÃO
// FECHADA, mas o eslint-plugin-security não distingue isso de um
// dicionário arbitrário e acusa `security/detect-object-injection` em
// toda indexação dinâmica (`NOME_DO_PROVEDOR[provider]`). Mesma técnica de
// `statusConfigByKey` em useOrders.ts: `Map.get` não é indexação para o
// eslint. `NOME_DO_PROVEDOR_ROTULOS` abaixo é só o literal fonte, legível
// como Record; o Map é o que o código de verdade consulta.
const NOME_DO_PROVEDOR_ROTULOS: Readonly<Record<ProvedorFrete, string>> = {
  melhor_envio: "Melhor Envio",
  superfrete: "SuperFrete",
  frenet: "Frenet",
};
export const NOME_DO_PROVEDOR: ReadonlyMap<ProvedorFrete, string> = new Map(
  Object.entries(NOME_DO_PROVEDOR_ROTULOS) as [ProvedorFrete, string][],
);
function nomeDoProvedor(provider: ProvedorFrete): string {
  return NOME_DO_PROVEDOR.get(provider) ?? provider;
}

// Ordem fixa do contrato (§4 save_active_providers — mesma ordem do
// espelho `store_config.shipping_provider`), reaproveitada aqui só para a
// ORDEM DE EXIBIÇÃO dos três cartões — não muda nenhuma regra de negócio.
const ORDEM_DOS_PROVEDORES: readonly ProvedorFrete[] = [
  "melhor_envio",
  "superfrete",
  "frenet",
];

// Só ME e SuperFrete têm ambiente de testes — a Frenet não tem sandbox no
// contrato (§1).
const PROVEDORES_COM_SANDBOX: ReadonlySet<ProvedorFrete> = new Set([
  "melhor_envio",
  "superfrete",
]);

// Ids do Melhor Envio que exigem agência própria (LATAM Cargo, Azul) — a
// etiqueta recusa esses ids (A7/R1-6) porque o app não manda agência. O
// aviso aqui é PREVENTIVO: a lojista pode LIGAR o serviço (ele cota e vende
// no checkout), mas precisa saber, ANTES de vender, que a etiqueta desse
// pedido não sai pelo app.
const IDS_ME_QUE_EXIGEM_AGENCIA: ReadonlySet<string> = new Set([
  "12",
  "15",
  "16",
  "22",
]);
const AVISO_ID_EXIGE_AGENCIA =
  "Vende no checkout, mas a etiqueta tem de ser feita no site do Melhor Envio.";

// Mesmo prazo da geração de etiquetas: ligar/testar/salvar pode consultar
// serviços externos. Só encerra a espera da tela, não a gravação no servidor.
export const PRAZO_DE_SALVAR_TRANSPORTADORAS_MS = 30_000;

// Caça 27/11: `save_active_providers` recusa com este motivo quando a lista
// que o aparelho VIU (`ligadosVistos`) já não é a do banco — outro aparelho
// salvou no meio. A frase é da tela (não do servidor) para valer igual em
// qualquer versão da edge.
const MOTIVO_LIGADOS_MUDARAM = "ligados_mudaram";
const AVISO_LIGADOS_MUDARAM =
  "As transportadoras foram mudadas em outro aparelho. Conferimos a lista de novo — revise e salve outra vez.";

/**
 * Reaplica a escolha da lojista por cima da lista que o servidor acabou de
 * devolver: o que ela LIGOU (escolhido e não visto) entra, o que ela DESLIGOU
 * (visto e não escolhido) sai, o resto segue o servidor. Assim o "salve outra
 * vez" depois do aviso não desliga o que o outro aparelho ligou.
 */
function reaplicarEscolha(
  vistos: ReadonlySet<ProvedorFrete>,
  escolhidos: ReadonlySet<ProvedorFrete>,
  doServidor: ReadonlySet<ProvedorFrete>,
): ReadonlySet<ProvedorFrete> {
  const proximo = new Set(doServidor);
  for (const p of escolhidos) if (!vistos.has(p)) proximo.add(p);
  for (const p of vistos) if (!escolhidos.has(p)) proximo.delete(p);
  return proximo;
}

/**
 * Chama uma ação da edge `calculate-shipping` e devolve o corpo da
 * resposta — nunca lança para quem chama tratar erro de rede como qualquer
 * outra falha (o `try/catch` de cada handler decide a mensagem).
 */
async function chamarEdgeDeFrete(
  body: Record<string, unknown>,
): Promise<{ data: any; error: unknown }> {
  const requisicao = supabase.functions.invoke("calculate-shipping", { body });
  // Só leituras: as outras ações deste helper podem gravar no servidor.
  const resposta =
    body.action === "ler_configuracao_frete" || body.action === "list_services"
      ? await aguardarComPrazo(requisicao, PRAZO_DA_CONSULTA_DO_PAINEL_MS, () =>
          erroDeConsultaSemResposta(
            "Não houve resposta do servidor. Confira sua conexão e tente de novo.",
          ),
        )
      : await requisicao;
  return { data: resposta?.data, error: resposta?.error };
}

/**
 * Lê a configuração de frete inteira pela edge (`ler_configuracao_frete`) —
 * usada por esta seção e, para mostrar os provedores LIGADOS do modo multi
 * sem depender do espelho `shipping_provider` (EMENDA R2, R2-5), por
 * `HistoricoCotacoesCard.tsx`, pela tela de Frete (`AdminShippingView.tsx`,
 * onde esta seção mora desde o painel simples, H5) e pelo subtítulo de
 * "Entrega e frete" em `AdminSettingsView.tsx`.
 */
export async function buscarConfiguracaoDeFrete(): Promise<
  { ok: true; config: ConfiguracaoDeFrete } | { ok: false }
> {
  try {
    const { data, error } = await chamarEdgeDeFrete({
      action: "ler_configuracao_frete",
    });
    if (error || !data?.success) return { ok: false };
    const ligados = Array.isArray(data.ligados)
      ? (data.ligados.filter((p: unknown) =>
          ORDEM_DOS_PROVEDORES.includes(p as ProvedorFrete),
        ) as ProvedorFrete[])
      : [];
    // `Map` a partir do JSON da edge (`Object.entries`, nunca indexação por
    // variável) — mesma técnica de `NOME_DO_PROVEDOR` acima.
    const provedores = new Map(
      Object.entries(data.provedores ?? {}) as [
        ProvedorFrete,
        ConfigDoProvedor,
      ][],
    );
    return {
      ok: true,
      config: {
        modo: data.modo === "multi" ? "multi" : "legado",
        ligados,
        provedores,
      },
    };
  } catch (err) {
    console.error("[TransportadorasCard] Erro ao ler configuração:", err);
    return { ok: false };
  }
}

/**
 * E-mail de contato técnico da SuperFrete (release 1.5.5, preservado
 * intacto na v2) — CÓPIA da régua da edge (`emailDeContatoValido`). Quem
 * decide é a edge; esta cópia só evita uma ida ao servidor com e-mail
 * obviamente inválido. EXPORTADA (revisão do pacote P, achado 2): a tela de
 * Frete precisa da MESMA régua para saber se uma chave salva está de fato
 * completa (estado "incompleta" de `AdminShippingView.tsx`) — uma segunda
 * cópia divergiria cedo ou tarde.
 */
export function emailDeContatoValido(valor: unknown): string | null {
  if (typeof valor !== "string") return null;
  const email = valor.trim();
  if (email.length === 0 || email.length > 254) return null;
  const arroba = email.indexOf("@");
  if (arroba <= 0 || arroba !== email.lastIndexOf("@")) return null;
  if (!/^[A-Za-z0-9._%+-]+$/.test(email.slice(0, arroba))) return null;
  const rotulos = email.slice(arroba + 1).split(".");
  if (rotulos.length < 2) return null;
  if (!/^[A-Za-z]{2,}$/.test(rotulos.at(-1) ?? "")) return null;
  return rotulos.every((rotulo) => /^[A-Za-z0-9-]+$/.test(rotulo))
    ? email
    : null;
}

/**
 * Nomes das transportadoras com cotação REAL ligada, a partir da leitura da
 * edge (`buscarConfiguracaoDeFrete`): ligada, com chave salva e — quando o
 * provedor exige — e-mail de contato válido. É a MESMA régua que a tela de Frete
 * e Ajustes aplicam inline (`provedoresNacional`, `nomesLigadosDeFrete`); o
 * cartão "pronta para vender" do Início usa esta função. Mexeu numa das
 * cópias, mexa nas três.
 */
export function nomesDasTransportadorasLigadas(
  config: Pick<ConfiguracaoDeFrete, "ligados" | "provedores">,
): string[] {
  return config.ligados
    .filter((p) => {
      const salvo = config.provedores.get(p);
      const incompleta =
        PROVEDORES_QUE_EXIGEM_EMAIL_PARA_SALVAR.has(p) &&
        !emailDeContatoValido(salvo?.contato_email);
      return (salvo?.tem_chave ?? false) && !incompleta;
    })
    .map((p) => nomeDoProvedor(p));
}

// CONTRATO-1.5.7.md §9 R3-7 (ordem do dono, 22/09/2026): o Melhor Envio
// também exige e-mail de contato em cada consulta — ganha o MESMO campo,
// MESMA validação (`emailDeContatoValido`) e MESMAS mensagens que a
// SuperFrete usa desde a 1.5.5, só trocando o nome do provedor na frase.
// O e-mail entra na cotação/teste dos DOIS (cada "consulta" precisa dele) —
// mas SALVAR a credencial diverge: a SuperFrete continua exigindo o e-mail
// para gravar (regra 1.5.5, intacta); o Melhor Envio aceita gravar SEM
// e-mail (campo vazio = mantém o que já estava salvo no servidor — mesma
// filosofia do campo de chave, que também é vazio-mantém) e é a ATIVAÇÃO
// (`save_active_providers`) quem recusa ligar o ME sem e-mail, com a
// mensagem que o servidor devolver.
const PROVEDORES_COM_EMAIL_EM_CONSULTA: ReadonlySet<ProvedorFrete> = new Set([
  "melhor_envio",
  "superfrete",
]);
// EXPORTADA: é também a régua do estado "incompleta" que
// `AdminShippingView.tsx` usa (revisão do pacote P, achado 2) — só a
// SuperFrete tem o e-mail preso À PRÓPRIA CHAVE do lado da edge
// (acoes.ts/save_credentials: `provider === 'superfrete' &&
// !emailDeContatoValido(...)` recusa GRAVAR); o Melhor Envio aceita a
// chave sem e-mail e só recusa LIGAR sem ele (`save_active_providers`).
export const PROVEDORES_QUE_EXIGEM_EMAIL_PARA_SALVAR: ReadonlySet<ProvedorFrete> =
  new Set(["superfrete"]);
/** Resumo do estado do cartão FECHADO, em palavras — nunca o segredo. */
function resumoDoCartao(
  provider: ProvedorFrete,
  salvo: ConfigDoProvedor | undefined,
  ligado: boolean,
  sandbox: boolean,
  quantidadeServicos: number,
): { estado: string; servicos?: string } {
  const temChave = salvo?.tem_chave ?? false;
  const estado = salvo?.precisa_salvar_de_novo
    ? "Precisa salvar de novo"
    : !temChave
      ? "Sem chave"
      : PROVEDORES_QUE_EXIGEM_EMAIL_PARA_SALVAR.has(provider) &&
          !emailDeContatoValido(salvo?.contato_email)
        ? "Sem e-mail de contato"
        : sandbox
          ? "Modo de teste"
          : ligado
            ? "Ligado"
            : "Chave salva, desligado";
  return {
    estado,
    servicos:
      quantidadeServicos > 0
        ? `${quantidadeServicos} serviço${quantidadeServicos === 1 ? "" : "s"} escolhido${quantidadeServicos === 1 ? "" : "s"}`
        : undefined,
  };
}

function mensagemParaAtivar(provider: ProvedorFrete): string {
  return `Cole a chave de acesso e preencha o e-mail de contato d${
    provider === "melhor_envio" ? "o" : "a"
  } ${nomeDoProvedor(provider)}.`;
}
const MENSAGEM_EMAIL_INVALIDO =
  "Confira o e-mail de contato técnico: use um endereço completo, sem espaços nem acentos (exemplo: voce@sualoja.com.br).";
// Revisão do pacote P (ANOTADO barato): só a SuperFrete exige o e-mail
// para SALVAR — o Melhor Envio só o exige para TESTAR (salvar aceita
// vazio, R3-7). A frase dizia "testar e salvar" para os dois; agora só
// promete o que é verdade PARA aquele provedor.
function mensagemEmailVazio(provider: ProvedorFrete): string {
  const finalidade = PROVEDORES_QUE_EXIGEM_EMAIL_PARA_SALVAR.has(provider)
    ? "testar e salvar"
    : "testar";
  return `Preencha o e-mail de contato técnico para ${finalidade} ${
    provider === "melhor_envio" ? "o" : "a"
  } ${nomeDoProvedor(provider)}.`;
}

/** Mensagem honesta por motivo de falha do teste (R1-8: nunca confunde
 * "chave recusada" com "indisponível" nem com "serviço sem cotação"). */
function mensagemDoMotivo(motivo: unknown, respostaErro: unknown): string {
  switch (motivo) {
    case "chave_recusada":
      return "A chave foi recusada pelo provedor. Confira se copiou certo.";
    case "indisponivel":
      return "O provedor não respondeu agora. Tente de novo em instantes.";
    case "sem_servicos":
      return "Nenhum serviço encontrado para testar. Marque ao menos um serviço da lista.";
    case "sem_cotacao_valida":
      return "A chave está certa; estes serviços não cotaram para o pacote de teste.";
    default:
      return typeof respostaErro === "string" && respostaErro
        ? respostaErro
        : "Falha na validação das credenciais.";
  }
}

interface ServicoTestado {
  readonly codigo: string;
  readonly ok: boolean;
  readonly preco?: number;
  readonly prazo?: number;
  readonly motivo?: "erro_do_servico" | "nao_retornado";
  readonly detalhe?: string;
}

interface ResultadoDeTeste {
  readonly sucesso: boolean;
  readonly mensagem: string;
  readonly servicosTestados?: readonly ServicoTestado[];
}

/** Resumo por serviço (R1-8, ANOTADO da revisão Opus): "SEDEX: não cotou
 * (erro do serviço); PAC: cotou certo" — a MESMA granularidade que o
 * "Testar" já mostrava, agora também na recusa de salvar/ligar, para a
 * lojista saber QUAL serviço travou, não só que algo travou. */
function resumoServicosTestados(
  servicosTestados: readonly ServicoTestado[] | undefined,
): string | undefined {
  if (!servicosTestados || servicosTestados.length === 0) return undefined;
  return servicosTestados
    .map(
      (s) =>
        `${s.codigo}: ${
          s.ok
            ? "cotou certo"
            : s.motivo === "erro_do_servico"
              ? textoDoServicoQueNaoCotou(s.detalhe)
              : "não retornou"
        }`,
    )
    .join("; ");
}

/** Rascunho local de UM provedor — tudo que a lojista ainda não salvou. */
interface RascunhoDoProvedor {
  tokenDigitado: string;
  tokenDigitadoEmTeste?: boolean;
  sandboxEscolhido?: boolean;
  emailDigitado: string;
  seguroEscolhido?: "valor_dos_produtos" | "sem_seguro";
  servicosCarregados: ServicoDoProvedor[] | null;
  servicosSelecionados: ReadonlySet<string> | null;
  servicosMexeu: boolean;
  /** `true` quando `list_services` veio do catálogo documentado da
   * SuperFrete (`origem:'catalogo_documentado'`, aviso da hub 22/09) —
   * ela lista o que EXISTE no plano, não o que a conta tem ativo. A
   * disponibilidade real só se confirma pelo "Testar" (`servicosTestados`). */
  servicosDoCatalogo: boolean;
  carregandoServicos: boolean;
  erroServicos: boolean;
  testando: boolean;
  resultadoTeste: ResultadoDeTeste | null;
  salvando: boolean;
}

function chaveDigitadaEmOutroAmbiente(
  rascunho: RascunhoDoProvedor,
  modoTeste: boolean,
): boolean {
  return (
    Boolean(rascunho.tokenDigitado.trim()) &&
    rascunho.tokenDigitadoEmTeste !== modoTeste
  );
}

const SERVICOS_SEM_RASCUNHO = {
  servicosCarregados: null,
  servicosSelecionados: null,
  servicosMexeu: false,
  servicosDoCatalogo: false,
  carregandoServicos: false,
  erroServicos: false,
} as const;

function rascunhoVazio(): RascunhoDoProvedor {
  return {
    tokenDigitado: "",
    emailDigitado: "",
    ...SERVICOS_SEM_RASCUNHO,
    testando: false,
    resultadoTeste: null,
    salvando: false,
  };
}

/** O que uma leitura de configuração precisa reiniciar nos rascunhos:
 * tudo, ou só os cartões dos provedores recém-salvos. Vazio = nada. */
interface ReinicioDeRascunhos {
  readonly tudo: boolean;
  readonly provedores: ReadonlySet<ProvedorFrete>;
}

/** Junta o pedido pendente (de leituras que falharam) com o pedido desta
 * leitura, ficando sempre com o MAIS FORTE: tudo > provedores > nenhum.
 * Dois provedores diferentes viram o CONJUNTO dos dois (nunca "tudo": isso
 * apagaria a chave digitada num terceiro cartão). */
function juntarReinicio(
  pendente: ReinicioDeRascunhos | null,
  pedido: "tudo" | ProvedorFrete | "nenhum",
): ReinicioDeRascunhos {
  const provedores = new Set(pendente?.provedores);
  if (pedido !== "tudo" && pedido !== "nenhum") provedores.add(pedido);
  return { tudo: pendente?.tudo === true || pedido === "tudo", provedores };
}

export interface SalvamentoDasTransportadoras {
  readonly mudou: boolean;
  readonly salvar: () => Promise<boolean>;
}
interface TransportadorasSectionProps {
  readonly onSalvarMudou?: (acao: SalvamentoDasTransportadoras) => void;
  readonly onEscolhaMudou?: (ligados: readonly ProvedorFrete[]) => void;
  readonly onErroMudou?: (erro: boolean) => void;
  readonly onLeituraPendenteMudou?: (pendente: boolean) => void;
  readonly active?: boolean;
  readonly desabilitado?: boolean;

  /** Avisa o pai (a tela de Frete, desde o painel simples — H5) quando há
   * alteração não salva: entra na guarda de navegação da tela, para o token
   * digitado não sumir em silêncio. */
  readonly onDirtyMudou?: (dirty: boolean) => void;
  /** Revisão Opus (achado 5, rodada 2): quem hospeda a seção só lia os
   * provedores ligados UMA VEZ, ao montar — salvar aqui não atualizava o
   * estado mostrado ao lado até a página recarregar. Avisa o pai a cada
   * leitura (montagem e depois de cada `carregar()` bem-sucedido) para a
   * faixa e "Fora da cidade" da tela de Frete nunca contarem uma história
   * velha. Carrega também o `Map` de provedores (não só a lista de
   * ligados): o pai precisa de `contato_email`/`tem_chave` para saber se um
   * provedor ligado está de fato COMPLETO (achado 2 da rodada 2 —
   * "incompleta" tem de valer em todo lugar). */
  readonly onLigadosMudou?: (
    ligados: readonly ProvedorFrete[],
    provedores: ReadonlyMap<ProvedorFrete, ConfigDoProvedor>,
  ) => void;
}

export const TransportadorasSection = memo(function TransportadorasSection({
  onDirtyMudou,
  onLigadosMudou,
  onSalvarMudou,
  onEscolhaMudou,
  onErroMudou,
  onLeituraPendenteMudou,
  desabilitado = false,
  active,
}: TransportadorasSectionProps) {
  const [carregado, setCarregado] = useState(false);
  const [erroCarga, setErroCarga] = useState(false);
  const [leiturasPendentes, setLeiturasPendentes] = useState(0);
  const [provedoresSalvos, setProvedoresSalvos] = useState<
    ReadonlyMap<ProvedorFrete, ConfigDoProvedor>
  >(() => new Map());
  const [ligadosSalvos, setLigadosSalvos] = useState<
    ReadonlySet<ProvedorFrete>
  >(() => new Set());
  const [ligadosEscolhidos, setLigadosEscolhidos] = useState<
    ReadonlySet<ProvedorFrete>
  >(() => new Set());
  const salvandoLigadosRef = useRef(false);
  const provedoresEmOperacaoRef = useRef<Set<ProvedorFrete>>(new Set());
  const ligadosSalvosRef = useRef<ReadonlySet<ProvedorFrete>>(new Set());
  const iniciouLeituraRef = useRef(false);
  const montadoRef = useRef(true);
  useEffect(() => {
    montadoRef.current = true;
    return () => {
      montadoRef.current = false;
    };
  }, []);
  // PR #637: a recusa do "Salvar provedores" fica ESCRITA no bloco até a
  // escolha mudar — só o toast some no celular antes de ser lido.
  const [erroLigados, setErroLigados] = useState<{
    readonly mensagem: string;
    readonly resumo?: string;
  } | null>(null);

  // `Map`, não `Record` indexado por `provider` — mesmo motivo de
  // `NOME_DO_PROVEDOR` (o eslint não distingue união fechada de dicionário
  // arbitrário). `rascunhoDoProvider` abaixo garante o fallback vazio para
  // quem consome (as três chaves sempre existem depois do `carregar()`
  // inicial, mas o tipo de `Map.get` é honesto sobre isso).
  const [rascunhos, setRascunhos] = useState<
    ReadonlyMap<ProvedorFrete, RascunhoDoProvedor>
  >(
    () =>
      new Map(
        ORDEM_DOS_PROVEDORES.map((provider) => [provider, rascunhoVazio()]),
      ),
  );
  const rascunhoDoProvider = useCallback(
    (provider: ProvedorFrete): RascunhoDoProvedor =>
      rascunhos.get(provider) ?? rascunhoVazio(),
    [rascunhos],
  );

  const atualizarRascunho = useCallback(
    (provider: ProvedorFrete, patch: Partial<RascunhoDoProvedor>) => {
      setRascunhos((prev) => {
        const proximo = new Map(prev);
        proximo.set(provider, {
          ...(prev.get(provider) ?? rascunhoVazio()),
          ...patch,
        });
        return proximo;
      });
    },
    [],
  );

  // `resetarRascunhoDe`: revisão Opus (ANOTADO barato) — `carregar()`
  // recarregava e ZERAVA os rascunhos dos TRÊS provedores toda vez, mesmo
  // quando só UM foi salvo. Salvar o Melhor Envio apagava, em silêncio, o
  // token que a lojista já tinha colado no card da Frenet e ainda não
  // salvara. Agora:
  //   "tudo"     — carga inicial (e padrão sem argumento): ainda não há
  //                rascunho de ninguém para preservar, parte tudo do zero;
  //   provider   — `salvarProvedor` passa QUEM acabou de ser salvo: só o
  //                rascunho dele volta limpo (a chave nova já está
  //                gravada); os demais mantêm o que estava sendo digitado;
  //   "nenhum"   — `salvarLigados` passa isto: liga/desliga NUNCA mexe em
  //                credencial nenhuma, então nenhum rascunho é tocado.
  //
  // Uma leitura que FALHA não perde o pedido: ele fica em `resetPendenteRef`.
  // A próxima leitura bem-sucedida — "Tentar de novo" OU a volta à aba —
  // aplica o MAIS FORTE entre o pendente e o seu próprio pedido (tudo >
  // provedores > nenhum) e só então zera o ref. Antes o "Tentar de novo"
  // sempre partia de "tudo" e apagava a chave que a lojista tinha colado e
  // ainda não salvara; e uma leitura "nenhum" que funcionava deixava o card
  // do provedor recém-salvo preso em "Salvando…". Dois provedores salvos com
  // leituras falhas ficam como CONJUNTO (não sobem para "tudo").
  const resetPendenteRef = useRef<ReinicioDeRascunhos | null>(null);
  const carregar = useCallback(
    async (
      resetarRascunhoDe: "tudo" | ProvedorFrete | "nenhum" = "tudo",
    ): Promise<boolean> => {
      if (!montadoRef.current) return false;
      setErroCarga(false);
      setLeiturasPendentes((total) => total + 1);
      const resultado = await buscarConfiguracaoDeFrete();
      if (!montadoRef.current) return false;
      setLeiturasPendentes((total) => total - 1);
      // Pedido efetivo desta leitura: o dela somado ao que ficou pendente.
      const reinicio = juntarReinicio(
        resetPendenteRef.current,
        resetarRascunhoDe,
      );
      if (!resultado.ok) {
        resetPendenteRef.current = reinicio;
        setErroCarga(true);
        return false;
      }
      resetPendenteRef.current = null;
      const { config } = resultado;
      setProvedoresSalvos(config.provedores);
      const anteriores = ligadosSalvosRef.current;
      const confirmados = new Set(config.ligados);
      ligadosSalvosRef.current = confirmados;
      setLigadosSalvos(confirmados);
      // Escolha pendente: reaplica por cima da lista nova (caça de regressão
      // 27/11 — manter `atual` cru deixava a lista VISTA andar sozinha, e o
      // salvar seguinte desligava o que outro aparelho ligou sem a edge ver).
      setLigadosEscolhidos((atual) =>
        reinicio.tudo ||
        (atual.size === anteriores.size &&
          [...atual].every((p) => anteriores.has(p)))
          ? confirmados
          : reaplicarEscolha(anteriores, atual, confirmados),
      );
      // A escolha pendente acabou de voltar à do servidor — a recusa que
      // falava dela sai junto (revisão Opus, PR #637).
      setErroLigados(null);
      if (reinicio.tudo || reinicio.provedores.size > 0) {
        const rascunhoFresco = (
          provider: ProvedorFrete,
        ): RascunhoDoProvedor => ({
          ...rascunhoVazio(),
          emailDigitado: config.provedores.get(provider)?.contato_email ?? "",
        });
        if (reinicio.tudo) {
          setRascunhos(
            () =>
              new Map(
                ORDEM_DOS_PROVEDORES.map((provider) => [
                  provider,
                  rascunhoFresco(provider),
                ]),
              ),
          );
        } else {
          setRascunhos((prev) => {
            const proximo = new Map(prev);
            for (const provider of reinicio.provedores) {
              // PR #637: a lista já aberta continua aberta, marcada com o que
              // o SERVIDOR devolveu como salvo — antes ela sumia e a tela
              // voltava a "Ver serviços da conta", parecendo que nada gravou.
              const carregados = prev.get(provider)?.servicosCarregados ?? null;
              const salvos = new Set(
                config.provedores.get(provider)?.servicos ?? [],
              );
              proximo.set(provider, {
                ...rascunhoFresco(provider),
                servicosCarregados: carregados,
                servicosDoCatalogo:
                  prev.get(provider)?.servicosDoCatalogo ?? false,
                servicosSelecionados: carregados
                  ? new Set(
                      carregados
                        .map((s) => s.codigo)
                        .filter((codigo) => salvos.has(codigo)),
                    )
                  : null,
              });
            }
            return proximo;
          });
        }
      }
      setCarregado(true);
      return true;
    },
    [],
  );

  useEffect(() => {
    if (active === false) return;
    const resetar = iniciouLeituraRef.current ? "nenhum" : "tudo";
    iniciouLeituraRef.current = true;
    carregar(resetar);
  }, [active, carregar]);

  useEffect(() => {
    onErroMudou?.(erroCarga);
  }, [erroCarga, onErroMudou]);

  const sandboxAtual = useCallback(
    (provider: ProvedorFrete): boolean => {
      const r = rascunhoDoProvider(provider);
      if (r.sandboxEscolhido !== undefined) return r.sandboxEscolhido;
      return provedoresSalvos.get(provider)?.sandbox ?? false;
    },
    [rascunhoDoProvider, provedoresSalvos],
  );

  // Dirty geral: qualquer rascunho tocado, ou a escolha de ligados diferente
  // da salva.
  const isDirty = useMemo(() => {
    for (const provider of ORDEM_DOS_PROVEDORES) {
      const r = rascunhos.get(provider) ?? rascunhoVazio();
      const salvo = provedoresSalvos.get(provider);
      if (r.tokenDigitado.trim() !== "") return true;
      if (
        r.sandboxEscolhido !== undefined &&
        r.sandboxEscolhido !== (salvo?.sandbox ?? false)
      )
        return true;
      if (
        PROVEDORES_COM_EMAIL_EM_CONSULTA.has(provider) &&
        r.emailDigitado.trim() !== (salvo?.contato_email ?? "")
      )
        return true;
      if (
        r.seguroEscolhido &&
        r.seguroEscolhido !== (salvo?.seguro ?? "valor_dos_produtos")
      )
        return true;
      if (r.servicosMexeu) return true;
    }
    return false;
  }, [rascunhos, provedoresSalvos]);

  useEffect(() => {
    onDirtyMudou?.(isDirty);
  }, [isDirty, onDirtyMudou]);

  // Achado 5: dispara a cada leitura confirmada (montagem, e de novo após
  // qualquer `carregar()` bem-sucedido) — nunca só na montagem. Leva o
  // `Map` de provedores junto (achado 2, rodada 2): o pai precisa dele
  // para saber se um ligado está de fato completo.
  useEffect(() => {
    if (!carregado) return;
    onLigadosMudou?.(Array.from(ligadosSalvos), provedoresSalvos);
  }, [carregado, ligadosSalvos, provedoresSalvos, onLigadosMudou]);

  // O pai recebe o fim da leitura junto com o resultado, não antes dele.
  useEffect(() => {
    onLeituraPendenteMudou?.(leiturasPendentes > 0);
  }, [leiturasPendentes, onLeituraPendenteMudou]);

  const relerAposMudancaDeAmbiente = useCallback(
    async (provider: ProvedorFrete, mensagem: string) => {
      atualizarRascunho(provider, {
        ...SERVICOS_SEM_RASCUNHO,
        testando: false,
        resultadoTeste: null,
      });
      toast.error(mensagem, {
        description:
          "A chave digitada foi mantida. Se você alterou os serviços, selecione de novo no ambiente atual.",
      });
      await carregar("nenhum");
    },
    [atualizarRascunho, carregar],
  );

  const listarServicos = useCallback(
    async (provider: ProvedorFrete) => {
      if (!montadoRef.current || MODO_PREVIA_GUIAS) return;
      const r = rascunhoDoProvider(provider);
      const modoTeste = sandboxAtual(provider);
      if (
        PROVEDORES_COM_SANDBOX.has(provider) &&
        (modoTeste !== (provedoresSalvos.get(provider)?.sandbox ?? false) ||
          chaveDigitadaEmOutroAmbiente(r, modoTeste))
      ) {
        toast.error(
          "Salve uma chave do ambiente escolhido antes de consultar os serviços.",
        );
        return;
      }
      const digitada = r.tokenDigitado.trim();
      atualizarRascunho(provider, {
        carregandoServicos: true,
        erroServicos: false,
        resultadoTeste: null,
      });
      try {
        const { data, error } = await chamarEdgeDeFrete({
          action: "list_services",
          provider,
          ...(PROVEDORES_COM_SANDBOX.has(provider)
            ? { sandboxEsperado: modoTeste }
            : {}),
          ...(digitada ? { token: digitada } : {}),
        });
        if (!montadoRef.current) return;
        if (!error && data?.motivo === "ambiente_alterado") {
          await relerAposMudancaDeAmbiente(provider, data.error);
          return;
        }
        if (error || !data?.success || !Array.isArray(data.servicos)) {
          atualizarRascunho(provider, {
            carregandoServicos: false,
            erroServicos: true,
          });
          toast.error(
            mensagemAmigavelErroEdgeFunction(error as Error | undefined, {
              mensagemGenerica:
                typeof data?.error === "string" && data.error
                  ? data.error
                  : "Não foi possível carregar os serviços desta transportadora.",
              mensagemSessaoOuPermissao: true,
            }),
          );
          return;
        }
        // A Frenet documenta J&T Standard (JTE_INT), mas /shipping/info
        // lista apenas os serviços vinculados ao token. Deixe a opção
        // visível quando ausente e exija a cotação real antes de salvá-la.
        const servicosCarregados: ServicoDoProvedor[] =
          provider === "frenet" &&
          !data.servicos.some((s: ServicoDoProvedor) => s.codigo === "JTE_INT")
            ? [
                ...data.servicos,
                {
                  codigo: "JTE_INT",
                  transportadora: "J&T Express",
                  servico: "Standard",
                  ausenteDaListaDaApi: true,
                },
              ]
            : data.servicos;
        const salvos = new Set(provedoresSalvos.get(provider)?.servicos ?? []);
        atualizarRascunho(provider, {
          carregandoServicos: false,
          erroServicos: false,
          servicosCarregados,
          servicosSelecionados: new Set(
            servicosCarregados
              .map((s) => s.codigo)
              .filter((codigo) => salvos.has(codigo)),
          ),
          servicosMexeu: false,
          // Aviso da hub (22/09): a SuperFrete lista pelo CATÁLOGO
          // documentado (`/api/v0/services/info`), não pelo que a conta tem
          // ativo — ME e Frenet vêm da conta e não trazem este campo.
          servicosDoCatalogo: data.origem === "catalogo_documentado",
        });
      } catch (err) {
        console.error("[TransportadorasCard] Erro ao listar serviços:", err);
        if (!montadoRef.current) return;
        atualizarRascunho(provider, {
          carregandoServicos: false,
          erroServicos: true,
        });
        toast.error(
          mensagemAmigavelErroEdgeFunction(err as Error, {
            mensagemGenerica:
              "Não foi possível carregar os serviços desta transportadora.",
            mensagemSessaoOuPermissao: true,
          }),
        );
      }
    },
    [
      rascunhoDoProvider,
      provedoresSalvos,
      sandboxAtual,
      atualizarRascunho,
      relerAposMudancaDeAmbiente,
    ],
  );

  const alternarServico = useCallback(
    (provider: ProvedorFrete, codigo: string) => {
      setRascunhos((prev) => {
        const atual = prev.get(provider) ?? rascunhoVazio();
        const conjunto = new Set(atual.servicosSelecionados ?? []);
        if (conjunto.has(codigo)) conjunto.delete(codigo);
        else conjunto.add(codigo);
        const proximo = new Map(prev);
        proximo.set(provider, {
          ...atual,
          servicosSelecionados: conjunto,
          servicosMexeu: true,
          resultadoTeste: null,
        });
        return proximo;
      });
      haptic.light();
    },
    [],
  );

  const testarProvedor = useCallback(
    async (provider: ProvedorFrete) => {
      if (desabilitado || provedoresEmOperacaoRef.current.has(provider)) return;
      const r = rascunhoDoProvider(provider);
      const digitada = r.tokenDigitado.trim();
      const salvo = provedoresSalvos.get(provider);
      const temChaveSalva = salvo?.tem_chave ?? false;
      if (!digitada && !temChaveSalva) {
        toast.error("Informe a chave de acesso para testar.");
        return;
      }
      const modoTeste = sandboxAtual(provider);
      if (
        PROVEDORES_COM_SANDBOX.has(provider) &&
        (chaveDigitadaEmOutroAmbiente(r, modoTeste) ||
          (!digitada && modoTeste !== (salvo?.sandbox ?? false)))
      ) {
        toast.error("Cole a chave do ambiente selecionado antes de testar.");
        return;
      }
      let emailDoTeste: string | null = null;
      if (PROVEDORES_COM_EMAIL_EM_CONSULTA.has(provider)) {
        emailDoTeste = emailDeContatoValido(r.emailDigitado);
        if (!emailDoTeste) {
          toast.error(
            r.emailDigitado.trim()
              ? MENSAGEM_EMAIL_INVALIDO
              : mensagemEmailVazio(provider),
          );
          return;
        }
      }
      provedoresEmOperacaoRef.current.add(provider);
      try {
        atualizarRascunho(provider, { testando: true, resultadoTeste: null });
        haptic.light();

        const servicos =
          r.servicosSelecionados && r.servicosSelecionados.size > 0
            ? Array.from(r.servicosSelecionados)
            : undefined;

        const corpoCredenciais =
          provider === "frenet"
            ? { token: digitada }
            : {
                token: digitada,
                sandbox: sandboxAtual(provider),
                ...(PROVEDORES_COM_EMAIL_EM_CONSULTA.has(provider) &&
                emailDoTeste
                  ? { contact_email: emailDoTeste }
                  : {}),
              };

        const corpo = digitada
          ? {
              action: "test_credentials",
              provider,
              credentials: corpoCredenciais,
              ...(servicos ? { servicos } : {}),
            }
          : {
              action: "test_credentials",
              provider,
              usarCredencialSalva: true,
              ...(PROVEDORES_COM_SANDBOX.has(provider)
                ? { sandboxEsperado: modoTeste }
                : {}),
              ...(PROVEDORES_COM_EMAIL_EM_CONSULTA.has(provider) && emailDoTeste
                ? { credentials: { contact_email: emailDoTeste } }
                : {}),
              ...(servicos ? { servicos } : {}),
            };

        const { data, error } = await aguardarComPrazo(
          chamarEdgeDeFrete(corpo),
          PRAZO_DE_SALVAR_TRANSPORTADORAS_MS,
          () =>
            erroDeConsultaSemResposta(
              "Não houve resposta do servidor ao testar. Confira sua conexão e tente de novo.",
            ),
        );
        if (!montadoRef.current) return;
        if (error) throw error;
        if (data?.motivo === "ambiente_alterado") {
          await relerAposMudancaDeAmbiente(provider, data.error);
          return;
        }
        registrarServicosQueNaoCotaram(provider, data?.servicosTestados);
        if (data?.success) {
          atualizarRascunho(provider, {
            testando: false,
            resultadoTeste: {
              sucesso: true,
              mensagem: "Credenciais válidas e conectadas!",
              servicosTestados: data.servicosTestados,
            },
          });
          toast.success("Integração de frete validada com sucesso!");
        } else {
          atualizarRascunho(provider, {
            testando: false,
            resultadoTeste: {
              sucesso: false,
              mensagem: mensagemDoMotivo(data?.motivo, data?.error),
              servicosTestados: data?.servicosTestados,
            },
          });
          toast.error("Falha ao validar credenciais de frete");
        }
      } catch (err) {
        console.error("[TransportadorasCard] Erro ao testar:", err);
        if (!montadoRef.current) return;
        const semResposta = err instanceof Error && ehConsultaSemResposta(err);
        const mensagem = semResposta
          ? err.message
          : mensagemAmigavelErroEdgeFunction(err as Error, {
              mensagemGenerica:
                "Não deu para falar com o servidor agora. Tente de novo em instantes.",
              mensagemSessaoOuPermissao: true,
            });
        atualizarRascunho(provider, {
          testando: false,
          resultadoTeste: {
            sucesso: false,
            mensagem,
          },
        });
        if (semResposta) {
          toast.error("Sem resposta da rede.", { description: mensagem });
        } else {
          toast.error("Erro ao testar credenciais");
        }
      } finally {
        provedoresEmOperacaoRef.current.delete(provider);
      }
    },
    [
      desabilitado,
      rascunhoDoProvider,
      provedoresSalvos,
      sandboxAtual,
      atualizarRascunho,
      relerAposMudancaDeAmbiente,
    ],
  );

  const salvarProvedor = useCallback(
    async (provider: ProvedorFrete) => {
      if (desabilitado || provedoresEmOperacaoRef.current.has(provider)) return;
      const r = rascunhoDoProvider(provider);
      const digitada = r.tokenDigitado.trim();
      const salvo = provedoresSalvos.get(provider);
      const temChaveSalva = salvo?.tem_chave ?? false;
      const modoTeste = sandboxAtual(provider);
      if (
        PROVEDORES_COM_SANDBOX.has(provider) &&
        (chaveDigitadaEmOutroAmbiente(r, modoTeste) ||
          (!digitada &&
            temChaveSalva &&
            modoTeste !== (salvo?.sandbox ?? false)))
      ) {
        toast.error("Cole a chave do ambiente selecionado antes de salvar.");
        return;
      }

      if (!digitada && !temChaveSalva) {
        toast.error(
          "Cole a chave de acesso desta transportadora antes de salvar.",
        );
        return;
      }

      let emailValido: string | null = null;
      if (PROVEDORES_QUE_EXIGEM_EMAIL_PARA_SALVAR.has(provider)) {
        // SuperFrete (1.5.5, intacto): sem e-mail válido, nem grava.
        emailValido = emailDeContatoValido(r.emailDigitado);
        if (!emailValido) {
          haptic.error();
          toast.error(
            r.emailDigitado.trim()
              ? MENSAGEM_EMAIL_INVALIDO
              : mensagemParaAtivar(provider),
          );
          return;
        }
      } else if (
        PROVEDORES_COM_EMAIL_EM_CONSULTA.has(provider) &&
        r.emailDigitado.trim() !== ""
      ) {
        // Melhor Envio (R3-7): e-mail é OPCIONAL para SALVAR — campo vazio
        // mantém o que já está salvo no servidor (o `contact_email` nem
        // entra no corpo abaixo). Só valida o FORMATO quando a lojista
        // digitou algo — mesma régua e mesma mensagem da SuperFrete.
        emailValido = emailDeContatoValido(r.emailDigitado);
        if (!emailValido) {
          haptic.error();
          toast.error(MENSAGEM_EMAIL_INVALIDO);
          return;
        }
      }

      if (r.servicosMexeu && (r.servicosSelecionados?.size ?? 0) === 0) {
        toast.error("Selecione ao menos um serviço antes de salvar.");
        return;
      }
      const jtEntrando =
        provider === "frenet" &&
        r.servicosSelecionados?.has("JTE_INT") === true &&
        !provedoresSalvos.get(provider)?.servicos?.includes("JTE_INT");
      if (
        jtEntrando &&
        !r.resultadoTeste?.servicosTestados?.some(
          (s) => s.codigo === "JTE_INT" && s.ok,
        )
      ) {
        toast.error("J&T Express — Standard ainda não cotou com esta chave.", {
          description:
            "Toque em Testar serviços com J&T marcado. Se não cotar, desmarque J&T para salvar os demais serviços ou consulte a Frenet.",
        });
        return;
      }

      provedoresEmOperacaoRef.current.add(provider);
      try {
        atualizarRascunho(provider, { salvando: true });
        haptic.medium();

        const corpo: Record<string, unknown> = {
          action: "save_credentials",
          provider,
        };
        if (digitada) corpo.token = digitada;
        if (provider !== "frenet") corpo.sandbox = sandboxAtual(provider);
        // Vazio para o ME = `emailValido` fica `null` e o campo nem entra no
        // corpo — o servidor mantém o que já tinha. Para a SuperFrete
        // `emailValido` nunca chega aqui nulo (bloqueou acima).
        if (emailValido) corpo.contact_email = emailValido;
        // Ajuste do dono (rodada 4, 23/09/2026): o controle de seguro saiu
        // da interface — a tela NUNCA envia "sem_seguro", sempre
        // "valor_dos_produtos" (mesmo quando a config lida já veio
        // "sem_seguro" por fora do painel: o próximo salvar corrige,
        // porque manda o valor EXPLÍCITO em vez de omitir — omitir faria a
        // edge preservar o "sem_seguro" já gravado por herança).
        if (provider === "melhor_envio") corpo.seguro = "valor_dos_produtos";
        if (r.servicosMexeu && r.servicosSelecionados) {
          corpo.servicos = Array.from(r.servicosSelecionados);
        }

        const { data, error } = await aguardarComPrazo(
          chamarEdgeDeFrete(corpo),
          PRAZO_DE_SALVAR_TRANSPORTADORAS_MS,
          () =>
            erroDeConsultaSemResposta(
              "Não recebemos a resposta do servidor. Confira se esta transportadora foi salva antes de tentar de novo.",
            ),
        );
        if (error) throw error;
        if (!data?.success) {
          if (!montadoRef.current) return;
          haptic.error();
          const mensagemErro =
            typeof data?.error === "string" && data.error
              ? data.error
              : "Não foi possível salvar esta transportadora. Tente de novo.";
          toast.error(mensagemErro);
          // R1-8 (ANOTADO): a recusa também pode vir por serviço (edge
          // testou os marcados antes de gravar) — reaproveita o mesmo
          // bloco do "Testar" para listar QUAL serviço travou.
          atualizarRascunho(provider, {
            salvando: false,
            resultadoTeste: data?.servicosTestados
              ? {
                  sucesso: false,
                  mensagem: mensagemErro,
                  servicosTestados: data.servicosTestados,
                }
              : null,
          });
          return;
        }

        window.dispatchEvent(new Event("admin:frete-salvo"));
        if (montadoRef.current) {
          if (data.cache === "pendente") {
            toast.success("Transportadora salva!", {
              description:
                "Clientes que já calcularam o frete podem continuar vendo o preço antigo por até 2 horas.",
            });
          } else {
            toast.success("Transportadora salva!");
          }
        }

        // Descarta o cache de frete deste aparelho (R1-2/R2-8) — a rota
        // vive em src/lib/revisao-do-frete.ts, do pacote da cliente
        // (comentário corrigido, revisão Opus rodada 2: o arquivo já
        // existe hoje; o `try/catch` fica como rede de segurança — se um
        // dia a rota sumir ou o import falhar por outro motivo, este
        // catch avisa no console em vez de fingir sucesso).
        try {
          const { descartarCacheDeFreteDoNavegador } = await import(
            "@/lib/revisao-do-frete"
          );
          descartarCacheDeFreteDoNavegador();
        } catch (erroImport) {
          console.error(
            "[TransportadorasCard] Não foi possível descartar o cache do navegador:",
            erroImport,
          );
        }

        if (!montadoRef.current) return;
        // Só o rascunho DESTE provedor volta limpo (ANOTADO, ver
        // `carregar`) — os demais cards mantêm o que a lojista ainda
        // estava digitando.
        const recarregou = await carregar(provider);
        if (!montadoRef.current) return;
        if (!recarregou) {
          // A gravação foi confirmada, mas a releitura falhou: destrava o
          // botão e limpa o rascunho já salvo (sem tocar nos outros cards).
          atualizarRascunho(provider, {
            salvando: false,
            tokenDigitado: "",
            tokenDigitadoEmTeste: undefined,
            sandboxEscolhido: undefined,
            seguroEscolhido: undefined,
            servicosMexeu: false,
          });
        }
        haptic.success();
      } catch (err) {
        console.error("[TransportadorasCard] Erro ao salvar:", err);
        if (!montadoRef.current) return;
        haptic.error();
        if (err instanceof Error && ehConsultaSemResposta(err)) {
          toast.error("Sem resposta da rede.", {
            description:
              "Não recebemos a resposta do servidor. Confira se esta transportadora foi salva antes de tentar de novo.",
          });
        } else {
          toast.error("Erro ao salvar a transportadora.", {
            description: mensagemAmigavelErroEdgeFunction(err as Error, {
              mensagemGenerica:
                "Não foi possível falar com o servidor. Tente de novo em instantes.",
              mensagemSessaoOuPermissao: true,
            }),
          });
        }
        atualizarRascunho(provider, { salvando: false });
      } finally {
        provedoresEmOperacaoRef.current.delete(provider);
      }
    },
    [
      desabilitado,
      rascunhoDoProvider,
      provedoresSalvos,
      sandboxAtual,
      atualizarRascunho,
      carregar,
    ],
  );

  const alternarLigado = useCallback((provider: ProvedorFrete) => {
    setLigadosEscolhidos((prev) => {
      const proximo = new Set(prev);
      if (proximo.has(provider)) proximo.delete(provider);
      else proximo.add(provider);
      return proximo;
    });
    setErroLigados(null);
    haptic.light();
  }, []);

  const salvarLigados = useCallback(async (): Promise<boolean> => {
    if (desabilitado || salvandoLigadosRef.current) return false;
    salvandoLigadosRef.current = true;
    const enviados = new Set(ligadosEscolhidos);
    // A lista que esta tela MOSTRA como salva (última leitura ou gravação
    // confirmada) — a edge recusa se o banco já não estiver assim.
    const vistos = ligadosSalvosRef.current;
    if (montadoRef.current) {
      setErroLigados(null);
      haptic.medium();
    }
    try {
      const { data, error } = await aguardarComPrazo(
        chamarEdgeDeFrete({
          action: "save_active_providers",
          ligados: Array.from(enviados),
          ligadosVistos: Array.from(vistos),
        }),
        PRAZO_DE_SALVAR_TRANSPORTADORAS_MS,
        () =>
          erroDeConsultaSemResposta(
            "Não recebemos a resposta do servidor. Saia do Frete e entre de novo para ver o que ficou salvo antes de salvar outra vez.",
          ),
      );
      if (error) throw error;
      if (!data?.success && data?.motivo === MOTIVO_LIGADOS_MUDARAM) {
        if (montadoRef.current) {
          haptic.error();
          // Nada gravou. Relê a lista do servidor e reaplica por cima dela o
          // que a lojista mudou — a escolha dela continua visível.
          if (await carregar("nenhum")) {
            if (montadoRef.current) {
              const doServidor = ligadosSalvosRef.current;
              setLigadosEscolhidos((atual) =>
                reaplicarEscolha(vistos, atual, doServidor),
              );
            }
          }
          if (montadoRef.current) {
            setErroLigados({ mensagem: AVISO_LIGADOS_MUDARAM });
            toast.error(AVISO_LIGADOS_MUDARAM);
          }
        }
        return false;
      }
      if (!data?.success) {
        if (montadoRef.current) {
          haptic.error();
          // R1-8 (ANOTADO): `data.servicosTestados` vem quando a recusa foi
          // no teste de um serviço específico do provedor que estava
          // ENTRANDO na lista (acoes.ts, `salvarLigados` → `reprovado`).
          const mensagemErro =
            typeof data?.error === "string" && data.error
              ? data.error
              : "Não foi possível salvar os provedores ligados.";
          const resumo = resumoServicosTestados(data?.servicosTestados);
          setErroLigados({
            mensagem: `Nada foi salvo. ${mensagemErro}`,
            resumo,
          });
          if (resumo) {
            toast.error(mensagemErro, { description: resumo });
          } else {
            toast.error(mensagemErro);
          }
        }
        return false;
      }
      window.dispatchEvent(new Event("admin:frete-salvo"));
      if (montadoRef.current) {
        const confirmados = new Set<ProvedorFrete>(data.ligados ?? []);
        ligadosSalvosRef.current = confirmados;
        setLigadosSalvos(confirmados);
        setLigadosEscolhidos((atual) =>
          atual.size === enviados.size &&
          [...atual].every((p) => enviados.has(p))
            ? confirmados
            : atual,
        );
      }

      try {
        const { descartarCacheDeFreteDoNavegador } = await import(
          "@/lib/revisao-do-frete"
        );
        descartarCacheDeFreteDoNavegador();
      } catch (erroImport) {
        console.error(
          "[TransportadorasCard] Não foi possível descartar o cache do navegador:",
          erroImport,
        );
      }

      if (montadoRef.current) {
        const avisos: string[] = [];
        if (data.espelho === "pendente") {
          avisos.push(
            "Transportadoras salvas, mas a configuração antiga de frete da loja não foi atualizada. Salve de novo.",
          );
        }
        if (data.cache === "pendente") {
          avisos.push(
            "Clientes que já calcularam o frete podem continuar vendo o preço antigo por até 2 horas.",
          );
        }
        haptic.success();
        toast.success("Provedores atualizados!", {
          description: avisos.length > 0 ? avisos.join(" ") : undefined,
        });
      }
      // Ligar/desligar NUNCA mexe em credencial nenhuma (ANOTADO, ver
      // `carregar`) — nenhum rascunho é tocado aqui.
      return true;
    } catch (err) {
      if (err instanceof Error && ehConsultaSemResposta(err)) {
        if (montadoRef.current) {
          setErroLigados({ mensagem: err.message });
        }
        // Deixe o Salvar do cabeçalho avisar sem afirmar que não gravou.
        throw err;
      }
      console.error(
        "[TransportadorasCard] Erro ao salvar provedores ligados:",
        err,
      );
      if (montadoRef.current) {
        haptic.error();
        const descricao = mensagemAmigavelErroEdgeFunction(err as Error, {
          mensagemGenerica:
            "Não foi possível falar com o servidor. Tente de novo em instantes.",
          mensagemSessaoOuPermissao: true,
        });
        setErroLigados({
          mensagem: "Erro ao salvar os provedores ligados.",
          resumo: descricao,
        });
        toast.error("Erro ao salvar os provedores ligados.", {
          description: descricao,
        });
      }
      return false;
    } finally {
      salvandoLigadosRef.current = false;
    }
  }, [ligadosEscolhidos, desabilitado, carregar]);

  const ligadosMudou = useMemo(() => {
    if (ligadosEscolhidos.size !== ligadosSalvos.size) return true;
    for (const p of ligadosEscolhidos) if (!ligadosSalvos.has(p)) return true;
    return false;
  }, [ligadosEscolhidos, ligadosSalvos]);

  useEffect(() => {
    onSalvarMudou?.({ mudou: ligadosMudou, salvar: salvarLigados });
    if (carregado) onEscolhaMudou?.([...ligadosEscolhidos]);
  }, [
    ligadosMudou,
    salvarLigados,
    onSalvarMudou,
    carregado,
    ligadosEscolhidos,
    onEscolhaMudou,
  ]);

  if (!carregado && !erroCarga) {
    return (
      <div className="space-y-3">
        <div className="h-24 animate-pulse rounded-2xl bg-white/5" />
        <div className="h-24 animate-pulse rounded-2xl bg-white/5" />
        <div className="h-24 animate-pulse rounded-2xl bg-white/5" />
      </div>
    );
  }

  if (erroCarga) {
    return (
      <div
        role="alert"
        className="flex flex-col gap-2 rounded-lg border border-red-500/20 bg-red-500/10 p-3"
      >
        <div className="flex items-start gap-2">
          <AlertCircle className="mt-px size-3.5 shrink-0 text-red-400" />
          <p className="text-[11px] font-semibold leading-snug text-red-300">
            Não deu para confirmar as transportadoras agora. Nada foi apagado.
          </p>
        </div>
        <button
          type="button"
          // "nenhum" não rebaixa nada: `carregar` soma o pedido pendente.
          onClick={() => carregar("nenhum")}
          className="min-h-11 self-start rounded-lg border border-solid border-admin-border bg-zinc-900 px-3 py-1.5 text-[11px] font-black uppercase tracking-widest text-white transition-colors hover:border-admin-gold/30"
        >
          Tentar de novo
        </button>
      </div>
    );
  }

  return (
    <div
      data-frete-transportadoras=""
      className="flex flex-col gap-4 text-zinc-200"
    >
      <p className="text-[11px] font-black uppercase tracking-[0.2em] text-[hsl(var(--admin-text-soft))]">
        Transportadoras
      </p>
      <p className="text-[12.5px] text-zinc-400">
        Ligue as que vão cotar o frete. Toque no nome para a chave e os
        serviços.
      </p>
      {ORDEM_DOS_PROVEDORES.map((provider) => (
        <CartaoDoProvedor
          key={provider}
          provider={provider}
          salvo={provedoresSalvos.get(provider)}
          ligado={ligadosSalvos.has(provider)}
          escolhido={ligadosEscolhidos.has(provider)}
          onAlternarLigado={() => alternarLigado(provider)}
          desabilitado={desabilitado}
          rascunho={rascunhoDoProvider(provider)}
          sandboxAtual={sandboxAtual(provider)}
          onTokenMudou={(v) => {
            const anterior = rascunhoDoProvider(provider);
            const normalizado = v.trim();
            const ambienteDaChave =
              normalizado === anterior.tokenDigitado.trim()
                ? anterior.tokenDigitadoEmTeste
                : sandboxAtual(provider);
            atualizarRascunho(provider, {
              tokenDigitado: v,
              tokenDigitadoEmTeste: normalizado ? ambienteDaChave : undefined,
              resultadoTeste: null,
            });
          }}
          onModoDeTesteMudou={(v) =>
            atualizarRascunho(provider, {
              ...SERVICOS_SEM_RASCUNHO,
              sandboxEscolhido: v,
              resultadoTeste: null,
            })
          }
          onEmailMudou={(v) =>
            atualizarRascunho(provider, {
              emailDigitado: v,
              resultadoTeste: null,
            })
          }
          onCarregarServicos={() => listarServicos(provider)}
          onAlternarServico={(codigo) => alternarServico(provider, codigo)}
          onTestar={() => {
            if (!MODO_PREVIA_GUIAS) void testarProvedor(provider);
          }}
          onSalvar={() => {
            if (!MODO_PREVIA_GUIAS) void salvarProvedor(provider);
          }}
        />
      ))}

      {erroLigados && (
        <p role="alert" className="text-[12.5px] text-red-300">
          {erroLigados.mensagem} {erroLigados.resumo}
        </p>
      )}
    </div>
  );
});

function CartaoDoProvedor({
  provider,
  salvo,
  ligado,
  escolhido,
  onAlternarLigado,
  desabilitado,
  rascunho,
  sandboxAtual,
  logo,
  onTokenMudou,
  onModoDeTesteMudou,
  onEmailMudou,
  onCarregarServicos,
  onAlternarServico,
  onTestar,
  onSalvar,
}: {
  readonly provider: ProvedorFrete;
  readonly salvo: ConfigDoProvedor | undefined;
  /** Este provedor está LIGADO na loja agora (R3-8, revisão do pacote E):
   * a edge recusa `sandbox:true` em provedor ligado, nos dois modos — a
   * chave de sandbox nasce desabilitada aqui para não deixar a lojista
   * tentar algo que o servidor vai recusar de qualquer jeito. */
  readonly ligado: boolean;
  readonly escolhido: boolean;
  readonly onAlternarLigado: () => void;
  readonly desabilitado: boolean;
  readonly rascunho: RascunhoDoProvedor;
  readonly sandboxAtual: boolean;
  /** Slot do logo do provedor — outra frente vai plugar aqui depois
   * (pedido do dono, 23/09/2026). Sem logo próprio ainda: cai no
   * `data-slot="logo-provedor"` abaixo, fácil de substituir por busca. */
  readonly logo?: ReactNode;
  readonly onTokenMudou: (v: string) => void;
  readonly onModoDeTesteMudou: (v: boolean) => void;
  readonly onEmailMudou: (v: string) => void;
  readonly onCarregarServicos: () => void;
  readonly onAlternarServico: (codigo: string) => void;
  readonly onTestar: () => void;
  readonly onSalvar: () => void;
}) {
  const temChave = salvo?.tem_chave ?? false;
  const ambienteMudou =
    PROVEDORES_COM_SANDBOX.has(provider) &&
    sandboxAtual !== (salvo?.sandbox ?? false);
  const rascunhoDeOutroAmbiente =
    PROVEDORES_COM_SANDBOX.has(provider) &&
    chaveDigitadaEmOutroAmbiente(rascunho, sandboxAtual);
  const chaveSalvaDeOutroAmbiente =
    temChave && ambienteMudou && !rascunho.tokenDigitado.trim();
  const faltaChaveDesteAmbiente =
    rascunhoDeOutroAmbiente || chaveSalvaDeOutroAmbiente;
  const pedeEmail = PROVEDORES_COM_EMAIL_EM_CONSULTA.has(provider);
  const faltaEmailParaTestar =
    pedeEmail && !emailDeContatoValido(rascunho.emailDigitado);
  const emailComAviso =
    faltaEmailParaTestar && rascunho.emailDigitado.trim() !== "";

  const [aberto, setAberto] = useState(false);
  const [abertura, setAbertura] = useState(0);
  const abridorRef = useRef<HTMLButtonElement>(null);
  const focoTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fecharFolha = useCallback(() => {
    setAberto(false);
    if (focoTimerRef.current !== null) {
      clearTimeout(focoTimerRef.current);
    }
    focoTimerRef.current = setTimeout(() => {
      focoTimerRef.current = null;
      abridorRef.current?.focus();
    }, 0);
  }, []);
  // O Voltar do celular fecha só a folha do provedor, antes da guarda de saída
  // do painel (com rascunho digitado a tela fica dirty e a guarda ofereceria
  // descartar a tela toda).
  useVoltarFechaAFolha(aberto, fecharFolha, true);
  useEffect(() => {
    return () => {
      if (focoTimerRef.current !== null) {
        clearTimeout(focoTimerRef.current);
        focoTimerRef.current = null;
      }
    };
  }, []);
  const idModoDeTeste = useId();
  const quantidadeServicos =
    rascunho.servicosSelecionados?.size ?? salvo?.servicos?.length ?? 0;
  const resumo = resumoDoCartao(
    provider,
    salvo,
    ligado,
    sandboxAtual,
    quantidadeServicos,
  );

  const podeLigar =
    temChave &&
    !sandboxAtual &&
    (!PROVEDORES_COM_EMAIL_EM_CONSULTA.has(provider) ||
      !!emailDeContatoValido(salvo?.contato_email));
  const estado = rascunho.tokenDigitado.trim()
    ? "Chave digitada — falta salvar"
    : escolhido !== ligado
      ? escolhido
        ? "Selecionada — falta salvar"
        : "Será desligada — falta salvar"
      : !temChave
        ? "Sem chave — toque para conectar"
        : !podeLigar
          ? sandboxAtual
            ? "Modo de teste"
            : "Falta o e-mail de contato"
          : ligado
            ? `Ligada · ${pluralizar(quantidadeServicos, "serviço", "serviços")}`
            : "Chave salva · desligada";

  const controlesDeAmbiente = (
    <>
      {PROVEDORES_COM_SANDBOX.has(provider) && (
        // Tocar no texto também liga/desliga: o <label> envolve o Switch
        // (só muda o rascunho `sandboxEscolhido`; grava no Salvar).
        <label
          htmlFor={idModoDeTeste}
          className="flex min-h-11 cursor-pointer items-center justify-between gap-2"
        >
          <span className="text-xs text-zinc-400">Modo de teste</span>
          <Switch
            id={idModoDeTeste}
            checked={sandboxAtual}
            // Revisão Opus (achado 1, R3-8): a trava é só para LIGAR o
            // sandbox — nunca para DESLIGAR. `ligado && sandboxAtual` (a
            // loja está presa em sandbox porque a credencial já entrou
            // assim, ou a regra mudou depois) precisa continuar clicável,
            // senão a lojista fica presa: não dá para desligar o
            // sandbox, e não dá para desligar a transportadora com o
            // sandbox ligado (a edge também recusaria — acoes.ts §R3-8).
            disabled={
              (ligado && !sandboxAtual) ||
              rascunho.testando ||
              rascunho.salvando ||
              rascunho.carregandoServicos
            }
            aria-label={`Modo de teste — ${nomeDoProvedor(provider)}`}
            onCheckedChange={(checked) => onModoDeTesteMudou(checked)}
            className={CHAVE_DO_PAINEL}
          />
        </label>
      )}

      {ligado && !sandboxAtual && PROVEDORES_COM_SANDBOX.has(provider) && (
        <p className="text-[11px] leading-snug text-[hsl(var(--admin-text-soft))]">
          Desligue esta transportadora antes de usar o modo de teste.
        </p>
      )}
    </>
  );

  const credenciais = (
    <>
      {temChave && (
        <p className="flex items-center gap-1.5 text-[11px] font-semibold text-emerald-300">
          <KeyRound className="size-3.5 shrink-0" />
          <span>
            Chave salva. Por segurança ela não aparece aqui — para trocar, cole
            a nova e salve.
          </span>
        </p>
      )}
      <label
        htmlFor={`chave-${provider}`}
        className="block text-sm font-semibold text-foreground"
      >
        Chave de acesso
      </label>
      <input
        type="password"
        // "off" é ignorado em campo de senha: o navegador oferecia a
        // senha do painel para preencher a chave de frete.
        autoComplete="new-password"
        spellCheck={false}
        value={rascunho.tokenDigitado}
        disabled={rascunho.testando || rascunho.salvando}
        onChange={(e) => onTokenMudou(e.target.value)}
        placeholder={
          temChave ? "Cole só se for trocar" : "Cole a chave de acesso"
        }
        id={`chave-${provider}`}
        aria-label="Chave de acesso"
        className="h-12 w-full rounded-lg border border-admin-border bg-zinc-950 px-3 font-mono text-xs text-white placeholder-[hsl(var(--admin-text-soft))] focus:border-admin-gold focus:outline-none"
      />
      {pedeEmail && (
        <div className="space-y-1.5">
          <label
            htmlFor={`email-contato-${provider}`}
            className="flex items-center gap-2 text-[11px] font-black uppercase tracking-[0.2em] text-zinc-400"
          >
            <Mail className="size-3.5 text-admin-gold" />
            <span>E-mail de contato</span>
          </label>
          <p className="text-[11px] leading-snug text-zinc-400">
            {provider === "melhor_envio"
              ? "O Melhor Envio exige um e-mail de contato em cada consulta."
              : "A SuperFrete exige um e-mail para falar com quem cuida desta integração se algo der errado nas cotações."}{" "}
            Use um e-mail seu que você lê. Ele não aparece para as clientes.
          </p>
          <input
            id={`email-contato-${provider}`}
            type="email"
            autoComplete="email"
            inputMode="email"
            maxLength={254}
            value={rascunho.emailDigitado}
            aria-invalid={emailComAviso}
            disabled={rascunho.testando || rascunho.salvando}
            onChange={(e) => onEmailMudou(e.target.value)}
            placeholder="voce@sualoja.com.br"
            className={`h-11 w-full rounded-lg border bg-zinc-950 px-3 text-xs text-white placeholder-[hsl(var(--admin-text-soft))] focus:outline-none ${
              emailComAviso
                ? "border-red-500/50 focus:border-red-400"
                : "border-admin-border focus:border-admin-gold"
            }`}
          />
          {emailComAviso && (
            <p className="flex items-start gap-1.5 text-[11px] font-semibold leading-snug text-red-300">
              <AlertCircle className="mt-px size-3.5 shrink-0" />
              <span>{MENSAGEM_EMAIL_INVALIDO}</span>
            </p>
          )}
          {provider === "melhor_envio" && !emailComAviso && (
            <p className="text-[11px] leading-snug text-[hsl(var(--admin-text-soft))]">
              Deixe em branco para manter o e-mail já salvo — ele só é
              obrigatório para LIGAR o Melhor Envio na loja.
            </p>
          )}
        </div>
      )}
    </>
  );

  const temChaveParaTestar =
    !faltaChaveDesteAmbiente &&
    (temChave || Boolean(rascunho.tokenDigitado.trim()));

  const botaoTestar = (rotulo: string) => (
    <button
      type="button"
      disabled={
        MODO_PREVIA_GUIAS ||
        rascunho.testando ||
        rascunho.salvando ||
        rascunho.carregandoServicos ||
        !temChaveParaTestar
      }
      onClick={onTestar}
      className="flex min-h-11 items-center gap-1.5 rounded-lg border border-solid border-admin-border-strong bg-admin-raised px-3 py-1.5 text-xs font-bold text-foreground hover:bg-admin-hover active:scale-95 disabled:opacity-40"
    >
      {rascunho.testando ? (
        <RefreshCw className="size-3 animate-spin" />
      ) : (
        <RefreshCw aria-hidden="true" className="size-3" />
      )}
      <span>{rotulo}</span>
    </button>
  );

  const resultadoDoTeste = rascunho.resultadoTeste && (
    <div
      role="status"
      className={`flex flex-col gap-1.5 rounded-lg border p-2.5 text-xs ${
        rascunho.resultadoTeste.sucesso
          ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
          : "border-red-500/30 bg-red-500/10 text-red-300"
      }`}
    >
      <div className="flex items-center gap-2">
        {rascunho.resultadoTeste.sucesso ? (
          <CheckCircle2 className="size-4 shrink-0" />
        ) : (
          <AlertCircle className="size-4 shrink-0" />
        )}
        <span>{rascunho.resultadoTeste.mensagem}</span>
      </div>
      {rascunho.resultadoTeste.servicosTestados &&
        rascunho.resultadoTeste.servicosTestados.length > 0 && (
          <ul className="ml-6 list-disc space-y-0.5 text-[11px] text-zinc-300">
            {rascunho.resultadoTeste.servicosTestados.map((s) => {
              // Painel simples (G6): a lojista lê o NOME do serviço
              // ("PAC"), que vem de `list_services` (a API; sem tabela
              // fixa aqui). Sem a lista carregada fica "Serviço 1" —
              // nada de nome inventado. O código vai para o `title`.
              const servicoDaLista = rascunho.servicosCarregados?.find(
                (sc) => sc.codigo === s.codigo,
              );
              return (
                <li key={s.codigo} title={`Código ${s.codigo}`}>
                  {servicoDaLista
                    ? nomeCompletoDoServico(servicoDaLista)
                    : `Serviço ${s.codigo}`}
                  :{" "}
                  {s.ok
                    ? "cotou certo"
                    : s.motivo === "erro_do_servico"
                      ? textoDoServicoQueNaoCotou(s.detalhe)
                      : "não retornou"}
                </li>
              );
            })}
          </ul>
        )}
    </div>
  );

  const cotacao = (
    <>
      <p>Faça uma cotação de frete para conferir a chave.</p>
      {!temChaveParaTestar && (
        <p className="guia-credenciais-aviso">
          Volte ao primeiro passo para colar a chave do ambiente selecionado.
        </p>
      )}
      {faltaEmailParaTestar && (
        <p className="guia-credenciais-aviso">
          Preencha um e-mail de contato válido no primeiro passo para testar a
          cotação.
        </p>
      )}
      <div>{botaoTestar("Testar")}</div>
      {resultadoDoTeste}
    </>
  );

  const servicos = (
    <>
      {/* Ajuste do dono (rodada 4, 23/09/2026): "zerar a declaração NÃO
       * foi autorizado" — o controle "Sem seguro" saiu da interface por
       * inteiro. Nenhum caminho da tela seleciona nem envia
       * seguro:"sem_seguro" (ver salvarProvedor, corpo.seguro sempre
       * "valor_dos_produtos"). O único resquício possível de
       * "sem_seguro" é uma gravação feita POR FORA do painel — aqui só
       * avisamos, sem deixar a lojista presa nisso. */}
      {provider === "melhor_envio" && salvo?.seguro === "sem_seguro" && (
        <p className="flex items-start gap-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-2 text-[11px] font-semibold leading-snug text-amber-300">
          <AlertCircle className="mt-px size-3.5 shrink-0" />
          <span>
            Seguro desligado por fora do painel — ao salvar, volta para Com
            seguro.
          </span>
        </p>
      )}
      <div id={`servicos-guia-${provider}`} className="space-y-1.5 pt-1">
        <div className="flex items-center justify-between">
          <span className="block text-[11px] font-black uppercase tracking-[0.2em] text-[hsl(var(--admin-text-soft))]">
            Serviços que você oferece
          </span>
          <button
            type="button"
            onClick={onCarregarServicos}
            disabled={
              MODO_PREVIA_GUIAS ||
              ambienteMudou ||
              rascunhoDeOutroAmbiente ||
              rascunho.carregandoServicos ||
              rascunho.testando ||
              (!temChave && !rascunho.tokenDigitado.trim())
            }
            className="flex min-h-11 items-center gap-1 px-2 text-[11px] font-bold text-admin-gold hover:underline disabled:opacity-40"
          >
            <RefreshCw
              className={`size-3 ${rascunho.carregandoServicos ? "animate-spin" : ""}`}
            />
            <span>
              {rascunho.servicosCarregados
                ? "Atualizar lista"
                : "Ver serviços da conta"}
            </span>
          </button>
        </div>

        {ambienteMudou && (
          <p className="text-xs text-amber-300">
            Salve a chave deste ambiente antes de consultar os serviços da
            conta.
          </p>
        )}
        {/* 23/09/2026, pedido do dono: a lista "Salvos nesta loja" (códigos
         * crus antes de "Ver serviços da conta") saiu da tela. A seleção
         * continua salva no servidor e aparece marcada ao abrir a lista. */}

        {rascunho.erroServicos && (
          <p className="text-[11px] text-red-300">
            Não foi possível carregar os serviços agora. As caixas continuam com
            a última seleção salva — nada foi apagado.
          </p>
        )}

        {rascunho.servicosDoCatalogo && (
          <p className="text-[11px] leading-snug text-[hsl(var(--admin-text-soft))]">
            Lista de serviços da SuperFrete. O teste confirma quais cotam na sua
            conta.
          </p>
        )}

        {rascunho.servicosCarregados &&
          rascunho.servicosCarregados.length === 0 && (
            <p className="text-[11px] italic text-[hsl(var(--admin-text-soft))]">
              Nenhum serviço encontrado nesta conta.
            </p>
          )}

        {rascunho.servicosCarregados &&
          rascunho.servicosCarregados.length > 0 && (
            <div className="space-y-1">
              {rascunho.servicosCarregados.map((servico) => {
                const marcado =
                  rascunho.servicosSelecionados?.has(servico.codigo) ?? false;
                const exigeAgencia =
                  provider === "melhor_envio" &&
                  IDS_ME_QUE_EXIGEM_AGENCIA.has(servico.codigo);
                return (
                  <label
                    key={servico.codigo}
                    className="flex min-h-11 flex-col justify-center gap-0.5 rounded-lg border border-admin-border bg-zinc-900/40 px-2.5 py-1.5 text-xs"
                  >
                    <span className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={marcado}
                        disabled={rascunho.testando || rascunho.salvando}
                        onChange={() => onAlternarServico(servico.codigo)}
                        className="size-5 accent-foreground"
                      />
                      <RotuloDoServico
                        transportadora={servico.transportadora}
                        servico={servico.servico}
                      />
                    </span>
                    {servico.ausenteDaListaDaApi && (
                      <span className="ml-7 text-[11px] font-semibold text-amber-300">
                        A Frenet não listou este serviço para esta chave.
                        Aparecer no app de etiquetas não garante a cotação no
                        checkout: marque J&T, toque em Testar serviços e só
                        salve se aparecer como cotou certo.
                      </span>
                    )}
                    {exigeAgencia && (
                      <span className="ml-7 flex items-start gap-1 text-[11px] font-semibold text-amber-300">
                        <AlertCircle className="mt-px size-3 shrink-0" />
                        {AVISO_ID_EXIGE_AGENCIA}
                      </span>
                    )}
                  </label>
                );
              })}
            </div>
          )}
      </div>
      {Boolean(rascunho.servicosSelecionados?.size) && (
        <div>{botaoTestar("Testar serviços")}</div>
      )}
      {resultadoDoTeste}
      <div className="flex justify-end border-t border-admin-border pt-3">
        <button
          type="button"
          disabled={
            MODO_PREVIA_GUIAS ||
            faltaChaveDesteAmbiente ||
            rascunho.salvando ||
            rascunho.testando
          }
          onClick={onSalvar}
          className="flex min-h-[50px] w-full shrink-0 select-none items-center justify-center gap-1.5 rounded-lg border border-solid border-admin-border bg-zinc-900 px-3.5 py-2 text-[11px] font-black uppercase tracking-widest text-zinc-300 transition-all hover:border-admin-gold/30 hover:text-white active:scale-95 disabled:pointer-events-none disabled:opacity-40"
        >
          {rascunho.salvando ? (
            <RefreshCw className="size-3 animate-spin text-admin-gold" />
          ) : (
            <Save className="size-3 text-admin-gold" />
          )}
          <span>
            {rascunho.salvando ? "Salvando…" : "Salvar transportadora"}
          </span>
        </button>
      </div>
    </>
  );

  return (
    <div>
      <div className="flex min-h-11 items-center gap-2">
        <button
          type="button"
          ref={abridorRef}
          aria-expanded={aberto}
          aria-label={nomeDoProvedor(provider)}
          onClick={() => {
            setAbertura((anterior) => anterior + 1);
            setAberto(true);
          }}
          className="flex min-h-11 min-w-0 flex-1 items-center gap-3 rounded-xl py-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-admin-gold"
        >
          {logo ?? <LogoDoProvedor provider={provider} />}
          <span className="min-w-0 flex-1 break-words">
            <span className="block text-sm font-bold text-zinc-100">
              {nomeDoProvedor(provider)}
            </span>
            <span className="block text-xs text-zinc-400">{estado}</span>
          </span>
          <ChevronDown
            aria-hidden="true"
            className="size-4 shrink-0 -rotate-90 text-[hsl(var(--admin-text-soft))]"
          />
        </button>
        <Chave
          rotulo={`Ligar ${nomeDoProvedor(provider)}`}
          ligada={escolhido}
          desabilitado={desabilitado || (!podeLigar && !escolhido)}
          onToggle={onAlternarLigado}
        />
      </div>
      <FolhaDoPainel
        aberta={aberto}
        onFechar={fecharFolha}
        titulo={nomeDoProvedor(provider)}
        icone={Truck}
      >
        <fieldset
          disabled={desabilitado}
          className="min-w-0 space-y-3 disabled:opacity-50"
        >
          <p className="text-xs text-zinc-400">{resumo.estado}</p>
          {faltaChaveDesteAmbiente && (
            <p role="status" className="text-xs text-amber-300">
              A chave {rascunhoDeOutroAmbiente ? "digitada" : "salva"} é de{" "}
              {sandboxAtual ? "produção" : "teste"}. Cole uma chave de{" "}
              {sandboxAtual ? "teste" : "produção"} ou volte ao ambiente
              anterior.
            </p>
          )}
          {salvo?.precisa_salvar_de_novo && (
            <p className="flex items-start gap-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-2 text-[11px] font-semibold leading-snug text-amber-300">
              <AlertCircle className="mt-px size-3.5 shrink-0" />
              <span>
                A configuração deste provedor precisa ser salva de novo — outro
                aparelho pode ter gravado uma versão mais antiga.
              </span>
            </p>
          )}

          <GuiaDaChaveDoProvedor
            key={abertura}
            provider={provider}
            modoTeste={sandboxAtual}
            controlesDeAmbiente={controlesDeAmbiente}
            credenciais={credenciais}
            cotacao={cotacao}
            servicos={servicos}
          />
        </fieldset>
      </FolhaDoPainel>
    </div>
  );
}

// Slug do logo oficial de cada provedor (public/logos/provedores/, fontes em
// public/logos/FONTES.md). O nome segue no texto do cabeçalho: o logo é
// decorativo (alt vazio) — o leitor de tela não lê o nome duas vezes.
const SLUG_DO_LOGO_DO_PROVEDOR: ReadonlyMap<ProvedorFrete, string> = new Map([
  ["melhor_envio", "melhor-envio"],
  ["superfrete", "superfrete"],
  ["frenet", "frenet"],
]);

function LogoDoProvedor({ provider }: { readonly provider: ProvedorFrete }) {
  const slug = SLUG_DO_LOGO_DO_PROVEDOR.get(provider);
  const caminho = slug ? logoDoAgregador(slug) : undefined;
  const [falhou, setFalhou] = useState(false);
  if (!caminho || falhou) {
    // Sem logo (ou falhou ao carregar): as iniciais, decorativas.
    return (
      <span
        data-slot="logo-provedor"
        aria-hidden="true"
        className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-white/5 text-[11px] font-black uppercase text-[hsl(var(--admin-text-soft))]"
      >
        {nomeDoProvedor(provider).slice(0, 2)}
      </span>
    );
  }
  return (
    <span
      data-slot="logo-provedor"
      className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-white p-1"
    >
      <img
        src={caminho}
        alt=""
        width={24}
        height={24}
        loading="lazy"
        decoding="async"
        className="size-full object-contain"
        onError={() => setFalhou(true)}
      />
    </span>
  );
}

// "Transportadora — Serviço" no mesmo texto da lista da conta (sem o logo),
// para o resultado do "Testar" não dizer só "Standard" sem a J&T/Frenet.
function nomeCompletoDoServico(item: ServicoDoProvedor): string {
  const marca = marcaDoFrete({
    transportadora: item.transportadora,
    servico: item.servico,
  });
  const nome = marca.transportadora?.nome ?? item.transportadora;
  const servicoLimpo = marca.servico ?? item.servico;
  return servicoLimpo ? `${nome} — ${servicoLimpo}` : nome;
}

// Serviço na lista do provedor com o NOME NORMALIZADO (pedido do dono,
// 23/09/2026: "JeT — Standard", "Jadlog — Jadlog Package", ".Package") e o
// logo oficial da transportadora. Só exibição: o `codigo` salvo é o mesmo.
function RotuloDoServico({
  transportadora,
  servico,
}: {
  readonly transportadora: string;
  readonly servico: string;
}) {
  const marca = marcaDoFrete({ transportadora, servico });
  const nome = marca.transportadora?.nome ?? transportadora;
  const servicoLimpo = marca.servico ?? servico;
  return (
    <span className="flex min-w-0 items-center gap-2">
      <LogoDaTransportadora
        slug={marca.transportadora?.slug ?? null}
        nome={nome}
        tamanho={22}
        className="w-10"
      />
      <span className="min-w-0 text-zinc-200">
        {servicoLimpo ? `${nome} — ${servicoLimpo}` : nome}
      </span>
    </span>
  );
}
