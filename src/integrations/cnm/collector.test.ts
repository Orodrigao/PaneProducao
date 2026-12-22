import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { Page } from 'playwright-core'
import { describe, expect, it } from 'vitest'
import { utils, write } from 'xlsx'
import { CNM_SALES_REPORT_ROWS } from '../../../test/fixtures/cnmSalesReport'
import {
  CnmCollectorError,
  buildCnmConflictFileName,
  buildCnmSalesFileName,
  createCnmCollectorConfig,
  decideExistingFile,
  downloadAndValidateCnmSalesReport,
  parseCnmDownloadArgs,
  reloadCnmSalesReport,
  toCnmDate,
} from './collector'

describe('coletor CNM', () => {
  it('normaliza os argumentos seguros do download diário', () => {
    expect(parseCnmDownloadArgs([
      '--date',
      '2026-07-10',
      '--headed',
      '--replace',
    ])).toEqual({
      saleDate: '2026-07-10',
      headed: true,
      replace: true,
    })
    expect(toCnmDate('2026-07-10')).toBe('10/07/2026')
    expect(buildCnmSalesFileName('2026-07-10')).toBe('CNM_2026-07-10_JC.xls')
  })

  it('rejeita data ausente, impossível ou argumento desconhecido', () => {
    for (const args of [
      [],
      ['--date', '2026-02-30'],
      ['--date', '10/07/2026'],
      ['--date', '2026-07-10', '--loja', 'jc'],
    ]) {
      expect(() => parseCnmDownloadArgs(args)).toThrow(CnmCollectorError)
    }
  })

  it('mantém reexecução idempotente e não sobrescreve divergência', () => {
    expect(decideExistingFile(null, 'novo', false)).toBe('created')
    expect(decideExistingFile('igual', 'igual', false)).toBe('unchanged')
    expect(decideExistingFile('antigo', 'novo', false)).toBe('conflict')
    expect(decideExistingFile('antigo', 'novo', true)).toBe('replaced')
    expect(buildCnmConflictFileName('2026-07-10', 'abcdef123456')).toBe(
      'CNM_2026-07-10_JC_CONFLITO_ABCDEF12.xls',
    )
  })

  it('mantém sessão e relatórios dentro do workspace por padrão', () => {
    // Base absoluta válida em qualquer sistema (Windows, macOS e o Linux do CI).
    const base = process.platform === 'win32' ? 'C:/repo' : '/repo'
    const config = createCnmCollectorConfig({}, base)
    expect(config.profileDir.replace(/\\/g, '/')).toBe(`${base}/storage/cnm/profile`)
    expect(config.downloadDir.replace(/\\/g, '/')).toBe(`${base}/storage/cnm/downloads`)
    expect(config.timeoutMs).toBe(60_000)
    expect(config.chromeExecutablePath).toBeUndefined()
  })

  it('valida o XLS e preserva idempotência e conflito no filesystem', async () => {
    const workspace = await mkdtemp(path.join(tmpdir(), 'cnm-collector-'))
    const config = createCnmCollectorConfig({}, workspace)
    const saleDate = '2026-07-10'
    const originalWorkbook = createWorkbook(CNM_SALES_REPORT_ROWS)
    const changedRows = CNM_SALES_REPORT_ROWS.map((row) => [...row])
    changedRows[4]![2] = '4,0000'
    changedRows[4]![5] = 'R$ 40,00'
    changedRows[6]![5] = 58.9
    const changedWorkbook = createWorkbook(changedRows)

    try {
      const created = await downloadAndValidateCnmSalesReport({
        page: createDownloadPage(originalWorkbook, true),
        config,
        saleDate,
        replace: false,
      })
      expect(created.status).toBe('created')
      expect(created.report.totalQuantity).toBe(5)
      expect(created.report.calculatedNetTotal).toBe(38.9)

      const unchanged = await downloadAndValidateCnmSalesReport({
        page: createDownloadPage(originalWorkbook),
        config,
        saleDate,
        replace: false,
      })
      expect(unchanged.status).toBe('unchanged')

      let conflict: CnmCollectorError | null = null
      try {
        await downloadAndValidateCnmSalesReport({
          page: createDownloadPage(changedWorkbook),
          config,
          saleDate,
          replace: false,
        })
      } catch (error) {
        conflict = error as CnmCollectorError
      }

      expect(conflict).toBeInstanceOf(CnmCollectorError)
      expect(conflict?.code).toBe('arquivo_divergente')
      expect(conflict?.evidencePath).toContain('CONFLITO_')
      expect(Buffer.compare(await readFile(created.filePath), originalWorkbook)).toBe(0)
      expect(
        Buffer.compare(await readFile(conflict!.evidencePath!), changedWorkbook),
      ).toBe(0)
    } finally {
      await rm(workspace, { recursive: true, force: true })
    }
  })

  it('XLS que não chega ou clique que falha param no passo gerar_xls, sem gravar nada', async () => {
    const workspace = await mkdtemp(path.join(tmpdir(), 'cnm-collector-'))
    const config = createCnmCollectorConfig({}, workspace)
    const saleDate = '2026-07-10'
    const workbook = createWorkbook(CNM_SALES_REPORT_ROWS)
    const behaviors: DownloadBehavior[] = [
      { downloadTimesOut: true },
      { exportClickFails: true },
      { rateLimitedOnce: true, retryOkFails: true },
    ]

    try {
      for (const behavior of behaviors) {
        let failure: CnmCollectorError | null = null
        try {
          await downloadAndValidateCnmSalesReport({
            page: createDownloadPage(workbook, false, exportBody(saleDate), behavior),
            config,
            saleDate,
            replace: false,
          })
        } catch (error) {
          failure = error as CnmCollectorError
        }
        expect(failure).toBeInstanceOf(CnmCollectorError)
        expect(failure?.code).toBe('download_falhou')
        expect(failure?.step).toBe('gerar_xls')
        expect(failure?.message).not.toMatch(/Timeout|locator/)
      }
      expect(await readdir(config.downloadDir)).toEqual([])
    } finally {
      await rm(workspace, { recursive: true, force: true })
    }
  })

  it('para antes de guardar o XLS quando a exportação não foi só de Pane Salute', async () => {
    const workspace = await mkdtemp(path.join(tmpdir(), 'cnm-collector-'))
    const config = createCnmCollectorConfig({}, workspace)
    const saleDate = '2026-07-10'
    const workbook = createWorkbook(CNM_SALES_REPORT_ROWS)
    const wrongFilters: Array<[string, Record<string, unknown>]> = [
      ['todos os locais', { listaLocais: [] }],
      ['duas lojas', { listaLocais: [{ descricao: 'Pane Salute' }, { descricao: 'Pane Salute JA' }] }],
      ['outro dia', { stDataInicio: '2026-07-09' }],
      ['por venda', { tipoAgrupamento: 'V' }],
    ]

    try {
      for (const [, change] of wrongFilters) {
        let failure: CnmCollectorError | null = null
        try {
          await downloadAndValidateCnmSalesReport({
            page: createDownloadPage(workbook, false, { ...exportBody(saleDate), ...change }),
            config,
            saleDate,
            replace: false,
          })
        } catch (error) {
          failure = error as CnmCollectorError
        }
        expect(failure?.code).toBe('filtro_divergente')
        expect(failure?.step).toBe('gerar_xls')
      }
      expect(await readdir(config.downloadDir)).toEqual([])
    } finally {
      await rm(workspace, { recursive: true, force: true })
    }
  })
})

