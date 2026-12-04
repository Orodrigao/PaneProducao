import { describe, expect, it, vi } from 'vitest'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const PASTA_MIGRATIONS = join(process.cwd(), 'supabase', 'migrations')

// O módulo cria o cliente Supabase ao ser importado; estes testes só exercitam
// as funções puras, então o cliente é dispensado.
vi.mock('@/lib/supabase', () => ({ supabase: { from: vi.fn(), rpc: vi.fn() } }))

import { supabase } from '@/lib/supabase'

import {
  daysOverdue,
  defaultPaymentDraft,
  emptyReceivableDraft,
  filterReceivables,
  isOverdue,
  sortReceivables,
  summarizeReceivables,
  validateReceivableDraft,
  pjOrderBillingBlock,
  pjOrderBillingBlockLink,
  pjOrderCanBeBilled,
  summarizePjOrdersToBill,
  PJ_ORDER_BILLING_BLOCK_MESSAGES,
  type PjOrderBillingBlock,
  podeDividirEm,
  fallbackExcessRule,
  loadReceivableExcessRule,
  parseDueDateInput,
  receiptExcess,
  validateDueDateCorrection,
  splitReceiptExcess,
  validateExcessReason,
  validateReceivablePaymentDraft,
  vencimentosDaFatura,
  type PjOrderToBillRow,
  receivedTotal,
  remainingAmount,
  type ReceivableReceiptRow,
  type ReceivableRow,
} from '@/lib/receivables'

const HOJE = '2026-08-20'

function recibo(overrides: Partial<ReceivableReceiptRow> = {}): ReceivableReceiptRow {
  return {
    id: 'rec1',
    receivable_id: 'r1',
    received_date: '2026-08-18',
    amount: 100,
    interest_amount: 0,
    excess_reason: null,
    method: 'pix',
    account_id: 'acc1',
    reversed_at: null,
    reversal_reason: null,
    ...overrides,
  }
}

function cobranca(overrides: Partial<ReceivableRow> = {}): ReceivableRow {
  return {
    id: 'r1',
    customer_id: 'c1',
    origin: 'avulso',
    origin_ref: null,
    description: 'Pães da semana',
    invoice_date: '2026-07-20',
    original_due_date: '2026-08-19',
    due_date: '2026-08-19',
    amount: 1200,
    status: 'aberta',
    installment_number: 1,
    installment_count: 1,
    receipts: [],
    cancel_reason: null,
    created_at: '2026-07-20T10:00:00Z',
    ...overrides,
  }
}

describe('validateReceivableDraft', () => {
  it('exige cliente, valor, data e descrição', () => {
    // O rascunho nasce com a data real de hoje; fixa-la no HOJE do teste evita
    // que a virada do dia quebre assercoes que nada tem a ver com data.
    const vazio = { ...emptyReceivableDraft(), invoiceDate: HOJE }
    expect(validateReceivableDraft(vazio, HOJE)).toBe('Escolha o cliente que vai pagar.')
    expect(validateReceivableDraft({ ...vazio, customerId: 'c1' }, HOJE))
      .toBe('Informe um valor maior que zero.')
    expect(validateReceivableDraft({ ...vazio, customerId: 'c1', amount: '100' }, HOJE))
      .toBe('Descreva a cobrança com pelo menos 3 letras.')
  })

  it('recusa faturamento no futuro', () => {
    const draft = { customerId: 'c1', invoiceDate: '2026-08-21', amount: '100', description: 'Pães', parcelas: 1 }
    expect(validateReceivableDraft(draft, HOJE)).toBe('A data do faturamento não pode ser no futuro.')
  })

  it('recusa valor acima do limite, como o banco faz', () => {
    const draft = { customerId: 'c1', invoiceDate: HOJE, amount: '1000000,01', description: 'Pães', parcelas: 1 }
    expect(validateReceivableDraft(draft, HOJE))
      .toBe('Valor acima do limite permitido. Confira o que foi digitado.')
  })

  it('aceita uma cobrança bem preenchida', () => {
    const draft = { customerId: 'c1', invoiceDate: '2026-08-19', amount: '1.200,50', description: 'Pães da semana', parcelas: 1 }
    expect(validateReceivableDraft(draft, HOJE)).toBeNull()
  })
})

