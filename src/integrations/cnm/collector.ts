import { createHash, randomUUID } from 'node:crypto'
import { access, mkdir, readFile, rename, rm } from 'node:fs/promises'
import path from 'node:path'
import {
  chromium,
  type BrowserContext,
  type Download,
  type Page,
} from 'playwright-core'
import {
  parseCnmSalesWorkbook,
  type CnmSalesReport,
} from '../../lib/cnmSalesImport'
import { CnmCollectorError, type CnmLayer } from './errors'
import {
  applyCnmSalesFilters,
  checkCnmReportRequest,
  type CnmFilterObserver,
  CNM_ENDPOINTS,
  CNM_SALES_REPORT_ROUTE,
  CNM_SELECTORS,
  filterMismatchError,
  readRequestBody,
  type CnmReportPreparation,
} from './salesReportFilters'
import { readCnmLayers } from './screenDiagnosis'

export const CNM_BASE_URL = 'https://app2.controlenamao.com.br/'
export const CNM_SALES_REPORT_URL = `${CNM_BASE_URL}#!${CNM_SALES_REPORT_ROUTE}`
// Nome do local no CNM. É ele que o robô escolhe na lista "Locais" e confere
// no pedido do relatório e no XLS.
export const CNM_LOCATION = 'Pane Salute'
export const CNM_STORE = 'JC'
export const CNM_EXPORT_RETRY_MS = 65_000

export { CNM_ENDPOINTS, CNM_SALES_REPORT_ROUTE, CNM_SELECTORS } from './salesReportFilters'
export {
  CnmCollectorError,
  type CnmCollectorErrorCode,
  type CnmLayer,
  type CnmStep,
} from './errors'

export interface CnmCollectorConfig {
  profileDir: string
  downloadDir: string
  timeoutMs: number
  chromeExecutablePath?: string
}

export interface CnmDownloadOptions {
  saleDate: string
  headed: boolean
  replace: boolean
}

export interface CnmDownloadResult {
  status: 'created' | 'unchanged' | 'replaced'
  filePath: string
  fileHash: string
  report: CnmSalesReport
}

export function createCnmCollectorConfig(
  environment: Readonly<Record<string, string | undefined>> = process.env,
  cwd = process.cwd(),
): CnmCollectorConfig {
  const timeoutValue = Number(environment.CNM_TIMEOUT_MS ?? 60_000)
  const timeoutMs = Number.isFinite(timeoutValue) && timeoutValue >= 5_000
    ? timeoutValue
    : 60_000

  return {
    profileDir: path.resolve(
      environment.CNM_PROFILE_DIR ?? path.join(cwd, 'storage', 'cnm', 'profile'),
    ),
    downloadDir: path.resolve(
      environment.CNM_DOWNLOAD_DIR ?? path.join(cwd, 'storage', 'cnm', 'downloads'),
    ),
    timeoutMs,
    chromeExecutablePath: environment.CNM_CHROME_PATH?.trim() || undefined,
  }
}

export function parseCnmDownloadArgs(args: string[]): CnmDownloadOptions {
  let saleDate = ''
  let headed = false
  let replace = false

  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index]
    if (argument === '--date') {
      saleDate = args[index + 1] ?? ''
      index += 1
      continue
    }
    if (argument === '--headed') {
      headed = true
      continue
    }
    if (argument === '--replace') {
      replace = true
      continue
    }
    throw new CnmCollectorError(
      'argumento_invalido',
      `Argumento desconhecido: ${argument ?? ''}`,
    )
  }

  validateIsoDate(saleDate)
  return { saleDate, headed, replace }
}

export function toCnmDate(isoDate: string): string {
  validateIsoDate(isoDate)
  const [year, month, day] = isoDate.split('-')
  return `${day}/${month}/${year}`
}

export function buildCnmSalesFileName(saleDate: string): string {
  validateIsoDate(saleDate)
  return `CNM_${saleDate}_JC.xls`
}

export function buildCnmConflictFileName(
  saleDate: string,
  fileHash: string,
): string {
  validateIsoDate(saleDate)
  return `CNM_${saleDate}_JC_CONFLITO_${fileHash.slice(0, 8).toUpperCase()}.xls`
}

export function decideExistingFile(
  existingHash: string | null,
  downloadedHash: string,
  replace: boolean,
): 'created' | 'unchanged' | 'replaced' | 'conflict' {
  if (!existingHash) return 'created'
  if (existingHash === downloadedHash) return 'unchanged'
  return replace ? 'replaced' : 'conflict'
}

export async function launchCnmBrowser(
  config: CnmCollectorConfig,
  headed: boolean,
): Promise<BrowserContext> {
  await mkdir(config.profileDir, { recursive: true })

  return chromium.launchPersistentContext(config.profileDir, {
    acceptDownloads: true,
    channel: config.chromeExecutablePath ? undefined : 'chrome',
    executablePath: config.chromeExecutablePath,
    headless: !headed,
    locale: 'pt-BR',
    timezoneId: 'America/Sao_Paulo',
    viewport: headed ? null : { width: 1440, height: 900 },
  })
}

