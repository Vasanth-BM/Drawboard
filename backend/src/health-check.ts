/**
 * Container health probe.
 *
 * Compiled to `dist/health-check.js` and invoked by the Dockerfile's
 * HEALTHCHECK. Written as a tiny Node script rather than a `curl` so the
 * production image needs no extra packages — a smaller image is also a smaller
 * attack surface.
 *
 * Exits 0 when the API is ready, 1 otherwise.
 */
const port = process.env.PORT ?? '4000';
const url = `http://127.0.0.1:${port}/health/ready`;
const timeoutMs = 4_000;

const controller = new AbortController();
const timer = setTimeout(() => controller.abort(), timeoutMs);

fetch(url, { signal: controller.signal })
  .then((response) => {
    clearTimeout(timer);
    if (!response.ok) {
      console.error(`health check failed: HTTP ${response.status}`);
      process.exit(1);
    }
    process.exit(0);
  })
  .catch((error: unknown) => {
    clearTimeout(timer);
    console.error(`health check failed: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  });
