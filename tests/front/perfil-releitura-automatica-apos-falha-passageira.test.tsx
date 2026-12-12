// @vitest-environment jsdom
//
// Defeito medido: quando as leituras da conta falham por alguns segundos logo
// depois de entrar (rede oscilou ou servidor devolveu 401/5xx), o Perfil
// mostrava os três erros juntos (endereços, pedidos e WhatsApp) e não se
// recuperava sozinho quando a rede voltava.
//
// Render de verdade da ProfileView com os hooks reais `useAddresses` e
// `useOrders` sobre um servidor Supabase falso e relógio falso.
import type { Address, View } from "@/types";
import { act, useSyncExternalStore } from "react";
import { type Root, createRoot } from "react-dom/client";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

interface UsuarioFalso {
  id: string;
  email: string;
  user_metadata: Record<string, unknown>;
  created_at: string;
}

interface PerfilFalso {
  full_name: string;
  avatar_url: null;
  cover_url: null;
  whatsapp: string;
}

const {
  estadoServidor,
  autenticacao,
  notificarAuth,
  assinarAuth,
  lerVersaoAuth,
  fetchProfileEstavel,
  logoutEstavel,
  updateProfileEstavel,
  linhaEndereco,
  linhaPedido,
} = vi.hoisted(() => {
  const ouvintes = new Set<() => void>();
  const auth = {
    versao: 0,
    user: null as UsuarioFalso | null,
    session: null as { user: { id: string }; access_token: string } | null,
    profile: null as PerfilFalso | null,
  };
  const servidor = {
    falharEnderecos: false,
    falharPedidos: false,
    falharPerfil: false,
    requisicoes: {
      enderecos: [] as string[],
      pedidos: [] as string[],
      perfil: [] as string[],
    },
  };
  const notificar = () => {
    auth.versao += 1;
    for (const ouvir of ouvintes) ouvir();
  };
  const assinar = (ouvinte: () => void) => {
    ouvintes.add(ouvinte);
    return () => {
      ouvintes.delete(ouvinte);
    };
  };
  const lerVersao = () => auth.versao;
  const buscarPerfil = async (): Promise<boolean> => {
    const contaId = auth.user?.id;
    if (!contaId) return false;
    servidor.requisicoes.perfil.push(contaId);
    await Promise.resolve();
    if (auth.user?.id !== contaId) return false;
    if (servidor.falharPerfil) return false;
    auth.profile = {
      full_name: "Maria Cliente",
      avatar_url: null,
      cover_url: null,
      whatsapp: "34987654321",
    };
    notificar();
    return true;
  };
  const sair = async () => {};
  const atualizarPerfil = async () => true;
  const criarEndereco = (userId: string) => ({
    id: `end-${userId}`,
    user_id: userId,
    name: "Casa",
    recipient_name: "Maria Cliente",
    cep: "38500-000",
    street: `Rua das Flores (${userId})`,
    number: "123",
    complement: null,
    neighborhood: "Centro",
    city: "Monte Carmelo",
    state: "MG",
    reference: null,
    is_default: true,
  });
  const criarPedido = (userId: string) => ({
    id: `pedido-${userId}`,
    user_id: userId,
    status: "pending",
    total: 89.9,
    created_at: "2026-12-12T11:30:00.000Z",
    updated_at: "2026-12-12T11:30:00.000Z",
    customer_name: "Maria Cliente",
    customer_data: { name: "Maria Cliente", whatsapp: "34987654321" },
    items: [],
  });
  return {
    estadoServidor: servidor,
    autenticacao: auth,
    notificarAuth: notificar,
    assinarAuth: assinar,
    lerVersaoAuth: lerVersao,
    fetchProfileEstavel: buscarPerfil,
    logoutEstavel: sair,
    updateProfileEstavel: atualizarPerfil,
    linhaEndereco: criarEndereco,
    linhaPedido: criarPedido,
  };
});