export async function getOrCreateCnmPage(context: BrowserContext): Promise<Page> {
  return context.pages()[0] ?? context.newPage()
}

export async function ensureCnmSession(
  page: Page,
  config: CnmCollectorConfig,
): Promise<void> {
  await page.goto(CNM_SALES_REPORT_URL, {
    waitUntil: 'domcontentloaded',
    timeout: config.timeoutMs,
  })

  try {
    await page.locator(CNM_SELECTORS.startDate).waitFor({
      state: 'visible',
      timeout: Math.min(config.timeoutMs, 15_000),
    })
  } catch {
    throw new CnmCollectorError(
      'sessao_expirada',
      'A sessão do CNM não está válida. Execute npm run cnm:login e autentique novamente.',
      undefined,
      'tela_relatorio',
    )
  }
}

// Recarrega a tela do relatório depois do login. O robô entra pela tela
// inicial do CNM e chega ao relatório só trocando o endereço depois do "#!",
// sem recarregar a página: janela, aviso ou fundo escuro aberto na tela
// inicial continuaria por cima do relatório. A recarga começa a tela do zero.
// A sessão precisa sobreviver: se o CNM voltar ao login, o robô para.
export async function reloadCnmSalesReport(
  page: Page,
  config: CnmCollectorConfig,
): Promise<void> {
  try {
    await page.reload({ waitUntil: 'domcontentloaded', timeout: config.timeoutMs })
  } catch {
    throw new CnmCollectorError(
      'relatorio_indisponivel',
      'A tela do relatório do CNM não recarregou dentro do tempo limite.',
      undefined,
      'recarregar_relatorio',
    )
  }

  let landed: unknown = null
  try {
    const handle = await page.waitForFunction(
      ({ dateSelector, route }) => {
        // Visível como o Playwright entende: tem caixa e não está escondido.
        const loginVisible = Array.from(document.querySelectorAll('#emailLogin'))
          .some((field) => field.getClientRects().length > 0
            && getComputedStyle(field).visibility !== 'hidden')
        if (loginVisible || window.location.hash.includes('/login')) return 'login'
        const reportVisible = Array.from(document.querySelectorAll(dateSelector))
          .some((field) => field.getClientRects().length > 0
            && getComputedStyle(field).visibility !== 'hidden')
        if (reportVisible && window.location.hash.includes(route)) return 'relatorio'
        return false
      },
      { dateSelector: CNM_SELECTORS.startDate, route: CNM_SALES_REPORT_ROUTE },
      { timeout: config.timeoutMs, polling: 250 },
    )
    landed = await handle.jsonValue()
  } catch {
    landed = null
  }

  if (landed === 'login') {
    throw new CnmCollectorError(
      'sessao_expirada',
      'O CNM voltou para a tela de login quando o robô recarregou o relatório.',
      undefined,
      'recarregar_relatorio',
    )
  }
  if (landed !== 'relatorio') {
    throw new CnmCollectorError(
      'relatorio_indisponivel',
      'A tela do relatório do CNM não voltou depois da recarga.',
      undefined,
      'recarregar_relatorio',
    )
  }
}

// Camadas abertas por cima da tela do relatório, de vocabulário fixo, para a
// saída pública da prova. Sem leitura, volta vazio de propósito (undefined).
export function readCnmReportLayers(page: Page): Promise<CnmLayer[] | undefined> {
  return readCnmLayers(page, {
    route: CNM_SALES_REPORT_ROUTE,
    panelSelector: CNM_SELECTORS.filtersPanel,
  })
}

// Monta o relatório como a pessoa faz na tela: período, painel "Filtros",
// "Exibir por: Produto", só o local Pane Salute e "Aplicar filtros". Para no
// subpasso que falhar, com o código dele, e confere o pedido que o CNM mandou
// ao servidor antes de liberar o XLS.
export async function prepareCnmSalesReport(
  page: Page,
  saleDate: string,
  config: CnmCollectorConfig,
  observer: CnmFilterObserver = {},
): Promise<CnmReportPreparation> {
  return applyCnmSalesFilters(page, {
    saleDate,
    cnmDate: toCnmDate(saleDate),
    location: CNM_LOCATION,
    timeoutMs: config.timeoutMs,
  }, observer)
}