describe('validateReceivablePaymentDraft', () => {
  const alvo = cobranca()

  it('recusa recebimento anterior ao faturamento', () => {
    const draft = defaultPaymentDraft(alvo)
    expect(validateReceivablePaymentDraft({ ...draft, receivedDate: '2026-07-01', accountKey: 'banco_sicredi_jc' }, alvo, HOJE))
      .toBe('O recebimento não pode ser anterior ao faturamento.')
  })

  it('exige a conta em que o dinheiro entrou', () => {
    const draft = { ...defaultPaymentDraft(alvo), receivedDate: HOJE }
    expect(validateReceivablePaymentDraft(draft, alvo, HOJE))
      .toBe('Escolha a conta em que o dinheiro entrou.')
  })

  it('aceita o padrão de dois toques quando a conta é escolhida', () => {
    const draft = { ...defaultPaymentDraft(alvo), receivedDate: HOJE, accountKey: 'banco_sicredi_jc' }
    expect(validateReceivablePaymentDraft(draft, alvo, HOJE)).toBeNull()
  })

  it('propõe hoje e o valor cobrado como padrão', () => {
    const draft = defaultPaymentDraft(alvo)
    expect(draft.receivedAmount).toBe('1200,00')
    expect(draft.receivedMethod).toBe('pix')
  })

  // A cobrança do teste vence em 19/08 e falta 1.200,00.
  describe('valor a mais', () => {
    it('pago com atraso, o valor a mais é juros e não pede justificativa', () => {
      const draft = { ...defaultPaymentDraft(alvo), receivedDate: HOJE, receivedAmount: '1.223,07', accountKey: 'banco_sicredi_jc' }
      expect(receiptExcess(alvo, draft)).toEqual({ excess: 23.07, late: true })
      expect(validateReceivablePaymentDraft(draft, alvo, HOJE)).toBeNull()
    })

    it('pago até o vencimento, o valor a mais pede justificativa mas não é barrado com ela', () => {
      const draft = { ...defaultPaymentDraft(alvo), receivedDate: '2026-08-19', receivedAmount: '1210', accountKey: 'banco_sicredi_jc' }
      expect(receiptExcess(alvo, draft)).toEqual({ excess: 10, late: false })
      expect(validateReceivablePaymentDraft(draft, alvo, HOJE))
        .toMatch(/^O pagamento não está atrasado e passou R\$\s10,00 do que falta\. Confira o valor ou informe a justificativa\.$/)
      expect(validateReceivablePaymentDraft({ ...draft, excessReason: ' ok ' }, alvo, HOJE))
        .toBe('Escreva a justificativa com pelo menos 3 letras.')
      expect(validateReceivablePaymentDraft({ ...draft, excessReason: 'x'.repeat(301) }, alvo, HOJE))
        .toBe('A justificativa passou de 300 caracteres. Resuma o motivo.')
      expect(validateReceivablePaymentDraft({ ...draft, excessReason: 'Cliente arredondou' }, alvo, HOJE)).toBeNull()
    })

    it('mede o valor a mais contra o que falta, não contra o valor cheio', () => {
      const parcial = cobranca({ receipts: [recibo({ amount: 1000 })] })
      expect(receiptExcess(parcial, { receivedDate: HOJE, receivedAmount: '250' })).toEqual({ excess: 50, late: true })
      expect(receiptExcess(parcial, { receivedDate: HOJE, receivedAmount: '150' })).toEqual({ excess: 0, late: true })
    })

    it('juros de um pedaço anterior não abatem o que falta', () => {
      const comJuros = cobranca({ receipts: [recibo({ amount: 600, interest_amount: 30 })] })
      expect(remainingAmount(comJuros)).toBe(600)
    })

    it('divide a sobra como o banco: diferença da conferência primeiro, juros depois', () => {
      const juros = { mode: 'juros' as const, orderExcessCap: 0 }
      const corrigido = { mode: 'juros' as const, orderExcessCap: 10 }
      expect(splitReceiptExcess({ excess: 0, late: true }, juros)).toEqual({ kind: 'sem_excesso', orderPart: 0, interest: 0 })
      expect(splitReceiptExcess({ excess: 23.07, late: true }, juros)).toEqual({ kind: 'juros', orderPart: 0, interest: 23.07 })
      expect(splitReceiptExcess({ excess: 10, late: false }, juros)).toEqual({ kind: 'juros_com_motivo', orderPart: 0, interest: 10 })
      expect(splitReceiptExcess({ excess: 8, late: false }, corrigido)).toEqual({ kind: 'so_pedido', orderPart: 8, interest: 0 })
      expect(splitReceiptExcess({ excess: 15, late: true }, corrigido)).toEqual({ kind: 'juros', orderPart: 10, interest: 5 })
      expect(splitReceiptExcess({ excess: 15, late: true }, { mode: 'recusa_buck', orderExcessCap: 0 }))
        .toEqual({ kind: 'recusa_buck', orderPart: 0, interest: 0 })
      expect(fallbackExcessRule('romaneio_ex')).toEqual({ mode: 'recusa_buck', orderExcessCap: 0 })
      expect(fallbackExcessRule('pedido_pj')).toEqual({ mode: 'juros', orderExcessCap: 0 })
    })

    it('diferença da conferência não pede motivo; só os juros sem atraso pedem', () => {
      const regra = { mode: 'juros' as const, orderExcessCap: 10 }
      const draft = { ...defaultPaymentDraft(alvo), receivedDate: '2026-08-19', receivedAmount: '1210', accountKey: 'banco_sicredi_jc' }
      expect(validateReceivablePaymentDraft(draft, alvo, HOJE, regra)).toBeNull()
      expect(validateReceivablePaymentDraft({ ...draft, receivedAmount: '1215' }, alvo, HOJE, regra))
        .toMatch(/^O pagamento não está atrasado e passou R\$\s5,00 do que falta\./)
    })

    it('Buck acima do saldo é recusada já na tela, como no banco', () => {
      const buck = cobranca({ origin: 'romaneio_ex' })
      const draft = { ...defaultPaymentDraft(buck), receivedDate: HOJE, receivedAmount: '1300', accountKey: 'banco_sicredi_jc' }
      expect(validateReceivablePaymentDraft(draft, buck, HOJE))
        .toMatch(/^Esta cobrança da Buck tem R\$\s1\.200,00 em aberto\. Registre no máximo esse valor; o que passar pertence a outra semana\.$/)
    })

    it('pergunta a regra ao banco e só usa o palpite quando a função não existe', async () => {
      const rpc = vi.mocked(supabase.rpc)
      rpc.mockResolvedValueOnce({ data: { modo: 'juros', sobra_do_pedido: 10 }, error: null } as never)
      await expect(loadReceivableExcessRule({ id: 'r1', origin: 'pedido_pj' }))
        .resolves.toEqual({ mode: 'juros', orderExcessCap: 10 })

      rpc.mockResolvedValueOnce({ data: null, error: { code: 'PGRST202', message: 'Could not find the function' } } as never)
      await expect(loadReceivableExcessRule({ id: 'r1', origin: 'romaneio_ex' }))
        .resolves.toEqual({ mode: 'recusa_buck', orderExcessCap: 0 })

      // Outro erro não pode virar palpite: a tela prometeria juros que o banco
      // não gravaria.
      rpc.mockResolvedValueOnce({ data: null, error: { code: '42501', message: 'Sem permissão' } } as never)
      await expect(loadReceivableExcessRule({ id: 'r1', origin: 'pedido_pj' }))
        .rejects.toMatchObject({ code: '42501' })
    })

    it('motivo pedido pelo banco sem valor a mais visto pela tela', () => {
      expect(validateExcessReason('', null)).toBe('Escreva o motivo do valor a mais.')
      expect(validateExcessReason('Cliente arredondou', null)).toBeNull()
    })
  })
})

