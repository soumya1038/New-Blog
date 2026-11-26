const SELLER_SKU_INDEX = 'catalog_seller_sku_uq';
const normalizeSellerSku = sku => sku.trim().normalize('NFC').toLowerCase();
const isValidSellerSku = sku => typeof sku === 'string' && sku.trim().length > 0 && sku.trim().length <= 80 && !/[\x00-\x1f\x7f]/.test(sku);
const skuReservationsEnabled = () => process.env.CATALOG_PILOT_SELLER_SKU_ENFORCED === 'true';

const offerWithSkuReservation = (offer) => {
  if (!skuReservationsEnabled() || offer.sellerSku == null || (typeof offer.sellerSku === 'string' && !offer.sellerSku.trim())) return offer;
  if (!isValidSellerSku(offer.sellerSku)) {
    throw Object.assign(new Error('Enter a SKU of up to 80 characters without control characters.'), { statusCode: 400, field: 'sellerSku' });
  }
  return { ...offer, sellerSkuKey: normalizeSellerSku(offer.sellerSku) };
};

const isSellerSkuConflict = error => error?.code === 11000 && (error.keyPattern?.sellerSkuKey === 1 ||
  error.message?.includes(`index: ${SELLER_SKU_INDEX} dup key`));

module.exports = { SELLER_SKU_INDEX, normalizeSellerSku, isValidSellerSku, skuReservationsEnabled, offerWithSkuReservation, isSellerSkuConflict };
