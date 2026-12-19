// Button label for an announcement's link, shared by the pop-up preview and
// the header envelope.
const CATEGORY_CTA = {
  SESSION: 'VIEW SESSION',
  ARTIST: 'VIEW DETAILS',
  TICKET: 'GET TICKETS',
  ARCHIVE: 'EXPLORE ARCHIVE',
  CULTURE: 'LEARN MORE',
  GENERAL: 'VIEW MORE',
};

export function getCtaText(announcement) {
  if (!announcement) return 'VIEW MORE';
  return announcement.cta || CATEGORY_CTA[announcement.category] || 'VIEW MORE';
}
