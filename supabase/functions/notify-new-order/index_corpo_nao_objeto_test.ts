import {
  assert,
  assertEquals,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import { handler } from "./index.ts";

const CABECALHOS_CORS = [
  "authorization",
  "x-client-info",
  "apikey",
  "content-type",
];

function exigirCorsEJson(resposta: Response, rotulo: string) {
  assertEquals(resposta.headers.get("Access-Control-Allow-Origin"), "*", rotulo);
  const permitidos = (resposta.headers.get("Access-Control-Allow-Headers") ?? "")
    .split(",")
    .map((c) => c.trim().toLowerCase());
  for (const cabecalho of CABECALHOS_CORS) {
    assert(permitidos.includes(cabecalho), `${rotulo}: falta ${cabecalho}`);
  }
  assertEquals(
    resposta.headers.get("Content-Type"),
    "application/json",
    rotulo,
  );
}

const CORPOS_NAO_OBJETO: ReadonlyArray<readonly [string, string]> = [
  ["null", "null"],
  ["array vazio", "[]"],
  ["array com itens", "[1]"],
  ["string", '"texto"'],
  ["string vazia", '""'],
  ["número positivo", "123"],
  ["zero", "0"],
  ["booleano true", "true"],
  ["booleano false", "false"],
  ["JSON quebrado", "{quebrado"],
];

for (const [rotulo, corpoCru] of CORPOS_NAO_OBJETO) {
  Deno.test(
    `notify-new-order: corpo ${rotulo} devolve 400 de formato com CORS, sem TypeError no log e sem tocar banco nem push`,
    async () => {
      const errosLogados: string[] = [];
      const consoleErrorOriginal = console.error;
      console.error = (...args: unknown[]) => {
        errosLogados.push(args.map((a) => String(a)).join(" "));
      };

      const supabaseIntocavel = new Proxy(
        {},
        {
          get() {
            throw new Error(
              `corpo ${rotulo} não pode acessar o cliente do banco`,
            );
          },
        },
      );

      let chamadasPush = 0;

      try {
        const req = new Request("http://local/notify-new-order", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: corpoCru,
        });

        const resposta = await handler(req, {
          supabase: supabaseIntocavel,
          enviarPushContado: () => {
            chamadasPush++;
            return Promise.reject(new Error("não pode disparar push"));
          },
        });

        assertEquals(resposta.status, 400, rotulo);
        exigirCorsEJson(resposta, rotulo);
        assertEquals(
          await resposta.json(),
          { ok: false, erro: "orderId ausente ou fora do formato UUID" },
          rotulo,
        );
        assertEquals(
          errosLogados,
          [],
          `${rotulo}: não pode lançar TypeError nem cair no catch interno`,
        );
        assertEquals(chamadasPush, 0, `${rotulo}: não pode chamar push`);
      } finally {
        console.error = consoleErrorOriginal;
      }
    },
  );
}
