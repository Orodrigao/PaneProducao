import type { Page } from 'playwright-core'
import { describe, expect, it } from 'vitest'
import { CnmSalesParseError } from '../../lib/cnmSalesImport'
import { CnmCollectorError } from './collector'
import {
  CNM_DEFAULT_DEVICE_ID,
  CNM_SESSION_IN_USE_TEXT,
  classifyCnmLoginResponse,
  classifyCnmLoginState,
  loginCnm,
  publicCnmFailure,
  readCnmCredentials,
  readCnmDeviceId,
  redactCnmSecrets,
  yesterdayInSaoPaulo,
} from './login'

describe('login do CNM por usuário e senha', () => {
  it('lê usuário e senha só do ambiente e recusa quando falta um deles', () => {
    expect(readCnmCredentials({ CNM_USER: ' robo@pane ', CNM_PASS: 's3nh@' }))
      .toEqual({ user: 'robo@pane', password: 's3nh@' })

    for (const environment of [
      {},
      { CNM_USER: 'robo@pane' },
      { CNM_PASS: 's3nh@' },
      { CNM_USER: '   ', CNM_PASS: 's3nh@' },
    ]) {
      try {
        readCnmCredentials(environment)
        expect.unreachable('deveria recusar credencial incompleta')
      } catch (error) {
        expect(error).toBeInstanceOf(CnmCollectorError)
        expect((error as CnmCollectorError).code).toBe('credenciais_ausentes')
      }
    }
  })

  it('nunca deixa usuário ou senha numa mensagem mostrada', () => {
    const credentials = { user: 'robo@pane.com', password: 'Segredo#42' }
    const message = 'Falha ao preencher Segredo#42 para robo@pane.com; Segredo#42'
    const redacted = redactCnmSecrets(message, credentials)
    expect(redacted).not.toContain('Segredo#42')
    expect(redacted).not.toContain('robo@pane.com')
    expect(redacted).toBe('Falha ao preencher *** para ***; ***')
    expect(redactCnmSecrets('sem segredo', null)).toBe('sem segredo')
  })

  it('usa aparelho fixo e só aceita número como identificador', () => {
    expect(readCnmDeviceId({})).toBe(CNM_DEFAULT_DEVICE_ID)
    expect(readCnmDeviceId({ CNM_DISPOSITIVO: '123456' })).toBe('123456')
    expect(readCnmDeviceId({ CNM_DISPOSITIVO: 'abc' })).toBe(CNM_DEFAULT_DEVICE_ID)
  })

  it('calcula ontem no relógio de Brasília, inclusive na virada do dia em UTC', () => {
    // 02:30 UTC de 02/12 ainda é 23:30 de 01/12 em Brasília.
    expect(yesterdayInSaoPaulo(new Date('2026-12-02T02:30:00Z'))).toBe('2026-11-30')
    // 09:00 UTC (6h em Brasília), horário do agendamento.
    expect(yesterdayInSaoPaulo(new Date('2026-12-02T09:00:00Z'))).toBe('2026-12-01')
    expect(yesterdayInSaoPaulo(new Date('2026-03-01T12:00:00Z'))).toBe('2026-02-28')
  })

  it('classifica o resultado do login pelo que a tela mostra', () => {
    const base = { bodyText: '', loginFieldVisible: true, hash: '#!/login', dangerMessage: null }
    expect(classifyCnmLoginState(base)).toBeNull()
    expect(classifyCnmLoginState({ ...base, loginFieldVisible: false, hash: '#!/lista' }))
      .toEqual({ kind: 'ok' })
    expect(classifyCnmLoginState({ ...base, bodyText: CNM_SESSION_IN_USE_TEXT }))
      .toEqual({ kind: 'em_uso' })
    expect(classifyCnmLoginState({ ...base, dangerMessage: ' Usuário ou senha inválidos ' }))
      .toEqual({ kind: 'erro', message: 'Usuário ou senha inválidos' })
    // Ainda na rota de login sem campo visível: continua esperando.
    expect(classifyCnmLoginState({ ...base, loginFieldVisible: false })).toBeNull()
  })

  it('reconhece a recusa pela resposta do servidor do CNM', () => {
    expect(classifyCnmLoginResponse({
      mensagem: 'Nome do usuário ou senha incorreto',
      erro: 'Nome do usuário ou senha incorreto',
      tipo: 'danger',
    })).toEqual({ kind: 'erro', message: 'Nome do usuário ou senha incorreto' })
    expect(classifyCnmLoginResponse({ tipo: 'danger' }))
      .toEqual({ kind: 'erro', message: 'Recusa sem mensagem.' })
    for (const body of [null, 'texto', { tipo: 'success' }, {}]) {
      expect(classifyCnmLoginResponse(body)).toBeNull()
    }
  })

  it('aparelho em uso vence aviso vermelho: nunca derruba a outra conexão', () => {
    expect(classifyCnmLoginState({
      bodyText: CNM_SESSION_IN_USE_TEXT,
      loginFieldVisible: false,
      hash: '#!/lista',
      dangerMessage: 'qualquer aviso',
    })).toEqual({ kind: 'em_uso' })
  })
})

