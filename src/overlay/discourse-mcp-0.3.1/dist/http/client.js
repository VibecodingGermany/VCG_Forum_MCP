// Patched copy of @discourse/mcp@0.3.1 dist/http/client.js.
// Original: MIT License, Copyright (c) 2025 Discourse (see ../../LICENSE).
// Loaded in place of the original by the vcg-forum-mcp overlay (src/overlay/).
// Every change is marked "VCG-FIX". Delete this copy once upstream ships equivalent fixes.
export class HttpError extends Error {
    // VCG-FIX: details carries the rate-limit hints (retryAfterMs, rateLimitCode).
    constructor(status, message, body, details = {}) {
        super(message);
        this.status = status;
        this.body = body;
        this.retryAfterMs = details.retryAfterMs;
        this.rateLimitCode = details.rateLimitCode;
        this.name = "HttpError";
    }
}
// VCG-FIX: retry policy. Only idempotent reads are retried; writes get exactly one attempt.
const RETRYABLE_METHODS = new Set(["GET", "HEAD"]);
const RETRYABLE_STATUSES = new Set([429, 502, 503, 504]);
const DEFAULT_MAX_RETRIES = 3;
const DEFAULT_BASE_DELAY_MS = 500;
const DEFAULT_JITTER_MS = 250;
const DEFAULT_MAX_TOTAL_WAIT_MS = 60000;
// VCG-FIX: keeps every setTimeout below the 2^31-1 ms overflow.
const MAX_TOTAL_WAIT_CAP_MS = 3600 * 1000;
export class HttpClient {
    constructor(opts) {
        this.opts = opts;
        this.userAgent = "Discourse-MCP/0.x (+https://github.com/discourse/discourse-mcp)";
        this.cache = new Map();
        this.base = new URL(opts.baseUrl);
        if (!this.base.pathname.endsWith("/")) {
            this.base.pathname += "/";
        }
        // VCG-FIX
        this.retry = resolveRetryPolicy(opts.retry, opts.logger);
    }
    urlFor(path) {
        if (/^https?:\/\//i.test(path)) {
            return new URL(path).toString();
        }
        const relativePath = path.replace(/^\/+/, "");
        return new URL(relativePath, this.base).toString();
    }
    headers() {
        const h = {
            "User-Agent": this.userAgent,
            "Accept": "application/json",
        };
        if (this.opts.auth.type === "api_key") {
            h["Api-Key"] = this.opts.auth.key;
            if (this.opts.auth.username)
                h["Api-Username"] = this.opts.auth.username;
        }
        else if (this.opts.auth.type === "user_api_key") {
            h["User-Api-Key"] = this.opts.auth.key;
            if (this.opts.auth.client_id)
                h["User-Api-Client-Id"] = this.opts.auth.client_id;
        }
        if (this.opts.httpBasicAuth) {
            const { user, pass } = this.opts.httpBasicAuth;
            const encoded = Buffer.from(`${user}:${pass}`).toString("base64");
            h["Authorization"] = `Basic ${encoded}`;
        }
        return h;
    }
    async get(path, { signal, headers } = {}) {
        return this.request("GET", path, undefined, { signal, extraHeaders: headers });
    }
    async getCached(path, ttlMs, { signal } = {}) {
        const url = this.urlFor(path);
        const entry = this.cache.get(url);
        const now = Date.now();
        if (entry && entry.expiresAt > now)
            return entry.value;
        const value = await this.request("GET", path, undefined, { signal });
        this.cache.set(url, { value, expiresAt: now + ttlMs });
        return value;
    }
    async post(path, body, { signal, headers } = {}) {
        return this.request("POST", path, body, { signal, extraHeaders: headers });
    }
    /** Send a non-idempotent JSON POST exactly once. */
    async postNoRetry(path, body, { signal, headers } = {}) {
        return this.request("POST", path, body, { signal, extraHeaders: headers, allowRetries: false });
    }
    async delete(path, body, { signal, headers } = {}) {
        return this.request("DELETE", path, body, { signal, extraHeaders: headers });
    }
    /** Send a destructive JSON DELETE exactly once. */
    async deleteNoRetry(path, body, { signal, headers } = {}) {
        return this.request("DELETE", path, body, { signal, extraHeaders: headers, allowRetries: false });
    }
    async put(path, body, { signal, headers } = {}) {
        return this.request("PUT", path, body, { signal, extraHeaders: headers });
    }
    /** Send a non-idempotent JSON PUT exactly once. */
    async putNoRetry(path, body, { signal, headers } = {}) {
        return this.request("PUT", path, body, { signal, extraHeaders: headers, allowRetries: false });
    }
    async postMultipart(path, formData, { signal, headers, expectedStatus } = {}) {
        return this.requestMultipart("POST", path, formData, { signal, extraHeaders: headers, expectedStatus });
    }
    async request(method, path, body, { signal, extraHeaders, allowRetries = true } = {}) {
        const headers = this.headers();
        if (body !== undefined) {
            headers["Content-Type"] = "application/json";
        }
        if (extraHeaders) {
            Object.assign(headers, extraHeaders);
        }
        return this.executeRequest(method, path, body !== undefined ? JSON.stringify(body) : undefined, headers, signal, allowRetries);
    }
    async requestMultipart(method, path, formData, { signal, extraHeaders, expectedStatus } = {}) {
        const headers = this.headers();
        if (extraHeaders) {
            Object.assign(headers, extraHeaders);
        }
        // Do NOT set Content-Type - let fetch set it with the multipart boundary
        // Delete after merging extraHeaders to prevent overrides breaking the boundary
        delete headers["Content-Type"];
        // Disable retries for multipart - FormData body is consumed after first attempt
        return this.executeRequest(method, path, formData, headers, signal, /* allowRetries */ false, expectedStatus);
    }
    async executeRequest(method, path, body, headers, signal, allowRetries = true, expectedStatus) {
        const url = this.urlFor(path);
        this.opts.logger.debug(`HTTP ${method} ${url}`);
        const attempt = async () => {
            // VCG-FIX: the timeout is per attempt, so waiting between retries does not consume it.
            const controller = new AbortController();
            const timeout = setTimeout(() => controller.abort(), this.opts.timeoutMs);
            // VCG-FIX: mergeSignals returns a cleanup so the caller's signal does not keep a listener per attempt.
            const merged = mergeSignals([signal, controller.signal]);
            const combinedSignal = merged.signal;
            try {
                const res = await fetch(url, {
                    method,
                    headers,
                    body,
                    signal: combinedSignal,
                });
                this.opts.logger.debug(`HTTP ${method} ${url} -> ${res.status} ${res.statusText}`);
                if (expectedStatus !== undefined && res.status !== expectedStatus) {
                    const text = await safeText(res);
                    throw new HttpError(res.status, `Expected HTTP ${expectedStatus}, received ${res.status} ${res.statusText}`, safeJson(text));
                }
                if (!res.ok) {
                    const text = await safeText(res);
                    const errorBody = safeJson(text);
                    // Keep response bodies available on HttpError for structured client
                    // errors, but never write them to logs: admin endpoints can echo
                    // prompts, scripts, bindings, import bundles, or test parameters.
                    this.opts.logger.error(`HTTP ${res.status} ${res.statusText} for ${method} ${url}`);
                    // VCG-FIX: capture the server's rate-limit hints for the retry logic.
                    const details = {};
                    if (res.status === 429 || res.status === 503) {
                        details.retryAfterMs =
                            parseRetryAfter(res.headers.get("retry-after"), this.retry.now()) ??
                                waitSecondsToMs(errorBody?.extras?.wait_seconds);
                        details.rateLimitCode = res.headers.get("discourse-rate-limit-error-code") || undefined;
                    }
                    throw new HttpError(res.status, `HTTP ${res.status} ${res.statusText}`, errorBody, details);
                }
                if (res.status === 204)
                    return {};
                const ct = res.headers.get("content-type") || "";
                // VCG-FIX: await inside the attempt so the timeout also covers reading the body.
                if (ct.includes("application/json")) {
                    return await res.json();
                }
                else {
                    return await res.text();
                }
            }
            catch (e) {
                if (e instanceof HttpError) {
                    throw e;
                }
                if (e.name === "AbortError") {
                    const timeoutMsg = `Request timeout after ${this.opts.timeoutMs}ms for ${method} ${url}`;
                    this.opts.logger.error(timeoutMsg);
                    throw new Error(timeoutMsg);
                }
                if (e.name === "TypeError" && e.message === "fetch failed") {
                    const detailedMsg = `Network error for ${method} ${url}: ${e.message}. Possible causes: DNS resolution failure, network connectivity issue, SSL/TLS error, or server unreachable.`;
                    this.opts.logger.error(detailedMsg);
                    if (e.cause) {
                        this.opts.logger.error(`Underlying cause: ${String(e.cause)}`);
                    }
                    throw new Error(detailedMsg);
                }
                const genericMsg = `Fetch error for ${method} ${url}: ${e.name}: ${e.message}`;
                this.opts.logger.error(genericMsg);
                if (e.cause) {
                    this.opts.logger.error(`Cause: ${String(e.cause)}`);
                }
                if (e.stack) {
                    this.opts.logger.debug(`Stack: ${e.stack}`);
                }
                throw new Error(`${e.name}: ${e.message}`);
            }
            finally {
                clearTimeout(timeout);
                merged.cleanup();
            }
        };
        // VCG-FIX: multipart bodies are consumed by the first attempt, and only GET/HEAD are safe to repeat.
        const retryable = allowRetries && RETRYABLE_METHODS.has(method);
        return await withRetries(attempt, {
            logger: this.opts.logger,
            url,
            method,
            retryable,
            signal,
            policy: this.retry,
        });
    }
}
// VCG-FIX: rewritten retry loop. Honors Retry-After within a total wait budget, retries only
// idempotent requests, and turns the final failure into an actionable message.
async function withRetries(fn, { logger, url, method, retryable, signal, policy }) {
    let retries = 0;
    let waited = 0;
    for (;;) {
        try {
            return await fn();
        }
        catch (e) {
            const status = e?.status;
            if (!RETRYABLE_STATUSES.has(status)) {
                throw e;
            }
            const attempts = retries + 1;
            const hint = e.retryAfterMs;
            const remaining = Math.max(0, policy.maxTotalWaitMs - waited);
            let reason;
            let delay;
            if (!retryable) {
                reason = status === 429
                    ? "Writes are never retried automatically."
                    : "Writes are never retried automatically. The change may or may not have been applied; check before retrying.";
            }
            else if (retries >= policy.maxRetries) {
                reason = `Gave up after ${attemptsText(attempts)}.`;
            }
            else if (remaining <= 0) {
                reason = `Gave up after ${attemptsText(attempts)}: retry budget of ${formatDuration(policy.maxTotalWaitMs)} exhausted.`;
            }
            else if (hint !== undefined) {
                if (hint > remaining) {
                    // Waiting less than the server asked for is pointless: fail now.
                    reason = `Not retried: that is longer than the remaining retry budget (${formatDuration(remaining)}).`;
                }
                else {
                    delay = Math.min(hint + jitter(policy), remaining);
                }
            }
            else {
                delay = Math.min(policy.baseDelayMs * 2 ** retries + jitter(policy), remaining);
            }
            if (delay === undefined) {
                if (attempts > 1) {
                    logger.error(`Request failed after ${attempts} attempts: ${method} ${url}`);
                }
                e.message = describeFailure(e, reason);
                throw e;
            }
            retries++;
            logger.info(`Retrying ${method} ${url} (attempt ${retries}/${policy.maxRetries}) after ${delay}ms due to ${status}`);
            await policy.sleep(delay, signal);
            waited += delay;
        }
    }
}
function attemptsText(n) {
    return n === 1 ? "1 attempt" : `${n} attempts`;
}
function jitter(policy) {
    return Math.floor(policy.random() * policy.jitterMs);
}
function describeFailure(e, reason) {
    let msg = e.message;
    if (e.status === 429) {
        // VCG-FIX: only known codes or plain identifiers reach the model; arbitrary header text never does.
        const code = e.rateLimitCode;
        const label = code === "user_api_key_limiter_60_secs" ? "per-minute User API key limit"
            : code === "user_api_key_limiter_1_day" ? "daily User API key limit"
                : typeof code === "string" && /^[a-z0-9_]{1,64}$/.test(code) ? code
                    : undefined;
        msg += `: rate limited by the forum${label ? ` (${label})` : ""}`;
    }
    if (e.retryAfterMs !== undefined) {
        msg += `; retry after ${formatDuration(e.retryAfterMs)}`;
    }
    return `${msg}. ${reason}`;
}
function formatDuration(ms) {
    // VCG-FIX: huge or non-finite values (e.g. a absurd Retry-After) must not render as "Infinityh".
    if (!Number.isFinite(ms) || ms > 24 * 3600 * 1000)
        return "more than 24h";
    const total = Math.ceil(ms / 1000);
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    if (h > 0)
        return m > 0 ? `${h}h ${m}m` : `${h}h`;
    if (m > 0)
        return s > 0 ? `${m}m ${s}s` : `${m}m`;
    return `${s}s`;
}
function waitSecondsToMs(value) {
    const n = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
    return typeof n === "number" && Number.isFinite(n) && n >= 0 ? Math.ceil(n * 1000) : undefined;
}
function resolveRetryPolicy(retry = {}, logger) {
    return {
        maxRetries: retry.maxRetries ?? DEFAULT_MAX_RETRIES,
        baseDelayMs: retry.baseDelayMs ?? DEFAULT_BASE_DELAY_MS,
        jitterMs: retry.jitterMs ?? DEFAULT_JITTER_MS,
        maxTotalWaitMs: retry.maxTotalWaitMs ?? maxWaitFromEnv(logger),
        sleep: retry.sleep ?? sleep,
        random: retry.random ?? Math.random,
        now: retry.now ?? Date.now,
    };
}
function maxWaitFromEnv(logger) {
    const raw = process.env.VCG_FORUM_MCP_MAX_RETRY_WAIT_SECONDS;
    if (raw === undefined || raw.trim() === "")
        return DEFAULT_MAX_TOTAL_WAIT_MS;
    if (/^\d+(\.\d+)?$/.test(raw.trim())) {
        const ms = Number(raw) * 1000;
        if (ms > MAX_TOTAL_WAIT_CAP_MS) {
            logger.error(`VCG_FORUM_MCP_MAX_RETRY_WAIT_SECONDS=${raw} is above the maximum; using ${MAX_TOTAL_WAIT_CAP_MS / 1000}`);
            return MAX_TOTAL_WAIT_CAP_MS;
        }
        return ms;
    }
    logger.error(`Ignoring invalid VCG_FORUM_MCP_MAX_RETRY_WAIT_SECONDS=${JSON.stringify(raw)}; using ${DEFAULT_MAX_TOTAL_WAIT_MS / 1000}`);
    return DEFAULT_MAX_TOTAL_WAIT_MS;
}
function sleep(ms, signal) {
    return new Promise((resolve, reject) => {
        const abortError = () => Object.assign(new Error("Aborted"), { name: "AbortError" });
        if (signal?.aborted)
            return reject(abortError());
        const onAbort = () => {
            clearTimeout(timer);
            reject(abortError());
        };
        const timer = setTimeout(() => {
            signal?.removeEventListener("abort", onAbort);
            resolve();
        }, ms);
        signal?.addEventListener("abort", onAbort, { once: true });
    });
}
/**
 * VCG-FIX: parse an HTTP Retry-After header (delta-seconds or HTTP-date) into milliseconds.
 * Returns undefined for anything else.
 */
export function parseRetryAfter(value, nowMs = Date.now()) {
    if (typeof value !== "string")
        return undefined;
    const v = value.trim();
    if (/^\d+$/.test(v))
        return Number(v) * 1000;
    if (/[A-Za-z]/.test(v)) {
        const t = Date.parse(v);
        if (Number.isFinite(t))
            return Math.max(0, t - nowMs);
    }
    return undefined;
}
function mergeSignals(signals) {
    // VCG-FIX: track the listeners we add and hand back a cleanup that removes them.
    const controller = new AbortController();
    const added = [];
    for (const s of signals) {
        if (!s)
            continue;
        if (s.aborted) {
            controller.abort();
            break;
        }
        const onAbort = () => controller.abort();
        s.addEventListener("abort", onAbort, { once: true });
        added.push([s, onAbort]);
    }
    return {
        signal: controller.signal,
        cleanup() {
            for (const [s, fn] of added)
                s.removeEventListener("abort", fn);
        },
    };
}
async function safeText(res) {
    try {
        return await res.text();
    }
    catch {
        return "";
    }
}
function safeJson(text) {
    try {
        return JSON.parse(text);
    }
    catch {
        return text;
    }
}
//# sourceMappingURL=client.js.map