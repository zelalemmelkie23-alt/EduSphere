export const apiBaseUrl = (import.meta.env.VITE_API_URL || "http://localhost:3000/api/v1")
  .replace(/\/+$/, "");

export class ApiError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export async function requestApi(path, options = {}) {
  const headers = new Headers(options.headers || {});
  const request = { ...options, headers, credentials: "include" };
  const isFormData = typeof FormData !== "undefined" && options.body instanceof FormData;
  if (options.body !== undefined && typeof options.body !== "string" && !isFormData) {
    headers.set("Content-Type", "application/json");
    request.body = JSON.stringify(options.body);
  }

  const response = await fetch(`${apiBaseUrl}${path}`, request);
  let payload;
  try {
    payload = await response.json();
  } catch {
    throw new ApiError(response.status, "INVALID_RESPONSE", "The API returned an invalid response.");
  }

  if (!response.ok) {
    throw new ApiError(
      response.status,
      payload.error?.code || "REQUEST_FAILED",
      payload.error?.message || `The API returned status ${response.status}.`,
      payload.error?.details,
    );
  }
  return payload;
}

export async function requestApiBlob(path, options = {}) {
  const response = await fetch(`${apiBaseUrl}${path}`, {
    ...options,
    credentials: "include",
  });
  if (!response.ok) {
    let payload;
    try {
      payload = await response.json();
    } catch {
      throw new ApiError(response.status, "INVALID_RESPONSE", "The API returned an invalid response.");
    }
    throw new ApiError(
      response.status,
      payload.error?.code || "REQUEST_FAILED",
      payload.error?.message || `The API returned status ${response.status}.`,
      payload.error?.details,
    );
  }
  return response.blob();
}