describe('atraso', () => {
  it('conta os dias vencidos', () => {
    expect(daysOverdue(cobranca({ due_date: '2026-08-15' }), HOJE)).toBe(5)
    expect(daysOverdue(cobranca({ due_date: '2026-08-25' }), HOJE)).toBe(-5)
  })

  it('cobrança recebida nunca conta como atrasada', () => {
    expect(isOverdue(cobranca({ due_date: '2026-08-01' }), HOJE)).toBe(true)
    expect(isOverdue(cobranca({ due_date: '2026-08-01', status: 'recebida' }), HOJE)).toBe(false)
  })
})

describe('summarizeReceivables', () => {
  it('separa o que está atrasado do que ainda vai vencer', () => {
    const totais = summarizeReceivables([
      cobranca({ id: 'a', due_date: '2026-08-01', amount: 300 }),
      cobranca({ id: 'b', due_date: '2026-08-30', amount: 500 }),
    ], HOJE)
    expect(totais.atrasado).toBe(300)
    expect(totais.aVencer).toBe(500)
  })

  it('soma o recebido pelo valor que entrou, não pelo cobrado', () => {
    const totais = summarizeReceivables([
      cobranca({ id: 'c', status: 'recebida', amount: 1200, receipts: [recibo({ amount: 1190 })] }),
    ], HOJE)
    expect(totais.recebidoNoPeriodo).toBe(1190)
    expect(totais.atrasado).toBe(0)
  })

  it('cobrança parcial deve só o que falta, não o valor cheio', () => {
    const totais = summarizeReceivables([
      cobranca({
        id: 'p', status: 'parcial', amount: 1000, due_date: '2026-08-01',
        receipts: [recibo({ amount: 400 })],
      }),
    ], HOJE)
    expect(totais.atrasado).toBe(600)
    expect(totais.recebidoNoPeriodo).toBe(400)
  })

  it('pedaço estornado deixa de contar como recebido', () => {
    const alvo = cobranca({
      id: 'e', status: 'aberta', amount: 1000, due_date: '2026-08-30',
      receipts: [recibo({ amount: 400, reversed_at: '2026-08-20T10:00:00Z', reversal_reason: 'Pix errado' })],
    })
    expect(receivedTotal(alvo)).toBe(0)
    expect(remainingAmount(alvo)).toBe(1000)
  })

  it('cobrança cancelada não entra em nenhum total', () => {
    const totais = summarizeReceivables([
      cobranca({ id: 'd', status: 'cancelada', due_date: '2026-08-01', amount: 900 }),
    ], HOJE)
    expect(totais).toEqual({ atrasado: 0, aVencer: 0, recebidoNoPeriodo: 0 })
  })
})

