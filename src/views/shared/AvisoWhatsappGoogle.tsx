import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { modoManutencao } from "@/config/configuracaoDaLoja";
import { useAlturaDoTeclado } from "@/hooks/useAlturaDoTeclado";
import { useHaCamadaAberta } from "@/hooks/useHaCamadaAberta";
import {
  MENSAGEM_TELEFONE_ESTRANGEIRO,
  celularBrasileiroCompleto,
  mascaraTelefoneDoCadastro,
  mensagemDeWhatsappIncompleto,
  telefoneEstrangeiroNaEntrada,
} from "@/lib/telefone-br";
import {
  type CSSProperties,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

interface Props {
  user: { id: string; identities?: { provider: string }[] } | null;
  profile: { id?: string; role?: string; whatsapp?: string | null } | null;
  habilitado: boolean;
  checkout?: boolean;
  updateProfile: (
    updates: { whatsapp: string },
    opcoes: { silencioso: boolean; contaEsperada: string },
  ) => Promise<boolean>;
}

const dispensadosNaPagina = new Set<string>();
const chave = (id: string) => `ikcous_google_whatsapp_v1:${id}`;

function jaDispensou(id: string): boolean {
  if (dispensadosNaPagina.has(id)) return true;
  try {
    return localStorage.getItem(chave(id)) === "1";
  } catch {
    return false;
  }
}

const caminhoNoServidor = () => "";
const caminhoAtual = () =>
  typeof location === "undefined" ? "" : location.pathname;
const ROTAS_OCULTAS = new Set([
  "/checkout",
  "/cart",
  "/product-detail",
  "/about-store",
  "/address-form",
  "/account-settings",
  "/order-details",
]);
const ehRotaOculta = (caminho: string) =>
  ROTAS_OCULTAS.has(caminho.replace(/\/+$/, "").toLowerCase());

const ouvintesDeVisibilidade = new Set<() => void>();
let avisosVisiveis = 0;

function notificarVisibilidadeDoAviso() {
  for (const ouvinte of ouvintesDeVisibilidade) ouvinte();
}

function assinarVisibilidadeDoAviso(ouvinte: () => void): () => void {
  ouvintesDeVisibilidade.add(ouvinte);
  return () => {
    ouvintesDeVisibilidade.delete(ouvinte);
  };
}

const avisoVisivelAgora = () => avisosVisiveis > 0;
const avisoVisivelNoServidor = () => false;

/** Informa se o pedido de WhatsApp (login com Google) está na tela agora. */
export function useAvisoWhatsappGoogleVisivel(): boolean {
  return useSyncExternalStore(
    assinarVisibilidadeDoAviso,
    avisoVisivelAgora,
    avisoVisivelNoServidor,
  );
}

const ouvintesDeRota = new Set<() => void>();
let desinstalarObservadorDeRota: (() => void) | null = null;

function notificarMudancaDeRota() {
  for (const ouvinte of ouvintesDeRota) ouvinte();
}

function instalarObservadorDeRota() {
  if (typeof window === "undefined" || desinstalarObservadorDeRota) return;
  const historico = window.history;
  const pushProprio = Object.prototype.hasOwnProperty.call(
    historico,
    "pushState",
  );
  const replaceProprio = Object.prototype.hasOwnProperty.call(
    historico,
    "replaceState",
  );
  const pushOriginal = historico.pushState;
  const replaceOriginal = historico.replaceState;

  const envolver = (original: History["pushState"]): History["pushState"] =>
    function (this: History, ...args) {
      const antes = caminhoAtual();
      original.apply(this, args);
      if (caminhoAtual() !== antes) notificarMudancaDeRota();
    };

  const pushEnvolvido = envolver(pushOriginal);
  const replaceEnvolvido = envolver(replaceOriginal);

  try {
    historico.pushState = pushEnvolvido;
    historico.replaceState = replaceEnvolvido;
  } catch {
    /* segue ouvindo popstate se history for somente leitura */
  }

  window.addEventListener("popstate", notificarMudancaDeRota);

  desinstalarObservadorDeRota = () => {
    window.removeEventListener("popstate", notificarMudancaDeRota);
    try {
      if (historico.pushState === pushEnvolvido) {
        if (pushProprio) historico.pushState = pushOriginal;
        else Reflect.deleteProperty(historico, "pushState");
      }
      if (historico.replaceState === replaceEnvolvido) {
        if (replaceProprio) historico.replaceState = replaceOriginal;
        else Reflect.deleteProperty(historico, "replaceState");
      }
    } catch {
      /* ignora se history ficou somente leitura */
    }
    desinstalarObservadorDeRota = null;
  };
}

function assinarCaminho(ouvinte: () => void): () => void {
  ouvintesDeRota.add(ouvinte);
  instalarObservadorDeRota();
  return () => {
    ouvintesDeRota.delete(ouvinte);
    if (ouvintesDeRota.size === 0) desinstalarObservadorDeRota?.();
  };
}

const assinaturaInativa = () => () => {};

/** Montado com key=user.id: campo e resposta pendente nunca atravessam contas. */
export function AvisoWhatsappGoogle({
  user,
  profile,
  habilitado,
  checkout,
  updateProfile,
}: Props) {
  const [dispensado, setDispensado] = useState(
    () => !!user && jaDispensou(user.id),
  );
  const [telefone, setTelefone] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);
  const emCurso = useRef(false);
  const elegivel =
    habilitado &&
    !modoManutencao() &&
    !checkout &&
    !!user &&
    !!profile &&
    profile.id === user.id &&
    profile.role === "customer" &&
    !profile.whatsapp?.trim() &&
    !!user.identities?.some((identidade) => identidade.provider === "google") &&
    !dispensado;
  // Mora no AuthProvider (acima do roteador AppContent): escuta a rota para
  // sumir em telas com barra de ação fixa ou compra em andamento, só enquanto
  // o aviso vale.
  const caminho = useSyncExternalStore(
    elegivel ? assinarCaminho : assinaturaInativa,
    caminhoAtual,
    caminhoNoServidor,
  );
  const haCamadaAberta = useHaCamadaAberta();
  const visivel =
    elegivel && !!user && !ehRotaOculta(caminho) && !haCamadaAberta;

  useEffect(() => {
    if (!visivel) return;
    avisosVisiveis += 1;
    notificarVisibilidadeDoAviso();
    return () => {
      avisosVisiveis = Math.max(0, avisosVisiveis - 1);
      notificarVisibilidadeDoAviso();
    };
  }, [visivel]);

  if (!visivel || !user) return null;

  const dispensar = () => {
    dispensadosNaPagina.add(user.id);
    try {
      localStorage.setItem(chave(user.id), "1");
    } catch {
      /* vale nesta página */
    }
    setDispensado(true);
  };
  const salvar = async () => {
    if (emCurso.current) return;
    if (!celularBrasileiroCompleto(telefone)) {
      setErro(mensagemDeWhatsappIncompleto(telefone));
      return;
    }
    emCurso.current = true;
    setSalvando(true);
    setErro(null);
    try {
      if (
        await updateProfile(
          { whatsapp: telefone },
          { silencioso: true, contaEsperada: user.id },
        )
      ) {
        dispensar();
      } else {
        setErro(
          "Não deu para confirmar o salvamento. Você pode conferir no perfil ou deixar para depois.",
        );
      }
    } catch {
      setErro(
        "Não deu para confirmar o salvamento. Você pode deixar para depois.",
      );
    } finally {
      emCurso.current = false;
      setSalvando(false);
    }
  };
  return (
    <CartaoAvisoWhatsappGoogle
      telefone={telefone}
      erro={erro}
      salvando={salvando}
      aoAlterarTelefone={(valor) => {
        if (telefoneEstrangeiroNaEntrada(valor)) {
          setErro(MENSAGEM_TELEFONE_ESTRANGEIRO);
          return;
        }
        setTelefone(mascaraTelefoneDoCadastro(valor, telefone));
        setErro(null);
      }}
      aoSalvar={salvar}
      aoDispensar={dispensar}
    />
  );
}

