import { ArrowUpRight } from "lucide-react";

// Busca de CEP dos Correios para quem não sabe o próprio CEP. É só um link:
// nenhum dado da pessoa sai do aparelho. Mora fora do AddressForm porque serve
// também ao campo de CEP do checkout (visitante e conta sem endereço salvo):
// um só destino, nunca duas cópias.
const URL_DESCOBRIR_CEP =
  "https://buscacepinter.correios.com.br/app/endereco/index.php";

export function LinkNaoSeiMeuCep() {
  return (
    <a
      href={URL_DESCOBRIR_CEP}
      target="_blank"
      rel="noopener noreferrer"
      className="ml-0.5 mt-2.5 inline-flex min-h-11 items-center gap-1 text-[12.5px] font-semibold text-foreground underline decoration-border underline-offset-4"
    >
      Não sei meu CEP
      <ArrowUpRight className="size-3.5" />
    </a>
  );
}
