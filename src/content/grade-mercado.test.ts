import { afterEach, describe, expect, it, vi } from "vitest";
import { definirIdioma } from "../core/i18n.ts";
import { REGRA_PADRAO } from "../core/tipos.ts";
import {
  acharGrades,
  chaveDoCabecalho,
  dadosDoFiber,
  escreverMedia,
  escreverSugestao,
  escreverVariacao,
  lerAnuncios,
  marcarCarregando,
  marcarSeta,
  mostrarRelistar,
  ordenarLinhas,
  prepararGrade,
  textoRelistar,
  valoresDaLinha,
  type DadosFiber,
} from "./grade-mercado.ts";

afterEach(() => definirIdioma("pt"));

/** Estrutura da página nova (/market/activelistings, nov/2026): grid com colunas nomeadas, linhas em subgrid; classes da Steam são hashes. */
const COLUNAS =
  "--grid-columns: [nameblock-start] minmax(max-content, 1fr) [nameblock-end date-start] max-content [date-end price-start] max-content [price-end recent-start] max-content [recent-end modify-start] max-content [modify-end]; --grid-rows: max-content;";

const linha = (appid: string, nome: string, comprador: string, vendedor: string, comLink = true): string => `
<div class="QFIvh9bCMN0- hQRIBSbzp-8-" style="--position: relative; --grid-column: 1/-1; --grid-columns: subgrid;">
  <div class="JMTVGyCiKUY-" style="--grid-column: nameblock;">
    <div class="MLQK2SbHPJw-">${comLink ? `<a class="SxMdVrGe9aY-" href="https://steamcommunity.com/market/listings/${appid}/${encodeURIComponent(nome)}"><img></a>` : "<img>"}</div>
    <div class="EnFuoPFRUQw-">${comLink ? `<a class="h9k0m4mdzeY-" href="https://steamcommunity.com/market/listings/${appid}/${encodeURIComponent(nome)}">${nome}</a>` : nome}
      <div><span>Steam Community Items</span></div></div>
  </div>
  <div class="JMTVGyCiKUY-" style="--grid-column: date;"><span class="IokSIloSPlA-">14 de nov. de 2026</span></div>
  <div class="JMTVGyCiKUY-" style="--grid-column: price;"><div class="EnFuoPFRUQw-">
    <div class="EnFuoPFRUQw-"><div class="tool-tip-source"><span class="h9k0m4mdzeY-">${comprador}</span></div></div>
    <span class="IokSIloSPlA-"><div class="tool-tip-source"><span class="h9k0m4mdzeY-">${vendedor}</span></div></span>
  </div></div>
  <div class="JMTVGyCiKUY-" style="--grid-column: recent;"><span class="IokSIloSPlA-">R$ 0,34</span></div>
  <div class="JMTVGyCiKUY-" style="--grid-column: modify;"><button class="inqz7Zdx9Xg-">Modify</button></div>
  <div class="_6ogph74EeuE-" style="--item-color: rgb(80, 80, 80);"></div>
</div>`;

const pagina = (): string => `
<div class="Cq7FQuRHhs0-">
  <div class="KHOD4K-lWWs- _2GVSg8ucdBQ-" style="${COLUNAS}">
    <div class="BPTxiJF58z0-" style="--grid-column: 1/-1; --grid-columns: subgrid;">
      <div class="JMTVGyCiKUY-" style="--grid-column: nameblock;"><span>Name</span></div>
      <div class="JMTVGyCiKUY-" style="--grid-column: date;"><span>Listed on</span></div>
      <div class="JMTVGyCiKUY-" style="--grid-column: price;"><span>Asking price</span></div>
      <div class="JMTVGyCiKUY-" style="--grid-column: recent;"><span>Typical price</span></div>
    </div>
    ${linha("730", "Sticker | Snappi | Paris 2023", "R$ 0,27", "R$ 0,24")}
    ${linha("753", "The Heavy", "R$ 1.234,50", "R$ 1.073,49")}
    ${linha("730", "Sem Link", "R$ 5,00", "R$ 4,35", false)}
    <div></div>
  </div>
</div>`;