function CartaoAvisoWhatsappGoogle({
  telefone,
  erro,
  salvando,
  aoAlterarTelefone,
  aoSalvar,
  aoDispensar,
}: {
  readonly telefone: string;
  readonly erro: string | null;
  readonly salvando: boolean;
  readonly aoAlterarTelefone: (valor: string) => void;
  readonly aoSalvar: () => void;
  readonly aoDispensar: () => void;
}) {
  const { altura: alturaDoTeclado, alturaVisivel } = useAlturaDoTeclado();
  const estiloDoTeclado: CSSProperties | undefined =
    alturaDoTeclado > 0
      ? {
          bottom: `calc(${alturaDoTeclado}px + 1rem)`,
          maxHeight: `calc(${alturaVisivel}px - 2rem)`,
          overflowY: "auto",
        }
      : undefined;

  return (
    <section
      aria-labelledby="aviso-whatsapp-google-titulo"
      style={estiloDoTeclado}
      className="fixed inset-x-4 bottom-[var(--customer-pb,80px)] z-[125] mx-auto max-w-md space-y-3 rounded-3xl border border-zinc-200 bg-white p-5 text-zinc-900 shadow-xl"
    >
      <h2 id="aviso-whatsapp-google-titulo" className="text-base font-bold">
        Seu WhatsApp, para a loja avisar do pedido
      </h2>
      <label htmlFor="google-whatsapp" className="block text-sm">
        WhatsApp com DDD
      </label>
      <Input
        id="google-whatsapp"
        type="tel"
        inputMode="numeric"
        autoComplete="tel-national"
        value={telefone}
        aria-describedby={erro ? "google-whatsapp-erro" : undefined}
        aria-invalid={!!erro}
        onChange={(evento) => aoAlterarTelefone(evento.target.value)}
        className="h-12"
      />
      {erro && (
        <p
          id="google-whatsapp-erro"
          role="status"
          className="text-sm text-red-700"
        >
          {erro}
        </p>
      )}
      <div className="flex gap-3">
        <Button
          type="button"
          disabled={salvando}
          onClick={aoSalvar}
          className="h-12 flex-1"
        >
          {salvando ? "Salvando…" : "Salvar"}
        </Button>
        <Button
          type="button"
          variant="outline"
          onClick={aoDispensar}
          className="h-12 flex-1"
        >
          Agora não
        </Button>
      </div>
    </section>
  );
}
