const validateCatalogPriceOrder = ({ sellingPricePaise, mrpPaise, floorPricePaise }) => {
  const invalid = (field, message) => { throw Object.assign(new Error(message), { statusCode: 400, field }); };
  if (mrpPaise != null && sellingPricePaise > mrpPaise) {
    invalid('mrp', 'MRP must be at least the selling price.');
  }
  if (floorPricePaise != null && floorPricePaise > sellingPricePaise) {
    invalid('floorPrice', 'Floor price must be at most the selling price.');
  }
};

module.exports = { validateCatalogPriceOrder };
