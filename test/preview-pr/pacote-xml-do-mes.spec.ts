import { expect, test } from '@playwright/test'
import { createHash } from 'node:crypto'
import { cabecalhosDaSessao, entrarComo, matriz } from './apoio/entrar'

function chaveFixture(n: number) {
  const primeiros = '4326119500000000019955001' + String(840000 + n).padStart(9, '0') + '198400001'
  const soma = [...primeiros].reduce((s, c, i) => s + Number(c) * (2 + (42 - i) % 8), 0)
  return primeiros + (soma % 11 < 2 ? 0 : 11 - soma % 11)
}
function lerZip(bytes: Buffer): Map<string, Buffer> {
  const fim = bytes.length - 22
  expect(bytes.readUInt32LE(fim)).toBe(0x06054b50)
  const entradas = new Map<string, Buffer>()
  let pos = bytes.readUInt32LE(fim + 16)
  for (let i = 0; i < bytes.readUInt16LE(fim + 10); i++) {
    expect(bytes.readUInt32LE(pos)).toBe(0x02014b50)
    expect(bytes.readUInt16LE(pos + 8)).toBe(0x0800)
    expect(bytes.readUInt16LE(pos + 10)).toBe(0)
    const nome = bytes.subarray(pos + 46, pos + 46 + bytes.readUInt16LE(pos + 28)).toString('utf8')
    const local = bytes.readUInt32LE(pos + 42)
    expect(bytes.readUInt32LE(local)).toBe(0x04034b50)
    const inicio = local + 30 + bytes.readUInt16LE(local + 26) + bytes.readUInt16LE(local + 28)
    expect(entradas.has(nome)).toBe(false)
    entradas.set(nome, bytes.subarray(inicio, inicio + bytes.readUInt32LE(local + 22)))
    pos += 46 + bytes.readUInt16LE(pos + 28) + bytes.readUInt16LE(pos + 30) + bytes.readUInt16LE(pos + 32)
  }
  expect(pos).toBe(fim)
  return entradas
}

test('Financeiro JC baixa o mês explícito, com XML, lista, canceladas e bloqueio de clique repetido',
  matriz('Financeiro JC', 'JC', 'permitido', 'Pacote de XML do mês'), async ({ page }) => {
    test.setTimeout(115_000)
    const acesso = await entrarComo(page, 'financeiroJc')
    await page.goto('/contas-pagar')
    const secao = page.getByRole('region', { name: 'Pacote do mês para a contadora', exact: true })
    await expect(secao).toBeVisible({ timeout: 20_000 })
    await secao.getByLabel('Mês de emissão (Brasília)').fill('2026-11')
    const baixar = secao.getByRole('button', { name: 'Baixar pacote da RGF', exact: true })
    await expect(baixar).toBeEnabled({ timeout: 20_000 })
    await expect(secao).toContainText('sem pagamento')
    let liberar = () => {}
    const liberado = new Promise<void>(resolve => { liberar = resolve })
    let geracoes = 0
    page.on('request', pedido => { if (pedido.url().endsWith('/rest/v1/rpc/nfe_pacote_mes_gerar')) geracoes++ })
    await page.route('**/rest/v1/rpc/nfe_pacote_mes_gerar', async route => {
      await liberado
      await route.fallback()
    }, { times: 1 })
    const downloadPromise = page.waitForEvent('download')
    try {
      // Dois cliques no mesmo turno exercitam também a trava síncrona do componente.
      await baixar.evaluate(element => { (element as HTMLButtonElement).click(); (element as HTMLButtonElement).click() })
      await expect(secao.getByRole('button', { name: 'Gerando…', exact: true })).toBeDisabled()
      await expect(secao.getByLabel('Mês de emissão (Brasília)')).toBeDisabled()
    } finally { liberar() }
    const download = await downloadPromise
    expect(download.suggestedFilename()).toMatch(/^XML-RGF-55800425000177-2026-11-\d+\.zip$/)
    expect(geracoes).toBe(1)
    const stream = await download.createReadStream()
    expect(stream).not.toBeNull()
    const partes: Buffer[] = []
    for await (const parte of stream!) partes.push(Buffer.from(parte))
    const arquivos = lerZip(Buffer.concat(partes))
    const chave = chaveFixture(2)
    const resposta = await page.request.get(acesso.url + '/rest/v1/payable_nfe_inbox?select=xml_content&nfe_key=eq.' + chave,
      { headers: await cabecalhosDaSessao(page, acesso), maxRedirects: 0 })
    expect(resposta.ok(), 'leitura do XML fictício pela própria sessão').toBe(true)
    const notas = await resposta.json() as { xml_content: string }[]
    expect(notas).toHaveLength(1)
    expect(notas[0].xml_content).toContain('[TESTE] Pacote mensal 2')
    const xml = arquivos.get(chave + '-nfe.xml')
    expect(xml?.equals(Buffer.from(notas[0].xml_content, 'utf8'))).toBe(true)
    expect(arquivos.has('canceladas/' + chaveFixture(4) + '-nfe.xml')).toBe(true)
    expect(arquivos.has(chaveFixture(3) + '-nfe.xml')).toBe(true)
    expect(arquivos.has(chaveFixture(5) + '-nfe.xml')).toBe(false)
    expect(arquivos.has(chaveFixture(8) + '-nfe.xml')).toBe(false)
    const csvBytes = arquivos.get('lista-notas-RGF-2026-11.csv')!
    expect([...csvBytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf])
    const csv = csvBytes.toString('utf8')
    expect(csv).toContain('CNPJ do emitente;número;série;emissão;valor;')
    expect(csv).toContain('[TESTE] Pacote mensal 5')
    expect(csv).toContain('30/11/2026 23:30')
    expect(csv).not.toContain('[TESTE] Pacote mensal 7')
    expect(csv).not.toContain('[TESTE] Pacote mensal 8')
    expect(csv).toContain(createHash('sha256').update(xml!).digest('hex'))
    expect(csv).toContain('Não inclui XML de eventos')
    await expect(secao).toContainText('Envie o arquivo baixado para a contadora.')
    await expect(baixar).toBeEnabled()
    const caixa = page.getByRole('region', { name: 'Notas recebidas', exact: true })
    await caixa.locator('summary').filter({ hasText: 'Concluídas' }).click()
    const semPagamento = caixa.getByTestId('nfe-inbox-row').filter({ hasText: '[TESTE] Pacote mensal 3' })
    await expect(semPagamento).toContainText('Sem pagamento: não gera conta a pagar')
    await expect(semPagamento.getByRole('button', { name: 'Conferir', exact: true })).toHaveCount(0)
  })

