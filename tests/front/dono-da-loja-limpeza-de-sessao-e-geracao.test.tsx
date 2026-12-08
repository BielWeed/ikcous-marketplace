// @vitest-environment jsdom
//
// Lote 3 do Trem 14 — `useDonoDaLoja` registra limpador em
// `admin-cache-generation` e guarda `leituraFeita` por geração e token da
// leitura em voo:
//  1. Logout/revogação com `FolhaClientes` fechada (`useDonoDaLoja` desmontado)
//     limpa `leituraFeita` via `limparCachesDeAdmin()` / `avancarGeracaoDosCachesDeAdmin()`.
//  2. Resposta atrasada da sessão anterior da MESMA conta A (antes de
//     `limparCachesDeAdmin()`) não contamina `leituraFeita` nem derruba
//     `leituraEmVoo` da nova sessão de A.
//  3. Nova tentativa na mesma geração (`limparDonoDaLoja()` direto enquanto
//     a leitura 1 ainda voa) também impede a resposta velha de A de sobrescrever
//     o cache da leitura 2.
import { act, useEffect } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  uid: "conta-a" as string | null,
  from: vi.fn(),
  respostas: [] as Array<(valor: unknown) => void>,
}));

vi.mock("@/lib/supabase", () => ({
  supabase: { from: (...args: unknown[]) => h.from(...args) },
}));
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: h.uid ? { id: h.uid } : null }),
}));

import { limparDonoDaLoja, useDonoDaLoja } from "@/hooks/useDonoDaLoja";
import { avancarGeracaoDosCachesDeAdmin } from "@/utils/admin-cache-generation";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let ultimo: ReturnType<typeof useDonoDaLoja> | null = null;
function Sonda() {
  const estado = useDonoDaLoja();
  useEffect(() => {
    ultimo = estado;
  });
  return null;
}

let raiz: Root;
let hospedeiro: HTMLDivElement;

const assentar = () =>
  act(async () => {
    await new Promise((r) => setTimeout(r, 5));
  });

async function montar(componente = <Sonda />) {
  raiz = createRoot(hospedeiro);
  await act(async () => {
    raiz.render(componente);
  });
  await assentar();
}

async function desmontar() {
  await act(async () => {
    raiz.unmount();
  });
}

function responder(indice: number, resposta: unknown) {
  const responde = h.respostas.at(indice);
  if (!responde) throw new Error(`A leitura ${indice + 1} não foi feita.`);
  return act(async () => {
    responde(resposta);
    await new Promise((r) => setTimeout(r, 5));
  });
}

beforeEach(() => {
  h.uid = "conta-a";
  h.respostas = [];
  ultimo = null;
  limparDonoDaLoja();
  h.from.mockReset();
  h.from.mockImplementation(() => ({
    select: () => ({
      maybeSingle: () =>
        new Promise((resolve) => {
          h.respostas.push(resolve);
        }),
    }),
  }));
  hospedeiro = document.createElement("div");
  document.body.appendChild(hospedeiro);
});

afterEach(async () => {
  try {
    await desmontar();
  } catch {
    // Raiz já desmontada no próprio teste.
  }
  hospedeiro.remove();
  limparDonoDaLoja();
});

