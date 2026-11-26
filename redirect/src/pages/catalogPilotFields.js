export const listingHelp = {
  category: ['Primary category', 'Choose the closest match for the item. It determines which specifications and variant options are available.', 'Home decor for a ceramic vase'],
  title: ['Product title', 'Use 10â€“200 characters. Include the product type and a useful detail a buyer would recognize.', 'Handmade cotton cushion cover, 45 cm'],
  description: ['Description', 'Describe what the buyer receives in 50â€“6,000 characters. Include materials, use, care, or anything they should know.', 'Includes one washable cotton cover with a concealed zipper. Cushion insert sold separately.'],
  material: ['Material', 'Enter the main material used to make this item.', 'Cotton canvas'],
  isbn: ['ISBN', 'Enter the ISBN printed on the edition you are selling, if available.', '9780140449136'],
  author: ['Author', 'Enter the author name as printed on the book.', 'Jane Austen'],
  publisher: ['Publisher', 'Enter the publisher of the edition you are listing.', 'Penguin Classics'],
  edition: ['Edition', 'Enter the edition shown on the book.', 'Second edition'],
  language: ['Language', 'Enter the language in which the book is printed.', 'Bengali'],
  pageCount: ['Page count', 'Enter the number of pages in this edition as a whole number.', '240'],
  roomType: ['Room type', 'Enter where the item is intended to be used.', 'Living room'],
  componentName: ['Component name', 'Give the name of one distinct item included in the package.', 'A5 lined notebook'],
  componentCategory: ['Component category', 'Choose the closest category for this item in the bundle.', 'Books and stationery'],
  componentQuantity: ['Component quantity', 'Enter the number of identical pieces of this item in the package.', '2 notebooks'],
  sellerSku: ['Seller SKU', 'Choose a unique stock reference for this offer. Use a different one for every variant you sell.', 'CUSHION-45-BLUE'],
  price: ['Selling price', 'Enter the amount a buyer pays in rupees, including tax. It must be at most the MRP if you enter one.', 'â‚¹649'],
  mrp: ['MRP', 'Enter the maximum retail price in rupees, including tax, if it applies. It must be at least your selling price.', 'â‚¹799 for a selling price of â‚¹649'],
  floorPrice: ['Floor price', 'Optional private minimum for future promotions. It must be at most the selling price.', 'â‚¹549 for a selling price of â‚¹649'],
  stock: ['Stock quantity', 'Enter the whole number of units available for this offer. Use zero when the variant is out of stock.', '12'],
  returnWindowDays: ['Return window', 'Count calendar days from delivery. Use the default minimum or offer a longer window.', '14 days after delivery'],
  originCountry: ['Country of origin', 'Use the two-letter country code for where the item was made.', 'IN for India'],
  dispatchCountry: ['Dispatch country', 'Use the two-letter code for the country this stock ships from.', 'IN for stock shipped from India'],
  deliveryScope: ['Delivery scope', 'Select where you can deliver this offer.', 'India only'],
  importedStock: ['Import status', 'Declare whether this stock was brought into India from another country.', 'Select No for locally made stock sold in India'],
  packageKind: ['Package type', 'Choose whether the package contains one item or a bundle.', 'A notebook and a pen packaged together are a bundle'],
  size: ['Size options', 'Choose the sizes buyers can order. You can also add a custom size.', 'Small, Large, or 45 cm'],
  color: ['Color options', 'Choose the colors buyers can order. Add an exact name if it is missing.', 'Blue or Forest Green'],
  packQuantity: ['Pack quantity options', 'Enter how many identical items are in a pack buyers can order.', 'A choice of 2 or 5 notebooks'],
  variantSelection: ['Versions you sell', 'Select only the combinations you can sell. Each selected combination gets its own price, stock, and photos.', 'Select Blue / Small if you stock it'],
  photos: ['Upload photos', 'Choose files or drag them into the upload area. Put the best overall photo first.', 'A clear front view and a close-up of the material'],
  camera: ['Take a photo', 'Allow camera access, frame the item in the live preview, then capture it.', 'Photograph the front in daylight'],
  photoAlt: ['Alt text', 'Describe the visible item and relevant details for someone who cannot see the image.', 'Blue cotton cushion cover with a stitched border'],
  photoVariants: ['Variant photo assignments', 'Select every variant the image accurately shows. Give every enabled variant at least one image.', 'Assign a photo of a blue cover to the Blue / 45 cm variant'],
  searchKeywords: ['Search Tags', 'Enter alternate names and common misspellings. Separate tags with commas. At least one is required to submit.', 'banana, à¦•à¦²à¦¾, à¤•à¥‡à¤²à¤¾'],
};

export const optionPresets = {
  size: ['Small', 'Medium', 'Large'],
  color: ['Black', 'White', 'Blue', 'Brown', 'Green', 'Red'],
  packQuantity: ['1', '2', '3', '5', '10'],
};

export const rupeesToPaise = (value = '') => {
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(value.trim());
  const amount = match && Number(match[1] + (match[2] || '').padEnd(2, '0'));
  if (amount === null || !Number.isSafeInteger(amount)) throw new Error('Enter a rupee amount with up to two decimal places.');
  return amount;
};

export function offerErrors(offer, minDays, section) {
  const errors = {};
  if (section !== 'inventory') {
    if (!offer.sellerSku?.trim()) errors.sellerSku = 'Enter a unique SKU for this offer.';
    const amounts = {};
    for (const [key, label] of [['price', 'selling price'], ['mrp', 'MRP'], ['floorPrice', 'floor price']]) {
      if (!offer[key]?.trim()) {
        if (key === 'price') errors.price = 'Enter a selling price. Enter 0 if the item is free.';
        continue;
      }
      try { amounts[key] = rupeesToPaise(offer[key]); }
      catch { errors[key] = `Enter a valid ${label} in rupees with up to two decimal places.`; }
    }
    if (amounts.mrp < amounts.price) errors.mrp = 'MRP must be at least the selling price.';
    if (amounts.floorPrice > amounts.price) errors.floorPrice = 'Floor price must be at most the selling price.';
  }
  if (section !== 'pricing') {
    const whole = value => Boolean(value && /^\d+$/.test(value) && Number.isSafeInteger(Number(value)));
    if (!whole(offer.stock)) errors.stock = 'Enter a whole number of units. Enter 0 if this offer is out of stock.';
    if (offer.returnWindowDays && (!whole(offer.returnWindowDays) || Number(offer.returnWindowDays) < minDays)) {
      errors.returnWindowDays = `Enter at least ${minDays} whole days after delivery.`;
    }
  }
  return errors;
}
