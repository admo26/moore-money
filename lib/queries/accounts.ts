import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { accounts } from "@/lib/db/schema";

/**
 * Accounts currently connected in Akahu. Accounts removed there are marked
 * inactive by sync and excluded here (dashboard, net worth, MCP); pass
 * includeInactive to get every account row ever seen.
 */
export async function listAccounts(includeInactive = false) {
  if (includeInactive) return db.select().from(accounts);
  return db.select().from(accounts).where(eq(accounts.isActive, true));
}
