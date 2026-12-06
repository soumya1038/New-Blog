const portal = 'https://sandbox.shiprocket.in';
const requestHeaders = { Accept: 'application/json', Origin: portal, Referer: `${portal}/` };

const unavailable = () => Object.assign(new Error('Delivery could not be confirmed. Try again shortly.'), { statusCode: 503, field: 'pincode' });

const readResponse = async (url, options) => {
  try {
    const response = await fetch(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(5000) });
    if (!response.ok) throw unavailable();
    return await response.json();
  } catch {
    throw unavailable();
  }
};

const checkCoverage = async ({ pickup, destination, weightGrams }) => {
  const { CATALOG_SHIPROCKET_SANDBOX_ENABLED, SHIPROCKET_EMAIL, SHIPROCKET_PASSWORD } = process.env;
  if (CATALOG_SHIPROCKET_SANDBOX_ENABLED !== 'true' || !SHIPROCKET_EMAIL || !SHIPROCKET_PASSWORD) throw unavailable();
  const session = await readResponse('https://api-sandbox.shiprocket.in/v1/external/auth/login', {
    method: 'POST',
    headers: { ...requestHeaders, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: SHIPROCKET_EMAIL, password: SHIPROCKET_PASSWORD }),
  });
  if (typeof session?.token !== 'string' || !session.token) throw unavailable();

  const params = new URLSearchParams({ pickup_postcode: pickup, delivery_postcode: destination, weight: String(weightGrams / 1000), cod: '0' });
  const result = await readResponse(`https://serviceability-sandbox.shiprocket.in/v1/external/courier/serviceability?${params}`, {
    headers: { ...requestHeaders, Authorization: `Bearer ${session.token}` },
  });
  const couriers = result?.data?.available_courier_companies;
  if (result?.status === 200 && Array.isArray(couriers)) {
    if (couriers.some(row => !Number.isSafeInteger(row?.courier_company_id))) throw unavailable();
    return couriers.some(row => String(row.blocked) !== '1');
  }
  if (result?.status === 404 && /^(?:Invalid Pincode:|No courier service available between )/i.test(result.message)) return false;
  throw unavailable();
};

module.exports = { checkCoverage };
