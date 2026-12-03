import cloudinary from 'cloudinary';
import ApiError from '../utils/apiError.js';

const cloud = () => {
  const { CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET } = process.env;
  const configured = (value) => Boolean(value?.trim() && !/^(?:your|mock)[_-]/i.test(value.trim()));
  if (!configured(CLOUDINARY_CLOUD_NAME)) return null;
  if (!configured(CLOUDINARY_API_KEY) || !configured(CLOUDINARY_API_SECRET)) throw new ApiError('Image storage is not configured', 503);
  cloudinary.v2.config({
    cloud_name: CLOUDINARY_CLOUD_NAME, api_key: CLOUDINARY_API_KEY, api_secret: CLOUDINARY_API_SECRET, secure: true
  });
  return cloudinary.v2;
};

export async function uploadImage(file, folder, restricted = false) {
  const client = cloud();
  if (!client) {
    if (process.env.NODE_ENV === 'production') throw new ApiError('Image storage is not configured', 503);
    return { url: 'data:' + file.mimetype + ';base64,' + file.buffer.toString('base64') };
  }
  return new Promise((resolve, reject) => {
    const stream = client.uploader.upload_stream({
      folder, resource_type: 'image', type: restricted ? 'authenticated' : 'upload'
    }, (error, asset) => {
      if (error || !asset) return reject(new ApiError('Image upload failed', 502));
      resolve(restricted ? { media: asset.public_id + '.' + asset.format } : { url: asset.secure_url });
    });
    stream.on('error', () => reject(new ApiError('Image upload failed', 502)));
    stream.end(file.buffer);
  });
}

export async function downloadPrivateImage(media) {
  const client = cloud();
  if (!client) throw new ApiError('Image storage is not configured', 503);
  const separator = media.lastIndexOf('.');
  const url = client.utils.private_download_url(media.slice(0, separator), media.slice(separator + 1), {
    type: 'authenticated', expires_at: Math.floor(Date.now() / 1000) + 300
  });
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(8000) });
    const type = response.headers.get('content-type')?.split(';')[0];
    if (!response.ok || !['image/jpeg', 'image/png', 'image/webp'].includes(type)) throw new Error('Image unavailable');
    const limit = 5 * 1024 * 1024;
    let size = 0;
    const chunks = [];
    for await (const chunk of response.body) {
      size += chunk.length;
      if (size > limit) throw new Error('Image is too large');
      chunks.push(chunk);
    }
    return { type, body: Buffer.concat(chunks, size) };
  } catch {
    throw new ApiError('Image is temporarily unavailable', 502);
  }
}