const montar = () => {
  document.body.innerHTML = pagina();
  return lerAnuncios(document);
};
const linhaN = (i: number) => lerAnuncios(document)[i]!.row;

describe("acharGrades / lerAnuncios", () => {
  it("acha a grade dos anúncios pelas colunas nomeadas (não por classe)", () => {
    document.body.innerHTML = pagina() + `<div style="--grid-columns: 1fr 1fr"></div>`;
    expect(acharGrades(document)).toHaveLength(1);
  });
  it("lê appid, nome, preço do comprador e líquido (centavos) das linhas com link do item; ignora cabeçalho e linha sem link", () => {
    const a = montar();
    expect(a.map((x) => [x.appid, x.nome, x.preco, x.liquido])).toEqual([
      ["730", "Sticker | Snappi | Paris 2023", 27, 24],
      ["753", "The Heavy", 123450, 107349],
    ]);
  });
  it("não usa href de outro site", () => {
    document.body.innerHTML = pagina().replaceAll("https://steamcommunity.com/market/listings/730/", "https://evil.example/market/listings/730/");
    expect(lerAnuncios(document).map((x) => x.nome)).toEqual(["The Heavy"]);
  });
  it("com os dados do React (listingid, preço exato, criação, seção), eles valem sobre o texto", () => {
    document.body.innerHTML = pagina();
    const props = vi.fn((row: HTMLElement): DadosFiber | null =>
      row === linhaN(0) ? { listingId: "8649020545109982964", preco: 30, liquido: 26, criado: 1794697102000, secao: "active" } : null,
    );
    const [a, b] = lerAnuncios(document, props);
    expect(a).toMatchObject({ listingId: "8649020545109982964", preco: 30, liquido: 26, criado: 1794697102000, secao: "active" });
    expect(b).toMatchObject({ listingId: null, preco: 123450, criado: null, secao: null });
  });
});

describe("dadosDoFiber (props do React, valores da página = não confiáveis)", () => {
  const ok = { listing: { listingid: "8649020545109982964", price: "38", fee: "12", time_created: 1794697102 } };
  it("lê listingid, preço do comprador (price + fee), líquido, criação e seção", () => {
    expect(dadosDoFiber(ok, "active")).toEqual({ listingId: "8649020545109982964", preco: 50, liquido: 38, criado: 1794697102000, secao: "active" });
  });
  it("usa o market_hash_name da descrição (o link novo do CS2 traz um código do grupo)", () => {
    const com = { ...ok, description: { market_hash_name: "Sticker | X" } };
    expect(dadosDoFiber(com, "active")?.nome).toBe("Sticker | X");
  });
  it("listingid fora do formato ou preço inválido: null", () => {
    expect(dadosDoFiber({ listing: { ...ok.listing, listingid: "1'],*" } }, "active")).toBeNull();
    expect(dadosDoFiber({ listing: { ...ok.listing, price: "-5" } }, "active")).toBeNull();
    expect(dadosDoFiber({ listing: { ...ok.listing, fee: "abc" } }, "active")).toBeNull();
    expect(dadosDoFiber(null, "active")).toBeNull();
    expect(dadosDoFiber("x", "active")).toBeNull();
  });
  it("seção desconhecida vira null; criação inválida vira null sem derrubar o resto", () => {
    expect(dadosDoFiber({ listing: { ...ok.listing, time_created: "x" } }, "<b>")).toMatchObject({ secao: null, criado: null, preco: 50 });
  });
});

describe("prepararGrade (colunas novas entre o preço e o preço típico)", () => {
  it("acrescenta as trilhas sv-med, sv-pct e sv-sug depois de price, com !important; idempotente", () => {
    document.body.innerHTML = pagina();
    const [g] = acharGrades(document);
    prepararGrade(g!);
    prepararGrade(g!);
    const v = g!.style.getPropertyValue("grid-template-columns");
    expect(v).toContain("[price-end sv-med-start]");
    expect(v).toContain("[sv-sug-end recent-start]");
    expect(v.match(/sv-med-start/g)).toHaveLength(1);
    expect(g!.style.getPropertyPriority("grid-template-columns")).toBe("important");
  });
  it("sem a coluna price no molde da Steam: não mexe", () => {
    document.body.innerHTML = `<div style="--grid-columns: [nameblock-start] 1fr [nameblock-end]"></div>`;
    const g = document.querySelector<HTMLElement>("div")!;
    prepararGrade(g);
    expect(g.style.getPropertyValue("grid-template-columns")).toBe("");
  });
});

