/**
 * Content script do mercado (/market/*). Desde nov/2026 a página é um app React (rota /market/activelistings, trocada
 * sem recarregar): a extensão espera a hidratação, lê o contexto do UserConfig/SSR/cookie e trabalha sobre o grid de
 * anúncios sem mover nós do React (colunas = trilhas extras do grid; ordenação = CSS `order`).
 */
import type { Resposta } from "../background/roteador.ts";
import { definirIdioma, idioma, lerIdioma, tx, type Idioma } from "../core/i18n.ts";
import { caixaMercado, montarLogoMercado } from "./logo-mercado.ts";
import { relistarAnuncio, retomarRelistagem, type DepsRelistar, type Pendencia, type ResultadoRelistar } from "./relistar.ts";
import { criarPendentes } from "./pendentes.ts";
import { montarTotais, type Totais } from "./totais-mercado.ts";
import { totalAnunciado, totalSugerido } from "../core/totais-anuncios.ts";
import { inventario as inventarioDe, listarAnuncios, removerAnuncio, vender, type Anuncio } from "../steam/cliente.ts";
import type { DadosPreco } from "../background/roteador.ts";
import { mediaUltimasVendas } from "../core/historico.ts";
import { lerPerfil, precoPaciente, type Perfil } from "../core/preco-paciente.ts";
import { menorTotal } from "../core/taxas.ts";
import type { Ponto } from "../core/tipos.ts";
import { lerContextoMercado } from "./contexto.ts";
import { ordenarAnuncios, type Direcao } from "../core/ordem-anuncios.ts";
import { fetchDaPagina } from "./fetch-pagina.ts";
import { criarCarregador } from "./carregador-historicos.ts";
import { criarAnel } from "./anel.ts";
import { chaveDoAnuncio, linhasParaSomar, type LinhaLida } from "./mercado.ts";
import {
  acharGrades,
  chaveDoCabecalho,
  dadosDoFiber,
  escreverMedia,
  escreverSugestao,
  escreverVariacao,
  lerAnuncios as lerAnunciosDaGrade,
  marcarCarregando,
  marcarSeta,
  mostrarRelistar,
  ordenarLinhas,
  prepararGrade,
  rotuloDoCabecalho,
  textoRelistar,
  tornarClicaveis,
  valoresDaLinha,
  type AnuncioLinha,
  type ChaveOrdem,
  type DadosFiber,
} from "./grade-mercado.ts";

/** Só carteira BRL (7), como no resto da extensão. */
const MOEDA_SUPORTADA = 7;
const GRUPO = "mercado";
const MAX_PAGINAS = 20;

type Pagina = Record<string, unknown>;
const janelaDaPagina = (): Pagina | undefined => (window as unknown as { wrappedJSObject?: Pagina }).wrappedJSObject ?? (window as unknown as Pagina);

/**
 * Dados do React da linha (listingid, preços, criação, seção). No Firefox as propriedades `__reactFiber$…` só aparecem
 * pelo wrappedJSObject (Xray); tudo que vem de lá é validado em `dadosDoFiber`.
 */
function lerReact(row: HTMLElement): DadosFiber | null {
  const w = (row as unknown as { wrappedJSObject?: Record<string, unknown> }).wrappedJSObject ?? (row as unknown as Record<string, unknown>);
  const k = Object.keys(w).find((x) => x.startsWith("__reactFiber$"));
  let f = (k ? w[k] : null) as { memoizedProps?: unknown; return?: unknown } | null;
  let listing: unknown = null;
  for (let i = 0; i < 40 && f && typeof f === "object"; i++) {
    const p = f.memoizedProps as Record<string, unknown> | null | undefined;
    if (p && typeof p === "object") {
      if (listing === null && "activeListing" in p) listing = p.activeListing;
      if (typeof p.category === "string") return dadosDoFiber(listing, p.category);
    }
    f = f.return as typeof f;
  }
  return dadosDoFiber(listing, null);
}

