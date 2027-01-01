/**
 * What an offer can hold, shared by the API and the admin form. The admin database checks it all
 * again, and the product as well (offers.post, offers._check_post): this gives a readable answer first.
 */
export const OFFER_LIMITS = { title: [2, 60], text: [10, 400], alt: [5, 200], days: [1, 90] } as const;
/** What can be uploaded. The browser checks the seconds, the API the size and the kind of file. */
export const MEDIA_LIMITS = { imageBytes: 2 * 1024 * 1024, videoBytes: 20 * 1024 * 1024, videoSeconds: 60 } as const;
export const CATEGORY_LIMITS = [2, 24] as const;
/** Repaid in instalments, so one has an example that can be checked against a client's pay. The app and the database keep the same list. */
export const LOANS: ReadonlySet<string> = new Set(["personal_loan", "mortgage", "leasing", "sme_loan", "business_loan"]);

/** Photos after the first one. alt: what it shows. */
export type Photo = { image: string; alt?: string };

export type OfferDraft = {
  category: string; product: string; title: string; text: string;
  image: string | null;
  /** With an image, shown until it plays. */
  video: string | null;
  /** What the image or the video shows. */
  alt: string | null;
  /** The photos after image, in order: clients swipe to them. As many as the writer likes. */
  more: Photo[] | null;
  /** A loan's example: how much, over how many months. */
  amount: number | null; term: number | null;
  days: number;
  /** Null: when it is approved. */
  starts_at: string | null;
};

// Pictures and videos come from our own upload only: the media host, offers/ path.
const IMAGE = /^https:\/\/media(-[a-z]+)?\.ficium\.net\/offers\//;
const PHOTO = /^https:\/\/media(-[a-z]+)?\.ficium\.net\/offers\/[0-9a-zA-Z-]+\.(jpg|png|webp)$/;
const VIDEO = /^https:\/\/media(-[a-z]+)?\.ficium\.net\/offers\/[0-9a-f-]+\.mp4$/;
const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const whole = (v: unknown) => (typeof v === "number" && Number.isInteger(v) && v > 0 ? v : null);
const within = (n: number, [min, max]: readonly [number, number]) => n >= min && n <= max;

/** The offer, or what is wrong with it. */
export function parseOffer(body: unknown): OfferDraft | string {
  const b = (body ?? {}) as Record<string, unknown>;
  const title = str(b.title), text = str(b.text), image = str(b.image) || null, video = str(b.video) || null, alt = str(b.alt) || null;
  const more = (Array.isArray(b.more) ? b.more : []).map((x: unknown): Photo => { const p = (x ?? {}) as Record<string, unknown>; return { image: str(p.image), ...(str(p.alt) && { alt: str(p.alt) }) }; });
  const amount = whole(b.amount), term = whole(b.term), days = whole(b.days);
  const start = str(b.starts_at) ? Date.parse(str(b.starts_at)) : null;
  if (!/^[a-z][a-z0-9_]{1,29}$/.test(str(b.category))) return "Choose a category";
  if (!/^[a-z][a-z0-9_-]{1,39}$/.test(str(b.product))) return "Choose a product";
  if (!within(title.length, OFFER_LIMITS.title)) return "The title needs 2 to 60 characters";
  if (!within(text.length, OFFER_LIMITS.text)) return "The text needs 10 to 400 characters";
  if (/%/.test(title + text)) return "Leave out rates: only a bank's reply has one";
  if (image && !IMAGE.test(image)) return "Upload the picture here: links to other sites aren't allowed";
  if (video && !VIDEO.test(video)) return "Upload the video here: links to other sites aren't allowed";
  if (video && !image) return "A video needs a picture, shown until it plays";
  if (image && !(alt && within(alt.length, OFFER_LIMITS.alt))) return "Describe the picture or video in 5 to 200 characters, for clients who can't see it";
  if (more.length && !image) return "Upload the first photo";
  if (more.some((p) => !PHOTO.test(p.image))) return "Upload the photos here: links to other sites aren't allowed";
  if (more.some((p) => (p.alt ?? "").length > OFFER_LIMITS.alt[1])) return "Describe each photo in up to 200 characters";
  if ((amount === null) !== (term === null)) return "An example needs an amount and a number of months";
  if (days === null || !within(days, OFFER_LIMITS.days)) return "It can be shown for 1 to 90 days";
  if (Number.isNaN(start)) return "The start date is not valid";
  return { category: str(b.category), product: str(b.product), title, text, image, video, alt: image ? alt : null, more: more.length ? more : null, amount, term, days,
    starts_at: start === null ? null : new Date(start).toISOString() };
}

export const isUuid = (v: unknown): v is string =>
  typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
