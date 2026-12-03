// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

import { haptic } from "@/utils/haptic";

const METODOS: ReadonlyArray<readonly [string, () => void]> = [
  ["light", () => haptic.light()],
  ["medium", () => haptic.medium()],
  ["heavy", () => haptic.heavy()],
  ["success", () => haptic.success()],
  ["error", () => haptic.error()],
];

describe("haptic — blindagem em navegador restritivo", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("não lança exceção em nenhum método quando navigator.vibrate lança TypeError", () => {
    vi.stubGlobal("navigator", {
      vibrate: () => {
        throw new TypeError("Illegal invocation");
      },
    });

    for (const [, chamar] of METODOS) {
      expect(() => chamar()).not.toThrow();
    }
  });

  it("não lança exceção em nenhum método quando navigator.vibrate lança SecurityError", () => {
    vi.stubGlobal("navigator", {
      vibrate: () => {
        throw new DOMException(
          "Blocked by Permissions Policy",
          "SecurityError",
        );
      },
    });

    for (const [, chamar] of METODOS) {
      expect(() => chamar()).not.toThrow();
    }
  });

  it("não lança exceção quando navigator não expõe vibrate", () => {
    vi.stubGlobal("navigator", {});

    for (const [, chamar] of METODOS) {
      expect(() => chamar()).not.toThrow();
    }
  });

  it("controle positivo: encaminha cada padrão esperado quando navigator.vibrate funciona", () => {
    const vibrate = vi.fn();
    vi.stubGlobal("navigator", { vibrate });

    haptic.light();
    expect(vibrate).toHaveBeenLastCalledWith(10);

    haptic.medium();
    expect(vibrate).toHaveBeenLastCalledWith(20);

    haptic.heavy();
    expect(vibrate).toHaveBeenLastCalledWith([30, 50, 30]);

    haptic.success();
    expect(vibrate).toHaveBeenLastCalledWith([20, 30, 20]);

    haptic.error();
    expect(vibrate).toHaveBeenLastCalledWith([100, 50, 100]);
  });
});
