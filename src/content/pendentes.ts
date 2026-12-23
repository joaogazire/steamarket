/**
 * Itens que saíram do anúncio e não voltaram a ele: caixa fixa no canto da página do Mercado (fora da árvore do React),
 * guardada no storage para continuar ali depois de recarregar.
 */
import { tx } from "../core/i18n.ts";
import { reais } from "../core/total.ts";
import type { Pendencia, ResultadoRelistar } from "./relistar.ts";

interface Armazem {
  get(chave: string): Promise<Record<string, unknown>>;
  set(itens: Record<string, unknown>): Promise<void>;
}

const CSS = `
:host { all: initial; }
.caixa { position: fixed; right: 16px; bottom: 16px; z-index: 2147483000; width: 340px; max-height: 60vh; overflow: auto; display: flex; flex-direction: column; gap: 8px; font: 13px/1.4 Arial, sans-serif; }
.item { background: #1b2838; color: #c6d4df; border: 1px solid #e8a33d; border-radius: 8px; padding: 10px 12px; box-shadow: 0 4px 16px rgba(0,0,0,.5); }
.titulo { color: #fff; font-weight: 700; }
.motivo { color: #e8a33d; margin-top: 4px; }
.acoes { display: flex; gap: 8px; margin-top: 8px; }
button { cursor: pointer; border: 0; border-radius: 4px; padding: 6px 10px; font: inherit; }
.tentar { background: #5c7e10; color: #fff; }
.dispensar { background: rgba(255,255,255,.08); color: #c6d4df; }
button:disabled { opacity: .5; cursor: default; }
`;

const valida = (p: unknown): p is Pendencia => {
  const x = p as Partial<Pendencia> | null;
  return !!x && typeof x.listingId === "string" && typeof x.appid === "string" && typeof x.nome === "string" && Number.isSafeInteger(x.preco) && Array.isArray(x.antes);
};

export function criarPendentes(
  doc: Document,
  armazem: Armazem,
  steamid: string,
  tentar: (p: Pendencia) => Promise<ResultadoRelistar | null>,
  /** em produção, só cliques reais do usuário (isTrusted) */
  exigirCliqueReal = true,
) {
  const chave = `pendentes:${steamid}`;
  let lista: Pendencia[] = [];
  /** ids em andamento nesta aba: não aparecem como falha enquanto o relistar roda */
  const ocupados = new Set<string>();
  /** ids com a nova tentativa em curso: caixa visível, botões travados */
  const tentando = new Set<string>();
  let host: HTMLElement | null = null;
  let raiz: ShadowRoot | null = null;

  const ler = async (): Promise<Pendencia[]> => {
    const v = (await armazem.get(chave))[chave];
    return Array.isArray(v) ? v.filter(valida) : [];
  };
  /** mudanças em fila: ler e gravar sem uma passar por cima da outra */
  let fila: Promise<unknown> = Promise.resolve();
  const mudar = (f: (l: Pendencia[]) => Pendencia[]): Promise<void> => {
    const feito = fila.then(async () => {
      lista = f(await ler().catch(() => lista));
      desenhar();
      await armazem.set({ [chave]: lista });
    });
    fila = feito.catch(() => undefined);
    return feito;
  };

  const guardar = (p: Pendencia) => mudar((l) => [...l.filter((x) => x.listingId !== p.listingId), p]);
  const esquecer = (id: string) => mudar((l) => l.filter((x) => x.listingId !== id));

  function el(tag: string, classe: string, texto = ""): HTMLElement {
    const e = doc.createElement(tag);
    e.className = classe;
    e.textContent = texto;
    return e;
  }

  function botao(classe: string, texto: string, travado: boolean, acao: () => void): HTMLButtonElement {
    const b = el("button", classe, texto) as HTMLButtonElement;
    b.type = "button";
    b.disabled = travado;
    b.addEventListener("click", (e) => {
      if (exigirCliqueReal && !e.isTrusted) return;
      acao();
    });
    return b;
  }

  function desenhar(): void {
    const visiveis = lista.filter((p) => !ocupados.has(p.listingId));
    if (visiveis.length === 0) {
      host?.remove();
      return;
    }
    if (!host) {
      host = doc.createElement("div");
      host.id = "sv-pendentes";
      raiz = host.attachShadow({ mode: "closed" }); // o JS da página não alcança os botões
    }
    const caixa = el("div", "caixa");
    for (const p of visiveis) {
      const item = el("div", "item");
      item.append(el("div", "titulo", p.sumiu ? tx().foraTitulo(p.nome) : tx().foraIncerto(p.nome)));
      if (p.meuPreco != null) item.append(el("div", "", tx().foraEstava(reais(p.meuPreco))));
      item.append(el("div", "motivo", p.motivo || tx().foraInterrompido));
      const travado = tentando.has(p.listingId);
      const acoes = el("div", "acoes");
      acoes.append(
        botao("tentar", travado ? "…" : tx().foraTentar(reais(p.preco)), travado, () => void refazer(p)),
        botao("dispensar", tx().foraDispensar, travado, () => void esquecer(p.listingId).catch(() => undefined)),
      );
      item.append(acoes);
      caixa.append(item);
    }
    const estilo = doc.createElement("style");
    estilo.textContent = CSS;
    raiz!.replaceChildren(estilo, caixa);
    if (!host.isConnected) doc.body.append(host);
  }

  async function refazer(p: Pendencia): Promise<void> {
    if (tentando.has(p.listingId)) return;
    tentando.add(p.listingId);
    desenhar();
    try {
      const r = await tentar(p);
      // se a pendência continua, mostra o motivo mais recente
      if (r && !r.ok) await mudar((l) => l.map((x) => (x.listingId === p.listingId ? { ...x, motivo: r.motivo } : x)));
    } finally {
      tentando.delete(p.listingId);
      desenhar();
    }
  }

  return {
    chave,
    guardar,
    esquecer,
    desenhar,
    async carregar(): Promise<void> {
      lista = await ler().catch(() => lista);
      desenhar();
    },
    ocupar(id: string): void {
      ocupados.add(id);
    },
    terminou(id: string): void {
      ocupados.delete(id);
      desenhar();
    },
    /** raiz da caixa, para os testes */
    raiz: () => raiz,
  };
}
