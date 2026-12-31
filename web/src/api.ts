import type { AnalyseResponse } from "./types";

export class ApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

export async function analyseRequest(
  maskedText: string,
  signal?: AbortSignal
): Promise<AnalyseResponse> {
  let response: Response;
  try {
    response = await fetch("/api/analyse", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: maskedText }),
      signal,
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      throw error;
    }
    throw new ApiError(
      "Could not reach the server. Check that the API is running and try again.",
      0
    );
  }

  if (!response.ok) {
    let message = "Could not review this request. Please try again.";
    try {
      const data = (await response.json()) as { detail?: unknown };
      if (typeof data.detail === "string" && data.detail.trim()) {
        message = data.detail.trim();
      }
    } catch {
      // Keep default plain-English error message.
    }
    throw new ApiError(message, response.status);
  }

  const data = (await response.json()) as AnalyseResponse;
  return {
    items: Array.isArray(data.items) ? data.items : [],
    exclusions: Array.isArray(data.exclusions) ? data.exclusions : [],
    questions: Array.isArray(data.questions) ? data.questions : [],
  };
}
