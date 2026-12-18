/**
 * Página /market/activelistings da Steam (app React desde nov/2026): a tabela é um CSS grid com colunas nomeadas
 * (`--grid-columns: [nameblock-start] … [price-end recent-start] …`) e cada linha é um subgrid. As classes são hashes
 * que mudam a cada build, então tudo aqui se orienta pela estrutura: o molde das colunas, `--grid-column: <nome>` de
 * cada célula e o link do item. Nada de mover nós do React: as colunas novas entram como trilhas extras do grid e a
 * ordenação usa a propriedade CSS `order`.
 */
import { liquido as liquidoDe } from "../core/taxas.ts";
import { reais } from "../core/total.ts";
import { tx } from "../core/i18n.ts";
import type { RegraTaxa } from "../core/tipos.ts";
import type { Direcao } from "../core/ordem-anuncios.ts";
import { formatarVariacao, variacaoPct } from "../core/variacao.ts";
import { textoParaCentavos } from "../steam/cliente.ts";
import { lerLink } from "./mercado.ts";

export interface AnuncioLinha {
  row: HTMLElement;
  appid: string;
  nome: string;
  /** o que o comprador paga hoje (centavos); null se não deu para ler */
  preco: number | null;
  /** o que o vendedor recebe (centavos) */
  liquido: number | null;
  /** id do anúncio (só pelos dados do React); null = desconhecido */
  listingId: string | null;
  /** quando foi anunciado (ms) */
  criado: number | null;
  /** "active", "pendingconfirmation" ou "onhold" */
  secao: string | null;
}

export interface DadosFiber {
  listingId: string;
  preco: number;
  liquido: number;
  criado: number | null;
  secao: string | null;
  /** market_hash_name; o link das linhas novas traz um código do grupo (G18B9…) em vez do nome, no CS2 */
  nome?: string;
}

export interface SugestaoMercado {
  preco: number;
  base: string;
}

export type ChaveOrdem = "preco" | "data" | "sugerido";

const SEL_LINK = 'a[href*="/market/listings/"]';
const SECOES = new Set(["active", "pendingconfirmation", "onhold"]);

/** Valor de `--grid-column` no style inline (o React escreve assim; classes não servem). */
function colunaDe(el: Element): string | null {
  return /(?:^|;)\s*--grid-column:\s*([\w-]+)\s*(?:;|$)/.exec(el.getAttribute("style") ?? "")?.[1] ?? null;
}

const celula = (linha: Element, coluna: string): HTMLElement | null =>
  ([...linha.children].find((c) => colunaDe(c) === coluna) as HTMLElement | undefined) ?? null;

