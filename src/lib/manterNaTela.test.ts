import { describe, expect, it } from 'vitest'
import { alturaNaPagina, EVENTOS_DA_PESSOA, manterNaTela, PRAZO_PADRAO_MS, type JanelaDoAlvo } from './manterNaTela'

interface Caixa {
  offsetTop: number
  offsetParent: Caixa | null
  isConnected: boolean
  rolagens: ScrollIntoViewOptions[]
  scrollIntoView(opcoes?: ScrollIntoViewOptions): void
}

function caixa(offsetTop: number, offsetParent: Caixa | null = null): Caixa {
  const nova: Caixa = {
    offsetTop,
    offsetParent,
    isConnected: true,
    rolagens: [],
    scrollIntoView(opcoes) { nova.rolagens.push(opcoes ?? {}) },
  }
  return nova
}

function janelaFalsa({ menosMovimento }: { menosMovimento?: boolean } = {}) {
  let agora = 0
  let proximo = 1
  const quadros = new Map<number, () => void>()
  const ouvintes = new Map<string, () => void>()
  const janela: JanelaDoAlvo = {
    requestAnimationFrame(callback) { const id = proximo++; quadros.set(id, callback); return id },
    cancelAnimationFrame(id) { quadros.delete(id) },
    addEventListener(tipo, ouvinte, opcoes) {
      expect(opcoes).toMatchObject({ capture: true, passive: true })
      ouvintes.set(tipo, ouvinte)
    },
    removeEventListener(tipo, ouvinte, opcoes) {
      expect(opcoes).toMatchObject({ capture: true })
      if (ouvintes.get(tipo) === ouvinte) ouvintes.delete(tipo)
    },
    performance: { now: () => agora },
  }
  if (menosMovimento !== undefined) {
    janela.matchMedia = consulta => ({ matches: consulta === '(prefers-reduced-motion: reduce)' && menosMovimento })
  }
  return {
    janela,
    ouvintes,
    quadrosPendentes: () => quadros.size,
    /** Passa o tempo e roda os quadros pedidos até aqui, como o navegador faz. */
    quadro(ms = 16) {
      agora += ms
      const pendentes = [...quadros.entries()]
      quadros.clear()
      for (const [, callback] of pendentes) callback()
    },
    pessoa(tipo: string) { ouvintes.get(tipo)?.() },
  }
}

describe('alturaNaPagina', () => {
  it('soma a altura do item e dos elementos que o posicionam, sem depender da rolagem', () => {
    const corpo = caixa(0)
    const lista = caixa(600, corpo)
    const parcela = caixa(140, lista)
    expect(alturaNaPagina(parcela)).toBe(740)
  })
})

