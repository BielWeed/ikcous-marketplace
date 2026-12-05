// Descobre se quem está olhando o painel é o "dono da loja" — a única pessoa
// que o banco deixa mudar o cargo de alguém (`definir_cargo`).
//
// A fonte é a tabela `dono_da_loja` (no máximo UMA linha por banco). O banco só
// deixa ler essa linha ao dono e aos administradores atuais; para qualquer
// outra pessoa a leitura volta vazia. Por isso a regra aqui é simples e segura:
// qualquer dúvida (erro, tabela ausente, linha vazia, rede) = "não sou o dono"
// = a opção simplesmente não aparece. Sem lançar e sem toast. Esconder o botão
// é conforto: quem barra de verdade é o banco.
import { useAuth } from "@/hooks/useAuth";
import {
  aguardarComPrazo,
  erroDeConsultaSemResposta,
} from "@/lib/prazo-da-requisicao";
import { supabase } from "@/lib/supabase";
import {
  lerGeracaoDosCachesDeAdmin,
  registrarLimpadorDeCachesDeAdmin,
} from "@/utils/admin-cache-generation";
import { useEffect, useState } from "react";

export interface EstadoDoDono {
  /** O usuário logado é o dono da loja. */
  readonly souODono: boolean;
  /** A leitura ainda está em andamento (a opção não aparece enquanto isso). */
  readonly carregando: boolean;
  /** Id do dono, quando se sabe. */
  readonly donoId: string | null;
  /**
   * A leitura terminou SEM resposta de verdade (erro, tabela ausente ou negada,
   * rede, prazo estourado). Distingue "não consegui ler" de "a loja não tem dono
   * cadastrado" (tabela vazia, `donoId: null` com `leituraFalhou: false`): quem
   * TRAVA algo para quem não é o dono não pode destravar na dúvida.
   */
  readonly leituraFalhou: boolean;
}

// A tabela ainda não está em src/types/database.types.ts (gerado e
// compartilhado): tipo mínimo local do que esta leitura usa.
interface ClienteComDono {
  from(tabela: "dono_da_loja"): {
    select(colunas: "user_id"): {
      maybeSingle(): PromiseLike<{
        data: { user_id?: string } | null;
        error: { code?: string; status?: number } | null;
      }>;
    };
  };
}

// Recusas que não mudam sozinhas: tabela ausente nesta loja (PGRST205, 42P01,
// 404) ou leitura negada (42501). Essas valem para a sessão inteira; falha de
// rede NÃO é gravada, para a próxima abertura tentar de novo.
const CODIGOS_DEFINITIVOS = new Set(["PGRST205", "42P01", "42501"]);

// Rede que conecta e não responde: sem prazo, a leitura ficava pendurada (e a
// promessa guardada em `leituraEmVoo`), `carregando` nunca baixava e a opção de
// promover/remover não aparecia naquela sessão, sem aviso. 12 s, como as outras
// consultas baratas. Estourar é "sem dono e nada gravado" (cai no `catch`
// abaixo): a próxima abertura da folha lê de novo, e a resposta tardia é
// descartada.
const PRAZO_DA_LEITURA_DO_DONO_MS = 12_000;

interface DonoLido {
  readonly donoId: string | null;
  readonly falhou: boolean;
}

interface Leitura extends DonoLido {
  readonly uid: string;
  readonly geracao: number;
}

interface LeituraEmVoo {
  readonly uid: string;
  readonly geracao: number;
  readonly marca: symbol;
  readonly promessa: Promise<DonoLido>;
}

// Cache de módulo, guardado COM o id de quem leu e a geração da sessão: outra
// conta que entra na mesma aba nunca herda a resposta da anterior, e o logout
// (mesmo com a folha fechada) apaga tudo via `admin-cache-generation`.
let leituraFeita: Leitura | null = null;
let leituraEmVoo: LeituraEmVoo | null = null;

/** Esquece o que foi lido (logout / troca de conta / testes). */
export function limparDonoDaLoja(): void {
  leituraFeita = null;
  leituraEmVoo = null;
}

registrarLimpadorDeCachesDeAdmin(limparDonoDaLoja);

