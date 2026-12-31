// Both the seller and reviewer endpoints belong to the same development simulation.
module.exports = function advertisingPreview(req, res, next) {
  res.set('Cache-Control', 'private, no-store');
  if (!['test', 'development'].includes(process.env.NODE_ENV)) return res.sendStatus(404);
  const host = process.env.RENDER_EXTERNAL_HOSTNAME;
  const origin = req.get('Origin');
  if (host && (host !== 'blog-backend-06c5.onrender.com' ||
      (origin && origin !== 'https://lekhon-development.netlify.app'))) return res.sendStatus(404);
  next();
};
