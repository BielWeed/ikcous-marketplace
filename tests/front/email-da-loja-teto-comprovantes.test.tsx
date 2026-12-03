// @vitest-environment jsdom
/**
 * Aviso preventivo de teto diário de comprovantes em `Ajustes > E-mail` (03/12/2026).
 *
 * Regras (DECISAO-AVISOS-FINANCEIROS-SEM-TELA-02-12.md):
 *  - `lerStatusDoEmail` só aceita `teto_comprovantes_atingido === true` estrito;
 *  - `seloDoEmail` e `fatoDoEmail` NÃO mudam para "problema" quando o teto bate;
 *  - `EmailDaLojaSection` mostra banner âmbar informativo (`role="status"`,
 *    `data-teto-comprovantes`), sem número "150" hardcoded, mantendo o selo
 *    "Funcionando" intacto e tranquilizando que pedidos pagos pelo app e e-mails
 *    de conta/senha continuam normais e volta em até 24 horas.
 */
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  type StatusDoEmail,
  lerStatusDoEmail,
  seloDoEmail,
} from "@/components/admin/settings/email-da-loja-conteudo";
import type { UseEmailDaLoja } from "@/hooks/useEmailDaLoja";
import { fatoDoEmail } from "@/lib/passos-recomendados";

const { hookFalso } = vi.hoisted(() => ({
  hookFalso: { atual: {} as UseEmailDaLoja },
}));
vi.mock("@/hooks/useEmailDaLoja", () => ({
  useEmailDaLoja: () => hookFalso.atual,
}));
vi.mock("@/hooks/useOnlineStatus", () => ({
  useOnlineStatus: () => false,
}));
vi.mock("@/hooks/useDonoDaLoja", () => ({
  useDonoDaLoja: () => ({
    souODono: true,
    carregando: false,
    donoId: "dono-teste",
    leituraFalhou: false,
  }),
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

import { EmailDaLojaSection } from "@/components/admin/settings/EmailDaLojaSection";

const STATUS_BASE: Record<string, unknown> = {
  usuario: "loja@gmail.com",
  senha_guardada: true,
  ultimo_teste: { ok: true, em: "2026-12-03T10:00:00Z", motivo: null },
  origem: "painel",
  cofre_pronto: true,
  problema: null,
  saude: null,
};

const fns = {
  salvar: vi.fn(),
  testar: vi.fn(),
  remover: vi.fn(),
  recarregar: vi.fn(),
};

function definirStatus(status: StatusDoEmail) {
  hookFalso.atual = {
    carga: "pronto",
    mensagemDeCarga: null,
    status,
    ocupado: null,
    recarregar: fns.recarregar,
    salvar: fns.salvar,
    testar: fns.testar,
    remover: fns.remover,
  };
}

let raiz: Root;
let hospedeiro: HTMLDivElement;

async function montar() {
  hospedeiro = document.createElement("div");
  document.body.appendChild(hospedeiro);
  raiz = createRoot(hospedeiro);
  await act(async () => {
    raiz.render(<EmailDaLojaSection />);
  });
}

describe("teto de comprovantes: leitura defensiva e selo separado", () => {
  it("lerStatusDoEmail só aceita teto_comprovantes_atingido === true estrito", () => {
    expect(
      lerStatusDoEmail({ ...STATUS_BASE, teto_comprovantes_atingido: true })
        ?.tetoComprovantesAtingido,
    ).toBe(true);

    for (const valor of [undefined, false, "true", "sim", 1, null, {}]) {
      expect(
        lerStatusDoEmail({ ...STATUS_BASE, teto_comprovantes_atingido: valor })
          ?.tetoComprovantesAtingido,
      ).toBe(false);
    }
  });

  it("teto atingido NÃO transforma seloDoEmail nem fatoDoEmail em problema", () => {
    const painelFuncionando = lerStatusDoEmail({
      ...STATUS_BASE,
      teto_comprovantes_atingido: true,
    });
    expect(painelFuncionando).not.toBeNull();
    if (!painelFuncionando) return;
    expect(seloDoEmail(painelFuncionando).tipo).toBe("funcionando");
    expect(fatoDoEmail("pronto", painelFuncionando)).toBe("configurado");

    const servidor = lerStatusDoEmail({
      origem: "ambiente",
      teto_comprovantes_atingido: true,
    });
    expect(servidor).not.toBeNull();
    if (!servidor) return;
    expect(seloDoEmail(servidor).tipo).toBe("servidor");
    expect(fatoDoEmail("pronto", servidor)).toBe("configurado");
  });
});

describe("EmailDaLojaSection: banner amarelo informativo do teto de comprovantes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(async () => {
    if (raiz) {
      await act(async () => {
        raiz.unmount();
      });
    }
    hospedeiro?.remove();
  });

  it("não mostra o banner quando tetoComprovantesAtingido é false", async () => {
    const status = lerStatusDoEmail({
      ...STATUS_BASE,
      teto_comprovantes_atingido: false,
    });
    if (!status) throw new Error("status esperado");
    definirStatus(status);
    await montar();

    expect(hospedeiro.querySelector("[data-teto-comprovantes]")).toBeNull();
    expect(
      hospedeiro.querySelector('[data-selo="funcionando"]'),
    ).not.toBeNull();
  });

  it("mostra banner âmbar com role=status, sem '150', orientando sem assustar e mantendo selo funcionando", async () => {
    const status = lerStatusDoEmail({
      ...STATUS_BASE,
      teto_comprovantes_atingido: true,
    });
    if (!status) throw new Error("status esperado");
    definirStatus(status);
    await montar();

    const banner = hospedeiro.querySelector("[data-teto-comprovantes]");
    expect(banner).not.toBeNull();
    expect(banner?.getAttribute("role")).toBe("status");
    expect(banner?.className).toContain("amber");
    expect(banner?.className).not.toContain("border-red-");

    const texto = banner?.textContent ?? "";
    expect(texto).not.toContain("150");
    expect(texto.toLowerCase()).toContain("comprovantes");
    expect(texto.toLowerCase()).toContain("pagos pelo app");
    expect(texto.toLowerCase()).toContain("24 horas");
    expect(texto.toLowerCase()).toContain("recuperação de senha");

    expect(
      hospedeiro.querySelector('[data-selo="funcionando"]'),
    ).not.toBeNull();
  });

  it("não mostra o banner quando há falha ativa em saude (evita contradição com o alerta vermelho)", async () => {
    const status = lerStatusDoEmail({
      ...STATUS_BASE,
      teto_comprovantes_atingido: true,
      saude: {
        codigo_falha: "senha_errada",
        ultima_falha_em: "2026-12-03T11:00:00Z",
        ultima_falha_origem: "painel",
      },
    });
    if (!status) throw new Error("status esperado");
    definirStatus(status);
    await montar();

    expect(hospedeiro.querySelector("[data-saude]")).not.toBeNull();
    expect(hospedeiro.querySelector("[data-teto-comprovantes]")).toBeNull();
  });

  it("não mostra o banner quando origem é 'nenhuma' (não há remetente configurado)", async () => {
    const status = lerStatusDoEmail({
      usuario: null,
      senha_guardada: false,
      ultimo_teste: null,
      origem: "nenhuma",
      cofre_pronto: true,
      problema: null,
      saude: null,
      teto_comprovantes_atingido: true,
    });
    if (!status) throw new Error("status esperado");
    definirStatus(status);
    await montar();

    expect(
      hospedeiro.querySelector('[data-selo="nao_configurado"]'),
    ).not.toBeNull();
    expect(hospedeiro.querySelector("[data-teto-comprovantes]")).toBeNull();
  });
});