describe('manterNaTela', () => {
  it('leva o item ao centro da tela assim que começa, deslizando', () => {
    const { janela } = janelaFalsa({ menosMovimento: false })
    const parcela = caixa(900)
    manterNaTela(parcela, { janela })
    expect(parcela.rolagens).toEqual([{ block: 'center', behavior: 'smooth' }])
  })

  it('não desliza quando o aparelho pede menos movimento', () => {
    const { janela } = janelaFalsa({ menosMovimento: true })
    const parcela = caixa(900)
    manterNaTela(parcela, { janela })
    expect(parcela.rolagens).toEqual([{ block: 'center', behavior: 'auto' }])
  })

  it('volta a centralizar na hora, sem deslizar, quando algo acima do item cresce, e só nessa hora', () => {
    const tela = janelaFalsa()
    const lista = caixa(400)
    const parcela = caixa(500, lista)
    manterNaTela(parcela, { janela: tela.janela })
    tela.quadro()
    tela.quadro()
    expect(parcela.rolagens).toHaveLength(1)

    lista.offsetTop = 848 // o quadro Notas recebidas apareceu acima da lista
    tela.quadro()
    expect(parcela.rolagens).toHaveLength(2)
    tela.quadro()
    expect(parcela.rolagens).toHaveLength(2)

    lista.offsetTop = 848.6 // arredondamento do navegador não conta
    tela.quadro()
    expect(parcela.rolagens).toHaveLength(2)

    lista.offsetTop = 2720 // as notas chegaram
    tela.quadro()
    expect(parcela.rolagens).toHaveLength(3)
    expect(parcela.rolagens.slice(1)).toEqual([
      { block: 'center', behavior: 'auto' },
      { block: 'center', behavior: 'auto' },
    ])
  })

  it.each(EVENTOS_DA_PESSOA)('para de puxar a tela quando a pessoa assume (%s)', evento => {
    const tela = janelaFalsa()
    const lista = caixa(400)
    const parcela = caixa(500, lista)
    manterNaTela(parcela, { janela: tela.janela })
    expect(tela.ouvintes.size).toBe(EVENTOS_DA_PESSOA.length)

    tela.pessoa(evento)
    expect(tela.ouvintes.size).toBe(0)
    expect(tela.quadrosPendentes()).toBe(0)
    lista.offsetTop = 2720
    tela.quadro()
    expect(parcela.rolagens).toHaveLength(1)
  })

  it('para no fim do prazo', () => {
    const tela = janelaFalsa()
    const lista = caixa(400)
    const parcela = caixa(500, lista)
    manterNaTela(parcela, { janela: tela.janela, prazoMs: 1_000 })
    tela.quadro(999)
    expect(tela.quadrosPendentes()).toBe(1)
    tela.quadro(1)
    expect(tela.quadrosPendentes()).toBe(0)
    expect(tela.ouvintes.size).toBe(0)
    lista.offsetTop = 2720
    tela.quadro()
    expect(parcela.rolagens).toHaveLength(1)
  })

  it('com a aba escondida, confere uma última vez na volta antes de parar pelo prazo', () => {
    const tela = janelaFalsa()
    const lista = caixa(400)
    const parcela = caixa(500, lista)
    manterNaTela(parcela, { janela: tela.janela, prazoMs: 1_000 })
    lista.offsetTop = 2720 // as notas chegaram enquanto a aba estava escondida
    tela.quadro(20_000) // primeiro quadro na volta, já depois do prazo
    expect(parcela.rolagens).toHaveLength(2)
    expect(tela.quadrosPendentes()).toBe(0)
    expect(tela.ouvintes.size).toBe(0)
  })

  it('usa quinze segundos quando ninguém informa o prazo', () => {
    const tela = janelaFalsa()
    manterNaTela(caixa(500), { janela: tela.janela })
    tela.quadro(PRAZO_PADRAO_MS - 1)
    expect(tela.quadrosPendentes()).toBe(1)
    tela.quadro(1)
    expect(tela.quadrosPendentes()).toBe(0)
  })

  it('para quando o item sai da página', () => {
    const tela = janelaFalsa()
    const parcela = caixa(500)
    manterNaTela(parcela, { janela: tela.janela })
    parcela.isConnected = false
    parcela.offsetTop = 900
    tela.quadro()
    expect(tela.quadrosPendentes()).toBe(0)
    expect(tela.ouvintes.size).toBe(0)
    expect(parcela.rolagens).toHaveLength(1)
  })

  it('a função devolvida para tudo e pode ser chamada de novo', () => {
    const tela = janelaFalsa()
    const lista = caixa(400)
    const parcela = caixa(500, lista)
    const parar = manterNaTela(parcela, { janela: tela.janela })
    parar()
    parar()
    expect(tela.quadrosPendentes()).toBe(0)
    expect(tela.ouvintes.size).toBe(0)
    lista.offsetTop = 2720
    tela.quadro()
    expect(parcela.rolagens).toHaveLength(1)
  })

  it('fora do navegador não faz nada', () => {
    const parcela = caixa(500)
    const parar = manterNaTela(parcela)
    parar()
    expect(parcela.rolagens).toHaveLength(0)
  })
})