describe('sortReceivables', () => {
  it('põe as atrasadas mais antigas na frente', () => {
    const ordenado = sortReceivables([
      cobranca({ id: 'recebida', status: 'recebida', due_date: '2026-08-02' }),
      cobranca({ id: 'a-vencer', due_date: '2026-08-30' }),
      cobranca({ id: 'atrasada-nova', due_date: '2026-08-18' }),
      cobranca({ id: 'atrasada-velha', due_date: '2026-08-05' }),
    ], HOJE)
    expect(ordenado.map(row => row.id)).toEqual([
      'atrasada-velha', 'atrasada-nova', 'a-vencer', 'recebida',
    ])
  })
})

describe('filterReceivables', () => {
  const todas = { search: '', situation: 'todas' as const, invoicePeriod: 'todas' as const }
  const rows = [
    cobranca({ id: 'antiga', description: 'Pães antigos', invoice_date: '2026-07-20', due_date: '2026-08-01', customer: { name: 'Café São José' } }),
    cobranca({ id: 'hoje', description: 'Pedido do almoço', invoice_date: HOJE, due_date: '2026-08-30', customer: { name: 'Quinta Parrilla' } }),
    cobranca({ id: 'vence-hoje', invoice_date: '2026-08-15', due_date: HOJE }),
    cobranca({ id: 'recebida', invoice_date: '2026-08-16', status: 'recebida' }),
    cobranca({ id: 'cancelada', invoice_date: '2026-08-17', status: 'cancelada' }),
  ]

  it('encontra cliente ou descrição sem depender de acento e maiúsculas', () => {
    expect(filterReceivables(rows, { ...todas, search: 'cafe sao' }, HOJE).map(row => row.id))
      .toEqual(['antiga'])
    expect(filterReceivables(rows, { ...todas, search: 'ALMOÇO' }, HOJE).map(row => row.id))
      .toEqual(['hoje'])
  })

  it('separa atrasadas, vencendo hoje e a vencer', () => {
    expect(filterReceivables(rows, { ...todas, situation: 'atrasadas' }, HOJE).map(row => row.id))
      .toEqual(['antiga'])
    expect(filterReceivables(rows, { ...todas, situation: 'vence_hoje' }, HOJE).map(row => row.id))
      .toEqual(['vence-hoje'])
    expect(filterReceivables(rows, { ...todas, situation: 'a_vencer' }, HOJE).map(row => row.id))
      .toEqual(['hoje'])
  })

  it('localiza cobranças faturadas hoje mesmo quando vencem depois', () => {
    expect(filterReceivables(rows, { ...todas, invoicePeriod: 'hoje' }, HOJE).map(row => row.id))
      .toEqual(['hoje'])
  })

  it('combina período, situação e busca', () => {
    expect(filterReceivables(rows, {
      search: 'quinta', situation: 'em_aberto', invoicePeriod: 'ultimos_7_dias',
    }, HOJE).map(row => row.id)).toEqual(['hoje'])
  })

  it('inclui somente o mês corrente no atalho deste mês', () => {
    expect(filterReceivables(rows, { ...todas, invoicePeriod: 'este_mes' }, HOJE).map(row => row.id))
      .toEqual(['hoje', 'vence-hoje', 'recebida', 'cancelada'])
  })

  it('nos últimos 7 dias inclui hoje menos 6 e exclui hoje menos 7, mesmo na virada do mês', () => {
    const virada = '2026-09-03'
    const limite = [
      cobranca({ id: 'dentro', invoice_date: '2026-08-28' }),
      cobranca({ id: 'fora', invoice_date: '2026-08-27' }),
    ]
    expect(filterReceivables(limite, { ...todas, invoicePeriod: 'ultimos_7_dias' }, virada).map(row => row.id))
      .toEqual(['dentro'])
  })
})

