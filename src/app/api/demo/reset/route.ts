import { handleDemoResetRequest } from "@/lib/demo-reset-route";

export async function POST(request: Request): Promise<Response> {
  return handleDemoResetRequest(request);
}
