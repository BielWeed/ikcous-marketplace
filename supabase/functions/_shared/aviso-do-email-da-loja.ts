// @ts-nocheck
// ============================================================================
// Aviso à lojista quando o Gmail da loja quebra (02/12/2026)
//
// O DEFEITO: quando a senha de app é revogada, a senha do Google é trocada ou a cota diária
// estoura, `registrarSaudeDoEnvio` (email-da-loja.ts) só GRAVA a falha; só a tela de Ajustes e o cartão
// do Início a liam. A lojista só descobria se abrisse o Início, e a cliente ficava sem comprovante.
// Esta peça lê a saúde a cada rodada da reconciliação e manda UM push por dia e por motivo.
//
// O MESMO mecanismo do aviso da chave do Mercado Pago (`checagem-da-chave-mp.ts`): `avisarAdminUmaVez`
// com `exigirReserva` (reserva atômica `reservar_aviso_ao_lojista`; falha da reserva NÃO avisa no escuro,
// senão "um por dia" viraria "um por rodada") e o dia de Brasília na chave.
//
// ESTADO — o que isto assume e garante:
//   * SÓ LÊ: nenhuma escrita em app_settings, nenhuma migration, nenhuma RPC nova (só as três de aviso,
//     que já existem). Sem rede: o push vai pelo `enviarPushContado` que a rodada já tem;
//   * motivos que avisam: os QUATRO que a lojista resolve ou precisa saber (`senha_errada`,
//     `precisa_senha_de_app`, `acesso_bloqueado`, `limite_diario`). `sem_conexao` e `recusado` são
//     tropeço passageiro do servidor/Google; motivo desconhecido nunca avisa (lista fechada, abaixo);
//   * "recente" = a última falha tem no máximo 24 h (a janela que o módulo já usa para tentativas e
//     para a cota do dia). A falha só some da saúde no próximo envio que der certo; sem envio, ela
//     fica, e a 24 h deixa de avisar sozinha. Data ilegível ou no futuro (> 5 min) = não avisa;
//   * idempotência: reler a mesma falha na rodada seguinte do mesmo dia devolve 'enviado' pela
//     reserva e não avisa; push que não chegou a ninguém LIBERA a reserva e a próxima rodada tenta
//     de novo. Cruzou a meia-noite de Brasília com a falha ainda sem conserto = um lembrete novo
//     (chave nova), no máximo dois por falha (24 h), um por motivo e dia;
//   * a origem da falha ("painel" ou "ambiente") não filtra: o remetente que falhou é o que o cliente
//     usou, e a lojista resolve cadastrando/trocando o Gmail dela na mesma tela;
//   * NUNCA lança e NUNCA passa do teto: leitura com erro, saúde ilegível, reserva fora do ar, push
//     que falha/lança/trava = nada acontece e a rodada responde igual. O texto é fixo: nenhum e-mail,
//     senha ou dado de cliente.
// ============================================================================
import { avisarAdminUmaVez, type Aviso } from "./aviso-ao-lojista.ts";
import { lerSaudeDoEnvio, type MotivoDaFalha } from "./email-da-loja.ts";
import { diaEmBrasilia } from "./checagem-da-chave-mp.ts";
import { comTempoLimite } from "./webpush.ts";

/** Leitura da saúde (até 3 s) + push (até 5 s): o que a rodada precisa ter de sobra. */
export const ORCAMENTO_DO_AVISO_DO_EMAIL_MS = 8_000;
/** A falha só vale como "recente" até esta idade. */
export const JANELA_DA_FALHA_RECENTE_MS = 24 * 3_600_000;
/** Relógio torto entre quem gravou e quem lê: até isto no futuro ainda conta. */
const TOLERANCIA_DO_FUTURO_MS = 5 * 60_000;

const ONDE = "Ajustes > Minha loja > E-mail da loja";

