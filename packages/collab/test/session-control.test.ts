import { describe, expect, it } from 'vitest';
import { encodeControl, parseControl, readControlBody } from '../src/control';
import * as decoding from 'lib0/decoding';

const token = 'x'.repeat(40);

describe('credencial de sesión en el canal de control', () => {
  it('session lleva token y rol', () => {
    expect(parseControl(JSON.stringify({ type: 'session', token, role: 'invitado' }))).toEqual({
      type: 'session',
      token,
      role: 'invitado',
    });
    expect(parseControl(JSON.stringify({ type: 'session', token, role: 'dios' }))).toBeNull();
    expect(parseControl(JSON.stringify({ type: 'session', token: 'corto', role: 'productor' }))).toBeNull();
    expect(parseControl(JSON.stringify({ type: 'session', token: 'x'.repeat(600), role: 'productor' }))).toBeNull();
  });

  it('resume viaja con los clientID y no admite basura', () => {
    expect(parseControl(JSON.stringify({
      type: 'resume',
      token,
      clientIds: [7, 7, 9],
    }))).toEqual({ type: 'resume', token, clientIds: [7, 9] });

    expect(parseControl(JSON.stringify({ type: 'resume', token, clientIds: [-1] }))).toBeNull();
    expect(parseControl(JSON.stringify({ type: 'resume', token, clientIds: ['7'] }))).toBeNull();
    expect(parseControl(JSON.stringify({
      type: 'resume',
      token,
      clientIds: Array.from({ length: 9 }, (_, i) => i),
    }))).toBeNull();
  });

  it('sessionExpired es un aviso sin campos', () => {
    expect(parseControl(JSON.stringify({ type: 'sessionExpired' }))).toEqual({ type: 'sessionExpired' });
  });

  it('el mensaje sobrevive al codec binario del protocolo', () => {
    const encoded = encodeControl({ type: 'resume', token, clientIds: [3] });
    const decoder = decoding.createDecoder(encoded);
    expect(decoding.readVarUint(decoder)).toBe(2);
    expect(readControlBody(decoder)).toEqual({ type: 'resume', token, clientIds: [3] });
  });

  it('denied lleva el motivo en inglés si el servidor lo manda (01-H10)', () => {
    expect(parseControl(JSON.stringify({ type: 'denied', reason: 'No.', reasonEn: 'No.', command: 'x' }))).toEqual({
      type: 'denied',
      reason: 'No.',
      reasonEn: 'No.',
      command: 'x',
    });
    // Un servidor viejo sin reasonEn sigue valiendo; un reasonEn raro se ignora.
    expect(parseControl(JSON.stringify({ type: 'denied', reason: 'No.' }))).toEqual({ type: 'denied', reason: 'No.' });
    expect(parseControl(JSON.stringify({ type: 'denied', reason: 'No.', reasonEn: 3 }))).toEqual({ type: 'denied', reason: 'No.' });
  });
});


describe('con qué versión se habla en la sala', () => {
  it('hello y roomVersion llevan un entero desde 1, y nada más', () => {
    for (const type of ['hello', 'roomVersion']) {
      expect(parseControl(JSON.stringify({ type, commands: 2 }))).toEqual({ type, commands: 2 });
      for (const commands of [0, -1, 1.5, '2', null, undefined]) expect(parseControl(JSON.stringify({ type, commands }))).toBeNull();
    }
  });
});
