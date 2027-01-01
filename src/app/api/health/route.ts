import { createHealthResponse } from "@/lib/health";

export async function GET(): Promise<Response> {
  return createHealthResponse();
}
