export class OriginCheckError extends Error {
  readonly statusCode = 403;

  constructor(message: string) {
    super(message);
    this.name = "OriginCheckError";
  }
}

const STATE_CHANGING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

function extractOrigin(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    return parsed.origin.toLowerCase();
  } catch {
    return null;
  }
}

function deriveExpectedOrigin(
  request: Request,
  allowedOrigin?: string,
): string | null {
  if (allowedOrigin) {
    return extractOrigin(allowedOrigin);
  }
  const forwardedHost = request.headers.get("x-forwarded-host")?.split(",")[0]?.trim();
  const host = forwardedHost || request.headers.get("host")?.trim();
  if (!host) {
    return extractOrigin(request.url);
  }
  const forwardedProto = request.headers
    .get("x-forwarded-proto")
    ?.split(",")[0]
    ?.trim();
  const requestProto = (() => {
    try {
      return new URL(request.url).protocol.replace(":", "");
    } catch {
      return "http";
    }
  })();
  const proto =
    forwardedProto === "https" || forwardedProto === "http"
      ? forwardedProto
      : requestProto;
  return extractOrigin(`${proto}://${host}`);
}

/**
 * Strict same-origin / CSRF guard for state-changing endpoints.
 * Fails closed when Origin/Referer are absent or mismatched.
 */
export function assertSameOriginRequest(
  request: Request,
  allowedOrigin?: string,
): void {
  const secFetchSite = request.headers.get("sec-fetch-site")?.trim().toLowerCase();
  if (
    secFetchSite &&
    secFetchSite !== "same-origin" &&
    secFetchSite !== "none"
  ) {
    throw new OriginCheckError("Cross-site request rejected.");
  }

  const originHeader = request.headers.get("origin")?.trim();
  const refererHeader = request.headers.get("referer")?.trim();
  const candidateOrigin = originHeader
    ? extractOrigin(originHeader)
    : refererHeader
      ? extractOrigin(refererHeader)
      : null;

  if (!candidateOrigin) {
    if (STATE_CHANGING_METHODS.has(request.method.toUpperCase())) {
      throw new OriginCheckError("Missing Origin or Referer header.");
    }
    return;
  }

  const expectedOrigin = deriveExpectedOrigin(request, allowedOrigin);
  if (!expectedOrigin || candidateOrigin !== expectedOrigin) {
    throw new OriginCheckError("Origin mismatch rejected.");
  }
}
