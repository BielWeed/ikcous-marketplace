import { buildIdentity } from "@/config/buildIdentity";
import { useTelaDeComputador } from "@/hooks/useTelaDeComputador";
import { imagemRedimensionada } from "@/lib/imageUrl";
import { primeiraLetra } from "@/lib/primeira-letra";
import { Lock } from "lucide-react";
import { useState } from "react";
import "./acesso-desktop.css";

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
      {arteDoAcesso}
    </div>
  );
}

// Ilustração decorativa local; não representa um pedido ou estado real.
const arteDoAcesso = (
  <svg
    data-acesso-arte=""
    aria-hidden="true"
    focusable="false"
    viewBox="0 0 352 232"
    fill="none"
  >
    <circle cx="176" cy="113" r="108" stroke="#26483d" />
    <circle cx="176" cy="113" r="90" fill="#17372d" stroke="#31564a" />
    <path
      d="M34 102C78 74 100 101 142 132S275 196 302 146C316 121 317 99 311 65"
      stroke="#77aa97"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeDasharray="4 7"
    />
    <circle cx="34" cy="102" r="7.5" stroke="#4d7c6c" />
    <circle cx="34" cy="102" r="3.5" fill="#a7d4c1" />
    <g stroke="#9cd3ba" strokeLinejoin="round">
      <path d="M104 87l71 40v63l-71-40z" fill="#316451" />
      <path d="m175 127 70-40v63l-70 40z" fill="#204b3f" />
      <path d="m104 87 70-40 71 40-70 40z" fill="#5b957e" />
    </g>
    <path d="m131 72 15-9 71 40-15 9z" fill="#8ebba4" />
    <path d="m202 112 15-9v24l-15 9z" fill="#608b77" />
    <path d="m116 127 25 14v17l-25-14z" fill="#c7dfcf" />
    <path d="m122 135 14 8m-14-4 10 6" stroke="#376553" />
    <path d="m197 162 27-16m-27 21 19-11" stroke="#71ab93" />
    <circle cx="311" cy="64" r="20" fill="#245045" stroke="#497667" />
    <path
      d="m304 64 5 5 9-10"
      stroke="#c9efdc"
      strokeWidth="2.3"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <path
      d="M60 48h.01M264 174h.01M265 118h.01"
      stroke="#75a591"
      strokeWidth="3"
      strokeLinecap="round"
    />
  </svg>
);