test('Falha de integridade depois de registrar geração não baixa e permite gerar de novo',
  matriz('Financeiro JC', 'JC', 'permitido', 'Repetição do pacote de XML'), async ({ page }) => {
    test.setTimeout(115_000)
    await entrarComo(page, 'financeiroJc')
    await page.goto('/contas-pagar')
    const secao = page.getByRole('region', { name: 'Pacote do mês para a contadora', exact: true })
    await expect(secao).toBeVisible({ timeout: 20_000 })
    await secao.getByLabel('Mês de emissão (Brasília)').fill('2026-11')
    const baixar = secao.getByRole('button', { name: 'Baixar pacote da RGF', exact: true })
    await expect(baixar).toBeEnabled({ timeout: 20_000 })
    let primeiraGeracao = 0
    let downloads = 0
    page.on('download', () => { downloads++ })
    await page.route('**/rest/v1/rpc/nfe_pacote_mes_gerar', async route => {
      const resposta = await route.fetch({ maxRedirects: 0 })
      expect(resposta.ok(), 'geração real foi registrada antes da falha simulada').toBe(true)
      const pacote = await resposta.json() as { geracao: number; notas: { xml: string | null; sha256: string | null }[] }
      primeiraGeracao = pacote.geracao
      const nota = pacote.notas.find(n => n.xml !== null)
      expect(nota).toBeDefined()
      nota!.sha256 = '0'.repeat(64)
      await route.fulfill({ response: resposta, json: pacote })
    }, { times: 1 })
    await baixar.click()
    await expect(secao.getByRole('alert')).toContainText('Nenhum arquivo foi baixado', { timeout: 20_000 })
    expect(downloads).toBe(0)
    await expect(baixar).toBeEnabled()
    const downloadPromise = page.waitForEvent('download')
    await baixar.click()
    const download = await downloadPromise
    const numero = Number(download.suggestedFilename().match(/-(\d+)\.zip$/)?.[1])
    expect(numero).toBeGreaterThan(primeiraGeracao)
    await expect(secao).toContainText('Envie o arquivo baixado para a contadora.')
    expect(downloads).toBe(1)
  })

test('Catálogo JC não vê a seção e recebe 42501 nas duas funções',
  matriz('Financeiro Catalogo JC', 'JC', 'bloqueado', 'Pacote de XML do mês'), async ({ page }) => {
    test.setTimeout(90_000)
    const acesso = await entrarComo(page, 'financeiroCatalogoJc')
    await page.goto('/contas-pagar')
    await expect(page.locator('[data-caixa-notas="bloqueada"]')).toBeVisible({ timeout: 20_000 })
    await expect(page.getByRole('region', { name: 'Pacote do mês para a contadora', exact: true })).toHaveCount(0)
    for (const [rpc, data] of [
      ['nfe_pacote_mes_resumo', { p_mes: '2026-11-01' }],
      ['nfe_pacote_mes_gerar', { p_cnpj: '55800425000177', p_mes: '2026-11-01' }],
    ] as const) {
      const resposta = await page.request.post(acesso.url + '/rest/v1/rpc/' + rpc,
        { headers: await cabecalhosDaSessao(page, acesso), data, maxRedirects: 0 })
      expect(resposta.status(), 'perfil sem importar XML é recusado').toBe(403)
      expect(await resposta.json()).toMatchObject({ code: '42501' })
    }
  })
