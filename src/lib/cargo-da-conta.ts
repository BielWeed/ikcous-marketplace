// Mudar o cargo de uma conta (cliente <-> administrador) pelo painel.
//
// Quem decide é o BANCO: a função `definir_cargo(p_user_id, p_cargo)` só
// aceita 'admin' ou 'customer', só deixa o "dono da loja" chamar e recusa os
// demais com mensagem em português (42501 sem permissão, 22023 cargo inválido,
// P0002 pessoa inexistente). A tela só chama e traduz o que o banco devolve —
// nunca decide quem pode (esconder o botão é conforto, não segurança).
import {
  CODIGO_CONSULTA_SEM_RESPOSTA,
  aguardarComPrazo,
  ehConsultaSemResposta,
  erroDeConsultaSemResposta,
} from "@/lib/prazo-da-requisicao";
import { supabase } from "@/lib/supabase";

export type CargoDaConta = "admin" | "customer";

export type ResultadoDoCargo =
  | { readonly ok: true; readonly para: CargoDaConta; readonly mudou: boolean }
  | {
      readonly ok: false;
      readonly mensagem: string;
      readonly codigo: string | null;
    };

export const MENSAGEM_FUNCAO_INATIVA =
  "Esta função ainda não está ativa nesta loja.";
export const MENSAGEM_SEM_REDE =
  "Sem conexão com a internet. Confira a rede e tente de novo.";
export const MENSAGEM_DONO_INCOMPLETO =
  "O cadastro do dono da loja está incompleto. Fale com o suporte para acertar.";
const MENSAGEM_GENERICA =
  "Não foi possível mudar o acesso agora. Tente de novo em instantes.";
// Rede que conecta e não responde. É PERMISSÃO: estourar o prazo não prova que
// nada mudou (o banco pode ter gravado depois que a tela desistiu de esperar),
// então a frase manda conferir a lista e NUNCA diz que "não foi feito".
export const MENSAGEM_CARGO_SEM_RESPOSTA =
  "Sem resposta da rede. Confira se o acesso mudou na lista antes de tentar de novo.";

// Mesmo prazo do PIX (20 s): é uma gravação, e o servidor numa rede lenta mas
// viva ainda responde dentro dele. O prazo limita só a ESPERA DA TELA; a
// resposta que chegar depois é descartada (sem toast de sucesso nem de erro).
const PRAZO_DO_CARGO_MS = 20_000;

// Copiada de `mensagemDoErro` (src/lib/devolucao.ts): importar aquele módulo
// só por esta expressão puxaria a tela de devolução inteira para o cartão.
const RE_REDE =
  /failed to fetch|networkerror|network request failed|load failed/i;
const RE_ERRO_TECNICO =
  /jwt|pgrst|does not exist|permission denied|invalid input|violates|syntax|constraint|admin ou customer/i;
// `definir_cargo` só gera frases próprias em português com estes códigos;
// qualquer outro erro do banco (ex.: 40P01 deadlock) vira a frase genérica.
const CODIGOS_MENSAGEM_DO_SERVIDOR = new Set(["42501", "P0002", "22023"]);

// O cliente do Supabase ainda não conhece esta função nos tipos gerados
// (src/types/database.types.ts é gerado e compartilhado): tipo mínimo local.
interface ClienteComRpc {
  rpc(
    funcao: "definir_cargo",
    argumentos: { p_user_id: string; p_cargo: CargoDaConta },
  ): PromiseLike<{ data: unknown; error: unknown }>;
}

function texto(valor: unknown): string {
  return typeof valor === "string" ? valor.trim() : "";
}

function campo(objeto: unknown, nome: string): unknown {
  return objeto && typeof objeto === "object"
    ? Object.getOwnPropertyDescriptor(objeto, nome)?.value
    : undefined;
}

/** Traduz o erro do banco/rede na frase que o leigo lê. */
function falha(erro: unknown): ResultadoDoCargo {
  const codigo = texto(campo(erro, "code")) || null;
  const mensagem =
    texto(campo(erro, "message")) ||
    (erro instanceof Error ? erro.message.trim() : "");

  if (ehConsultaSemResposta(erro)) {
    return {
      ok: false,
      codigo: CODIGO_CONSULTA_SEM_RESPOSTA,
      mensagem: MENSAGEM_CARGO_SEM_RESPOSTA,
    };
  }
  if (codigo === "57014" && /statement timeout/i.test(mensagem)) {
    console.error("Tempo esgotado ao mudar o acesso:", codigo);
    return {
      ok: false,
      codigo,
      mensagem:
        "A mudança de acesso demorou demais. Tente de novo em instantes.",
    };
  }
  if (codigo === "PGRST202") {
    return { ok: false, codigo, mensagem: MENSAGEM_FUNCAO_INATIVA };
  }
  if (RE_REDE.test(mensagem)) {
    return { ok: false, codigo, mensagem: MENSAGEM_SEM_REDE };
  }
  // O dono não está como administrador nas duas fontes (auth.users e
  // profiles): o texto do banco cita tabela, e isso não é para o lojista.
  if (codigo === "42501" && /duas fontes/i.test(mensagem)) {
    return { ok: false, codigo, mensagem: MENSAGEM_DONO_INCOMPLETO };
  }
  return {
    ok: false,
    codigo,
    mensagem:
      !mensagem ||
      !codigo ||
      !CODIGOS_MENSAGEM_DO_SERVIDOR.has(codigo) ||
      RE_ERRO_TECNICO.test(mensagem)
        ? MENSAGEM_GENERICA
        : mensagem,
  };
}

/**
 * Chama `definir_cargo`. Nunca lança: falha de rede, função ausente na loja e
 * recusa do banco voltam como `{ ok: false, mensagem }` pronta para o toast.
 * Sem resposta em 20 s volta `codigo: CODIGO_CONSULTA_SEM_RESPOSTA` (o banco
 * pode ter gravado: quem chama relê a lista).
 */
export async function definirCargo(
  userId: string,
  cargo: CargoDaConta,
): Promise<ResultadoDoCargo> {
  try {
    const { data, error } = await aguardarComPrazo(
      // `rpc` devolve um construtor "thenable", não uma Promise.
      Promise.resolve(
        (supabase as unknown as ClienteComRpc).rpc("definir_cargo", {
          p_user_id: userId,
          p_cargo: cargo,
        }),
      ),
      PRAZO_DO_CARGO_MS,
      () => erroDeConsultaSemResposta(MENSAGEM_CARGO_SEM_RESPOSTA),
    );
    if (error) return falha(error);
    const para = campo(data, "para");
    const mudou = campo(data, "mudou");
    return {
      ok: true,
      para: para === "admin" || para === "customer" ? para : cargo,
      mudou: typeof mudou === "boolean" ? mudou : true,
    };
  } catch (erro) {
    return falha(erro);
  }
}

/**
 * O toast de sucesso. Sem gênero ("administrador" vale para qualquer pessoa).
 * Promoção: a sessão que a pessoa já tem aberta pode guardar a resposta
 * antiga, então pedimos para sair e entrar. Remoção: a leitura do cargo vem do
 * token de acesso, que dura até cerca de 1 hora — nunca prometemos "na hora".
 */
export function textoDoSucesso(nome: string, para: CargoDaConta): string {
  const quem = nome.trim() || "Esta pessoa";
  return para === "admin"
    ? `${quem} agora é administrador. Peça para essa pessoa sair e entrar de novo no app.`
    : `${quem} voltou a ser cliente. O acesso ao painel pode levar até cerca de 1 hora para acabar por completo.`;
}
