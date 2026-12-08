import { expect, test, type Page } from '@playwright/test'
import { cabecalhosDaSessao, entrarComo, hojeNaPadaria, matriz, type AcessoAoBanco } from './apoio/entrar'

// JA vendida, fase 2: o Fechamento passa a ser por loja cliente e o Romaneio
// trata a loja como cliente a partir da data da venda.
//
// Dados do seed (supabase/seed.sql): no banco de teste a JA esta ligada como
// cliente desde a quarta de tres semanas atras (sem data de venda propria,
// vale o inicio da cobranca). Na terca anterior sairam 50 un do
// [TESTE] Pao Loja Cliente, que nao entram; na quinta, 4 aceitos de 5.
// Destinatario ficticio: [TESTE] Comprador JA Ltda. Hoje a JA tem pedido de
// 12 un da [TESTE] Ciabatta e a JC tem Ciabatta de congelado. Em producao a JA
// continua desligada.
//
// A reposicao da diferenca na JA e o corte de quem confere so depois da venda
// ficam no pgTAP (fechamento_romaneio_loja_cliente), que monta os romaneios.

const TELA = '/relatorios/romaneios'
const RECUSA = 'Sem permissão para ver o Fechamento desta loja.'
const PAO = '[TESTE] Pao Loja Cliente'
const COLUNAS = ['cidade', 'cliente_desde', 'cnpj', 'destination_code', 'le_fechamento', 'loja_cliente_id', 'nome', 'razao_social']

type LojaRomaneio = {
  loja_cliente_id: string
  destination_code: string
  cliente_desde: string | null
  razao_social: string | null
  cnpj: string | null
  le_fechamento: boolean
}

type Fechamento = {
  mostra_cobrado: boolean
  cliente_desde: string
  a_cobrar: Array<{ produto: string; quantidade: number; total: number | null; itens: Array<{ record_date: string }> }>
}

async function rpc(page: Page, acesso: AcessoAoBanco, nome: string, dados: object = {}) {
  return page.request.post(`${acesso.url}/rest/v1/rpc/${nome}`, {
    headers: await cabecalhosDaSessao(page, acesso), data: dados, maxRedirects: 0,
  })
}

async function lojasDoRomaneio(page: Page, acesso: AcessoAoBanco): Promise<LojaRomaneio[]> {
  const resposta = await rpc(page, acesso, 'list_lojas_cliente_romaneio')
  expect(resposta.status(), await resposta.text()).toBe(200)
  return await resposta.json() as LojaRomaneio[]
}

function somarDias(data: string, dias: number): string {
  const [ano, mes, dia] = data.split('-').map(Number)
  const resultado = new Date(Date.UTC(ano, mes - 1, dia))
  resultado.setUTCDate(resultado.getUTCDate() + dias)
  return resultado.toISOString().slice(0, 10)
}

const dataBR = (dia: string) => `${dia.slice(8, 10)}/${dia.slice(5, 7)}/${dia.slice(0, 4)}`
const reais = (valor: number) => valor.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

