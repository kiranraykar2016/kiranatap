import { useState } from 'react';
import { Store } from 'lucide-react';
import { SHOP_AVATAR_URL, SHOP_NAME } from '../constants/shopData';

interface ShopAvatarProps {
  sizeClass?: string;
}

export function ShopAvatar({ sizeClass = 'w-10 h-10' }: ShopAvatarProps) {
  const [hasError, setHasError] = useState(false);

  if (hasError) {
    return (
      <div
        className={`${sizeClass} rounded-full bg-[#005C4B] text-white flex items-center justify-center shrink-0 border border-white/20`}
        aria-label={SHOP_NAME}
      >
        <Store className="w-5 h-5" />
      </div>
    );
  }

  return (
    <img
      src={SHOP_AVATAR_URL}
      alt={SHOP_NAME}
      referrerPolicy="no-referrer"
      onError={() => setHasError(true)}
      className={`${sizeClass} rounded-full object-cover shrink-0 border border-black/10 bg-[#005C4B]`}
    />
  );
}
