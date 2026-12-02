import { describe, expect, it } from 'vitest'
import { CnmCollectorError } from './collector'
import {
  CNM_DEFAULT_DEVICE_ID,
  CNM_SESSION_IN_USE_TEXT,
  classifyCnmLoginResponse,
  classifyCnmLoginState,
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
