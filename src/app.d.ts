import type { AuthUser } from '#lib/server/auth.ts';

declare global {
	namespace App {
		interface Locals {
			user: AuthUser | null;
		}
	}
}

export {};