const lerAnuncios = (): AnuncioLinha[] => lerAnunciosDaGrade(document, lerReact);

async function esperarHidratacao(): Promise<boolean> {
  for (let i = 0; i < 120; i++) {
    const ssr = janelaDaPagina()?.SSR as { hydrated?: unknown } | undefined;
    if (ssr?.hydrated === true) return true;
    await new Promise((ok) => setTimeout(ok, 250));
  }
  return false;
}

async function principal(): Promise<void> {
  if (!(await esperarHidratacao())) return; // mexer antes faz a hidratação do React falhar (ou apagar o que entrou)
  const pagina = janelaDaPagina();
  const ctx = pagina ? lerContextoMercado(pagina, document.cookie) : null;
  if (!ctx || ctx.moeda !== MOEDA_SUPORTADA) return;
  const enviar = (m: unknown) => browser.runtime.sendMessage(m) as Promise<Resposta>;

  // armazenamento indisponível (janela privada, perfil corrompido): segue com os padrões, como no inventário
  const salvo: Record<string, unknown> = await browser.storage.local.get(["perfil", "idioma", "semTrava"]).catch(() => ({}));
  let perfil: Perfil = lerPerfil(salvo.perfil);
  let semTrava = salvo.semTrava === true;
  definirIdioma(lerIdioma(salvo.idioma, browser.i18n.getUILanguage()));
  const nomePerfil = (): string => ({ rapido: tx().perfilRapido, paciente: tx().perfilPaciente, maximo: tx().perfilMaximo })[perfil];

  /** histórico (ou null: sem histórico / erro) de cada item, pela chave appid:nome */
  const historicos = new Map<string, Ponto[] | null>();
  const chave = (a: { appid: string; nome: string }) => `${a.appid}:${a.nome}`;

  const sugestaoDe = (h: Ponto[] | null | undefined, p: Perfil = perfil) => {
    const s = h ? precoPaciente(h, Date.now(), p) : null;
    // o mínimo da Steam vale: abaixo dele a venda é recusada
    return s ? { preco: Math.max(s.preco, menorTotal(ctx.regra)), base: s.base, q: s.q } : null;
  };

  function desenhar(a: AnuncioLinha): void {
    const h = historicos.get(chave(a));
    if (h === undefined) return;
    const sug = sugestaoDe(h);
    escreverSugestao(document, a, sug, nomePerfil(), ctx!.regra);
    const media = h ? mediaUltimasVendas(h, Date.now()) : null;
    escreverMedia(document, a, media);
    escreverVariacao(document, a, a.preco, media?.preco ?? null);
    // Relistar só nos anúncios ativos (aguardando confirmação/em espera não têm esse caminho) e com o id do anúncio
    if (a.secao === "active" && a.listingId) mostrarRelistar(document, a.row, sug?.preco ?? null, (ok) => ok && void relistar(a));
  }

  const daPagina = (window as unknown as { content?: { fetch?: typeof fetch } }).content;
  const fetchPagina = fetchDaPagina((u, i) => (daPagina?.fetch ? daPagina.fetch(u, i) : fetch(u, i)));

  /** Anúncios ativos, página a página; `parar` devolve true quando já achou. Erro de rede/formato lança. */
  const anunciosAtivos = (parar?: (pagina: Anuncio[]) => boolean) =>
    listarAnuncios(fetchPagina, "active", { maxPaginas: MAX_PAGINAS, esperar: (ms) => new Promise((ok) => setTimeout(ok, ms)), parar });

  /** Dependências do relistar para um item (a linha na tela ou uma pendência guardada). */
  function depsRelistar(a: { appid: string; nome: string; contextid?: string }): DepsRelistar {
    const ctxVenda = { sessionid: ctx!.sessionid, steamid: ctx!.steamid };
    const contextid = a.appid === "753" ? "6" : "2"; // itens da comunidade (753) vivem no contexto 6
    return {
      regra: ctx!.regra,
      travar: !semTrava,
      menorAnuncio: async () => {
        const resp = await enviar({ tipo: "preco", appid: a.appid, nome: a.nome, moeda: ctx!.moeda, pais: ctx!.pais, grupoId: GRUPO });
        if (!resp.ok) throw new Error(resp.mensagem ?? resp.erro ?? tx().erroInterno);
        return (resp.dados as DadosPreco).visao.menorAnuncio;
      },
      remover: (id) => removerAnuncio(fetchPagina, ctxVenda, id),
      inventario: () => inventarioDe(fetchPagina, ctx!.steamid, a.appid, contextid),
      vender: (ativo, liquido) => vender(fetchPagina, ctxVenda, ativo, liquido),
      esperar: (ms) => new Promise((ok) => setTimeout(ok, ms)),
      anuncio: async (id) => {
        // confere o anúncio em todas as páginas; erro de rede/formato aborta o relistar
        const { lista, completo } = await anunciosAtivos((p) => p.some((x) => x.listingId === id));
        const achado = lista.some((x) => x.listingId === id);
        // lista cortada no teto de páginas: "não achei" não quer dizer que o anúncio sumiu
        if (!achado && !completo) throw new Error(tx().anunciosIncompletos);
        return chaveDoAnuncio(lista, id);
      },
      guardar: (p) => pendentes.guardar(p),
      esquecer: (id) => pendentes.esquecer(id),
    };
  }

  /** um relistar por vez (linha ou pendência) */
  let relistando = false;
  const pendentes = criarPendentes(document, browser.storage.local, ctx.steamid, async (p: Pendencia): Promise<ResultadoRelistar | null> => {
    if (relistando) return null;
    relistando = true;
    try {
      return await retomarRelistagem(depsRelistar(p), p);
    } finally {
      relistando = false;
      pendentes.terminou(p.listingId);
    }
  });
  await pendentes.carregar();

  /** Remove o anúncio e lista o item de novo pelo preço sugerido. */
  async function relistar(a: AnuncioLinha): Promise<void> {
    if (relistando || !a.listingId) return;
    const listingId = a.listingId;
    // preço recalculado agora, do histórico guardado no content script (nem do DOM, nem do cache do total)
    const h = historicos.get(chave(a));
    const s = sugestaoDe(h);
    const preco = s?.preco ?? null;
    const q = s?.q ?? 0.5;
    if (preco === null || !Number.isSafeInteger(preco) || preco <= 0) return;
    relistando = true;
    pendentes.ocupar(listingId);
    textoRelistar(a.row, "…", true);
    try {
      const r = await relistarAnuncio(depsRelistar(a), {
        listingId,
        appid: a.appid,
        nome: a.nome,
        preco,
        fonte: q > 0.5 ? "ajustado" : "steam",
        meuPreco: a.preco,
        mediana: sugestaoDe(h, "rapido")?.preco ?? null,
      });
      const b = a.row.querySelector<HTMLElement>(".sv-relistar");
      if (r.ok) {
        textoRelistar(a.row, r.precisaConfirmar ? tx().relistarOkConfirmar : tx().relistarOk, true);
        if (b) b.title = "";
        a.row.style.opacity = ".55"; // o anúncio antigo não existe mais; o novo aparece ao recarregar
      } else {
        textoRelistar(a.row, r.removido ? "!" : null, !!r.removido);
        if (b) b.title = r.motivo;
        avisar(a.row, r.motivo);
        if (r.removido) a.row.style.opacity = ".55";
      }
    } finally {
      relistando = false;
      pendentes.terminou(listingId);
    }
  }

  /** Aviso temporário dentro da linha (ocupa a largura toda do subgrid, embaixo); nunca como irmão de nós do React. */
  function avisar(row: HTMLElement, texto: string): void {
    const aviso = document.createElement("div");
    aviso.textContent = texto;
    aviso.style.cssText = "grid-column:1/-1;color:#e8a33d;font-size:12px;padding:4px 12px;";
    row.append(aviso);
    window.setTimeout(() => aviso.remove(), 20_000);
  }

  /** true quando a Steam respondeu sem sessão ou limitou seguido demais: não insistir */
  let limitou = false;
  let aoProgresso: ((feitos: number, total: number) => void) | null = null;
  const progresso = (linhas: AnuncioLinha[]) => {
    if (!aoProgresso) return;
    const chaves = new Set(linhas.map(chave));
    aoProgresso([...chaves].filter((c) => historicos.has(c)).length, chaves.size);
  };

  /** Pinta as linhas na tela: "…" enquanto carrega, o resultado quando já tem. */
  function pintarPagina(): void {
    const anuncios = lerAnuncios();
    for (const g of acharGrades(document)) prepararGrade(g);
    tornarClicaveis(document);
    progresso(anuncios);
    for (const a of anuncios) {
      if (!a.row.querySelector(":scope > .sv-merc-cel")) marcarCarregando(document, a, nomePerfil());
      a.row.dataset.svVisto = "1"; // linha já tratada: o observador não recomeça a fila por ela
      if (historicos.has(chave(a))) desenhar(a);
    }
    tornarClicaveis(document);
  }

  // Uma fila só para a tela e para o total de todas as páginas.
  const carregador = criarCarregador({
    pedir: (p) => enviar({ tipo: "historico", appid: p.appid, nome: p.nome, grupoId: GRUPO }),
    esperar: (ms) => new Promise((ok) => window.setTimeout(ok, ms)),
    tem: (k) => historicos.has(k),
    chavesDaPagina: () => lerAnuncios().map(chave),
    chavesTodas: () => linhasTodas.map((l) => l.chave).filter((k): k is string => k !== null),
    aoCarregar: (k, h) => {
      historicos.set(k, h);
      // só a linha do item que chegou (redesenhar a tela toda a cada item custava O(n²))
      const linhas = lerAnuncios();
      for (const a of linhas) if (chave(a) === k) desenhar(a);
      progresso(linhas);
      atualizarTotais();
    },
    aoParar: () => {
      // o que falta fica sem sugestão em vez de insistir
      limitou = true;
      for (const a of lerAnuncios()) if (!historicos.has(chave(a))) escreverSugestao(document, a, null, nomePerfil(), ctx!.regra);
    },
  });
  const carregar = async (): Promise<void> => {
    pintarPagina(); // linhas novas ganham "…" já, mesmo com a fila andando
    await carregador.rodar();
    pintarPagina();
    // linhas trazidas pelo scroll entram na ordem sem sugestão (fim); com os históricos chegados, reordena
    if (ordem?.chave === "sugerido") aplicarOrdem();
  };

  // ---- total de todos os anúncios (todas as páginas dos ativos) ----
  let linhasTodas: LinhaLida[] = [];
  let totais: Totais | null = null;
  /** sugerido por item e perfil, calculado uma vez (o total refaz a soma a cada item que chega) */
  const sugeridos = new Map<string, number | null>();
  function sugeridoDe(k: string | null): number | null {
    if (!k) return null;
    const h = historicos.get(k);
    if (h === undefined) return null; // ainda não carregou: não guarda
    const mk = `${perfil}|${k}`;
    const guardado = sugeridos.get(mk);
    if (guardado !== undefined) return guardado;
    const v = sugestaoDe(h)?.preco ?? null;
    sugeridos.set(mk, v);
    return v;
  }
  function atualizarTotais(): void {
    if (!totais || linhasTodas.length === 0) return;
    const chaves = new Set(linhasTodas.map((l) => l.chave).filter((k): k is string => k !== null));
    const feitos = [...chaves].filter((k) => historicos.has(k)).length;
    const sugerido = totalSugerido(linhasTodas.map((l) => ({ sugerido: sugeridoDe(l.chave) })), ctx!.regra);
    totais.atualizar({
      anunciado: totalAnunciado(linhasTodas, ctx!.regra),
      sugerido: sugerido.n > 0 ? sugerido : null,
      progresso: { feitos, total: chaves.size },
    });
  }

  let linhasTodasPedidas = false;
  let totaisFalharam = false;
  /** Lê todos os anúncios só para somar; erro aqui só troca os totais por um aviso (nunca mostra zero). */
  async function carregarLinhasTodas(): Promise<void> {
    if (linhasTodasPedidas) return;
    linhasTodasPedidas = true;
    try {
      linhasTodas = linhasParaSomar((await anunciosAtivos()).lista);
      atualizarTotais();
      mostrarOrdem();
      await carregar(); // a fila faz os da tela primeiro e depois os das outras páginas
    } catch {
      totaisFalharam = true;
      totais?.falhou();
    }
  }

  // ---- ordenar por preço, data ou pela coluna do perfil (só as linhas já carregadas pelo scroll da Steam) ----
  let ordem: { chave: ChaveOrdem; dir: Direcao } | null = null;
  let ocupado = false;
  const NOME_CHAVE = (c: ChaveOrdem): string => rotuloDoCabecalho(document, c) ?? nomePerfil();

  function status(texto: string | null, prog?: { feitos: number; total: number }): void {
    const caixa = caixaMercado(document);
    if (!caixa) return;
    let b = caixa.querySelector<HTMLElement>(":scope > .sv-merc-barra");
    if (texto === null) {
      b?.remove();
      return;
    }
    if (!b) {
      b = document.createElement("div");
      b.className = "sv-merc-barra";
      b.style.cssText = "flex-basis:100%;display:flex;gap:10px;align-items:center;justify-content:flex-end;font-size:12px;color:#8f98a0;";
      caixa.append(b);
    }
    b.replaceChildren(document.createTextNode(texto));
    if (prog) {
      const anel = criarAnel(document);
      anel.definir(prog.feitos, prog.total);
      b.prepend(anel.el);
    }
    if (ordem) {
      const v = document.createElement("a");
      v.href = "#";
      v.textContent = tx().ordenarVoltar;
      v.style.cssText = "color:#66c0f4;cursor:pointer;";
      v.addEventListener("click", (e) => {
        e.preventDefault();
        desfazerOrdem();
      });
      b.append(v);
    }
  }

  function mostrarOrdem(): void {
    if (!ordem) return;
    const n = lerAnuncios().filter((a) => a.secao !== "pendingconfirmation" && a.secao !== "onhold").length;
    const total = linhasTodas.length;
    const parcial = total > n ? ` · ${tx().ordenarParcial(n, total)}` : ` · ${n}`;
    status(`${tx().ordenadoPor} ${NOME_CHAVE(ordem.chave)} ${ordem.dir === "asc" ? "▲" : "▼"}${parcial}`);
  }

  function aplicarOrdem(): void {
    if (!ordem) return;
    const { chave: c, dir } = ordem;
    const todas = lerAnuncios();
    for (const g of acharGrades(document)) {
      const linhas = todas.filter((a) => a.row.parentElement === g);
      ordenarLinhas(g, ordenarAnuncios(linhas, (a) => valoresDaLinha(a)[c], dir).map((a) => a.row));
      for (const a of linhas) a.row.dataset.svOrdenada = "1";
    }
    marcarSeta(document, c, dir);
    mostrarOrdem();
  }

  function desfazerOrdem(): void {
    ordem = null;
    for (const g of acharGrades(document)) for (const c of g.children as HTMLCollectionOf<HTMLElement>) c.style.order = "";
    marcarSeta(document, null, "asc");
    status(null);
  }

  async function ordenarPor(c: ChaveOrdem): Promise<void> {
    if (ocupado) return;
    ocupado = true;
    try {
      const dir: Direcao = ordem && ordem.chave === c && ordem.dir === "asc" ? "desc" : "asc";
      if (c === "sugerido") {
        aoProgresso = (feitos, total) => status(`${tx().ordenarCalculando}…`, { feitos, total });
        try {
          for (let i = 0; i < 3; i++) {
            await carregar();
            if (limitou || lerAnuncios().every((a) => historicos.has(chave(a)))) break;
          }
        } finally {
          aoProgresso = null;
        }
      }
      ordem = { chave: c, dir };
      aplicarOrdem();
    } finally {
      ocupado = false;
    }
  }

  document.addEventListener("click", (e) => {
    if (!e.isTrusted) return;
    const c = chaveDoCabecalho(e.target);
    if (c) void ordenarPor(c);
  });

  /** Redesenha as sugestões e a ordem (perfil ou idioma trocado). */
  function redesenhar(): void {
    for (const a of lerAnuncios()) desenhar(a);
    if (ordem?.chave === "sugerido") aplicarOrdem();
    else if (ordem) mostrarOrdem();
  }

  // Logo do steamarket à direita das abas: menu de idioma e perfil; os totais ficam ao lado dele.
  const montarLogo = (): void => {
    if (!document.getElementById("sv-logo-mercado")) {
      montarLogoMercado(document, {
        atual: idioma,
        aoEscolher: (i: Idioma) => {
          definirIdioma(i);
          browser.storage.local.set({ idioma: i }).catch(() => undefined);
          redesenhar();
          pendentes.desenhar();
        },
        perfil: () => perfil,
        aoEscolherPerfil: (p) => {
          perfil = p;
          browser.storage.local.set({ perfil: p }).catch(() => undefined);
          redesenhar();
        },
      });
      totais = null; // a caixa é nova (rota trocada): os totais remontam nela
    }
    if (document.getElementById("sv-logo-mercado") && !totais) {
      totais = montarTotais(document);
      if (totaisFalharam) totais?.falhou();
      else atualizarTotais();
      if (ordem) mostrarOrdem();
    }
  };

  /** Uma passada sobre a página: só faz algo onde há grade de anúncios (a rota muda sem recarregar). */
  function olhar(): void {
    if (acharGrades(document).length === 0) return;
    montarLogo();
    void carregarLinhasTodas();
    for (const g of acharGrades(document)) prepararGrade(g); // o React pode ter recriado a grade
    const novas = lerAnuncios().filter((a) => !a.row.dataset.svVisto);
    if (ordem && lerAnuncios().some((a) => !a.row.dataset.svOrdenada)) aplicarOrdem(); // o scroll trouxe linhas novas
    // depois que a Steam limitou de vez, não recomeça a fila a cada mudança da página
    if (novas.length > 0 && !limitou) void carregar();
    else if (novas.length > 0) pintarPagina();
  }

  olhar();
  let timer: number | undefined;
  new MutationObserver(() => {
    window.clearTimeout(timer);
    timer = window.setTimeout(olhar, 400);
  }).observe(document.body, { childList: true, subtree: true });

  // Perfil, idioma ou trava trocados no inventário: refaz as sugestões sem pedir de novo.
  browser.storage.onChanged.addListener((m, area) => {
    if (area !== "local") return;
    if (pendentes.chave in m) void pendentes.carregar(); // outra aba relistou ou resolveu
    if ("semTrava" in m) semTrava = m.semTrava?.newValue === true;
    if ("idioma" in m) definirIdioma(lerIdioma(m.idioma?.newValue, browser.i18n.getUILanguage()));
    if ("perfil" in m || "idioma" in m) {
      if ("perfil" in m) perfil = lerPerfil(m.perfil?.newValue);
      redesenhar();
      pendentes.desenhar();
      if (totaisFalharam) totais?.falhou();
      else atualizarTotais();
    }
  });
}

void principal().catch(() => undefined);
