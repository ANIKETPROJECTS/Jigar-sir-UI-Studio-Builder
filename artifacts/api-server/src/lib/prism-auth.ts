import {
  createHmac,
  randomBytes,
  scryptSync,
  timingSafeEqual,
} from "node:crypto";
import type { Request, Response } from "express";
import type { AuthUser } from "@workspace/api-zod";

const sessionCookieName = "prism_session";
const sessionDurationSeconds = 8 * 60 * 60;
const passwordSaltBytes = 16;
const passwordHashBytes = 64;
const scryptCost = 16_384;
const scryptBlockSize = 8;
const scryptParallelization = 1;

interface SessionPayload {
  user: AuthUser;
  expiresAt: number;
}

function getSessionSecret(): string {
  const secret = process.env["SESSION_SECRET"];
  if (!secret || Buffer.byteLength(secret) < 32) {
    throw new Error("SESSION_SECRET must contain at least 32 bytes.");
  }
  return secret;
}

function base64Url(value: Buffer | string): string {
  return Buffer.from(value).toString("base64url");
}

function sign(value: string): string {
  return createHmac("sha256", getSessionSecret())
    .update(value)
    .digest("base64url");
}

export function hashWebPassword(password: string): string {
  const salt = randomBytes(passwordSaltBytes);
  const derived = scryptSync(password, salt, passwordHashBytes, {
    N: scryptCost,
    r: scryptBlockSize,
    p: scryptParallelization,
    maxmem: 64 * 1024 * 1024,
  });

  return [
    "scrypt",
    String(scryptCost),
    String(scryptBlockSize),
    String(scryptParallelization),
    base64Url(salt),
    base64Url(derived),
  ].join("$");
}

export function verifyWebPassword(password: string, encoded: string): boolean {
  const [algorithm, cost, blockSize, parallelization, saltValue, hashValue] =
    encoded.split("$");
  if (
    algorithm !== "scrypt" ||
    cost !== String(scryptCost) ||
    blockSize !== String(scryptBlockSize) ||
    parallelization !== String(scryptParallelization) ||
    !saltValue ||
    !hashValue
  ) {
    return false;
  }

  const expected = Buffer.from(hashValue, "base64url");
  const salt = Buffer.from(saltValue, "base64url");
  if (expected.length !== passwordHashBytes || salt.length !== passwordSaltBytes) {
    return false;
  }

  try {
    const actual = scryptSync(password, salt, expected.length, {
      N: Number(cost),
      r: Number(blockSize),
      p: Number(parallelization),
      maxmem: 64 * 1024 * 1024,
    });
    return timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

export function createSessionCookie(
  response: Response,
  user: AuthUser,
): void {
  const payload: SessionPayload = {
    user,
    expiresAt: Math.floor(Date.now() / 1000) + sessionDurationSeconds,
  };
  const serialized = base64Url(JSON.stringify(payload));
  const value = `${serialized}.${sign(serialized)}`;
  const secure = process.env["NODE_ENV"] === "production";
  response.setHeader(
    "Set-Cookie",
    `${sessionCookieName}=${encodeURIComponent(value)}; Path=/; Max-Age=${sessionDurationSeconds}; HttpOnly; SameSite=Lax${secure ? "; Secure" : ""}`,
  );
}

export function clearSessionCookie(response: Response): void {
  const secure = process.env["NODE_ENV"] === "production";
  response.setHeader(
    "Set-Cookie",
    `${sessionCookieName}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax${secure ? "; Secure" : ""}`,
  );
}

function getCookie(request: Request, name: string): string | null {
  const cookieHeader = request.headers.cookie;
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(";")) {
    const separator = part.indexOf("=");
    if (separator < 0) continue;
    const key = part.slice(0, separator).trim();
    if (key !== name) continue;
    try {
      return decodeURIComponent(part.slice(separator + 1).trim());
    } catch {
      return null;
    }
  }
  return null;
}

export function getSessionUser(request: Request): AuthUser | null {
  const value = getCookie(request, sessionCookieName);
  if (!value) return null;

  const separator = value.lastIndexOf(".");
  if (separator < 1) return null;
  const serialized = value.slice(0, separator);
  const signature = value.slice(separator + 1);

  try {
    const expected = Buffer.from(sign(serialized));
    const received = Buffer.from(signature);
    if (
      expected.length !== received.length ||
      !timingSafeEqual(expected, received)
    ) {
      return null;
    }

    const parsed = JSON.parse(
      Buffer.from(serialized, "base64url").toString("utf8"),
    ) as Partial<SessionPayload>;
    if (
      !parsed.user ||
      typeof parsed.user.UserId !== "number" ||
      typeof parsed.user.UserLoginId !== "string" ||
      typeof parsed.expiresAt !== "number" ||
      parsed.expiresAt <= Math.floor(Date.now() / 1000)
    ) {
      return null;
    }

    return parsed.user;
  } catch {
    return null;
  }
}

export function constantTimeStringEqual(left: string, right: string): boolean {
  const leftBuffer = Buffer.from(left);
  const rightBuffer = Buffer.from(right);
  return (
    leftBuffer.length === rightBuffer.length &&
    timingSafeEqual(leftBuffer, rightBuffer)
  );
}

export function setNoStore(response: Response): void {
  response.setHeader("Cache-Control", "no-store");
}