describe('pedidos PJ a faturar', () => {
  const liberado = { order_group_id: 'p1', dispatched_at: '2026-09-03T10:00:00Z' }

  const pedido = (overrides: Partial<PjOrderToBillRow> = {}): PjOrderToBillRow => ({
    order_group_id: 'g1',
    customer_id: 'c1',
    customer_name: '[TESTE] Cliente',
    payment_term_days: 15,
    delivery_date: '2026-08-12',
    dispatched_at: null,
    items: 2,
    amount: 150,
    amount_estimado: 150,
    motivo_bloqueio: null,
    ...overrides,
  })

  it('quem decide o bloqueio e o banco, e a tela repete o motivo dele', () => {
    // A regra saiu da tela de proposito: o motor recusa por cinco motivos
    // diferentes e a tela nao pode inventar um sexto, nem discordar do banco
    // sobre qual deles vale.
    expect(pjOrderCanBeBilled(pedido())).toBe(true)
    expect(pjOrderCanBeBilled(pedido({ motivo_bloqueio: 'sem-prazo' }))).toBe(false)
    expect(pjOrderBillingBlock(pedido({ motivo_bloqueio: 'sem-prazo' }))).toBe('sem-prazo')
  })

  it('pedido esperando conferencia da Expedicao nao pode ser cobrado', () => {
    // O caso da Ines Vizioli, 25/08: entrega vencida, ninguem conferiu, e a
    // fatura saiu por deducao de calendario. Depois nem podia mais ser
    // conferida, porque pedido faturado fica congelado.
    expect(pjOrderCanBeBilled(pedido({ motivo_bloqueio: 'aguardando-conferencia' }))).toBe(false)
    expect(pjOrderBillingBlock(pedido({ motivo_bloqueio: 'aguardando-conferencia' })))
      .toBe('aguardando-conferencia')
  })

  it('os motivos novos da fase 2 tambem barram a cobranca', () => {
    // Nada saiu, quantidade fora da trava e envio sem conferencia: em todos o
    // envio ja aconteceu, e quem espera e a cobranca.
    expect(pjOrderCanBeBilled(pedido({ motivo_bloqueio: 'nada-enviado' }))).toBe(false)
    expect(pjOrderCanBeBilled(pedido({ motivo_bloqueio: 'fora-da-trava' }))).toBe(false)
    expect(pjOrderCanBeBilled(pedido({ motivo_bloqueio: 'sem-conferencia-depois-do-envio' })))
      .toBe(false)
  })

  it('todo motivo tem recado escrito, senao a tela trava sem dizer por que', () => {
    // Licao botao-desabilitado-sem-motivo-na-tela: controle desabilitado sem
    // motivo visivel e lido como defeito.
    for (const motivo of Object.keys(PJ_ORDER_BILLING_BLOCK_MESSAGES) as PjOrderBillingBlock[]) {
      expect(PJ_ORDER_BILLING_BLOCK_MESSAGES[motivo].length).toBeGreaterThan(20)
    }
  })

  it('pedido com envio confirmado e tudo conferido nao tem bloqueio', () => {
    expect(pjOrderBillingBlock(pedido({
      dispatched_at: '2026-08-26T10:00:00Z',
      motivo_bloqueio: null,
    }))).toBeNull()
  })

  it('a tela conhece todo motivo que o banco sabe devolver', () => {
    // Lida do proprio SQL, e nao de uma lista escrita a mao: foi exatamente
    // por `item-sem-preco` existir no banco e nao existir aqui que a tela de
    // Contas a receber quebrava inteira num pedido misto. Se alguem acrescentar
    // um motivo na migration e esquecer da tela, este teste reprova.
    const migrations = readdirSync(PASTA_MIGRATIONS).filter(nome => nome.endsWith('.sql')).sort()
    const corpos = migrations
      .map(nome => readFileSync(join(PASTA_MIGRATIONS, nome), 'utf8'))
      .filter(sql => sql.includes('function private.motivo_bloqueio_cobranca_pj'))
    expect(corpos.length, 'nenhuma migration define motivo_bloqueio_cobranca_pj').toBeGreaterThan(0)

    const ultima = corpos[corpos.length - 1]
    const corpo = ultima.slice(ultima.indexOf('function private.motivo_bloqueio_cobranca_pj'))
    const motivos = [...corpo.matchAll(/then '([a-z-]+)'/g)].map(achado => achado[1])
    expect(motivos.length).toBeGreaterThan(4)

    for (const motivo of motivos) {
      // `pedido-inexistente` nunca chega a esta lista: ela so traz pedido que
      // existe. Os demais chegam, e cada um precisa de recado e de atalho.
      if (motivo === 'pedido-inexistente') continue
      expect(PJ_ORDER_BILLING_BLOCK_MESSAGES[motivo as PjOrderBillingBlock], `motivo sem recado: ${motivo}`)
        .toBeTruthy()
      expect(pjOrderBillingBlock({ motivo_bloqueio: motivo as PjOrderBillingBlock }))
        .toBe(motivo)
    }
  })

  it('motivo que a tela nao conhece bloqueia, em vez de derrubar a pagina', () => {
    // Janela de publicacao: a migration chega antes do site. Antes disto o
    // resumo indexava um motivo ausente do mapa e o navegador mostrava
    // "Application error" no lugar do Contas a receber inteiro.
    const desconhecido = { motivo_bloqueio: 'motivo-que-ainda-nao-existe' as PjOrderBillingBlock }
    expect(pjOrderBillingBlock(desconhecido)).toBe('motivo-desconhecido')
    expect(pjOrderCanBeBilled(desconhecido)).toBe(false)

    const resumo = summarizePjOrdersToBill([pedido({ amount: 10, ...desconhecido })])
    expect(resumo.bloqueados).toBe(1)
    expect(resumo.porMotivo['motivo-desconhecido']).toEqual({ pedidos: 1, valor: 10 })
  })

  it('item sem preco abre o pedido, e nao a tabela de preco', () => {
    // O bloqueio le `unit_price` da linha do PEDIDO, congelada no lancamento.
    // Cadastrar preco na tabela do cliente nao muda pedido ja lancado, entao
    // mandar a Elis para la devolveria ela ao mesmo bloqueio. Corrigir a
    // quantidade tambem nao cria preco nenhum.
    expect(pjOrderBillingBlockLink('item-sem-preco', liberado)).toEqual({
      href: '/pedidos-pj?pedido=p1', label: 'Ver o pedido',
    })
  })

  it('todo motivo aponta para onde ele se resolve', () => {
    // O aviso dizia o que fazer e nao dizia onde: a Elis lia "corrija a
    // quantidade" e tinha de caçar o pedido no Historico de Pedidos PJ.
    for (const motivo of Object.keys(PJ_ORDER_BILLING_BLOCK_MESSAGES) as PjOrderBillingBlock[]) {
      const atalho = pjOrderBillingBlockLink(motivo, { order_group_id: 'pedido-1', dispatched_at: '2026-09-03T10:00:00Z' })
      expect(atalho, `motivo sem atalho: ${motivo}`).not.toBeNull()
      expect(atalho?.label.length).toBeGreaterThan(3)
    }
  })

  it('pedido ainda nao liberado nao ganha atalho de corrigir', () => {
    // A Expedicao pode ter conferido tudo e nao ter liberado: ai o motivo vira
    // "nada vai" ou "fora do esperado" com o pedido ainda em aberto, e o
    // formulario de correcao nem existe na janela.
    const naoLiberado = { order_group_id: 'p1', dispatched_at: null }
    expect(pjOrderBillingBlockLink('fora-da-trava', naoLiberado)).toEqual({
      href: '/pedidos-pj?pedido=p1', label: 'Ver o pedido',
    })
    expect(pjOrderBillingBlockLink('nada-enviado', naoLiberado)?.label).toBe('Ver o pedido')
  })

  it('o que a correcao resolve abre o formulario; o resto so abre a tela certa', () => {
    expect(pjOrderBillingBlockLink('fora-da-trava', liberado)?.href).toBe('/pedidos-pj?corrigir=p1')
    expect(pjOrderBillingBlockLink('nada-enviado', liberado)?.href).toBe('/pedidos-pj?corrigir=p1')
    expect(pjOrderBillingBlockLink('sem-conferencia-depois-do-envio', liberado)?.href)
      .toBe('/pedidos-pj?corrigir=p1')
    // Conferir e da Expedicao, e prazo e cadastro de cliente: abrir o
    // formulario de correcao nesses dois seria oferecer a ferramenta errada.
    expect(pjOrderBillingBlockLink('aguardando-conferencia', liberado)?.href).toBe('/pedidos-pj?pedido=p1')
    expect(pjOrderBillingBlockLink('sem-prazo', liberado)?.href).toBe('/clientes')
  })

  it('o identificador do pedido vai escapado no endereco', () => {
    // Um id nunca deveria trazer caractere especial, mas o dia em que trouxer
    // o atalho tem de continuar apontando para o pedido, e nao virar outro
    // parametro.
    expect(pjOrderBillingBlockLink('fora-da-trava', { order_group_id: 'a&b=c', dispatched_at: '2026-09-03T10:00:00Z' })?.href)
      .toBe('/pedidos-pj?corrigir=a%26b%3Dc')
  })

  it('o resumo conta pedidos e valor por motivo', () => {
    const resumo = summarizePjOrdersToBill([
      pedido({ order_group_id: 'a', amount: 150 }),
      pedido({ order_group_id: 'b', amount: 80, motivo_bloqueio: 'sem-prazo' }),
      pedido({ order_group_id: 'c', amount: 388, motivo_bloqueio: 'aguardando-conferencia' }),
      pedido({ order_group_id: 'd', amount: 0, motivo_bloqueio: 'nada-enviado' }),
    ])
    expect(resumo.total).toBe(618)
    expect(resumo.bloqueados).toBe(3)
    expect(resumo.valorBloqueado).toBe(468)
    expect(resumo.porMotivo['sem-prazo']).toEqual({ pedidos: 1, valor: 80 })
    expect(resumo.porMotivo['aguardando-conferencia']).toEqual({ pedidos: 1, valor: 388 })
    expect(resumo.porMotivo['nada-enviado']).toEqual({ pedidos: 1, valor: 0 })
    expect(resumo.porMotivo['fora-da-trava']).toEqual({ pedidos: 0, valor: 0 })
  })
})