describe("colunas do steamarket", () => {
  it("cabeçalho com o nome do perfil na coluna sv-sug; célula da linha na mesma coluna, com … enquanto carrega", () => {
    const [a] = montar();
    marcarCarregando(document, a!, "Máximo");
    const cab = document.querySelector<HTMLElement>(".sv-merc-cab")!;
    expect(cab.textContent).toBe("Máximo");
    expect(cab.style.gridColumn).toBe("sv-sug");
    const cel = a!.row.querySelector<HTMLElement>(".sv-merc-cel")!;
    expect(cel.textContent).toBe("…");
    expect(cel.style.gridColumn).toBe("sv-sug");
    // na 1ª linha do subgrid: sem isso o auto-posicionamento joga a célula numa linha nova (vem depois de "modify" no DOM)
    expect(cel.style.gridRow).toBe("1");
    expect(cab.style.gridRow).toBe("1");
  });
  it("sugestão acima/abaixo/perto do anunciado: sobe/desce/ok; sem histórico: traço; sem duplicar", () => {
    const [a, b] = montar();
    escreverSugestao(document, a!, { preco: 50, base: "percentil 90" }, "Máximo", REGRA_PADRAO);
    const cel = a!.row.querySelector<HTMLElement>(".sv-merc-cel")!;
    expect(cel.textContent).toContain("R$ 0,50");
    expect(cel.dataset.estado).toBe("sobe");
    expect(cel.title).toContain("percentil 90");
    escreverSugestao(document, a!, { preco: 20, base: "x" }, "Máximo", REGRA_PADRAO);
    expect(cel.dataset.estado).toBe("desce");
    escreverSugestao(document, b!, { preco: 123450, base: "x" }, "Máximo", REGRA_PADRAO);
    expect(b!.row.querySelector<HTMLElement>(".sv-merc-cel")!.dataset.estado).toBe("ok");
    escreverSugestao(document, a!, null, "Máximo", REGRA_PADRAO);
    expect(cel.textContent).toBe("—");
    expect(a!.row.querySelectorAll(".sv-merc-cel")).toHaveLength(1);
    expect(document.querySelectorAll(".sv-merc-cab")).toHaveLength(1);
  });
  it("texto vindo de fora entra como texto, nunca como HTML", () => {
    const [a] = montar();
    escreverSugestao(document, a!, { preco: 50, base: "<img src=x onerror=alert(1)>" }, "<b>M</b>", REGRA_PADRAO);
    expect(a!.row.querySelector(".sv-merc-cel img")).toBeNull();
    expect(document.querySelector(".sv-merc-cab b")).toBeNull();
  });
  it("média das últimas vendas e % nas colunas sv-med e sv-pct, com cabeçalho uma vez", () => {
    const [a] = montar();
    escreverMedia(document, a!, { preco: 41, amostra: 3 });
    escreverVariacao(document, a!, 27, 41);
    const med = a!.row.querySelector<HTMLElement>(".sv-merc-med")!;
    expect(med.style.gridColumn).toBe("sv-med");
    expect(med.firstElementChild!.textContent).toBe("R$ 0,41");
    expect(med.textContent).toContain("3 vendas");
    const pct = a!.row.querySelector<HTMLElement>(".sv-merc-pct")!;
    expect(pct.style.gridColumn).toBe("sv-pct");
    expect(pct.textContent).toBe("+52%");
    expect(pct.dataset.estado).toBe("sobe");
    escreverMedia(document, a!, null);
    escreverVariacao(document, a!, 27, null);
    expect(med.textContent).toBe("—");
    expect(pct.textContent).toBe("—");
    expect(document.querySelectorAll(".sv-merc-cab-med")).toHaveLength(1);
    expect(document.querySelector(".sv-merc-cab-pct")!.textContent).toBe("%");
  });
});

