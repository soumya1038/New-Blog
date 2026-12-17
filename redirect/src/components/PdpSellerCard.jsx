import React from 'react';
import { Link } from 'react-router-dom';
import { FaArrowRight, FaMapMarkerAlt, FaStore } from 'react-icons/fa';
import { MdVerified } from 'react-icons/md';
import { getSafeImageUrl } from '../utils/safeMediaUrls';

const PdpSellerCard = ({ seller, shopName, maker, listingSales, listingType }) => {
  const avatar = getSafeImageUrl(seller.profileImage);
  const rating = seller.storeRating?.averageRating;
  const ratingCount = seller.storeRating?.ratingCount;
  const hasRating = Number.isFinite(rating) && rating > 0 && rating <= 5 && ratingCount > 0;
  const shopNote = (seller.storeBio || seller.bio)?.trim();
  const title = maker ? 'Meet the shop' : listingType === 'service' ? 'Provided by' : 'Sold by';

  return (
    <section className="pdp-shop" aria-labelledby="pdp-shop-title">
      <h2 id="pdp-shop-title" className="pdp-shop-label">{title}</h2>
      <div className="pdp-shop-identity">
        {avatar ? (
          <img src={avatar} alt="" className="pdp-shop-avatar" referrerPolicy="no-referrer" />
        ) : (
          <span className="pdp-shop-avatar" aria-hidden="true"><FaStore /></span>
        )}
        <div className="min-w-0">
          <Link to={`/store/${encodeURIComponent(seller.username)}`} className="pdp-shop-link" aria-label={`Visit ${shopName} store`}>
            {shopName} <FaArrowRight size={11} aria-hidden="true" />
          </Link>
          {maker && <p className="pdp-shop-meta">Handmade and local goods</p>}
        </div>
      </div>
      {maker ? (
        <>
          {(seller.publicLocation || listingSales > 0) && (
            <ul className="pdp-shop-facts" aria-label="Shop details">
              {seller.publicLocation && <li><FaMapMarkerAlt size={11} aria-hidden="true" />{seller.publicLocation}</li>}
              {listingSales > 0 && <li>{listingSales.toLocaleString()} sold for this listing</li>}
            </ul>
          )}
          {shopNote && <p className="pdp-shop-note">{shopNote}</p>}
        </>
      ) : (seller.isVerified || hasRating || seller.sellingSince) && (
        <ul className="pdp-shop-facts" aria-label="Seller details">
          {seller.isVerified && <li><MdVerified size={14} aria-hidden="true" />Verified account</li>}
          {hasRating && <li><a href="#pdp-seller-feedback" className="pdp-shop-feedback">Seller feedback</a></li>}
          {seller.sellingSince && <li>Selling on Lekhon since {seller.sellingSince}</li>}
        </ul>
      )}
    </section>
  );
};

export default PdpSellerCard;