describe("useDonoDaLoja — limpeza por geração e isolamento de leitura da mesma conta", () => {
  it("avancarGeracaoDosCachesDeAdmin com o hook desmontado (FolhaClientes fechada) limpa o cache e força nova leitura", async () => {
    await montar();
    await responder(0, { data: { user_id: "conta-a" }, error: null });
    expect(ultimo).toMatchObject({
      carregando: false,
      souODono: true,
      donoId: "conta-a",
    });
    expect(h.from).toHaveBeenCalledTimes(1);

    // Folha fechada (nenhum componente montado usando `useDonoDaLoja`), depois
    // logout/revogação avança a geração dos caches de admin.
    await desmontar();
    avancarGeracaoDosCachesDeAdmin();

    // A mesma conta A volta a abrir a folha: o cache precisa ter sido limpo.
    await montar();
    expect(h.from).toHaveBeenCalledTimes(2);
    expect(ultimo).toMatchObject({ carregando: true, souODono: false });

    await responder(1, { data: { user_id: "outro-dono" }, error: null });
    expect(ultimo).toMatchObject({
      carregando: false,
      souODono: false,
      donoId: "outro-dono",
    });
  });

  it("resposta atrasada da sessão anterior da MESMA conta A não contamina o cache nem apaga a leitura em voo da nova sessão", async () => {
    // Sessão 1 de A inicia a leitura 1 (fica pendente na rede).
    await montar();
    expect(h.from).toHaveBeenCalledTimes(1);

    // Logout/revogação acontece com a folha fechada; a leitura 1 segue pendente.
    await desmontar();
    avancarGeracaoDosCachesDeAdmin();

    // Sessão 2 da MESMA conta A abre a folha -> dispara leitura 2.
    await montar();
    expect(h.from).toHaveBeenCalledTimes(2);
    expect(ultimo).toMatchObject({ carregando: true, souODono: false });

    // Resposta ATRASADA da sessão 1 (dizendo que A era o dono) chega antes da 2.
    await responder(0, { data: { user_id: "conta-a" }, error: null });
    expect(ultimo).toMatchObject({ carregando: true, souODono: false });

    // Um segundo consumidor da sessão 2 ainda divide a leitura 2 em voo e não
    // lê nenhum cache contaminado da sessão 1.
    await act(async () => {
      raiz.render(
        <>
          <Sonda />
          <Sonda />
        </>,
      );
    });
    await assentar();
    expect(h.from).toHaveBeenCalledTimes(2);
    expect(ultimo).toMatchObject({ carregando: true, souODono: false });

    // Leitura 2 finalmente responde que o dono agora é outra pessoa.
    await responder(1, { data: { user_id: "novo-dono" }, error: null });
    expect(ultimo).toMatchObject({
      carregando: false,
      souODono: false,
      donoId: "novo-dono",
      leituraFalhou: false,
    });
  });

  it("nova tentativa na mesma geração (`limparDonoDaLoja` direto) descarta a resposta atrasada da leitura anterior da mesma conta", async () => {
    await montar(); // Leitura 1 pendente
    await desmontar();
    limparDonoDaLoja();

    await montar(); // Leitura 2 pendente (mesma geração, mesma conta A)
    expect(h.from).toHaveBeenCalledTimes(2);

    // Leitura 1 chega antes com recusa definitiva (42501): não pode gravar
    // `leituraFeita` por cima da leitura 2.
    await responder(0, {
      data: null,
      error: { code: "42501", message: "negado" },
    });
    expect(ultimo).toMatchObject({ carregando: true, souODono: false });

    // Se a leitura 1 tivesse envenenado `leituraFeita`, uma nova sonda já
    // nasceria com `carregando: false` e `leituraFalhou: true` antes da leitura 2.
    await act(async () => {
      raiz.render(
        <>
          <Sonda />
          <Sonda />
        </>,
      );
    });
    await assentar();
    expect(h.from).toHaveBeenCalledTimes(2);
    expect(ultimo).toMatchObject({
      carregando: true,
      souODono: false,
      leituraFalhou: false,
    });

    // Leitura 2 resolve com sucesso -> prevalece na tela e no cache.
    await responder(1, { data: { user_id: "conta-a" }, error: null });
    expect(ultimo).toMatchObject({
      carregando: false,
      souODono: true,
      donoId: "conta-a",
      leituraFalhou: false,
    });

    await desmontar();
    await montar();
    // Reabrir usa o cache da leitura 2 (sem nova consulta e sem erro da leitura 1).
    expect(h.from).toHaveBeenCalledTimes(2);
    expect(ultimo).toMatchObject({
      carregando: false,
      souODono: true,
      donoId: "conta-a",
      leituraFalhou: false,
    });
  });
});