describe("ordenar pelo cabeçalho (sem mover nós do React: só CSS order)", () => {
  it("chaveDoCabecalho: preço, data e a coluna do perfil; nome e linhas não", () => {
    const [a] = montar();
    marcarCarregando(document, a!, "Máximo");
    const cab = document.querySelector(".BPTxiJF58z0-")!;
    const c = (col: string) => cab.querySelector(`[style*="--grid-column: ${col}"] span`);
    expect(chaveDoCabecalho(c("price"))).toBe("preco");
    expect(chaveDoCabecalho(c("date"))).toBe("data");
    expect(chaveDoCabecalho(cab.querySelector(".sv-merc-cab"))).toBe("sugerido");
    expect(chaveDoCabecalho(c("nameblock"))).toBeNull();
    expect(chaveDoCabecalho(a!.row.querySelector('[style*="--grid-column: price"] span'))).toBeNull();
    expect(chaveDoCabecalho(null)).toBeNull();
  });
  it("valoresDaLinha: preço, criação e sugestão", () => {
    const [a] = montar();
    escreverSugestao(document, a!, { preco: 50, base: "x" }, "Máximo", REGRA_PADRAO);
    expect(valoresDaLinha({ ...a!, criado: 123 })).toEqual({ preco: 27, data: 123, sugerido: 50 });
  });
  it("ordenarLinhas põe order nas linhas na ordem dada e mantém o cabeçalho no topo; a ordem do DOM não muda", () => {
    const [a, b] = montar();
    const [g] = acharGrades(document);
    const antes = [...g!.children];
    ordenarLinhas(g!, [b!.row, a!.row]);
    expect(b!.row.style.order).toBe("1");
    expect(a!.row.style.order).toBe("2");
    expect((g!.firstElementChild as HTMLElement).style.order).toBe("-1");
    expect([...g!.children]).toEqual(antes);
  });
  it("marcarSeta: só um cabeçalho com seta; null tira todas", () => {
    const [a] = montar();
    marcarCarregando(document, a!, "Máximo");
    marcarSeta(document, "preco", "asc");
    marcarSeta(document, "data", "desc");
    expect([...document.querySelectorAll(".sv-seta")].map((e) => e.textContent)).toEqual(["▼"]);
    marcarSeta(document, null, "asc");
    expect(document.querySelectorAll(".sv-seta")).toHaveLength(0);
  });
});

describe("botão Relistar (ao lado do Modify)", () => {
  it("entra na célula do Modify, uma vez só, com o preço na dica; clique chama o callback", () => {
    montar();
    const row = linhaN(0);
    const cb = vi.fn();
    mostrarRelistar(document, row, 50, cb);
    mostrarRelistar(document, row, 55, cb);
    const bs = row.querySelectorAll<HTMLElement>('[style*="--grid-column: modify"] .sv-relistar');
    expect(bs).toHaveLength(1);
    expect(bs[0]!.title).toContain("R$ 0,55");
    expect(bs[0]!.hidden).toBe(false);
    expect(bs[0]!.dataset.rotulo).toBe("Relistar");
  });
  it("sem sugestão: escondido; textoRelistar troca o rótulo e trava", () => {
    montar();
    const row = linhaN(0);
    mostrarRelistar(document, row, null, vi.fn());
    const b = row.querySelector<HTMLElement>(".sv-relistar")!;
    expect(b.hidden).toBe(true);
    mostrarRelistar(document, row, 50, vi.fn());
    textoRelistar(row, "…", true);
    expect(b.dataset.rotulo).toBe("…");
    expect(b.getAttribute("aria-disabled")).toBe("true");
    textoRelistar(row, null, false);
    expect(b.dataset.rotulo).toBe("Relistar");
    expect(b.getAttribute("aria-disabled")).toBeNull();
  });
});
