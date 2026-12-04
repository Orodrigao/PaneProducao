import { randomUUID } from 'node:crypto'
import { expect, test, type Page } from '@playwright/test'
import { cabecalhosDaSessao, entrarComo, matriz, type AcessoAoBanco } from './apoio/entrar'

type Semana = {
  loja_cliente_id: string
  loja_nome: string
  period_start: string
  period_end: string
  amount: number
  composicao: string
}

async function rpc(page: Page, acesso: AcessoAoBanco, nome: string, dados: object = {}) {
  return page.request.post(`${acesso.url}/rest/v1/rpc/${nome}`, {
    headers: await cabecalhosDaSessao(page, acesso), data: dados, maxRedirects: 0,
  })
}

const reais = (valor: number) => valor.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const diaMes = (dia: string) => `${dia.slice(8, 10)}/${dia.slice(5, 7)}`

test('Financeiro confere JA, soma ajuste, confirma, relê e repete sem duplicar',
  matriz('Financeiro', 'JA e EX', 'permitido', 'Contas a receber e cobrança semanal por loja'), async ({ page }) => {
    test.setTimeout(150_000)
    const acesso = await entrarComo(page, 'financeiroJc')
    const resposta = await rpc(page, acesso, 'list_loja_cliente_weeks_to_bill')
    expect(resposta.status(), await resposta.text()).toBe(200)
    const semanas = await resposta.json() as Semana[]
    const ja = semanas.filter(semana => semana.loja_cliente_id === 'ja')
      .sort((a, b) => a.period_start.localeCompare(b.period_start))[0]
    expect(ja, 'seed precisa oferecer a primeira semana parcial da JA').toBeTruthy()
    expect(new Date(`${ja.period_start}T12:00:00-03:00`).getDay()).toBe(3)
    expect(semanas.some(semana => semana.loja_cliente_id === 'ex')).toBe(true)

    const previa = await rpc(page, acesso, 'preview_loja_cliente_week', {
      p_loja_cliente_id: 'ja', p_de: ja.period_start, p_ate: ja.period_end,
    })
    expect(previa.status(), await previa.text()).toBe(200)
    expect((await previa.json() as Array<{ produto: string; quantidade: number; total: number }>)
      .filter(linha => linha.produto === '[TESTE] Pao Loja Cliente')
      .map(linha => [Number(linha.quantidade), Number(linha.total)]))
      .toEqual([[4, 20]])

    await page.goto('/contas-receber')
    const nome = `${ja.loja_nome} · Semana de ${diaMes(ja.period_start)} a ${diaMes(ja.period_end)}`
    const semana = page.getByRole('article', { name: nome, exact: true })
    await expect(semana).toBeVisible({ timeout: 60_000 })
    await expect(semana).toContainText(reais(Number(ja.amount)))
    await semana.getByRole('button', { name: 'Conferir e cobrar', exact: true }).click()
    await expect(semana.getByRole('cell', { name: '[TESTE] Pao Loja Cliente', exact: true })).toBeVisible()
    await semana.getByRole('button', { name: 'Adicionar ajuste' }).click()
    const motivo = `Acerto fictício de loja cliente ${randomUUID()}`
    await semana.getByLabel('Motivo *', { exact: true }).fill(motivo)
    await semana.getByLabel('Valor * (use sinal de menos para descontar)', { exact: true }).fill('1,50')
    const valor = Number(ja.amount) + 1.5
    const gravacao = page.waitForResponse(response => response.url().endsWith('/rpc/create_loja_cliente_weekly_receivable'))
    page.once('dialog', dialog => dialog.accept())
    let cobrancaId: string | null = null
    try {
      await semana.getByRole('button', { name: `Confirmar cobrança de ${reais(valor)}`, exact: true }).click()
      const gravada = await gravacao
      expect(gravada.status(), await gravada.text()).toBe(200)
      cobrancaId = await gravada.json() as string
      const payload = gravada.request().postDataJSON() as Record<string, unknown>
      expect(payload.p_loja_cliente_id).toBe('ja')
      const repetida = await rpc(page, acesso, 'create_loja_cliente_weekly_receivable', payload)
      expect(repetida.status(), await repetida.text()).toBe(200)
      expect(await repetida.json()).toBe(cobrancaId)

      const leitura = await page.request.get(`${acesso.url}/rest/v1/receivables?id=eq.${cobrancaId}&select=origin,amount,invoice_date,installment_count`, {
        headers: await cabecalhosDaSessao(page, acesso), maxRedirects: 0,
      })
      expect(leitura.status(), await leitura.text()).toBe(200)
      expect(await leitura.json()).toMatchObject([{ origin: 'romaneio_ja', amount: valor, invoice_date: ja.period_end, installment_count: 1 }])
      await page.reload()
      const cobranca = page.getByRole('article').filter({ hasText: '[TESTE] Comprador JA' })
        .filter({ hasText: motivo })
      await expect(cobranca).toContainText('Romaneio da Loja JA (cliente)', { timeout: 60_000 })
      await expect(cobranca).toContainText(reais(valor))
      await expect(cobranca.getByRole('button', { name: 'Dividir em parcelas' })).toHaveCount(0)
      await expect(semana).toHaveCount(0)
    } finally {
      // Cancela somente a propria cobranca ficticia, sem receber dinheiro.
      if (cobrancaId) {
        const limpeza = await rpc(page, acesso, 'cancel_receivable', {
          p_request_id: randomUUID(), p_receivable_id: cobrancaId, p_reason: 'Limpeza do teste de loja cliente',
        })
        expect(limpeza.status(), await limpeza.text()).toBe(204)
      }
    }
    const depois = await rpc(page, acesso, 'list_loja_cliente_weeks_to_bill')
    expect(depois.status(), await depois.text()).toBe(200)
    expect((await depois.json() as Semana[]).some(semana => semana.loja_cliente_id === 'ja' && semana.period_start === ja.period_start)).toBe(true)
  })

