export const colors = {
  bg: '#06140E',
  bgDeep: '#050E0A',
  surface: '#091E15',
  surfaceRaised: '#0C261B',
  surfaceHeader: '#071911',
  border: '#194A35',
  borderGold: 'rgba(212, 175, 55, 0.45)',
  gold: '#D4AF37',
  goldLight: '#E2C056',
  goldSoft: '#F0D98B',
  ivory: '#F4F1E8',
  textMuted: '#B7C4BC',
  textDim: '#84968B',
  green: '#7BE0A8',
  amber: '#F5A66B',
  red: '#F28482',
  redBg: 'rgba(242, 132, 130, 0.12)',
  goldBg: 'rgba(212, 175, 55, 0.12)',
  greenBg: 'rgba(123, 224, 168, 0.12)',
};

export function stationStatusColor(status: string): string {
  switch (status) {
    case 'Available':
      return colors.green;
    case 'Waiting for approval':
      return colors.goldSoft;
    case 'Occupied':
      return colors.gold;
    case 'Waiting for close approval':
      return colors.amber;
    case 'Payment pending':
      return colors.amber;
    case 'Out of service':
      return colors.red;
    default:
      return colors.textMuted;
  }
}
