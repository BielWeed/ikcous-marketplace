import { TelaDeVerificacaoFalhou } from "@/components/layouts/TelaDeVerificacaoFalhou";
import { aoVoltarAAba } from "@/lib/atualizar-ao-voltar-a-aba";
import { esquecerCofreDeQuemSaiu } from "@/lib/cofre-de-quem-saiu";
import {
  aguardarComPrazo,
  erroDeConsultaSemResposta,
} from "@/lib/prazo-da-requisicao";
import { supabase } from "@/lib/supabase";
import { limparCachesDeAdmin } from "@/utils/admin_cache";
import React from "react";
import { toast } from "sonner";

/**
 * Portão do painel — confirma com o servidor antes de carregar o pacote do
 * admin.
 *
 * ── Por que isto saiu de dentro do `React.lazy` (achado 1 da auditoria de
 *    26/08/2026) ────────────────────────────────────────────────────────────
 *
 * Antes, a chamada `is_admin` morava dentro do carregador do `React.lazy` em
 * `App.tsx`, e o teste era `if (error || !data)`. Isso juntava duas coisas que
 * não são a mesma:
 *
 *   - o servidor RESPONDEU que a pessoa não é admin  → veredito, expulsa
 *   - o servidor NÃO RESPONDEU                        → não se sabe de nada
 *
 * Os dois caminhos faziam `window.location.href = "/"`. Um engasgo de rede de
 * um segundo despejava o lojista na loja com a página recarregando do zero, e
 * o aviso nem chegava a aparecer — o `import("sonner")` era assíncrono e a
 * navegação, síncrona logo abaixo, corria na frente.
 *
 * E havia um beco sem saída: `React.lazy` MEMORIZA o que o carregador resolve.
 * Uma vez resolvido como "não autorizado", ficava assim para sempre naquela
 * instância. Se a navegação fosse cancelada — o `beforeunload` de `App.tsx`
 * pergunta "quer mesmo sair?" quando há alteração não salva, e a pessoa pode
 * clicar em ficar — todo o painel virava um "Verificando permissões..." eterno,
 * sem saída a não ser F5 na mão.
 *
 * A lição já estava aplicada no vizinho `AdminAccessDenied` (`App.tsx`), que o
 * #123 consertou justamente para não tratar `adminStatus === "unknown"` como
 * "não é admin". Uma porta foi trancada e a outra ficou escancarada; aqui a
 * segunda fecha.
 *
 * O portão continua sendo portão: quem não é admin não monta o pacote do
 * painel, e o veredito continua vindo do servidor a cada montagem.
 */

const AdminAreaBundle = React.lazy(() =>
  import("@/components/layouts/AdminArea").then((m) => ({
    default: m.AdminArea,
  })),
);

type PropsDaArea = React.ComponentProps<typeof AdminAreaBundle>;

export interface AdminAreaGateProps extends PropsDaArea {
  /**
   * O que mostrar enquanto o portão verifica. Vem de `App.tsx` de propósito,
   * para o visual de carregamento continuar sendo o mesmo `AdminRouteLoading`
   * do resto das rotas do admin em vez de uma cópia divergente aqui dentro.
   */
  readonly fallback: React.ReactNode;
}

// Mesmo prazo do login (`PRAZO_DA_AUTENTICACAO_MS`, 15 s): a pergunta é uma
// consulta barata, e mais que isso é rede pendurada, não servidor lento.
const PRAZO_DA_VERIFICACAO_DE_ADMIN_MS = 15_000;

async function cargoFoiRevogado(): Promise<boolean> {
  try {
    const { data, error } = await aguardarComPrazo(
      Promise.resolve(supabase.rpc("rls_admin_atual")),
      PRAZO_DA_VERIFICACAO_DE_ADMIN_MS,
      () => erroDeConsultaSemResposta(),
    );
    return !error && data === false;
  } catch {
    // Estouro do prazo ou falta de rede não são um veredito.
    return false;
  }
}

type EstadoDoPortao = "verificando" | "liberado" | "negado" | "falhou";

