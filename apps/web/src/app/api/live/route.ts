import { getCurrentUser } from '@/lib/auth';
import { sseResponse } from '@/lib/live';

/** Alla händelser, för trafikledarens karta och listor. */
export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user || user.role !== 'DISPATCHER') return new Response('Inte inloggad', { status: 401 });
  return sseResponse(request, (event) => event);
}