test('Financeiro abre o Fechamento JA pelo endereço do Contas a receber, sem os dias antes da venda, e volta à EX',
  matriz('Financeiro', 'JA e EX', 'permitido', 'Fechamento por loja cliente (tela, impressão e list_loja_cliente_fechamento)'),
  async ({ page }) => {
    test.setTimeout(150_000)
    const acesso = await entrarComo(page, 'financeiroJc')

    const lojas = await lojasDoRomaneio(page, acesso)
    expect(lojas.map(loja => [loja.loja_cliente_id, loja.le_fechamento])).toEqual([['ex', true], ['ja', true]])
    for (const loja of lojas) {
      expect(Object.keys(loja).sort(), 'lista do Romaneio sem cliente, categoria nem valor').toEqual(COLUNAS)
    }
    const ja = lojas.find(loja => loja.loja_cliente_id === 'ja')
    expect(ja).toMatchObject({ razao_social: '[TESTE] Comprador JA Ltda', cnpj: '11.111.111/0001-11' })
    const desde = ja?.cliente_desde ?? ''
    expect(desde, 'a JA do seed precisa ser cliente').toMatch(/^\d{4}-\d{2}-\d{2}$/)
    // Da terca antes da venda ao domingo: a terca (50 un) fica fora.
    const de = somarDias(desde, -1)
    const ate = somarDias(desde, 4)

    const banco = await rpc(page, acesso, 'list_loja_cliente_fechamento', { p_loja_cliente_id: 'ja', p_de: de, p_ate: ate })
    expect(banco.status(), await banco.text()).toBe(200)
    const corpo = await banco.json() as Fechamento
    expect(corpo).toMatchObject({ mostra_cobrado: true, cliente_desde: desde })
    const linha = corpo.a_cobrar.find(item => item.produto === PAO)
    expect(linha, 'a quinta depois da venda entra').toBeTruthy()
    expect([Number(linha?.quantidade), Number(linha?.total)]).toEqual([4, 20])
    expect(linha?.itens.every(item => item.record_date >= desde), 'nada antes da venda').toBe(true)

    await page.goto(`${TELA}?loja=ja&de=${de}&ate=${ate}`)
    await expect(page.getByRole('heading', { name: '🚚 Fechamento JA' })).toBeVisible({ timeout: 60_000 })
    const escolha = page.getByRole('group', { name: 'Loja cliente' })
    await expect(escolha.getByRole('button', { name: 'JA', exact: true })).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByText(`A JA é cliente desde ${dataBR(desde)}: os romaneios antes disso não entram.`)).toBeVisible()
    const linhaNaTela = page.getByRole('table', { name: 'A cobrar' }).getByRole('row').filter({ hasText: PAO })
    await expect(linhaNaTela).toHaveCount(1, { timeout: 60_000 })
    await expect(linhaNaTela).toContainText(reais(20))

    const impressao = page.locator('#romaneios-ex-print')
    await expect(impressao).toContainText('Fechamento de Romaneios — JA')
    await expect(impressao).toContainText('[TESTE] Comprador JA Ltda')
    await expect(impressao).toContainText('CNPJ: 11.111.111/0001-11')
    await expect(impressao).not.toContainText('Buck Comércio de Alimentos')

    await escolha.getByRole('button', { name: 'EX', exact: true }).click()
    await expect(page.getByRole('heading', { name: '🚚 Fechamento EX' })).toBeVisible({ timeout: 60_000 })
    await expect(escolha.getByRole('button', { name: 'EX', exact: true })).toHaveAttribute('aria-pressed', 'true')
    await expect(impressao).toContainText('Fechamento de Romaneios — EX', { timeout: 60_000 })
    await expect(impressao).toContainText('Buck Comércio de Alimentos LTDA - ME')
    await expect(impressao).toContainText('CNPJ: 28.994.014/0001-97')
    await expect(page.getByText(/é cliente desde/)).toHaveCount(0)
  })

test('Atualizar tenta de novo a lista de lojas quando ela falha, e o Fechamento abre',
  matriz('Financeiro', 'EX', 'permitido', 'Fechamento: nova tentativa da lista de lojas'),
  async ({ page }) => {
    test.setTimeout(120_000)
    await entrarComo(page, 'financeiroJc')
    // Falha com 500: o supabase-js nao repete POST de RPC. Em modo estrito o
    // efeito roda duas vezes; as duas chamadas falham enquanto a trava vale.
    let falhar = true
    await page.route('**/rest/v1/rpc/list_lojas_cliente_romaneio', route => falhar
      ? route.fulfill({ status: 500, json: { code: 'XX000', message: 'Falha simulada da lista de lojas.' } })
      : route.fallback())

    await page.goto(TELA)
    await expect(page.getByRole('alert').filter({ hasText: 'Falha simulada da lista de lojas.' })).toBeVisible({ timeout: 60_000 })
    await expect(page.getByRole('group', { name: 'Loja cliente' })).toHaveCount(0)

    falhar = false
    // Prova da nova tentativa: a lista volta pelo banco e, com ela, o relatorio
    // da EX carrega (antes do clique ele nem foi pedido).
    const listaDeNovo = page.waitForResponse(resposta =>
      resposta.url().includes('/rest/v1/rpc/list_lojas_cliente_romaneio') && resposta.status() === 200, { timeout: 60_000 })
    const relatorio = page.waitForResponse(resposta =>
      resposta.url().includes('/rest/v1/rpc/list_romaneio_ex_fechamento') && resposta.status() === 200, { timeout: 60_000 })
    await page.getByRole('button', { name: 'Atualizar' }).click()
    await listaDeNovo
    await relatorio
    await expect(page.getByRole('group', { name: 'Loja cliente' })).toBeVisible({ timeout: 60_000 })
    await expect(page.getByRole('heading', { name: '🚚 Fechamento EX' })).toBeVisible()
    await expect(page.getByRole('table', { name: 'A cobrar' })).toBeVisible({ timeout: 60_000 })
    await expect(page.getByText('Falha simulada da lista de lojas.')).toHaveCount(0)
  })

