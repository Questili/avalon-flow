import { AVALON_GST_STATES } from "./avalonWork.ts";

/** Somewhere a company can sell to or be: a state of its own country, or another country. */
export interface AvalonPlace {
  readonly name: string;
  /** A state's code where its country gives it one, or a country's two letters. */
  readonly code: string;
  /** In the company's own country. */
  readonly home: boolean;
}

/** The states we know, by country, under the code each has there. A country not listed has none we know. */
const STATES: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  IN: AVALON_GST_STATES,
};

/** Other ways the same state is written: its letters, and names it had before. */
const STATE_ALSO: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  IN: {
    JK: "01",
    HP: "02",
    PB: "03",
    CH: "04",
    UK: "05",
    UT: "05",
    uttaranchal: "05",
    HR: "06",
    DL: "07",
    "new delhi": "07",
    "nct of delhi": "07",
    RJ: "08",
    UP: "09",
    BR: "10",
    SK: "11",
    AR: "12",
    NL: "13",
    MN: "14",
    MZ: "15",
    TR: "16",
    ML: "17",
    AS: "18",
    WB: "19",
    JH: "20",
    OD: "21",
    OR: "21",
    orissa: "21",
    CG: "22",
    CT: "22",
    chattisgarh: "22",
    MP: "23",
    GJ: "24",
    DH: "26",
    DN: "26",
    DD: "26",
    "daman and diu": "26",
    "dadra and nagar haveli": "26",
    MH: "27",
    KA: "29",
    GA: "30",
    LD: "31",
    KL: "32",
    TN: "33",
    PY: "34",
    pondicherry: "34",
    AN: "35",
    TS: "36",
    TG: "36",
    AP: "37",
    LA: "38",
  },
};