export async function downloadAndValidateCnmSalesReport(input: {
  page: Page
  config: CnmCollectorConfig
  saleDate: string
  replace: boolean
}): Promise<CnmDownloadResult> {
  await mkdir(input.config.downloadDir, { recursive: true })
  const pendingPath = path.join(
    input.config.downloadDir,
    `.cnm-pending-${randomUUID()}.xls`,
  )

  try {
    const download = await requestCnmDownload(input.page, input.config, input.saleDate)
    const failure = await download.failure()
    if (failure) {
      throw new CnmCollectorError(
        'download_falhou',
        `O CNM não concluiu o download: ${failure}`,
        undefined,
        'gerar_xls',
      )
    }
    await download.saveAs(pendingPath)

    const fileData = await readFile(pendingPath)
    const report = parseCnmSalesWorkbook(fileData, {
      cnmLocation: CNM_LOCATION,
      saleDate: input.saleDate,
    })
    const downloadedHash = sha256(fileData)
    const targetPath = path.join(
      input.config.downloadDir,
      buildCnmSalesFileName(input.saleDate),
    )
    const existingHash = await fileHashOrNull(targetPath)
    const decision = decideExistingFile(
      existingHash,
      downloadedHash,
      input.replace,
    )

    if (decision === 'unchanged') {
      await rm(pendingPath, { force: true })
      return {
        status: decision,
        filePath: targetPath,
        fileHash: downloadedHash,
        report,
      }
    }

    if (decision === 'conflict') {
      const conflictPath = path.join(
        input.config.downloadDir,
        buildCnmConflictFileName(input.saleDate, downloadedHash),
      )
      await rm(conflictPath, { force: true })
      await rename(pendingPath, conflictPath)
      throw new CnmCollectorError(
        'arquivo_divergente',
        'Já existe um XLS diferente para essa data. O novo arquivo foi preservado como conflito; revise antes de usar --replace.',
        conflictPath,
      )
    }

    if (decision === 'replaced') {
      await rm(targetPath, { force: true })
    }
    await rename(pendingPath, targetPath)

    return {
      status: decision,
      filePath: targetPath,
      fileHash: downloadedHash,
      report,
    }
  } catch (error) {
    await rm(pendingPath, { force: true })
    throw error
  }
}

// Clique do pedido do XLS. Erro do navegador vira texto fixo com o passo,
// porque a mensagem do Playwright pode citar o que está na tela.
async function exportStep(action: () => Promise<unknown>): Promise<void> {
  try {
    await action()
  } catch {
    throw new CnmCollectorError(
      'download_falhou',
      'O robô não conseguiu pedir o XLS ao CNM.',
      undefined,
      'gerar_xls',
    )
  }
}

async function requestCnmDownload(
  page: Page,
  config: CnmCollectorConfig,
  saleDate: string,
): Promise<Download> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    // Nenhuma espera fica solta: cada uma termina num valor, para um prazo
    // vencido não derrubar o processo enquanto o robô espera outra coisa.
    const exportRequest = page.waitForRequest(
      (candidate) => candidate.url().includes(CNM_ENDPOINTS.salesExport)
        && candidate.method() === 'POST',
      { timeout: config.timeoutMs },
    ).catch(() => null)
    const downloadPromise = page.waitForEvent('download', {
      timeout: config.timeoutMs,
    }).then(
      (download) => ({ type: 'download' as const, download }),
      () => ({ type: 'timeout' as const }),
    )
    const rateLimitPromise = page
      .getByText('Já existe uma solicitação sendo processada', { exact: false })
      .waitFor({ state: 'visible', timeout: 5_000 })
      .then(() => ({ type: 'rate_limit' as const }))
      .catch(() => new Promise<never>(() => undefined))

    await exportStep(() => page.locator(CNM_SELECTORS.export).click())
    const outcome = await Promise.race([downloadPromise, rateLimitPromise])
    if (outcome.type === 'download') {
      // O XLS só serve se o pedido de exportação levou o filtro certo.
      const request = await exportRequest
      const problem = request
        ? checkCnmReportRequest(readRequestBody(request), { saleDate, location: CNM_LOCATION })
        : 'formato'
      if (problem) throw filterMismatchError(problem, 'gerar_xls')
      return outcome.download
    }
    if (outcome.type === 'timeout') break

    await exportStep(() => page.getByRole('button', { name: 'OK!' }).click())
    if (attempt === 1) break
    await page.waitForTimeout(CNM_EXPORT_RETRY_MS)
  }

  throw new CnmCollectorError(
    'download_falhou',
    'O CNM não entregou o XLS depois do pedido de exportação.',
    undefined,
    'gerar_xls',
  )
}

export async function captureCnmFailure(
  page: Page,
  config: CnmCollectorConfig,
): Promise<string | null> {
  try {
    const errorDir = path.join(config.downloadDir, 'errors')
    await mkdir(errorDir, { recursive: true })
    const screenshotPath = path.join(errorDir, `cnm-error-${Date.now()}.png`)
    await page.screenshot({ path: screenshotPath, fullPage: false })
    return screenshotPath
  } catch {
    return null
  }
}

function validateIsoDate(value: string): void {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (!match) {
    throw new CnmCollectorError(
      'argumento_invalido',
      'Informe --date no formato AAAA-MM-DD.',
    )
  }

  const [, year, month, day] = match
  const parsed = new Date(`${year}-${month}-${day}T00:00:00Z`)
  if (
    parsed.getUTCFullYear() !== Number(year)
    || parsed.getUTCMonth() + 1 !== Number(month)
    || parsed.getUTCDate() !== Number(day)
  ) {
    throw new CnmCollectorError('argumento_invalido', 'A data informada é inválida.')
  }
}

async function fileHashOrNull(filePath: string): Promise<string | null> {
  try {
    await access(filePath)
    return sha256(await readFile(filePath))
  } catch {
    return null
  }
}

function sha256(data: Uint8Array): string {
  return createHash('sha256').update(data).digest('hex')
}
