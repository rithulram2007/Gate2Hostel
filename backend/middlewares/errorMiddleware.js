import ApiError from '../utils/apiError.js';

const errorHandler = (err, req, res, next) => {
  let error = { ...err };
  error.message = err.message;
  error.statusCode = err.statusCode || 500;

  // Log error for developers
  if (error.statusCode >= 500) console.error('API error:', err.code || err.name);

  if (err.name === 'MulterError') {
    error = new ApiError(err.code === 'LIMIT_FILE_SIZE' ? 'Image must be 5 MB or smaller' : 'Invalid image upload fields',
      err.code === 'LIMIT_FILE_SIZE' ? 413 : 400);
  }

  // Mongoose bad ObjectId
  if (err.name === 'CastError') {
    const message = 'Resource not found. Invalid identifier format.';
    error = new ApiError(message, 404);
  }

  // Mongoose duplicate key
  if (err.code === 11000) {
    const message = 'Duplicate field value entered';
    error = new ApiError(message, 400);
  }

  // Mongoose validation error
  if (err.name === 'ValidationError') {
    const message = Object.values(err.errors).map(val => val.message).join(', ');
    error = new ApiError(message, 400);
  }

  res.status(error.statusCode).json({
    success: false,
    message: error.statusCode === 500 ? 'Internal server error' : error.message
  });
};

export default errorHandler;
