import { expect, test, type Page } from '@playwright/test'
import { cabecalhosDaSessao, entrarComo, matriz, type AcessoAoBanco } from './apoio/entrar'

// Fixture criada pelas sessoes ficticias, sem mudar o seed nem permissoes.
// Identificadores exclusivos e dia 14/09: depois do inicio da Buck, fora da
// semana cobrada do seed e das janelas relativas a hoje da troca do brioche e JA.
// O admin prepara apenas estas duas linhas. Ao terminar, deixa o romaneio
// separado (fora da conta), preservando item e auditoria. Repetir recompõe
// o avulso e mede o incremento da trilha, sem precisar apagar auditoria.
const ROMANEIO = '98580000-0000-4000-8000-000000000001'
const ITEM = '98580000-0000-4000-8000-000000000002'
const DIA = '2026-09-14'
const AVULSO = '[TESTE] Avulso conferido exclusivo do roteiro'
const PRODUTO = 'teste-baguete'
const NOME = '[TESTE] Baguete'
const AVISO = 'Lançado como “Pão especial / avulso” no romaneio, sem ligação com o cadastro. Vincule ao produto cadastrado para cobrar.'
const MOTIVO = 'Quem administra os romaneios da EX pode vincular este lançamento.'

async function ler(page: Page, acesso: AcessoAoBanco, caminho: string): Promise<Array<Record<string, unknown>>> {
  const resposta = await page.request.get(`${acesso.url}/rest/v1/${caminho}`, {
    headers: await cabecalhosDaSessao(page, acesso), maxRedirects: 0,
  })
  expect(resposta.status(), await resposta.text()).toBe(200)
  return resposta.json()
}

async function gravar(page: Page, acesso: AcessoAoBanco, tabela: string, data: Record<string, unknown>) {
  const resposta = await page.request.post(`${acesso.url}/rest/v1/${tabela}?on_conflict=id`, {
    headers: { ...await cabecalhosDaSessao(page, acesso), Prefer: 'resolution=merge-duplicates,return=representation' },
    data, maxRedirects: 0,
  })
  // 201 na primeira execucao neste banco; 200 quando a fixture ja existe e e recomposta.
  expect([200, 201], await resposta.text()).toContain(resposta.status())
  expect(await resposta.json(), 'a escrita realmente atingiu a fixture').toHaveLength(1)
}

async function mudarStatus(page: Page, acesso: AcessoAoBanco, status: string) {
  const resposta = await page.request.patch(`${acesso.url}/rest/v1/romaneios?id=eq.${ROMANEIO}`, {
    headers: { ...await cabecalhosDaSessao(page, acesso), Prefer: 'return=representation' },
    data: { status }, maxRedirects: 0,
  })
  expect(resposta.status(), await resposta.text()).toBe(200)
  expect(await resposta.json(), 'a troca de status atingiu so o romaneio proprio').toMatchObject([{ id: ROMANEIO, status }])
}

async function retrato(page: Page, acesso: AcessoAoBanco) {
  return {
    itens: await ler(page, acesso, `romaneio_items?id=eq.${ITEM}&select=*`),
    romaneios: await ler(page, acesso, `romaneios?id=eq.${ROMANEIO}&select=*`),
    trilha: await ler(page, acesso, `romaneio_item_corrections?item_id=eq.${ITEM}&select=*&order=corrected_at,id`),
  }
}

async function escolherPeriodo(page: Page) {
  await page.getByRole('button', { name: 'Custom', exact: true }).click()
  const datas = page.locator('input[type="date"]')
  await datas.nth(0).fill(DIA)
  await datas.nth(1).fill(DIA)
}

async function abrirFechamento(page: Page) {
  await page.goto('/relatorios/romaneios')
  await escolherPeriodo(page)
  await expect(page.getByRole('table', { name: 'A cobrar' }).getByText(AVULSO, { exact: true }))
    .toBeVisible({ timeout: 60_000 })
}