describe('saída pública da prova', () => {
  const credentials = { user: 'robo@pane.com', password: 'Segredo#42' }

  it('mostra a mensagem só quando ela foi escrita pelo robô', () => {
    expect(publicCnmFailure(
      new CnmCollectorError('login_recusado', 'O CNM recusou o login: Nome do usuário ou senha incorreto'),
      credentials,
    )).toEqual({
      codigo: 'login_recusado',
      mensagem: 'O CNM recusou o login: Nome do usuário ou senha incorreto',
    })
  })

  it('erro do leitor de planilha nunca expõe produto nem faturamento', () => {
    const parseError = new CnmSalesParseError(
      'total_divergente',
      'A soma dos produtos (R$ 4.321,00) difere do total informado no arquivo (R$ 4.300,00).',
    )
    const productError = new CnmSalesParseError(
      'linha_invalida',
      'Quantidade inválida para o produto "Pão de Fermentação Natural".',
    )
    for (const error of [parseError, productError]) {
      const failure = publicCnmFailure(error, credentials)
      expect(failure.codigo).toBe(error.code)
      expect(failure.mensagem).not.toMatch(/R\$|4\.321|Fermentação/)
    }
  })

  it('erro do navegador e erro do robô sem mensagem segura não mostram texto', () => {
    const browserError = new Error('locator.fill("Segredo#42") falhou em robo@pane.com')
    expect(publicCnmFailure(browserError, credentials).mensagem).not.toMatch(/Segredo|robo@/)
    expect(publicCnmFailure(browserError, credentials).codigo).toBe('erro_desconhecido')
    const downloadError = new CnmCollectorError('download_falhou', 'O CNM não concluiu o download: net::ERR_X R$ 10')
    expect(publicCnmFailure(downloadError, credentials).mensagem).not.toMatch(/R\$|ERR_X/)
    const loginError = new CnmCollectorError('login_recusado', 'Recusado para robo@pane.com com Segredo#42')
    expect(publicCnmFailure(loginError, credentials).mensagem).toBe('Recusado para *** com ***')
  })
})

// Página falsa: registra a ordem das chamadas que o login faz no navegador.
function fakeLoginPage(options: { responseBody: unknown; screen?: Record<string, unknown> | null; lateInUse?: boolean }) {
  const calls: string[] = []
  const locator = (selector: string) => {
    const handle = {
      first: () => handle,
      waitFor: async () => { calls.push(`aguardar ${selector}`) },
      fill: async (value: string) => { calls.push(`preencher ${selector} ${value === 'Segredo#42' ? '<senha>' : value}`) },
      click: async () => { calls.push(`clicar ${selector}`) },
    }
    return handle
  }
  const page = {
    goto: async (url: string) => { calls.push(`abrir ${url}`) },
    locator,
    getByText: (text: string) => locator(`texto:${text}`),
    getByRole: (_role: string, { name }: { name: string }) => locator(`papel:${name}`),
    waitForResponse: async () => {
      calls.push('esperar resposta do login')
      await Promise.resolve()
      return { json: async () => options.responseBody }
    },
    waitForFunction: async () => ({ jsonValue: async () => options.screen ?? false }),
    waitForTimeout: async () => undefined,
    evaluate: async () => options.lateInUse ?? false,
  }
  return { page: page as unknown as Page, calls }
}

const config = { profileDir: '', downloadDir: '', timeoutMs: 5_000 }
const okScreen = { bodyText: '', loginFieldVisible: false, hash: '#!/lista', dangerMessage: null }
const credentialsForPage = { user: 'robo@pane.com', password: 'Segredo#42' }

describe('loginCnm na página', () => {
  it('espera a resposta antes de clicar em Entrar e conclui quando a tela sai do login', async () => {
    const { page, calls } = fakeLoginPage({ responseBody: { tipo: 'success' }, screen: okScreen })
    await loginCnm(page, config, credentialsForPage)
    const responseIndex = calls.indexOf('esperar resposta do login')
    const clickIndex = calls.indexOf('clicar texto:Entrar')
    expect(responseIndex).toBeGreaterThanOrEqual(0)
    expect(clickIndex).toBeGreaterThan(responseIndex)
    expect(calls).toContain('preencher #senhaLogin:visible <senha>')
    expect(calls.some((call) => /Usar Aqui/i.test(call))).toBe(false)
  })

  it('senha errada vira login_recusado com texto fixo, sem repetir o servidor', async () => {
    const { page } = fakeLoginPage({ responseBody: { tipo: 'danger', mensagem: 'Conta Pane Salute CNPJ 00.000.000/0001-00 bloqueada' } })
    await expect(loginCnm(page, config, credentialsForPage)).rejects.toMatchObject({
      code: 'login_recusado',
      message: 'O CNM recusou o usuário ou a senha do robô.',
    })
  })

  it('usuário em outro aparelho cancela o aviso e nunca clica em Usar Aqui', async () => {
    for (const scenario of [
      { responseBody: { tipo: 'success' }, screen: { ...okScreen, bodyText: CNM_SESSION_IN_USE_TEXT } },
      { responseBody: { tipo: 'success' }, screen: okScreen, lateInUse: true },
      { responseBody: { tipo: 'danger', mensagem: 'Usuário já autenticado em outro dispositivo' } },
    ]) {
      const { page, calls } = fakeLoginPage(scenario)
      await expect(loginCnm(page, config, credentialsForPage)).rejects.toMatchObject({ code: 'usuario_em_uso' })
      expect(calls).toContain('clicar .sweet-alert button.cancel')
      expect(calls.some((call) => /Usar Aqui/i.test(call))).toBe(false)
    }
  })

  it('aviso vermelho na tela não é mostrado na saída', async () => {
    const { page } = fakeLoginPage({
      responseBody: { tipo: 'success' },
      screen: { ...okScreen, loginFieldVisible: true, hash: '#!/login', dangerMessage: 'Venda R$ 999 do Pão X' },
    })
    await expect(loginCnm(page, config, credentialsForPage)).rejects.toMatchObject({
      code: 'login_recusado',
      message: 'O CNM mostrou um aviso de erro logo depois do login.',
    })
  })
})
