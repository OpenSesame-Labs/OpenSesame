/**
 * ISO 3166-1 countries: the assigned codes, and the names people read.
 *
 * A country field stores the uppercase alpha-2 code. The select shows the
 * English name the browser holds for it, so no table of names ships.
 */

export type CountryOption = {
  readonly code: string;
  readonly name: string;
};

/** Every assigned code: its alpha-2, then its alpha-3. */
const CODES = `
ADAND AEARE AFAFG AGATG AIAIA ALALB AMARM AOAGO AQATA ARARG ASASM
ATAUT AUAUS AWABW AXALA AZAZE BABIH BBBRB BDBGD BEBEL BFBFA BGBGR
BHBHR BIBDI BJBEN BLBLM BMBMU BNBRN BOBOL BQBES BRBRA BSBHS BTBTN
BVBVT BWBWA BYBLR BZBLZ CACAN CCCCK CDCOD CFCAF CGCOG CHCHE CICIV
CKCOK CLCHL CMCMR CNCHN COCOL CRCRI CUCUB CVCPV CWCUW CXCXR CYCYP
CZCZE DEDEU DJDJI DKDNK DMDMA DODOM DZDZA ECECU EEEST EGEGY EHESH
ERERI ESESP ETETH FIFIN FJFJI FKFLK FMFSM FOFRO FRFRA GAGAB GBGBR
GDGRD GEGEO GFGUF GGGGY GHGHA GIGIB GLGRL GMGMB GNGIN GPGLP GQGNQ
GRGRC GSSGS GTGTM GUGUM GWGNB GYGUY HKHKG HMHMD HNHND HRHRV HTHTI
HUHUN IDIDN IEIRL ILISR IMIMN ININD IOIOT IQIRQ IRIRN ISISL ITITA
JEJEY JMJAM JOJOR JPJPN KEKEN KGKGZ KHKHM KIKIR KMCOM KNKNA KPPRK
KRKOR KWKWT KYCYM KZKAZ LALAO LBLBN LCLCA LILIE LKLKA LRLBR LSLSO
LTLTU LULUX LVLVA LYLBY MAMAR MCMCO MDMDA MEMNE MFMAF MGMDG MHMHL
MKMKD MLMLI MMMMR MNMNG MOMAC MPMNP MQMTQ MRMRT MSMSR MTMLT MUMUS
MVMDV MWMWI MXMEX MYMYS MZMOZ NANAM NCNCL NENER NFNFK NGNGA NINIC
NLNLD NONOR NPNPL NRNRU NUNIU NZNZL OMOMN PAPAN PEPER PFPYF PGPNG
PHPHL PKPAK PLPOL PMSPM PNPCN PRPRI PSPSE PTPRT PWPLW PYPRY QAQAT
REREU ROROU RSSRB RURUS RWRWA SASAU SBSLB SCSYC SDSDN SESWE SGSGP
SHSHN SISVN SJSJM SKSVK SLSLE SMSMR SNSEN SOSOM SRSUR SSSSD STSTP
SVSLV SXSXM SYSYR SZSWZ TCTCA TDTCD TFATF TGTGO THTHA TJTJK TKTKL
TLTLS TMTKM TNTUN TOTON TRTUR TTTTO TVTUV TWTWN TZTZA UAUKR UGUGA
UMUMI USUSA UYURY UZUZB VAVAT VCVCT VEVEN VGVGB VIVIR VNVNM VUVUT
WFWLF WSWSM YEYEM YTMYT ZAZAF ZMZMB ZWZWE
`
  .trim()
  .split(/\s+/u);

const NAMES = new Intl.DisplayNames(["en"], { type: "region" });

export const COUNTRIES: readonly CountryOption[] = CODES.map((row) => {
  const code = row.slice(0, 2);
  return { code, name: NAMES.of(code) ?? code };
}).sort((left, right) => left.name.localeCompare(right.name, "en"));

const ALPHA3 = new Map(CODES.map((row) => [row.slice(2), row.slice(0, 2)]));

/** Lowercase words, without accents, marks, "and" or "the"; "St" is "Saint". */
function foldCountryKey(value: string): string {
  return value
    .toLowerCase()
    .normalize("NFD")
    .replaceAll(/\p{M}/gu, "")
    .replaceAll(/\band\b|\bthe\b|[^a-z0-9]+/gu, " ")
    .replaceAll(/\bst\b/gu, "saint")
    .trim()
    .replaceAll(/ +/gu, " ");
}

/** Names people type, or ISO prints, that are not the one shown. */
const ALIASES = `
AE uae|BA bosnia|BQ bonaire|BN brunei darussalam
CD congo democratic republic of|CD dr congo|CD drc|CG congo|CV cabo verde
CI ivory coast|CZ czech republic|GB britain|GB great britain|GB uk
HK hong kong|KP korea democratic people s republic of
KR korea republic of|LA lao people s democratic republic
HM heard island mcdonald islands|GS south georgia south sandwich islands
MK macedonia|MM burma|MM myanmar|MO macao|MO macau|NL holland|PN pitcairn
PS palestine|RU russian federation|SY syrian arab republic|SZ swaziland
TR turkey|UM united states minor outlying islands|US united states of america
US usa|VA holy see|VA vatican|VG virgin islands british|VI virgin islands u s
VN viet nam`;

const BY_NAME = new Map([
  ...COUNTRIES.map(({ code, name }) => [foldCountryKey(name), code] as const),
  ...ALIASES.trim()
    .split(/[|\n]/u)
    .map((row) => [row.slice(3), row.slice(0, 2)] as const),
]);

/**
 * Assigned alpha-2 for a code, an English country name, or an alpha-3 code.
 * Unrecognised text returns undefined — callers must not invent a code from
 * the first two letters (`China` is CN, not CH).
 */
export function countryCode(value: string): string | undefined {
  const named =
    BY_NAME.get(foldCountryKey(value)) ??
    // ISO's own order: `Bolivia, Plurinational State of`.
    BY_NAME.get(foldCountryKey(value.split(/[,(]/u, 1).join("")));
  if (named) return named;
  const letters = value.toUpperCase().replaceAll(/[^A-Z]/gu, "");
  const compact = BY_NAME.get(letters.toLowerCase());
  if (compact) return compact;
  if (letters.length === 3) return ALPHA3.get(letters);
  return [...ALPHA3.values()].find((code) => code === letters);
}
