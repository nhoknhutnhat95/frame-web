import "@testing-library/jest-dom/vitest";
import { config } from "dotenv";

// Integration tests talk to a real MongoDB; unit tests only need the schema to
// parse. Load .env.test first so CI can point at a throwaway database.
config({ path: ".env.test", quiet: true });
config({ path: ".env.local", quiet: true });

// NODE_ENV is typed readonly, but tests need a deterministic value.
(process.env as Record<string, string | undefined>).NODE_ENV ??= "test";
process.env.MONGODB_URI ??= "mongodb://localhost:27017";
process.env.MONGODB_DB ??= "frame_review_test";
process.env.BETTER_AUTH_SECRET ??= "test-secret-value-at-least-16-chars";
process.env.BETTER_AUTH_URL ??= "http://localhost:3000";
process.env.PUBLIC_APP_URL ??= "http://localhost:3000";
