import { FaBoxOpen, FaFilePdf, FaLink, FaWrench } from 'react-icons/fa';

export const CATEGORIES = [
  'Writing', 'Design', 'Photography', 'Music', 'Education',
  'Technology', 'Business', 'Art', 'Lifestyle', 'Other',
];
export const LOCAL_HANDMADE_CATEGORY = 'Handmade and local goods';
export const PHYSICAL_CATEGORIES = [
  ...CATEGORIES, LOCAL_HANDMADE_CATEGORY, 'Books and stationery', 'Home decor',
  'Clothing', 'Footwear', 'Electronics', 'Beauty and personal care', 'Food and beverages',
];

export const TYPE_INFO = {
  digital: {
    icon: FaFilePdf,
    label: 'Digital Product',
    desc: 'eBook, template, design file, course',
    color: 'border-blue-400 bg-blue-50 dark:bg-blue-900/20 text-blue-700 dark:text-blue-300',
  },
  physical: {
    icon: FaBoxOpen,
    label: 'Physical Product',
    desc: 'Book, merchandise, handmade item',
    color: 'border-green-400 bg-green-50 dark:bg-green-900/20 text-green-700 dark:text-green-300',
  },
  service: {
    icon: FaWrench,
    label: 'Service',
    desc: 'Writing, design, consulting',
    color: 'border-purple-400 bg-purple-50 dark:bg-purple-900/20 text-purple-700 dark:text-purple-300',
  },
  external: {
    icon: FaLink,
    label: 'External Link',
    desc: 'Amazon, Etsy, Gumroad listing',
    color: 'border-orange-400 bg-orange-50 dark:bg-orange-900/20 text-orange-700 dark:text-orange-300',
  },
};

export const BADGE_OPTIONS = ['Bestseller', 'New', 'Limited Edition', 'Top Rated', 'Staff Pick'];
export const CONDITION_OPTIONS = ['New', 'Renewed / Refurbished', 'Used - Like New', 'Used - Good'];
export const IDENTIFIER_TYPES = ['None', 'UPC', 'EAN', 'ISBN', 'GTIN'];
export const EXTERNAL_PLATFORMS = ['Amazon', 'Etsy', 'Gumroad', 'Flipkart', 'Other'];
export const SHIPPING_ZONE_OPTIONS = ['India', 'Worldwide'];
export const MIN_PHYSICAL_RETURN_WINDOW_DAYS = 7;
export const CURRENCY_OPTIONS = ['INR', 'USD', 'EUR', 'GBP'];

export const WARRANTY_PRESETS = [
  'No warranty',
  '7 days seller warranty',
  '15 days seller warranty',
  '1 month seller warranty',
  '3 months seller warranty',
  '6 months seller warranty',
  '1 year seller warranty',
  '2 years seller warranty',
  'Manufacturer warranty (see box)',
  'Lifetime warranty',
];

export const COUNTRY_OPTIONS = [
  'India', 'United States', 'United Kingdom', 'China', 'Bangladesh', 'Germany',
  'Vietnam', 'Indonesia', 'Japan', 'South Korea', 'Italy', 'Turkey', 'France',
  'United Arab Emirates', 'Sri Lanka', 'Nepal', 'Canada', 'Australia',
];

// Common variant attribute names with quick-add option presets, so a seller
// can build a variant matrix by tapping chips instead of typing everything.
export const VARIANT_ATTRIBUTE_PRESETS = {
  Size: ['XS', 'S', 'M', 'L', 'XL', 'XXL'],
  Color: ['Black', 'White', 'Red', 'Blue', 'Green', 'Grey'],
  Material: ['Cotton', 'Polyester', 'Leather', 'Wood', 'Metal', 'Plastic'],
  Style: ['Classic', 'Slim Fit', 'Regular Fit'],
  Storage: ['32GB', '64GB', '128GB', '256GB', '512GB'],
  Pack: ['Pack of 1', 'Pack of 2', 'Pack of 3', 'Pack of 5'],
  Flavor: ['Original', 'Chocolate', 'Vanilla', 'Strawberry'],
};
export const VARIANT_ATTRIBUTE_NAME_OPTIONS = Object.keys(VARIANT_ATTRIBUTE_PRESETS);

export const MAX_PRODUCT_IMAGE_SIZE_BYTES = 4 * 1024 * 1024;
export const MAX_PRODUCT_IMAGES = 8;
export const MAX_VARIANT_IMAGES = 4;
export const MAX_BULLET_POINTS = 5;
export const MAX_VARIANT_ATTRIBUTES = 3;
export const MAX_VARIANT_OPTIONS_PER_ATTRIBUTE = 8;
export const MAX_FAQS = 10;

export const LOCAL_WORKING_COPY_DB = 'lekhon-product-working-copy';
export const LOCAL_WORKING_COPY_STORE = 'productWorkingCopies';
export const LOCAL_WORKING_COPY_ID = 'add-product';
export const LOCAL_WORKING_COPY_TTL_MS = 60 * 60 * 1000;
export const LOCAL_WORKING_COPY_CLEANUP_LIMIT = 100;

// --- Shared style fragments (Apple-inspired: soft borders, generous
// rounding, quiet shadows, no heavy chrome) ---------------------------------
export const inputCls = 'w-full px-3.5 py-2.5 text-sm rounded-xl border border-[var(--border-color)] bg-[var(--bg-secondary)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]/60 focus:outline-none focus:ring-2 focus:ring-violet-500/60 focus:border-violet-400 transition-all';
export const sectionCls = 'p-6 rounded-[28px] border border-[var(--border-color)]/70 bg-[var(--bg-card)] space-y-5 shadow-[0_1px_2px_rgba(0,0,0,0.03)]';
export const cardCls = 'rounded-2xl border border-[var(--border-color)]/70 bg-[var(--bg-secondary)]';
export const uploadCls = 'border-2 border-dashed border-[var(--border-color)] rounded-2xl text-[var(--text-muted)] transition-colors hover:border-violet-400 hover:text-violet-500 bg-[var(--bg-secondary)]/50';
