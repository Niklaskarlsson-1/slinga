/** Leveransfoton via S3-API:et. Lokalt SeaweedFS i Docker, i drift valfri S3-kompatibel tjänst. */
import { CreateBucketCommand, GetObjectCommand, HeadBucketCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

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
  await ensureBucket();
  await s3().send(new PutObjectCommand({ Bucket: bucket(), Key: key, Body: body, ContentType: contentType }));
}

/** En tidsbegränsad länk till bilden. */
export async function fileUrl(key: string, expiresIn = 900) {
  return getSignedUrl(s3(), new GetObjectCommand({ Bucket: bucket(), Key: key }), { expiresIn });
}