async function lerDono(
  uid: string,
  geracao: number,
  marca: symbol,
): Promise<DonoLido> {
  let donoId: string | null = null;
  let definitivo = false;
  // Só vira `false` quando o banco RESPONDEU sem erro (inclusive "tabela vazia").
  let falhou = true;
  try {
    const { data, error } = await aguardarComPrazo(
      // A consulta devolve um "thenable", não uma Promise.
      Promise.resolve(
        (supabase as unknown as ClienteComDono)
          .from("dono_da_loja")
          .select("user_id")
          .maybeSingle(),
      ),
      PRAZO_DA_LEITURA_DO_DONO_MS,
      () => erroDeConsultaSemResposta(),
    );
    if (error) {
      definitivo =
        (error.code !== undefined && CODIGOS_DEFINITIVOS.has(error.code)) ||
        error.status === 404;
    } else {
      donoId = typeof data?.user_id === "string" ? data.user_id : null;
      definitivo = true;
      falhou = false;
    }
  } catch {
    // Rede caiu, estourou o prazo, ou cliente sem a consulta: sem dono, e nada
    // gravado.
  }
  if (
    definitivo &&
    geracao === lerGeracaoDosCachesDeAdmin() &&
    leituraEmVoo?.marca === marca
  ) {
    leituraFeita = { uid, geracao, donoId, falhou };
  }
  return { donoId, falhou };
}

function carregarDono(uid: string): Promise<DonoLido> {
  const geracao = lerGeracaoDosCachesDeAdmin();
  if (leituraFeita?.uid === uid && leituraFeita.geracao === geracao) {
    return Promise.resolve({
      donoId: leituraFeita.donoId,
      falhou: leituraFeita.falhou,
    });
  }
  if (leituraEmVoo?.uid === uid && leituraEmVoo.geracao === geracao) {
    return leituraEmVoo.promessa;
  }
  const marca = Symbol("leitura-dono");
  const promessa = lerDono(uid, geracao, marca).finally(() => {
    if (leituraEmVoo?.marca === marca) leituraEmVoo = null;
  });
  leituraEmVoo = { uid, geracao, marca, promessa };
  return promessa;
}

// O que o efeito já resolveu, COM o id de quem era o usuário na hora. O estado
// devolvido a quem chama é sempre derivado no render contra o usuário de AGORA
// (abaixo): numa troca direta de conta (A dono -> B, sem logout) um render com
// o estado de A e o uid de B nunca vira "sou o dono".
interface Resolvido {
  readonly uid: string | null;
  readonly donoId: string | null;
  readonly falhou: boolean;
  readonly carregando: boolean;
}

function resolvidoInicial(uid: string | null): Resolvido {
  if (!uid) return { uid, donoId: null, falhou: false, carregando: false };
  if (
    leituraFeita?.uid === uid &&
    leituraFeita.geracao === lerGeracaoDosCachesDeAdmin()
  ) {
    return {
      uid,
      donoId: leituraFeita.donoId,
      falhou: leituraFeita.falhou,
      carregando: false,
    };
  }
  return { uid, donoId: null, falhou: false, carregando: true };
}

export function useDonoDaLoja(): EstadoDoDono {
  const uid = useAuth()?.user?.id ?? null;
  const [resolvido, setResolvido] = useState<Resolvido>(() =>
    resolvidoInicial(uid),
  );

  useEffect(() => {
    if (!uid) {
      // Saiu da conta: apaga o que a sessão anterior leu.
      limparDonoDaLoja();
      setResolvido({ uid, donoId: null, falhou: false, carregando: false });
      return;
    }
    const geracao = lerGeracaoDosCachesDeAdmin();
    if (leituraFeita?.uid === uid && leituraFeita.geracao === geracao) {
      setResolvido({
        uid,
        donoId: leituraFeita.donoId,
        falhou: leituraFeita.falhou,
        carregando: false,
      });
      return;
    }
    let vivo = true;
    setResolvido({ uid, donoId: null, falhou: false, carregando: true });
    carregarDono(uid).then(({ donoId, falhou }) => {
      if (vivo && geracao === lerGeracaoDosCachesDeAdmin()) {
        setResolvido({ uid, donoId, falhou, carregando: false });
      }
    });
    return () => {
      vivo = false;
    };
  }, [uid]);

  // Resolvido para OUTRO usuário (troca de conta ainda não processada pelo
  // efeito) vale como "carregando": nunca herda o dono da conta anterior.
  if (!uid) {
    return {
      souODono: false,
      carregando: false,
      donoId: null,
      leituraFalhou: false,
    };
  }
  if (resolvido.uid !== uid || resolvido.carregando) {
    return {
      souODono: false,
      carregando: true,
      donoId: null,
      leituraFalhou: false,
    };
  }
  return {
    souODono: resolvido.donoId !== null && resolvido.donoId === uid,
    carregando: false,
    donoId: resolvido.donoId,
    leituraFalhou: resolvido.falhou,
  };
}
