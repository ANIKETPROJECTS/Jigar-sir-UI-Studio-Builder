import type { ConnectionPool } from "mssql";

export function getPrismSqlPool(): ConnectionPool | null {
  return (globalThis as typeof globalThis & { __prismReadonlyPool?: ConnectionPool }).__prismReadonlyPool ?? null;
}
