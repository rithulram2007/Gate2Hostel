import multer from 'multer';
import ApiError from '../utils/apiError.js';

const signatures = {
  'image/jpeg': (data) => data.length >= 4 && data.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])),
  'image/png': (data) => data.length >= 24 && data.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')) && data.toString('ascii', 12, 16) === 'IHDR',
  'image/webp': (data) => data.length >= 16 && data.toString('ascii', 0, 4) === 'RIFF' && data.toString('ascii', 8, 12) === 'WEBP'
};
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1, fields: 8, parts: 10, fieldSize: 4096, fieldNameSize: 64 },
  fileFilter(_req, file, done) {
    if (!Object.hasOwn(signatures, file.mimetype)) return done(new ApiError('Only JPEG, PNG, and WebP images are supported', 400));
    done(null, true);
  }
});

export const imageUpload = (field) => [
  upload.single(field),
  (req, _res, next) => {
    if (req.file && !signatures[req.file.mimetype](req.file.buffer)) {
      return next(new ApiError('Image content does not match its file type', 400));
    }
    next();
  }
];