test('avulso conferido: financeiro sem administrar e barrado, admin vincula pela tela e preserva conferencia',
  matriz('Admin e Financeiro sem administrar', 'EX', 'permitido e bloqueado', 'Fechamento EX, correct_romaneio_extra_item e trilha relida'),
  async ({ page, browser }) => {
    test.setTimeout(180_000)
    const acesso = await entrarComo(page, 'admin')
    const [destino] = await ler(page, acesso, 'destinations?code=eq.EX&select=id')
    expect(destino).toBeDefined()
    const [loja] = await ler(page, acesso, 'lojas_cliente?id=eq.ex&select=starts_on')
    expect(String(loja.starts_on) <= DIA, 'fixture dentro da operacao da Buck').toBe(true)
    const cobrancas = await ler(page, acesso,
      `receivables?origin=eq.romaneio_ex&status=neq.cancelada&period_start=lte.${DIA}&period_end=gte.${DIA}&select=id`)
    expect(cobrancas, 'o dia exclusivo continua sem cobranca').toEqual([])

    // Prepara a mesma identidade em toda execucao, inclusive apos uma falha.
    // As permissoes usadas sao as da conta admin ja provisionada pelo CI.
    try {
      await gravar(page, acesso, 'romaneios', {
        id: ROMANEIO, destination_id: destino.id, record_date: DIA,
        trip_number: 958, status: 'separado', created_by: '[TESTE] Roteiro avulso',
        sent_by: '[TESTE] Roteiro avulso', sent_at: `${DIA}T12:00:00Z`,
        confirmed_by: '[TESTE] Roteiro avulso', confirmed_at: `${DIA}T13:00:00Z`,
      })
      await gravar(page, acesso, 'romaneio_items', {
        id: ITEM, romaneio_id: ROMANEIO, product_id: 'extra_teste_avulso_conferido',
        product_source: 'extra', product_name: AVULSO, qty_sent: 6,
        qty_received: 5, qty_accepted: 5, unit_price: 0, item_status: 'ok',
      })
      await mudarStatus(page, acesso, 'conferido')
      const antes = await retrato(page, acesso)
      expect(antes.itens).toHaveLength(1)
      expect(antes.romaneios).toHaveLength(1)

      const contextoLeitor = await browser.newContext()
      try {
        const leitor = await contextoLeitor.newPage()
        const acessoLeitor = await entrarComo(leitor, 'financeiroJc')
        await abrirFechamento(leitor)
        const linha = leitor.getByRole('table', { name: 'A cobrar' }).getByRole('row').filter({ hasText: AVULSO })
        await expect(linha).toContainText(AVISO)
        await expect(linha).toContainText(MOTIVO)
        await expect(leitor.getByRole('button', { name: 'Vincular ao produto cadastrado', exact: true })).toHaveCount(0)
        const recusa = await leitor.request.post(`${acessoLeitor.url}/rest/v1/rpc/correct_romaneio_extra_item`, {
          headers: await cabecalhosDaSessao(leitor, acessoLeitor),
          data: { p_item_id: ITEM, p_product_source: 'bread', p_product_id: PRODUTO }, maxRedirects: 0,
        })
        expect(recusa.status(), await recusa.text()).toBe(403)
        expect(await recusa.json()).toMatchObject({ code: '42501', message: 'Sem permissao para corrigir este item.' })
        expect(await retrato(page, acesso), 'recusa preserva item, romaneio e toda a trilha').toEqual(antes)
      } finally {
        await contextoLeitor.close()
      }

      await abrirFechamento(page)
      const tabela = page.getByRole('table', { name: 'A cobrar' })
      const linha = tabela.getByRole('row').filter({ hasText: AVULSO })
      await expect(linha).toContainText(AVISO)
      await expect(page.getByRole('alert').filter({ hasText: 'lançamento(s) como “Pão especial / avulso”' }))
        .toContainText('vincule ao produto cadastrado')
      await linha.getByRole('button', { name: 'Vincular ao produto cadastrado', exact: true }).click()
      await linha.getByRole('combobox').selectOption(`bread:${PRODUTO}`)
      page.once('dialog', async dialog => {
        expect(dialog.type()).toBe('confirm')
        expect(dialog.message()).toContain(NOME)
        await dialog.accept()
      })
      await linha.getByRole('button', { name: 'Confirmar vínculo', exact: true }).click()
      const vinculada = tabela.getByRole('row').filter({ hasText: NOME })
      await expect(vinculada).toContainText('R$\u00a02,50/un', { timeout: 60_000 })
      await expect(vinculada).toContainText('R$\u00a012,50')
      await expect(tabela.getByText(AVULSO, { exact: true })).toHaveCount(0)
      const depois = await retrato(page, acesso)
      expect(depois.romaneios, 'conferencia permanece inteira').toEqual(antes.romaneios)
      expect(depois.itens[0]).toEqual({
        ...antes.itens[0], product_id: PRODUTO, product_source: 'bread', product_name: NOME, unit_price: 2.5,
      })
      expect(depois.trilha).toHaveLength(antes.trilha.length + 1)
      const idsAnteriores = new Set(antes.trilha.map(evento => evento.id))
      const [nova] = depois.trilha.filter(evento => !idsAnteriores.has(evento.id))
      expect(nova).toMatchObject({
        item_id: ITEM, romaneio_id: ROMANEIO, old_product_source: 'extra',
        old_product_name: AVULSO, new_product_source: 'bread', new_product_id: PRODUTO,
      })
      expect(nova.reason).toContain('Status do romaneio: conferido.')

      await page.reload()
      await escolherPeriodo(page)
      await expect(page.getByRole('table', { name: 'A cobrar' }).getByRole('row').filter({ hasText: NOME }))
        .toContainText('R$\u00a012,50', { timeout: 60_000 })
    } finally {
      await mudarStatus(page, acesso, 'separado')
      const conta = await page.request.post(`${acesso.url}/rest/v1/rpc/list_romaneio_ex_billing`, {
        headers: await cabecalhosDaSessao(page, acesso), data: { p_de: DIA, p_ate: DIA }, maxRedirects: 0,
      })
      expect(conta.status(), await conta.text()).toBe(200)
      const linhas = await conta.json() as Array<{ itens: Array<{ romaneio_item_id: string }> }>
      expect(linhas.flatMap(linha => linha.itens).some(item => item.romaneio_item_id === ITEM),
        'fixture fica fora da conta ao terminar, inclusive em falha').toBe(false)
    }
  })