/** As grades de anúncios da página (uma por seção: ativos, aguardando confirmação, em espera). */
export function acharGrades(doc: Document): HTMLElement[] {
  return [...doc.querySelectorAll<HTMLElement>('[style*="nameblock-start"], [data-sv-grade]')].filter((g) => /\[price-end\b/.test(moldeDe(g) ?? ""));
}

/** Molde original da Steam (`--grid-columns`); guardado no dataset porque o style é reescrito por nós. */
function moldeDe(g: HTMLElement): string | null {
  const m = /--grid-columns:\s*([^;]+)/.exec(g.getAttribute("style") ?? "")?.[1]?.trim();
  if (m && m.includes("nameblock-start")) g.dataset.svMolde = m;
  return g.dataset.svMolde ?? null;
}

const ehLinhaDeAnuncio = (el: Element): boolean => el.querySelector(SEL_LINK) !== null && celula(el, "price") !== null;

function cabecalhoDe(g: Element): HTMLElement | null {
  return ([...g.children].find((c) => !c.querySelector(SEL_LINK) && celula(c, "price") !== null) as HTMLElement | undefined) ?? null;
}

/** Folhas com número dentro da célula de preço: [comprador, vendedor]. */
function precosDaLinha(row: Element): [number | null, number | null] {
  const cel = celula(row, "price");
  if (!cel) return [null, null];
  const folhas = [...cel.querySelectorAll("*")].filter((e) => e.children.length === 0 && /\d/.test(e.textContent ?? ""));
  const v = folhas.map((f) => textoParaCentavos(f.textContent?.trim()));
  return [v[0] ?? null, v[1] ?? null];
}

/**
 * Anúncios da página. `props` lê os dados do React de cada linha (listingid, preço exato, criação, seção):
 * quando vêm, valem sobre o texto da tela.
 */
export function lerAnuncios(doc: Document, props?: (row: HTMLElement) => DadosFiber | null): AnuncioLinha[] {
  const saida: AnuncioLinha[] = [];
  for (const g of acharGrades(doc)) {
    for (const row of g.children as HTMLCollectionOf<HTMLElement>) {
      if (!ehLinhaDeAnuncio(row)) continue;
      const link = lerLink(row.querySelector(SEL_LINK)?.getAttribute("href") ?? null);
      if (!link) continue;
      const [preco, liquido] = precosDaLinha(row);
      let f: DadosFiber | null = null;
      try {
        f = props?.(row) ?? null;
      } catch {
        f = null;
      }
      saida.push({
        row,
        ...link,
        nome: f?.nome ?? link.nome,
        preco: f?.preco ?? preco,
        liquido: f?.liquido ?? liquido,
        listingId: f?.listingId ?? null,
        criado: f?.criado ?? null,
        secao: f?.secao ?? null,
      });
    }
  }
  return saida;
}

/** Centavos inteiros não negativos vindos de string ou número; null fora disso. */
function centavos(v: unknown): number | null {
  const s = typeof v === "number" ? String(v) : typeof v === "string" ? v : "";
  if (!/^\d{1,12}$/.test(s)) return null;
  const n = Number(s);
  return Number.isSafeInteger(n) ? n : null;
}

/**
 * Dados da prop `activeListing` do React (objeto da página: não confiável, tudo validado).
 * `listing.price` é o líquido do vendedor e `listing.fee` as taxas; o comprador paga a soma.
 */
export function dadosDoFiber(activeListing: unknown, secao: unknown): DadosFiber | null {
  if (!activeListing || typeof activeListing !== "object") return null;
  const l = (activeListing as { listing?: unknown }).listing;
  if (!l || typeof l !== "object") return null;
  const { listingid, price, fee, time_created } = l as Record<string, unknown>;
  if (typeof listingid !== "string" || !/^\d{1,25}$/.test(listingid)) return null;
  const liquido = centavos(price);
  const taxa = centavos(fee);
  if (liquido === null || taxa === null) return null;
  const t = typeof time_created === "number" && Number.isSafeInteger(time_created) && time_created > 0 ? time_created * 1000 : null;
  const n = (activeListing as { description?: { market_hash_name?: unknown } }).description?.market_hash_name;
  const nome = typeof n === "string" && n.length > 0 && n.length <= 300 ? { nome: n } : {};
  return { ...nome, listingId: listingid, preco: liquido + taxa, liquido, criado: t, secao: typeof secao === "string" && SECOES.has(secao) ? secao : null };
}

// ---- colunas novas: trilhas do grid entre price e recent ----

const TRILHAS = "[price-end sv-med-start] max-content [sv-med-end sv-pct-start] max-content [sv-pct-end sv-sug-start] max-content [sv-sug-end recent-start]";

/** Acrescenta as trilhas do steamarket ao molde da Steam (inline, !important: a classe da Steam lê a variável). */
export function prepararGrade(g: HTMLElement): void {
  const molde = moldeDe(g);
  if (!molde || !/\[price-end recent-start\]/.test(molde)) return;
  const novo = molde.replace("[price-end recent-start]", TRILHAS);
  if (g.style.getPropertyValue("grid-template-columns") !== novo) g.style.setProperty("grid-template-columns", novo, "important");
  g.dataset.svGrade = "1";
}

const ESTILO_CEL = "grid-row:1;box-sizing:border-box;text-align:center;font-size:13px;line-height:1.35;align-self:center;padding:0 4px;";

/** Cabeçalho: mesma fonte e cor do "Asking price" da Steam. */
function espelharCabecalho(el: HTMLElement, ref: Element | null): void {
  const alvo = ref?.querySelector("span") ?? ref;
  if (!alvo || typeof getComputedStyle !== "function") return;
  const cs = getComputedStyle(alvo);
  for (const k of ["fontSize", "fontWeight", "color", "letterSpacing", "textTransform"] as const) {
    const v = cs[k];
    if (v) el.style[k] = v;
  }
}

function celulaExtra(doc: Document, row: HTMLElement, c: { coluna: string; cel: string; cab: string; rotulo: string; dica?: string }): HTMLElement | null {
  const g = row.parentElement as HTMLElement | null;
  if (!g) return null;
  prepararGrade(g);
  const cab = cabecalhoDe(g);
  if (cab && !cab.querySelector(`:scope > .${c.cab}`)) {
    const h = doc.createElement("div");
    h.className = c.cab;
    h.style.cssText = `${ESTILO_CEL}grid-column:${c.coluna};white-space:nowrap;`;
    espelharCabecalho(h, celula(cab, "price"));
    const r = doc.createElement("span");
    r.className = "sv-rot";
    r.textContent = c.rotulo;
    h.append(r);
    if (c.dica) h.title = c.dica;
    cab.append(h);
  }
  let cel = row.querySelector<HTMLElement>(`:scope > .${c.cel}`);
  if (cel) return cel;
  cel = doc.createElement("div");
  cel.className = c.cel;
  cel.style.cssText = `${ESTILO_CEL}grid-column:${c.coluna};`;
  row.append(cel);
  return cel;
}

const celulaPerfil = (doc: Document, row: HTMLElement, perfil: string): HTMLElement | null => {
  const cel = celulaExtra(doc, row, { coluna: "sv-sug", cel: "sv-merc-cel", cab: "sv-merc-cab", rotulo: perfil });
  const g = row.parentElement;
  const rot = g ? cabecalhoDe(g)?.querySelector<HTMLElement>(":scope > .sv-merc-cab .sv-rot") : null;
  if (rot && rot.textContent !== perfil) rot.textContent = perfil;
  return cel;
};

export function marcarCarregando(doc: Document, a: AnuncioLinha, perfil: string): void {
  const cel = celulaPerfil(doc, a.row, perfil);
  if (!cel) return;
  cel.textContent = "…";
  cel.removeAttribute("data-estado");
  cel.title = "";
}

const COR = { sobe: "#a4d007", desce: "#e8a33d", ok: "#c6d4df" } as const;

/** Escreve (ou troca) a sugestão da linha; `null` = sem histórico para sugerir. */
export function escreverSugestao(doc: Document, a: AnuncioLinha, s: SugestaoMercado | null, perfil: string, regra: RegraTaxa): void {
  const cel = celulaPerfil(doc, a.row, perfil);
  if (!cel) return;
  cel.replaceChildren();
  if (!s) {
    cel.textContent = "—";
    cel.title = tx().mercadoSemHistorico;
    cel.dataset.estado = "sem";
    delete cel.dataset.sug;
    return;
  }
  const estado = a.preco === null ? "ok" : s.preco > a.preco * 1.03 ? "sobe" : s.preco < a.preco * 0.97 ? "desce" : "ok";
  cel.dataset.estado = estado;
  cel.dataset.sug = String(s.preco);
  cel.title = `${s.base} · ${tx().mercadoDica[estado]}`;
  const seta = estado === "sobe" ? "▲ " : estado === "desce" ? "▼ " : "";
  const topo = doc.createElement("span");
  topo.textContent = `${seta}${reais(s.preco)}`;
  topo.style.cssText = `color:${COR[estado]};font-weight:600;`;
  let liq: number | null = null;
  try {
    liq = liquidoDe(s.preco, regra);
  } catch {
    liq = null;
  }
  const baixo = doc.createElement("span");
  baixo.textContent = liq === null ? "" : `(${reais(liq)})`;
  baixo.style.cssText = "color:#AFAFAF;";
  cel.append(topo, doc.createElement("br"), baixo);
}

/** Média das últimas vendas do dia (`null` = sem vendas nas últimas 24 h). */
export function escreverMedia(doc: Document, a: AnuncioLinha, m: { preco: number; amostra: number } | null): void {
  const cel = celulaExtra(doc, a.row, { coluna: "sv-med", cel: "sv-merc-med", cab: "sv-merc-cab-med", rotulo: tx().mediaCab });
  if (!cel) return;
  cel.replaceChildren();
  cel.title = m ? tx().mediaDica(m.amostra) : tx().mediaSem;
  if (!m) {
    cel.textContent = "—";
    return;
  }
  const topo = doc.createElement("span");
  topo.textContent = reais(m.preco);
  const baixo = doc.createElement("span");
  baixo.textContent = tx().mediaVendas(m.amostra);
  baixo.style.cssText = "color:#8f98a0;font-size:11px;";
  cel.append(topo, doc.createElement("br"), baixo);
}

/** Coluna "%": variação do preço anunciado para a média das últimas vendas. */
export function escreverVariacao(doc: Document, a: AnuncioLinha, preco: number | null, ultimas: number | null): void {
  const cel = celulaExtra(doc, a.row, { coluna: "sv-pct", cel: "sv-merc-pct", cab: "sv-merc-cab-pct", rotulo: "%", dica: tx().variacaoDica });
  if (!cel) return;
  const v = variacaoPct(preco, ultimas);
  cel.replaceChildren();
  if (v === null) {
    cel.textContent = "—";
    cel.dataset.estado = "sem";
    cel.title = tx().variacaoDica;
    return;
  }
  const estado = v >= 3 ? "sobe" : v <= -3 ? "desce" : "ok";
  cel.dataset.estado = estado;
  cel.title = `${tx().variacaoDica} · ${estado === "sobe" ? tx().variacaoSobe : estado === "desce" ? tx().variacaoDesce : tx().variacaoOk}`;
  const t = doc.createElement("span");
  t.textContent = formatarVariacao(v);
  t.style.cssText = `color:${COR[estado]};font-weight:600;`;
  cel.append(t);
}

// ---- ordenar ----

/** Célula do cabeçalho onde caiu o clique (filho direto da linha de cabeçalho), ou null. */
function celulaDoCabecalho(alvo: EventTarget | null): HTMLElement | null {
  let el = alvo instanceof Element ? alvo : null;
  while (el?.parentElement) {
    const pai = el.parentElement;
    const g = pai.parentElement as HTMLElement | null;
    if (g && g.matches('[style*="nameblock-start"], [data-sv-grade]') && cabecalhoDe(g) === pai) return el as HTMLElement;
    el = pai;
  }
  return null;
}

/** Qual coluna do cabeçalho recebeu o clique (preço, data ou a do perfil); null fora delas. */
export function chaveDoCabecalho(alvo: EventTarget | null): ChaveOrdem | null {
  const cel = celulaDoCabecalho(alvo);
  if (!cel) return null;
  if (cel.classList.contains("sv-merc-cab")) return "sugerido";
  const c = colunaDe(cel);
  return c === "price" ? "preco" : c === "date" ? "data" : null;
}

function celulasOrdenaveis(doc: Document, chave: ChaveOrdem | null): HTMLElement[] {
  const saida: HTMLElement[] = [];
  for (const g of acharGrades(doc)) {
    const cab = cabecalhoDe(g);
    if (!cab) continue;
    for (const c of cab.children as HTMLCollectionOf<HTMLElement>) {
      const k = c.classList.contains("sv-merc-cab") ? "sugerido" : colunaDe(c) === "price" ? "preco" : colunaDe(c) === "date" ? "data" : null;
      if (k && (chave === null || k === chave)) saida.push(c);
    }
  }
  return saida;
}

/** Cabeçalhos clicáveis ganham cursor de mão e dica. */
export function tornarClicaveis(doc: Document): void {
  for (const h of celulasOrdenaveis(doc, null)) {
    if (h.dataset.svOrd) continue;
    h.dataset.svOrd = "1";
    h.style.cursor = "pointer";
    h.title ||= tx().ordenarDica;
  }
}

/** Seta ▲/▼ só no cabeçalho ordenado; `chave` null tira todas. */
export function marcarSeta(doc: Document, chave: ChaveOrdem | null, dir: Direcao): void {
  for (const x of doc.querySelectorAll(".sv-seta")) x.remove();
  if (!chave) return;
  for (const h of celulasOrdenaveis(doc, chave)) {
    const seta = doc.createElement("span");
    seta.className = "sv-seta";
    seta.textContent = dir === "asc" ? "▲" : "▼";
    seta.style.marginLeft = "4px";
    h.append(seta);
  }
}

/** Texto do cabeçalho da coluna (o da Steam, no idioma da página), sem a seta. */
export function rotuloDoCabecalho(doc: Document, chave: ChaveOrdem): string | null {
  const h = celulasOrdenaveis(doc, chave)[0];
  if (!h) return null;
  const copia = h.cloneNode(true) as HTMLElement;
  for (const x of copia.querySelectorAll(".sv-seta")) x.remove();
  return copia.textContent?.trim() || null;
}

export interface ValoresLinha {
  preco: number | null;
  data: number | null;
  sugerido: number | null;
}

export function valoresDaLinha(a: AnuncioLinha): ValoresLinha {
  const sug = Number(a.row.querySelector<HTMLElement>(":scope > .sv-merc-cel")?.dataset.sug);
  return { preco: a.preco, data: a.criado, sugerido: Number.isFinite(sug) && sug > 0 ? sug : null };
}

/** Ordem visual pelo CSS `order` (o DOM do React fica intacto): cabeçalho no topo, linhas na ordem dada, o resto no fim. */
export function ordenarLinhas(g: HTMLElement, linhas: HTMLElement[]): void {
  const pos = new Map(linhas.map((r, i) => [r, i + 1]));
  const cab = cabecalhoDe(g);
  for (const c of g.children as HTMLCollectionOf<HTMLElement>) {
    c.style.order = c === cab ? "-1" : String(pos.get(c) ?? 999_999);
  }
}

// ---- Relistar ----

const CSS_RELISTAR = `
:host { all: initial; }
button { all: unset; box-sizing: border-box; padding: 6px 12px; border-radius: 4px; background: #5c7e10; color: #fff;
  font: 600 13px/1.3 "Motiva Sans", Arial, sans-serif; white-space: nowrap; cursor: pointer;
  transition: background .18s cubic-bezier(.2,.8,.2,1), transform .12s cubic-bezier(.2,.8,.2,1); }
button:hover { background: #79a51a; }
button:active { transform: scale(.94); }
button:focus-visible { outline: 2px solid #a4d007; outline-offset: 2px; }
button[aria-disabled="true"] { background: #3d4450; color: #c6d4df; cursor: default; transform: none; }
@media (prefers-reduced-motion: reduce) { button { transition: none; } }`;

const botoesRelistar = new WeakMap<Element, HTMLButtonElement>();

/**
 * Botão "Relistar" ao lado do Modify, num shadow root fechado (o CSS e o JS da página não o alcançam). Cria uma vez;
 * `preco` (comprador, centavos) vai na dica; null esconde o botão.
 */
export function mostrarRelistar(doc: Document, row: HTMLElement, preco: number | null, aoClicar: (confiavel: boolean) => void): HTMLElement | null {
  const cel = celula(row, "modify");
  if (!cel) return null;
  let host = cel.querySelector<HTMLElement>(":scope > .sv-relistar");
  if (!host) {
    host = doc.createElement("span");
    host.className = "sv-relistar";
    cel.style.display = "flex";
    cel.style.alignItems = "center";
    cel.style.gap = "6px";
    const raiz = host.attachShadow({ mode: "closed" });
    const estilo = doc.createElement("style");
    estilo.textContent = CSS_RELISTAR;
    const botao = doc.createElement("button");
    botao.type = "button";
    raiz.append(estilo, botao);
    botoesRelistar.set(host, botao);
    const alvo = host;
    botao.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (alvo.getAttribute("aria-disabled") !== "true") aoClicar(e.isTrusted);
    });
    cel.append(host);
    rotular(host, tx().relistar);
  }
  host.hidden = preco === null;
  host.title = preco === null ? "" : `${tx().relistarPor(reais(preco))} · ${tx().relistarDica}`;
  return host;
}

function rotular(host: HTMLElement, texto: string): void {
  host.dataset.rotulo = texto;
  const b = botoesRelistar.get(host);
  if (b) b.textContent = texto;
}

/** Rótulo do botão durante o trabalho / resultado; `texto` null volta ao padrão. */
export function textoRelistar(row: HTMLElement, texto: string | null, ocupado: boolean): void {
  const host = row.querySelector<HTMLElement>(".sv-relistar");
  if (!host) return;
  rotular(host, texto ?? tx().relistar);
  const b = botoesRelistar.get(host);
  if (ocupado) {
    host.setAttribute("aria-disabled", "true");
    b?.setAttribute("aria-disabled", "true");
  } else {
    host.removeAttribute("aria-disabled");
    b?.removeAttribute("aria-disabled");
  }
}
