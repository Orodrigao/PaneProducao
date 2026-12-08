import { beforeEach, describe, expect, it, vi } from 'vitest'

// O módulo cria o cliente Supabase ao ser importado; aqui ele é substituído.
vi.mock('@/lib/supabase', () => ({ supabase: { rpc: vi.fn() } }))

import { supabase } from '@/lib/supabase'
import {
  destinatarioDoCadastro,
  fechamentoChamada,
  fechamentoHref,
  fechamentoLojas,
  fechamentoSelecaoDaUrl,
  loadLojasClienteRomaneio,
  lojaClienteNoDia,
  lojasClienteFromRows,
  segueRegrasDeCliente,
  type LojaClienteRomaneio,
} from './lojasCliente'

// Como `list_lojas_cliente_romaneio` devolve: só lojas ligadas.
const linhaEx = {
  loja_cliente_id: 'ex', destination_code: 'EX', nome: 'Buck (EX)', cliente_desde: '2026-01-01',
  razao_social: 'Buck Comércio de Alimentos LTDA - ME', cnpj: '28.994.014/0001-97', cidade: 'Caxias do Sul, RS',
  le_fechamento: true,
}
const linhaJa = {
  loja_cliente_id: 'ja', destination_code: 'JA', nome: 'Loja JA (cliente)', cliente_desde: '2026-12-14',
  razao_social: 'Comprador JA Ltda', cnpj: '11.111.111/0001-11', cidade: null,
  le_fechamento: false,
}

function lojas(...rows: Record<string, unknown>[]): LojaClienteRomaneio[] {
  return lojasClienteFromRows(rows)
}

beforeEach(() => {
  vi.mocked(supabase.rpc).mockReset()
})

describe('lista de lojas clientes', () => {
  it('traduz a resposta do banco', () => {
    expect(lojas(linhaEx)).toEqual([{
      id: 'ex', destinationCode: 'EX', nome: 'Buck (EX)', clienteDesde: '2026-01-01',
      razaoSocial: 'Buck Comércio de Alimentos LTDA - ME', cnpj: '28.994.014/0001-97', cidade: 'Caxias do Sul, RS',
      leFechamento: true,
    }])
  })

  it('linha sem loja ou sem destino some, em vez de virar cliente', () => {
    expect(lojas({ ...linhaJa, loja_cliente_id: null }, { ...linhaJa, destination_code: ' ' })).toEqual([])
    expect(lojasClienteFromRows(null)).toEqual([])
  })

  it('le_fechamento só vale com verdadeiro de fato', () => {
    expect(lojas({ ...linhaEx, le_fechamento: 'true' })[0].leFechamento).toBe(false)
  })

  it('janela do deploy: sem a função no banco, nenhuma loja do cadastro', async () => {
    vi.mocked(supabase.rpc).mockResolvedValueOnce({ data: null, error: { code: 'PGRST202', message: 'not found' } } as never)
    await expect(loadLojasClienteRomaneio()).resolves.toEqual({ lojas: [], disponivel: false })
  })

  it('outro erro sobe para a tela', async () => {
    vi.mocked(supabase.rpc).mockResolvedValueOnce({ data: null, error: { code: '42883', message: 'function private.outra does not exist' } } as never)
    await expect(loadLojasClienteRomaneio()).rejects.toMatchObject({ code: '42883' })
  })

  it('resposta normal', async () => {
    vi.mocked(supabase.rpc).mockResolvedValueOnce({ data: [linhaEx, linhaJa], error: null } as never)
    const carregadas = await loadLojasClienteRomaneio()
    expect(carregadas.disponivel).toBe(true)
    expect(carregadas.lojas.map(loja => loja.id)).toEqual(['ex', 'ja'])
  })
})

