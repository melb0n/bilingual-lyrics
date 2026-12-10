import "server-only";
import { kv } from "./store";

/**
 * Public Music Stand links: a random, unguessable code per service type. Anyone with the link can view
 * that service type's current set (no sign-in). Resetting makes a new code and stops the old one working.
 */
const store = () => kv("stand-links");
const TOKEN = /^[A-Za-z0-9_-]{22}$/;

function newToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export async function shareLinkFor(serviceTypeId: string, reset = false): Promise<string> {
  const s = await store();
  const current = await s.get(`type:${serviceTypeId}`);
  if (current && !reset) return current;
  if (current) await s.delete(`token:${current}`);
  const token = newToken();
  await s.set(`token:${token}`, serviceTypeId);
  await s.set(`type:${serviceTypeId}`, token);
  return token;
}

/** The service type a public link is for, or null if the link is unknown or was reset. */
export async function resolveShareLink(token: string): Promise<string | null> {
  if (!TOKEN.test(token)) return null;
  return (await store()).get(`token:${token}`);
}