const COUNTRIES: Readonly<Record<string, string>> = {
  AD: "Andorra",
  AE: "United Arab Emirates",
  AF: "Afghanistan",
  AG: "Antigua and Barbuda",
  AI: "Anguilla",
  AL: "Albania",
  AM: "Armenia",
  AO: "Angola",
  AR: "Argentina",
  AS: "American Samoa",
  AT: "Austria",
  AU: "Australia",
  AW: "Aruba",
  AX: "Åland Islands",
  AZ: "Azerbaijan",
  BA: "Bosnia and Herzegovina",
  BB: "Barbados",
  BD: "Bangladesh",
  BE: "Belgium",
  BF: "Burkina Faso",
  BG: "Bulgaria",
  BH: "Bahrain",
  BI: "Burundi",
  BJ: "Benin",
  BL: "Saint Barthélemy",
  BM: "Bermuda",
  BN: "Brunei",
  BO: "Bolivia",
  BQ: "Caribbean Netherlands",
  BR: "Brazil",
  BS: "Bahamas",
  BT: "Bhutan",
  BW: "Botswana",
  BY: "Belarus",
  BZ: "Belize",
  CA: "Canada",
  CC: "Cocos (Keeling) Islands",
  CD: "Democratic Republic of the Congo",
  CF: "Central African Republic",
  CG: "Republic of the Congo",
  CH: "Switzerland",
  CI: "Côte d'Ivoire",
  CK: "Cook Islands",
  CL: "Chile",
  CM: "Cameroon",
  CN: "China",
  CO: "Colombia",
  CR: "Costa Rica",
  CU: "Cuba",
  CV: "Cape Verde",
  CW: "Curaçao",
  CX: "Christmas Island",
  CY: "Cyprus",
  CZ: "Czechia",
  DE: "Germany",
  DJ: "Djibouti",
  DK: "Denmark",
  DM: "Dominica",
  DO: "Dominican Republic",
  DZ: "Algeria",
  EC: "Ecuador",
  EE: "Estonia",
  EG: "Egypt",
  EH: "Western Sahara",
  ER: "Eritrea",
  ES: "Spain",
  ET: "Ethiopia",
  FI: "Finland",
  FJ: "Fiji",
  FK: "Falkland Islands",
  FM: "Micronesia",
  FO: "Faroe Islands",
  FR: "France",
  GA: "Gabon",
  GB: "United Kingdom",
  GD: "Grenada",
  GE: "Georgia",
  GF: "French Guiana",
  GG: "Guernsey",
  GH: "Ghana",
  GI: "Gibraltar",
  GL: "Greenland",
  GM: "Gambia",
  GN: "Guinea",
  GP: "Guadeloupe",
  GQ: "Equatorial Guinea",
  GR: "Greece",
  GS: "South Georgia and South Sandwich Islands",
  GT: "Guatemala",
  GU: "Guam",
  GW: "Guinea-Bissau",
  GY: "Guyana",
  HK: "Hong Kong",
  HN: "Honduras",
  HR: "Croatia",
  HT: "Haiti",
  HU: "Hungary",
  ID: "Indonesia",
  IE: "Ireland",
  IL: "Israel",
  IM: "Isle of Man",
  IN: "India",
  IO: "British Indian Ocean Territory",
  IQ: "Iraq",
  IR: "Iran",
  IS: "Iceland",
  IT: "Italy",
  JE: "Jersey",
  JM: "Jamaica",
  JO: "Jordan",
  JP: "Japan",
  KE: "Kenya",
  KG: "Kyrgyzstan",
  KH: "Cambodia",
  KI: "Kiribati",
  KM: "Comoros",
  KN: "Saint Kitts and Nevis",
  KP: "North Korea",
  KR: "South Korea",
  KW: "Kuwait",
  KY: "Cayman Islands",
  KZ: "Kazakhstan",
  LA: "Laos",
  LB: "Lebanon",
  LC: "Saint Lucia",
  LI: "Liechtenstein",
  LK: "Sri Lanka",
  LR: "Liberia",
  LS: "Lesotho",
  LT: "Lithuania",
  LU: "Luxembourg",
  LV: "Latvia",
  LY: "Libya",
  MA: "Morocco",
  MC: "Monaco",
  MD: "Moldova",
  ME: "Montenegro",
  MF: "Saint Martin",
  MG: "Madagascar",
  MH: "Marshall Islands",
  MK: "North Macedonia",
  ML: "Mali",
  MM: "Myanmar",
  MN: "Mongolia",
  MO: "Macao",
  MP: "Northern Mariana Islands",
  MQ: "Martinique",
  MR: "Mauritania",
  MS: "Montserrat",
  MT: "Malta",
  MU: "Mauritius",
  MV: "Maldives",
  MW: "Malawi",
  MX: "Mexico",
  MY: "Malaysia",
  MZ: "Mozambique",
  NA: "Namibia",
  NC: "New Caledonia",
  NE: "Niger",
  NF: "Norfolk Island",
  NG: "Nigeria",
  NI: "Nicaragua",
  NL: "Netherlands",
  NO: "Norway",
  NP: "Nepal",
  NR: "Nauru",
  NU: "Niue",
  NZ: "New Zealand",
  OM: "Oman",
  PA: "Panama",
  PE: "Peru",
  PF: "French Polynesia",
  PG: "Papua New Guinea",
  PH: "Philippines",
  PK: "Pakistan",
  PL: "Poland",
  PM: "Saint Pierre and Miquelon",
  PN: "Pitcairn Islands",
  PR: "Puerto Rico",
  PS: "Palestine",
  PT: "Portugal",
  PW: "Palau",
  PY: "Paraguay",
  QA: "Qatar",
  RE: "Réunion",
  RO: "Romania",
  RS: "Serbia",
  RU: "Russia",
  RW: "Rwanda",
  SA: "Saudi Arabia",
  SB: "Solomon Islands",
  SC: "Seychelles",
  SD: "Sudan",
  SE: "Sweden",
  SG: "Singapore",
  SH: "Saint Helena",
  SI: "Slovenia",
  SJ: "Svalbard and Jan Mayen",
  SK: "Slovakia",
  SL: "Sierra Leone",
  SM: "San Marino",
  SN: "Senegal",
  SO: "Somalia",
  SR: "Suriname",
  SS: "South Sudan",
  ST: "São Tomé and Príncipe",
  SV: "El Salvador",
  SX: "Sint Maarten",
  SY: "Syria",
  SZ: "Eswatini",
  TC: "Turks and Caicos Islands",
  TD: "Chad",
  TG: "Togo",
  TH: "Thailand",
  TJ: "Tajikistan",
  TK: "Tokelau",
  TL: "Timor-Leste",
  TM: "Turkmenistan",
  TN: "Tunisia",
  TO: "Tonga",
  TR: "Türkiye",
  TT: "Trinidad and Tobago",
  TV: "Tuvalu",
  TW: "Taiwan",
  TZ: "Tanzania",
  UA: "Ukraine",
  UG: "Uganda",
  US: "United States",
  UY: "Uruguay",
  UZ: "Uzbekistan",
  VA: "Vatican City",
  VC: "Saint Vincent and Grenadines",
  VE: "Venezuela",
  VG: "British Virgin Islands",
  VI: "U.S. Virgin Islands",
  VN: "Vietnam",
  VU: "Vanuatu",
  WF: "Wallis and Futuna",
  WS: "Samoa",
  XK: "Kosovo",
  YE: "Yemen",
  YT: "Mayotte",
  ZA: "South Africa",
  ZM: "Zambia",
  ZW: "Zimbabwe",
};
const COUNTRY_ALSO: Readonly<Record<string, string>> = {
  UK: "GB",
  "great britain": "GB",
  england: "GB",
  scotland: "GB",
  wales: "GB",
  "northern ireland": "GB",
  USA: "US",
  "united states of america": "US",
  america: "US",
  UAE: "AE",
  dubai: "AE",
  "abu dhabi": "AE",
  turkey: "TR",
  "ivory coast": "CI",
  burma: "MM",
  holland: "NL",
  "czech republic": "CZ",
  swaziland: "SZ",
  "hong kong sar china": "HK",
  "macao sar china": "MO",
  macau: "MO",
  korea: "KR",
  "republic of korea": "KR",
  "viet nam": "VN",
  "russian federation": "RU",
};