for (const [perfil, nome] of [['vendasJa', 'Vendas'], ['romaneioEx', 'Romaneio']] as const) {
  test(`${nome} nao le o Fechamento JA pelo banco nem pela tela`,
    matriz(nome, 'JA', 'bloqueado', 'Fechamento por loja cliente (tela e list_loja_cliente_fechamento)'),
    async ({ page }) => {
      const acesso = await entrarComo(page, perfil)
      const lojas = await lojasDoRomaneio(page, acesso)
      expect(lojas.map(loja => [loja.loja_cliente_id, loja.le_fechamento])).toEqual([['ex', false], ['ja', false]])

      const desde = lojas.find(loja => loja.loja_cliente_id === 'ja')?.cliente_desde ?? hojeNaPadaria()
      const recusada = await rpc(page, acesso, 'list_loja_cliente_fechamento', {
        p_loja_cliente_id: 'ja', p_de: desde, p_ate: somarDias(desde, 6),
      })
      const corpo = await recusada.text()
      expect(recusada.status(), corpo).toBe(403)
      expect(JSON.parse(corpo)).toMatchObject({ code: '42501', message: RECUSA })

      await page.goto(`${TELA}?loja=ja`)
      const origem = new URL(page.url()).origin
      // O guarda de rota manda para a primeira rota do perfil, o Romaneio.
      await expect(page).toHaveURL(endereco => endereco.origin === origem && endereco.pathname === '/romaneio', { timeout: 30_000 })
      await expect(page.getByRole('heading', { name: '🚚 Fechamento JA' })).toHaveCount(0)
    })
}

test('Romaneio da JA cliente oferece a Ciabatta só em kg; a JC continua com un e kg',
  matriz('Expedicao', 'JA e JC', 'permitido', 'Romaneio: regras de loja cliente (Ciabatta em kg)'),
  async ({ page }) => {
    test.setTimeout(150_000)
    await entrarComo(page, 'expedicaoJc')
    await page.goto('/romaneio')
    await page.getByRole('button', { name: 'Novo Romaneio' }).click({ timeout: 60_000 })
    await expect(page.locator('input[type="date"]')).toHaveValue(hojeNaPadaria())

    const ciabattas = page.locator('.ps-card .ps-pname', { hasText: /^\[TESTE\] Ciabatta \((un|kg)\)$/ })

    await page.getByRole('tab', { name: /^\[TESTE\] Jardim America/ }).click()
    await expect(page.locator('.ps-banner.honey', { hasText: 'para [TESTE] Jardim America' })).toBeVisible({ timeout: 60_000 })
    await expect(ciabattas).toHaveText(['[TESTE] Ciabatta (kg)'])

    await page.getByRole('tab', { name: /^\[TESTE\] Julio de Castilhos/ }).click()
    await expect(page.locator('.ps-banner.honey', { hasText: 'para [TESTE] Julio de Castilhos' })).toBeVisible({ timeout: 60_000 })
    await expect(ciabattas).toHaveText(['[TESTE] Ciabatta (un)', '[TESTE] Ciabatta (kg)'])
  })
