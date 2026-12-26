import { describe, expect, it } from 'vitest';
import {
  buildCollabInviteUrl,
  decryptCollabFrame,
  encryptCollabFrame,
  generateCollabRoomId,
  generateCollabRoomKey,
  parseCollabInviteLink,
} from '../collabCrypto';

describe('collabCrypto', () => {
  it('encrypts and decrypts binary CRDT frames with AES-256-GCM', async () => {
    const key = generateCollabRoomKey();
    const payload = new TextEncoder().encode('inkfolio-crdt-update-payload-123');
    const encrypted = await encryptCollabFrame(key, payload);
    expect(encrypted.byteLength).toBeGreaterThan(payload.byteLength);

    const decrypted = await decryptCollabFrame(key, encrypted);
    expect(new TextDecoder().decode(decrypted)).toBe('inkfolio-crdt-update-payload-123');
  });

  it('rejects wrong room keys and tampered ciphertext', async () => {
    const keyA = generateCollabRoomKey();
    const keyB = generateCollabRoomKey();
    const frame = await encryptCollabFrame(keyA, new Uint8Array([1, 2, 3, 4, 5]));

    await expect(decryptCollabFrame(keyB, frame)).rejects.toThrow();

    const tampered = new Uint8Array(frame);
    tampered[tampered.length - 1] ^= 0xff;
    await expect(decryptCollabFrame(keyA, tampered)).rejects.toThrow();
  });

  it('builds and parses invite URLs keeping keys exclusively in the URL fragment', () => {
    const roomId = generateCollabRoomId();
    const key = generateCollabRoomKey();
    const relay = 'wss://relay.example.com';

    const url = buildCollabInviteUrl('https://inkfolio.app/app/', roomId, key, relay);
    expect(url).toContain('#collab=');
    expect(new URL(url).search).toBe('');

    const parsed = parseCollabInviteLink(url);
    expect(parsed).toEqual({ roomId, key, relayUrl: relay });

    expect(parseCollabInviteLink(`${roomId}:${key}`)).toEqual({ roomId, key });
    expect(parseCollabInviteLink('https://example.com/not-a-room')).toBeNull();
  });
});
