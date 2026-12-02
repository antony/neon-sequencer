import { describe, expect, it } from 'vitest';
import { SecretBox } from './secrets.ts';

describe('SecretBox', () => {
	const box = new SecretBox('a-long-test-secret-value');
	it('round-trips and never stores plaintext', () => {
		const sealed = box.seal('{"apiKey":"abc123"}');
		expect(sealed).not.toContain('abc123');
		expect(box.open(sealed)).toBe('{"apiKey":"abc123"}');
		expect(box.seal('same')).not.toBe(box.seal('same')); // random IV
	});
	it('rejects tampering and the wrong key', () => {
		const sealed = box.seal('secret');
		const parts = sealed.split('.');
		parts[3] = Buffer.from('tampered').toString('base64url');
		expect(() => box.open(parts.join('.'))).toThrow();
		expect(() => new SecretBox('a-different-secret-value').open(sealed)).toThrow();
	});
	it('refuses short secrets', () => {
		expect(() => new SecretBox('short')).toThrow();
	});
});
