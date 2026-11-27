import { describe, it, expect } from 'vitest'
import { pickAudioMime, filenameForMime, sniffAudioType } from '@/lib/audio-format'

describe('pickAudioMime', () => {
  it('prefers webm/opus when the browser supports it (desktop Chrome/Firefox)', () => {
    expect(pickAudioMime(() => true)).toBe('audio/webm;codecs=opus')
  })

  it('falls back to audio/mp4 when only mp4 is supported (iOS Safari)', () => {
    const iosSupported = (m: string) => m === 'audio/mp4' || m === 'audio/mp4;codecs=mp4a.40.2'
    // iOS supports mp4 but NOT webm — must not return a webm type
    const picked = pickAudioMime(iosSupported)
    expect(picked.startsWith('audio/mp4')).toBe(true)
    expect(picked).toBe('audio/mp4;codecs=mp4a.40.2')
  })

  it('returns empty string (UA default) when nothing in the list is supported', () => {
    expect(pickAudioMime(() => false)).toBe('')
  })
})

describe('filenameForMime', () => {
  it('maps webm and mp4 to matching extensions so Whisper detects the format', () => {
    expect(filenameForMime('audio/webm;codecs=opus')).toBe('voice.webm')
    expect(filenameForMime('audio/webm')).toBe('voice.webm')
    expect(filenameForMime('audio/mp4')).toBe('voice.mp4') // iOS recording
    expect(filenameForMime('audio/mp4;codecs=mp4a.40.2')).toBe('voice.mp4')
  })

  it('maps aac/m4a variants to .m4a', () => {
    expect(filenameForMime('audio/aac')).toBe('voice.m4a')
    expect(filenameForMime('audio/x-m4a')).toBe('voice.m4a')
  })

  it('falls back to voice.webm for empty/unknown types', () => {
    expect(filenameForMime('')).toBe('voice.webm')
    expect(filenameForMime(undefined)).toBe('voice.webm')
    expect(filenameForMime('application/octet-stream')).toBe('voice.webm')
  })
})

describe('sniffAudioType', () => {
  const b = (...x: number[]) => new Uint8Array(x)
  const s = (str: string) => [...str].map(c => c.charCodeAt(0))
  it('recognises the containers browsers record and Whisper accepts', () => {
    expect(sniffAudioType(b(0x1a, 0x45, 0xdf, 0xa3))).toBe('webm')
    expect(sniffAudioType(b(0, 0, 0, 0x20, ...s('ftypM4A ')))).toBe('mp4')
    expect(sniffAudioType(b(0, 0, 0, 0x20, ...s('ftypisom')))).toBe('mp4')
    expect(sniffAudioType(b(...s('OggS'), 0))).toBe('ogg')
    expect(sniffAudioType(b(...s('RIFF'), 0, 0, 0, 0, ...s('WAVE')))).toBe('wav')
    expect(sniffAudioType(b(...s('fLaC')))).toBe('flac')
    expect(sniffAudioType(b(...s('ID3'), 4))).toBe('mp3')
    expect(sniffAudioType(b(0xff, 0xfb, 0x90))).toBe('mp3')
    expect(sniffAudioType(b(0xff, 0xf1, 0x50))).toBe('mp3')   // ADTS AAC
  })
  it('refuses images, text, a WebP RIFF and empty input', () => {
    expect(sniffAudioType(b(0, 0, 0, 0x18, ...s('ftypheic')))).toBeNull()
    expect(sniffAudioType(b(0, 0, 0, 0x18, ...s('ftypavif')))).toBeNull()
    expect(sniffAudioType(b(0x89, 0x50, 0x4e, 0x47))).toBeNull()
    expect(sniffAudioType(b(...s('RIFF'), 0, 0, 0, 0, ...s('WEBP')))).toBeNull()
    expect(sniffAudioType(b(...s('<html>')))).toBeNull()
    expect(sniffAudioType(b())).toBeNull()
  })
})