describe('vencimentos da fatura dividida', () => {
  it('o prazo do cliente e o teto: a ultima parcela cai nele', () => {
    expect(vencimentosDaFatura('2026-08-01', 21, 3))
      .toEqual(['2026-08-08', '2026-08-15', '2026-08-22'])
  })

  it('cliente de 28 dias em duas vezes vence no meio e no fim', () => {
    expect(vencimentosDaFatura('2026-08-01', 28, 2)).toEqual(['2026-08-15', '2026-08-29'])
  })

  it('fatura inteira mantem o vencimento de sempre', () => {
    expect(vencimentosDaFatura('2026-08-01', 7, 1)).toEqual(['2026-08-08'])
  })

  it('sem prazo combinado nao ha vencimento que se possa calcular', () => {
    expect(vencimentosDaFatura('2026-08-01', null, 2)).toEqual([])
  })
})

describe('podeDividirEm', () => {
  it('recusa dividir em mais vezes do que o prazo tem dias', () => {
    // Duas parcelas cairiam no mesmo dia, e ai nao sao duas parcelas.
    expect(podeDividirEm(2, 3)).toBe(false)
    expect(podeDividirEm(3, 3)).toBe(true)
    expect(podeDividirEm(0, 2)).toBe(false)
  })

  it('fatura inteira cabe em qualquer prazo, inclusive a vista', () => {
    expect(podeDividirEm(0, 1)).toBe(true)
  })
})

