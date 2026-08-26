import { config } from "dotenv";
import { splitAssetCards } from "@/server/migrations/split-asset-cards";
import { closeMongoClient } from "@/server/db/mongodb";

config({ path: ".env.local", quiet: true });
config({ path: ".env", quiet: true });

/**
 * Gives every asset a card of its own.
 *
 * Safe to run twice: a card that holds one kind is left alone, and after the
 * first pass every card holds one kind.
 */
async function main() {
  const report = await splitAssetCards();
  console.log(`Cards split: ${report.cardsSplit}`);
  console.log(`Cards created: ${report.cardsCreated}`);
  console.log(`Versions moved: ${report.versionsMoved}`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => closeMongoClient());
