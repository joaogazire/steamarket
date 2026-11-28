/** Uma requisição por vez, pausa mínima entre elas e recuo exponencial em 429 (PRC-03, PRC-04, SEL-04). */

export class ErroLimite extends Error {
  constructor() {
    super("limite de requisições da Steam (429)");
    this.name = "ErroLimite";
  }
}

export class ErroCancelado extends Error {
  constructor() {
    super("tarefa cancelada");
    this.name = "ErroCancelado";
  }
}

export interface OpcoesFila {
  pausaMs?: number;
  agora?: () => number;
  dormir?: (ms: number) => Promise<void>;
  /** chamado com a espera (ms) sempre que a fila pausa por causa de um 429 */
  aoPausar?: (ms: number) => void;
}

/**
 * "alta" (venda) passa na frente das "normal" (jogo na tela), que passam na frente das "baixa" (busca de fundo).
 * FIFO dentro de cada nível; a tarefa que já está rodando não é interrompida.
 */
export type Prioridade = "alta" | "normal" | "baixa";
const NIVEL: Record<Prioridade, number> = { alta: 0, normal: 1, baixa: 2 };

export interface Fila {
  enfileirar<T>(tarefa: () => Promise<T>, grupoId?: string, prioridade?: Prioridade): Promise<T>;
  cancelar(grupoId: string): void;
}

const RECUO_MAX_MS = 60_000;
const RETENTATIVAS_429 = 8;
const MAX_NA_FILA = 200;

interface Item {
  tarefa: () => Promise<unknown>;
  grupoId: string | undefined;
  prioridade: Prioridade;
  ok: (v: unknown) => void;
  falha: (e: unknown) => void;
  /** 429 já recebidos, próxima espera de recuo e quando pode tentar de novo (ms) */
  tentativa: number;
  recuo: number;
  naoAntesDe: number;
  /** cancelar() pegou o item enquanto ele esperava o recuo dentro de executar() */
  cancelado?: boolean;
}

export function criarFila(op: OpcoesFila = {}): Fila {
  const pausaMs = op.pausaMs ?? 3000;
  const agora = op.agora ?? Date.now;
  const dormir = op.dormir ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const pendentes: Item[] = [];
  let rodando = false;
  let atual: Item | null = null;
  let ultimoFim = Number.NEGATIVE_INFINITY;

  const nivelMaiorEsperando = (item: Item): boolean => pendentes.some((x) => NIVEL[x.prioridade] < NIVEL[item.prioridade]);

  /** Volta para a frente do próprio nível (é mais antiga que as outras do nível), mantendo tentativa e recuo. */
  function devolver(item: Item): void {
    const i = pendentes.findIndex((x) => NIVEL[x.prioridade] >= NIVEL[item.prioridade]);
    if (i < 0) pendentes.push(item);
    else pendentes.splice(i, 0, item);
  }

  async function executar(item: Item): Promise<void> {
    for (;;) {
      // Pausa mínima e recuo do 429. Abaixo de "alta", a tarefa espera em fatias e cede a vez se chegar pedido
      // de nível maior: o recuo do fundo não trava o jogo na tela, e nenhum recuo trava a venda.
      for (;;) {
        if (item.cancelado) return item.falha(new ErroCancelado());
        const espera = Math.max(item.naoAntesDe, ultimoFim + pausaMs) - agora();
        if (nivelMaiorEsperando(item)) return devolver(item);
        if (espera <= 0) break;
        await dormir(item.prioridade !== "alta" && pausaMs > 0 ? Math.min(espera, pausaMs) : espera);
      }
      try {
        const v = await item.tarefa();
        ultimoFim = agora();
        item.ok(v);
        return;
      } catch (e) {
        ultimoFim = agora();
        if (!(e instanceof ErroLimite) || item.tentativa >= RETENTATIVAS_429) {
          item.falha(e);
          return;
        }
        op.aoPausar?.(item.recuo);
        item.naoAntesDe = ultimoFim + item.recuo;
        item.recuo = Math.min(item.recuo * 2, RECUO_MAX_MS);
        item.tentativa++;
      }
    }
  }

  async function drenar(): Promise<void> {
    if (rodando) return;
    rodando = true;
    try {
      for (let item = pendentes.shift(); item; item = pendentes.shift()) {
        atual = item;
        await executar(item);
      }
    } finally {
      atual = null;
      rodando = false;
    }
  }

  return {
    enfileirar<T>(tarefa: () => Promise<T>, grupoId?: string, prioridade: Prioridade = "normal"): Promise<T> {
      if (pendentes.length + (rodando ? 1 : 0) >= MAX_NA_FILA) return Promise.reject(new ErroLimite());
      return new Promise<T>((ok, falha) => {
        const item: Item = { tarefa, grupoId, prioridade, ok: ok as (v: unknown) => void, falha, tentativa: 0, recuo: pausaMs, naoAntesDe: Number.NEGATIVE_INFINITY };
        // antes da primeira pendente de nível mais baixo (depois das do mesmo nível)
        const i = pendentes.findIndex((x) => NIVEL[x.prioridade] > NIVEL[prioridade]);
        if (i < 0) pendentes.push(item);
        else pendentes.splice(i, 0, item);
        void drenar();
      });
    },
    cancelar(grupoId: string): void {
      // o que está esperando recuo dentro de executar() desiste antes da próxima tentativa
      if (atual && atual.grupoId === grupoId) atual.cancelado = true;
      for (let i = pendentes.length - 1; i >= 0; i--) {
        const item = pendentes[i] as Item;
        if (item.grupoId === grupoId) {
          pendentes.splice(i, 1);
          item.falha(new ErroCancelado());
        }
      }
    },
  };
}
