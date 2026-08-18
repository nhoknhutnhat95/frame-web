import { config } from "dotenv";
import { createIndexes } from "@/server/db/indexes";
import { closeMongoClient } from "@/server/db/mongodb";

config({ path: ".env.local", quiet: true });
config({ path: ".env", quiet: true });

async function main() {
  const created = await createIndexes();
  console.log(`Created or verified ${created.length} indexes:`);
  for (const name of created) console.log(`  - ${name}`);
  await closeMongoClient();
}

main().catch(async (error) => {
  console.error("Failed to create indexes:", error instanceof Error ? error.message : error);
  await closeMongoClient().catch(() => undefined);
  process.exit(1);
});