describe('recarga do relatório depois do login', () => {
  const config = createCnmCollectorConfig({ CNM_TIMEOUT_MS: '5000' }, process.platform === 'win32' ? 'C:/repo' : '/repo')

  // Página que recarrega e responde onde parou: relatório, login ou nada.
  function reloadPage(landing: 'relatorio' | 'login' | 'nada', reloadFails = false) {
    const calls: string[] = []
    const page = {
      reload: async () => {
        calls.push('recarregar')
        if (reloadFails) throw new Error('page.reload: net::ERR_CONNECTION_RESET at https://app2.controlenamao.com.br/')
      },
      goto: async () => { calls.push('trocar endereço') },
      waitForFunction: async (_fn: unknown, arg: Record<string, unknown>) => {
        calls.push('esperar tela')
        expect(arg).toEqual({ dateSelector: 'input[ng-model="vm.dataInicio"]', route: '/relatorio/venda' })
        if (landing === 'nada') throw new Error('page.waitForFunction: Timeout 5000ms exceeded.')
        return { jsonValue: async () => landing }
      },
    } as unknown as Page
    return { page, calls }
  }

  it('recarrega a página de verdade e segue quando o relatório volta', async () => {
    const { page, calls } = reloadPage('relatorio')
    await reloadCnmSalesReport(page, config)
    expect(calls).toEqual(['recarregar', 'esperar tela'])
  })

  it('sessão que não sobrevive à recarga para com código claro', async () => {
    const { page } = reloadPage('login')
    await expect(reloadCnmSalesReport(page, config)).rejects.toMatchObject({
      code: 'sessao_expirada',
      step: 'recarregar_relatorio',
      message: 'O CNM voltou para a tela de login quando o robô recarregou o relatório.',
    })
  })

  it('relatório que não volta ou recarga que falha param no passo da recarga, sem texto do navegador', async () => {
    for (const [landing, fails] of [['nada', false], ['relatorio', true]] as const) {
      const { page } = reloadPage(landing, fails)
      const failure = await reloadCnmSalesReport(page, config).then(
        () => null,
        (error: unknown) => error as CnmCollectorError,
      )
      expect(failure).toBeInstanceOf(CnmCollectorError)
      expect(failure).toMatchObject({ code: 'relatorio_indisponivel', step: 'recarregar_relatorio' })
      expect(failure?.message).not.toMatch(/Timeout|ERR_|controlenamao/)
    }
  })
})

