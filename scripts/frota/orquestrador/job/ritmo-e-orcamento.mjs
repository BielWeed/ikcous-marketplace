/**
 * ritmo-e-orcamento.mjs — o ritmo de chamadas e o orçamento de `gh` da frota
 * quando ela roda DENTRO do job do GitHub Actions (T6q do plano E2,
 * SPEC-T6-FROTA-NO-JOB, invariantes 5 e 6, 01/12/2026).
 *
 * RITMO. `criarRitmoDoJob` é o `criarRitmo` do disparar.mjs com os tetos do
 * job passados EXPLÍCITOS: 120 por minuto e 7200 por hora. Os 30/min e 400/h
 * do disparar.mjs protegem a cota de dispatch do GitHub, que o transporte
 * local do job não usa; quem limita de verdade é `em_voo`, junto com o
 * orçamento de PASSOS da `loja.mjs`. E nunca recebe a semente do diário
 * (`jaDisparados`): o ritmo do job começa do zero, e qualquer `jaDisparados`
 * ou diário que chegue é ignorado.
 *
 * ORÇAMENTO. O `GITHUB_TOKEN` tem 1.000 requisições por hora por repositório.
 * `criarOrcamentoDeGh().envolver(rodarGh)` devolve um `rodarGh` que conta TODA
 * chamada — também a que lança, porque a requisição pode ter saído — e esquece
 * as de 1 h ou mais (a mesma régua do `criarRitmo`: com exatamente 1 h já foi
 * esquecida). Acima de 800 na última hora, `acimaDoOrcamento()` é verdadeiro:
 * quem fecha a janela (T6p, motivo ORCAMENTO_DA_API) lê esse sinal, para
 * fechar antes de tomar um 403 no meio de um apply.
 *
 * O CONTRATO QUE A T6p LÊ:
 *   orcamento.chamadasNaUltimaHora()  número de chamadas de `gh` na última hora
 *   orcamento.acimaDoOrcamento()      chamadasNaUltimaHora() > 800
 *   orcamento.envolver(rodarGh)       o `rodarGh` contado (mesma assinatura)
 * Ler não consome nada. O embrulho é transparente: repassa `args` e `opcoes`,
 * devolve e lança exatamente o que o `gh` de baixo devolve e lança.
 */

import { criarRitmo } from "../disparar.mjs";
import { RELOGIO_REAL } from "../esperar.mjs";

export const RITMO_DO_JOB_POR_MINUTO = 120;
export const RITMO_DO_JOB_POR_HORA = 7200;
/** O teto da janela: acima disto a hora está gasta (de 1.000 do GitHub). */
export const ORCAMENTO_DE_GH_POR_HORA = 800;
const HORA_MS = 3_600_000;

/**
 * O ritmo do job. Só o relógio entra: o resto é o que a spec fixa, e a semente
 * do diário (`jaDisparados`) nunca chega ao `criarRitmo`.
 */
export function criarRitmoDoJob({ relogio = RELOGIO_REAL } = {}) {
  return criarRitmo({
    relogio,
    porMinuto: RITMO_DO_JOB_POR_MINUTO,
    porHora: RITMO_DO_JOB_POR_HORA,
  });
}

/** O contador de chamadas de `gh` da última hora. */
export function criarOrcamentoDeGh({ relogio = RELOGIO_REAL } = {}) {
  const instantes = [];
  const esquecer = (agora) => {
    while (instantes.length && instantes[0] <= agora - HORA_MS)
      instantes.shift();
  };
  const chamadasNaUltimaHora = () => {
    esquecer(relogio.agora());
    return instantes.length;
  };
  return {
    chamadasNaUltimaHora,
    acimaDoOrcamento: () => chamadasNaUltimaHora() > ORCAMENTO_DE_GH_POR_HORA,
    envolver(rodarGh) {
      if (typeof rodarGh !== "function")
        throw new Error("orçamento de gh: rodarGh precisa ser uma função");
      return (args, opcoes) => {
        // conta ANTES de chamar: a que lança (ou é rejeitada) também gastou
        const agora = relogio.agora();
        esquecer(agora);
        instantes.push(agora);
        return rodarGh(args, opcoes);
      };
    },
  };
}
