/**
 * Busca de fundo: depois que o jogo na tela terminou, percorre os outros jogos das abas do inventário pedindo o
 * inventário e o histórico de cada item só para encher o cache do background (24 h). Ao trocar de aba, os preços
 * já vêm do cache. Um pedido por vez, com prioridade "baixa" na fila (o jogo na tela e a venda passam na frente).
 */
import type { Resposta } from "../background/roteador.ts";
import { agrupar } from "../core/agrupar.ts";
import type { Ativo } from "../core/tipos.ts";
import type { AbaJogo } from "./contexto.ts";

/** grupoId fixo da busca de fundo (separado do jogo na tela): cancelar("fundo") limpa o que sobrou na fila */
export const GRUPO_FUNDO = "fundo";

export interface DepsFundo {
  steamid: string;
  /** abas de jogo da página, na ordem em que aparecem */
  jogos: () => AbaJogo[];
  /** jogo na tela (`appid_contextid`), que a busca de fundo pula */
  atual: () => string | null;
  enviar: (m: unknown) => Promise<Resposta>;
  /** nome do jogo sendo buscado; null esconde o indicador */
  status: (jogo: string | null) => void;
  /** chamado uma vez quando a Steam responde sem sessão ou no limite: o fundo para de vez */
  aoParar?: (r: { erro?: string; mensagem?: string }) => void;
}

export interface ColetaFundo {
  /** começa (ou retoma) a busca; chamar de novo enquanto roda não duplica */
  rodar(): Promise<void>;
  /** para a passada atual (troca de jogo); o que já foi feito não se repete ao retomar */
  pausar(): void;
}

const fatal = (r: Resposta): boolean => !r.ok && (r.erro === "sessao" || r.erro === "limite");

export function criarColetaFundo(d: DepsFundo): ColetaFundo {
  /** jogos já percorridos (inteiros, ou pulados por erro) */
  const jogosFeitos = new Set<string>();
  /** itens com histórico já pedido, por appid:nome */
  const itensFeitos = new Set<string>();
  let geracao = 0;
  let rodando = false;
  let desejado = false;
  let parado = false;

  function parar(r: { erro?: string; mensagem?: string }): void {
    parado = true;
    d.aoParar?.(r);
  }

  /** Uma passada pelos jogos; sai cedo se pausar() trocou a geração. */
  async function passada(meu: number): Promise<void> {
    for (const j of d.jogos()) {
      if (meu !== geracao || parado) return;
      const id = `${j.appid}_${j.contextid}`;
      if (jogosFeitos.has(id) || id === d.atual()) continue;
      d.status(j.nome); // o inventário do próximo jogo pode demorar na fila
      const inv = await d.enviar({ tipo: "inventario", steamid: d.steamid, appid: j.appid, contextid: j.contextid, grupoId: GRUPO_FUNDO, prioridade: "baixa" });
      if (meu !== geracao) return;
      if (!inv.ok) {
        if (fatal(inv)) return parar(inv);
        if (inv.erro === "cancelado") return;
        jogosFeitos.add(id); // inventário com erro (500, privado): segue para o próximo jogo
        continue;
      }
      const grupos = agrupar(Array.isArray(inv.dados) ? (inv.dados as Ativo[]) : []);
      for (const g of grupos) {
        if (meu !== geracao || parado || id === d.atual()) return;
        const k = `${g.appid}:${g.nome}`;
        if (itensFeitos.has(k)) continue;
        d.status(j.nome);
        // mesmo appid (texto) e nome do pedido do jogo na tela: a chave do cache é a mesma
        const r = await d.enviar({ tipo: "historico", appid: String(g.appid), nome: g.nome, grupoId: GRUPO_FUNDO, prioridade: "baixa" });
        if (meu !== geracao) return;
        if (!r.ok) {
          if (fatal(r)) return parar(r);
          if (r.erro === "cancelado") return;
        }
        itensFeitos.add(k); // sem histórico ou erro de formato: não insiste nesta sessão
      }
      jogosFeitos.add(id);
    }
  }

  return {
    async rodar(): Promise<void> {
      if (parado) return;
      desejado = true;
      if (rodando) return; // a passada em curso (ou a que está saindo) recomeça com `desejado`
      rodando = true;
      try {
        while (desejado && !parado) {
          desejado = false;
          try {
            await passada(geracao);
          } catch {
            /* background indisponível: a próxima chamada de rodar() tenta de novo */
          }
        }
      } finally {
        rodando = false;
        d.status(null);
      }
    },
    pausar(): void {
      geracao++;
      desejado = false;
      d.status(null);
    },
  };
}
