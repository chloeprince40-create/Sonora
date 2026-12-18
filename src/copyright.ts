// Small, best-effort guard. It is not a full copyright scanner.
// It catches common artist names and a few famous lyric lines.

const ARTIST_STYLE: Record<string, string> = {
  'taylor swift': 'pop female vocal',
  'drake': 'hip hop male vocal',
  'beyonce': 'r and b female vocal',
  'ed sheeran': 'acoustic pop male vocal',
  'billie eilish': 'alt pop female vocal',
  'justin bieber': 'pop male vocal',
  'ariana grande': 'pop female vocal',
  'the weeknd': 'r and b male vocal',
  'bruno mars': 'pop funk male vocal',
  'adele': 'soul female vocal',
  'eminem': 'rap male vocal',
  'kanye west': 'hip hop male vocal',
  'rihanna': 'pop r and b female vocal',
  'lady gaga': 'pop female vocal',
  'coldplay': 'indie rock band',
  'radiohead': 'alt rock band',
  'metallica': 'heavy metal band',
  'nirvana': 'grunge rock band',
  'queen': 'rock band',
  'michael jackson': 'pop male vocal',
  'elvis presley': 'rock and roll male vocal',
  'bob dylan': 'folk male vocal',
  'john lennon': 'rock male vocal',
  'paul mccartney': 'pop rock male vocal',
  'elton john': 'pop piano male vocal',
  'madonna': 'pop female vocal',
  'shakira': 'latin pop female vocal',
  'bad bunny': 'latin trap male vocal',
  'dua lipa': 'dance pop female vocal',
  'olivia rodrigo': 'pop punk female vocal',
  'harry styles': 'pop rock male vocal',
  'sza': 'r and b female vocal',
  'kendrick lamar': 'hip hop male vocal',
  'travis scott': 'trap male vocal',
  'post malone': 'pop rap male vocal',
};

// A few well-known lyric lines. Expand as needed.
const COPYRIGHTED_SNIPPETS = [
  "is this the real life is this just fantasy",
  "caught in a landslide no escape from reality",
  "open your eyes look up to the skies and see",
  "i'm just a poor boy i need no sympathy",
  "because i'm easy come easy go little high little low",
  "any way the wind blows doesn't really matter to me",
  "hello from the other side",
  "i must have called a thousand times",
  "to tell you i'm sorry for everything that i've done",
  "but when i call you never seem to be home",
  "i heard that you're settled down",
  "that you found a girl and you're married now",
  "we found love in a hopeless place",
  "shine bright like a diamond",
  "i got a feeling that tonight's gonna be a good night",
  "tonight's the night let's live it up",
  "i wanna dance with somebody",
  "i wanna feel the heat with somebody",
  "never gonna give you up never gonna let you down",
  "never gonna run around and desert you",
  "is it too late now to say sorry",
  "cause i'm missing more than just your body",
  "shape of you",
  "i'm in love with the shape of you",
  "blinding lights",
  "i said ooh i'm blinded by the lights",
  "levitating",
  "i got you moonlight you're my starlight",
];

export interface CopyrightCheck {
  ok: boolean;
  message?: string;
  rewrittenStyle?: string;
  styleChanged: boolean;
}

export function checkCopyright(style: string, lyrics: string, instrumental: boolean): CopyrightCheck {
  const lowerStyle = style.toLowerCase();
  let rewritten = style;
  let styleChanged = false;

  // Rewrite artist names into plain style words.
  for (const [artist, words] of Object.entries(ARTIST_STYLE)) {
    if (lowerStyle.includes(artist)) {
      const re = new RegExp(artist.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
      rewritten = rewritten.replace(re, words);
      styleChanged = true;
    }
  }

  // Refuse pasted copyrighted lyrics.
  if (!instrumental && lyrics.trim()) {
    const normalized = lyrics.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
    for (const snippet of COPYRIGHTED_SNIPPETS) {
      if (normalized.includes(snippet)) {
        return {
          ok: false,
          message: 'These lyrics look like a real song. Write your own lyrics, or use a short original phrase.',
          styleChanged,
        };
      }
    }
  }

  // If an artist name was present but could not be rewritten (not in map), block.
  // Heuristic: detect "in the style of" or "like" followed by a capitalized name.
  const artistLike = /\b(?:in the style of|sounds like|like)\s+[A-Z][a-z]+(?:\s+[A-Z][a-z]+){0,2}\b/;
  if (artistLike.test(style) && !styleChanged) {
    return {
      ok: false,
      message: 'Do not name a real artist to copy. Describe the sound in plain words (genre, mood, instruments).',
      styleChanged,
    };
  }

  return { ok: true, rewrittenStyle: styleChanged ? rewritten : undefined, styleChanged };
}