vi.mock("@/lib/supabase", () => {
  function criarBuilder(tabela: string) {
    let userIdConsultado = "";
    const builder: Record<string, unknown> = {};
    builder.select = () => builder;
    builder.eq = (coluna: string, valor: unknown) => {
      if (coluna === "user_id" && typeof valor === "string") {
        userIdConsultado = valor;
      }
      return builder;
    };
    builder.order = () => builder;
    builder.range = () => builder;
    builder.limit = () => builder;
    builder.abortSignal = () => builder;
    // biome-ignore lint/suspicious/noThenProperty: mock do query builder thenable do Supabase
    builder.then = (
      resolve: (valor: unknown) => unknown,
      reject?: (erro: unknown) => unknown,
    ) => {
      if (tabela === "user_addresses") {
        estadoServidor.requisicoes.enderecos.push(userIdConsultado);
        const resposta = estadoServidor.falharEnderecos
          ? { data: null, error: { message: "Erro 503", status: 503 } }
          : { data: [linhaEndereco(userIdConsultado)], error: null };
        return Promise.resolve(resposta).then(resolve, reject);
      }
      if (tabela === "marketplace_orders") {
        estadoServidor.requisicoes.pedidos.push(userIdConsultado);
        const resposta = estadoServidor.falharPedidos
          ? { data: null, error: { message: "Erro 503", status: 503 } }
          : { data: [linhaPedido(userIdConsultado)], error: null };
        return Promise.resolve(resposta).then(resolve, reject);
      }
      return Promise.resolve({ data: [], error: null }).then(resolve, reject);
    };
    return builder;
  }

  return {
    CHAVE_PUBLICA_DO_SUPABASE: "chave-publica-teste",
    supabase: {
      from: (tabela: string) => criarBuilder(tabela),
      channel: () => {
        const canal: Record<string, unknown> = {};
        canal.on = () => canal;
        canal.subscribe = () => canal;
        return canal;
      },
      removeChannel: () => Promise.resolve(),
      rpc: () => Promise.resolve({ data: null, error: null }),
      auth: {
        getSession: async () => ({
          data: { session: autenticacao.session },
          error: null,
        }),
        onAuthStateChange: () => ({
          data: { subscription: { unsubscribe: () => {} } },
        }),
      },
    },
  };
});

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => {
    useSyncExternalStore(assinarAuth, lerVersaoAuth);
    return {
      session: autenticacao.session,
      user: autenticacao.user,
      profile: autenticacao.profile,
      fetchProfile: fetchProfileEstavel,
      logout: logoutEstavel,
      isAdmin: false,
      loading: false,
      updateProfile: updateProfileEstavel,
    };
  },
}));

vi.mock("@/hooks/useLeaderElection", () => ({
  useLeaderElection: () => ({ isLeader: true }),
}));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: {
      storeName: "Loja Teste",
      businessHours: "Seg-Sex: 8h às 19h",
      whatsappNumber: "34999999999",
    },
  }),
}));

vi.mock("sonner", () => ({
  toast: {
    error: () => {},
    success: () => {},
    info: () => {},
    warning: () => {},
  },
}));

vi.mock("@/components/ui/custom/AddressList", () => ({
  AddressList: ({ addresses }: { addresses: Address[] }) => (
    <div data-testid="lista-de-enderecos">
      {addresses.map((endereco) => (
        <p key={endereco.id}>{endereco.street}</p>
      ))}
    </div>
  ),
}));