/** Texto fixo por motivo: o que aconteceu e o que a lojista faz. Chave = a lista FECHADA dos que avisam. */
export const AVISO_POR_MOTIVO: ReadonlyMap<string, Aviso> = new Map<string, Aviso>([
  ["senha_errada", {
    title: "E-mail da loja parou de enviar",
    body:
      `O Google recusou a senha do e-mail da sua loja, e seus clientes podem estar sem receber o e-mail do pedido. Abra ${ONDE} e cole uma senha de app nova (se você trocou a senha do Gmail há pouco, o Google cancela as senhas de app).`,
    url: "/admin-settings?id=email",
  }],
  ["precisa_senha_de_app", {
    title: "E-mail da loja parou de enviar",
    body:
      `O e-mail da sua loja está com a senha normal do Gmail, e o Google só aceita senha de app; seus clientes podem estar sem receber o e-mail do pedido. Abra ${ONDE}, crie uma senha de app de 16 letras e cole ela.`,
    url: "/admin-settings?id=email",
  }],
  ["acesso_bloqueado", {
    title: "E-mail da loja parou de enviar",
    body:
      `O Google bloqueou o envio de e-mails da sua loja, e seus clientes podem estar sem receber o e-mail do pedido. Abra o Gmail da loja, toque em «Fui eu» no alerta de segurança e depois confira em ${ONDE}.`,
    url: "/admin-settings?id=email",
  }],
  ["limite_diario", {
    title: "E-mail da loja chegou ao limite do dia",
    body:
      `O Gmail da sua loja chegou ao limite de envios de hoje, e alguns clientes podem ficar sem o e-mail do pedido. Volta ao normal em até 24 horas; para acompanhar, abra ${ONDE}.`,
    url: "/admin-settings?id=email",
  }],
]);

export type DepsDoAvisoDoEmailDaLoja = {
  /** Desliga o aviso (teste de uma rodada que não é sobre ele). */
  desligado?: boolean;
  /** Relógio em milissegundos de calendário (o da rodada pode ser relativo). */
  agora?: () => number;
  /** Teto do passo inteiro (o teste o encurta). */
  orcamentoMs?: number;
};

type Supabase = any;

/** O motivo que avisa, ou null: lista fechada, nunca por `in` (herdaria `toString` & cia.). */
function motivoQueAvisa(codigo: unknown): MotivoDaFalha | null {
  return typeof codigo === "string" && AVISO_POR_MOTIVO.has(codigo) ? (codigo as MotivoDaFalha) : null;
}

function falhaEhRecente(ultimaFalhaEm: string | null, agoraMs: number): boolean {
  const ms = Date.parse(ultimaFalhaEm ?? "");
  if (!Number.isFinite(ms)) return false;
  const idade = agoraMs - ms;
  return idade >= -TOLERANCIA_DO_FUTURO_MS && idade <= JANELA_DA_FALHA_RECENTE_MS;
}

/**
 * Lê a saúde do envio e, se o Gmail da loja quebrou há pouco por um motivo da lista, avisa a lojista
 * (push aos admins) no máximo uma vez por dia e por motivo. Nunca lança.
 */
export async function avisarSeOEmailDaLojaQuebrou(args: {
  supabase: Supabase;
  enviarPushContado: (a: { supabase: Supabase; aviso: Aviso }) => Promise<number>;
  deps?: DepsDoAvisoDoEmailDaLoja;
  rotulo?: string;
}): Promise<void> {
  const deps = args.deps ?? {};
  if (deps.desligado) return;
  const rotulo = args.rotulo ?? "reconciliar-pagamentos";
  try {
    const terminou = await comTempoLimite(
      (async () => {
        const saude = await lerSaudeDoEnvio(args.supabase);
        const motivo = motivoQueAvisa(saude.codigo_falha);
        if (!motivo) return true;
        const agoraMs = (deps.agora ?? Date.now)();
        if (!falhaEhRecente(saude.ultima_falha_em, agoraMs)) return true;
        console.warn(`${rotulo}: o e-mail da loja falhou há pouco (motivo: ${motivo}) — avisando a lojista`);
        await avisarAdminUmaVez({
          supabase: args.supabase,
          enviarPushContado: args.enviarPushContado,
          chave: `email_da_loja:${motivo}:${diaEmBrasilia(agoraMs)}`,
          aviso: AVISO_POR_MOTIVO.get(motivo),
          // Falha da reserva NÃO avisa no escuro: senão o "um por dia" viraria "um por rodada".
          exigirReserva: true,
          rotulo,
        });
        return true;
      })(),
      deps.orcamentoMs ?? ORCAMENTO_DO_AVISO_DO_EMAIL_MS,
    );
    if (terminou === undefined) console.warn(`${rotulo}: prazo do aviso do e-mail da loja esgotado`);
  } catch {
    // Só uma palavra fixa: o aviso é auxiliar e não pode virar outra falha (nem logar texto do banco).
    console.error(`${rotulo}: aviso do e-mail da loja falhou (não fatal)`);
  }
}
