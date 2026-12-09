import { describe, expect, it } from 'vitest'
import { crc32, zipSemCompressao } from './zipSemCompressao'

const encoder = new TextEncoder()
describe('CRC-32, vetores externos', () => {
  for (const [texto, tamanho, esperado] of [
    ['123456789', 9, 0xcbf43926], ['<a>ção</a>', 12, 0xe12090c2], ['<b/>', 4, 0x0397a28d],
    ['\uFEFFchave;valor\r\n1;2,50\r\n', 24, 0xc13dfe87],
  ] as const) it(texto, () => {
    expect(encoder.encode(texto)).toHaveLength(tamanho)
    expect(crc32(encoder.encode(texto))).toBe(esperado)
  })
})

// Leitor independente: usa o diretório central para localizar as entradas locais.
// Não importa CRC nem lógica de cabeçalho do montador.
export function lerZip(bytes: Uint8Array) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const u16 = (p: number) => v.getUint16(p, true)
  const u32 = (p: number) => v.getUint32(p, true)
  const fim = bytes.length - 22
  expect(u32(fim)).toBe(0x06054b50)
  expect(u16(fim + 4)).toBe(0); expect(u16(fim + 6)).toBe(0)
  expect(u16(fim + 8)).toBe(u16(fim + 10))
  expect(u32(fim + 12) + u32(fim + 16)).toBe(fim)
  const resultado: { nome: string; bytes: Uint8Array; crc: number }[] = []
  let dir = u32(fim + 16)
  let localEsperado = 0
  for (let i = 0; i < u16(fim + 10); i++) {
    expect(u32(dir)).toBe(0x02014b50)
    expect(u16(dir + 8)).toBe(0x0800); expect(u16(dir + 10)).toBe(0)
    expect(u32(dir + 20)).toBe(u32(dir + 24))
    const p = u32(dir + 42)
    expect(p).toBe(localEsperado)
    expect(u32(p)).toBe(0x04034b50)
    expect(u16(p + 6)).toBe(0x0800); expect(u16(p + 8)).toBe(0)
    expect(u32(p + 14)).toBe(u32(dir + 16))
    expect(u32(p + 18)).toBe(u32(dir + 20)); expect(u32(p + 22)).toBe(u32(dir + 24))
    expect(u16(p + 10)).toBe(u16(dir + 12)); expect(u16(p + 12)).toBe(u16(dir + 14))
    expect(u16(p + 12) & 31).toBeGreaterThan(0)
    expect((u16(p + 12) >> 5) & 15).toBeGreaterThan(0)
    const nome = new TextDecoder().decode(bytes.subarray(dir + 46, dir + 46 + u16(dir + 28)))
    expect(new TextDecoder().decode(bytes.subarray(p + 30, p + 30 + u16(p + 26)))).toBe(nome)
    const inicio = p + 30 + u16(p + 26) + u16(p + 28)
    const conteudo = bytes.subarray(inicio, inicio + u32(p + 22))
    resultado.push({ nome, bytes: conteudo, crc: u32(p + 14) })
    localEsperado = inicio + conteudo.length
    dir += 46 + u16(dir + 28) + u16(dir + 30) + u16(dir + 32)
  }
  expect(localEsperado).toBe(u32(fim + 16)); expect(dir).toBe(fim)
  return resultado
}
it('diretórios, UTF-8, pasta de canceladas, CRC externo e bytes preservados', () => {
  const arquivos = [{ nome: 'ação-nfe.xml', bytes: encoder.encode('<a>ção</a>') },
    { nome: 'canceladas/nota-nfe.xml', bytes: encoder.encode('<b/>') },
    { nome: 'lista.csv', bytes: encoder.encode('\uFEFFchave;valor\r\n1;2,50\r\n') }]
  const lidos = lerZip(zipSemCompressao(arquivos, new Date('2026-11-30T23:30:00Z')))
  expect(lidos.map(a => a.nome)).toEqual(arquivos.map(a => a.nome))
  expect(lidos.map(a => a.bytes)).toEqual(arquivos.map(a => a.bytes))
  expect(lidos.map(a => a.crc)).toEqual([0xe12090c2, 0x0397a28d, 0xc13dfe87])
})
it('data e hora DOS no relógio de Brasília, não em UTC', () => {
  const zip = zipSemCompressao([{ nome: 'n', bytes: new Uint8Array() }], new Date('2026-12-01T02:30:00Z'))
  const v = new DataView(zip.buffer)
  // 30/11/2026 23:30:00 em Brasília: dia (46<<9)|(11<<5)|30 e hora (23<<11)|(30<<5).
  expect([v.getUint16(10, true), v.getUint16(12, true)]).toEqual([48064, 23934])
  const utc = new DataView(zipSemCompressao([{ nome: 'n', bytes: new Uint8Array() }], new Date('2026-12-01T02:30:00Z'), 'UTC').buffer)
  expect([utc.getUint16(10, true), utc.getUint16(12, true)]).toEqual([5056, 23937])
  const antigo = new DataView(zipSemCompressao([{ nome: 'n', bytes: new Uint8Array() }], new Date('1970-01-01Z')).buffer)
  expect([antigo.getUint16(10, true), antigo.getUint16(12, true)]).toEqual([0, 33])
})
it('ZIP vazio válido; data DOS limitada; recusa limites e caminhos perigosos', () => {
  expect(lerZip(zipSemCompressao([]))).toEqual([])
  expect(lerZip(zipSemCompressao([{ nome: 'n', bytes: new Uint8Array() }], new Date('1970-01-01Z')))).toHaveLength(1)
  expect(() => zipSemCompressao(Array.from({ length: 65536 }, () => ({ nome: 'n', bytes: new Uint8Array() })))).toThrow('65.535')
  for (const nome of ['../n', '/n', 'a\\n', '\0']) expect(() => zipSemCompressao([{ nome, bytes: new Uint8Array() }])).toThrow('Nome')
  expect(() => zipSemCompressao([{ nome: 'n', bytes: new Uint8Array() }, { nome: 'n', bytes: new Uint8Array() }])).toThrow('repetido')
  // Um array simulado de tamanho excessivo permite testar a guarda sem alocar 4 GB.
  expect(() => zipSemCompressao([{ nome: 'n', bytes: { length: 0x100000000 } as Uint8Array }])).toThrow('limite')
  expect(() => zipSemCompressao([{ nome: 'n', bytes: { length: 0xffffffff } as Uint8Array }])).toThrow('4 GB')
})
