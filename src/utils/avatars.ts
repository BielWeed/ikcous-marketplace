/** Valida o endereço antes que o Avatar tente carregar a imagem. */
export function avatarSeguroDoPainel(
  url: string | null | undefined,
  pagina: string,
): string | undefined {
  const src = url?.trim();
  if (!src) return undefined;

  // SVG embutido é exibido apenas como imagem, nunca como documento.
  if (
    /^data:image\/(?:(?:jpeg|png|webp|svg\+xml);base64|svg\+xml(?:;utf8)?),./i.test(
      src,
    )
  ) {
    return src;
  }

  try {
    const base = new URL(pagina);
    const imagem = new URL(src, base);
    if (
      (imagem.protocol === "https:" || imagem.protocol === "http:") &&
      imagem.origin === base.origin
    ) {
      return imagem.href;
    }
  } catch {
    return undefined;
  }
  return undefined;
}

export interface PredefinedAvatar {
  id: string;
  emoji: string;
  label: string;
  start: string;
  end: string;
}

export const PREDEFINED_AVATARS: PredefinedAvatar[] = [
  { id: "fox", emoji: "🦊", label: "Raposa", start: "#FF512F", end: "#DD2476" }, // Sunset Orange/Pink
  { id: "lion", emoji: "🦁", label: "Leão", start: "#F5AF19", end: "#E14D2A" }, // Golden Orange
  {
    id: "koala",
    emoji: "🐨",
    label: "Coala",
    start: "#11998e",
    end: "#38ef7d",
  }, // Emerald Mint
  {
    id: "panda",
    emoji: "🐼",
    label: "Panda",
    start: "#3a7bd5",
    end: "#3a6073",
  }, // Slate Blue
  { id: "robot", emoji: "🤖", label: "Robô", start: "#7F00FF", end: "#E100FF" }, // Cosmic Violet
  {
    id: "unicorn",
    emoji: "🦄",
    label: "Unicórnio",
    start: "#ff007f",
    end: "#7f00ff",
  }, // Dreamy Magenta
  {
    id: "rocket",
    emoji: "🚀",
    label: "Foguete",
    start: "#00c6ff",
    end: "#0072ff",
  }, // Neon Azure
  {
    id: "avocado",
    emoji: "🥑",
    label: "Abacate",
    start: "#a8ff78",
    end: "#78ffd6",
  }, // Fresh Lime
  {
    id: "puppy",
    emoji: "🐶",
    label: "Cachorro",
    start: "#a1c4fd",
    end: "#c2e9fb",
  }, // Sky Pastel Blue
  { id: "cat", emoji: "🐱", label: "Gato", start: "#FF9A9E", end: "#FECFEF" }, // Warm Peach
  {
    id: "tiger",
    emoji: "🐯",
    label: "Tigre",
    start: "#f12711",
    end: "#f5af19",
  }, // Fire Flame
  { id: "frog", emoji: "🐸", label: "Sapo", start: "#11998e", end: "#93F9B9" }, // Moss Green
  {
    id: "penguin",
    emoji: "🐧",
    label: "Pinguim",
    start: "#83a4d4",
    end: "#b6fbff",
  }, // Winter Ice
  {
    id: "monkey",
    emoji: "🐵",
    label: "Macaco",
    start: "#8A5082",
    end: "#6F5F90",
  }, // Soft Violet
  {
    id: "ghost",
    emoji: "👻",
    label: "Fantasma",
    start: "#30cfd0",
    end: "#330867",
  }, // Deep Indigo
  {
    id: "alien",
    emoji: "👾",
    label: "Alien",
    start: "#f77062",
    end: "#fe5196",
  }, // Cyberpunk Pink
  {
    id: "dragon",
    emoji: "🐉",
    label: "Dragão",
    start: "#130CB7",
    end: "#52E5E7",
  }, // Mystic Teal
  {
    id: "crown",
    emoji: "👑",
    label: "Coroa",
    start: "#FFE000",
    end: "#799F0C",
  }, // Royal Gold
  {
    id: "controller",
    emoji: "🎮",
    label: "Controle",
    start: "#f6d365",
    end: "#fda085",
  }, // Retro Synth
  { id: "owl", emoji: "🦉", label: "Coruja", start: "#0f2027", end: "#203a43" }, // Midnight Indigo
];

export const getPredefinedAvatarSvg = (
  emoji: string,
  gradientStart: string,
  gradientEnd: string,
) => {
  // Generate a beautiful SVG gradient avatar
  const svg = `
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100" height="100">
        <defs>
            <linearGradient id="grad" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" style="stop-color:${gradientStart};stop-opacity:1" />
                <stop offset="100%" style="stop-color:${gradientEnd};stop-opacity:1" />
            </linearGradient>
        </defs>
        <rect width="100" height="100" rx="24" fill="url(#grad)" />
        <text x="50" y="62" font-size="48" text-anchor="middle" dominant-baseline="middle">${emoji}</text>
    </svg>
    `;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg.trim())}`;
};

// Imagem que o navegador não decodifica (ex.: HEIC no Chrome): nunca se envia o
// arquivo cru (o banco recusa pelo teto de tamanho e a pessoa veria erro genérico).
export const IMAGEM_ILEGIVEL =
  "Esta imagem não pôde ser lida, escolha JPG ou PNG";
export const mensagemDaFalhaDeImagem = (erro: unknown, padrao: string) =>
  erro instanceof Error && erro.message === IMAGEM_ILEGIVEL
    ? IMAGEM_ILEGIVEL
    : padrao;

export const compressImage = (
  base64Str: string,
  maxWidth = 200,
  maxHeight = 200,
): Promise<string> => {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      try {
        if (img.width <= 0 || img.height <= 0) {
          reject(new Error(IMAGEM_ILEGIVEL));
          return;
        }
        const canvas = document.createElement("canvas");
        let width = img.width;
        let height = img.height;

        if (width > height) {
          if (width > maxWidth) {
            height = Math.round((height * maxWidth) / width);
            width = maxWidth;
          }
        } else {
          if (height > maxHeight) {
            width = Math.round((width * maxHeight) / height);
            height = maxHeight;
          }
        }

        width = Math.max(1, width);
        height = Math.max(1, height);

        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          reject(new Error(IMAGEM_ILEGIVEL));
          return;
        }
        // JPEG nao tem canal alfa: sem isto, a area transparente de um PNG
        // (logo, figurinha) e composta sobre PRETO no toDataURL abaixo, e a
        // foto de perfil "aparece corrompida" com fundo preto onde era
        // transparente. Pintar branco ANTES de desenhar mantem o tipo
        // image/jpeg que o resto do app (upload, updateProfile, exibicao) ja
        // espera.
        ctx.fillStyle = "#FFFFFF";
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);
        const out = canvas.toDataURL("image/jpeg", 0.8); // 80% quality
        if (!out.startsWith("data:image/jpeg")) {
          reject(new Error(IMAGEM_ILEGIVEL));
          return;
        }
        resolve(out);
      } catch {
        reject(new Error(IMAGEM_ILEGIVEL));
      }
    };
    img.onerror = () => {
      reject(new Error(IMAGEM_ILEGIVEL));
    };
    img.src = base64Str;
  });
};
