import { getGeocoder } from '@slinga/geo';
import { getCurrentUser } from '@/lib/auth';

/** Adressförslag när trafikledaren skriver in en ny order. Söker bara i Göteborgsområdet. */
export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user || user.role !== 'DISPATCHER') return Response.json([], { status: 401 });
  const q = new URL(request.url).searchParams.get('q')?.slice(0, 80) ?? '';
  if (q.trim().length < 2) return Response.json([]);
  const matches = getGeocoder().search(q, 8);
  return Response.json(matches.map((m) => ({ label: m.label, lat: m.lat, lon: m.lon })));
}