describe('regras de cliente no Romaneio', () => {
  const cadastro = lojas(linhaEx, linhaJa)

  it('a JA só vira cliente a partir da data da venda', () => {
    expect(lojaClienteNoDia(cadastro, 'JA', '2026-12-13')).toBeNull()
    expect(lojaClienteNoDia(cadastro, 'ja', '2026-12-14')?.id).toBe('ja')
    expect(segueRegrasDeCliente(cadastro, 'JA', '2026-12-13')).toBe(false)
    expect(segueRegrasDeCliente(cadastro, 'JA', '2026-12-20')).toBe(true)
  })

  it('a EX segue as regras pelo código, mesmo sem o cadastro (janela do deploy)', () => {
    expect(segueRegrasDeCliente([], 'EX', '2026-12-07')).toBe(true)
    expect(segueRegrasDeCliente([], 'ex', '2025-06-01')).toBe(true)
  })

  it('JC e destino desconhecido nunca são clientes', () => {
    expect(segueRegrasDeCliente(cadastro, 'JC', '2026-12-20')).toBe(false)
    expect(segueRegrasDeCliente(cadastro, null, '2026-12-20')).toBe(false)
  })

  it('loja sem data de início não é cliente, como no banco', () => {
    expect(lojaClienteNoDia(lojas({ ...linhaJa, cliente_desde: null }), 'JA', '2026-12-20')).toBeNull()
  })

  it('destinatário vem do cadastro, com a cidade quando houver', () => {
    expect(destinatarioDoCadastro(lojaClienteNoDia(cadastro, 'EX', '2026-12-07'))).toEqual({
      name: 'Buck Comércio de Alimentos LTDA - ME', cnpj: '28.994.014/0001-97', location: 'Caxias do Sul, RS',
    })
    expect(destinatarioDoCadastro(lojaClienteNoDia(cadastro, 'JA', '2026-12-20'))).toEqual({
      name: 'Comprador JA Ltda', cnpj: '11.111.111/0001-11',
    })
  })

  it('sem razão social ou CNPJ, o impresso fica com o de sempre', () => {
    expect(destinatarioDoCadastro(null)).toBeNull()
    expect(destinatarioDoCadastro(lojas({ ...linhaJa, cnpj: null })[0])).toBeNull()
  })
})

describe('Fechamento por loja', () => {
  it('só as lojas que a pessoa pode abrir', () => {
    expect(fechamentoLojas({ disponivel: true, lojas: lojas(linhaEx, linhaJa) }).map(loja => loja.lojaId)).toEqual(['ex'])
  })

  it('a EX abre primeiro, mesmo com loja de código anterior', () => {
    const ab = { ...linhaJa, loja_cliente_id: 'ab', destination_code: 'AB', le_fechamento: true }
    const ja = { ...linhaJa, le_fechamento: true }
    expect(fechamentoLojas({ disponivel: true, lojas: lojas(ja, ab, linhaEx) }).map(loja => loja.lojaId))
      .toEqual(['ex', 'ab', 'ja'])
  })

  it('janela do deploy: só o Fechamento EX, com o acesso decidido no banco', () => {
    expect(fechamentoLojas({ disponivel: false, lojas: [] })).toEqual([{ lojaId: 'ex', destinationCode: 'EX', clienteDesde: null }])
  })

  it('a EX continua na função de sempre; as outras, no Fechamento por loja', () => {
    expect(fechamentoChamada({ lojaId: 'ex', destinationCode: 'EX' }, '2026-12-01', '2026-12-07'))
      .toEqual({ fn: 'list_romaneio_ex_fechamento', args: { p_de: '2026-12-01', p_ate: '2026-12-07' } })
    expect(fechamentoChamada({ lojaId: 'ja', destinationCode: 'JA' }, '2026-12-14', '2026-12-20'))
      .toEqual({ fn: 'list_loja_cliente_fechamento', args: { p_loja_cliente_id: 'ja', p_de: '2026-12-14', p_ate: '2026-12-20' } })
  })

  it('lê loja e período do endereço', () => {
    expect(fechamentoSelecaoDaUrl('?loja=JA&de=2026-12-14&ate=2026-12-20'))
      .toEqual({ lojaId: 'ja', periodo: { from: '2026-12-14', to: '2026-12-20' } })
  })

  it('período inválido ou invertido é ignorado; a loja continua valendo', () => {
    expect(fechamentoSelecaoDaUrl('?loja=ja&de=2026-12-20&ate=2026-12-14')).toEqual({ lojaId: 'ja', periodo: null })
    expect(fechamentoSelecaoDaUrl('?loja=ja&de=14/12/2026&ate=2026-12-20')).toEqual({ lojaId: 'ja', periodo: null })
    expect(fechamentoSelecaoDaUrl('?loja=ja&de=2026-02-30&ate=2026-03-02')).toEqual({ lojaId: 'ja', periodo: null })
    expect(fechamentoSelecaoDaUrl('?loja=..%2Fadmin')).toEqual({ lojaId: null, periodo: null })
    expect(fechamentoSelecaoDaUrl('')).toEqual({ lojaId: null, periodo: null })
  })

  it('monta o atalho do Fechamento da loja', () => {
    expect(fechamentoHref('ja', '2026-12-14', '2026-12-20')).toBe('/relatorios/romaneios?loja=ja&de=2026-12-14&ate=2026-12-20')
    expect(fechamentoHref('ex')).toBe('/relatorios/romaneios?loja=ex')
  })
})
