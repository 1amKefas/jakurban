export async function onRequestGet(context) {
  const pathParts = context.params.path;
  const key = Array.isArray(pathParts) ? pathParts.join('/') : String(pathParts || '');

  if (!key || !context.env.MEDIA_BUCKET) {
    return new Response('Not Found', { status: 404 });
  }

  const object = await context.env.MEDIA_BUCKET.get(key);
  if (!object) {
    return new Response('Not Found', { status: 404 });
  }

  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set('etag', object.httpEtag);
  headers.set('Cache-Control', 'public, max-age=31536000, immutable');
  headers.set('Access-Control-Allow-Origin', '*');

  return new Response(object.body, { headers });
}