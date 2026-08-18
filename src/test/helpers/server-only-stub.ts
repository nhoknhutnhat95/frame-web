/**
 * Test stub for the `server-only` marker package.
 *
 * That package throws unless Node resolves it under the `react-server`
 * condition, which Vitest does not set. Aliasing it here lets server modules be
 * imported directly in tests without weakening the guard in the real build.
 */
export {};