vi.mock("@/components/ui/custom/OrderTimeline", () => ({
  OrderTimeline: () => null,
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

class ObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

let sequenciaDeConta = 0;
function proximaContaId() {
  sequenciaDeConta += 1;
  return `conta-teste-${sequenciaDeConta}`;
}

function definirConta(contaId: string | null) {
  if (!contaId) {
    autenticacao.user = null;
    autenticacao.session = null;
    autenticacao.profile = null;
  } else {
    autenticacao.user = {
      id: contaId,
      email: `${contaId}@exemplo.test`,
      user_metadata: { full_name: "Maria Cliente" },
      created_at: "2026-10-15T12:00:00Z",
    };
    autenticacao.session = {
      user: { id: contaId },
      access_token: `token-${contaId}`,
    };
    autenticacao.profile = null;
  }
  notificarAuth();
}

const ERRO_ENDERECOS = "Não conseguimos carregar seus endereços agora.";
const ERRO_PEDIDOS = "Não conseguimos carregar seus pedidos agora.";
const ERRO_WHATSAPP = "Não conseguimos confirmar seu WhatsApp";

describe("ProfileView — releitura automática após falha passageira", () => {
  let raiz: Root | null = null;
  let hospedeiro: HTMLDivElement;
  let contaInicial: string;
  const onNavigate = vi.fn<(view: View, id?: string) => void>();

  beforeAll(async () => {
    await import("@/views/customer/ProfileView");
  }, 60_000);

  beforeEach(() => {
    vi.useFakeTimers({
      toFake: [
        "setTimeout",
        "clearTimeout",
        "setInterval",
        "clearInterval",
        "Date",
      ],
    });
    vi.setSystemTime(new Date("2026-12-12T12:00:00Z"));
    vi.stubGlobal("ResizeObserver", ObserverStub);
    vi.stubGlobal("IntersectionObserver", ObserverStub);
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "log").mockImplementation(() => {});
    localStorage.clear();
    onNavigate.mockClear();

    estadoServidor.falharEnderecos = false;
    estadoServidor.falharPedidos = false;
    estadoServidor.falharPerfil = false;
    estadoServidor.requisicoes.enderecos = [];
    estadoServidor.requisicoes.pedidos = [];
    estadoServidor.requisicoes.perfil = [];

    contaInicial = proximaContaId();
    definirConta(contaInicial);

    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    if (raiz) {
      const raizAtual = raiz;
      raiz = null;
      act(() => {
        raizAtual.unmount();
      });
    }
    hospedeiro.remove();
    localStorage.clear();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  async function drenarMicrotasks() {
    await act(async () => {
      for (let i = 0; i < 12; i += 1) {
        await Promise.resolve();
      }
    });
  }

  async function montar(isActive = true) {
    const { ProfileView } = await import("@/views/customer/ProfileView");
    await act(async () => {
      raiz?.render(<ProfileView onNavigate={onNavigate} isActive={isActive} />);
    });
    await drenarMicrotasks();
  }

  async function avancar(ms: number) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
      for (let i = 0; i < 12; i += 1) {
        await Promise.resolve();
      }
    });
  }

  async function dispararOnline() {
    await act(async () => {
      window.dispatchEvent(new Event("online"));
      for (let i = 0; i < 12; i += 1) {
        await Promise.resolve();
      }
    });
  }

  const texto = () => hospedeiro.textContent ?? "";

  it("(1) servidor falha nas 3 leituras, depois volta: avançar o tempo faz as três mensagens de erro sumirem sozinhas sem toque", async () => {
    estadoServidor.falharEnderecos = true;
    estadoServidor.falharPedidos = true;
    estadoServidor.falharPerfil = true;

    await montar();

    expect(texto()).toContain(ERRO_ENDERECOS);
    expect(texto()).toContain(ERRO_PEDIDOS);
    expect(texto()).toContain(ERRO_WHATSAPP);
    expect(estadoServidor.requisicoes.enderecos).toHaveLength(1);
    expect(estadoServidor.requisicoes.pedidos).toHaveLength(1);
    expect(estadoServidor.requisicoes.perfil).toHaveLength(1);

    // Servidor volta a responder normalmente.
    estadoServidor.falharEnderecos = false;
    estadoServidor.falharPedidos = false;
    estadoServidor.falharPerfil = false;

    // Antes dos 3 s, ainda não dispara.
    await avancar(2_500);
    expect(estadoServidor.requisicoes.enderecos).toHaveLength(1);
    expect(estadoServidor.requisicoes.pedidos).toHaveLength(1);
    expect(estadoServidor.requisicoes.perfil).toHaveLength(1);

    // Passa a janela de 3 a 5 s sem nenhum toque da cliente.
    await avancar(2_500);

    expect(texto()).not.toContain(ERRO_ENDERECOS);
    expect(texto()).not.toContain(ERRO_PEDIDOS);
    expect(texto()).not.toContain(ERRO_WHATSAPP);
    expect(texto()).toContain(`Rua das Flores (${contaInicial})`);
    expect(texto()).toContain("Pedidos em andamento");
    expect(texto()).toContain("(34) 98765-4321");
    expect(estadoServidor.requisicoes.enderecos).toHaveLength(2);
    expect(estadoServidor.requisicoes.pedidos).toHaveLength(2);
    expect(estadoServidor.requisicoes.perfil).toHaveLength(2);

    // Depois de recuperado, não faz novas requisições sozinho.
    await avancar(30_000);
    expect(estadoServidor.requisicoes.enderecos).toHaveLength(2);
    expect(estadoServidor.requisicoes.pedidos).toHaveLength(2);
    expect(estadoServidor.requisicoes.perfil).toHaveLength(2);
  });

  it("evento online dispara antes do temporizador e cancela a repetição posterior", async () => {
    estadoServidor.falharEnderecos = true;
    estadoServidor.falharPedidos = true;
    estadoServidor.falharPerfil = true;

    await montar();

    expect(texto()).toContain(ERRO_ENDERECOS);
    expect(texto()).toContain(ERRO_PEDIDOS);
    expect(texto()).toContain(ERRO_WHATSAPP);

    estadoServidor.falharEnderecos = false;
    estadoServidor.falharPedidos = false;
    estadoServidor.falharPerfil = false;

    await avancar(1_000);
    await dispararOnline();

    expect(texto()).not.toContain(ERRO_ENDERECOS);
    expect(texto()).not.toContain(ERRO_PEDIDOS);
    expect(texto()).not.toContain(ERRO_WHATSAPP);
    expect(estadoServidor.requisicoes.enderecos).toHaveLength(2);
    expect(estadoServidor.requisicoes.pedidos).toHaveLength(2);
    expect(estadoServidor.requisicoes.perfil).toHaveLength(2);

    // Passar o tempo restante do temporizador original não dispara outra busca.
    await avancar(10_000);
    expect(estadoServidor.requisicoes.enderecos).toHaveLength(2);
    expect(estadoServidor.requisicoes.pedidos).toHaveLength(2);
    expect(estadoServidor.requisicoes.perfil).toHaveLength(2);
  });

  it("falha parcial: relê apenas as leituras que falharam", async () => {
    estadoServidor.falharEnderecos = true;
    estadoServidor.falharPedidos = false;
    estadoServidor.falharPerfil = true;

    await montar();

    expect(texto()).toContain(ERRO_ENDERECOS);
    expect(texto()).toContain(ERRO_WHATSAPP);
    expect(texto()).not.toContain(ERRO_PEDIDOS);
    expect(texto()).toContain("Pedidos em andamento");

    estadoServidor.falharEnderecos = false;
    estadoServidor.falharPerfil = false;

    await avancar(5_000);

    expect(texto()).not.toContain(ERRO_ENDERECOS);
    expect(texto()).not.toContain(ERRO_WHATSAPP);
    expect(estadoServidor.requisicoes.enderecos).toHaveLength(2);
    expect(estadoServidor.requisicoes.perfil).toHaveLength(2);
    expect(estadoServidor.requisicoes.pedidos).toHaveLength(1);
  });

  it("(2) falha permanente: faz exatamente uma requisição extra por leitura e depois para mantendo o erro e Tentar de novo", async () => {
    estadoServidor.falharEnderecos = true;
    estadoServidor.falharPedidos = true;
    estadoServidor.falharPerfil = true;

    await montar();

    expect(estadoServidor.requisicoes.enderecos).toHaveLength(1);
    expect(estadoServidor.requisicoes.pedidos).toHaveLength(1);
    expect(estadoServidor.requisicoes.perfil).toHaveLength(1);

    await avancar(5_000);

    expect(estadoServidor.requisicoes.enderecos).toHaveLength(2);
    expect(estadoServidor.requisicoes.pedidos).toHaveLength(2);
    expect(estadoServidor.requisicoes.perfil).toHaveLength(2);

    // Continua avançando o tempo e emitindo online: sem laço.
    await avancar(30_000);
    await dispararOnline();
    await avancar(30_000);

    expect(estadoServidor.requisicoes.enderecos).toHaveLength(2);
    expect(estadoServidor.requisicoes.pedidos).toHaveLength(2);
    expect(estadoServidor.requisicoes.perfil).toHaveLength(2);

    expect(texto()).toContain(ERRO_ENDERECOS);
    expect(texto()).toContain(ERRO_PEDIDOS);
    expect(texto()).toContain(ERRO_WHATSAPP);
    const botoesTentarDeNovo = [
      ...hospedeiro.querySelectorAll("button"),
    ].filter((botao) => botao.textContent?.trim() === "Tentar de novo");
    expect(botoesTentarDeNovo).toHaveLength(3);
  });

  it("(3) caminho normal: zero requisições extras após avançar o tempo e receber evento online", async () => {
    await montar();

    expect(texto()).not.toContain(ERRO_ENDERECOS);
    expect(texto()).not.toContain(ERRO_PEDIDOS);
    expect(texto()).not.toContain(ERRO_WHATSAPP);
    expect(estadoServidor.requisicoes.enderecos).toHaveLength(1);
    expect(estadoServidor.requisicoes.pedidos).toHaveLength(1);
    expect(estadoServidor.requisicoes.perfil).toHaveLength(1);

    await avancar(30_000);
    await dispararOnline();
    await avancar(30_000);

    expect(estadoServidor.requisicoes.enderecos).toHaveLength(1);
    expect(estadoServidor.requisicoes.pedidos).toHaveLength(1);
    expect(estadoServidor.requisicoes.perfil).toHaveLength(1);
  });

  it("(4a) desmontar cancela a releitura agendada", async () => {
    estadoServidor.falharEnderecos = true;
    estadoServidor.falharPedidos = true;
    estadoServidor.falharPerfil = true;

    await montar();

    expect(estadoServidor.requisicoes.enderecos).toHaveLength(1);
    expect(estadoServidor.requisicoes.pedidos).toHaveLength(1);
    expect(estadoServidor.requisicoes.perfil).toHaveLength(1);

    await avancar(1_000);
    const raizAtual = raiz;
    raiz = null;
    act(() => {
      raizAtual?.unmount();
    });

    estadoServidor.falharEnderecos = false;
    estadoServidor.falharPedidos = false;
    estadoServidor.falharPerfil = false;

    await avancar(10_000);
    await dispararOnline();

    expect(estadoServidor.requisicoes.enderecos).toHaveLength(1);
    expect(estadoServidor.requisicoes.pedidos).toHaveLength(1);
    expect(estadoServidor.requisicoes.perfil).toHaveLength(1);
  });

  it("(4b) trocar de conta cancela a releitura agendada da conta anterior", async () => {
    estadoServidor.falharEnderecos = true;
    estadoServidor.falharPedidos = true;
    estadoServidor.falharPerfil = true;

    await montar();

    expect(estadoServidor.requisicoes.enderecos).toEqual([contaInicial]);
    expect(estadoServidor.requisicoes.pedidos).toEqual([contaInicial]);
    expect(estadoServidor.requisicoes.perfil).toEqual([contaInicial]);

    // Conta nova entra antes do prazo e responde com sucesso.
    estadoServidor.falharEnderecos = false;
    estadoServidor.falharPedidos = false;
    estadoServidor.falharPerfil = false;

    await avancar(1_000);
    const contaNova = proximaContaId();
    await act(async () => {
      definirConta(contaNova);
    });
    await drenarMicrotasks();

    // Avança além do prazo original e dispara online: conta anterior não relê
    // e conta nova não faz requisições extras.
    await avancar(10_000);
    await dispararOnline();

    expect(
      estadoServidor.requisicoes.enderecos.filter((id) => id === contaInicial),
    ).toHaveLength(1);
    expect(
      estadoServidor.requisicoes.pedidos.filter((id) => id === contaInicial),
    ).toHaveLength(1);
    expect(
      estadoServidor.requisicoes.perfil.filter((id) => id === contaInicial),
    ).toHaveLength(1);

    expect(
      estadoServidor.requisicoes.enderecos.filter((id) => id === contaNova),
    ).toHaveLength(1);
    expect(
      estadoServidor.requisicoes.pedidos.filter((id) => id === contaNova),
    ).toHaveLength(1);
    expect(
      estadoServidor.requisicoes.perfil.filter((id) => id === contaNova),
    ).toHaveLength(1);

    expect(texto()).toContain(`Rua das Flores (${contaNova})`);
    expect(texto()).toContain("Pedidos em andamento");
    expect(texto()).toContain("(34) 98765-4321");
    expect(texto()).not.toContain(ERRO_ENDERECOS);
    expect(texto()).not.toContain(ERRO_PEDIDOS);
    expect(texto()).not.toContain(ERRO_WHATSAPP);
  });

  it("corrigir antes pelo botão Tentar de novo cancela o agendamento pendente", async () => {
    estadoServidor.falharEnderecos = true;
    estadoServidor.falharPedidos = true;
    estadoServidor.falharPerfil = true;

    await montar();

    estadoServidor.falharEnderecos = false;
    estadoServidor.falharPedidos = false;
    estadoServidor.falharPerfil = false;

    await avancar(1_000);
    const botoesTentarDeNovo = [
      ...hospedeiro.querySelectorAll("button"),
    ].filter((botao) => botao.textContent?.trim() === "Tentar de novo");
    expect(botoesTentarDeNovo).toHaveLength(3);

    for (const botao of botoesTentarDeNovo) {
      await act(async () => {
        botao.click();
      });
    }
    await drenarMicrotasks();

    expect(texto()).not.toContain(ERRO_ENDERECOS);
    expect(texto()).not.toContain(ERRO_PEDIDOS);
    expect(texto()).not.toContain(ERRO_WHATSAPP);
    expect(estadoServidor.requisicoes.enderecos).toHaveLength(2);
    expect(estadoServidor.requisicoes.pedidos).toHaveLength(2);
    expect(estadoServidor.requisicoes.perfil).toHaveLength(2);

    // O agendamento pendente foi cancelado: nada extra após o tempo e online.
    await avancar(10_000);
    await dispararOnline();

    expect(estadoServidor.requisicoes.enderecos).toHaveLength(2);
    expect(estadoServidor.requisicoes.pedidos).toHaveLength(2);
    expect(estadoServidor.requisicoes.perfil).toHaveLength(2);
  });
});
