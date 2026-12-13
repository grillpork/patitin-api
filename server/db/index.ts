import type { BaseSQLiteDatabase } from "drizzle-orm/sqlite-core";
import { drizzle as drizzleD1 } from "drizzle-orm/d1";
import { drizzle as drizzleProxy } from "drizzle-orm/sqlite-proxy";
import * as schema from "./schema";

export type Database = BaseSQLiteDatabase<"async", unknown, typeof schema>;

interface D1RawResponse {
  success: boolean;
  errors?: { message: string }[];
  result?: {
    results?: {
      columns?: string[];
      rows?: unknown[][];
    };
  }[];
}

function createD1HttpDb() {
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
  const databaseId = process.env.CLOUDFLARE_DATABASE_ID;
  const token = process.env.CLOUDFLARE_D1_TOKEN;

  if (!accountId || !databaseId || !token) {
    throw new Error("Missing Cloudflare D1 credentials in environment");
  }

  const endpoint = `https://api.cloudflare.com/client/v4/accounts/${accountId}/d1/database/${databaseId}/raw`;

  return drizzleProxy(
    async (sql, params, method) => {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ sql, params }),
      });

      const payload = (await response.json()) as D1RawResponse;
      if (!response.ok || !payload.success) {
        const message = payload.errors?.[0]?.message ?? `D1 query failed (${response.status})`;
        throw new Error(message);
      }

      const rows = payload.result?.[0]?.results?.rows ?? [];
      if (method === "get") {
        return { rows: (rows[0] ?? []) as unknown[] };
      }

      return { rows };
    },
    { schema },
  );
}

export function createDb(d1: D1Database): Database {
  return drizzleD1(d1, { schema });
}

export function getDb(env?: Partial<Env>): Database {
  if (env?.DB) {
    return createDb(env.DB);
  }
  return createD1HttpDb();
}
