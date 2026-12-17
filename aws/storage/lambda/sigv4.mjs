// AWS Signature Version 4 presigned URLs for S3, with no dependencies.
// https://docs.aws.amazon.com/AmazonS3/latest/API/sigv4-query-string-auth.html
import crypto from 'node:crypto';

const hmac = (key, data) => crypto.createHmac('sha256', key).update(data, 'utf8').digest();
const sha256Hex = (data) => crypto.createHash('sha256').update(data, 'utf8').digest('hex');

/** RFC 3986 encoding as SigV4 wants it. Slashes are kept in object keys. */
export function uriEncode(str, keepSlash = false) {
  return encodeURIComponent(str)
    .replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase())
    .replace(keepSlash ? /%2F/g : /$^/, '/');
}

function amzDate(date) {
  return date.toISOString().replace(/[:-]|\.\d{3}/g, '');
}

/**
 * Presign an S3 request.
 * @param {object} o
 * @param {string} o.method       GET, PUT, DELETE...
 * @param {string} o.host         e.g. my-bucket.s3.eu-west-2.amazonaws.com
 * @param {string} o.key          object key (no leading slash)
 * @param {string} o.region
 * @param {{accessKeyId:string, secretAccessKey:string, sessionToken?:string}} o.credentials
 * @param {number} o.expiresIn    seconds, max 604800
 * @param {Record<string,string>} [o.headers]  extra headers the caller MUST send unchanged (e.g. content-type, content-length)
 * @param {Record<string,string>} [o.query]    extra query parameters to sign
 * @param {Date} [o.date]
 */
export function presign({ method, host, key, region, credentials, expiresIn, headers = {}, query = {}, date = new Date() }) {
  const service = 's3';
  const datetime = amzDate(date);
  const day = datetime.slice(0, 8);
  const scope = `${day}/${region}/${service}/aws4_request`;

  const allHeaders = { host };
  for (const [k, v] of Object.entries(headers)) allHeaders[k.toLowerCase()] = String(v).trim();
  const headerNames = Object.keys(allHeaders).sort();
  const signedHeaders = headerNames.join(';');
  const canonicalHeaders = headerNames.map((h) => `${h}:${allHeaders[h]}\n`).join('');

  const params = {
    ...query,
    'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
    'X-Amz-Credential': `${credentials.accessKeyId}/${scope}`,
    'X-Amz-Date': datetime,
    'X-Amz-Expires': String(expiresIn),
    'X-Amz-SignedHeaders': signedHeaders,
  };
  if (credentials.sessionToken) params['X-Amz-Security-Token'] = credentials.sessionToken;

  const canonicalQuery = Object.keys(params)
    .sort()
    .map((k) => `${uriEncode(k)}=${uriEncode(params[k])}`)
    .join('&');

  const canonicalPath = '/' + uriEncode(key, true);
  const canonicalRequest = [method, canonicalPath, canonicalQuery, canonicalHeaders, signedHeaders, 'UNSIGNED-PAYLOAD'].join('\n');
  const stringToSign = ['AWS4-HMAC-SHA256', datetime, scope, sha256Hex(canonicalRequest)].join('\n');

  const kDate = hmac('AWS4' + credentials.secretAccessKey, day);
  const kRegion = hmac(kDate, region);
  const kService = hmac(kRegion, service);
  const kSigning = hmac(kService, 'aws4_request');
  const signature = crypto.createHmac('sha256', kSigning).update(stringToSign, 'utf8').digest('hex');

  return `https://${host}${canonicalPath}?${canonicalQuery}&X-Amz-Signature=${signature}`;
}
