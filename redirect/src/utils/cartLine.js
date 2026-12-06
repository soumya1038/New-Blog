export const getCartProductId = ({ productId }) =>
  String((typeof productId === 'object' ? productId?._id : productId) || '');

export const getCartLineKey = (item) =>
  JSON.stringify([getCartProductId(item), item.variantId || '']);
