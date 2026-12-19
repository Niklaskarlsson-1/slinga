/**
 * Leveransfoton. Med S3_ENDPOINT satt används S3-API:et (lokalt SeaweedFS i Docker,
 * i drift valfri S3-kompatibel tjänst). Utan det sparas bilderna i Postgres, vilket
 * räcker för en demo och inte kräver någon tjänst till, t.ex. på Renders gratisnivå.
 */
import { CreateBucketCommand, GetObjectCommand, HeadBucketCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { prisma } from './index.ts';

/** Om bilderna ligger i S3 (annars i databasen). */
export const usesS3 = () => Boolean(process.env.S3_ENDPOINT);

let client: S3Client | undefined;

function s3() {
  client ??= new S3Client({
    endpoint: process.env.S3_ENDPOINT,
    region: process.env.S3_REGION ?? 'us-east-1',
    forcePathStyle: true,
    credentials: {
      accessKeyId: process.env.S3_ACCESS_KEY ?? '',
      secretAccessKey: process.env.S3_SECRET_KEY ?? '',
    },
  });
  return client;
}

const bucket = () => process.env.S3_BUCKET ?? 'slinga-photos';

let ensured: Promise<void> | undefined;

/** Skapar bucketen om den inte finns. Görs en gång per process. */
export function ensureBucket(): Promise<void> {
  ensured ??= (async () => {
    try {
      await s3().send(new HeadBucketCommand({ Bucket: bucket() }));
      return;
    } catch {
      // Finns inte, eller så får nyckeln inte fråga. Försök skapa den.
    }
    try {
      await s3().send(new CreateBucketCommand({ Bucket: bucket() }));
    } catch (e) {
      console.warn(`Kunde inte kontrollera eller skapa bucketen ${bucket()}; antar att den finns.`, (e as Error).message);
    }
  })();
  return ensured;
}

export async function putFile(key: string, body: Uint8Array, contentType: string) {
  if (!usesS3()) {
    const data = new Uint8Array(body);
    await prisma.photo.upsert({ where: { key }, create: { key, contentType, data }, update: { contentType, data } });
    return;
  }
  await ensureBucket();
  await s3().send(new PutObjectCommand({ Bucket: bucket(), Key: key, Body: body, ContentType: contentType }));
}

/** En tidsbegränsad länk till bilden. Bara för S3. */
export async function fileUrl(key: string, expiresIn = 900) {
  return getSignedUrl(s3(), new GetObjectCommand({ Bucket: bucket(), Key: key }), { expiresIn });
}

/**
 * Svar som visar bilden: en omdirigering till en signerad S3-länk, eller bilden
 * själv från databasen. Bilden är personlig, så den cachas bara i webbläsaren.
 */
export async function fileResponse(key: string): Promise<Response> {
  if (usesS3()) return Response.redirect(await fileUrl(key, 300), 302);
  const photo = await prisma.photo.findUnique({ where: { key } });
  if (!photo) return new Response('Inget foto', { status: 404 });
  return new Response(new Uint8Array(photo.data), {
    headers: { 'Content-Type': photo.contentType, 'Cache-Control': 'private, max-age=300' },
  });
}
