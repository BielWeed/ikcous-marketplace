import assert from "node:assert/strict";

Deno.test("SMTP usa a versão corrigida do Nodemailer testada e registrada no lock", () => {
  const ler = (caminho: string) =>
    Deno.readTextFileSync(new URL(caminho, import.meta.url));
  const smtp = ler("./smtp.ts");
  const prazo = ler("./smtp-prazo_test.ts");

  const importDeProducao = smtp.match(
    /import\("npm:nodemailer@(\d+\.\d+\.\d+)"\)/,
  );
  assert.ok(
    importDeProducao,
    "smtp.ts deve importar npm:nodemailer com versão fixa",
  );
  const [, versao] = importDeProducao;
  const [major, minor, patch] = versao.split(".").map(Number);
  assert.ok(
    major > 10 || (major === 10 && (minor > 0 || patch >= 6)),
    `Nodemailer ${versao}: versão abaixo de 10.0.6 (GHSA-v53p-9fqp-m79j)`,
  );

  const versaoDoPrazo = prazo.match(
    /from "https:\/\/esm\.sh\/nodemailer@(\d+\.\d+\.\d+)\?target=denonext"/,
  )?.[1];
  assert.equal(
    versaoDoPrazo,
    versao,
    "smtp-prazo deve testar a versão de produção",
  );

  const lock = JSON.parse(ler("../../../deno.lock"));
  assert.equal(
    new Map(Object.entries(lock.specifiers)).get(`npm:nodemailer@${versao}`),
    versao,
    "o lock deve resolver o especificador para a mesma versão",
  );
  assert.ok(
    Object.hasOwn(lock.npm, `nodemailer@${versao}`),
    "falta o pacote resolvido no lock",
  );
});