test('Vendas JA não vê valores nem confirma para JA ou EX pela API',
  matriz('Vendas', 'JA e EX', 'bloqueado', 'Contas a receber, cadastro e RPCs de loja cliente'), async ({ page }) => {
    const acesso = await entrarComo(page, 'vendasJa')
    const lista = await rpc(page, acesso, 'list_loja_cliente_weeks_to_bill')
    expect(lista.status(), await lista.text()).toBe(200)
    expect(await lista.json()).toEqual([])
    const cadastro = await page.request.get(`${acesso.url}/rest/v1/lojas_cliente?select=id,customer_id`, {
      headers: await cabecalhosDaSessao(page, acesso), maxRedirects: 0,
    })
    expect(cadastro.status(), await cadastro.text()).toBe(200)
    expect(await cadastro.json()).toEqual([])
    for (const loja of ['ja', 'ex']) {
      const recusada = await rpc(page, acesso, 'create_loja_cliente_weekly_receivable', {
        p_loja_cliente_id: loja, p_request_id: randomUUID(), p_de: '2026-11-02', p_ate: '2026-11-08',
        p_total_romaneios_conferencia: 1, p_composicao_conferencia: 'nao-autorizado',
      })
      expect(recusada.status(), await recusada.text()).toBe(403)
      expect(await recusada.json()).toMatchObject({ code: '42501', message: 'Sem permissão para lançar cobranças.' })
    }
    await page.goto('/contas-receber')
    await expect(page).toHaveURL(/\/romaneio\/?$/, { timeout: 30_000 })
    await expect(page.getByRole('button', { name: 'Conferir e cobrar', exact: true })).toHaveCount(0)
  })

test('site antes da migration mantém o painel da EX pela chamada antiga',
  matriz('Financeiro', 'EX', 'permitido', 'Compatibilidade durante a janela de publicação'), async ({ page }) => {
    const acesso = await entrarComo(page, 'financeiroJc')
    const antiga = await rpc(page, acesso, 'list_buck_weeks_to_bill')
    expect(antiga.status(), await antiga.text()).toBe(200)
    const semanas = await antiga.json() as Semana[]
    expect(semanas.length).toBeGreaterThan(0)
    await page.route('**/rest/v1/rpc/list_loja_cliente_weeks_to_bill', route => route.fulfill({
      status: 404, contentType: 'application/json',
      body: JSON.stringify({ code: 'PGRST202', message: 'Could not find function list_loja_cliente_weeks_to_bill' }),
    }))
    await page.goto('/contas-receber')
    await expect(page.getByText('Semanas da Buck a cobrar', { exact: true })).toBeVisible({ timeout: 60_000 })
    await expect(page.getByRole('article', { name: /^Buck \(EX\) · Semana/ })).toHaveCount(semanas.length)
  })
