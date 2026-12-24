import type { PaymentStatus, StationStatus } from '../types';

export function stationStatusTone(status: StationStatus): string {
  switch (status) {
    case 'Available':
      return 'text-[#7BE0A8]';
    case 'Waiting for approval':
      return 'text-[#F0D98B]';
    case 'Waiting for close approval':
      return 'text-[#F5A66B]';
    case 'Occupied':
      return 'text-[#E2C056]';
    case 'Payment pending':
      return 'text-[#F5A66B]';
    case 'Out of service':
      return 'text-[#9BA8A0]';
    default:
      return 'text-[#B7C4BC]';
  }
}

export function paymentStatusTone(status: PaymentStatus): string {
  switch (status) {
    case 'Paid':
      return 'text-[#7BE0A8]';
    case 'Partially paid':
      return 'text-[#F0D98B]';
    case 'Unpaid':
      return 'text-[#F28482]';
    case 'Refunded':
      return 'text-[#A8B8C8]';
    case 'Pending':
    default:
      return 'text-[#F5A66B]';
  }
}

export function getStationImage(imageKey?: 'pool' | 'snooker' | 'ps5', category?: 'Table' | 'PS5'): string {
  if (imageKey === 'ps5' || category === 'PS5') {
    return '/src/assets/images/ps5_lounge_card_1798094228032.jpg';
  }
  if (imageKey === 'pool') {
    return '/src/assets/images/pool_table_card_1798094225738.jpg';
  }
  return '/src/assets/images/snooker_royal_card_1798094227366.jpg';
}

export const HERO_IMAGE = '/src/assets/images/hero_royal_break_1798094226665.jpg';