export function AdminAreaGate({ fallback, ...props }: AdminAreaGateProps) {
  const {
    onNavigate,
    setIsAdminDirty,
    setPublicacaoDeProdutoEmAndamento,
    setRascunhoDePedidoPendente,
  } = props;
  const [estado, setEstado] = React.useState<EstadoDoPortao>("verificando");
  const [tentativa, setTentativa] = React.useState(0);
  // Mantém referência atualizada dos setters sem re-disparar o efeito de
  // expulsão caso o pai passe callbacks novos entre renders.
  const limparTravasDeSaidaRef = React.useRef(() => {});
  React.useLayoutEffect(() => {
    limparTravasDeSaidaRef.current = () => {
      setIsAdminDirty(false);
      setPublicacaoDeProdutoEmAndamento?.(false);
      setRascunhoDePedidoPendente?.(false);
    };
  });

  React.useEffect(() => {
    let vivo = true;
    setEstado("verificando");

    (async () => {
      try {
        // Rede que conecta e não responde: sem prazo, a pergunta ficava
        // pendurada e a tela em "Verificando permissões..." sem saída. O prazo
        // estourado cai no `catch` abaixo -> "falhou" (tela com "Tentar de novo"
        // e "Voltar à loja"). É "não respondeu", nunca "pode entrar": o portão
        // segue fechado, e a resposta que chegar depois é descartada pelo
        // `Promise.race`.
        const { data, error } = await aguardarComPrazo(
          // `rpc` devolve um construtor "thenable", não uma Promise.
          Promise.resolve(supabase.rpc("is_admin")),
          PRAZO_DA_VERIFICACAO_DE_ADMIN_MS,
          () => erroDeConsultaSemResposta(),
        );
        if (!vivo) return;
        if (error) {
          // NÃO é veredito. O servidor não respondeu — quem decide aqui é o
          // ramo "falhou", que oferece saída em vez de expulsar.
          console.error("[AdminAreaGate] is_admin não respondeu:", error);
          setEstado("falhou");
          return;
        }
        // A porta antiga continua exigindo um sim. A consulta do cargo atual
        // só veta com um não explícito, mesmo se o token ainda disser admin.
        const revogado = data ? await cargoFoiRevogado() : false;
        if (!vivo) return;
        if (data && !revogado) {
          setEstado("liberado");
          return;
        }
        // Limpa os caches em memória do painel; só esquece o cofre local de
        // lojista quando houve revogação real do cargo (no `data === false`
        // inicial de cliente comum, preserva o catálogo público offline).
        limparCachesDeAdmin();
        if (revogado) {
          esquecerCofreDeQuemSaiu(true);
        }
        setEstado("negado");
      } catch (err) {
        if (!vivo) return;
        console.error("[AdminAreaGate] Admin verification error:", err);
        setEstado("falhou");
      }
    })();

    return () => {
      vivo = false;
    };
  }, [tentativa]);

  React.useEffect(() => {
    if (estado !== "liberado") return;

    let vivo = true;
    const parar = aoVoltarAAba(async () => {
      const revogado = await cargoFoiRevogado();
      if (!vivo || !revogado) return;
      limparCachesDeAdmin();
      esquecerCofreDeQuemSaiu(true);
      setEstado("negado");
    });
    return () => {
      vivo = false;
      parar();
    };
  }, [estado]);

  React.useEffect(() => {
    if (estado !== "negado") return;
    // Navegação do próprio app, não `window.location.href`: sem recarregar a
    // página, o aviso tem tempo de aparecer e nada em andamento é perdido.
    // Limpa travas de formulário sujo ANTES da navegação com bypass para que
    // `App.tsx` não fique com `isAdminDirty === true` preso na vitrine.
    toast.error("Acesso restrito a administradores.");
    limparTravasDeSaidaRef.current();
    onNavigate("home", undefined, true);
  }, [estado, onNavigate]);

  if (estado === "liberado") {
    return (
      <React.Suspense fallback={fallback}>
        <AdminAreaBundle {...props} />
      </React.Suspense>
    );
  }

  if (estado === "falhou") {
    return (
      <TelaDeVerificacaoFalhou
        onTentarDeNovo={() => setTentativa((t) => t + 1)}
        onVoltar={() => {
          limparTravasDeSaidaRef.current();
          onNavigate("home", undefined, true);
        }}
      />
    );
  }

  // "verificando" e "negado" (enquanto a navegação acontece) mostram o mesmo
  // carregamento — em nenhum dos dois o pacote do painel é montado.
  return <>{fallback}</>;
}