describe('parcelamento — casos de borda', () => {
  it('prazo à vista (0 dias) com fatura inteira', () => {
    expect(vencimentosDaFatura('2026-08-01', 0, 1)).toEqual(['2026-08-01'])
  })

  it('normaliza parcelas zero ou negativas para uma parcela única', () => {
    expect(vencimentosDaFatura('2026-08-01', 10, 0)).toEqual(['2026-08-11'])
    expect(vencimentosDaFatura('2026-08-01', 10, -5)).toEqual(['2026-08-11'])
  })

  it('distribuição com arredondamento não exato', () => {
    // Prazo 20 em 3x: 20*1/3 = 6.66 -> 7; 20*2/3 = 13.33 -> 13; 20*3/3 = 20
    expect(vencimentosDaFatura('2026-08-01', 20, 3))
      .toEqual(['2026-08-08', '2026-08-14', '2026-08-21'])
  })

  it('fatura que cruza o fim do mês', () => {
    expect(vencimentosDaFatura('2026-08-25', 10, 1)).toEqual(['2026-09-04'])
  })

  it('retorna lista vazia se a data do faturamento for vazia', () => {
    expect(vencimentosDaFatura('', 10, 1)).toEqual([])
  })

  it('podeDividirEm retorna falso se o prazo for nulo, independente das parcelas', () => {
    expect(podeDividirEm(null, 1)).toBe(false)
    expect(podeDividirEm(null, 2)).toBe(false)
  })
})

describe('parseDueDateInput', () => {
  it('aceita o formato que a pessoa escreve no papel', () => {
    // O caso real: a cobranca da Buck precisava vencer em 28/09/2026.
    expect(parseDueDateInput('28/09/2026')).toBe('2026-09-28')
    expect(parseDueDateInput('28-09-2026')).toBe('2026-09-28')
    expect(parseDueDateInput(' 5/9/2026 ')).toBe('2026-09-05')
  })

  it('continua aceitando a chave que a tela usava antes', () => {
    expect(parseDueDateInput('2026-09-28')).toBe('2026-09-28')
    expect(parseDueDateInput('2026-9-5')).toBe('2026-09-05')
  })

  it('recusa o que nao e um dia do calendario', () => {
    // Sem a conferencia contra o calendario, 31/04 viraria 01/05 em silencio.
    expect(parseDueDateInput('31/04/2026')).toBeNull()
    expect(parseDueDateInput('29/02/2026')).toBeNull()
    expect(parseDueDateInput('28/13/2026')).toBeNull()
    expect(parseDueDateInput('00/09/2026')).toBeNull()
  })

  it('aceita 29 de fevereiro quando o ano e bissexto', () => {
    expect(parseDueDateInput('29/02/2028')).toBe('2028-02-29')
  })

  it('aceita ponto como separador, que tambem se digita no Brasil', () => {
    expect(parseDueDateInput('28.09.2026')).toBe('2026-09-28')
  })

  it('recusa separador trocado no meio da data', () => {
    // `28/09-2026` e erro de digitacao, nao intencao; aceitar seria adivinhar.
    expect(parseDueDateInput('28/09-2026')).toBeNull()
    expect(parseDueDateInput('2026-09/28')).toBeNull()
  })

  it('recusa o ano zero, que o Postgres nao aceita', () => {
    expect(parseDueDateInput('0000-01-01')).toBeNull()
    expect(parseDueDateInput('01/01/0000')).toBeNull()
    expect(parseDueDateInput('0001-01-01')).toBe('0001-01-01')
  })

  it('recusa texto, vazio e ano de dois digitos', () => {
    expect(parseDueDateInput('')).toBeNull()
    expect(parseDueDateInput('   ')).toBeNull()
    expect(parseDueDateInput('amanha')).toBeNull()
    expect(parseDueDateInput('28/09/26')).toBeNull()
  })
})

