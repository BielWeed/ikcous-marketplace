import { buildIdentity } from "@/config/buildIdentity";
import { useTelaDeComputador } from "@/hooks/useTelaDeComputador";
import { imagemRedimensionada } from "@/lib/imageUrl";
import { primeiraLetra } from "@/lib/primeira-letra";
import { Lock } from "lucide-react";
import { useState } from "react";
import "./acesso-desktop.css";
import arteDoAcesso from "./arte-do-acesso.svg?no-inline";

interface ContextoDoAcessoDesktopProps {
  readonly nome: string;
  readonly logoUrl?: string | null;
  readonly painel?: boolean;
}

function LogoDoAcessoDesktop({ logo }: { readonly logo: string }) {
  const [tentativa, setTentativa] = useState(0);
  const fontes = [
    ...new Set(
      [
        imagemRedimensionada(logo, { width: 192, quality: 85 }),
        logo,
        buildIdentity.localUrls.header,
      ].filter(Boolean),
    ),
  ];
  const fonte = fontes.at(tentativa);
  if (!fonte) return null;

  return (
    <img
      data-acesso-logo=""
      alt=""
      decoding="async"
      key={fonte}
      src={fonte}
      onError={() => setTentativa(tentativa + 1)}
    />
  );
}

/** Contexto visual; o formulário e o título acessível continuam únicos. */
export function ContextoDoAcessoDesktop({
  nome,
  logoUrl,
  painel = false,
}: ContextoDoAcessoDesktopProps) {
  if (painel) {
    return (
      <div aria-hidden="true" className="hidden" data-acesso-contexto="">
        <div data-acesso-marca="">
          <span>{primeiraLetra(nome)}</span>
          <strong>{nome}</strong>
        </div>
        <div>
          <p data-acesso-selo="">Acesso do lojista</p>
          <p data-acesso-chamada="">Gestão da loja</p>
          <p data-acesso-texto="">Área exclusiva do painel administrativo.</p>
        </div>
        <div data-acesso-ilustracao="">
          <span>
            <Lock size={25} />
          </span>
          <div>
            <i />
            <i />
            <i />
          </div>
        </div>
        <p data-acesso-selo="">Administração</p>
      </div>
    );
  }

  return <ContextoDoClienteDesktop nome={nome} logoUrl={logoUrl} />;
}

function ContextoDoClienteDesktop({
  nome,
  logoUrl,
}: Pick<ContextoDoAcessoDesktopProps, "nome" | "logoUrl">) {
  const computador = useTelaDeComputador();
  if (!computador) return null;

  const logo = logoUrl?.trim() ?? "";
  return (
    <div aria-hidden="true" className="hidden" data-acesso-contexto="">
      <div data-acesso-marca="">
        <LogoDoAcessoDesktop key={logo} logo={logo} />
        <div>
          <strong>{nome}</strong>
          <p data-acesso-selo="">Área do cliente</p>
        </div>
      </div>
      <div>
        <p data-acesso-chamada="">
          Do pedido <span>à entrega.</span>
        </p>
        <p data-acesso-texto="">
          Entre na sua conta e acompanhe suas compras em um só lugar.
        </p>
      </div>
      {/* Ilustração estática; não representa um pedido ou estado real. */}
      <img
        data-acesso-arte=""
        aria-hidden="true"
        alt=""
        src={arteDoAcesso}
        width={352}
        height={232}
        decoding="async"
      />
    </div>
  );
}
