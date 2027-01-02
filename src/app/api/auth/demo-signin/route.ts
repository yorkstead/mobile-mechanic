import { handleDemoSignInRequest } from "@/lib/auth/demo-signin";

export async function POST(request: Request): Promise<Response> {
  return handleDemoSignInRequest(request);
}
