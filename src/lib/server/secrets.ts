import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

/**
 * AES-256-GCM for credentials stored in the database (API keys, OAuth tokens).
 * Format: "v1.<iv>.<tag>.<ciphertext>" (base64url). The key is derived from a secret string.
 */
export class SecretBox {
	private key: Buffer;
	constructor(secret: string) {
		if (!secret || secret.length < 16) throw new Error('Encryption secret must be at least 16 characters');
		this.key = createHash('sha256').update(`neon-sequencer:connections:${secret}`).digest();
	}
	seal(plaintext: string): string {
		const iv = randomBytes(12);
		const cipher = createCipheriv('aes-256-gcm', this.key, iv);
		const body = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
		return ['v1', iv, cipher.getAuthTag(), body].map((p) => (typeof p === 'string' ? p : p.toString('base64url'))).join('.');
	}
	open(sealed: string): string {
		const [v, iv, tag, body] = sealed.split('.');
		if (v !== 'v1' || !iv || !tag || body === undefined) throw new Error('Unrecognised encrypted value');
		const decipher = createDecipheriv('aes-256-gcm', this.key, Buffer.from(iv, 'base64url'));
		decipher.setAuthTag(Buffer.from(tag, 'base64url'));
		return Buffer.concat([decipher.update(Buffer.from(body, 'base64url')), decipher.final()]).toString('utf8');
	}
}