describe('validateDueDateCorrection', () => {
  const cobranca = { invoice_date: '2026-09-20' }

  it('deixa antecipar ate o dia do faturamento', () => {
    // O caso da Buck: faturada em 20/09, combinada para 28/09.
    expect(validateDueDateCorrection('2026-09-28', cobranca)).toBeNull()
    expect(validateDueDateCorrection('2026-09-20', cobranca)).toBeNull()
  })

  it('barra antes do faturamento, dizendo a data que manda', () => {
    expect(validateDueDateCorrection('2026-09-19', cobranca))
      .toBe('O vencimento não pode ser antes do faturamento, que foi em 20/09/2026.')
  })

  it('barra mais de um ano depois do faturamento', () => {
    expect(validateDueDateCorrection('2027-09-20', cobranca)).toBeNull()
    expect(validateDueDateCorrection('2027-09-21', cobranca))
      .toBe('Vencimento distante demais do faturamento. Confira a data.')
  })
})

describe('regra do vencimento no banco', () => {
  it('a correcao de vencimento compara com o faturamento, nao com o prazo calculado', () => {
    // Paridade com o SQL: a tela promete ao Financeiro que da para antecipar,
    // e quem decide isso e a RPC. Se uma migration nova devolver a comparacao
    // a original_due_date, este teste avisa.
    const migrations = readdirSync(PASTA_MIGRATIONS).filter(nome => nome.endsWith('.sql')).sort()
    const definicoes = migrations
      .map(nome => readFileSync(join(PASTA_MIGRATIONS, nome), 'utf8'))
      .filter(sql => sql.includes('function public.correct_receivable_due_date'))
    expect(definicoes.length, 'nenhuma migration define correct_receivable_due_date')
      .toBeGreaterThan(0)

    const ultima = definicoes[definicoes.length - 1]
    const corpo = ultima.slice(ultima.indexOf('function public.correct_receivable_due_date'))
    expect(corpo).toContain('if p_due_date < v_row.invoice_date then')
    expect(corpo).not.toContain('p_due_date < v_row.original_due_date')
  })

  it('a definicao mais recente mantem a trava financeira por request_id', () => {
    // `create or replace` troca o corpo inteiro: sem repetir a trava que a
    // migration da concorrencia injetou, ela sumiria sem ninguem perceber.
    const migrations = readdirSync(PASTA_MIGRATIONS).filter(nome => nome.endsWith('.sql')).sort()
    const definicoes = migrations
      .map(nome => readFileSync(join(PASTA_MIGRATIONS, nome), 'utf8'))
      .filter(sql => sql.includes('function public.correct_receivable_due_date'))

    const ultima = definicoes[definicoes.length - 1]
    const corpo = ultima.slice(ultima.indexOf('function public.correct_receivable_due_date'))
    expect(corpo).toContain('perform private.lock_financial_request(p_request_id);')
  })
})


describe('recebimento de loja cliente JA', () => {
  it('recusa acima do saldo, tambem antes da migration da regra', () => {
    const row = cobranca({ origin: 'romaneio_ja', amount: 100 })
    expect(fallbackExcessRule(row.origin)).toEqual({ mode: 'recusa_buck', orderExcessCap: 0 })
    expect(validateReceivablePaymentDraft({ ...defaultPaymentDraft(row), receivedAmount: '100,01', receivedDate: HOJE, accountKey: 'banco' }, row, HOJE))
      .toContain('Esta cobrança da loja cliente tem')
  })

  it('a origem identifica JA e continua distinguindo a Buck', async () => {
    const { RECEIVABLE_ORIGIN_LABELS, isLojaClienteOrigin } = await import('./receivables')
    expect(RECEIVABLE_ORIGIN_LABELS.romaneio_ja).toBe('Romaneio da Loja JA (cliente)')
    expect(isLojaClienteOrigin('romaneio_ja')).toBe(true)
    expect(isLojaClienteOrigin('romaneio_ex')).toBe(true)
    expect(isLojaClienteOrigin('pedido_pj')).toBe(false)
  })
})