const fold = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\([^()]*\)/g, "")
    .replaceAll("&", "and")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");

type Known = {
  readonly places: ReadonlyArray<AvalonPlace>;
  readonly named: ReadonlyMap<string, ReadonlyArray<AvalonPlace>>;
};
const NONE: Known = { places: [], named: new Map() };
const known = new Map<string, Known>();
const knownFrom = (country: string | null | undefined): Known => {
  const states = country == null || !Object.hasOwn(STATES, country) ? undefined : STATES[country];
  if (country == null || states === undefined) return NONE;
  const had = known.get(country);
  if (had !== undefined) return had;
  const named = new Map<string, ReadonlyArray<AvalonPlace>>();
  const call = (text: string, place: AvalonPlace) => {
    const others = named.get(fold(text)) ?? [];
    if (!others.includes(place)) named.set(fold(text), [...others, place]);
  };
  const group = (
    names: Readonly<Record<string, string>>,
    also: Readonly<Record<string, string>>,
    home: boolean,
  ) => {
    const places = new Map(
      Object.entries(names).flatMap(([code, name]) =>
        !home && code === country ? [] : [[code, { name, code, home }] as const],
      ),
    );
    for (const place of places.values())
      for (const one of [place.name, place.code]) call(one, place);
    for (const [text, code] of Object.entries(also)) {
      const place = places.get(code);
      if (place !== undefined) call(text, place);
    }
    return [...places.values()].sort((a, b) => a.name.localeCompare(b.name));
  };
  const made = {
    places: [
      ...group(states, STATE_ALSO[country] ?? {}, true),
      ...group(COUNTRIES, COUNTRY_ALSO, false),
    ],
    named,
  };
  known.set(country, made);
  return made;
};

/**
 * The places a company in `country` can name: its states, then every other country. None where we
 * don't know its states, so any words are taken there.
 */
export const avalonPlaces = (country: string | null | undefined): ReadonlyArray<AvalonPlace> =>
  knownFrom(country).places;

/**
 * The places this text names, by name, code or an older name, however it is spaced or cased. More
 * than one when a code is both a state's and a country's.
 */
export const avalonPlacesNamed = (
  country: string | null | undefined,
  text: string,
): ReadonlyArray<AvalonPlace> => {
  const { named } = knownFrom(country);
  const code = /^\s*(\d{2})\b/.exec(text)?.[1];
  const coded = code === undefined ? undefined : named.get(code);
  return coded ?? named.get(fold(text)) ?? [];
};

/** Every place whose name or code has this in it, those that begin with it first. */
export const avalonPlacesLike = (
  country: string | null | undefined,
  text: string,
): ReadonlyArray<AvalonPlace> => {
  const { places } = knownFrom(country);
  const wanted = fold(text);
  if (wanted === "") return places;
  const exact = avalonPlacesNamed(country, text);
  const rest = places.filter((one) => !exact.includes(one) && fold(one.name).includes(wanted));
  const begins = rest.filter((one) => fold(one.name).startsWith(wanted));
  return [...exact, ...begins, ...rest.filter((one) => !begins.includes(one))];
};
