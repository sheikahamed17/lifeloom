import { describe, it, expect } from 'vitest'
import { sniffImageType } from '@/lib/image-sniff'

const bytes = (...b: Array<number | string>) => new Uint8Array(b.flatMap(x => typeof x === 'string' ? [...x].map(c => c.charCodeAt(0)) : [x]))

describe('sniffImageType (the file’s real type, from its first bytes)', () => {
  it('recognises JPEG, PNG, WebP and HEIC', () => {
    expect(sniffImageType(bytes(0xff, 0xd8, 0xff, 0xe0, 0, 0))).toBe('image/jpeg')
    expect(sniffImageType(bytes(0x89, 'PNG', 0x0d, 0x0a, 0x1a, 0x0a))).toBe('image/png')
    expect(sniffImageType(bytes('RIFF', 0, 0, 0, 0, 'WEBP'))).toBe('image/webp')
    expect(sniffImageType(bytes(0, 0, 0, 0x18, 'ftyp', 'heic'))).toBe('image/heic')
    expect(sniffImageType(bytes(0, 0, 0, 0x18, 'ftyp', 'mif1'))).toBe('image/heic')
  })

  it('refuses anything else, whatever it claims to be', () => {
    expect(sniffImageType(bytes('<svg xmlns="http://www.w3.org/2000/svg"'))).toBeNull()
    expect(sniffImageType(bytes('<!DOCTYPE html>'))).toBeNull()
    expect(sniffImageType(bytes('%PDF-1.7'))).toBeNull()
    expect(sniffImageType(bytes(0, 0, 0, 0x18, 'ftyp', 'mp42'))).toBeNull()   // a video, not HEIC
    expect(sniffImageType(new Uint8Array())).toBeNull()
  })
})
