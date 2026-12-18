/** Cities for manual selection when GPS is declined. Centre points are approximate. */
export const CITIES = [
  { slug: "karachi", nameEn: "Karachi", nameUr: "کراچی", lat: 24.8607, lng: 67.0011 },
  { slug: "lahore", nameEn: "Lahore", nameUr: "لاہور", lat: 31.5204, lng: 74.3587 },
  { slug: "islamabad", nameEn: "Islamabad", nameUr: "اسلام آباد", lat: 33.6844, lng: 73.0479 },
  { slug: "rawalpindi", nameEn: "Rawalpindi", nameUr: "راولپنڈی", lat: 33.5651, lng: 73.0169 },
  { slug: "faisalabad", nameEn: "Faisalabad", nameUr: "فیصل آباد", lat: 31.4504, lng: 73.135 },
  { slug: "multan", nameEn: "Multan", nameUr: "ملتان", lat: 30.1575, lng: 71.5249 },
  { slug: "bahawalpur", nameEn: "Bahawalpur", nameUr: "بہاولپور", lat: 29.3956, lng: 71.6836 },
  { slug: "peshawar", nameEn: "Peshawar", nameUr: "پشاور", lat: 34.0151, lng: 71.5249 },
  { slug: "quetta", nameEn: "Quetta", nameUr: "کوئٹہ", lat: 30.1798, lng: 66.975 },
  { slug: "hyderabad", nameEn: "Hyderabad", nameUr: "حیدرآباد", lat: 25.396, lng: 68.3578 },
  { slug: "sialkot", nameEn: "Sialkot", nameUr: "سیالکوٹ", lat: 32.4945, lng: 74.5229 },
  { slug: "gujranwala", nameEn: "Gujranwala", nameUr: "گوجرانوالہ", lat: 32.1877, lng: 74.1945 },
  { slug: "sukkur", nameEn: "Sukkur", nameUr: "سکھر", lat: 27.7052, lng: 68.8574 },
] as const;

export type CitySlug = (typeof CITIES)[number]["slug"];
export const CITY_SLUGS = CITIES.map((c) => c.slug) as [CitySlug, ...CitySlug[]];
export const cityBySlug = (s: string) => CITIES.find((c) => c.slug === s);
export const cityByName = (n: string) => CITIES.find((c) => c.nameEn.toLowerCase() === n.trim().toLowerCase());
