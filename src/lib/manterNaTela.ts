// Quem chega a uma tela por um link que aponta um item (o "Ver a conta" do
// Financeiro abre o Contas a pagar na parcela) precisa cair no item. A lista
// costuma chegar antes dos quadros que ficam acima dela (Notas recebidas, altas
// de custo), e cada quadro que chega depois empurra o item para baixo: rolar uma
// vez só, na hora em que a lista aparece, deixa a pessoa no lugar errado.

/** O que a pessoa faz quando assume a rolagem: a partir daí a tela não a puxa mais. */
export const EVENTOS_DA_PESSOA = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const

/** Tempo máximo segurando o item no centro enquanto a tela termina de carregar. */
export const PRAZO_PADRAO_MS = 15_000

/** Diferença mínima, em pixels, para contar como algo que mudou acima do item. */
const TOLERANCIA_PX = 1

/** O pedaço do elemento da tela que a função usa; um HTMLElement serve. */
export interface ItemNaPagina {
  readonly isConnected: boolean
  readonly offsetTop: number
  readonly offsetParent: object | null
  scrollIntoView(opcoes?: ScrollIntoViewOptions): void
}

export interface JanelaDoAlvo {
  requestAnimationFrame(callback: () => void): number
  cancelAnimationFrame(handle: number): void
  addEventListener(type: string, listener: () => void, options: AddEventListenerOptions): void
  removeEventListener(type: string, listener: () => void, options: EventListenerOptions): void
  matchMedia?(query: string): { readonly matches: boolean }
  performance: { now(): number }
}

export interface OpcoesManterNaTela {
  prazoMs?: number
  /** Só a chegada; as correções depois disso são sempre instantâneas. */
  comportamento?: ScrollBehavior
  janela?: JanelaDoAlvo
}

/**
 * Altura do item dentro da página, sem contar rolagem: muda quando algo acima
 * dele cresce ou aparece, e não muda quando a página rola.
 */
export function alturaNaPagina(alvo: ItemNaPagina): number {
  let altura = 0
  for (let elemento: ItemNaPagina | null = alvo; elemento; elemento = elemento.offsetParent as ItemNaPagina | null) {
    altura += elemento.offsetTop
  }
  return altura
}

/**
 * Leva o item ao centro da tela e o segura lá enquanto o que fica acima dele
 * termina de carregar. Para quando a pessoa mexe (rola, toca, clica ou tecla),
 * quando o item sai da página ou no fim do prazo. Devolve a função que para.
 *
 * A chegada desliza (salvo se o aparelho pede menos movimento); a correção
 * depois de um quadro aparecer acima é instantânea, para o item parecer parado
 * no lugar em vez de pular para longe e voltar deslizando.
 */
export function manterNaTela(alvo: ItemNaPagina, opcoes: OpcoesManterNaTela = {}): () => void {
  const janelaOuNada = opcoes.janela ?? (typeof window === 'undefined' ? null : window)
  if (!janelaOuNada) return () => {}
  const janela: JanelaDoAlvo = janelaOuNada
  const prazoMs = opcoes.prazoMs ?? PRAZO_PADRAO_MS
  const menosMovimento = janela.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true
  const chegada = opcoes.comportamento ?? (menosMovimento ? 'auto' : 'smooth')
  const inicio = janela.performance.now()
  let ultimaAltura = Number.NaN
  let quadro: number | null = null
  let parado = false

  function centralizar(comportamento: ScrollBehavior) {
    alvo.scrollIntoView({ block: 'center', behavior: comportamento })
    ultimaAltura = alturaNaPagina(alvo)
  }

  function parar() {
    if (parado) return
    parado = true
    if (quadro !== null) janela.cancelAnimationFrame(quadro)
    quadro = null
    for (const evento of EVENTOS_DA_PESSOA) janela.removeEventListener(evento, parar, { capture: true })
  }

  function vigiar() {
    quadro = null
    if (parado) return
    if (!alvo.isConnected) {
      parar()
      return
    }
    // Confere antes do prazo: com a aba escondida o navegador não roda quadros,
    // e o primeiro quadro na volta ainda corrige o que chegou nesse meio tempo.
    if (Math.abs(alturaNaPagina(alvo) - ultimaAltura) > TOLERANCIA_PX) centralizar('auto')
    if (janela.performance.now() - inicio >= prazoMs) {
      parar()
      return
    }
    quadro = janela.requestAnimationFrame(vigiar)
  }

  for (const evento of EVENTOS_DA_PESSOA) janela.addEventListener(evento, parar, { capture: true, passive: true })
  centralizar(chegada)
  quadro = janela.requestAnimationFrame(vigiar)
  return parar
}
