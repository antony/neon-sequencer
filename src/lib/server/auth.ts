import { hash, verify } from '@node-rs/argon2';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { getDb } from './db';

export interface AuthUser {
	id: string;
	email: string;
	displayName: string;
}

const SESSION_DAYS = 30;
export const SESSION_COOKIE = 'neon_session';

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
const token = (bytes = 32) => randomBytes(bytes).toString('base64url');
const now = () => new Date().toISOString();

export async function registerUser(email: string, password: string, displayName: string): Promise<AuthUser> {
	const db = await getDb();
	email = email.trim().toLowerCase();
	if (!/^[^@\s]+@[^@\s]+$/.test(email)) throw new Error('Enter a valid email');
	if (password.length < 8) throw new Error('Password must be at least 8 characters');
	const existing = await db.selectFrom('users').select('id').where('email', '=', email).executeTakeFirst();
	if (existing) throw new Error('An account with that email already exists');
	const user = {
		id: randomUUID(),
		email,
		display_name: displayName.trim() || email.split('@')[0],
		password_hash: await hash(password),
		created_at: now()
	};
	await db.insertInto('users').values(user).execute();
	return { id: user.id, email, displayName: user.display_name };
}

export async function verifyLogin(email: string, password: string): Promise<AuthUser | null> {
	const db = await getDb();
	const row = await db
		.selectFrom('users')
		.selectAll()
		.where('email', '=', email.trim().toLowerCase())
		.executeTakeFirst();
	if (!row || !(await verify(row.password_hash, password))) return null;
	return { id: row.id, email: row.email, displayName: row.display_name };
}

export async function createSession(userId: string): Promise<{ token: string; expires: Date }> {
	const db = await getDb();
	const t = token();
	const expires = new Date(Date.now() + SESSION_DAYS * 864e5);
	await db
		.insertInto('sessions')
		.values({ id: sha256(t), user_id: userId, expires_at: expires.toISOString() })
		.execute();
	return { token: t, expires };
}

export async function userFromSession(t: string): Promise<AuthUser | null> {
	const db = await getDb();
	const row = await db
		.selectFrom('sessions')
		.innerJoin('users', 'users.id', 'sessions.user_id')
		.select(['users.id', 'users.email', 'users.display_name', 'sessions.expires_at'])
		.where('sessions.id', '=', sha256(t))
		.executeTakeFirst();
	if (!row || row.expires_at < now()) return null;
	return { id: row.id, email: row.email, displayName: row.display_name };
}

export async function deleteSession(t: string) {
	const db = await getDb();
	await db.deleteFrom('sessions').where('id', '=', sha256(t)).execute();
}

/** Personal API tokens, used as Bearer tokens by MCP clients. Only the hash is stored. */
export async function createApiToken(userId: string, name: string) {
	const db = await getDb();
	const t = `nsq_${token(24)}`;
	const id = randomUUID();
	await db
		.insertInto('api_tokens')
		.values({ id, user_id: userId, name: name || 'MCP token', token_hash: sha256(t), created_at: now(), last_used_at: null })
		.execute();
	return { id, token: t };
}

export async function listApiTokens(userId: string) {
	const db = await getDb();
	return db
		.selectFrom('api_tokens')
		.select(['id', 'name', 'created_at', 'last_used_at'])
		.where('user_id', '=', userId)
		.orderBy('created_at', 'desc')
		.execute();
}

export async function revokeApiToken(userId: string, id: string) {
	const db = await getDb();
	await db.deleteFrom('api_tokens').where('id', '=', id).where('user_id', '=', userId).execute();
}

export async function userFromApiToken(t: string): Promise<AuthUser | null> {
	const db = await getDb();
	const row = await db
		.selectFrom('api_tokens')
		.innerJoin('users', 'users.id', 'api_tokens.user_id')
		.select(['users.id', 'users.email', 'users.display_name', 'api_tokens.id as token_id'])
		.where('api_tokens.token_hash', '=', sha256(t))
		.executeTakeFirst();
	if (!row) return null;
	await db.updateTable('api_tokens').set({ last_used_at: now() }).where('id', '=', row.token_id).execute();
	return { id: row.id, email: row.email, displayName: row.display_name };
}