// Corpo do pedido de exportação como o CNM manda com o filtro certo.
function exportBody(saleDate: string): Record<string, unknown> {
  return {
    tipoAgrupamento: 'P',
    stDataInicio: saleDate,
    stDataFim: saleDate,
    listaLocais: [{ id: 1, descricao: 'Pane Salute' }],
  }
}

function createWorkbook(
  rows: ReadonlyArray<ReadonlyArray<string | number | boolean | null>>,
): Buffer {
  const workbook = utils.book_new()
  const mutableRows = rows.map((row) => [...row])
  utils.book_append_sheet(
    workbook,
    utils.aoa_to_sheet(mutableRows),
    'Relatório Venda',
  )
  return write(workbook, { type: 'buffer', bookType: 'xls' }) as Buffer
}

interface DownloadBehavior {
  // O CNM mostra "Já existe uma solicitação sendo processada" na primeira vez.
  rateLimitedOnce?: boolean
  // O evento de download não chega dentro do prazo.
  downloadTimesOut?: boolean
  // O clique no botão do XLS falha no navegador.
  exportClickFails?: boolean
  // O clique no OK! do aviso falha no navegador.
  retryOkFails?: boolean
}

function createDownloadPage(
  fileData: Buffer,
  rateLimitedOnce = false,
  requestBody: Record<string, unknown> = exportBody('2026-07-10'),
  behavior: DownloadBehavior = {},
): Page {
  const limited = rateLimitedOnce || Boolean(behavior.rateLimitedOnce)
  const download = {
    failure: async () => null,
    saveAs: async (filePath: string) => writeFile(filePath, fileData),
  }
  let downloadAttempts = 0
  return {
    waitForEvent: () => {
      downloadAttempts += 1
      if (behavior.downloadTimesOut) {
        return Promise.reject(new Error('page.waitForEvent: Timeout 5000ms exceeded'))
      }
      if (limited && downloadAttempts === 1) {
        return new Promise(() => undefined)
      }
      return Promise.resolve(download)
    },
    waitForRequest: async () => ({ postDataJSON: () => requestBody }),
    locator: () => ({
      click: async () => {
        if (behavior.exportClickFails) throw new Error('locator.click: Timeout 5000ms exceeded')
      },
    }),
    getByText: () => ({
      waitFor: () => {
        if (limited && downloadAttempts === 1) return Promise.resolve()
        return new Promise(() => undefined)
      },
    }),
    getByRole: () => ({
      click: async () => {
        if (behavior.retryOkFails) throw new Error('locator.click: Timeout 5000ms exceeded')
      },
    }),
    waitForTimeout: async () => undefined,
  } as unknown as Page
}
