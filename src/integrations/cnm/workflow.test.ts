import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { readCnmExclusiveUser } from './login'

const WORKFLOW = readFileSync('.github/workflows/cnm-prova.yml', 'utf8').replace(/\r\n/g, '\n')

// Copia ao pé da letra o script do passo "Conferir segredos do CNM".
function secretsStepScript(): string {
  const stepStart = WORKFLOW.indexOf('      - name: Conferir segredos do CNM\n')
  expect(stepStart).toBeGreaterThanOrEqual(0)
  const marker = '        run: |\n'
  const start = WORKFLOW.indexOf(marker, stepStart)
  expect(start).toBeGreaterThan(stepStart)
  const lines = WORKFLOW.slice(start + marker.length).split('\n')
  const body: string[] = []
  for (const line of lines) {
    if (line.trim() !== '' && !line.startsWith('          ')) break
    body.push(line.slice(10))
  }
  return body.join('\n')
}

function runSecretsStep(environment: Record<string, string>): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'cnm-workflow-'))
  try {
    const output = path.join(dir, 'output')
    const summary = path.join(dir, 'summary')
    writeFileSync(output, '')
    writeFileSync(summary, '')
    execFileSync('bash', ['-e', '-c', secretsStepScript()], {
      env: { NODE_ENV: 'test', PATH: process.env.PATH ?? '', GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: summary, ...environment },
      stdio: 'pipe',
    })
    return readFileSync(output, 'utf8').trim()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

describe('workflow da prova CNM', () => {
  it('só segue quando usuário e senha existem; senão pula com aviso', () => {
    expect(runSecretsStep({ CNM_USER: 'robo', CNM_PASS: 'x' })).toBe('prontos=true')
    expect(runSecretsStep({ CNM_USER: 'robo', CNM_PASS: '' })).toBe('prontos=false')
    expect(runSecretsStep({ CNM_USER: '', CNM_PASS: 'x' })).toBe('prontos=false')
    expect(runSecretsStep({})).toBe('prontos=false')
  })

  it('cada passo depois da conferência depende dos segredos prontos', () => {
    const stepsSection = WORKFLOW.slice(WORKFLOW.indexOf('\n    steps:\n'))
    // [cabeçalho, exigir main, conferir segredos, ...passos que dependem deles]
    const steps = stepsSection.split('\n      - ').slice(3)
    expect(steps.length).toBeGreaterThanOrEqual(4)
    for (const step of steps) {
      expect(step).toContain("if: steps.segredos.outputs.prontos == 'true'")
    }
  })

  it('repositório público: nunca publica arquivo, captura ou segredo no log', () => {
    expect(WORKFLOW).not.toMatch(/upload-artifact/)
    expect(WORKFLOW).not.toMatch(/screenshot|\.png|\.xls/i)
    expect(WORKFLOW).not.toMatch(/echo[^\n]*\$CNM_(USER|PASS)/)
    expect(WORKFLOW).toContain('permissions:\n  contents: read')
  })

  it('senha só no passo que confere e no que roda o robô, e só com a main', () => {
    expect(WORKFLOW.match(/secrets\.CNM_PASS/g)).toHaveLength(2)
    expect(WORKFLOW).not.toMatch(/\n    env:\n/)
    expect(WORKFLOW).not.toMatch(/pull_request/)
    expect(WORKFLOW).toContain('if [[ "$GITHUB_REF" != "refs/heads/main" ]]; then')
    expect(WORKFLOW).toContain('persist-credentials: false')
    // Segredos no ambiente travado na main, não no repositório inteiro.
    expect(WORKFLOW).toMatch(/\n    environment: cnm\n/)
    const installStep = WORKFLOW.slice(WORKFLOW.indexOf('- name: Instalar dependencias'))
      .split('\n      - ')[0]
    expect(installStep).not.toMatch(/CNM_/)
  })

  it('marcação de usuário exclusivo só no passo que roda o robô, com o valor que o robô aceita', () => {
    expect(WORKFLOW.match(/CNM_USUARIO_EXCLUSIVO:/g)).toHaveLength(1)
    const robotStep = WORKFLOW.slice(WORKFLOW.indexOf('- name: Entrar no CNM e conferir o XLS'))
      .split('\n      - ')[0]
    const value = /\n {10}CNM_USUARIO_EXCLUSIVO: "([^"]*)"\n/.exec(robotStep)?.[1]
    expect(value).toBeDefined()
    expect(readCnmExclusiveUser({ CNM_USUARIO_EXCLUSIVO: value })).toBe(true)
    expect(robotStep).toContain('run: npx tsx scripts/cnm-prova.ts')
  })
})
